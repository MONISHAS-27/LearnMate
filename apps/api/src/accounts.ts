import { BadRequestException, ConflictException, HttpException, HttpStatus, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { Database, DatabaseSession } from './persistence';
import { promisify } from 'node:util';
import type { Learning } from './learning';
import type { Mailer } from './mail';

export const AUTH_COOKIE = 'learnmate_auth';
export const SESSION_DURATION = 30 * 24 * 60 * 60 * 1000;
export const tokenPattern = /^[\w-]{43}$/;
const verificationLifetime = 60 * 60 * 1000;
const verificationCooldown = 60_000;
const resetLifetime = 30 * 60_000;
const resetCooldown = 60_000;
const deriveKey = promisify(scrypt);

type Credentials = { email: string; password: string };
type AccountRow = { id: string; email: string; display_name: string | null; session_id: string; verified_at: number | string | null };

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function token() {
  return randomBytes(32).toString('base64url');
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}

export class Accounts {
  private logger = new Logger(Accounts.name);

  constructor(private db: Database, private learning: Learning, private mailer: Mailer | undefined,
    private clock = () => new Date()) {}

  async current(rawToken?: string) {
    if (!rawToken || !tokenPattern.test(rawToken)) return;
    return await this.db.get(`
      SELECT accounts.id, accounts.email, accounts.display_name, accounts.session_id, accounts.verified_at
      FROM auth_sessions JOIN accounts ON accounts.id = auth_sessions.account_id
      WHERE auth_sessions.token_hash = ? AND auth_sessions.expires_at > ?
    `, digest(rawToken), this.clock().getTime()) as AccountRow | undefined;
  }

  async require(rawToken?: string) {
    const account = await this.current(rawToken);
    if (!account) throw new UnauthorizedException('Sign in to continue.');
    return account;
  }

  status(account?: AccountRow) {
    return {
      account: account ? {
        id: account.id, email: account.email, displayName: account.display_name, emailVerified: account.verified_at !== null,
      } : null,
      mailConfigured: Boolean(this.mailer),
    };
  }

  async updateDisplayName(account: AccountRow, displayName: string) {
    await this.db.run('UPDATE accounts SET display_name = ? WHERE id = ?', displayName, account.id);
    return this.status({ ...account, display_name: displayName });
  }

  private async session(account: AccountRow, passwordHash: string, tx: DatabaseSession) {
    const rawToken = token();
    const now = this.clock().getTime();
    // A password reset can finish while sign-in is checking the old password.
    const lock = tx.dialect === 'postgres' ? ' FOR UPDATE' : '';
    if (!await tx.get(`SELECT id FROM accounts WHERE id = ? AND password_hash = ?${lock}`, account.id, passwordHash)) {
      throw new UnauthorizedException('The email or password is incorrect.');
    }
    await tx.run('DELETE FROM auth_sessions WHERE expires_at <= ?', now);
    await tx.run('INSERT INTO auth_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)',
      digest(rawToken), account.id, now + SESSION_DURATION);
    return { rawToken, status: this.status(account) };
  }

  private async limit(key: string, maxAttempts: number) {
    const now = this.clock().getTime();
    await this.db.run('DELETE FROM auth_limits WHERE expires_at <= ?', now);
    const row = await this.db.get(`
      INSERT INTO auth_limits (key, attempts, expires_at) VALUES (?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET attempts = auth_limits.attempts + 1 WHERE auth_limits.attempts < ?
      RETURNING attempts
    `, digest(key), now + 10 * 60_000, maxAttempts);
    if (!row) throw new HttpException('Too many attempts. Please try again in 10 minutes.', HttpStatus.TOO_MANY_REQUESTS);
  }

  async signUp({ email, password, displayName }: Credentials & { displayName?: string }, address: string, guest?: string) {
    await this.limit(`signup:${address}`, 8);
    const passwordHash = await hashPassword(password);
    return this.db.transaction(async (tx) => {
      const account = {
        id: randomUUID(), email, display_name: displayName ?? null, session_id: await this.learning.session(guest, tx), verified_at: null,
      };
      const { changes } = await tx.run(`
        INSERT INTO accounts (id, email, display_name, password_hash, session_id) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(email) DO NOTHING
      `, account.id, email, account.display_name, passwordHash, account.session_id);
      if (!changes) throw new ConflictException('This email is already registered. Sign in instead.');
      return this.session(account, passwordHash, tx);
    });
  }

  async signIn({ email, password }: Credentials, address: string, previousToken?: string) {
    await this.limit(`signin:${address}`, 24);
    const account = await this.db.get('SELECT * FROM accounts WHERE email = ?', email) as (AccountRow & { password_hash: string }) | undefined;
    const [salt, expected] = account?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
    const key = await deriveKey(password, salt, 64) as Buffer;
    const matches = timingSafeEqual(key, Buffer.from(expected, 'hex'));
    if (!account) {
      throw new UnauthorizedException('No account was found for this email on this StudieBerry server. Check your email or select Create an account.');
    }
    if (!matches) throw new UnauthorizedException('The email or password is incorrect.');
    // Re-read the profile in case it changed while scrypt was running.
    const current = await this.db.get('SELECT id, email, display_name, session_id, verified_at FROM accounts WHERE id = ?', account.id) as AccountRow;
    const session = await this.db.transaction((tx) => this.session(current, account.password_hash, tx));
    await this.signOut(previousToken);
    return session;
  }

  async signOut(rawToken?: string) {
    if (rawToken && tokenPattern.test(rawToken)) await this.db.run('DELETE FROM auth_sessions WHERE token_hash = ?', digest(rawToken));
    return this.status();
  }

  async requestPasswordReset(email: string, address: string) {
    const mailer = this.mailer;
    if (!mailer) throw new ServiceUnavailableException('Password reset email is unavailable. Contact the StudieBerry administrator.');
    await this.limit(`request-reset:${address}`, 12);
    const account = await this.db.get('SELECT id FROM accounts WHERE email = ?', email) as { id: string } | undefined;
    if (!account) {
      throw new NotFoundException('No account was found for this email on this StudieBerry server. Check your email address and try again.');
    }

    const resetToken = token();
    const now = this.clock().getTime();
    await this.db.run('DELETE FROM password_resets WHERE expires_at <= ?', now);
    const { changes } = await this.db.run(`
      INSERT INTO password_resets (account_id, token_hash, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at
      WHERE password_resets.expires_at <= ?
    `, account.id, digest(resetToken), now + resetLifetime, now + resetLifetime - resetCooldown);

    if (changes) {
      const url = new URL('/reset-password', mailer.baseUrl);
      url.hash = resetToken;
      // Accept the request without waiting for SMTP delivery.
      setImmediate(async () => {
        try {
          await mailer.send({ to: email, subject: 'Reset your StudieBerry password',
            text: `Reset your StudieBerry password using this link.\n\n${url.href}\n\nThis link expires in 30 minutes and can be used once. If you did not request a reset, you can ignore this email.` });
        } catch {
          this.logger.warn('The SMTP server could not deliver a password reset email.');
        }
      });
    }
    return { accepted: true };
  }

  async resetPassword(resetToken: string, password: string, address: string) {
    await this.limit(`complete-reset:${address}`, 12);
    const hash = digest(resetToken);
    const invalidLink = () => new BadRequestException('This reset link is invalid, expired, or has already been used. Request a new link.');
    if (!await this.db.get('SELECT 1 FROM password_resets WHERE token_hash = ? AND expires_at > ?', hash, this.clock().getTime())) throw invalidLink();

    const passwordHash = await hashPassword(password);
    await this.db.transaction(async (tx) => {
      const reset = await tx.get<{ account_id: string }>(
        'DELETE FROM password_resets WHERE token_hash = ? AND expires_at > ? RETURNING account_id', hash, this.clock().getTime());
      if (!reset) throw invalidLink();
      await tx.run('UPDATE accounts SET password_hash = ? WHERE id = ?', passwordHash, reset.account_id);
      await tx.run('DELETE FROM auth_sessions WHERE account_id = ?', reset.account_id);
    });
  }

  async sendVerification(account: AccountRow, address: string) {
    if (!this.mailer) throw new ServiceUnavailableException('Email delivery is not configured.');
    if (account.verified_at !== null) throw new BadRequestException('This email is already verified.');
    await this.limit(`verification:${address}`, 12);
    const verification = token();
    const now = this.clock().getTime();
    const hash = digest(verification);
    const { changes } = await this.db.run(`
      UPDATE accounts SET verification_hash = ?, verification_expires_at = ? WHERE id = ? AND verified_at IS NULL
      AND (verification_expires_at IS NULL OR verification_expires_at <= ?)
    `, hash, now + verificationLifetime, account.id, now + verificationLifetime - verificationCooldown);
    if (!changes) throw new HttpException('Wait a minute before requesting another verification email.', HttpStatus.TOO_MANY_REQUESTS);

    const url = new URL('/verify-email', this.mailer.baseUrl);
    url.hash = verification;
    try {
      await this.mailer.send({ to: account.email, subject: 'Verify your StudieBerry email',
        text: `Verify your email to receive StudieBerry study reminders.\n\n${url.href}\n\nThis link expires in one hour.` });
    } catch {
      await this.db.run('UPDATE accounts SET verification_hash = NULL, verification_expires_at = NULL WHERE id = ? AND verification_hash = ?', account.id, hash);
      throw new ServiceUnavailableException('The verification email could not be sent. Try again later.');
    }
    return { sent: true };
  }

  async verify(verification: string) {
    const now = this.clock().getTime();
    const { changes } = await this.db.run(`
      UPDATE accounts SET verified_at = ?, verification_hash = NULL, verification_expires_at = NULL
      WHERE verification_hash = ? AND verification_expires_at > ? AND verified_at IS NULL
    `, now, digest(verification), now);
    if (!changes) throw new BadRequestException('This verification link has expired or has already been used.');
    return { verified: true };
  }
}
