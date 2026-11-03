import { useState, type FormEvent } from 'react';
import { addDays, type TripDetail } from '@itinera/shared';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { formatDayShort } from '../../../lib/format';
import type { TripActions } from '../useTripActions';

const SOURCE_LABEL = { samsung: 'Samsung Health', fit: 'Google Fit', manual: 'von Hand' } as const;

/**
 * A day's own numbers typed by hand: steps, distance walked, and the night after it (when the day
 * ended and the next began). Empty fields clear a value; imported values can be corrected here.
 */
export function DayNumbersDialog({
  trip,
  actions,
  date,
  dayNumber,
  onClose,
}: {
  trip: TripDetail;
  actions: TripActions;
  date: string;
  dayNumber: number;
  onClose: () => void;
}) {
  const current = trip.dayMetrics.find((m) => m.date === date);
  const imported = (current?.sources ?? []).filter((s) => s !== 'manual');
  const [steps, setSteps] = useState(current?.steps != null ? String(current.steps) : '');
  const [km, setKm] = useState(current?.distanceMeters != null ? String(current.distanceMeters / 1000).replace('.', ',') : '');
  const [sleepStart, setSleepStart] = useState(current?.sleepStart ?? '');
  const [sleepEnd, setSleepEnd] = useState(current?.sleepEnd ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const stepCount = steps.trim() === '' ? null : Number(steps.replace(/\./g, ''));
    if (stepCount !== null && (!Number.isInteger(stepCount) || stepCount < 0 || stepCount > 200_000)) {
      return setError('Schritte bitte als ganze Zahl angeben');
    }
    const kilometres = km.trim() === '' ? null : Number(km.replace(',', '.'));
    if (kilometres !== null && (Number.isNaN(kilometres) || kilometres < 0 || kilometres > 1000)) {
      return setError('Strecke bitte in Kilometern angeben');
    }
    if ((sleepStart === '') !== (sleepEnd === '')) return setError('Bitte Einschlafen und Aufwachen angeben');
    if (sleepStart && sleepEnd <= sleepStart) return setError('Das Aufwachen liegt vor dem Einschlafen');
    setError(null);
    setBusy(true);
    // Only what was changed is typed: an imported value left as it is stays the import's.
    const next = {
      steps: stepCount,
      distanceMeters: kilometres === null ? null : Math.round(kilometres * 1000),
      sleepStart: sleepStart || null,
      sleepEnd: sleepEnd || null,
    };
    const changed = Object.fromEntries(
      Object.entries(next).filter(([key, value]) => value !== (current?.[key as keyof typeof next] ?? null)),
    );
    // A night is typed whole: a corrected wake-up time comes with the time it starts.
    if ('sleepStart' in changed || 'sleepEnd' in changed)
      Object.assign(changed, { sleepStart: next.sleepStart, sleepEnd: next.sleepEnd });
    if (Object.keys(changed).length === 0) return onClose();
    const result = await actions.setDayMetrics(date, changed);
    setBusy(false);
    if (result) onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Tag ${dayNumber} · ${formatDayShort(date)}`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button type="submit" form="day-numbers-form" loading={busy}>
            Speichern
          </Button>
        </>
      }
    >
      <form id="day-numbers-form" onSubmit={submit} className="space-y-4">
        {imported.length > 0 && (
          <p className="text-xs text-ink-muted">
            Werte aus {imported.map((s) => SOURCE_LABEL[s]).join(' und ')}. Was hier geändert wird, geht vor; ein geleertes Feld
            zeigt wieder den importierten Wert.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <label className="label">
            Schritte
            <input
              className="input mt-1 normal-case"
              inputMode="numeric"
              value={steps}
              onChange={(e) => setSteps(e.target.value)}
            />
          </label>
          <label className="label">
            Strecke zu Fuß (km)
            <input className="input mt-1 normal-case" inputMode="decimal" value={km} onChange={(e) => setKm(e.target.value)} />
          </label>
        </div>
        <fieldset>
          <legend className="label">Die Nacht danach</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="label">
              Eingeschlafen
              <input
                type="datetime-local"
                className="input mt-1 normal-case"
                value={sleepStart}
                min={`${date}T12:00`}
                max={`${addDays(date, 1)}T12:00`}
                onChange={(e) => setSleepStart(e.target.value)}
              />
            </label>
            <label className="label">
              Aufgewacht
              <input
                type="datetime-local"
                className="input mt-1 normal-case"
                value={sleepEnd}
                min={sleepStart || `${date}T12:00`}
                max={`${addDays(date, 1)}T18:00`}
                onChange={(e) => setSleepEnd(e.target.value)}
              />
            </label>
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
