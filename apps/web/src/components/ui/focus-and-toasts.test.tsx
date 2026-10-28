import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Menu } from './Menu';
import { Modal } from './Modal';
import { ToastProvider, useToast } from './Toast';

describe('Menu focus', () => {
  const renderMenu = () =>
    render(
      <>
        <Menu
          items={[
            { label: 'Erster', onSelect: () => undefined },
            { label: 'Zweiter', onSelect: () => undefined },
          ]}
          trigger={({ toggle, triggerProps }) => (
            <button onClick={toggle} {...triggerProps}>
              Optionen
            </button>
          )}
        />
        <button>Danach</button>
      </>,
    );

  it('focuses the first entry while the list is focusable (never visibility:hidden)', async () => {
    // Browsers refuse to focus hidden elements; jsdom does not, so check the style at focus time.
    const visibilityAtFocus: string[] = [];
    const original = HTMLElement.prototype.focus;
    const spy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
      if (this.getAttribute('role') === 'menuitem')
        visibilityAtFocus.push(this.closest<HTMLElement>('[role="menu"]')!.style.visibility);
      original.call(this, options);
    });
    renderMenu();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Optionen' }));
    expect(screen.getByRole('menuitem', { name: 'Erster' })).toHaveFocus();
    expect(visibilityAtFocus).toEqual(['']);
    spy.mockRestore();
  });

  it('wires ARIA through triggerProps and sends Tab back to the trigger', async () => {
    renderMenu();
    const user = userEvent.setup();
    const trigger = screen.getByRole('button', { name: 'Optionen' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', screen.getByRole('menu').id);
    await user.keyboard('{Tab}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe('Toast', () => {
  afterEach(() => vi.useRealTimers());

  function Harness({ onUndo }: { onUndo: () => void }) {
    const toast = useToast();
    return (
      <>
        <button onClick={() => toast.info('A entfernt', { label: 'Rückgängig', onClick: onUndo }, 'undo')}>A</button>
        <button onClick={() => toast.info('B entfernt', { label: 'Rückgängig', onClick: onUndo }, 'undo')}>B</button>
      </>
    );
  }

  it('pauses while hovered and dismisses after the remaining time', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Harness onUndo={() => undefined} />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('A'));
    const toast = screen.getByText('A entfernt').parentElement!;
    act(() => vi.advanceTimersByTime(5000));
    fireEvent.mouseEnter(toast);
    act(() => vi.advanceTimersByTime(20_000));
    expect(screen.getByText('A entfernt')).toBeInTheDocument();
    fireEvent.mouseLeave(toast);
    act(() => vi.advanceTimersByTime(2900));
    expect(screen.getByText('A entfernt')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByText('A entfernt')).not.toBeInTheDocument();
  });

  it('keeps only the latest undo offer and runs it on Ctrl+Z, but not behind an open dialog', async () => {
    const onUndo = vi.fn();
    const { rerender } = render(
      <ToastProvider>
        <Harness onUndo={onUndo} />
      </ToastProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByText('A'));
    await user.click(screen.getByText('B'));
    expect(screen.queryByText('A entfernt')).not.toBeInTheDocument();
    expect(screen.getByText('B entfernt')).toBeInTheDocument();

    rerender(
      <ToastProvider>
        <Harness onUndo={onUndo} />
        <Modal open onClose={() => undefined} title="Dialog">
          <p>Inhalt</p>
        </Modal>
      </ToastProvider>,
    );
    await user.keyboard('{Control>}z{/Control}');
    expect(onUndo).not.toHaveBeenCalled();

    rerender(
      <ToastProvider>
        <Harness onUndo={onUndo} />
      </ToastProvider>,
    );
    await user.keyboard('{Control>}z{/Control}');
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('B entfernt')).not.toBeInTheDocument();
  });
});

describe('Modal backdrop', () => {
  it('closes on a click on the backdrop, not on a click inside the dialog', async () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="Dialog">
        <p>Inhalt</p>
      </Modal>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByText('Inhalt'));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
