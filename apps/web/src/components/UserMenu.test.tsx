import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '@itinera/shared';
import { leavePage } from '../lib/browser';
import type * as BrowserModule from '../lib/browser';
import { ToastProvider } from './ui/Toast';
import { UserMenu } from './UserMenu';

vi.mock('../lib/browser', async (original) => ({
  ...(await original<typeof BrowserModule>()),
  leavePage: vi.fn(),
}));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const CONFIG: AppConfig = {
  placesProvider: 'mock',
  mapsApiKey: null,
  mapId: null,
  registrationOpen: false,
  setupTokenRequired: false,
  photos: null,
  oidc: { name: 'Authentik', linked: null },
  passwordLogin: true,
};
const LINKED: AppConfig = { ...CONFIG, oidc: { name: 'Authentik', linked: { account: 'b@example.com', canUnlink: true } } };

/** The menu of a signed-in user; the server answers /api/config with `config` (which unlinking changes). */
function renderMenu(
  config: AppConfig,
  link: () => Response = () => json({ url: 'https://auth.example.net/authorize?x=1' }),
  entry = '/trips/abc?tab=map',
) {
  let current = config;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/me') return json({ user: { id: 'u1', email: 'reisende@example.com', name: 'Reisende' } });
    if (url === '/api/config') return json(current);
    if (url === '/api/auth/oidc/link' && init?.method === 'POST') return link();
    if (url === '/api/auth/oidc/link' && init?.method === 'DELETE') {
      current = { ...current, oidc: { name: 'Authentik', linked: null } };
      return new Response(null, { status: 204 });
    }
    return json({ error: 'not_found', message: 'Nicht gefunden' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={[entry]}>
          <UserMenu />
          <Address />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}

/** The router's current address, to see the menu tidy it up. */
function Address() {
  const location = useLocation();
  return <output aria-label="Adresse">{`${location.pathname}${location.search}${location.hash}`}</output>;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(leavePage).mockReset();
});

describe('UserMenu', () => {
  it('links the account to the provider from where the user is', async () => {
    const fetchMock = renderMenu(CONFIG);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mit Authentik verknüpfen' }));

    await vi.waitFor(() => expect(leavePage).toHaveBeenCalledWith('https://auth.example.net/authorize?x=1'));
    const call = fetchMock.mock.calls.find(([url]) => url === '/api/auth/oidc/link')!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ returnTo: '/trips/abc?tab=map' });
    expect(new Headers(call[1]!.headers).get('X-Requested-With')).toBe('itinera');
  });

  it('says when the provider cannot be reached', async () => {
    renderMenu(CONFIG, () => json({ error: 'oidc_unavailable', message: 'Authentik ist gerade nicht erreichbar' }, 503));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mit Authentik verknüpfen' }));
    expect(await screen.findByText('Authentik ist gerade nicht erreichbar')).toBeInTheDocument();
    expect(leavePage).not.toHaveBeenCalled();
  });

  it('shows which provider account is linked, reachable by keyboard but not clickable', async () => {
    renderMenu(LINKED);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    const status = await screen.findByRole('menuitem', { name: 'Mit Authentik verknüpft b@example.com' });
    expect(status).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('menuitem', { name: 'Mit Authentik verknüpfen' })).not.toBeInTheDocument();

    // First entry, then the state, then unlinking.
    await user.keyboard('{ArrowDown}');
    expect(status).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(status).toBeInTheDocument();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Verknüpfung mit Authentik lösen' })).toHaveFocus();
  });

  it('unlinks, and then offers linking again', async () => {
    const fetchMock = renderMenu(LINKED);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Verknüpfung mit Authentik lösen' }));
    expect(await screen.findByText('Verknüpfung mit Authentik gelöst')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([url, init]) => url === '/api/auth/oidc/link' && init?.method === 'DELETE')!;
    expect(new Headers(call[1]!.headers).get('X-Requested-With')).toBe('itinera');

    await user.click(screen.getByRole('button', { name: 'Benutzermenü' }));
    expect(await screen.findByRole('menuitem', { name: 'Mit Authentik verknüpfen' })).toBeInTheDocument();
  });

  it('offers no unlinking when the account would have no way in left', async () => {
    renderMenu({ ...CONFIG, oidc: { name: 'Authentik', linked: { account: null, canUnlink: false } } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    expect(await screen.findByRole('menuitem', { name: 'Mit Authentik verknüpft' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /lösen/ })).not.toBeInTheDocument();
  });

  it('says which provider account was linked when back from the provider, and tidies the address', async () => {
    renderMenu(LINKED, undefined, '/trips/abc?tab=map&oidc=linked#tag-2');
    expect(
      await screen.findByText('Mit Authentik verknüpft: b@example.com. Nicht dein Konto? Im Benutzermenü wieder lösen.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Adresse' })).toHaveTextContent('/trips/abc?tab=map#tag-2');
  });

  it('offers no linking without a provider', async () => {
    renderMenu({ ...CONFIG, oidc: null });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    expect(await screen.findByRole('menuitem', { name: 'Abmelden' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Authentik/ })).not.toBeInTheDocument();
  });
});
