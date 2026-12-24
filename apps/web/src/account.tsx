import { BookOpen, CircleCheck, Eye, EyeOff, Mail } from 'lucide-react';
import { createContext, useContext, useState, type ComponentPropsWithoutRef, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError } from './api';
import { readReminderTime, ReminderTimePicker, reminderTimeValue, type ReminderTime } from './reminder-time-picker';
import { useData } from './use-data';

interface Account {
  id: string;
  email: string;
  displayName: string | null;
  emailVerified: boolean;
}

interface AuthStatus {
  account: Account | null;
  mailConfigured: boolean;
}

const AuthContext = createContext<ReturnType<typeof useData<AuthStatus>> | null>(null);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const displayNameMaxLength = 80;

export function AuthProvider({ children }: { children: ReactNode }) {
  const auth = useData<AuthStatus>('/auth/me');
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('Account state is unavailable.');
  return auth;
}

function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel account-card" aria-labelledby="account-heading">
    <div className="account-card-heading"><span className="heading-icon"><BookOpen size={22} aria-hidden="true" /></span>
      <h1 id="account-heading">{title}</h1>
    </div>
    {children}
  </section>;
}

function PasswordField({ label, id, ...input }: ComponentPropsWithoutRef<'input'> & { label: string; id: string }) {
  const [visible, setVisible] = useState(false);
  return <>
    <label htmlFor={id}>{label}</label>
    <div className="password-field">
      <input {...input} id={id} type={visible ? 'text' : 'password'} />
      <button type="button" className="password-toggle" aria-controls={id}
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        disabled={input.disabled} onClick={() => setVisible(!visible)}>
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  </>;
}

export function SignInPage({ signup = false }: { signup?: boolean }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (auth.data?.account) return <Navigate to={signup ? '/account' : '/'} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get('email') ?? '').trim();
    const password = String(fields.get('password') ?? '');
    const displayName = String(fields.get('display-name') ?? '').trim() || undefined;
    if (!emailPattern.test(email)) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < (signup ? 8 : 1) || password.length > 128) {
      setError(signup ? 'Use a password with 8 to 128 characters.' : 'Enter your password.');
      return;
    }
    if (signup && password !== fields.get('confirm-password')) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const result = await api<AuthStatus>(signup ? '/auth/signup' : '/auth/signin', { method: 'POST', body: { email, password, displayName } });
      auth.update(result);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <AccountCard title={signup ? 'Create your account' : 'Sign in to StudieBerry'}>
    <p>{signup ? 'Keep your classrooms, progress, and diary together in one account.' : 'Pick up your study plan, progress, and diary.'}</p>
    <form className="account-form" onSubmit={submit} noValidate>
      {signup && <>
        <label htmlFor="signup-display-name">Display name (optional)</label>
        <input id="signup-display-name" name="display-name" autoComplete="nickname" maxLength={displayNameMaxLength} disabled={busy} />
      </>}
      <label htmlFor="account-email">Email address</label>
      <input id="account-email" name="email" type="email" autoComplete="email"
        required maxLength={254} disabled={busy} />
      <PasswordField label="Password" id="account-password" name="password" autoComplete={signup ? 'new-password' : 'current-password'}
        required minLength={signup ? 8 : undefined}
        maxLength={128} disabled={busy} aria-describedby={signup ? 'password-help' : undefined} />
      {signup ? <>
        <p id="password-help" className="field-hint">Use at least 8 characters.</p>
        <PasswordField label="Confirm password" id="account-confirm" name="confirm-password" autoComplete="new-password"
          required maxLength={128} disabled={busy} />
      </> : <Link className="text-link forgot-password-link" to="/forgot-password">Forgot password?</Link>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy || !auth.data}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
      {auth.error && <button className="button secondary" type="button" onClick={auth.retry}>Retry connection</button>}
    </form>
    <p className="account-alternate">{signup ? 'Already have an account?' : 'New to StudieBerry?'}{' '}
      <Link className="text-link" to={signup ? '/signin' : '/signup'}>{signup ? 'Sign in' : 'Create an account'}</Link>
    </p>
  </AccountCard>;
}

