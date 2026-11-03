import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TransitLine, TransitPlan, TransitRide } from '@itinera/shared';
import { TransitRides, type LineChoiceTarget } from './TransitRides';
import type { TripActions } from './useTripActions';

const ride = (lineId: string, lineRef: string | null, lineNameEn: string | null, from: string, to: string): TransitRide => ({
  lineId,
  lineName: '路線',
  lineNameEn,
  lineRef,
  operator: 'Tokyo Metro',
  color: '#ff9500',
  kind: lineRef === 'JY' ? 'train' : 'subway',
  fromStation: from,
  toStation: to,
  stops: 1,
  minutes: 12.4,
  polyline: 'abc',
});

const plan = (rides: TransitRide[], minutes = 34, chosen = false): TransitPlan => ({
  network: 'japan',
  minutes,
  walkMeters: 450,
  localMeters: 0,
  rides,
  polyline: 'abc',
  distanceMeters: 9000,
  chosen,
});

const ginzaAsakusa = plan([ride('g', 'G', 'Ginza Line', 'Shibuya', 'Shimbashi'), ride('a', 'A', null, 'Shimbashi', 'Asakusa')]);
const yamanote = plan([ride('jy', 'JY', 'Yamanote Line', 'Shibuya', 'Ueno')], 41);

const LINES: TransitLine[] = [
  { id: 'g', ref: 'G', name: '銀座線', nameEn: 'Ginza Line', operator: 'Tokyo Metro', color: '#ff9500', kind: 'subway' },
  { id: 'jy', ref: 'JY', name: '山手線', nameEn: 'Yamanote Line', operator: 'JR East', color: '#9acd32', kind: 'train' },
  { id: 'z', ref: 'Z', name: '半蔵門線', nameEn: 'Hanzomon Line', operator: 'Tokyo Metro', color: '#8f76d6', kind: 'subway' },
];

function setup(shown: TransitPlan, lineChoice: string[] | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = url.includes('/transit/options') ? [ginzaAsakusa, yamanote] : LINES;
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
  const setLegLines = vi.fn(async () => undefined);
  const choose: LineChoiceTarget = {
    from: { lat: 35.658, lng: 139.7016 },
    to: { lat: 35.7111, lng: 139.7976 },
    fromId: 'from',
    toId: 'to',
    actions: { setLegLines } as unknown as TripActions,
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TransitRides plan={shown} lineChoice={lineChoice} choose={choose} />
    </QueryClientProvider>,
  );
  return { setLegLines, user: userEvent.setup() };
}

afterEach(() => vi.unstubAllGlobals());

describe('TransitRides', () => {
  it('shows each line by its code in a frame of its colour, small, with the stations and the walk', () => {
    setup(ginzaAsakusa, null);
    const connection = screen.getByRole('group', { name: 'Verbindung' });
    expect(connection).toHaveTextContent('Shibuya → Asakusa · 450 m zu Fuß');
    const ginza = screen.getByTitle('Ginza Line: Shibuya → Shimbashi, 1 Halt, 12 Min. (Tokyo Metro)');
    // A subway line: its code in a circle, framed in its colour.
    expect(ginza).toHaveTextContent('G');
    expect(ginza).toHaveClass('rounded-full');
    expect(ginza).toHaveStyle({ borderColor: '#ff9500' });
    expect(connection).toHaveTextContent('umsteigen');
    expect(screen.getByRole('link', { name: '© OSM' })).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
    expect(screen.queryByText(/keine Verbindung/)).not.toBeInTheDocument();
  });

  it('chooses another connection, or the automatic one again', async () => {
    const { setLegLines, user } = setup(ginzaAsakusa, null);
    await user.click(screen.getByRole('button', { name: /^Linien ändern/ }));
    const automatic = screen.getByRole('button', { name: /Automatisch/ });
    expect(automatic).toHaveAttribute('aria-pressed', 'true');
    // The automatic connection shows with it, the others below.
    expect(await within(automatic).findByTitle(/Ginza Line/)).toBeInTheDocument();
    const choices = within(screen.getByRole('list', { name: 'Andere Verbindungen' })).getAllByRole('button');
    expect(choices).toHaveLength(1);
    expect(choices[0]).toHaveTextContent('41 Min. · direkt');
    // A railway line: its code in a rounded square.
    expect(within(choices[0]!).getByTitle(/Yamanote Line/)).toHaveClass('rounded-[4px]');
    await user.click(choices[0]!);
    expect(setLegLines).toHaveBeenCalledWith('from', 'to', ['jy']);
  });

  it('picks lines by hand, searched by code, and says when they lead nowhere', async () => {
    const { setLegLines, user } = setup(plan(ginzaAsakusa.rides), ['z']);
    expect(screen.getByText(/Mit den gewählten Linien keine Verbindung/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Linien ändern/ }));
    expect(screen.getByRole('button', { name: /Automatisch/ })).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: /Linien selbst wählen/ }));
    expect(screen.getByRole('searchbox', { name: 'Linie suchen' })).toHaveFocus();
    // The chosen line comes first, ticked.
    expect(await screen.findByRole('checkbox', { name: /Hanzomon Line/ })).toBeChecked();
    await user.type(screen.getByRole('searchbox', { name: 'Linie suchen' }), 'jy');
    expect(screen.queryByRole('checkbox', { name: /Ginza Line/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Yamanote Line/ }));
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(setLegLines).toHaveBeenCalledWith('from', 'to', ['z', 'jy']);
  });

  it('goes back from the picker with focus where it was, and takes at most six lines', async () => {
    const many: TransitLine[] = Array.from({ length: 8 }, (_, i) => ({
      ...LINES[0]!,
      id: `l${i}`,
      ref: `L${i}`,
      nameEn: `Line ${i}`,
    }));
    const { user } = setup(ginzaAsakusa, null);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = url.includes('/transit/options') ? [ginzaAsakusa] : many;
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    await user.click(screen.getByRole('button', { name: /^Linien ändern/ }));
    await user.click(screen.getByRole('button', { name: /Linien selbst wählen/ }));
    // The plan's own lines are not in this network any more: nothing ticked.
    for (let i = 0; i < 6; i++) await user.click(await screen.findByRole('checkbox', { name: `Line ${i}` }));
    expect(screen.getByRole('checkbox', { name: 'Line 6' })).toBeDisabled();
    expect(screen.getByText(/Höchstens 6 Linien/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByRole('button', { name: /Linien selbst wählen/ })).toHaveFocus();
  });
});
