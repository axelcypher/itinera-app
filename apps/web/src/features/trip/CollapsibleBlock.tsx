import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import clsx from 'clsx';
import { IconButton } from '../../components/ui/Button';

/** A top-level block of the overview (reservations, notes, explore) with Wanderlog's large headings. */
export function CollapsibleBlock({
  id,
  title,
  actions,
  children,
  defaultOpen = true,
}: {
  id: string;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section id={id} className="scroll-mt-4 border-b border-gray-100 py-5">
      <header className="flex items-center gap-2">
        <IconButton
          label={open ? 'Zuklappen' : 'Aufklappen'}
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          onClick={() => setOpen((v) => !v)}
          className="-ml-2"
        >
          <ChevronDown className={clsx('h-5 w-5 transition-transform', !open && '-rotate-90')} />
        </IconButton>
        <h2 className="flex-1 text-xl font-extrabold">{title}</h2>
        {actions}
      </header>
      {open && (
        <div id={`${id}-body`} className="mt-3">
          {children}
        </div>
      )}
    </section>
  );
}
