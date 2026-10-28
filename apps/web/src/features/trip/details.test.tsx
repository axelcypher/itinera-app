import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { Popover } from '../../components/ui/Popover';
import { item, place, section, trip as makeTrip } from '../../test/fixtures';
import { effectiveLegMode } from '@itinera/shared';
import { applyContainers, toContainers } from './order';

describe('leg modes', () => {
  it('apply only while their target place follows, so a reorder needs no reset', () => {
    const day = section({ type: 'day', date: '2026-05-01', title: '' });
    const a = item(day.id, { place: place('A') });
    const b = item(day.id, { place: place('B') });
    const c = item(day.id, { place: place('C') });
    a.legMode = 'WALK';
    a.legTo = b.id;
    day.items = [a, b, c];
    const trip = makeTrip({ sections: [day] });
    expect(effectiveLegMode(a, b.id)).toBe('WALK');

    const swapped = applyContainers(trip, { ...toContainers(trip), [day.id]: [a.id, c.id, b.id] });
    const [first, second] = swapped.sections[0]!.items;
    expect(effectiveLegMode(first!, second!.id)).toBeNull();
    // The choice itself is kept: moving back restores it.
    expect(first!.legMode).toBe('WALK');
  });
});

describe('Popover keyboard', () => {
  it('closes and returns to the trigger when Tab leaves its last field', async () => {
    render(
      <>
        <Popover
          label="Uhrzeit"
          trigger={({ toggle, triggerProps }) => (
            <button onClick={toggle} {...triggerProps}>
              Zeit
            </button>
          )}
        >
          {() => (
            <>
              <input aria-label="Von" />
              <button>Speichern</button>
            </>
          )}
        </Popover>
        <button>Weiter</button>
      </>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Zeit' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'Speichern' })).toHaveFocus();
    await user.tab();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zeit' })).toHaveFocus();
  });
});

describe('ErrorBoundary', () => {
  it('replaces a crashed view with a way out', () => {
    // React reports the caught error to the console and jsdom to window.onerror; both are expected here.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const swallow = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', swallow);
    function Broken(): never {
      throw new Error('kaputt');
    }
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Diese Ansicht konnte nicht angezeigt werden');
    expect(screen.getByRole('button', { name: 'Neu laden' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zu meinen Reisen' })).toHaveAttribute('href', '/');
    window.removeEventListener('error', swallow);
    spy.mockRestore();
  });
});
