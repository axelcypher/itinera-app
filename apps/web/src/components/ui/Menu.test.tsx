import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Menu } from './Menu';

describe('Menu entries that report a state', () => {
  it('are reached with the arrow keys and announced as unavailable, but do nothing', async () => {
    const onSelect = vi.fn();
    render(
      <Menu
        items={[
          { label: 'Erster', onSelect },
          { label: 'Verknüpft', onSelect, disabled: 'focusable' },
          { label: 'Gesperrt', onSelect, disabled: true },
        ]}
        trigger={({ toggle }) => <button onClick={toggle}>Optionen</button>}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Optionen' }));
    await user.keyboard('{ArrowDown}');
    const state = screen.getByRole('menuitem', { name: 'Verknüpft' });
    expect(state).toHaveFocus();
    expect(state).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Enter}');
    await user.click(state);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByRole('menu')).toBeInTheDocument();
    // A plain disabled entry is still skipped.
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Erster' })).toHaveFocus();
  });
});
