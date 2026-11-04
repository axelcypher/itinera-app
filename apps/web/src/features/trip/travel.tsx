import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import clsx from 'clsx';
import { BedDouble, Bike, Bus, Car, ExternalLink, Footprints, Plane, RotateCcw, X, type LucideIcon } from 'lucide-react';
import {
  formatLegMinutes,
  googleDirectionsUrl,
  isFlightEstimate,
  parseLegMinutes,
  TRAVEL_MODES,
  type Item,
  type LegRoute,
  type PlaceSnapshot,
  type RouteSegment,
  type TravelMode,
} from '@itinera/shared';
import { Menu } from '../../components/ui/Menu';
import { formatDistance, formatDuration } from '../../lib/format';
import { LegWay, type LegWayProps } from './LegWay';
import { TransitRides } from './TransitRides';

export const TRAVEL_MODE_INFO: Record<TravelMode, { label: string; icon: LucideIcon }> = {
  DRIVE: { label: 'Auto', icon: Car },
  WALK: { label: 'Zu Fuß', icon: Footprints },
  BICYCLE: { label: 'Fahrrad', icon: Bike },
  TRANSIT: { label: 'ÖPNV', icon: Bus },
};

/**
 * The leg to draw after each place: only when the route's next place really is the next place in
 * the list. A route answered for an older order is simply not shown instead of labelling wrong pairs.
 */
export function legsByItem(items: Item[], segments: RouteSegment[]): Map<string, RouteSegment> {
  const places = items.filter((i) => i.place);
  const result = new Map<string, RouteSegment>();
  for (const segment of segments) {
    const index = places.findIndex((p) => p.id === segment.fromItemId);
    if (index >= 0 && places[index + 1]?.id === segment.toItemId) result.set(segment.fromItemId, segment);
  }
  return result;
}

/** Why a leg shows another mode's route: "keine ÖPNV-Verbindung gefunden". */
export const fallbackReason = (mode: TravelMode) => `keine ${TRAVEL_MODE_INFO[mode].label}-Verbindung gefunden`;

/** The stand-in route with its reason in short: "Auto-Route (kein ÖPNV)". */
export const fallbackLabel = (mode: TravelMode, fallbackMode: TravelMode) =>
  `${TRAVEL_MODE_INFO[fallbackMode].label}-Route (kein ${TRAVEL_MODE_INFO[mode].label})`;

/**
 * A leg Google could not route in its own mode shows the car route instead; this says so, with the
 * reason in short on the card (a tooltip alone never shows on a phone).
 */
function FallbackNote({ mode, fallbackMode }: { mode: TravelMode; fallbackMode: TravelMode }) {
  const { icon: Icon, label } = TRAVEL_MODE_INFO[fallbackMode];
  return (
    <span title={`${label}-Route – ${fallbackReason(mode)}`} className="inline-flex items-center gap-1">
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {fallbackLabel(mode, fallbackMode)}
    </span>
  );
}

/** A leg without a route over 1000 km is estimated as a flight, whatever its mode. */
export const FLIGHT_ESTIMATE_LABEL = 'Flug (geschätzt)';
export const FLIGHT_ESTIMATE_TITLE = 'Keine Route über 1000 km: als Flug geschätzt (800 km/h plus 2 Std. am Flughafen)';
const INVALID_TIME = 'Bitte Minuten (135) oder Std.:Min. (2:15) eingeben';
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

export const Dot = () => (
  <span className="text-gray-300" aria-hidden>
    ·
  </span>
);

/**
 * A leg as the itinerary and the timeline word it: time and distance, each with its "ca." where it is
 * only estimated (the print view words its legs in a line of its own).
 */
export interface LegSummary {
  duration: string;
  distance: string;
  /** Shown as an estimated flight: no route over 1000 km, and no time entered by hand. */
  flight: boolean;
}

/**
 * How a leg reads: a time entered by hand (`manual`) is exact and no flight estimate, whatever the
 * distance; a planned transit leg's time is approximate. With a time entered by hand, a flight
 * estimate's distance is just the great circle; a way of its own is measured.
 */
export function legSummary(leg: LegRoute, from: PlaceSnapshot, to: PlaceSnapshot): LegSummary {
  const flight = isFlightEstimate(leg.estimated, from, to);
  const approximate = !leg.manual && (leg.estimated || !!leg.transit);
  return {
    duration: `${approximate ? 'ca. ' : ''}${formatDuration(leg.durationSeconds)}`,
    distance: `${leg.estimated && !leg.track ? (leg.manual && flight ? 'Luftlinie ' : 'ca. ') : ''}${formatDistance(leg.distanceMeters)}`,
    flight: flight && !leg.manual,
  };
}

