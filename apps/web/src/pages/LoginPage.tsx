import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Logo } from '../components/Logo';
import { Button } from '../components/ui/Button';
import { api, errorMessage } from '../lib/api';
import { keys, useConfig } from '../lib/queries';
import { useMe } from '../lib/session';

export function LoginPage() {
  const me = useMe();
  const config = useConfig();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me.isPending) return <FullPageSpinner />;
  if (me.data) return <Navigate to="/" replace />;

  const registrationOpen = config.data?.registrationOpen ?? false;
  const isRegister = mode === 'register' && registrationOpen;
  const target = (location.state as { from?: string } | null)?.from ?? '/';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const user = isRegister
        ? await api.register(email, name, password, config.data?.setupTokenRequired ? setupToken : undefined)
        : await api.login(email, password);
      queryClient.setQueryData(keys.me, user);
      // The config carries the Maps key only for signed-in users.
      await queryClient.invalidateQueries({ queryKey: keys.config });
      navigate(target, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-sm">
        <Logo className="mb-8 justify-center" />
        <form onSubmit={submit} className="rounded-2xl bg-white p-6 shadow-card">
          <h1 className="mb-1 text-2xl font-extrabold">{isRegister ? 'Konto anlegen' : 'Willkommen zurück'}</h1>
          <p className="mb-6 text-sm text-ink-muted">
            {isRegister ? 'Dein persönlicher Reiseplaner.' : 'Melde dich an, um deine Reisen zu planen.'}
          </p>
          {isRegister && (
            <div className="mb-4">
              <label className="label" htmlFor="name">
                Name
              </label>
              <input
                id="name"
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoComplete="name"
              />
            </div>
          )}
          <div className="mb-4">
            <label className="label" htmlFor="email">
              E-Mail
            </label>
            <input
              id="email"
              type="email"
              className="input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus
            />
          </div>
          <div className="mb-6">
            <label className="label" htmlFor="password">
              Passwort
            </label>
            <input
              id="password"
              type="password"
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={isRegister ? 8 : 1}
              autoComplete={isRegister ? 'new-password' : 'current-password'}
            />
          </div>
          {isRegister && config.data?.setupTokenRequired && (
            <div className="-mt-2 mb-6">
              <label className="label" htmlFor="setup-token">
                Einrichtungscode
              </label>
              <input
                id="setup-token"
                className="input"
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                required
                autoComplete="off"
              />
              <p className="mt-1 text-xs text-ink-muted">Steht in der Server-Konfiguration (SETUP_TOKEN).</p>
            </div>
          )}
          {error && (
            <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <Button type="submit" loading={busy} className="w-full">
            {isRegister ? 'Registrieren' : 'Anmelden'}
          </Button>
          {registrationOpen && (
            <button
              type="button"
              onClick={() => setMode(isRegister ? 'login' : 'register')}
              className="mt-4 w-full text-center text-sm font-medium text-brand-600 hover:underline"
            >
              {isRegister ? 'Ich habe schon ein Konto' : 'Neues Konto anlegen'}
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