export function ForgotPasswordPage() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [error, setError] = useState('');
  const [noAccount, setNoAccount] = useState(false);
  const mailConfigured = auth.data?.mailConfigured;
  const submitDisabled = busy || !mailConfigured || noAccount;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitDisabled) return;
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    if (!emailPattern.test(email)) {
      setError('Enter a valid email address.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setRequested(true);
    } catch (failure) {
      setError((failure as Error).message);
      setNoAccount(failure instanceof ApiError && failure.status === 404);
    } finally {
      setBusy(false);
    }
  }

  return <AccountCard title="Forgot your password?">
    {requested ? <p className="success" role="status">Password reset requested. Check your inbox and spam folder for the reset link.</p> : <>
      <p>Enter the email address you use for StudieBerry. The reset link expires in 30 minutes.</p>
      <form className="account-form" onSubmit={submit} noValidate>
        <label htmlFor="forgot-email">Email address</label>
        <input id="forgot-email" name="email" type="email" autoComplete="email" required maxLength={254} disabled={busy}
          onChange={() => { setNoAccount(false); setError(''); }} />
        {mailConfigured === false && <p className="error" role="alert">Password reset by email is unavailable. Contact the StudieBerry administrator.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary" disabled={submitDisabled}>{busy ? 'Requesting…' : 'Send reset link'}</button>
        {auth.error && <button className="button secondary" type="button" onClick={auth.retry}>Retry connection</button>}
      </form>
    </>}
    <Link className="text-link" to="/signin">Back to sign in</Link>
  </AccountCard>;
}

