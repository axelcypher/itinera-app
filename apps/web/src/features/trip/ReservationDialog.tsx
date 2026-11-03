import { useState, type FormEvent } from 'react';
import { MapPin, X } from 'lucide-react';
import { endsBeforeStart, reservationZones, type Reservation, type ReservationType, type TripDetail } from '@itinera/shared';
import { PlaceSearch, type PlaceSelection } from '../../components/PlaceSearch';
import { isValidTimeZone, TimeZoneInput } from '../../components/TimeZoneInput';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { api } from '../../lib/api';
import { AttachmentList } from './Attachments';
import { RESERVATION_INFO } from './reservationTypes';
import { readSplit, SplitField, splitDraft } from './SplitField';
import type { TripActions } from './useTripActions';

interface ReservationDialogProps {
  trip: TripDetail;
  actions: TripActions;
  /** Existing reservation to edit, or the type of a new one. */
  reservation: Reservation | null;
  type: ReservationType;
  onClose: () => void;
}

const toNumber = (value: string) => (value.trim() === '' ? null : Number(value.replace(',', '.')));

export function ReservationDialog({ trip, actions, reservation, type, onClose }: ReservationDialogProps) {
  const info = RESERVATION_INFO[type];
  const [title, setTitle] = useState(reservation?.title ?? '');
  const [confirmationCode, setConfirmationCode] = useState(reservation?.confirmationCode ?? '');
  // Only new reservations get a suggested start; an existing one without a date keeps having none.
  const [startAt, setStartAt] = useState(reservation ? (reservation.startAt ?? '') : `${trip.startDate}T12:00`);
  const [endAt, setEndAt] = useState(reservation?.endAt ?? '');
  const [cost, setCost] = useState(reservation?.cost != null ? String(reservation.cost) : '');
  const [costSplit, setCostSplit] = useState(() => splitDraft(reservation?.costSplit ?? null));
  const [notes, setNotes] = useState(reservation?.notes ?? '');
  const [details, setDetails] = useState<Record<string, string>>(reservation?.details ?? {});
  const [place, setPlace] = useState<{ name: string; address: string | null } | null>(
    reservation?.place ? { name: reservation.place.name, address: reservation.place.address } : null,
  );
  // undefined: unchanged, null: removed, selection: new place.
  const [placeChange, setPlaceChange] = useState<PlaceSelection | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Across zones the local arrival can be earlier than the departure (a flight west): compare instants.
  const zones = reservationZones(details, trip.timeZone);
  const costNumber = toNumber(cost);
  const sameZone = zones.start === zones.end;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const costValue = toNumber(cost);
    if (costValue !== null && (Number.isNaN(costValue) || costValue < 0)) return setError('Kosten bitte als Zahl angeben');
    // Without a cost there is nothing to share.
    const shared = costValue === null ? { split: null } : readSplit(costSplit, costValue);
    if (shared.error !== undefined) return setError(shared.error);
    const zoneField = info.details.find((field) => field.timeZone && !isValidTimeZone(details[field.key] ?? ''));
    if (zoneField) return setError(`${zoneField.label}: unbekannte Zeitzone`);
    if (endsBeforeStart(startAt || null, endAt || null, zones)) return setError(`${info.endLabel} liegt vor ${info.startLabel}`);
    setBusy(true);
    setError(null);
    const body = {
      type,
      title: title.trim() || (place?.name ?? ''),
      confirmationCode: confirmationCode.trim(),
      startAt: startAt || null,
      endAt: endAt || null,
      cost: costValue,
      costSplit: shared.split,
      notes,
      details: Object.fromEntries(Object.entries(details).filter(([, v]) => v.trim() !== '')),
      ...(placeChange !== undefined
        ? { placeId: placeChange?.suggestion.placeId ?? null, sessionToken: placeChange?.sessionToken }
        : {}),
    };
    const result = await actions.mutate(() =>
      reservation ? api.updateReservation(trip.id, reservation.id, body) : api.createReservation(trip.id, body),
    );
    setBusy(false);
    if (result) onClose();
  };

  const remove = async () => {
    if (!reservation || !window.confirm('Reservierung löschen?')) return;
    const result = await actions.mutate(() => api.deleteReservation(trip.id, reservation.id));
    if (result) onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={reservation ? `${info.label} bearbeiten` : `${info.label} hinzufügen`}
      footer={
        <>
          {reservation && (
            <Button variant="ghost" className="mr-auto text-red-600" onClick={() => void remove()}>
              Löschen
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" form="reservation-form" loading={busy}>
            Speichern
          </Button>
        </>
      }
    >
      <form id="reservation-form" onSubmit={submit} className="space-y-4">
        {info.hasPlace && (
          <div>
            <span className="label">{info.placeLabel}</span>
            {place ? (
              <div className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2">
                <MapPin className="h-4 w-4 text-brand-500" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{place.name}</div>
                  {place.address && <div className="truncate text-xs text-ink-muted">{place.address}</div>}
                </div>
                <button
                  type="button"
                  aria-label="Ort entfernen"
                  onClick={() => {
                    setPlace(null);
                    setPlaceChange(null);
                  }}
                  className="text-ink-soft hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <PlaceSearch
                bias={trip.destination}
                placeholder="Suchen …"
                ariaLabel={`${info.placeLabel} suchen`}
                onSelect={(selection) => {
                  setPlace({ name: selection.suggestion.primaryText, address: selection.suggestion.secondaryText });
                  setPlaceChange(selection);
                  if (!title.trim()) setTitle(selection.suggestion.primaryText);
                }}
              />
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="label">
            {info.titleLabel}
            <input
              className="input mt-1 normal-case"
              value={title}
              maxLength={200}
              onChange={(e) => setTitle(e.target.value)}
              data-autofocus={reservation ? '' : undefined}
            />
          </label>
          <label className="label">
            Buchungsnummer
            <input
              className="input mt-1 normal-case"
              value={confirmationCode}
              maxLength={100}
              onChange={(e) => setConfirmationCode(e.target.value)}
            />
          </label>
          <label className="label">
            {info.startLabel}
            <input
              type="datetime-local"
              className="input mt-1 normal-case"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
            />
          </label>
          <label className="label">
            {info.endLabel}
            <input
              type="datetime-local"
              className="input mt-1 normal-case"
              value={endAt}
              min={(sameZone && startAt) || undefined}
              onChange={(e) => setEndAt(e.target.value)}
            />
          </label>
          {info.details.map((field) =>
            field.timeZone ? (
              <TimeZoneInput
                key={field.key}
                label={field.label}
                value={details[field.key] ?? ''}
                placeholder={trip.timeZone ?? 'Europe/Berlin'}
                hint="Leer = Zeitzone des Orts bzw. der Reise"
                onChange={(value) => setDetails((d) => ({ ...d, [field.key]: value }))}
              />
            ) : (
              <label key={field.key} className="label">
                {field.label}
                <input
                  className="input mt-1 normal-case"
                  value={details[field.key] ?? ''}
                  placeholder={field.placeholder}
                  maxLength={300}
                  onChange={(e) => setDetails((d) => ({ ...d, [field.key]: e.target.value }))}
                />
              </label>
            ),
          )}
          <label className="label">
            Kosten ({trip.currency})
            <input
              className="input mt-1 normal-case"
              inputMode="decimal"
              value={cost}
              onChange={(e) => setCost(e.target.value)}
            />
          </label>
        </div>
        {cost.trim() !== '' && (
          <SplitField
            draft={costSplit}
            onChange={setCostSplit}
            amount={costNumber !== null && !Number.isNaN(costNumber) && costNumber >= 0 ? costNumber : null}
            currency={trip.currency}
          />
        )}
        <label className="label">
          Notizen
          <textarea
            className="input mt-1 min-h-20 normal-case"
            value={notes}
            maxLength={10_000}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </form>
      {reservation && (
        <div className="mt-5 border-t border-gray-100 pt-4">
          <span className="label">Anhänge</span>
          <AttachmentList trip={trip} actions={actions} reservationId={reservation.id} />
        </div>
      )}
    </Modal>
  );
}
