import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TripSummary } from '@itinera/shared';
import { ToastProvider } from '../components/ui/Toast';
import { keys } from '../lib/queries';
import { trip as makeTrip } from '../test/fixtures';
import { HomePage } from './HomePage';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

// Today is 15 April 2026 (test/setup.ts).
const summary = (title: string, startDate: string, endDate: string): TripSummary => ({
  ...makeTrip({ title, startDate, endDate }),
  placeCount: 3,
});
const TRIPS = [
  summary('Lissabon', '2025-05-01', '2025-05-05'),
  summary('Japan', '2026-03-01', '2026-03-20'),
  summary('Wien', '2026-05-20', '2026-05-22'),
  summary('Rom', '2026-06-01', '2026-06-04'),
  summary('Norwegen', '2026-07-10', '2026-07-24'),
  summary('Island', '2026-08-01', '2026-08-10'),
];

function renderHome(trips: TripSummary[] = TRIPS) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => json({})),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(keys.trips, trips);
  client.setQueryData(keys.me, { id: 'u1', email: 'ich@example.com', name: 'Ich' });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter>
          <HomePage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const timeline = () => screen.getByRole('list', { name: 'Zeitleiste deiner Reisen' });
const stops = () => within(timeline()).getAllByRole('listitem');

describe('home page', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('shows the trips on a timeline with today between the last trip and the next three', async () => {
    renderHome();
    expect(screen.getByRole('button', { name: 'Zeitleiste' })).toHaveAttribute('aria-pressed', 'true');
    expect(stops().map((stop) => stop.textContent)).toEqual([
      // The fold's "+1" is for the eye only; its name says it.
      expect.stringMatching(/1 frühere Reise$/),
      expect.stringMatching(/^Japan1\.–20\. März 2026vor 26 Tagen/),
      'HeuteMi., 15. Apr.',
      expect.stringMatching(/^Wien20\.–22\. Mai 2026in 1 Monat/),
      expect.stringMatching(/^Rom/),
      expect.stringMatching(/^Norwegen/),
      expect.stringMatching(/1 weitere Reise$/),
    ]);
    expect(within(timeline()).getByRole('link', { name: /^Japan/ })).toHaveAttribute('href', `/trips/${TRIPS[1]!.id}`);

    // Each end unfolds by itself, and folds again.
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '1 frühere Reise' }));
    expect(screen.getByRole('button', { name: 'Frühere Reisen einklappen' })).toHaveAttribute('aria-expanded', 'true');
    expect(within(timeline()).getByRole('link', { name: /^Lissabon/ })).toBeInTheDocument();
    expect(within(timeline()).queryByRole('link', { name: /^Island/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1 weitere Reise' }));
    expect(within(timeline()).getByRole('link', { name: /^Island/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Frühere Reisen einklappen' }));
    expect(within(timeline()).queryByRole('link', { name: /^Lissabon/ })).not.toBeInTheDocument();
  });

  it('puts the marker on a trip that is on today', () => {
    renderHome([...TRIPS, summary('Paris', '2026-04-13', '2026-04-18')]);
    expect(within(timeline()).queryByText('Mi., 15. Apr.')).not.toBeInTheDocument();
    const paris = within(timeline()).getByRole('link', { name: /^Heute.*Paris/ });
    expect(paris).toHaveTextContent('läuft · Tag 3 von 6');
  });

  it('marks only one of two trips on at once as today', () => {
    renderHome([summary('Paris', '2026-04-13', '2026-04-18'), summary('Lyon', '2026-04-14', '2026-04-16')]);
    expect(within(timeline()).getAllByText('Heute')).toHaveLength(1);
    expect(within(timeline()).getByRole('link', { name: /^Lyon/ })).toHaveTextContent('läuft · Tag 2 von 3');
  });

  it('puts trips farther apart the more days lie between them', () => {
    renderHome([
      summary('Wien', '2026-04-16', '2026-04-18'),
      summary('Graz', '2026-04-21', '2026-04-23'),
      summary('Island', '2026-06-22', '2026-06-30'),
    ]);
    const left = (name: string) =>
      parseFloat(
        within(timeline())
          .getByRole('link', { name: new RegExp(`^${name}`) })
          .closest('li')!.style.left,
      );
    // Three days from Wien to Graz, two months from Graz to Island (all in one row).
    expect(left('Island') - left('Graz')).toBeGreaterThan(left('Graz') - left('Wien') + 100);
  });

  it('switches to the cards and remembers that in this browser', async () => {
    const { unmount } = renderHome();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Karten' }));
    expect(screen.queryByRole('list', { name: 'Zeitleiste deiner Reisen' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Anstehende Reisen' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Vergangene Reisen' })).toBeInTheDocument();
    unmount();

    renderHome();
    expect(screen.getByRole('button', { name: 'Karten' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Anstehende Reisen' })).toBeInTheDocument();
  });
});
