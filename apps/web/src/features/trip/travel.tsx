import { Bike, Bus, Car, Footprints, type LucideIcon } from 'lucide-react';
import { TRAVEL_MODES, type Item, type PlaceSnapshot, type RouteSegment, type TravelMode } from '@itinera/shared';
import { Menu } from '../../components/ui/Menu';
import { formatDistance, formatDuration } from '../../lib/format';

export const TRAVEL_MODE_INFO: Record<TravelMode, { label: string; icon: LucideIcon; google: string }> = {
  DRIVE: { label: 'Auto', icon: Car, google: 'driving' },
  WALK: { label: 'Zu Fuß', icon: Footprints, google: 'walking' },
  BICYCLE: { label: 'Fahrrad', icon: Bike, google: 'bicycling' },
  TRANSIT: { label: 'ÖPNV', icon: Bus, google: 'transit' },
};

export function directionsUrl(from: PlaceSnapshot, to: PlaceSnapshot, mode: TravelMode): string {
  const params = new URLSearchParams({
    api: '1',
    origin: `${from.lat},${from.lng}`,
    destination: `${to.lat},${to.lng}`,
    travelmode: TRAVEL_MODE_INFO[mode].google,
  });
  if (from.placeId) params.set('origin_place_id', from.placeId);
  if (to.placeId) params.set('destination_place_id', to.placeId);
  return `https://www.google.com/maps/dir/?${params}`;
}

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

interface TravelLegProps {
  segment: RouteSegment;
  from: PlaceSnapshot;
  to: PlaceSnapshot;
  /** The day's mode; a leg without its own mode follows it. */
  dayMode: TravelMode;
  /** The leg's own mode, null when it follows the day. */
  legMode: TravelMode | null;
  onChangeMode: (mode: TravelMode | null) => void;
}

/** The leg between two places of a day: mode (changeable per leg), time, distance and Google directions. */
export function TravelLeg({ segment, from, to, dayMode, legMode, onChangeMode }: TravelLegProps) {
  // The chosen mode, even while the segment still holds the previous answer (placeholder data).
  const shownMode = legMode ?? dayMode;
  const { icon: Icon, label } = TRAVEL_MODE_INFO[shownMode];
  const loading = segment.mode !== shownMode;
  return (
    <div className="flex items-center gap-2 py-1 pl-[46px] text-xs text-ink-muted">
      <Menu
        align="left"
        header="Für diese Etappe"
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
            aria-label={`Verkehrsmittel dieser Etappe: ${label}`}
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
          <span className="text-gray-300" aria-hidden>
            ·
          </span>
        </>
      )}
      <span title={segment.estimated ? 'Luftlinie geschätzt' : undefined} className={loading ? 'opacity-50' : undefined}>
        {segment.estimated && 'ca. '}
        {formatDuration(segment.durationSeconds)} · {formatDistance(segment.distanceMeters)}
      </span>
      <span className="text-gray-300" aria-hidden>
        ·
      </span>
      <a
        href={directionsUrl(from, to, shownMode)}
        target="_blank"
        rel="noreferrer noopener"
        className="font-semibold hover:text-ink hover:underline"
      >
        Route
      </a>
    </div>
  );
}

export function routeTotals(segments: RouteSegment[]) {
  return segments.reduce((sum, s) => ({ seconds: sum.seconds + s.durationSeconds, meters: sum.meters + s.distanceMeters }), {
    seconds: 0,
    meters: 0,
  });
}
