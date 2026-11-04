import { useEffect, useState, type UIEvent } from 'react';
import { ArrowLeft, BarChart3, GitCommitVertical, Images, List, Map as MapIcon, Presentation, Wallet } from 'lucide-react';
import clsx from 'clsx';
import { Link, useParams } from 'react-router-dom';
import type { Expense, Item, Reservation, ReservationType, TripDetail } from '@itinera/shared';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Logo } from '../components/Logo';
import { UserMenu } from '../components/UserMenu';
import { ApiError } from '../lib/api';
import { useConfig, useTrip } from '../lib/queries';
import { isPastTrip } from '../lib/sections';
import { BudgetView } from '../features/trip/BudgetView';
import { StatisticsView } from '../features/trip/stats/StatisticsView';
import { TimelineView } from '../features/trip/timeline/TimelineView';
import { ExpenseDialog } from '../features/trip/ExpenseDialog';
import { ExploreSection } from '../features/trip/ExploreSection';
import { SavedPlacesSection } from '../features/saved/SavedPlacesSection';
import { ExportMenu } from '../features/trip/ExportMenu';
import { NotesSection } from '../features/trip/NotesSection';
import { PhotosDialog } from '../features/trip/PhotosDialog';
import { PlanBoard } from '../features/trip/PlanBoard';
import { ReservationDialog } from '../features/trip/ReservationDialog';
import { ReservationsSection } from '../features/trip/ReservationsSection';
import { DatesDialog, TripHeader } from '../features/trip/TripHeader';
import { TripMap } from '../features/trip/TripMap';
import { TripSidebar } from '../features/trip/TripSidebar';
import { TripUiProvider, useTripUi } from '../features/trip/TripUi';
import { mapScope } from '../features/trip/mapScope';
import { useTripActions } from '../features/trip/useTripActions';
import { NotFoundPage } from './NotFoundPage';

export function TripPage() {
  const { tripId = '' } = useParams();
  const trip = useTrip(tripId);
  if (trip.isPending) return <FullPageSpinner />;
  // A failed background refetch keeps the last data: keep planning, the toast already explained it.
  if (trip.isError && !trip.data) {
    const missing = trip.error instanceof ApiError && trip.error.status === 404;
    return <NotFoundPage message={missing ? 'Diese Reise gibt es nicht (mehr).' : 'Die Reise konnte nicht geladen werden.'} />;
  }
  return (
    <TripUiProvider key={tripId}>
      <TripLayout trip={trip.data} />
    </TripUiProvider>
  );
}

type ReservationEdit = { reservation: Reservation | null; type: ReservationType };
type ExpenseEdit = { expense: Expense | null; item: Item | null };

