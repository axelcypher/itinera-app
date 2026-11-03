import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DAY_COLORS } from '@itinera/shared';
import { section } from '../../test/fixtures';
import { DayColorButton } from './DayColor';
import type { TripActions } from './useTripActions';

function setup(color: string | null) {
  const updateSection = vi.fn(async () => undefined);
  const day = section({ type: 'day', date: '2026-05-01', color });
  render(
    <DayColorButton
      section={day}
      color={color ?? DAY_COLORS[0]}
      label="Tag 1"
      actions={{ updateSection } as unknown as TripActions}
    />,
  );
  return { day, updateSection, user: userEvent.setup() };
}

describe('DayColorButton', () => {
  it('sets a colour from the palette, by name', async () => {
    const { day, updateSection, user } = setup(null);
    await user.click(screen.getByRole('button', { name: 'Farbe von Tag 1 ändern' }));
    const palette = screen.getByRole('radiogroup', { name: 'Farbe aus der Palette' });
    expect(screen.getByRole('button', { name: /Automatisch/ })).toHaveAttribute('aria-pressed', 'true');
    // One tab stop; the arrows move along the swatches.
    const koralle = screen.getByRole('radio', { name: 'Koralle' });
    expect(koralle).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'Blau' })).toHaveAttribute('tabindex', '-1');
    koralle.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Blau' })).toHaveFocus();
    await user.click(palette.querySelector('[aria-label="Blau"]')!);
    expect(updateSection).toHaveBeenCalledWith(day.id, { color: DAY_COLORS[1] });
  });

  it('takes a colour of its own', async () => {
    const { day, updateSection, user } = setup('#123456');
    await user.click(screen.getByRole('button', { name: 'Farbe von Tag 1 ändern' }));
    const input = screen.getByLabelText('Eigene Farbe');
    expect(input).toHaveValue('#123456');
    // A colour field cannot be typed into: set as the browser's picker would.
    fireEvent.input(input, { target: { value: '#abcdef' } });
    // Too light for the markers' white numbers: said, and still taken.
    expect(screen.getByText(/etwas dunkler gezeigt/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(updateSection).toHaveBeenLastCalledWith(day.id, { color: '#abcdef' });
  });

  it('goes back to automatic', async () => {
    const { day, updateSection, user } = setup('#123456');
    await user.click(screen.getByRole('button', { name: 'Farbe von Tag 1 ändern' }));
    expect(screen.getByRole('button', { name: /Automatisch/ })).toHaveAttribute('aria-pressed', 'false');
    await user.click(screen.getByRole('button', { name: /Automatisch/ }));
    expect(updateSection).toHaveBeenLastCalledWith(day.id, { color: null });
  });
});
