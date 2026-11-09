import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DayWeather, TripDetail, TripWeather } from '@itinera/shared';
import { isDay } from '../../../lib/sections';
import { section, trip as makeTrip } from '../../../test/fixtures';
import { TimelineView } from '../timeline/TimelineView';
import { TripUiProvider } from '../TripUi';
import { DayWeatherChip } from '../weather';
import { WeatherSection } from './WeatherSection';
import { weatherStats } from './weatherStats';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const day = (date: string, overrides: Partial<DayWeather> = {}): DayWeather => ({
  date,
  lat: 38.7,
  lng: -9.1,
  code: 0,
  tempMax: 22,
  tempMin: 14,
  precipitation: 0,
  sunshineHours: 10,
  windMax: 15,
  source: 'archive',
  ...overrides,
});

/** 10 to 13 April 2026; today is the 15th (test/setup.ts), so all four days are over. */
function buildTrip(): TripDetail {
  const days = ['2026-04-10', '2026-04-11', '2026-04-12', '2026-04-13'].map((date) => section({ type: 'day', date, title: '' }));
  return makeTrip({ startDate: '2026-04-10', endDate: '2026-04-13', sections: days });
}

const WEATHER: TripWeather = {
  days: [
    day('2026-04-10', { code: 0, tempMax: 24.4, tempMin: 15 }),
    day('2026-04-11', { code: 63, tempMax: 17, tempMin: 11.6, precipitation: 12.4, sunshineHours: 1.5 }),
    day('2026-04-12', { code: 2, tempMax: 21, tempMin: 9, precipitation: 0.6, sunshineHours: 8, source: 'forecast' }),
  ],
  missing: 1,
  error: 'Der Wetterdienst ist gerade nicht erreichbar',
};

function renderSection(trip: TripDetail, weather: TripWeather = WEATHER) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => json(weather)),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <WeatherSection trip={trip} />
    </QueryClientProvider>,
  );
}

describe('weather statistics', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('counts over the days with weather: warmest, coolest, rain, sunshine', () => {
    const trip = buildTrip();
    const stats = weatherStats(trip.sections.filter(isDay), new Map(WEATHER.days.map((d) => [d.date, d])))!;
    expect(stats.warmest.day.date).toBe('2026-04-10');
    expect(stats.coolest.day.date).toBe('2026-04-12');
    expect(stats.rainyDays).toBe(1);
    expect(stats.precipitation).toBeCloseTo(13, 5);
    expect(stats.sunshineHours).toBe(19.5);
    expect([stats.low, stats.high]).toEqual([9, 24.4]);
    expect(weatherStats(trip.sections.filter(isDay), new Map())).toBeNull();
  });

  it('shows the numbers and each day, says what is missing and where the values come from', async () => {
    renderSection(buildTrip());
    const region = await screen.findByRole('region', { name: 'Wetter' });
    expect(await within(region).findByText('Wärmster Tag')).toBeInTheDocument();
    expect(within(region).getByText('Wärmster Tag').parentElement).toHaveTextContent('24°Tag 1 · Fr. 10.4.');
    expect(within(region).getByText('Kühlster Tag').parentElement).toHaveTextContent('9°Tag 3 · So. 12.4.');
    expect(within(region).getByText('Regentage').parentElement).toHaveTextContent('1von 3 mit Wetter');
    expect(within(region).getByText('Gesichert').parentElement).toHaveTextContent('3 von 4');

    const rows = within(within(region).getByRole('list', { name: 'Wetter je Tag' })).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('Tag 2 · Sa. 11.4.Regen17° / 12° · 12,4 mm · 1,5 Std. Sonne');
    expect(rows[2]).toHaveTextContent('Heiter (vorläufig)');
    expect(region).toHaveTextContent('1 vergangener Tag noch ohne Wetter (Der Wetterdienst ist gerade nicht erreichbar)');
    expect(region).toHaveTextContent('Wetterdaten: Open-Meteo.com (CC BY 4.0)');
  });

  it('waits for a trip to begin before it asks for weather', () => {
    const coming = makeTrip({
      startDate: '2026-05-01',
      endDate: '2026-05-02',
      sections: [section({ type: 'day', date: '2026-05-01' })],
    });
    renderSection(coming);
    expect(screen.getByText('Das Wetter jedes Reisetags wird gesichert, sobald er vorbei ist.')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('DayWeatherChip', () => {
  it('names a day’s weather in short, rain only when it is worth naming', () => {
    const { rerender } = render(<DayWeatherChip weather={day('2026-04-10', { code: 63, precipitation: 6.5 })} />);
    expect(screen.getByRole('img', { name: 'Wetter: Regen · 22° / 14° · 6,5 mm' })).toHaveTextContent('22° / 14° · 6,5 mm');
    rerender(<DayWeatherChip weather={day('2026-04-10', { precipitation: 0.4 })} />);
    expect(screen.getByRole('img', { name: 'Wetter: Klar · 22° / 14°' })).toHaveTextContent(/^22° \/ 14°$/);
  });
});

describe('weather by the days’ headings', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows each past day’s weather in the timeline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/weather') ? json(WEATHER) : json({ sectionId: '', mode: 'WALK', segments: [], start: null, end: null }),
      ),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TripUiProvider>
          <TimelineView trip={buildTrip()} onOpenReservation={vi.fn()} />
        </TripUiProvider>
      </QueryClientProvider>,
    );
    const first = screen.getByRole('region', { name: /^Tag 1 ·/ });
    expect(await within(first).findByRole('img', { name: 'Wetter: Klar · 24° / 15°' })).toBeInTheDocument();
    const third = screen.getByRole('region', { name: /^Tag 3 ·/ });
    expect(within(third).getByRole('img', { name: 'Wetter: Heiter (vorläufig) · 21° / 9°' })).toBeInTheDocument();
    // The fourth day has no weather kept.
    expect(
      within(screen.getByRole('region', { name: /^Tag 4 ·/ })).queryByRole('img', { name: /^Wetter/ }),
    ).not.toBeInTheDocument();
  });
});
