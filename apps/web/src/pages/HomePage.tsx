import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, CalendarDays, LayoutGrid, MapPin, MoreHorizontal, Plus, Trash2, Waypoints } from 'lucide-react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import type { TripSummary } from '@itinera/shared';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Logo } from '../components/Logo';
import { UserMenu } from '../components/UserMenu';
import { Button } from '../components/ui/Button';
import { Menu } from '../components/ui/Menu';
import { CoverCredit, CoverImage } from '../components/ui/CoverImage';
import { useToast } from '../components/ui/Toast';
import { HomeTimeline } from '../features/home/HomeTimeline';
import { tripWhen } from '../features/home/stops';
import { api, coverUrl, errorMessage } from '../lib/api';
import { readSetting, writeSetting } from '../lib/browser';
import { formatDateRange } from '../lib/format';
import { keys } from '../lib/queries';
import { today } from '../lib/sections';

function TripCard({ trip, onDelete }: { trip: TripSummary; onDelete: () => void }) {
  return (
    <div className="group relative overflow-hidden rounded-2xl bg-white shadow-card transition-shadow hover:shadow-pop">
      <Link to={`/trips/${trip.id}`} className="block">
        <CoverImage
          src={trip.cover && coverUrl(trip.id, trip.cover, 800)}
          position={trip.cover?.position}
          alt={trip.destination.name}
          className="aspect-[16/9] w-full"
        />
        <div className="p-4">
          <h3 className="truncate text-lg font-bold">{trip.title}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="h-4 w-4" />
              {formatDateRange(trip.startDate, trip.endDate)}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-4 w-4" />
              {trip.placeCount === 1 ? '1 Ort' : `${trip.placeCount} Orte`}
            </span>
          </div>
        </div>
      </Link>
      {/* Outside the card's link: the author's name may be a link itself. */}
      <CoverCredit cover={trip.cover} className="absolute left-2 top-2" />
      <div className="absolute right-2 top-2">
        <Menu
          items={[{ label: 'Reise löschen', icon: <Trash2 className="h-4 w-4" />, danger: true, onSelect: onDelete }]}
          trigger={({ toggle, triggerProps }) => (
            <button
              onClick={toggle}
              {...triggerProps}
              aria-label={`Optionen für ${trip.title}`}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-ink shadow-card hover:bg-white"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          )}
        />
      </div>
    </div>
  );
}

const VIEW_SETTING = 'itinera.home.view';
type HomeView = 'timeline' | 'cards';

/** One of the two ways to see the trips: pressed while it shows. */
function ViewButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold',
        active ? 'bg-ink text-white' : 'text-ink-muted hover:bg-gray-100 hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}

export function HomePage() {
  const trips = useQuery({ queryKey: keys.trips, queryFn: api.trips });
  // The timeline unless the cards were chosen last time in this browser.
  const [view, setView] = useState<HomeView>(() => (readSetting(VIEW_SETTING) === 'cards' ? 'cards' : 'timeline'));
  const show = (next: HomeView) => {
    writeSetting(VIEW_SETTING, next);
    setView(next);
  };
  const queryClient = useQueryClient();
  const toast = useToast();

  const remove = async (trip: TripSummary) => {
    if (!window.confirm(`„${trip.title}" mit allen Orten, Reservierungen und Anhängen löschen?`)) return;
    try {
      await api.deleteTrip(trip.id);
      queryClient.setQueryData<TripSummary[]>(keys.trips, (list) => list?.filter((t) => t.id !== trip.id));
      queryClient.removeQueries({ queryKey: keys.trip(trip.id) });
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const all = trips.data ?? [];
  const todayDate = today();
  const upcoming = all.filter((t) => tripWhen(t, todayDate) !== 'past').sort((a, b) => a.startDate.localeCompare(b.startDate));
  const past = all.filter((t) => tripWhen(t, todayDate) === 'past').sort((a, b) => b.startDate.localeCompare(a.startDate));

  return (
    <div className="min-h-full bg-canvas">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <Logo />
          <div className="flex items-center gap-3">
            <Link
              to="/merkliste"
              aria-label="Merkliste"
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-sm font-semibold text-ink-muted hover:bg-gray-100 hover:text-ink sm:px-3"
            >
              <Bookmark className="h-4 w-4" aria-hidden />
              {/* Icon only on phones: the header has no room for a second word there. */}
              <span className="hidden sm:inline" aria-hidden>
                Merkliste
              </span>
            </Link>
            <Link to="/trips/new">
              <Button size="sm">
                <Plus className="h-4 w-4" /> Reise planen
              </Button>
            </Link>
            <UserMenu />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8">
        {trips.isPending ? (
          <FullPageSpinner />
        ) : trips.isError ? (
          <p className="text-red-600">{errorMessage(trips.error)}</p>
        ) : all.length === 0 ? (
          <div className="mx-auto mt-16 max-w-md rounded-2xl bg-white p-10 text-center shadow-card">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50">
              <MapPin className="h-7 w-7 text-brand-500" />
            </div>
            <h1 className="text-2xl font-extrabold">Wohin geht die nächste Reise?</h1>
            <p className="mt-2 text-ink-muted">Plane Tage, sammle Orte, behalte Reservierungen und Budget im Blick.</p>
            <Link to="/trips/new" className="mt-6 inline-block">
              <Button size="lg">Erste Reise planen</Button>
            </Link>
          </div>
        ) : (
          <>
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              <h1 className="text-2xl font-extrabold">Meine Reisen</h1>
              <div role="group" aria-label="Ansicht" className="inline-flex gap-1 rounded-full bg-white p-1 shadow-card">
                <ViewButton active={view === 'timeline'} onClick={() => show('timeline')}>
                  <Waypoints className="h-4 w-4" aria-hidden /> Zeitleiste
                </ViewButton>
                <ViewButton active={view === 'cards'} onClick={() => show('cards')}>
                  <LayoutGrid className="h-4 w-4" aria-hidden /> Karten
                </ViewButton>
              </div>
            </div>
            {view === 'timeline' ? (
              <section aria-label="Zeitleiste" className="rounded-2xl bg-white px-2 py-4 shadow-card sm:px-4">
                <HomeTimeline trips={all} today={todayDate} />
              </section>
            ) : (
              <>
                <TripGrid title="Anstehende Reisen" trips={upcoming} onDelete={remove} />
                <TripGrid title="Vergangene Reisen" trips={past} onDelete={remove} />
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function TripGrid({ title, trips, onDelete }: { title: string; trips: TripSummary[]; onDelete: (trip: TripSummary) => void }) {
  if (trips.length === 0) return null;
  return (
    <section className="mb-10">
      <h2 className="mb-4 text-xl font-extrabold">{title}</h2>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {trips.map((trip) => (
          <TripCard key={trip.id} trip={trip} onDelete={() => onDelete(trip)} />
        ))}
      </div>
    </section>
  );
}
