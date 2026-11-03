import { useEffect, useMemo, useRef } from 'react';
import { useMap } from '@vis.gl/react-google-maps';
import { Check, PenLine, Undo2, X } from 'lucide-react';
import { decodePolyline, lineLength, type LatLng, type Track } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { formatDistance } from '../../lib/format';
import type { DrawTarget } from './TripUi';

/**
 * The current day's route stands out (wider, opaque, on top); the other days' stay in their colours,
 * a little thinner and lighter, so they can still be told apart. For planned legs and recorded ways.
 */
export type Emphasis = 'focus' | 'muted';
export const LINE_STYLE: Record<Emphasis | 'normal', { weight: number; opacity: number; zIndex: number }> = {
  focus: { weight: 7, opacity: 1, zIndex: 10 },
  normal: { weight: 4, opacity: 0.85, zIndex: 2 },
  muted: { weight: 3, opacity: 0.45, zIndex: 1 },
};

const DOT = { icon: { path: 'M 0,-0.5 0,0.5', strokeOpacity: 0.9, strokeWeight: 3, scale: 2 }, offset: '0', repeat: '8px' };

/** A line of points on the map; dotted for a recorded way, so it does not pass for a planned route. */
export function PathLine({
  path,
  color,
  dotted = false,
  emphasis,
}: {
  path: LatLng[];
  color: string;
  dotted?: boolean;
  /** The current day's way stands out, the others' recede (see LINE_STYLE). */
  emphasis?: Emphasis;
}) {
  const map = useMap();
  const line = useRef<google.maps.Polyline | null>(null);

  useEffect(() => {
    if (!map) return;
    line.current = new google.maps.Polyline({ map, clickable: false });
    return () => {
      line.current?.setMap(null);
      line.current = null;
    };
  }, [map]);

  useEffect(() => {
    const style = LINE_STYLE[emphasis ?? 'normal'];
    const { opacity } = style;
    // Recorded ways dotted, a little thinner than planned legs; under them unless they are the focus.
    const weight = dotted ? style.weight * 0.75 : style.weight;
    line.current?.setOptions({
      path,
      strokeColor: color,
      strokeWeight: weight,
      strokeOpacity: dotted ? 0 : opacity,
      icons: dotted ? [{ ...DOT, icon: { ...DOT.icon, strokeColor: color, strokeOpacity: opacity, strokeWeight: weight } }] : [],
      zIndex: emphasis === 'focus' ? style.zIndex - 1 : dotted ? 1 : 2,
    });
  }, [path, color, dotted, emphasis]);
  return null;
}

/** The ways of days (imported, GPX, drawn) on the map, each in its day's colour. */
export function DayWayLines({
  tracks,
  colorFor,
  emphasisFor,
}: {
  tracks: Track[];
  colorFor: (date: string) => string | null;
  emphasisFor: (date: string) => Emphasis | undefined;
}) {
  const lines = useMemo(
    () =>
      tracks.flatMap((track) => {
        const color = track.date && track.polyline ? colorFor(track.date) : null;
        return color ? [{ id: track.id, date: track.date!, path: decodePolyline(track.polyline!), color }] : [];
      }),
    [tracks, colorFor],
  );
  return (
    <>
      {lines.map((line) => (
        <PathLine key={line.id} path={line.path} color={line.color} dotted emphasis={emphasisFor(line.date)} />
      ))}
    </>
  );
}

/** The bar above the map while a way is drawn: what for, how long so far, undo, cancel, save. */
export function DrawToolbar({
  target,
  path,
  saving,
  onUndo,
  onCancel,
  onSave,
}: {
  target: DrawTarget;
  /** The line as it would be saved (for a leg: from its start through the points to its end). */
  path: LatLng[];
  saving: boolean;
  onUndo: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const clicked = target.leg ? path.length - 2 : path.length;
  const ready = path.length >= 2 && clicked > 0;
  return (
    <div
      role="region"
      aria-label="Weg zeichnen"
      className="absolute left-3 right-3 top-3 z-20 rounded-xl bg-white p-3 text-sm shadow-pop sm:left-1/2 sm:right-auto sm:w-[26rem] sm:-translate-x-1/2"
    >
      <div className="flex items-center gap-2 font-semibold">
        <PenLine className="h-4 w-4 text-brand-600" aria-hidden />
        <span className="truncate">{target.label}</span>
      </div>
      <p className="mt-1 text-xs text-ink-muted" aria-live="polite">
        {clicked === 0
          ? target.leg
            ? 'Auf die Karte tippen, um den Weg zwischen Start und Ziel festzulegen.'
            : 'Auf die Karte tippen, um Punkte des Wegs zu setzen.'
          : `${clicked} ${clicked === 1 ? 'Punkt' : 'Punkte'} · ${formatDistance(lineLength(path))}`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" variant="ghost" onClick={onUndo} disabled={clicked === 0} aria-label="Letzten Punkt entfernen">
          <Undo2 className="h-4 w-4" aria-hidden />
          <span className="hidden sm:inline" aria-hidden>
            Rückgängig
          </span>
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} className="ml-auto">
          <X className="h-4 w-4" aria-hidden /> Abbrechen
        </Button>
        <Button size="sm" onClick={onSave} disabled={!ready} loading={saving}>
          <Check className="h-4 w-4" aria-hidden /> Speichern
        </Button>
      </div>
    </div>
  );
}
