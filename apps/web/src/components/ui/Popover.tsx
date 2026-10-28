import { useCallback, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useDismiss, type DismissReason } from '../../lib/useDismiss';
import { useFloating } from './useFloating';

/** ARIA wiring for the element that opens the popover; spread it onto the trigger button. */
export interface PopoverTriggerProps {
  'aria-haspopup': 'dialog';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
}

interface PopoverProps {
  trigger: (props: { open: boolean; toggle: () => void; triggerProps: PopoverTriggerProps }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  className?: string;
  /** Accessible name of the panel. */
  label: string;
}

const FOCUSABLE =
  'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A small dialog next to its trigger (time picker, budget editor). Rendered in a portal so the scroll
 * container cannot clip it; focus moves into it on open and back to the trigger on Escape or save.
 */
export function Popover({ trigger, children, align = 'left', className, label }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const focusTrigger = () => rootRef.current?.querySelector<HTMLElement>('button')?.focus();
  const close = useCallback((reason: DismissReason | 'done' = 'done') => {
    setOpen(false);
    // After a click elsewhere focus belongs where the user clicked.
    if (reason !== 'outside') requestAnimationFrame(() => rootRef.current?.querySelector<HTMLElement>('button')?.focus());
  }, []);
  useDismiss([rootRef, panelRef], open, close);

  const style = useFloating(open, rootRef, panelRef, align, 480, () =>
    panelRef.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true }),
  );

  /**
   * Focus leaving the panel closes it. The panel sits at the end of <body>, so tabbing out would leave
   * the page: focus goes back to the trigger then. (Checking Tab at the first/last field would misfire
   * on time inputs, whose hour and minute parts are Tab stops of their own.)
   */
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && panelRef.current?.contains(next)) return;
    setOpen(false);
    if (!next || !rootRef.current?.contains(next)) focusTrigger();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    // Handled here: a surrounding dialog must not close as well.
    event.preventDefault();
    event.stopPropagation();
    setOpen(false);
    focusTrigger();
  };

  const triggerProps: PopoverTriggerProps = {
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    'aria-controls': open ? panelId : undefined,
  };

  return (
    <div ref={rootRef} className="relative">
      {trigger({ open, toggle: () => setOpen((v) => !v), triggerProps })}
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            role="dialog"
            aria-label={label}
            onKeyDown={onKeyDown}
            onBlur={onBlur}
            // Focusable itself, so a click on its background keeps focus inside instead of closing it.
            tabIndex={-1}
            style={style}
            className={clsx(
              'scrollbar-thin fixed z-[60] overflow-y-auto rounded-xl border border-gray-100 bg-white p-3 shadow-pop',
              className,
            )}
          >
            {children(() => close('done'))}
          </div>,
          document.body,
        )}
    </div>
  );
}
