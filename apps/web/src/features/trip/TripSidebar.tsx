import type { ReactNode } from 'react';
import { BarChart3, CalendarRange, Flag, GitCommitVertical, LayoutList, ListFilter, Wallet } from 'lucide-react';
import clsx from 'clsx';
import { dayGroups, type TripDetail } from '@itinera/shared';
import { formatDayShort } from '../../lib/format';
import { isPastTrip, sectionColor, shownLists } from '../../lib/sections';
import { anchorId, useTripUi } from './TripUi';

function NavGroup({
  icon,
  label,
  active,
  onClick,
  children,
}: {
  icon: ReactNode;
  label: string;
  active: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="mb-4">
      <button
        onClick={onClick}
        aria-current={active ? 'true' : undefined}
        className={clsx(
          'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-bold',
          active ? 'bg-brand-50 text-brand-700' : 'text-ink hover:bg-gray-100',
        )}
      >
        {icon}
        {label}
      </button>
      {children && <div className="mt-1 space-y-0.5 pl-3">{children}</div>}
    </div>
  );
}

function NavLink({ children, onClick, color }: { children: ReactNode; onClick: () => void; color?: string }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2 truncate rounded-md px-2 py-1 text-left text-sm text-ink-muted hover:bg-gray-100 hover:text-ink"
    >
      {color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />}
      <span className="truncate">{children}</span>
    </button>
  );
}

/**
 * Wanderlog's left rail: overview anchors, the other views of the left pane (timeline, filter, budget,
 * statistics), and last the itinerary with one entry per day (grouped under their stages), which grows
 * with the trip and would otherwise push the views out of sight.
 */
export function TripSidebar({ trip }: { trip: TripDetail }) {
  const ui = useTripUi();
  const go = (id: string) => {
    ui.setView('plan');
    ui.scrollToAnchor(id);
  };
  const lists = shownLists(trip);
  const past = isPastTrip(trip);

  return (
    <nav
      aria-label="Reise-Navigation"
      className="scrollbar-thin relative flex w-56 shrink-0 flex-col overflow-y-auto border-r border-gray-100 px-3 py-5"
    >
      <NavGroup
        icon={<LayoutList className="h-4 w-4" />}
        label="Übersicht"
        active={ui.view === 'plan' && ui.planBlock === 'overview'}
        onClick={() => go('block-reservations')}
      >
        <NavLink onClick={() => go('block-reservations')}>Reservierungen</NavLink>
        <NavLink onClick={() => go('block-notes')}>Notizen</NavLink>
        {!past && <NavLink onClick={() => go('block-explore')}>Entdecken</NavLink>}
        {!past && <NavLink onClick={() => go('block-saved')}>Merkliste</NavLink>}
        {lists.map((s) => (
          <NavLink key={s.id} onClick={() => go(anchorId('section', s.id))} color={sectionColor(trip, s)}>
            {s.title}
          </NavLink>
        ))}
      </NavGroup>
      <NavGroup
        icon={<GitCommitVertical className="h-4 w-4" />}
        label="Zeitstrahl"
        active={ui.view === 'timeline'}
        onClick={() => ui.setView('timeline')}
      />
      <NavGroup
        icon={<ListFilter className="h-4 w-4" />}
        label="Filter"
        active={ui.view === 'filter'}
        onClick={() => ui.setView('filter')}
      />
      <NavGroup
        icon={<Wallet className="h-4 w-4" />}
        label="Budget"
        active={ui.view === 'budget'}
        onClick={() => ui.setView('budget')}
      />
      <NavGroup
        icon={<BarChart3 className="h-4 w-4" />}
        label="Statistik"
        active={ui.view === 'stats'}
        onClick={() => ui.setView('stats')}
      />
      <NavGroup
        icon={<CalendarRange className="h-4 w-4" />}
        label="Reiseplan"
        active={ui.view === 'plan' && ui.planBlock === 'itinerary'}
        onClick={() => go('block-itinerary')}
      >
        {dayGroups(trip.sections).map(({ stage, days }) => {
          const links = days.map((s) => (
            <NavLink key={s.id} onClick={() => go(anchorId('section', s.id))} color={sectionColor(trip, s)}>
              {formatDayShort(s.date!)}
              {s.subtitle && <span className="text-ink-soft"> · {s.subtitle}</span>}
            </NavLink>
          ));
          if (!stage) return links;
          return (
            <div key={stage.id} role="group" aria-label={`Etappe ${stage.title}`} className="pt-1.5">
              <button
                onClick={() => go(anchorId('stage', stage.id))}
                className="flex w-full items-center gap-1.5 truncate rounded-md px-2 py-1 text-left text-xs font-bold uppercase tracking-wide text-ink hover:bg-gray-100"
              >
                <Flag className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden />
                <span className="truncate">{stage.title}</span>
              </button>
              <div className="space-y-0.5 pl-2">{links}</div>
            </div>
          );
        })}
      </NavGroup>
    </nav>
  );
}
