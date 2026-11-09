import { useState } from 'react';
import { CalendarDays, ImagePlus, MapPin } from 'lucide-react';
import { isStation, MAX_TRIP_DAYS, tripLength, type TripDetail } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { CoverCredit, CoverImage } from '../../components/ui/CoverImage';
import { isValidTimeZone, TimeZoneInput } from '../../components/TimeZoneInput';
import { InlineText } from '../../components/ui/InlineText';
import { Modal } from '../../components/ui/Modal';
import { coverUrl } from '../../lib/api';
import { formatDateRange } from '../../lib/format';
import { CoverDialog } from './CoverDialog';
import type { TripActions } from './useTripActions';

export function TripHeader({ trip, actions, onEditDates }: { trip: TripDetail; actions: TripActions; onEditDates: () => void }) {
  const placeCount = trip.sections.reduce((n, s) => n + s.items.filter(isStation).length, 0);
  const [coverOpen, setCoverOpen] = useState(false);
  return (
    <div className="relative">
      <CoverImage
        src={trip.cover && coverUrl(trip.id, trip.cover, 1200)}
        position={trip.cover?.position}
        alt={trip.destination.name}
        className="h-48 w-full sm:h-56"
      />
      <CoverCredit cover={trip.cover} className="absolute left-3 top-3" />
      <button
        onClick={() => setCoverOpen(true)}
        className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-sm font-semibold text-ink shadow-card hover:bg-white"
      >
        <ImagePlus className="h-4 w-4" aria-hidden />
        Titelbild ändern
      </button>
      {coverOpen && <CoverDialog trip={trip} actions={actions} onClose={() => setCoverOpen(false)} />}
      <div className="relative -mt-20 px-4 sm:px-6">
        <div className="rounded-2xl bg-white p-5 shadow-pop">
          <InlineText
            required
            wrap
            value={trip.title}
            ariaLabel="Name der Reise"
            maxLength={120}
            onSave={(title) => actions.updateTrip({ title })}
            className="text-2xl font-extrabold leading-tight sm:text-3xl"
          />
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-muted">
            <button onClick={onEditDates} className="inline-flex items-center gap-1.5 font-semibold hover:text-ink">
              <CalendarDays className="h-4 w-4" />
              {formatDateRange(trip.startDate, trip.endDate)}
            </button>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4" />
              {trip.destination.name} · {placeCount === 1 ? '1 Ort' : `${placeCount} Orte`}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function DatesDialog({
  trip,
  open,
  onClose,
  actions,
}: {
  trip: TripDetail;
  open: boolean;
  onClose: () => void;
  actions: TripActions;
}) {
  const [start, setStart] = useState(trip.startDate);
  const [end, setEnd] = useState(trip.endDate);
  const [zone, setZone] = useState(trip.timeZone ?? '');
  const [busy, setBusy] = useState(false);
  const valid = !!start && !!end && start <= end && tripLength(start, end) <= MAX_TRIP_DAYS && isValidTimeZone(zone);
  const newLength = valid ? tripLength(start, end) : 0;
  const currentDays = trip.sections.filter((s) => s.type === 'day');
  const displaced = currentDays.slice(newLength).reduce((n, d) => n + d.items.length, 0);

  const save = async () => {
    setBusy(true);
    const ok = await actions.updateTrip({ startDate: start, endDate: end, timeZone: zone.trim() || null });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Reisezeitraum"
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!valid}>
            Übernehmen
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="label">
          Von
          <input type="date" className="input mt-1 normal-case" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="label">
          Bis
          <input
            type="date"
            className="input mt-1 normal-case"
            value={end}
            min={start}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
      </div>
      <p className="mt-3 text-sm text-ink-muted">
        Die Tage behalten ihre Reihenfolge und wandern mit dem neuen Startdatum.
        {displaced > 0 && (
          <>
            {' '}
            <strong className="text-ink">
              {displaced} {displaced === 1 ? 'Eintrag' : 'Einträge'}
            </strong>{' '}
            von wegfallenden Tagen landen in der ersten Liste.
          </>
        )}
      </p>
      <div className="mt-4">
        <TimeZoneInput
          label="Zeitzone vor Ort"
          value={zone}
          onChange={setZone}
          placeholder="Europe/Lisbon"
          hint="Für den Kalender-Export: Orte haben ihre eigene Zeitzone, diese gilt für Notizen und Buchungen ohne Ort. Leer = Uhrzeiten wie geschrieben."
        />
      </div>
    </Modal>
  );
}
