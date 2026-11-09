import { useState } from 'react';
import { ListChecks, StickyNote } from 'lucide-react';
import type { Section, TripDetail } from '@itinera/shared';
import { PlaceSearch } from '../../components/PlaceSearch';
import { Button, IconButton } from '../../components/ui/Button';
import { sectionLabel } from '../../lib/sections';
import { AddStopButton } from './lodgingStops';
import type { TripActions } from './useTripActions';

/** The input row under a section: search a place, write a note / a checklist entry, or stop at the day's lodging. */
export function AddItemBar({ trip, section, actions }: { trip: TripDetail; section: Section; actions: TripActions }) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  if (section.type === 'checklist') {
    return (
      <form
        className="mt-2 flex items-center gap-2 pl-7"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          setBusy(true);
          const ok = await actions.addItem(section.id, { type: 'todo', text: text.trim() });
          setBusy(false);
          if (ok) setText('');
        }}
      >
        <ListChecks className="h-4 w-4 text-ink-soft" />
        <input
          className="input h-9 flex-1"
          placeholder="Aufgabe hinzufügen"
          aria-label={`Aufgabe zu „${section.title}" hinzufügen`}
          value={text}
          maxLength={500}
          // readOnly instead of disabled: a disabled field loses focus, and the next entry needs it.
          readOnly={busy}
          aria-busy={busy}
          onChange={(e) => setText(e.target.value)}
        />
      </form>
    );
  }

  const saveNote = async () => {
    if (!text.trim()) return setNoteOpen(false);
    setBusy(true);
    const ok = await actions.addItem(section.id, { type: 'note', text: text.trim() });
    setBusy(false);
    if (ok) {
      setText('');
      setNoteOpen(false);
    }
  };

  return (
    <div className="mt-3 pl-10">
      {noteOpen ? (
        <div className="space-y-2">
          <textarea
            autoFocus
            className="input min-h-20"
            placeholder="Notiz schreiben …"
            aria-label="Neue Notiz"
            value={text}
            maxLength={10_000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void saveNote();
              if (e.key === 'Escape') {
                e.stopPropagation();
                setNoteOpen(false);
              }
            }}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setNoteOpen(false)}>
              Abbrechen
            </Button>
            <Button size="sm" loading={busy} onClick={() => void saveNote()}>
              Notiz speichern
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <PlaceSearch
            className="flex-1"
            bias={trip.destination}
            disabled={busy}
            ariaLabel={`Ort zu „${sectionLabel(trip, section)}" hinzufügen`}
            onSelect={async ({ suggestion, sessionToken }) => {
              setBusy(true);
              await actions.addItem(section.id, { type: 'place', placeId: suggestion.placeId, sessionToken });
              setBusy(false);
            }}
          />
          <AddStopButton trip={trip} section={section} actions={actions} />
          <IconButton label="Notiz hinzufügen" onClick={() => setNoteOpen(true)} className="h-10 w-10 bg-gray-50">
            <StickyNote className="h-4 w-4" />
          </IconButton>
        </div>
      )}
    </div>
  );
}
