import { useState } from 'react';
import { FileUp, Footprints, MapPinned, Moon } from 'lucide-react';
import clsx from 'clsx';
import type { ImportPayload, ImportSource, TripActivity, TripDetail } from '@itinera/shared';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { formatDistance } from '../../../lib/format';
import { readImport, type ImportSummary } from '../imports';
import type { TripActions } from '../useTripActions';

const SOURCES: { source: ImportSource; label: string; icon: typeof Footprints; brings: string; how: string }[] = [
  {
    source: 'samsung',
    label: 'Samsung Health',
    icon: Moon,
    brings: 'Schritte, Strecke und Schlaf je Tag',
    how: 'In Samsung Health: Einstellungen › Persönliche Daten herunterladen. Die ZIP-Datei oder die CSV-Dateien wählen.',
  },
  {
    source: 'fit',
    label: 'Google Fit',
    icon: Footprints,
    brings: 'Schritte und Strecke je Tag',
    how: 'Bei Google Takeout „Fit“ exportieren. Die ZIP-Datei oder „Tägliche Aktivitätsmesswerte.csv“ wählen.',
  },
  {
    source: 'timeline',
    label: 'Google Maps Zeitachse',
    icon: MapPinned,
    brings: 'Wege mit Verkehrsmittel und Aufenthalte',
    how: 'Auf dem Handy in Google Maps: Einstellungen › Standort › Zeitachse exportieren (Timeline.json), oder ältere Takeout-Monatsdateien.',
  },
];

const count = (n: number) => n.toLocaleString('de-DE');

/** What an import holds, in a few words. */
function describe(summary: ImportSummary): string {
  const parts = [
    summary.days > 0 && `${count(summary.days)} Tage`,
    summary.steps > 0 && `${count(summary.steps)} Schritte`,
    summary.nights > 0 && `${count(summary.nights)} Nächte`,
    summary.tracks > 0 && `${count(summary.tracks)} Wege`,
    summary.distanceMeters > 0 && formatDistance(summary.distanceMeters),
    summary.visits > 0 && `${count(summary.visits)} Aufenthalte`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'nichts aus der Reisezeit';
}

/**
 * Reads exports in the browser (only the trip's days leave it) and saves them with the trip: day
 * numbers from Samsung Health or Google Fit, ways and stays from Google Maps Timeline. A source
 * imported before can be removed again.
 */
export function ImportDialog({
  trip,
  activity,
  actions,
  onClose,
}: {
  trip: TripDetail;
  activity: TripActivity | undefined;
  actions: TripActions;
  onClose: () => void;
}) {
  const [source, setSource] = useState<ImportSource>('samsung');
  const [read, setRead] = useState<{ payload: ImportPayload; summary: ImportSummary } | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const has: Record<ImportSource, boolean> = {
    samsung: trip.dayMetrics.some((m) => m.sources.includes('samsung')),
    fit: trip.dayMetrics.some((m) => m.sources.includes('fit')),
    timeline: !!activity && (activity.visits.length > 0 || activity.tracks.some((t) => t.source === 'timeline')),
  };

  const choose = (next: ImportSource) => {
    setSource(next);
    setRead(null);
    setError(null);
  };
  const pick = async (files: File[]) => {
    if (files.length === 0) return;
    setReading(true);
    setError(null);
    setRead(null);
    try {
      setRead(await readImport(source, files, { startDate: trip.startDate, endDate: trip.endDate, timeZone: trip.timeZone }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Die Dateien konnten nicht gelesen werden');
    } finally {
      setReading(false);
    }
  };
  const save = async () => {
    if (!read) return;
    setSaving(true);
    const result = await actions.importActivity(read.payload);
    setSaving(false);
    if (result) onClose();
  };
  const info = SOURCES.find((s) => s.source === source)!;
  const empty = read && read.summary.days + read.summary.tracks + read.summary.visits === 0;

  return (
    <Modal
      open
      onClose={onClose}
      title="Daten importieren"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Abbrechen
          </Button>
          <Button onClick={() => void save()} disabled={!read || !!empty} loading={saving}>
            Importieren
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Quelle" className="grid gap-2 sm:grid-cols-3">
          {SOURCES.map(({ source: s, label, icon: Icon, brings }) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={s === source}
              onClick={() => choose(s)}
              className={clsx(
                'rounded-xl border p-3 text-left text-sm',
                s === source ? 'border-brand-500 bg-brand-50' : 'border-gray-200 hover:bg-gray-50',
              )}
            >
              <Icon className="mb-1 h-4 w-4 text-brand-600" aria-hidden />
              <span className="block font-semibold">{label}</span>
              <span className="block text-xs text-ink-muted">{brings}</span>
            </button>
          ))}
        </div>
        <p className="text-sm text-ink-muted">{info.how}</p>
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 p-4 text-sm font-semibold hover:bg-gray-50 focus-within:ring-2 focus-within:ring-brand-300">
          <FileUp className="h-4 w-4" aria-hidden />
          {reading ? 'Wird gelesen …' : 'Dateien wählen'}
          <input
            type="file"
            multiple
            accept=".zip,.csv,.json"
            className="sr-only"
            disabled={reading}
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              void pick(files);
            }}
          />
        </label>
        <p className="text-xs text-ink-muted">
          Die Dateien werden im Browser gelesen; gespeichert wird nur, was in die Reisezeit fällt (und die Nacht davor). Ein neuer
          Import der Zeitachse ersetzt den alten.
        </p>
        {read && (
          <p role="status" className={clsx('rounded-lg px-3 py-2 text-sm', empty ? 'bg-amber-50 text-amber-800' : 'bg-gray-50')}>
            Gefunden: {describe(read.summary)}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        {SOURCES.some((s) => has[s.source]) && (
          <div className="border-t border-gray-100 pt-3">
            <h3 className="text-sm font-bold">Bereits importiert</h3>
            <ul className="mt-1 space-y-1 text-sm">
              {SOURCES.filter((s) => has[s.source]).map(({ source: s, label }) => (
                <li key={s} className="flex items-center justify-between gap-3">
                  <span>{label}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (window.confirm(`Importierte Daten aus ${label} entfernen?`)) void actions.clearImport(s);
                    }}
                  >
                    Entfernen
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}
