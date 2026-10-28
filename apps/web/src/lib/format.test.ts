import { describe, expect, it } from 'vitest';
import { formatDateRange, formatDayHeader, formatDistance, formatDuration, formatMoney } from './format';

// Intl output uses narrow no-break spaces in places; compare on normalised whitespace.
const n = (s: string) => s.replace(/\s/g, ' ');

describe('format', () => {
  it('formats date ranges compactly', () => {
    expect(formatDateRange('2026-05-01', '2026-05-03')).toBe('1.–3. Mai 2026');
    expect(formatDateRange('2026-05-30', '2026-06-02')).toBe('30. Mai – 2. Juni 2026');
    expect(formatDateRange('2026-12-30', '2027-01-02')).toBe('30. Dez. 2026 – 2. Jan. 2027');
    expect(formatDateRange('2026-05-01', '2026-05-01')).toBe('1. Mai 2026');
  });

  it('names the weekday of a day header', () => {
    expect(formatDayHeader('2026-05-01')).toBe('Freitag, 1. Mai');
  });

  it('formats durations and distances like Wanderlog', () => {
    expect(formatDuration(30)).toBe('1 Min.');
    expect(formatDuration(754)).toBe('13 Min.');
    expect(formatDuration(3600)).toBe('1 Std.');
    expect(formatDuration(4500)).toBe('1 Std. 15 Min.');
    expect(formatDistance(842)).toBe('840 m');
    expect(formatDistance(5320)).toBe('5,3 km');
    expect(formatDistance(27400)).toBe('27 km');
  });

  it('formats money in German notation', () => {
    expect(n(formatMoney(1234.5, 'EUR'))).toBe('1.234,50 €');
    expect(n(formatMoney(80, 'EUR'))).toBe('80 €');
  });
});
