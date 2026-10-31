import { useCallback, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useDismiss } from '../../lib/useDismiss';
import { useFloating } from './useFloating';

export interface MenuItem {
  label: ReactNode;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  /**
   * true: skipped by the arrow keys. 'focusable': reachable and announced as unavailable (aria-disabled), for an
   * entry that reports a state, so keyboard and screen-reader users get to hear it too.
   */
  disabled?: boolean | 'focusable';
  /** Makes the entry a radio item (one of several options, e.g. the travel mode). */
  checked?: boolean;
}

/** ARIA wiring for the element that opens the menu; spread it onto the trigger button. */
export interface MenuTriggerProps {
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
}

interface MenuProps {
  trigger: (props: { open: boolean; toggle: () => void; triggerProps: MenuTriggerProps }) => ReactNode;
  items: (MenuItem | 'divider')[];
  align?: 'left' | 'right';
  header?: ReactNode;
}

/**
 * Dropdown menu following the ARIA menu pattern: focus moves to the first entry on open, arrow keys
 * (and Home/End) move between entries, Escape and Tab close it and return focus to the trigger. The
 * list is rendered in a portal at a fixed position, so scroll containers (carousels, map cards)
 * cannot clip it; it opens upwards when there is no room below.
 */
export function Menu({ trigger, items, align = 'right', header }: MenuProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => setOpen(false), []);
  useDismiss([rootRef, listRef], open, close);

  const entries = () => [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not([disabled])') ?? [])];
  const focusTrigger = () => rootRef.current?.querySelector<HTMLElement>('button')?.focus();

  // Placed off-screen first (focusable, unlike visibility:hidden), then focused right after placement.
  const style = useFloating(open, rootRef, listRef, align, 320, () => entries()[0]?.focus({ preventScroll: true }));

  const onKeyDown = (event: KeyboardEvent) => {
    const list = entries();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (i: number) => list[(i + list.length) % list.length]?.focus();
    if (event.key === 'ArrowDown') focus(index + 1);
    else if (event.key === 'ArrowUp') focus(index - 1);
    else if (event.key === 'Home') focus(0);
    else if (event.key === 'End') focus(list.length - 1);
    else if (event.key === 'Escape' || event.key === 'Tab') {
      // The list lives at the end of <body>: Tab from here would leave the page, so go back to the trigger.
      close();
      focusTrigger();
    } else return;
    event.preventDefault();
    // Handled here: a surrounding dialog must not close as well.
    event.stopPropagation();
  };

  const triggerProps: MenuTriggerProps = {
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': open ? listId : undefined,
  };

  return (
    <div ref={rootRef} className="relative">
      {trigger({ open, toggle: () => setOpen((v) => !v), triggerProps })}
      {open &&
        createPortal(
          <div
            ref={listRef}
            id={listId}
            role="menu"
            onKeyDown={onKeyDown}
            style={style}
            className="scrollbar-thin fixed z-[60] min-w-56 max-w-[min(20rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-gray-100 bg-white py-1 shadow-pop"
          >
            {header && (
              <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">{header}</div>
            )}
            {items.map((item, index) =>
              item === 'divider' ? (
                <div key={`d${index}`} role="separator" className="my-1 border-t border-gray-100" />
              ) : (
                <button
                  key={index}
                  role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={item.checked}
                  tabIndex={-1}
                  disabled={item.disabled === true}
                  aria-disabled={item.disabled === 'focusable' || undefined}
                  onClick={() => {
                    if (item.disabled) return;
                    close();
                    focusTrigger();
                    item.onSelect();
                  }}
                  className={clsx(
                    'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-gray-50 focus:bg-gray-100 focus:outline-none disabled:opacity-40',
                    'aria-disabled:cursor-default aria-disabled:hover:bg-transparent aria-disabled:focus:bg-gray-50',
                    item.danger ? 'text-red-600' : item.disabled === 'focusable' ? 'text-ink-muted' : 'text-ink',
                  )}
                >
                  {item.icon && <span className="flex h-4 w-4 items-center justify-center text-ink-muted">{item.icon}</span>}
                  <span className="truncate">{item.label}</span>
                  {item.checked && (
                    <span className="ml-auto text-brand-600" aria-hidden>
                      ✓
                    </span>
                  )}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
