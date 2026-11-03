import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TransitPlan } from '@itinera/shared';
import { TransitRides } from './TransitRides';

const ride = (lineNameEn: string | null, color: string | null, fromStation: string, toStation: string) => ({
  lineId: `${lineNameEn}`,
  lineName: '路線',
  lineNameEn,
  operator: 'Tokyo Metro',
  color,
  kind: 'subway' as const,
  fromStation,
  toStation,
  stops: 1,
  minutes: 12.4,
  polyline: 'abc',
});

describe('TransitRides', () => {
  it('shows each ride as a badge in its line colour, with the change and the walk, credited to OpenStreetMap', () => {
    const plan: TransitPlan = {
      network: 'tokyo',
      minutes: 34,
      walkMeters: 450,
      rides: [ride('Ginza Line', '#ff9500', 'Shibuya', 'Shimbashi'), ride(null, null, 'Shimbashi', 'Asakusa')],
      polyline: 'abc',
      distanceMeters: 9000,
    };
    render(<TransitRides plan={plan} />);
    const connection = screen.getByRole('group', { name: 'Verbindung' });
    expect(connection).toHaveTextContent('ab Shibuya:');
    expect(connection).toHaveTextContent('bis Asakusa');
    expect(connection).toHaveTextContent('450 m zu Fuß');
    const ginza = screen.getByTitle('Ginza Line: Shibuya → Shimbashi, 1 Halt, 12 Min. (Tokyo Metro)');
    // Light orange: dark text on it.
    expect(ginza).toHaveStyle({ backgroundColor: '#ff9500', color: '#1f2328' });
    // Without an English name the Japanese one; without a colour no fill.
    expect(screen.getByTitle(/^路線: Shimbashi → Asakusa/)).not.toHaveAttribute('style');
    expect(connection).toHaveTextContent('umsteigen');
    expect(screen.getByRole('link', { name: '© OSM' })).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
  });
});
