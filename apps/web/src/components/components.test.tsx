import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlaceSearch } from './PlaceSearch';
import { InlineText } from './ui/InlineText';

const withQuery = (ui: ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
};

afterEach(() => vi.unstubAllGlobals());

describe('PlaceSearch', () => {
  it('suggests places and hands back the choice with its session token', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/api/places/autocomplete?q=Lis');
      return new Response(
        JSON.stringify([
          { placeId: 'mock_lisbon_city', primaryText: 'Lissabon', secondaryText: 'Portugal', types: [] },
          { placeId: 'mock_lx_factory', primaryText: 'LX Factory', secondaryText: 'Lissabon', types: [] },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    const onSelect = vi.fn();
    withQuery(<PlaceSearch onSelect={onSelect} />);

    const user = userEvent.setup();
    await user.type(screen.getByRole('combobox'), 'Lis');
    expect(await screen.findByText('LX Factory')).toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');

    expect(onSelect).toHaveBeenCalledTimes(1);
    const selection = onSelect.mock.calls[0]![0];
    expect(selection.suggestion.placeId).toBe('mock_lx_factory');
    expect(selection.sessionToken).toMatch(/^[0-9a-f-]{36}$/);
    expect(fetchMock.mock.calls[0]![0]).toContain(`session=${selection.sessionToken}`);
    expect(screen.getByRole('combobox')).toHaveValue('');
  });

  it('shows the server message when the lookup fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'places_unavailable', message: 'Google Maps ist nicht konfiguriert' }), {
            status: 503,
          }),
      ),
    );
    withQuery(<PlaceSearch onSelect={() => undefined} />);
    await userEvent.setup().type(screen.getByRole('combobox'), 'Rom');
    expect(await screen.findByText('Google Maps ist nicht konfiguriert')).toBeInTheDocument();
  });
});

describe('InlineText', () => {
  it('saves on blur only when the text changed', async () => {
    const onSave = vi.fn();
    render(<InlineText value="Alt" onSave={onSave} ariaLabel="Titel" />);
    const user = userEvent.setup();
    const input = screen.getByLabelText('Titel');
    await user.click(input);
    await user.tab();
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, 'Neu{Enter}');
    expect(onSave).toHaveBeenCalledWith('Neu');
  });

  it('reverts on Escape and refuses an empty required value', async () => {
    const onSave = vi.fn();
    render(<InlineText value="Alt" onSave={onSave} ariaLabel="Titel" required />);
    const user = userEvent.setup();
    const input = screen.getByLabelText('Titel');
    await user.clear(input);
    await user.type(input, 'Zwischenstand{Escape}');
    await waitFor(() => expect(input).toHaveValue('Alt'));
    await user.clear(input);
    await user.tab();
    expect(input).toHaveValue('Alt');
    expect(onSave).not.toHaveBeenCalled();
  });
});
