import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiToken } from '@itinera/shared';
import { ToastProvider } from '../../components/ui/Toast';
import { AssistantDialog } from './AssistantDialog';

const json = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const SECRET = `itn_${'x'.repeat(43)}`;
const laptop: ApiToken = {
  id: '70ce0000-0000-4000-8000-000000000001',
  name: 'Laptop',
  createdAt: '2026-05-01T08:00:00.000Z',
  lastUsedAt: '2026-05-02T09:30:00.000Z',
  readOnly: false,
};

function setup(initial: ApiToken[]) {
  let list = [...initial];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (url === '/api/tokens' && method === 'GET') return json(list);
    if (url === '/api/tokens' && method === 'POST') {
      const { name, readOnly } = JSON.parse(String(init!.body)) as { name: string; readOnly: boolean };
      const created = {
        id: '70ce0000-0000-4000-8000-000000000002',
        name,
        createdAt: '2026-05-03T10:00:00.000Z',
        lastUsedAt: null,
        readOnly,
      };
      list = [created, ...list];
      return json({ ...created, token: SECRET }, 201);
    }
    const id = /^\/api\/tokens\/(.+)$/.exec(url)?.[1];
    if (id && method === 'DELETE') {
      list = list.filter((t) => t.id !== id);
      return json(undefined, 204);
    }
    return json({ error: 'not_found', message: 'nicht gefunden' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  const view = (open = true) => (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AssistantDialog open={open} onClose={onClose} />
      </ToastProvider>
    </QueryClientProvider>
  );
  const result = render(view());
  return { fetchMock, writeText, onClose, rerender: (open: boolean) => result.rerender(view(open)) };
}

describe('AI assistant (MCP) tokens', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (navigator as { clipboard?: unknown }).clipboard;
  });

  it('lists the tokens with their last use and shows the MCP address', async () => {
    setup([laptop, { ...laptop, id: '70ce0000-0000-4000-8000-000000000003', name: 'Desktop', lastUsedAt: null }]);
    const list = await screen.findByRole('list');
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringMatching(/Laptop.*zuletzt benutzt 2\. Mai 2026/),
      expect.stringMatching(/Desktop.*noch nicht benutzt/),
    ]);
    expect(screen.getByLabelText('MCP-Adresse')).toHaveValue(`${window.location.origin}/mcp`);
    // The name field is ready for a new token.
    expect(screen.getByLabelText('Neuer Zugriff')).toHaveFocus();
  });

  it('shows a new token once, with a ready Claude Code command, and copies it', async () => {
    const user = userEvent.setup();
    const { fetchMock, writeText, rerender } = setup([]);
    expect(await screen.findByText('Noch kein Zugriff erstellt.')).toBeInTheDocument();

    const name = screen.getByLabelText('Neuer Zugriff');
    await user.clear(name);
    await user.type(name, 'Claude am Laptop');
    await user.click(screen.getByRole('button', { name: 'Token erstellen' }));

    const token = await screen.findByLabelText('Zugriffstoken');
    expect(token).toHaveValue(SECRET);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/tokens',
      expect.objectContaining({ method: 'POST', body: '{"name":"Claude am Laptop","readOnly":false}' }),
    );
    // Announced to screen readers.
    expect(screen.getByText('Zugriffstoken „Claude am Laptop“ erstellt.')).toHaveAttribute('role', 'status');
    expect(screen.getByLabelText('Befehl für Claude Code')).toHaveValue(
      `claude mcp add --transport http --scope user itinera ${window.location.origin}/mcp --header "Authorization: Bearer ${SECRET}"`,
    );
    const copy = screen.getByRole('button', { name: 'Zugriffstoken kopieren' });
    expect(copy).toHaveFocus();
    await user.click(copy);
    expect(writeText).toHaveBeenCalledWith(SECRET);
    expect(await screen.findByText('Token kopiert')).toBeInTheDocument();
    // Listed without the secret.
    expect(within(screen.getByRole('list')).getByText('Claude am Laptop')).toBeInTheDocument();

    // Gone for good once the dialog is done with it.
    await user.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.queryByLabelText('Zugriffstoken')).not.toBeInTheDocument();
    // The button is gone: focus goes back to the form.
    expect(screen.getByLabelText('Neuer Zugriff')).toHaveFocus();
    rerender(false);
    rerender(true);
    expect(await screen.findByLabelText('Neuer Zugriff')).toBeInTheDocument();
    expect(screen.queryByDisplayValue(SECRET)).not.toBeInTheDocument();
  });

  it('creates a read-only token when asked to, and marks it in the list', async () => {
    const user = userEvent.setup();
    const { fetchMock } = setup([laptop]);
    expect(within(await screen.findByRole('list')).queryByText('Nur lesen')).not.toBeInTheDocument();
    const name = screen.getByLabelText('Neuer Zugriff');

    await user.clear(name);
    await user.type(name, 'Website');
    const readOnly = screen.getByRole('checkbox', { name: /Nur lesen/ });
    expect(readOnly).not.toBeChecked();
    await user.click(readOnly);
    await user.click(screen.getByRole('button', { name: 'Token erstellen' }));

    expect(await screen.findByLabelText('Zugriffstoken')).toHaveValue(SECRET);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/tokens',
      expect.objectContaining({ method: 'POST', body: '{"name":"Website","readOnly":true}' }),
    );
    expect(screen.getByText(/Nur-Lese-Token „Website“ erstellt/)).toBeInTheDocument();
    expect(screen.getByText(/kann deine Reisen lesen –/)).toBeInTheDocument();
    const items = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(within(items[0]!).getByText('Website')).toBeInTheDocument();
    expect(within(items[0]!).getByText('Nur lesen')).toBeInTheDocument();
    expect(within(items[1]!).queryByText('Nur lesen')).not.toBeInTheDocument();
    // The next one is a full token again unless asked for.
    await user.click(screen.getByRole('button', { name: 'Fertig' }));
    expect(screen.getByRole('checkbox', { name: /Nur lesen/ })).not.toBeChecked();
  });

  it('revokes a token after confirming', async () => {
    const user = userEvent.setup();
    const { fetchMock } = setup([laptop]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    const revoke = await screen.findByRole('button', { name: '„Laptop“ widerrufen' });

    await user.click(revoke);
    expect(confirm).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining(laptop.id), expect.anything());

    confirm.mockReturnValueOnce(true);
    await user.click(revoke);
    expect(fetchMock).toHaveBeenCalledWith(`/api/tokens/${laptop.id}`, expect.objectContaining({ method: 'DELETE' }));
    expect(await screen.findByText('„Laptop“ widerrufen')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('list')).not.toBeInTheDocument());
    expect(screen.getByText('Noch kein Zugriff erstellt.')).toBeInTheDocument();
    // The last one gone: focus lands on the list's heading instead of getting lost.
    expect(screen.getByRole('heading', { name: 'Aktive Zugriffe' })).toHaveFocus();
  });

  it('moves focus to the next token after revoking one', async () => {
    const user = userEvent.setup();
    const desktop = { ...laptop, id: '70ce0000-0000-4000-8000-000000000003', name: 'Desktop' };
    const tablet = { ...laptop, id: '70ce0000-0000-4000-8000-000000000004', name: 'Tablet' };
    setup([laptop, desktop, tablet]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await user.click(await screen.findByRole('button', { name: '„Desktop“ widerrufen' }));
    await waitFor(() => expect(screen.queryByText('Desktop')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '„Tablet“ widerrufen' })).toHaveFocus();
    // At the end of the list, the one before it.
    await user.click(screen.getByRole('button', { name: '„Tablet“ widerrufen' }));
    await waitFor(() => expect(screen.queryByText('Tablet')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '„Laptop“ widerrufen' })).toHaveFocus();
  });
});
