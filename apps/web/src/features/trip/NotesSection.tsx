import { useEffect, useRef, useState } from 'react';
import type { TripDetail } from '@itinera/shared';
import { CollapsibleBlock } from './CollapsibleBlock';
import type { TripActions } from './useTripActions';

const SAVE_DELAY_MS = 800;

/** Free-form trip notes; saves while typing (debounced) and on blur. */
export function NotesSection({ trip, actions }: { trip: TripDetail; actions: TripActions }) {
  const [draft, setDraft] = useState(trip.notes);
  const focused = useRef(false);
  const saved = useRef(trip.notes);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    saved.current = trip.notes;
    if (!focused.current) setDraft(trip.notes);
  }, [trip.notes]);

  const save = (value: string) => {
    window.clearTimeout(timer.current);
    if (value === saved.current) return;
    const previous = saved.current;
    saved.current = value;
    void actions.updateTrip({ notes: value }).then((result) => {
      // A failed save must not count as saved, or the next blur would skip it.
      if (!result && saved.current === value) saved.current = previous;
    });
  };

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <CollapsibleBlock id="block-notes" title="Notizen">
      <textarea
        value={draft}
        aria-label="Notizen zur Reise"
        placeholder="Hier ist Platz für alles: Packliste, Ideen, Links, Visa-Infos …"
        maxLength={50_000}
        onFocus={() => (focused.current = true)}
        onChange={(e) => {
          const value = e.target.value;
          setDraft(value);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => save(value), SAVE_DELAY_MS);
        }}
        onBlur={() => {
          focused.current = false;
          save(draft);
        }}
        className="input min-h-24 resize-y bg-gray-50 leading-relaxed"
      />
    </CollapsibleBlock>
  );
}