function TripLayout({ trip }: { trip: TripDetail }) {
  const ui = useTripUi();
  const actions = useTripActions(trip.id);
  const library = useConfig().data?.photos;
  const past = isPastTrip(trip);
  const [datesOpen, setDatesOpen] = useState(false);
  const [photosOpen, setPhotosOpen] = useState(false);
  const [reservationEdit, setReservationEdit] = useState<ReservationEdit | null>(null);
  const [expenseEdit, setExpenseEdit] = useState<ExpenseEdit | null>(null);

  // A map filter whose day or stage is gone (dates changed, stage dissolved) is dropped, so it cannot come back
  // when a stage starts at that day again.
  const { mapFilter, setMapFilter } = ui;
  const staleFilter = mapFilter !== null && mapScope(trip, mapFilter) === null;
  useEffect(() => {
    if (staleFilter) setMapFilter(null);
  }, [staleFilter, setMapFilter]);

  const openReservation = (reservation: Reservation) => setReservationEdit({ reservation, type: reservation.type });
  const openReservationById = (id: string) => {
    const reservation = trip.reservations.find((r) => r.id === id);
    if (reservation) openReservation(reservation);
  };

  // Scroll spy for the left rail: "Reiseplan" is active once the itinerary heading reaches the top.
  const onPlanScroll = (event: UIEvent<HTMLElement>) => {
    const heading = document.getElementById('block-itinerary');
    if (!heading) return;
    const top = heading.getBoundingClientRect().top - event.currentTarget.getBoundingClientRect().top;
    const block = top < 120 ? 'itinerary' : 'overview';
    if (block !== ui.planBlock) ui.setPlanBlock(block);
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-gray-200 bg-white px-4">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/"
            aria-label="Zurück zu meinen Reisen"
            className="rounded-full p-1.5 text-ink-muted hover:bg-gray-100 hover:text-ink"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <Logo className="hidden sm:flex" />
          <span className="truncate text-sm font-semibold text-ink-muted sm:hidden">{trip.title}</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => ui.setView(ui.view === 'timeline' ? 'plan' : 'timeline')}
            aria-label="Zeitstrahl"
            aria-pressed={ui.view === 'timeline'}
            className={clsx(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold xl:hidden',
              ui.view === 'timeline' ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-gray-100',
            )}
          >
            <GitCommitVertical className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline" aria-hidden>
              Zeitstrahl
            </span>
          </button>
          <button
            onClick={() => ui.setView(ui.view === 'budget' ? 'plan' : 'budget')}
            aria-label="Budget"
            aria-pressed={ui.view === 'budget'}
            className={clsx(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold xl:hidden',
              ui.view === 'budget' ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-gray-100',
            )}
          >
            <Wallet className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline" aria-hidden>
              Budget
            </span>
          </button>
          <button
            onClick={() => ui.setView(ui.view === 'stats' ? 'plan' : 'stats')}
            aria-label="Statistik"
            aria-pressed={ui.view === 'stats'}
            className={clsx(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold xl:hidden',
              ui.view === 'stats' ? 'bg-brand-50 text-brand-700' : 'text-ink-muted hover:bg-gray-100',
            )}
          >
            <BarChart3 className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline" aria-hidden>
              Statistik
            </span>
          </button>
          {library && (
            <button
              onClick={() => setPhotosOpen(true)}
              aria-label="Fotos aus Immich zuordnen"
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-ink-muted hover:bg-gray-100"
            >
              <Images className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline" aria-hidden>
                Fotos
              </span>
            </button>
          )}
          <Link
            to={`/trips/${trip.id}/present`}
            // Leaving the presentation then goes back here instead of adding another planner page.
            state={{ fromPlanner: true }}
            aria-label="Präsentation"
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-ink-muted hover:bg-gray-100"
          >
            <Presentation className="h-4 w-4" aria-hidden />
            <span className="hidden sm:inline" aria-hidden>
              Präsentation
            </span>
          </Link>
          <ExportMenu trip={trip} />
          <UserMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="hidden xl:flex">
          <TripSidebar trip={trip} />
        </div>
        <main
          tabIndex={-1}
          onScroll={onPlanScroll}
          className={clsx(
            // relative: absolutely positioned bits deep in the plan (sr-only status texts of the legs) are placed
            // and clipped here; otherwise they hang off the page at their place in the long list and the whole
            // page scrolls.
            'scrollbar-thin relative w-full shrink-0 overflow-y-auto lg:w-[540px] xl:w-[600px]',
            ui.mobileMap ? 'hidden lg:block' : 'block',
          )}
        >
          {ui.view === 'plan' ? (
            <>
              <TripHeader trip={trip} actions={actions} onEditDates={() => setDatesOpen(true)} />
              <div className="px-4 pb-28 sm:px-6">
                <ReservationsSection
                  trip={trip}
                  actions={actions}
                  onOpen={(reservation, type) => setReservationEdit({ reservation, type })}
                />
                <NotesSection trip={trip} actions={actions} />
                {/* Planning aids: of no use once the trip is over. */}
                {!past && <ExploreSection trip={trip} actions={actions} />}
                {!past && <SavedPlacesSection trip={trip} actions={actions} />}
                <PlanBoard
                  trip={trip}
                  actions={actions}
                  onEditDates={() => setDatesOpen(true)}
                  onAddExpense={(item) => setExpenseEdit({ expense: null, item })}
                  onOpenReservation={openReservation}
                />
              </div>
            </>
          ) : ui.view === 'timeline' ? (
            <TimelineView trip={trip} onOpenReservation={openReservation} />
          ) : ui.view === 'stats' ? (
            <StatisticsView trip={trip} actions={actions} />
          ) : (
            <BudgetView
              trip={trip}
              actions={actions}
              onOpenExpense={(expense) => setExpenseEdit({ expense, item: null })}
              onOpenReservation={openReservationById}
            />
          )}
        </main>
        <section className={clsx('min-w-0 flex-1 border-l border-gray-100', ui.mobileMap ? 'block' : 'hidden lg:block')}>
          <TripMap trip={trip} actions={actions} onOpenReservation={openReservation} />
        </section>
      </div>

      <button
        onClick={() => ui.setMobileMap(!ui.mobileMap)}
        className="fixed bottom-5 left-1/2 z-30 inline-flex -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-5 py-3 text-sm font-bold text-white shadow-pop lg:hidden"
      >
        {ui.mobileMap ? <List className="h-4 w-4" /> : <MapIcon className="h-4 w-4" />}
        {ui.mobileMap ? 'Liste' : 'Karte'}
      </button>

      {datesOpen && <DatesDialog trip={trip} actions={actions} open onClose={() => setDatesOpen(false)} />}
      {photosOpen && <PhotosDialog trip={trip} actions={actions} onClose={() => setPhotosOpen(false)} />}
      {reservationEdit && (
        <ReservationDialog
          trip={trip}
          actions={actions}
          reservation={reservationEdit.reservation}
          type={reservationEdit.type}
          onClose={() => setReservationEdit(null)}
        />
      )}
      {expenseEdit && (
        <ExpenseDialog
          trip={trip}
          actions={actions}
          expense={expenseEdit.expense}
          item={expenseEdit.item}
          onClose={() => setExpenseEdit(null)}
        />
      )}
    </div>
  );
}