export function ResetPasswordPage() {
  const { hash } = useLocation();
  const auth = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [reset, setReset] = useState(false);
  const [error, setError] = useState('');
  const token = hash.slice(1);
  const hasLink = /^[\w-]{43}$/.test(token);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('password') ?? '');
    if (password.length < 8 || password.length > 128) {
      setError('Use a password with 8 to 128 characters.');
      return;
    }
    if (password !== fields.get('confirm-password')) {
      setError('The passwords do not match.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const status = await api<AuthStatus>('/auth/reset-password', { method: 'POST', body: { token, password } });
      auth.update(status);
      setReset(true);
      navigate('/reset-password', { replace: true });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <AccountCard title="Reset your password">
    {reset ? <p className="success" role="status"><CircleCheck size={18} aria-hidden="true" /> Password updated. Sign in with your new password.</p>
      : hasLink ? <form className="account-form" onSubmit={submit} noValidate>
        <PasswordField label="New password" id="reset-password" name="password" autoComplete="new-password"
          required minLength={8} maxLength={128} disabled={busy} aria-describedby="reset-password-help" />
        <p id="reset-password-help" className="field-hint">Use at least 8 characters.</p>
        <PasswordField label="Confirm password" id="reset-confirm" name="confirm-password" autoComplete="new-password"
          required maxLength={128} disabled={busy} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
      </form> : <p>Open the reset link from your email, or request a new one.</p>}
    <div className="account-footer">
      <Link className="text-link" to="/signin">Back to sign in</Link>
      {!reset && <Link className="text-link" to="/forgot-password">Request a new link</Link>}
    </div>
  </AccountCard>;
}

export function AccountPage() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [nameDraft, setNameDraft] = useState<string>();
  const [nameFeedback, setNameFeedback] = useState<{ message: string; error?: boolean }>();
  if (!auth.data) return <AccountCard title="Account">{auth.error ? <button className="button secondary" onClick={auth.retry}>Retry connection</button> : <p role="status">Loading…</p>}</AccountCard>;
  if (!auth.data.account) return <Navigate to="/signin" replace />;
  const { account, mailConfigured } = auth.data;
  const displayName = nameDraft ?? account.displayName ?? '';

  async function saveDisplayName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNameFeedback(undefined);
    try {
      auth.update(await api<AuthStatus>('/auth/profile', { method: 'PUT', body: { displayName } }));
      setNameDraft(undefined);
      setNameFeedback({ message: 'Display name saved.' });
    } catch (failure) {
      setNameFeedback({ message: (failure as Error).message, error: true });
    } finally {
      setBusy(false);
    }
  }

  async function action(task: 'send-verification' | 'signout') {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      if (task === 'signout') {
        auth.update(await api<AuthStatus>('/auth/signout', { method: 'POST' }));
      } else {
        await api('/auth/send-verification', { method: 'POST' });
        setStatus('Verification email sent. Open the link in your inbox to confirm your address.');
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <AccountCard title="Your account">
    <div className="account-email"><Mail size={18} aria-hidden="true" /><strong>{account.email}</strong></div>
    <form className="account-form" onSubmit={saveDisplayName}>
      <label htmlFor="profile-display-name">Display name</label>
      <input id="profile-display-name" autoComplete="nickname" value={displayName} required
        maxLength={displayNameMaxLength} disabled={busy} onChange={(event) => {
          setNameDraft(event.target.value);
          setNameFeedback(undefined);
        }} />
      <button className="button secondary" disabled={busy || !displayName.trim() || displayName.trim() === account.displayName}>Save name</button>
      {nameFeedback && <p className={nameFeedback.error ? 'error' : 'success'}
        role={nameFeedback.error ? 'alert' : 'status'}>{nameFeedback.message}</p>}
    </form>
    <div className="account-verification">
      {account.emailVerified ? <p className="success"><CircleCheck size={18} aria-hidden="true" /> Email verified</p> : <>
        <h2>Verify your email</h2>
        <p>{mailConfigured ? 'Confirm your address to receive study-plan reminders.' : 'Email delivery must be configured on the StudieBerry server before verification is available.'}</p>
        {mailConfigured && <button className="button primary" onClick={() => action('send-verification')} disabled={busy}>Send verification email</button>}
      </>}
      {status && <p className="success" role="status">{status}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    <div className="account-footer"><Link className="text-link" to="/">Learning dashboard</Link>
      <button className="button secondary" onClick={() => action('signout')} disabled={busy}>Sign out</button>
    </div>
  </AccountCard>;
}

export function VerifyEmailPage() {
  const { hash } = useLocation();
  const auth = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState('');
  const token = hash.slice(1);

  async function verify() {
    setBusy(true);
    setError('');
    try {
      await api('/auth/verify-email', { method: 'POST', body: { token } });
      setVerified(true);
      navigate('/verify-email', { replace: true });
      const status = await api<AuthStatus>('/auth/me').catch(() => undefined);
      if (status) auth.update(status);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <AccountCard title="Verify your email">
    {verified ? <p className="success" role="status"><CircleCheck size={18} aria-hidden="true" /> Your email is verified.</p> : <>
      <p>{token ? 'Confirm this email address for StudieBerry study reminders.' : 'Open the verification link from your email.'}</p>
      {token && <button className="button primary" onClick={verify} disabled={busy}>{busy ? 'Verifying…' : 'Confirm email'}</button>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <Link className="text-link" to="/account">Continue to account</Link>
  </AccountCard>;
}

function ReminderSettings({ id, active, mailConfigured, email }: { id: string; active: boolean; mailConfigured: boolean; email: string }) {
  const path = `/classrooms/${id}/reminder`;
  const reminder = useData<{ time: string | null }>(path);
  const [selection, setSelection] = useState<ReminderTime>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const selectedTime = selection ?? readReminderTime(reminder.data?.time ?? '18:00');
  const time = reminderTimeValue(selectedTime);
  const canSchedule = active && mailConfigured;

  async function save(next: string | null) {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      reminder.update(await api<{ time: string | null }>(path, { method: 'PUT', body: { time: next } }));
      setSelection(undefined);
      setStatus(next === null ? 'Reminder turned off.' : 'Reminder saved.');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!reminder.data) return <>
    <p role={reminder.error ? 'alert' : 'status'}>{reminder.error ?? 'Loading reminder…'}</p>
    {reminder.error && <button className="text-link" onClick={reminder.retry}>Retry reminder</button>}
  </>;
  return <>
    {reminder.data.time ? <p className="reminder-email">Daily at {reminder.data.time} India time · {email}</p> :
      canSchedule && <p className="reminder-email">Send your study plan to {email}.</p>}
    {!active && <p>Reminders are paused while this classroom is archived or complete.</p>}
    {!mailConfigured && <p>Email delivery is unavailable until SMTP is configured.</p>}
    <form className="reminder-form" onSubmit={(event) => {
      event.preventDefault();
      if (canSchedule && !busy && time) void save(time);
    }}>
      {canSchedule && <ReminderTimePicker value={selectedTime} onChange={setSelection} disabled={busy} daily />}
      <div className="reminder-actions">
        {canSchedule && <button className="button primary" disabled={busy || !time}>Save reminder</button>}
        {reminder.data.time && <button className="button secondary" type="button" onClick={() => save(null)} disabled={busy}>Turn off</button>}
      </div>
    </form>
    {status && <p className="success" role="status">{status}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

export function ClassroomReminder({ id, active }: { id: string; active: boolean }) {
  const { data } = useAuth();
  if (!data || (!active && !data.account?.emailVerified)) return null;
  const { account, mailConfigured } = data;
  return <section className="panel reminder-panel" aria-labelledby="reminder-heading">
    <div className="section-heading"><h2 id="reminder-heading">Daily email reminder</h2><span className="heading-icon"><Mail size={19} aria-hidden="true" /></span></div>
    {!account ? <Link className="text-link" to="/signin">Sign in to set a reminder</Link> :
      account.emailVerified ? <ReminderSettings key={id} id={id} active={active} mailConfigured={mailConfigured} email={account.email} /> :
      mailConfigured ? <Link className="text-link" to="/account">Verify your email to set a reminder</Link> :
      <p>Email delivery is unavailable until SMTP is configured.</p>}
  </section>;
}
