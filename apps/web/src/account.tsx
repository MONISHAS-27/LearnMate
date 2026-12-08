import { BookOpen, CircleCheck, Mail } from 'lucide-react';
import { createContext, useContext, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import { useData } from './use-data';

interface Account {
  id: string;
  email: string;
  emailVerified: boolean;
}

interface AuthStatus {
  account: Account | null;
  mailConfigured: boolean;
}

const AuthContext = createContext<ReturnType<typeof useData<AuthStatus>> | null>(null);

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

export function SignInPage({ signup = false }: { signup?: boolean }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (auth.data?.account) return <Navigate to={signup ? '/account' : '/'} replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = event.currentTarget;
    const fields = new FormData(form);
    const emailInput = form.elements.namedItem('email') as HTMLInputElement;
    const email = String(fields.get('email')).trim();
    const password = String(fields.get('password'));
    if (!emailInput.validity.valid) {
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
      const result = await api<AuthStatus>(signup ? '/auth/signup' : '/auth/signin', { method: 'POST', body: { email, password } });
      auth.update(result);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <AccountCard title={signup ? 'Create your account' : 'Sign in to LearnMate'}>
    <p>{signup ? 'Keep your classrooms, progress, and diary together in one account.' : 'Pick up your study plan, progress, and diary.'}</p>
    <form className="account-form" onSubmit={submit} noValidate>
      <label htmlFor="account-email">Email address</label>
      <input id="account-email" name="email" type="email" autoComplete="email"
        required maxLength={254} disabled={busy} />
      <label htmlFor="account-password">Password</label>
      <input id="account-password" name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'}
        required minLength={signup ? 8 : undefined}
        maxLength={128} disabled={busy} aria-describedby={signup ? 'password-help' : undefined} />
      {signup && <>
        <p id="password-help" className="field-hint">Use at least 8 characters.</p>
        <label htmlFor="account-confirm">Confirm password</label>
        <input id="account-confirm" name="confirm-password" type="password" autoComplete="new-password"
          required maxLength={128} disabled={busy} />
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary" disabled={busy || !auth.data}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
      {auth.error && <button className="button secondary" type="button" onClick={auth.retry}>Retry connection</button>}
    </form>
    <p className="account-alternate">{signup ? 'Already have an account?' : 'New to LearnMate?'}{' '}
      <Link className="text-link" to={signup ? '/signin' : '/signup'}>{signup ? 'Sign in' : 'Create an account'}</Link>
    </p>
  </AccountCard>;
}

export function AccountPage() {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  if (!auth.data) return <AccountCard title="Account">{auth.error ? <button className="button secondary" onClick={auth.retry}>Retry connection</button> : <p role="status">Loading…</p>}</AccountCard>;
  if (!auth.data.account) return <Navigate to="/signin" replace />;
  const { account, mailConfigured } = auth.data;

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
    <div className="account-verification">
      {account.emailVerified ? <p className="success"><CircleCheck size={18} aria-hidden="true" /> Email verified</p> : <>
        <h2>Verify your email</h2>
        <p>{mailConfigured ? 'Confirm your address to receive study-plan reminders.' : 'Email delivery must be configured on the LearnMate server before verification is available.'}</p>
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
      <p>{token ? 'Confirm this email address for LearnMate study reminders.' : 'Open the verification link from your email.'}</p>
      {token && <button className="button primary" onClick={verify} disabled={busy}>{busy ? 'Verifying…' : 'Confirm email'}</button>}
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <Link className="text-link" to="/account">Continue to account</Link>
  </AccountCard>;
}

function ReminderSettings({ id, active, mailConfigured, email }: { id: string; active: boolean; mailConfigured: boolean; email: string }) {
  const path = `/classrooms/${id}/reminder`;
  const reminder = useData<{ time: string | null }>(path);
  const [selection, setSelection] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const time = selection ?? reminder.data?.time ?? '18:00';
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
    <form className="reminder-form" onSubmit={(event) => { event.preventDefault(); void save(time); }}>
      {canSchedule && <><div><label htmlFor="reminder-time">Daily time · India time</label>
        <input id="reminder-time" type="time" value={time} onChange={(event) => setSelection(event.target.value)} required disabled={busy} /></div>
        <button className="button primary" disabled={busy}>Save reminder</button></>}
      {reminder.data.time && <button className="button secondary" type="button" onClick={() => save(null)} disabled={busy}>Turn off</button>}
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