interface TravelLegProps {
  segment: LegRoute;
  from: PlaceSnapshot;
  to: PlaceSnapshot;
  /** For a leg to or from a lodging: what it is, e.g. "von Hotel Gracery" or "zurück zu Hotel Gracery". */
  lodging?: string;
  /** The day's mode; a leg without its own mode follows it. */
  dayMode: TravelMode;
  /** The leg's own mode, null when it follows the day. */
  legMode: TravelMode | null;
  /** The travel time entered by hand for the leg as it is now (its next place and mode); null: the route's. */
  legMinutes: number | null;
  onChangeMode: (mode: TravelMode | null) => void;
  /** Sets the leg's travel time by hand; null goes back to the route's. */
  onChangeMinutes: (minutes: number | null) => unknown;
  /** The leg's ends and own way: the length then opens what can replace the route's (see LegWay). */
  way?: Omit<LegWayProps, 'from' | 'to' | 'mode'>;
}

/**
 * The leg between two places of a day, or between a lodging and the day: mode (changeable per leg),
 * travel time (enterable by hand, e.g. read from Google Maps where the Routes API has no transit),
 * distance and the leg in Google Maps.
 */
export function TravelLeg({
  segment,
  from,
  to,
  lodging,
  dayMode,
  legMode,
  legMinutes,
  onChangeMode,
  onChangeMinutes,
  way,
}: TravelLegProps) {
  // The chosen mode, even while the segment still holds the previous answer (placeholder data).
  const shownMode = legMode ?? dayMode;
  const { icon: Icon, label } = TRAVEL_MODE_INFO[shownMode];
  const loading = segment.mode !== shownMode;
  const manual = legMinutes !== null;
  // A time entered by hand shows at once; after a reset the route's comes with the next answer.
  const stale = loading || (!manual && segment.manual);
  // A time typed in counts at once, before the route answers with it.
  const { duration, distance, flight } = legSummary(
    { ...segment, manual, durationSeconds: manual ? legMinutes * 60 : segment.durationSeconds },
    from,
    to,
  );
  // Google has no time of its own for this leg: point to where the real one is.
  const unsure = !manual && !stale && (!!segment.fallbackMode || segment.estimated);
  const legName = `${from.name} → ${to.name}`;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const durationButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const open = useRef(false);
  const helpId = useId();

  // Back to the time once the field (or the reset button with the time it reset) is gone.
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      durationButton.current?.focus();
    }
  }, [editing, manual]);

  const edit = () => {
    setDraft(manual ? formatLegMinutes(legMinutes) : '');
    setInvalid(false);
    open.current = true;
    setEditing(true);
  };
  const close = (returnFocus: boolean) => {
    // A field removed while focused may still report a blur: it must not save again.
    open.current = false;
    refocus.current = returnFocus;
    setEditing(false);
  };
  // A live region only speaks when its text changes: the same message again gets a trailing no-break space.
  const announce = (text: string) => setAnnouncement((previous) => (previous === text ? text + NO_BREAK_SPACE : text));
  const save = (minutes: number | null) => {
    if (minutes === legMinutes) return;
    void onChangeMinutes(minutes);
    announce(minutes === null ? 'Fahrzeit wieder automatisch' : `Fahrzeit ${formatDuration(minutes * 60)} gespeichert`);
  };
  /** Saves what was typed; an empty field goes back to the route's time. */
  const commit = (returnFocus: boolean) => {
    if (!open.current) return;
    const minutes = draft.trim() ? parseLegMinutes(draft) : null;
    if (draft.trim() && minutes === null) {
      // Nothing typed is thrown away: the field stays open and says what it needs.
      setInvalid(true);
      announce(INVALID_TIME);
      return;
    }
    save(minutes);
    close(returnFocus);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  };

  return (
    <div className="relative py-1 pl-[46px] text-xs text-ink-muted">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {lodging && (
          <>
            <span className="inline-flex min-w-0 items-center gap-1 font-semibold text-ink">
              <BedDouble className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="truncate">{lodging}</span>
            </span>
            <Dot />
          </>
        )}
        <Menu
          align="left"
          header="Für diese Strecke"
          items={[
            ...TRAVEL_MODES.map((mode) => {
              const ModeIcon = TRAVEL_MODE_INFO[mode].icon;
              return {
                label: TRAVEL_MODE_INFO[mode].label,
                icon: <ModeIcon className="h-4 w-4" />,
                checked: legMode === mode,
                // The day's own mode is "like the day", not a separate choice that outlives a day change.
                onSelect: () => onChangeMode(mode === dayMode ? null : mode),
              };
            }),
            'divider',
            {
              label: `Wie der Tag (${TRAVEL_MODE_INFO[dayMode].label})`,
              checked: legMode === null,
              onSelect: () => onChangeMode(null),
            },
          ]}
          trigger={({ toggle, triggerProps }) => (
            <button
              onClick={toggle}
              {...triggerProps}
              aria-label={`Verkehrsmittel dieser Strecke: ${label}`}
              className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 hover:bg-gray-100 hover:text-ink"
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              {legMode && <span className="font-semibold">{label}</span>}
            </button>
          )}
        />
        {segment.fallbackMode && !loading && (
          <>
            <FallbackNote mode={segment.mode} fallbackMode={segment.fallbackMode} />
            <Dot />
          </>
        )}
        {/* A time entered by hand is no flight estimate, whatever the distance. */}
        {flight && !loading && (
          <>
            <span title={FLIGHT_ESTIMATE_TITLE} className="inline-flex items-center gap-1">
              <Plane className="h-3.5 w-3.5" aria-hidden />
              {FLIGHT_ESTIMATE_LABEL}
            </span>
            <Dot />
          </>
        )}
        {editing ? (
          <span className="inline-flex items-center gap-1.5">
            <input
              autoFocus
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setInvalid(false);
              }}
              onKeyDown={onKeyDown}
              onBlur={() => commit(false)}
              placeholder="z. B. 2:15"
              aria-label={`Fahrzeit ${legName}`}
              aria-describedby={helpId}
              aria-invalid={invalid || undefined}
              maxLength={20}
              className="w-20 rounded-md border border-gray-300 bg-white px-1.5 py-0.5 text-xs text-ink outline-none focus:border-brand-500"
            />
            <span id={helpId} className={clsx(invalid && 'font-semibold text-red-700')}>
              {invalid ? INVALID_TIME : 'Minuten oder Std.:Min., leer = automatisch'}
            </span>
            <button
              // Keeps the field from losing focus first, which would save what was typed.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => close(true)}
              aria-label="Eingabe verwerfen"
              title="Eingabe verwerfen"
              className="rounded-full p-0.5 hover:bg-gray-100 hover:text-ink"
            >
              <X className="h-3 w-3" aria-hidden />
            </button>
          </span>
        ) : (
          <span className={clsx('inline-flex items-center gap-1', stale && 'opacity-50')}>
            <button
              ref={durationButton}
              onClick={edit}
              aria-label={`Fahrzeit ${duration}${manual ? ' (manuell)' : ''} ändern`}
              title={
                !manual && segment.estimated
                  ? `${flight ? 'Als Flug' : 'Luftlinie'} geschätzt – Fahrzeit ändern`
                  : 'Fahrzeit ändern'
              }
              className="rounded px-0.5 hover:bg-gray-100 hover:text-ink hover:underline"
            >
              {duration}
            </button>
            {manual && (
              <>
                <span className="rounded bg-gray-100 px-1 font-semibold">manuell</span>
                <button
                  onClick={() => {
                    // The button goes away with the time it resets.
                    refocus.current = true;
                    save(null);
                  }}
                  aria-label="Automatische Fahrzeit verwenden"
                  title="Automatische Fahrzeit verwenden"
                  className="rounded-full p-0.5 hover:bg-gray-100 hover:text-ink"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden />
                </button>
              </>
            )}
          </span>
        )}
        <Dot />
        <span className={clsx(stale && 'opacity-50')}>
          {way ? (
            <LegWay {...way} from={from} to={to} mode={shownMode}>
              {distance}
            </LegWay>
          ) : (
            distance
          )}
        </span>
        <Dot />
        <a
          href={googleDirectionsUrl(from, to, shownMode)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Strecke ${legName} in Google Maps öffnen`}
          className={clsx(
            'inline-flex items-center gap-0.5 font-semibold hover:text-ink hover:underline',
            unsure && 'text-brand-700',
          )}
        >
          Google Maps
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      </div>
      {!segment.transit && segment.lineChoice && way && !stale && (
        <p className="mt-0.5 text-[11px] text-ink-soft">
          Linien gewählt, gerade ohne Bahnverbindung ·{' '}
          <button
            type="button"
            className="underline hover:text-ink"
            onClick={() => void way.actions.setLegLines(way.fromId, way.toId, null)}
          >
            Linienwahl aufheben
          </button>
        </p>
      )}
      {segment.transit && !stale && (
        <TransitRides
          plan={segment.transit}
          lineChoice={segment.lineChoice}
          choose={way && { from, to, fromId: way.fromId, toId: way.toId, actions: way.actions }}
        />
      )}
      {unsure && !editing && (
        <p className="mt-0.5">
          {segment.fallbackMode
            ? `Keine ${TRAVEL_MODE_INFO[segment.mode].label}-Zeit von Google.`
            : flight
              ? 'Als Flug geschätzt.'
              : 'Nur geschätzt.'}{' '}
          Zeit in Google Maps nachsehen und{' '}
          <button
            onClick={edit}
            aria-label={`Fahrzeit ${legName} hier eintragen`}
            className="font-semibold text-brand-700 hover:underline"
          >
            hier eintragen
          </button>
          .
        </p>
      )}
      {/* sr-only is absolutely positioned: the row (relative) holds it, wherever the row is rendered. */}
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </div>
  );
}

export function routeTotals(segments: LegRoute[]) {
  return segments.reduce((sum, s) => ({ seconds: sum.seconds + s.durationSeconds, meters: sum.meters + s.distanceMeters }), {
    seconds: 0,
    meters: 0,
  });
}
