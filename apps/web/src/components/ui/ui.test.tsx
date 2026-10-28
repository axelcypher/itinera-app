import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { InlineText } from './InlineText';
import { Menu } from './Menu';
import { Modal } from './Modal';

describe('Menu', () => {
  const renderMenu = (onSelect = vi.fn()) =>
    render(
      <Menu
        items={[
          { label: 'Erster', onSelect },
          { label: 'Gesperrt', onSelect, disabled: true },
          'divider',
          { label: 'Letzter', onSelect },
        ]}
        trigger={({ toggle }) => <button onClick={toggle}>Optionen</button>}
      />,
    );

  it('moves focus into the menu and through enabled entries with the arrow keys', async () => {
    renderMenu();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Optionen' }));
    expect(screen.getByRole('menuitem', { name: 'Erster' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Letzter' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Erster' })).toHaveFocus();
  });

  it('closes on Escape and gives focus back to the trigger', async () => {
    renderMenu();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Optionen' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Optionen' })).toHaveFocus();
  });
});

describe('Modal', () => {
  it('keeps Tab inside the dialog', async () => {
    render(
      <>
        <button>Dahinter</button>
        <Modal open onClose={() => undefined} title="Dialog" footer={<button>Speichern</button>}>
          <input aria-label="Feld" />
        </Modal>
      </>,
    );
    const user = userEvent.setup();
    expect(screen.getByLabelText('Feld')).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Speichern' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Schließen' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Dahinter', hidden: true })).not.toHaveFocus();
  });

  it('does not close when an inner widget already handled Escape', async () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="Dialog">
        <input aria-label="Suche" onKeyDown={(e) => e.key === 'Escape' && e.preventDefault()} />
      </Modal>,
    );
    const user = userEvent.setup();
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('InlineText with a failing save', () => {
  it('shows the stored value again when the save is rejected', async () => {
    const onSave = vi.fn(async () => undefined);
    render(<InlineText value="Alt" onSave={onSave} ariaLabel="Titel" />);
    const user = userEvent.setup();
    const input = screen.getByLabelText('Titel');
    await user.clear(input);
    await user.type(input, 'Neu{Enter}');
    expect(onSave).toHaveBeenCalledWith('Neu');
    await vi.waitFor(() => expect(input).toHaveValue('Alt'));
  });
});
