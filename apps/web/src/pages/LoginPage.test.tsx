import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OIDC_ERROR_CODES, type AppConfig, type User } from '@itinera/shared';
import { LoginPage, oidcErrorMessage } from './LoginPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const CONFIG: AppConfig = {
  placesProvider: 'mock',
  mapsApiKey: null,
  mapId: null,
  registrationOpen: false,
  setupTokenRequired: false,
  photos: null,
  oidc: null,
  passwordLogin: true,
};
const AUTHENTIK = { name: 'Authentik', linked: false };
const USER: User = { id: 'u1', email: 'reisende@example.com', name: 'Reisende' };

/** The login page with this server configuration, for a visitor without a session unless `user` is given. */
function renderLogin(config: Partial<AppConfig>, entry: InitialEntry = '/login', user: User | null = null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/me') {
        return user ? json({ user }) : json({ error: 'unauthenticated', message: 'Bitte anmelden' }, 401);
      }
      if (url === '/api/config') return json({ ...CONFIG, ...config });
      return json({ error: 'not_found', message: 'Nicht gefunden' }, 404);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<h1>Meine Reisen</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('LoginPage', () => {
  it('offers the provider first, and the password form below it', async () => {
    renderLogin({ oidc: AUTHENTIK });
    const button = await screen.findByRole('link', { name: 'Mit Authentik anmelden' });
    expect(button).toHaveAttribute('href', '/api/auth/oidc/start');
    expect(screen.getByLabelText('E-Mail')).not.toHaveFocus();
    expect(screen.getByLabelText('Passwort')).toBeInTheDocument();
    expect(screen.getByText('oder mit E-Mail')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anmelden' })).toBeInTheDocument();
  });

  it('sends the provider sign-in back to the page that asked for it', async () => {
    renderLogin({ oidc: { name: 'Homelab', linked: false } }, { pathname: '/login', state: { from: '/trips/abc' } });
    expect(await screen.findByRole('link', { name: 'Mit Homelab anmelden' })).toHaveAttribute(
      'href',
      '/api/auth/oidc/start?returnTo=%2Ftrips%2Fabc',
    );
  });

  it('explains why the provider sign-in came back', async () => {
    renderLogin({ oidc: { name: 'Mein Homelab', linked: false } }, '/login?error=oidc_registration_closed');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Mit deinem Konto bei Mein Homelab ist hier noch kein Konto verknüpft, und neue Konten können nicht angelegt werden.',
    );
  });

  it('shows only a generic message for codes it does not know, prototype keys included', async () => {
    renderLogin({ oidc: AUTHENTIK }, '/login?error=%3Cb%3EGeh%20zu%20evil.example%3C%2Fb%3E');
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Die Anmeldung ist fehlgeschlagen\.$/);
    for (const code of ['__proto__', 'toString', 'constructor', 'hasOwnProperty', 'valueOf']) {
      expect(oidcErrorMessage(code, 'Authentik', true)).toBe('Die Anmeldung ist fehlgeschlagen.');
    }
  });

  it('renders the page for a prototype key in the URL', async () => {
    renderLogin({ oidc: AUTHENTIK }, '/login?error=__proto__');
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Die Anmeldung ist fehlgeschlagen\.$/);
    expect(screen.getByRole('link', { name: 'Mit Authentik anmelden' })).toBeInTheDocument();
  });

  it('has a message for every code the server sends', () => {
    for (const code of OIDC_ERROR_CODES) {
      expect(oidcErrorMessage(code, 'Authentik', true)).not.toBe('Die Anmeldung ist fehlgeschlagen.');
    }
  });

  it('shows a signed-in user why the provider refused, instead of quietly going home', async () => {
    renderLogin({ oidc: AUTHENTIK }, '/login?error=oidc_identity_taken', USER);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Dein Konto bei Authentik ist schon mit einem anderen Itinera-Konto verknüpft.',
    );
    expect(screen.getByRole('link', { name: 'Weiter zu deinen Reisen' })).toHaveAttribute('href', '/');
  });

  it('sends a signed-in user without an error on to the app', async () => {
    renderLogin({ oidc: AUTHENTIK }, '/login', USER);
    expect(await screen.findByRole('heading', { name: 'Meine Reisen' })).toBeInTheDocument();
  });

  it('leaves out the password form and registration when password sign-in is off', async () => {
    renderLogin({ oidc: AUTHENTIK, passwordLogin: false, registrationOpen: true });
    expect(await screen.findByRole('link', { name: 'Mit Authentik anmelden' })).toBeInTheDocument();
    expect(screen.queryByLabelText('E-Mail')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Passwort')).not.toBeInTheDocument();
    expect(screen.queryByText('oder mit E-Mail')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Neues Konto anlegen' })).not.toBeInTheDocument();
  });

  it('keeps the plain password form without a provider', async () => {
    renderLogin({ registrationOpen: true });
    expect(await screen.findByLabelText('E-Mail')).toHaveFocus();
    expect(screen.queryByRole('link', { name: /anmelden/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Neues Konto anlegen' })).toBeInTheDocument();
  });

  it('points to linking, or to the server setting, for an address the provider did not confirm', () => {
    expect(oidcErrorMessage('oidc_email_unverified', 'Authentik', true)).toMatch(/im Benutzermenü mit Authentik\.$/);
    expect(oidcErrorMessage('oidc_email_unverified', 'Authentik', false)).toMatch(/OIDC_TRUST_EMAIL/);
    expect(oidcErrorMessage('oidc_setup_token', 'Authentik', true)).toMatch(/Einrichtungscode/);
    expect(oidcErrorMessage('oidc_setup_token', 'Authentik', false)).toMatch(/OIDC_ALLOWED_GROUPS/);
  });
});
