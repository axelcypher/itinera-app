import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { TripDetail } from '@itinera/shared';
import { item, place, section, trip as makeTrip } from '../../../test/fixtures';
import { TripUiProvider, useTripUi } from '../TripUi';
import { FilterView } from './FilterView';
import { filterDays, missingLabel, passesFilters } from './placeFilters';

/** Three days: a restaurant and a highlight, then only an ordinary place, then a transit station and a highlight restaurant. */
function buildTrip(): TripDetail {
  const day1 = section({ type: 'day', date: '2026-05-01', title: '' });
  const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
  const day3 = section({ type: 'day', date: '2026-05-03', title: '' });
  day1.items = [
    item(day1.id, { place: place('Taberna'), restaurant: true }),
    item(day1.id, { place: place('Castelo'), placeKind: 'highlight' }),
  ];
  day2.items = [item(day2.id, { place: place('Alfama') }), item(day2.id, { type: 'note', place: null, text: 'Fado' })];
  day3.items = [
    item(day3.id, { place: place('Rossio'), placeKind: 'transit' }),
    item(day3.id, { place: place('Ramiro'), placeKind: 'highlight', restaurant: true }),
  ];
  return makeTrip({ startDate: '2026-05-01', endDate: '2026-05-03', sections: [section({ type: 'list' }), day1, day2, day3] });
}

describe('place filters', () => {
  it('lets a place pass any one of the chosen filters, and every place without one', () => {
    const restaurant = { placeKind: 'highlight' as const, restaurant: true };
    expect(passesFilters(restaurant, new Set())).toBe(true);
    expect(passesFilters(restaurant, new Set(['restaurant']))).toBe(true);
    expect(passesFilters(restaurant, new Set(['transit', 'highlight']))).toBe(true);
    expect(passesFilters(restaurant, new Set(['normal']))).toBe(false);
    // A transit station is no restaurant, whatever mark it kept.
    expect(passesFilters({ placeKind: 'transit', restaurant: true }, new Set(['restaurant']))).toBe(false);
  });

  it('keeps the numbers of the plan and says what a day is missing', () => {
    const days = filterDays(buildTrip(), new Set(['restaurant']));
    expect(days.map((d) => d.places.map((p) => `${p.number} ${p.place.name}`))).toEqual([['1 Taberna'], [], ['2 Ramiro']]);
    expect(missingLabel(new Set(['restaurant']))).toBe('Kein Restaurant');
    expect(missingLabel(new Set(['restaurant', 'highlight']))).toBe('Keine passende Station');
  });
});

let ui!: ReturnType<typeof useTripUi>;
function UiProbe() {
  ui = useTripUi();
  return null;
}

function renderView(trip = buildTrip()) {
  return render(
    <TripUiProvider>
      <UiProbe />
      <FilterView trip={trip} />
    </TripUiProvider>,
  );
}

const day = (number: number) => screen.getByRole('region', { name: new RegExp(`^Tag ${number} ·`) });
const summary = () => screen.getByRole('status');

describe('FilterView', () => {
  it('shows each day with only the places of the chosen kinds, and which days have none', async () => {
    renderView();
    const user = userEvent.setup();
    expect(summary()).toHaveTextContent('5 Stationen an 3 von 3 Tagen');

    await user.click(screen.getByRole('button', { name: 'Restaurants' }));
    expect(screen.getByRole('button', { name: 'Restaurants' })).toHaveAttribute('aria-pressed', 'true');
    expect(summary()).toHaveTextContent('2 Stationen an 2 von 3 Tagen');
    expect(within(summary()).getByRole('button', { name: 'Tag 2 (Sa. 2.5.)' })).toBeInTheDocument();
    expect(within(day(1)).getByText('Taberna')).toBeInTheDocument();
    expect(within(day(1)).queryByText('Castelo')).not.toBeInTheDocument();
    expect(within(day(2)).getByText('Kein Restaurant')).toBeInTheDocument();
    // The place keeps its number in the day.
    expect(within(day(3)).getByText('Ramiro').closest('li')).toHaveTextContent(/^2/);

    // Several filters add up.
    await user.click(screen.getByRole('button', { name: 'Highlights' }));
    expect(within(day(1)).getByText('Castelo')).toBeInTheDocument();
    expect(within(day(2)).getByText('Keine passende Station')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Alle zeigen' }));
    expect(ui.placeFilters.size).toBe(0);
    expect(within(day(2)).getByText('Alfama')).toBeInTheDocument();
  });

  it('shows a place on the map with a click, staying in the filter view', async () => {
    const trip = buildTrip();
    renderView(trip);
    act(() => ui.setView('filter'));
    await userEvent.setup().click(screen.getByRole('button', { name: /^Taberna/, pressed: false }));
    expect(ui.selectedItemId).toBe(trip.sections[1]!.items[0]!.id);
    expect(ui.view).toBe('filter');
  });
});
