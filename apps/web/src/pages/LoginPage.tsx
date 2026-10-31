import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LogIn } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { OIDC_ERROR_CODES, type OidcErrorCode } from '@itinera/shared';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Logo } from '../components/Logo';
import { Button } from '../components/ui/Button';
import { api, errorMessage } from '../lib/api';
import { keys, useConfig } from '../lib/queries';
import { useMe } from '../lib/session';

const GENERIC_ERROR = 'Die Anmeldung ist fehlgeschlagen.';
const isOidcErrorCode = (code: string): code is OidcErrorCode => (OIDC_ERROR_CODES as readonly string[]).includes(code);

/**
 * Why the sign-in at the provider came back here (`?error=` of the server's redirect). Only the server's own codes
 * get a message (a lookup by key would also find "__proto__" or "toString"); anything else stays generic.
 * "Konto bei …" rather than "…-Konto": the provider's name may have spaces.
 */
export function oidcErrorMessage(code: string, provider: string, passwordLogin: boolean): string {
  if (!isOidcErrorCode(code)) return GENERIC_ERROR;
  const messages: Record<OidcErrorCode, string> = {
    oidc_unavailable: `${provider} ist gerade nicht erreichbar. Bitte versuche es später noch einmal.`,
    oidc_expired: 'Die Anmeldung ist abgelaufen. Bitte versuche es noch einmal.',
    oidc_denied: `Die Anmeldung bei ${provider} wurde abgebrochen.`,
    oidc_failed: `Die Anmeldung bei ${provider} ist fehlgeschlagen. Bitte versuche es noch einmal.`,
    oidc_group: `Dein Konto bei ${provider} hat keinen Zugang zu Itinera.`,
    oidc_no_email: `${provider} hat keine gültige E-Mail-Adresse übermittelt.`,
    oidc_email_unverified:
      `Für diese E-Mail-Adresse gibt es schon ein Konto, aber ${provider} meldet sie nicht als bestätigt. ` +
      (passwordLogin
        ? `Melde dich mit deinem Passwort an und verknüpfe das Konto im Benutzermenü mit ${provider}.`
        : 'Die Verknüpfung muss in der Server-Konfiguration erlaubt werden (OIDC_TRUST_EMAIL).'),
    oidc_registration_closed: `Mit deinem Konto bei ${provider} ist hier noch kein Konto verknüpft, und neue Konten können nicht angelegt werden.`,
    oidc_setup_token: passwordLogin
      ? `Das erste Konto braucht den Einrichtungscode: Lege es mit E-Mail und Einrichtungscode an und verknüpfe es dann im Benutzermenü mit ${provider}.`
      : `Das erste Konto braucht den Einrichtungscode. Über ${provider} geht das nur mit OIDC_ALLOWED_GROUPS in der Server-Konfiguration.`,
    oidc_already_linked: `Dieses Itinera-Konto ist schon mit einem anderen Konto bei ${provider} verknüpft.`,
    oidc_identity_taken: `Dein Konto bei ${provider} ist schon mit einem anderen Itinera-Konto verknüpft.`,
  };
  return messages[code];
}

export function LoginPage() {
  const me = useMe();
  const config = useConfig();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Without the config the page would not know whether to offer the password form at all.
  if (me.isPending || config.isPending) return <FullPageSpinner />;

  const oidc = config.data?.oidc ?? null;
  const passwordLogin = config.data?.passwordLogin ?? true;
  const callbackError = searchParams.get('error');
  const callbackMessage = callbackError && (oidc ? oidcErrorMessage(callbackError, oidc.name, passwordLogin) : GENERIC_ERROR);

  if (me.data) {
    if (!callbackMessage) return <Navigate to="/" replace />;
    // Signed in already (a refused link, or a refused sign-in on top of a session): say why, then go on.
    return (
      <div className="flex min-h-full items-center justify-center bg-canvas px-4 py-12">
        <div className="w-full max-w-sm">
          <Logo className="mb-8 justify-center" />
          <div className="rounded-2xl bg-white p-6 shadow-card">
            <h1 className="mb-4 text-2xl font-extrabold">Das hat nicht geklappt</h1>
            <p role="alert" className="mb-6 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {callbackMessage}
            </p>
            <Link
              to="/"
              replace
              className="inline-flex h-10 w-full items-center justify-center rounded-full bg-brand-500 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-600 active:bg-brand-700"
            >
              Weiter zu deinen Reisen
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const registrationOpen = passwordLogin && (config.data?.registrationOpen ?? false);
  const isRegister = mode === 'register' && registrationOpen;
  const target = (location.state as { from?: string } | null)?.from ?? '/';
  const oidcHref = `/api/auth/oidc/start${target === '/' ? '' : `?returnTo=${encodeURIComponent(target)}`}`;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    // The provider's message is about an earlier attempt.
    if (callbackError) setSearchParams({}, { replace: true, state: location.state });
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
        <div className="rounded-2xl bg-white p-6 shadow-card">
          <h1 className="mb-1 text-2xl font-extrabold">{isRegister ? 'Konto anlegen' : 'Willkommen zurück'}</h1>
          <p className="mb-6 text-sm text-ink-muted">
            {isRegister ? 'Dein persönlicher Reiseplaner.' : 'Melde dich an, um deine Reisen zu planen.'}
          </p>
          {callbackMessage && (
            <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {callbackMessage}
            </p>
          )}
          {oidc && (
            // A full page load: the server sends the browser on to the provider.
            <a
              href={oidcHref}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-brand-500 px-6 text-base font-semibold text-white transition-colors hover:bg-brand-600 active:bg-brand-700"
            >
              <LogIn className="h-5 w-5" aria-hidden />
              Mit {oidc.name} anmelden
            </a>
          )}
          {oidc && passwordLogin && (
            <div className="my-6 flex items-center gap-3 text-xs text-ink-muted">
              <span className="h-px flex-1 bg-gray-200" aria-hidden />
              oder mit E-Mail
              <span className="h-px flex-1 bg-gray-200" aria-hidden />
            </div>
          )}
          {passwordLogin && (
            <form onSubmit={submit}>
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
                  // With a provider, its button comes first; focus would skip past it.
                  autoFocus={!oidc}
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
              <Button type="submit" loading={busy} variant={oidc ? 'secondary' : 'primary'} className="w-full">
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
          )}
        </div>
      </div>
    </div>
  );
}
