import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { FileUp, PenLine, Ruler, Trash2, X } from 'lucide-react';
import { encodePolyline, MODE_KINDS, type PlaceSnapshot, type Track, type TravelMode } from '@itinera/shared';
import { useToast } from '../../components/ui/Toast';
import { Menu } from '../../components/ui/Menu';
import { useConfig } from '../../lib/queries';
import { simplifyPath } from './imports/common';
import { parseGpx } from './imports/gpx';
import { useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

export const WAY_SOURCE_LABEL: Record<Track['source'], string> = {
  manual: 'eingetragen',
  drawn: 'gezeichnet',
  gpx: 'GPX',
  timeline: 'Zeitachse',
};

/** The longest way a leg can be given: half the earth's circumference. */
const MAX_KM = 20_000;
const INVALID_LENGTH = 'Bitte eine Länge wie 2,4 km oder 800 m eingeben';

/** A length as typed: "2,4", "2.4 km", "800 m", "800m"; kilometres without a unit. Null when it is none. */
export function parseLength(input: string): number | null {
  const match = /^(\d+(?:[.,]\d+)?)\s*(km|m)?$/i.exec(input.trim());
  if (!match) return null;
  const value = Number(match[1]!.replace(',', '.'));
  const meters = match[2]?.toLowerCase() === 'm' ? value : value * 1000;
  return meters > 0 && meters <= MAX_KM * 1000 ? Math.round(meters) : null;
}

export interface LegWayProps {
  /** The leg's ends: a place's item id or a lodging's reservation id. */
  fromId: string;
  toId: string;
  from: PlaceSnapshot;
  to: PlaceSnapshot;
  mode: TravelMode;
  /** The leg's own way, if it has one. */
  track: Track | null;
  timeZone: string | null;
  actions: TripActions;
}

/**
 * The leg's length, and what can replace the route's: a length typed by hand, a way drawn on the map
 * or one from a GPX file. The length opens the menu; a way set by hand is marked next to it.
 */
export function LegWay({
  fromId,
  toId,
  from,
  to,
  mode,
  track,
  timeZone,
  actions,
  children,
}: LegWayProps & { children: ReactNode }) {
  const ui = useTripUi();
  const toast = useToast();
  const config = useConfig();
  const file = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const kind = MODE_KINDS[mode];
  const legName = `${from.name} → ${to.name}`;

  const close = () => setEditing(false);
  const commit = () => {
    if (!draft.trim()) return close();
    const meters = parseLength(draft);
    if (meters === null) return setInvalid(true);
    void actions.createTrack({ fromId, toId, kind, source: 'manual', distanceMeters: meters });
    close();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  const loadGpx = async (picked: File) => {
    try {
      const way = parseGpx(await picked.text(), timeZone).find((w) => w.points.length >= 2);
      if (!way) throw new Error('Die GPX-Datei enthält keinen Weg');
      await actions.createTrack({
        fromId,
        toId,
        kind,
        source: 'gpx',
        name: way.name || picked.name,
        polyline: encodePolyline(simplifyPath(way.points)),
        distanceMeters: Math.round(way.distanceMeters),
        durationSeconds: way.durationSeconds,
        startAt: way.startAt,
        endAt: way.endAt,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Die GPX-Datei konnte nicht gelesen werden');
    }
  };

  if (editing) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5">
        <input
          autoFocus
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
          onKeyDown={onKeyDown}
          onBlur={commit}
          placeholder="z. B. 2,4 km"
          aria-label={`Länge ${legName}`}
          aria-invalid={invalid || undefined}
          maxLength={20}
          className="w-24 rounded-md border border-gray-300 bg-white px-1.5 py-0.5 text-xs text-ink outline-none focus:border-brand-500"
        />
        <span className={invalid ? 'font-semibold text-red-700' : undefined} role={invalid ? 'alert' : undefined}>
          {invalid ? INVALID_LENGTH : 'km oder m'}
        </span>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={close}
          aria-label="Eingabe verwerfen"
          className="rounded-full p-0.5 hover:bg-gray-100 hover:text-ink"
        >
          <X className="h-3 w-3" aria-hidden />
        </button>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1">
      <Menu
        align="left"
        header="Weg dieser Strecke (für jedes Verkehrsmittel)"
        items={[
          {
            label: 'Länge eintragen',
            icon: <Ruler className="h-4 w-4" />,
            onSelect: () => {
              setDraft(track?.source === 'manual' ? String(Math.round(track.distanceMeters) / 1000).replace('.', ',') : '');
              setInvalid(false);
              setEditing(true);
            },
          },
          ...(config.data?.mapsApiKey
            ? [
                {
                  label: 'Auf der Karte zeichnen',
                  icon: <PenLine className="h-4 w-4" />,
                  onSelect: () =>
                    ui.setDrawing({
                      label: legName,
                      kind,
                      leg: { fromId, toId, from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng } },
                    }),
                },
              ]
            : []),
          { label: 'GPX-Datei laden …', icon: <FileUp className="h-4 w-4" />, onSelect: () => file.current?.click() },
          ...(track
            ? [
                'divider' as const,
                {
                  label: 'Eigenen Weg entfernen',
                  icon: <Trash2 className="h-4 w-4" />,
                  danger: true,
                  onSelect: () => void actions.deleteTrack(track.id),
                },
              ]
            : []),
        ]}
        trigger={({ toggle, triggerProps }) => (
          <button
            onClick={toggle}
            {...triggerProps}
            aria-label={`Weg ${legName}${track ? ` (${WAY_SOURCE_LABEL[track.source]})` : ''} festlegen`}
            title="Länge eintragen, Weg zeichnen oder GPX laden"
            className="rounded px-0.5 hover:bg-gray-100 hover:text-ink hover:underline"
          >
            {children}
          </button>
        )}
      />
      {track && <span className="rounded bg-gray-100 px-1 font-semibold">{WAY_SOURCE_LABEL[track.source]}</span>}
      <input
        ref={file}
        type="file"
        accept=".gpx,application/gpx+xml"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const picked = e.target.files?.[0];
          e.target.value = '';
          if (picked) void loadGpx(picked);
        }}
      />
    </span>
  );
}
