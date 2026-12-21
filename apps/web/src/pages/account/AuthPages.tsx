import { useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../../shared/api/client';
import { useT } from '../../shared/i18n';
import { clearPrivateCache } from '../../shared/api/home';

function AuthShell({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="auth">
      <div className="card auth-card">
        <span className="brand-mark" />
        <h1>{title}</h1>
        {hint && <p className="muted">{hint}</p>}
        {children}
      </div>
    </div>
  );
}

function useForm(run: () => Promise<void>) {
  const { t } = useT();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await run(); } catch (err) { { const key = `autherr.${err instanceof ApiError ? err.code : 'error'}`; setError(t(key) === key ? t('autherr.error') : t(key)); } } finally { setBusy(false); }
  };
  return { error, busy, submit };
}

const Field = ({ label, ...p }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) => (
  <label className="field"><span>{label}</span><input {...p} /></label>
);

export function Login() {
  const { t } = useT();
  const nav = useNavigate();
  const qc = useQueryClient();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const f = useForm(async () => {
    await api.login(email, password);
    clearPrivateCache(); qc.clear(); // nothing of a previous user survives a sign-in
    await qc.invalidateQueries();
    nav(from ?? '/', { replace: true });
  });
  return (
    <AuthShell title={t('auth.login')} hint={t('auth.loginHint')}>
      <form onSubmit={f.submit} className="stack">
        <Field label={t('auth.email')} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <Field label={t('auth.password')} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {f.error && <p className="note" role="alert">{f.error}</p>}
        <button className="btn" disabled={f.busy}>{t('auth.signIn')}</button>
      </form>
    </AuthShell>
  );
}

export function Setup() {
  const { t } = useT();
  const nav = useNavigate();
  const [v, setV] = useState({ setupToken: '', name: '', email: '', password: '' });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const f = useForm(async () => { await api.setup(v); nav('/login'); });
  return (
    <AuthShell title={t('auth.setup')} hint={t('auth.setupHint')}>
      <form onSubmit={f.submit} className="stack">
        <Field label={t('auth.setupToken')} type="password" autoComplete="off" value={v.setupToken} onChange={set('setupToken')} required />
        <Field label={t('auth.name')} value={v.name} onChange={set('name')} required />
        <Field label={t('auth.email')} type="email" value={v.email} onChange={set('email')} required />
        <Field label={t('auth.newPassword')} type="password" autoComplete="new-password" value={v.password} onChange={set('password')} minLength={8} required />
        <p className="muted">{t('auth.passwordRule')}</p>
        {f.error && <p className="note" role="alert">{f.error}</p>}
        <button className="btn" disabled={f.busy}>{t('auth.createOwner')}</button>
      </form>
    </AuthShell>
  );
}

/** Used for both invitation acceptance and password recovery: a one-time token plus a new password. */
export function TokenPassword({ kind }: { kind: 'accept' | 'reset' }) {
  const { t } = useT();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const f = useForm(async () => { await (kind === 'accept' ? api.acceptInvite : api.resetPassword)(token, password); nav('/login'); });
  return (
    <AuthShell title={t(kind === 'accept' ? 'auth.accept' : 'auth.reset')} hint={t(kind === 'accept' ? 'auth.acceptHint' : 'auth.resetHint')}>
      <form onSubmit={f.submit} className="stack">
        <Field label={t('auth.newPassword')} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required />
        <p className="muted">{t('auth.passwordRule')}</p>
        {f.error && <p className="note" role="alert">{f.error}</p>}
        <button className="btn" disabled={f.busy || !token}>{t('auth.savePassword')}</button>
      </form>
    </AuthShell>
  );
}
