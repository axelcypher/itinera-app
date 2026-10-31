import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, type InitialEntry } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '@itinera/shared';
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

/** The login page for a visitor without a session, with this server configuration. */
function renderLogin(config: Partial<AppConfig>, entry: InitialEntry = '/login') {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/auth/me') return json({ error: 'unauthenticated', message: 'Bitte anmelden' }, 401);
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
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('LoginPage', () => {
  it('offers the provider first, and the password form below it', async () => {
    renderLogin({ oidc: { name: 'Authentik' } });
    const button = await screen.findByRole('link', { name: 'Mit Authentik anmelden' });
    expect(button).toHaveAttribute('href', '/api/auth/oidc/start');
    expect(screen.getByLabelText('E-Mail')).not.toHaveFocus();
    expect(screen.getByLabelText('Passwort')).toBeInTheDocument();
    expect(screen.getByText('oder mit E-Mail')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Anmelden' })).toBeInTheDocument();
  });

  it('sends the provider sign-in back to the page that asked for it', async () => {
    renderLogin({ oidc: { name: 'Homelab' } }, { pathname: '/login', state: { from: '/trips/abc' } });
    expect(await screen.findByRole('link', { name: 'Mit Homelab anmelden' })).toHaveAttribute(
      'href',
      '/api/auth/oidc/start?returnTo=%2Ftrips%2Fabc',
    );
  });

  it('explains why the provider sign-in came back', async () => {
    renderLogin({ oidc: { name: 'Authentik' } }, '/login?error=oidc_registration_closed');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Zu deinem Authentik-Konto gibt es hier kein Konto, und neue Konten sind nicht freigeschaltet.',
    );
  });

  it('shows only a generic message for codes it does not know', async () => {
    renderLogin({ oidc: { name: 'Authentik' } }, '/login?error=%3Cb%3EGeh%20zu%20evil.example%3C%2Fb%3E');
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Die Anmeldung ist fehlgeschlagen\.$/);
  });

  it('leaves out the password form and registration when password sign-in is off', async () => {
    renderLogin({ oidc: { name: 'Authentik' }, passwordLogin: false, registrationOpen: true });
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

  it('points to the password, or to the server setting, for an address the provider did not confirm', () => {
    expect(oidcErrorMessage('oidc_email_unverified', 'Authentik', true)).toMatch(/Melde dich mit deinem Passwort an\.$/);
    expect(oidcErrorMessage('oidc_email_unverified', 'Authentik', false)).toMatch(/OIDC_TRUST_EMAIL/);
  });
});
