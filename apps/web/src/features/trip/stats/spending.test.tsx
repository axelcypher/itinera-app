import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Expense, Reservation } from '@itinera/shared';
import { item, place, section, trip as makeTrip } from '../../../test/fixtures';
import { tripSpending } from './spending';
import { SpendingSection } from './StatisticsView';

const expense = (id: string, amount: number, overrides: Partial<Expense> = {}): Expense => ({
  id,
  title: id,
  amount,
  category: 'food',
  date: null,
  itemId: null,
  split: null,
  notes: '',
  createdAt: '',
  ...overrides,
});

const hotel = (cost: number, overrides: Partial<Reservation> = {}): Reservation => ({
  id: 'hotel',
  type: 'lodging',
  title: 'Hotel Baixa',
  confirmationCode: '',
  startAt: '2026-05-01T15:00',
  endAt: '2026-05-03T11:00',
  place: place('Hotel Baixa'),
  details: {},
  cost,
  costSplit: null,
  notes: '',
  createdAt: '',
  ...overrides,
});

function buildTrip() {
  const day1 = section({ type: 'day', date: '2026-05-01', title: '', stageTitle: 'Lissabon' });
  const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
  const day3 = section({ type: 'day', date: '2026-05-03', title: '', stageTitle: 'Porto' });
  const castle = item(day1.id, { place: place('Castelo') });
  const castleAgain = item(day3.id, { place: { ...place('Castelo'), placeId: castle.place!.placeId } });
  day1.items = [castle];
  day3.items = [castleAgain];
  const trip = makeTrip({
    startDate: '2026-05-01',
    endDate: '2026-05-03',
    currency: 'EUR',
    sections: [day1, day2, day3],
    // Two nights at 301 € shared by two: 150.50 € own part, 75.25 € per night.
    reservations: [hotel(301, { costSplit: { people: 2 } })],
    expenses: [
      expense('Eintritt', 15, { date: '2026-05-01', itemId: castle.id, category: 'sightseeing' }),
      expense('Pastéis', 30, { date: '2026-05-03', itemId: castleAgain.id, split: { share: 10 } }),
      expense('SIM', 20, { category: 'other' }),
      expense('Vorab', 50, { date: '2026-04-20', category: 'other' }),
    ],
  });
  return { trip, day1, day2, day3 };
}

describe('tripSpending', () => {
  it('splits by day with lodgings per night and own parts only', () => {
    const { trip } = buildTrip();
    const spending = tripSpending(trip);
    expect(spending.total).toBe(245.5);
    expect(spending.days.map((d) => [d.dayNumber, d.amount])).toEqual([
      [1, 90.25],
      [2, 75.25],
      [3, 10],
    ]);
    expect(spending.days[0]!.lines.map((l) => l.title)).toEqual(['Hotel Baixa', 'Eintritt']);
    expect(spending.undated).toBe(20);
    expect(spending.outside).toBe(50);
    // The average and the stages count what falls on the days only.
    expect(spending.dayAverage).toBe(58.5);
    expect(spending.stages.map((s) => [s.stage?.title, s.amount])).toEqual([
      ['Lissabon', 165.5],
      ['Porto', 10],
    ]);
    expect(spending).toMatchObject({ lineCount: 5, shared: true });
  });

  it('sums by place (the same place on two days once) and by category', () => {
    const spending = tripSpending(buildTrip().trip);
    expect(spending.byPlace).toEqual([
      { key: expect.any(String), name: 'Hotel Baixa', amount: 150.5, count: 1 },
      { key: expect.any(String), name: 'Castelo', amount: 25, count: 2 },
    ]);
    expect(spending.unplaced).toBe(70);
    expect(spending.byCategory[0]).toEqual({ category: 'lodging', amount: 150.5 });
  });
});

