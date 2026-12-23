import { BadRequestException, ConflictException, HttpException, HttpStatus, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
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
type AccountRow = { id: string; email: string; display_name: string | null; session_id: string; verified_at: number | null };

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

  constructor(private db: DatabaseSync, private learning: Learning, private mailer: Mailer | undefined,
    private clock = () => new Date()) {}

  current(rawToken?: string) {
    if (!rawToken || !tokenPattern.test(rawToken)) return;
    return this.db.prepare(`
      SELECT accounts.id, accounts.email, accounts.display_name, accounts.session_id, accounts.verified_at
      FROM auth_sessions JOIN accounts ON accounts.id = auth_sessions.account_id
      WHERE auth_sessions.token_hash = ? AND auth_sessions.expires_at > ?
    `).get(digest(rawToken), this.clock().getTime()) as AccountRow | undefined;
  }

  require(rawToken?: string) {
    const account = this.current(rawToken);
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

  updateDisplayName(account: AccountRow, displayName: string) {
    this.db.prepare('UPDATE accounts SET display_name = ? WHERE id = ?').run(displayName, account.id);
    return this.status({ ...account, display_name: displayName });
  }

  private session(account: AccountRow, passwordHash: string) {
    const rawToken = token();
    const now = this.clock().getTime();
    this.db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now);
    // A password reset can finish while sign-in is checking the old password.
    const { changes } = this.db.prepare(`
      INSERT INTO auth_sessions (token_hash, account_id, expires_at)
      SELECT ?, id, ? FROM accounts WHERE id = ? AND password_hash = ?
    `).run(digest(rawToken), now + SESSION_DURATION, account.id, passwordHash);
    if (!changes) throw new UnauthorizedException('The email or password is incorrect.');
    return { rawToken, status: this.status(account) };
  }

  private limit(key: string, maxAttempts: number) {
    const now = this.clock().getTime();
    this.db.prepare('DELETE FROM auth_limits WHERE expires_at <= ?').run(now);
    const row = this.db.prepare(`
      INSERT INTO auth_limits (key, attempts, expires_at) VALUES (?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ?
      RETURNING attempts
    `).get(digest(key), now + 10 * 60_000, maxAttempts);
    if (!row) throw new HttpException('Too many attempts. Please try again in 10 minutes.', HttpStatus.TOO_MANY_REQUESTS);
  }

  async signUp({ email, password, displayName }: Credentials & { displayName?: string }, address: string, guest?: string) {
    this.limit(`signup:${address}`, 8);
    const passwordHash = await hashPassword(password);
    if (this.db.prepare('SELECT 1 FROM accounts WHERE email = ?').get(email)) {
      throw new ConflictException('This email is already registered. Sign in instead.');
    }
    const account = {
      id: randomUUID(), email, display_name: displayName ?? null, session_id: this.learning.session(guest), verified_at: null,
    };
    this.db.prepare('INSERT INTO accounts (id, email, display_name, password_hash, session_id) VALUES (?, ?, ?, ?, ?)')
      .run(account.id, email, account.display_name, passwordHash, account.session_id);
    return this.session(account, passwordHash);
  }

  async signIn({ email, password }: Credentials, address: string, previousToken?: string) {
    this.limit(`signin:${address}`, 24);
    const account = this.db.prepare('SELECT * FROM accounts WHERE email = ?').get(email) as (AccountRow & { password_hash: string }) | undefined;
    const [salt, expected] = account?.password_hash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
    const key = await deriveKey(password, salt, 64) as Buffer;
    const matches = timingSafeEqual(key, Buffer.from(expected, 'hex'));
    if (!account) {
      throw new UnauthorizedException('No account was found for this email on this StudieBerry server. Check your email or select Create an account.');
    }
    if (!matches) throw new UnauthorizedException('The email or password is incorrect.');
    // Re-read the profile in case it changed while scrypt was running.
    const current = this.db.prepare('SELECT id, email, display_name, session_id, verified_at FROM accounts WHERE id = ?')
      .get(account.id) as AccountRow;
    const session = this.session(current, account.password_hash);
    this.signOut(previousToken);
    return session;
  }

  signOut(rawToken?: string) {
    if (rawToken && tokenPattern.test(rawToken)) this.db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(digest(rawToken));
    return this.status();
  }

  requestPasswordReset(email: string, address: string) {
    const mailer = this.mailer;
    if (!mailer) throw new ServiceUnavailableException('Password reset email is unavailable. Contact the StudieBerry administrator.');
    this.limit(`request-reset:${address}`, 12);
    const account = this.db.prepare('SELECT id FROM accounts WHERE email = ?').get(email) as { id: string } | undefined;
    if (!account) {
      throw new NotFoundException('No account was found for this email on this StudieBerry server. Check your email address and try again.');
    }

    const resetToken = token();
    const now = this.clock().getTime();
    this.db.prepare('DELETE FROM password_resets WHERE expires_at <= ?').run(now);
    const { changes } = this.db.prepare(`
      INSERT INTO password_resets (account_id, token_hash, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at
      WHERE password_resets.expires_at <= ?
    `).run(account.id, digest(resetToken), now + resetLifetime, now + resetLifetime - resetCooldown);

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
    this.limit(`complete-reset:${address}`, 12);
    const hash = digest(resetToken);
    const invalidLink = () => new BadRequestException('This reset link is invalid, expired, or has already been used. Request a new link.');
    if (!this.db.prepare('SELECT 1 FROM password_resets WHERE token_hash = ? AND expires_at > ?')
      .get(hash, this.clock().getTime())) throw invalidLink();

    const passwordHash = await hashPassword(password);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const reset = this.db.prepare('DELETE FROM password_resets WHERE token_hash = ? AND expires_at > ? RETURNING account_id')
        .get(hash, this.clock().getTime()) as { account_id: string } | undefined;
      if (!reset) throw invalidLink();
      this.db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(passwordHash, reset.account_id);
      this.db.prepare('DELETE FROM auth_sessions WHERE account_id = ?').run(reset.account_id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async sendVerification(account: AccountRow, address: string) {
    if (!this.mailer) throw new ServiceUnavailableException('Email delivery is not configured.');
    if (account.verified_at !== null) throw new BadRequestException('This email is already verified.');
    this.limit(`verification:${address}`, 12);
    const verification = token();
    const now = this.clock().getTime();
    const hash = digest(verification);
    const { changes } = this.db.prepare(`
      UPDATE accounts SET verification_hash = ?, verification_expires_at = ? WHERE id = ? AND verified_at IS NULL
      AND (verification_expires_at IS NULL OR verification_expires_at <= ?)
    `).run(hash, now + verificationLifetime, account.id, now + verificationLifetime - verificationCooldown);
    if (!changes) throw new HttpException('Wait a minute before requesting another verification email.', HttpStatus.TOO_MANY_REQUESTS);

    const url = new URL('/verify-email', this.mailer.baseUrl);
    url.hash = verification;
    try {
      await this.mailer.send({ to: account.email, subject: 'Verify your StudieBerry email',
        text: `Verify your email to receive StudieBerry study reminders.\n\n${url.href}\n\nThis link expires in one hour.` });
    } catch {
      this.db.prepare('UPDATE accounts SET verification_hash = NULL, verification_expires_at = NULL WHERE id = ? AND verification_hash = ?')
        .run(account.id, hash);
      throw new ServiceUnavailableException('The verification email could not be sent. Try again later.');
    }
    return { sent: true };
  }

  verify(verification: string) {
    const now = this.clock().getTime();
    const { changes } = this.db.prepare(`
      UPDATE accounts SET verified_at = ?, verification_hash = NULL, verification_expires_at = NULL
      WHERE verification_hash = ? AND verification_expires_at > ? AND verified_at IS NULL
    `).run(now, digest(verification), now);
    if (!changes) throw new BadRequestException('This verification link has expired or has already been used.');
    return { verified: true };
  }
}
