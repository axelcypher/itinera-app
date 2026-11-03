import { ownShare, type Reservation, type ReservationType, type TripDetail } from '@itinera/shared';
import { formatDateTime, formatMoney } from '../../lib/format';
import { AttachmentList } from './Attachments';
import { CollapsibleBlock } from './CollapsibleBlock';
import { RESERVATION_BUTTONS, RESERVATION_INFO } from './reservationTypes';
import type { TripActions } from './useTripActions';

function ReservationCard({ trip, reservation, onOpen }: { trip: TripDetail; reservation: Reservation; onOpen: () => void }) {
  const info = RESERVATION_INFO[reservation.type];
  const Icon = info.icon;
  const route = [reservation.details.from, reservation.details.to].filter(Boolean).join(' → ');
  const attachments = trip.attachments.filter((a) => a.reservationId === reservation.id).length;
  return (
    <button
      onClick={onOpen}
      className="flex w-full items-start gap-3 rounded-xl border border-gray-200 bg-white p-3 text-left transition-shadow hover:shadow-card"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-ink">
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <h4 className="truncate font-bold">
            {reservation.title || info.label}
            {reservation.details.flightNumber && (
              <span className="font-medium text-ink-muted"> · {reservation.details.flightNumber}</span>
            )}
          </h4>
          {reservation.cost !== null && (
            <span className="shrink-0 text-right text-sm font-semibold">
              {formatMoney(reservation.cost, trip.currency)}
              {reservation.costSplit && (
                <span className="block text-xs font-normal text-ink-muted">
                  dein Anteil {formatMoney(ownShare(reservation.cost, reservation.costSplit), trip.currency)}
                </span>
              )}
            </span>
          )}
        </div>
        <div className="mt-0.5 space-y-0.5 text-xs text-ink-muted">
          {route && <div>{route}</div>}
          {reservation.place && <div className="truncate">{reservation.place.address ?? reservation.place.name}</div>}
          {(reservation.startAt || reservation.endAt) && (
            <div>
              {reservation.startAt && `${info.startLabel}: ${formatDateTime(reservation.startAt)}`}
              {reservation.startAt && reservation.endAt && ' · '}
              {reservation.endAt && `${info.endLabel}: ${formatDateTime(reservation.endAt)}`}
            </div>
          )}
          <div className="flex gap-3">
            {reservation.confirmationCode && <span>Buchung: {reservation.confirmationCode}</span>}
            {attachments > 0 && <span>{attachments === 1 ? '1 Anhang' : `${attachments} Anhänge`}</span>}
          </div>
        </div>
      </div>
    </button>
  );
}

interface ReservationsSectionProps {
  trip: TripDetail;
  actions: TripActions;
  onOpen: (reservation: Reservation | null, type: ReservationType) => void;
}

export function ReservationsSection({ trip, actions, onOpen }: ReservationsSectionProps) {
  const looseFiles = trip.attachments.filter((a) => !a.reservationId);

  return (
    <CollapsibleBlock id="block-reservations" title="Reservierungen und Anhänge">
      <div className="mb-4 flex flex-wrap gap-2">
        {RESERVATION_BUTTONS.map((type) => {
          const { icon: Icon, label } = RESERVATION_INFO[type];
          return (
            <button
              key={type}
              onClick={() => onOpen(null, type)}
              className="flex min-w-20 flex-col items-center gap-1 rounded-xl bg-gray-50 px-3 py-2.5 text-xs font-semibold text-ink-muted transition-colors hover:bg-gray-100 hover:text-ink"
            >
              <Icon className="h-5 w-5" />
              {label}
            </button>
          );
        })}
      </div>
      {trip.reservations.length > 0 && (
        // grid-cols-1 (minmax(0, 1fr)): an implicit auto column would grow to a card's unwrapped
        // address and push the whole plan sideways on phones.
        <div className="mb-4 grid grid-cols-1 gap-2">
          {trip.reservations.map((r) => (
            <ReservationCard key={r.id} trip={trip} reservation={r} onOpen={() => onOpen(r, r.type)} />
          ))}
        </div>
      )}
      <AttachmentList trip={trip} actions={actions} />
      {looseFiles.length === 0 && trip.reservations.length === 0 && (
        <p className="mt-2 text-xs text-ink-soft">Tickets, Buchungsbestätigungen und PDFs – alles an einem Ort.</p>
      )}
    </CollapsibleBlock>
  );
}