describe('SpendingSection', () => {
  afterEach(() => window.localStorage.clear());

  it('shows the spending by day under the stages, by category and by place', () => {
    render(<SpendingSection trip={buildTrip().trip} />);
    expect(screen.getByText('Ausgegeben (dein Anteil)').nextSibling).toHaveTextContent('245,50');
    expect(screen.getByText('Teuerster Tag').parentElement).toHaveTextContent('Tag 1');
    expect(screen.getByText('Pro Reisetag').parentElement).toHaveTextContent('58,50');
    expect(screen.getByText('Lissabon').parentElement!.parentElement).toHaveTextContent('165,50');
    expect(screen.getByText('Porto').parentElement!.parentElement).toHaveTextContent('10');
    const day2 = screen.getByText(/^Tag 2 ·/).closest('li')!;
    expect(day2).toHaveTextContent('75,25');
    expect(screen.getByText(/Auf keinen Tag fallen 20\s€ ohne Datum und 50\s€ außerhalb der Reisetage/)).toBeInTheDocument();
    expect(screen.getByText('Unterkunft').closest('li')).toHaveTextContent('150,50');
    expect(screen.getByText('Castelo').closest('li')).toHaveAttribute('title', '2 Ausgaben');
  });

  it('folds away under its heading and stays folded in this browser, for every trip', async () => {
    const { unmount } = render(<SpendingSection trip={buildTrip().trip} />);
    const heading = screen.getByRole('button', { name: 'Ausgaben' });
    expect(heading).toHaveAttribute('aria-expanded', 'true');
    await userEvent.setup().click(heading);
    expect(heading).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Je Tag')).not.toBeInTheDocument();
    unmount();

    render(<SpendingSection trip={makeTrip()} />);
    const again = screen.getByRole('button', { name: 'Ausgaben' });
    expect(again).toHaveAttribute('aria-expanded', 'false');
    await userEvent.setup().click(again);
    expect(screen.getByText(/Noch keine Ausgaben/)).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem('itinera.stats.collapsed')!)).toEqual([]);
  });

  it('opens a day to list what it cost', async () => {
    render(<SpendingSection trip={buildTrip().trip} />);
    const day1 = screen.getByRole('button', { name: /^Tag 1 ·/ });
    expect(day1).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Eintritt')).not.toBeVisible();
    await userEvent.setup().click(day1);
    expect(day1).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Eintritt')).toBeVisible();
    expect(screen.getByText('Eintritt').parentElement).toHaveTextContent('15');
    expect(within(day1.closest('li')!).getByText('Hotel Baixa', { selector: 'ul span' }).parentElement).toHaveTextContent(
      '75,25',
    );
  });

  it('leaves a day without costs a plain row', () => {
    const day1 = section({ type: 'day', date: '2026-05-01', title: '' });
    const day2 = section({ type: 'day', date: '2026-05-02', title: '' });
    const trip = makeTrip({
      startDate: '2026-05-01',
      endDate: '2026-05-02',
      sections: [day1, day2],
      expenses: [expense('Tram', 3, { date: '2026-05-02' })],
    });
    render(<SpendingSection trip={trip} />);
    expect(screen.queryByRole('button', { name: /^Tag 1 ·/ })).not.toBeInTheDocument();
    expect(screen.getByText(/^Tag 1 ·/).closest('li')).toHaveTextContent('0');
    expect(screen.getByRole('button', { name: /^Tag 2 ·/ })).toBeInTheDocument();
  });

  it('lists the top places first and the rest on request', async () => {
    const day = section({ type: 'day', date: '2026-05-01', title: '' });
    day.items = Array.from({ length: 12 }, (_, i) => item(day.id, { place: place(`Ort ${i + 1}`) }));
    const trip = makeTrip({
      startDate: '2026-05-01',
      endDate: '2026-05-01',
      sections: [day],
      expenses: day.items.map((it, i) => expense(`e${i}`, 100 - i, { itemId: it.id })),
    });
    render(<SpendingSection trip={trip} />);
    const places = () => within(screen.getByText('Je Ort').parentElement!).getAllByRole('listitem');
    expect(places()).toHaveLength(10);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Alle 12 Orte anzeigen' }));
    expect(places()).toHaveLength(12);
  });

  it('says when there is nothing to count yet', () => {
    render(<SpendingSection trip={makeTrip()} />);
    expect(screen.getByText(/Noch keine Ausgaben/)).toBeInTheDocument();
  });

  it('shows an expense someone else paid for, and says "dein Anteil" only when something is shared', () => {
    const day = section({ type: 'day', date: '2026-05-01', title: '' });
    const invited = expense('Eingeladen', 80, { date: '2026-05-01', split: { share: 0 } });
    const { unmount } = render(
      <SpendingSection
        trip={makeTrip({ startDate: '2026-05-01', endDate: '2026-05-01', sections: [day], expenses: [invited] })}
      />,
    );
    expect(screen.queryByText(/Noch keine Ausgaben/)).not.toBeInTheDocument();
    expect(screen.getByText('Ausgegeben (dein Anteil)').nextSibling).toHaveTextContent('0');
    unmount();
    render(
      <SpendingSection
        trip={makeTrip({
          startDate: '2026-05-01',
          endDate: '2026-05-01',
          sections: [day],
          expenses: [{ ...invited, split: null }],
        })}
      />,
    );
    expect(screen.getByText('Ausgegeben')).toBeInTheDocument();
  });
});
