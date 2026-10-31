import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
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
  oidc: { name: 'Authentik', linked: false },
  passwordLogin: true,
};

function renderMenu(config: AppConfig, link: () => Response = () => json({ url: 'https://auth.example.net/authorize?x=1' })) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/me') return json({ user: { id: 'u1', email: 'reisende@example.com', name: 'Reisende' } });
    if (url === '/api/config') return json(config);
    if (url === '/api/auth/oidc/link' && init?.method === 'POST') return link();
    return json({ error: 'not_found', message: 'Nicht gefunden' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/trips/abc?tab=map']}>
          <UserMenu />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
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

  it('shows a linked account as such', async () => {
    renderMenu({ ...CONFIG, oidc: { name: 'Authentik', linked: true } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    expect(await screen.findByRole('menuitem', { name: 'Mit Authentik verknüpft' })).toBeDisabled();
    expect(screen.queryByRole('menuitem', { name: 'Mit Authentik verknüpfen' })).not.toBeInTheDocument();
  });

  it('offers no linking without a provider', async () => {
    renderMenu({ ...CONFIG, oidc: null });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Benutzermenü' }));
    expect(await screen.findByRole('menuitem', { name: 'Abmelden' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Authentik/ })).not.toBeInTheDocument();
  });
});
