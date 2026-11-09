import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TripActivity, TripDetail } from '@itinera/shared';
import { ToastProvider } from '../../../components/ui/Toast';
import { item, place, section, trip as makeTrip } from '../../../test/fixtures';
import { LegWay, parseLength } from '../LegWay';
import { DrawToolbar } from '../MapWays';
import { MyRating } from '../MyRating';
import { TripUiProvider } from '../TripUi';
import type { TripActions } from '../useTripActions';
import { DayNumbersDialog } from './DayNumbersDialog';
import { ImportDialog } from './ImportDialog';
import { StatisticsView } from './StatisticsView';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function fakeActions(trip: TripDetail) {
  const done = async () => ({ trip });
  const actions = {
    createTrack: vi.fn(done),
    deleteTrack: vi.fn(done),
    setDayMetrics: vi.fn(done),
    importActivity: vi.fn(done),
    clearImport: vi.fn(done),
  };
  return { actions: actions as unknown as TripActions, ...actions };
}

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <TripUiProvider>{ui}</TripUiProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );

/** What the trip's activity query answers (a test may set ways and stays). */
let activity: TripActivity = { tracks: [], visits: [] };

beforeEach(() => {
  activity = { tracks: [], visits: [] };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/activity')
        ? json(activity)
        : url === '/api/config'
          ? json({
              placesProvider: 'mock',
              mapsApiKey: 'key',
              mapId: null,
              registrationOpen: false,
              setupTokenRequired: false,
              photos: null,
            })
          : json({ sectionId: '', mode: 'WALK', segments: [], start: null, end: null }),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('MyRating', () => {
  it('sets stars and clears them by choosing the same value again', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<MyRating item={item('day', { rating: null })} placeName="Castelo" onChange={onChange} />);
    const user = userEvent.setup();
    const group = screen.getByRole('radiogroup', { name: 'Deine Bewertung für Castelo' });
    await user.click(within(group).getByRole('radio', { name: '4 Sterne' }));
    expect(onChange).toHaveBeenLastCalledWith(4);
    rerender(<MyRating item={item('day', { rating: 4 })} placeName="Castelo" onChange={onChange} />);
    expect(within(group).getByRole('radio', { name: '4 Sterne' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(group).getByRole('radio', { name: '4 Sterne' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe('leg ways', () => {
  it('reads lengths as typed', () => {
    expect(parseLength('2,4')).toBe(2400);
    expect(parseLength('2.4 km')).toBe(2400);
    expect(parseLength('800 m')).toBe(800);
    expect(parseLength('800M')).toBe(800);
    expect(parseLength('zwei')).toBeNull();
    expect(parseLength('0')).toBeNull();
    expect(parseLength('30000 km')).toBeNull();
  });

  it('saves a typed length for the leg and offers to remove an own way', async () => {
    const trip = makeTrip();
    const { actions, createTrack, deleteTrack } = fakeActions(trip);
    const props = {
      fromId: 'a',
      toId: 'b',
      from: place('Castelo'),
      to: place('Alfama'),
      mode: 'WALK' as const,
      timeZone: null,
      actions,
    };
    const { rerender } = wrap(
      <LegWay {...props} track={null}>
        1,2 km
      </LegWay>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Weg Castelo → Alfama festlegen' }));
    expect(screen.getByRole('menuitem', { name: /Auf der Karte zeichnen/ })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: /Länge eintragen/ }));
    await user.type(screen.getByLabelText('Länge Castelo → Alfama'), 'weit{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte eine Länge');
    await user.clear(screen.getByLabelText('Länge Castelo → Alfama'));
    await user.type(screen.getByLabelText('Länge Castelo → Alfama'), '2,5 km{Enter}');
    expect(createTrack).toHaveBeenCalledWith({ fromId: 'a', toId: 'b', kind: 'walk', source: 'manual', distanceMeters: 2500 });

    const track = {
      id: 't1',
      date: null,
      fromId: 'a',
      toId: 'b',
      kind: 'walk' as const,
      source: 'drawn' as const,
      name: '',
      polyline: 'abc',
      distanceMeters: 2500,
      durationSeconds: null,
      startAt: null,
      endAt: null,
      lines: null,
      createdAt: '',
    };
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <TripUiProvider>
            <LegWay {...props} track={track}>
              2,5 km
            </LegWay>
          </TripUiProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText('gezeichnet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Weg Castelo → Alfama (gezeichnet) festlegen' }));
    await user.click(screen.getByRole('menuitem', { name: /Eigenen Weg entfernen/ }));
    expect(deleteTrack).toHaveBeenCalledWith('t1');
  });

  it('draws only once there is a point, and measures the line', async () => {
    const onSave = vi.fn();
    const target = {
      label: 'Castelo → Alfama',
      kind: 'walk' as const,
      leg: { fromId: 'a', toId: 'b', from: { lat: 38.7, lng: -9.1 }, to: { lat: 38.71, lng: -9.1 } },
    };
    const { rerender } = render(
      <DrawToolbar
        target={target}
        path={[target.leg.from, target.leg.to]}
        saving={false}
        onUndo={vi.fn()}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    expect(screen.getByRole('button', { name: /Speichern/ })).toBeDisabled();
    rerender(
      <DrawToolbar
        target={target}
        path={[target.leg.from, { lat: 38.705, lng: -9.1 }, target.leg.to]}
        saving={false}
        onUndo={vi.fn()}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    expect(screen.getByText(/1 Punkt · 1,1 km/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /Speichern/ }));
    expect(onSave).toHaveBeenCalled();
  });
});

describe('DayNumbersDialog', () => {
  it('saves steps, distance and the night, and refuses a night that ends before it starts', async () => {
    const trip = makeTrip();
    const { actions, setDayMetrics } = fakeActions(trip);
    const onClose = vi.fn();
    wrap(<DayNumbersDialog trip={trip} actions={actions} date="2026-05-01" dayNumber={1} onClose={onClose} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Schritte'), '12.345');
    await user.type(screen.getByLabelText('Strecke zu Fuß (km)'), '8,5');
    const start = screen.getByLabelText('Eingeschlafen');
    const end = screen.getByLabelText('Aufgewacht');
    // jsdom does not type into date-time fields.
    fireEvent.change(start, { target: { value: '2026-05-01T23:30' } });
    fireEvent.change(end, { target: { value: '2026-05-01T22:00' } });
    // The field's own min would already stop this; the dialog's check is the second line of defence.
    fireEvent.submit(document.getElementById('day-numbers-form')!);
    expect(screen.getByRole('alert')).toHaveTextContent('Aufwachen liegt vor dem Einschlafen');
    fireEvent.change(end, { target: { value: '2026-05-02T07:00' } });
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(setDayMetrics).toHaveBeenCalledWith('2026-05-01', {
      steps: 12345,
      distanceMeters: 8500,
      sleepStart: '2026-05-01T23:30',
      sleepEnd: '2026-05-02T07:00',
    });
  });
});

describe('DayNumbersDialog with imported numbers', () => {
  it('types only what changed, and a corrected wake-up time with the start of its night', async () => {
    const trip = makeTrip({
      dayMetrics: [
        {
          date: '2026-05-01',
          steps: 12000,
          distanceMeters: 9000,
          sleepStart: '2026-05-01T23:30',
          sleepEnd: '2026-05-02T07:00',
          sources: ['samsung'],
          typed: null,
        },
      ],
    });
    const { actions, setDayMetrics } = fakeActions(trip);
    wrap(<DayNumbersDialog trip={trip} actions={actions} date="2026-05-01" dayNumber={1} onClose={vi.fn()} />);
    expect(screen.getByText(/Werte aus Samsung Health/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Aufgewacht'), { target: { value: '2026-05-02T08:00' } });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(setDayMetrics).toHaveBeenCalled());
    expect(setDayMetrics).toHaveBeenCalledWith('2026-05-01', { sleepStart: '2026-05-01T23:30', sleepEnd: '2026-05-02T08:00' });
  });
});

describe('ImportDialog', () => {
  it('reads a Google Fit export in the browser, shows what it found and imports it', async () => {
    const trip = makeTrip({ startDate: '2026-05-01', endDate: '2026-05-02' });
    const { actions, importActivity } = fakeActions(trip);
    const onClose = vi.fn();
    wrap(<ImportDialog trip={trip} activity={undefined} actions={actions} onClose={onClose} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /Google Fit/ }));
    const csv = 'Datum,Schrittzahl,Distanz (m)\n2026-05-01,12000,8500.5\n2026-05-02,9000,6000\n2026-06-01,1,1\n';
    await user.upload(screen.getByLabelText('Dateien wählen'), new File([csv], 'Tägliche Aktivitätsmesswerte.csv'));
    expect(await screen.findByText(/^Gefunden:/)).toHaveTextContent('2 Tage · 21.000 Schritte');
    await user.click(screen.getByRole('button', { name: 'Importieren' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(importActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'fit',
        days: [expect.objectContaining({ date: '2026-05-01', steps: 12000 }), expect.objectContaining({ date: '2026-05-02' })],
      }),
    );
  });

  it('says what it expected, and removes an earlier import', async () => {
    const trip = makeTrip({
      dayMetrics: [
        {
          date: '2026-05-01',
          steps: 1,
          distanceMeters: null,
          sleepStart: null,
          sleepEnd: null,
          sources: ['samsung'],
          typed: null,
        },
      ],
    });
    const { actions, clearImport } = fakeActions(trip);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    wrap(<ImportDialog trip={trip} activity={undefined} actions={actions} onClose={vi.fn()} />);
    const user = userEvent.setup();
    await user.upload(screen.getByLabelText('Dateien wählen'), new File(['nichts'], 'notizen.csv'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Samsung/);
    expect(screen.getByRole('button', { name: 'Importieren' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Entfernen' }));
    expect(clearImport).toHaveBeenCalledWith('samsung');
  });
});

describe('StatisticsView', () => {
  it('shows movement, day numbers, places and experiences beside the spending', async () => {
    const day = section({ type: 'day', date: '2026-05-01', title: '' });
    day.items = [
      item(day.id, { place: { ...place('Castelo'), category: 'Burg' }, startTime: '09:00', endTime: '11:00', rating: 5 }),
    ];
    const trip = makeTrip({
      startDate: '2026-05-01',
      endDate: '2026-05-01',
      sections: [day],
      dayMetrics: [
        {
          date: '2026-05-01',
          steps: 14000,
          distanceMeters: 10000,
          sleepStart: '2026-05-01T23:45',
          sleepEnd: '2026-05-02T07:30',
          sources: ['samsung'],
          typed: null,
        },
      ],
    });
    activity = {
      visits: [],
      tracks: [
        {
          id: 'w',
          date: '2026-05-01',
          fromId: null,
          toId: null,
          kind: 'subway',
          source: 'timeline',
          name: '',
          polyline: 'abc',
          distanceMeters: 6000,
          durationSeconds: 900,
          startAt: '2026-05-01T08:15',
          endAt: '2026-05-01T08:30',
          lines: null,
          createdAt: '',
        },
      ],
    };
    const { actions } = fakeActions(trip);
    wrap(<StatisticsView trip={trip} actions={actions} />);
    expect(screen.getByRole('heading', { name: 'Unterwegs' })).toBeInTheDocument();
    // Ways of days come with the activity query.
    await waitFor(() => expect(screen.getByText('Zurückgelegt').nextSibling).toHaveTextContent('6 km'));
    expect(screen.getByText('ÖPNV & Bahn').closest('li')).toHaveTextContent('6 km');
    expect(screen.getByText('Schritte').nextSibling).toHaveTextContent('14.000');
    const rhythm = screen.getByRole('heading', { name: 'Tagesrhythmus' }).parentElement!;
    expect(within(rhythm).getByText('08:15–23:45')).toBeInTheDocument();
    expect(within(rhythm).getByText(/7 Std\. 45 Min\. Schlaf/)).toBeInTheDocument();
    expect(screen.getByText('Längster Aufenthalt').nextSibling).toHaveTextContent('2 Std.');
    expect(screen.getByText('Durchschnitt').nextSibling).toHaveTextContent('5 ★');
    await userEvent.setup().click(screen.getByRole('button', { name: /Daten importieren/ }));
    expect(screen.getByRole('dialog', { name: 'Daten importieren' })).toBeInTheDocument();
  });
});
