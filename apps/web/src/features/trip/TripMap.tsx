import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import {
  AdvancedMarker,
  APIProvider,
  Map as GoogleMap,
  RenderingType,
  useMap,
  type MapMouseEvent,
} from '@vis.gl/react-google-maps';
import { BedDouble, Flag, Loader2, MapPinOff, Plus, Scan, Star, X } from 'lucide-react';
import clsx from 'clsx';
import {
  TRANSIT_ATTRIBUTION,
  dayGroups,
  decodePolyline,
  encodePolyline,
  isLodgingStop,
  markedName,
  sectionAccepts,
  type LatLng,
  type LegStop,
  type PlaceKind,
  type PlaceSnapshot,
  type Reservation,
  type SectionRoute,
  type TripDetail,
} from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { Menu } from '../../components/ui/Menu';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { errorMessage } from '../../lib/api';
import { formatRating } from '../../lib/format';
import { routeQueryOptions, useConfig, usePlaceDetails, useTripActivity } from '../../lib/queries';
import { dayIndex, placeIdsInTrip, placeNumbers, sectionColor, sectionLabel, todayIn } from '../../lib/sections';
import { dayLegs } from './dayLegs';
import { passesFilters, type PlaceFilter } from './filter/placeFilters';
import { DayWayLines, DrawToolbar, LINE_STYLE, PathLine, type Emphasis } from './MapWays';
import { focusDayOf, inScope, mapScope } from './mapScope';
import { MONOCHROME_STYLE } from './mapStyles/monochrome';
import { Marker } from './placeKinds';
import { PANEL_WIDTH } from './PlacePanel';
import { StatsPanel, TripHeatmap, useMapStats } from './stats/MapStats';
import { fallbackLabel } from './travel';
import { useHoveredItem, useSetHoveredItem, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

interface MapPlace {
  itemId: string;
  sectionId: string;
  place: PlaceSnapshot;
  color: string;
  number: number | null;
  kind: PlaceKind;
}

/**
 * Stacking by place kind on top of the number: a highlight over ordinary places, which cover transit
 * stations; the hovered or selected marker over all.
 */
const KIND_Z: Record<PlaceKind, number> = { transit: 0, normal: 200, highlight: 400 };

interface TripMapProps {
  trip: TripDetail;
  actions: TripActions;
  onOpenReservation: (reservation: Reservation) => void;
}

/** The planner's vector map (with the map ID) or the statistics' raster map in greys. */
type MapMode = 'planner' | 'stats';
// The maps' ids in the API provider: two maps live side by side, so each needs its own.
const PLANNER_MAP = 'trip-planner';
const STATS_MAP = 'trip-stats';
/** Outside the filter view the map shows every place. */
const NO_FILTERS: ReadonlySet<PlaceFilter> = new Set();
/** The least of the map that has to stay beside the place's details for a selection to be centred there. */
const BESIDE_PANEL = 240;

interface Camera {
  center: google.maps.LatLngLiteral;
  zoom: number;
}

declare global {
  interface Window {
    /** Google calls this when the Maps key is rejected (wrong key, referrer not allowed, API disabled). */
    gm_authFailure?: () => void;
  }
}

// Line patterns drawn as repeated symbols on an invisible stroke.
const DASHES = { icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.8, scale: 3 }, offset: '0', repeat: '14px' };
const DOTS = {
  icon: { path: 'M 0,-1 A 1,1 0 1 1 0,1 A 1,1 0 1 1 0,-1', fillOpacity: 0.9, strokeOpacity: 0, scale: 2.5 },
  offset: '0',
  repeat: '9px',
};

interface PolylineProps {
  encoded: string | null;
  from: LatLng;
  to: LatLng;
  color: string;
  /** Another mode's route stands in for the leg's own (the car route for transit). */
  fallback: boolean;
  emphasis?: Emphasis;
}

/** A dashed or dotted pattern in a line's style: as light and as wide (relative to the normal line). */
const styled = (pattern: typeof DASHES | typeof DOTS, style: (typeof LINE_STYLE)['normal']) => {
  const lighter = style.opacity / LINE_STYLE.normal.opacity;
  return {
    ...pattern,
    icon: {
      ...pattern.icon,
      scale: (pattern.icon.scale * style.weight) / LINE_STYLE.normal.weight,
      strokeOpacity: pattern.icon.strokeOpacity * lighter,
      ...('fillOpacity' in pattern.icon ? { fillOpacity: pattern.icon.fillOpacity * lighter } : {}),
    },
  };
};

/** One leg on the map. Decoding is memoised on the encoded string, so re-renders do not touch the map object. */
function Polyline({ encoded, from, to, color, fallback, emphasis }: PolylineProps) {
  const map = useMap();
  const line = useRef<google.maps.Polyline | null>(null);
  const { lat: fromLat, lng: fromLng } = from;
  const { lat: toLat, lng: toLng } = to;
  const path = useMemo(
    () =>
      encoded
        ? decodePolyline(encoded)
        : [
            { lat: fromLat, lng: fromLng },
            { lat: toLat, lng: toLng },
          ],
    [encoded, fromLat, fromLng, toLat, toLng],
  );

  useEffect(() => {
    if (!map) return;
    line.current = new google.maps.Polyline({ map, clickable: false });
    return () => {
      line.current?.setMap(null);
      line.current = null;
    };
  }, [map]);

  useEffect(() => {
    // Estimated legs are straight lines: drawn dashed so they do not pass for real routes. A car route
    // standing in for transit follows the roads, but is dotted so it does not pass for a transit route.
    const pattern = !encoded ? DASHES : fallback ? DOTS : null;
    const style = LINE_STYLE[emphasis ?? 'normal'];
    line.current?.setOptions({
      path,
      strokeColor: color,
      strokeWeight: style.weight,
      strokeOpacity: pattern ? 0 : style.opacity,
      icons: pattern ? [styled(pattern, style)] : [],
      zIndex: style.zIndex,
    });
  }, [path, color, encoded, fallback, emphasis]);
  return null;
}

const pointKey = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/** What FitBounds remembers; kept by the canvas, so it outlives switching between the planner and the statistics map. */
interface FitState {
  /** The fitKey the last fit was made for. */
  fittedFor: string | null;
  /** A fit is waiting (first load, or asked for while the map was hidden). */
  due: boolean;
  /** The places the view was last checked against. */
  known: Set<string>;
}

interface FitBoundsProps {
  points: LatLng[];
  fallback: LatLng;
  /** Changes whenever the map should fit itself anew (day filter, hidden places, the button). */
  fitKey: string;
  /** Changes when the map may have been shown or hidden (the phone's list/map toggle). */
  shown: boolean;
  state: { current: FitState };
}

/**
 * Fits the map to the visible places on first load, when the day filter or the hidden places change,
 * and on request. Other edits keep the user's pan and zoom: a place added outside the view is only
 * panned to, at the same zoom, instead of zooming out to everything.
 *
 * A phone keeps the map in the page while it shows the list, hidden at 0×0. A fit asked for then
 * waits until the map is shown again; showing it otherwise keeps the view it had.
 *
 * It sits in whichever map is shown (planner or statistics). Its state lives with the canvas, so
 * switching maps is not a first load: the map shown next takes over the view instead of fitting.
 */
function FitBounds({ points, fallback, fitKey, shown, state }: FitBoundsProps) {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    const fit = state.current;
    if (fit.fittedFor !== fitKey) {
      fit.fittedFor = fitKey;
      fit.due = true;
    }
    const div = map.getDiv();
    // Places added meanwhile stay "new" (known is left alone), so they are panned to once it shows.
    if (div.offsetWidth === 0 || div.offsetHeight === 0) return;
    const keys = new Set(points.map(pointKey));
    if (!fit.due) {
      const added = points.filter((p) => !fit.known.has(pointKey(p)));
      fit.known = keys;
      const bounds = map.getBounds();
      const outside = added.filter((p) => bounds && !bounds.contains(p));
      if (outside.length > 0) map.panTo(outside[outside.length - 1]!);
      return;
    }
    fit.due = false;
    fit.known = keys;
    if (points.length === 0) {
      map.setCenter(fallback);
      map.setZoom(12);
    } else if (points.length === 1) {
      map.setCenter(points[0]!);
      map.setZoom(15);
    } else {
      const bounds = new google.maps.LatLngBounds();
      points.forEach((p) => bounds.extend(p));
      map.fitBounds(bounds, 64);
    }
  }, [map, points, fallback, fitKey, shown, state]);
  return null;
}

/**
 * Pans to a place selected in the plan. Only in the planner's map while it is shown; coming back from
 * the statistics is not a selection: the place selected then is not panned to, the carried view stays.
 */
function PanToSelected({ position, panelOpen }: { position: LatLng | null; panelOpen: boolean }) {
  const map = useMap();
  const seen = useRef(position);
  useEffect(() => {
    // Only a new selection moves the map: folding the details away or out again does not.
    // Before the map exists nothing counts as seen: a selection made while it loads is panned to once it is there.
    if (!map || position === seen.current) return;
    seen.current = position;
    if (!position) return;
    map.panTo(position);
    // The details lie over the map's right side: the place goes to the middle of what stays in view.
    if (panelOpen && map.getDiv().offsetWidth - PANEL_WIDTH >= BESIDE_PANEL) map.panBy(PANEL_WIDTH / 2, 0);
  }, [map, position, panelOpen]);
  return null;
}

function MapMessage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center bg-canvas p-8">
      <div className="max-w-sm text-center">
        <MapPinOff className="mx-auto mb-3 h-10 w-10 text-ink-soft" aria-hidden />
        <h3 className="font-bold">{title}</h3>
        <p className="mt-1 text-sm text-ink-muted">{children}</p>
      </div>
    </div>
  );
}

export function TripMap(props: TripMapProps) {
  const config = useConfig();
  const [authFailed, setAuthFailed] = useState(false);

  useEffect(() => {
    window.gm_authFailure = () => setAuthFailed(true);
    return () => {
      window.gm_authFailure = undefined;
    };
  }, []);

  if (config.isPending) return <div className="h-full bg-canvas" />;
  const key = config.data?.mapsApiKey;
  if (!key) {
    return (
      <MapMessage title="Karte nicht verfügbar">
        Für die Karte wird ein Google-Maps-Schlüssel benötigt (<code>GOOGLE_MAPS_BROWSER_KEY</code>).
      </MapMessage>
    );
  }
  if (authFailed) {
    return (
      <MapMessage title="Google hat den Kartenschlüssel abgelehnt">
        Prüfe, ob die Maps JavaScript API aktiviert ist und die Adresse dieser Seite als HTTP-Referrer erlaubt ist.
      </MapMessage>
    );
  }
  return (
    <APIProvider apiKey={key} language="de" region="DE">
      <TripMapCanvas {...props} mapId={config.data?.mapId ?? 'DEMO_MAP_ID'} />
    </APIProvider>
  );
}

/** The floating card at the bottom of the map: photo, name, rating, address and one action row. */
function MapPlaceCard({ place, onClose, children }: { place: PlaceSnapshot; onClose: () => void; children: ReactNode }) {
  return (
    <div className="absolute bottom-20 left-1/2 z-10 flex w-[min(92%,26rem)] -translate-x-1/2 gap-3 rounded-2xl bg-white p-3 shadow-pop lg:bottom-4">
      <PlacePhoto photoName={place.photoName} alt={place.name} width={200} className="h-20 w-20 shrink-0 rounded-xl" />
      <div className="min-w-0 flex-1">
        <h4 className="truncate pr-6 font-bold">{place.name}</h4>
        <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-muted">
          {place.rating !== null && (
            <>
              <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
              {formatRating(place.rating)}
            </>
          )}
          {place.category && <span className="truncate">· {place.category}</span>}
        </div>
        {place.address && <p className="mt-1 line-clamp-2 text-xs text-ink-muted">{place.address}</p>}
        <div className="mt-1.5">{children}</div>
      </div>
      <button
        onClick={onClose}
        aria-label="Schließen"
        className="absolute right-2 top-2 rounded-full p-1 text-ink-soft hover:bg-gray-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** One numbered marker. Memoised and reading the hover state itself, so hovering re-renders only it. */
const PlaceMarker = memo(function PlaceMarker({ place, onSelect }: { place: MapPlace; onSelect: (itemId: string) => void }) {
  const hovered = useHoveredItem() === place.itemId;
  const setHovered = useSetHoveredItem();
  const { selectedItemId } = useTripUi();
  const active = hovered || selectedItemId === place.itemId;
  const { lat, lng } = place.place;
  const position = useMemo(() => ({ lat, lng }), [lat, lng]);
  return (
    <AdvancedMarker
      position={position}
      title={markedName(place.place.name, place.kind)}
      zIndex={active ? 1000 : KIND_Z[place.kind] + (place.number ?? 1)}
      onClick={() => onSelect(place.itemId)}
      onMouseEnter={() => setHovered(place.itemId)}
      onMouseLeave={() => setHovered(null)}
    >
      <Marker
        color={place.color}
        number={place.number}
        kind={place.kind}
        size="map"
        className={clsx('transition-transform', active && 'scale-125')}
      />
    </AdvancedMarker>
  );
});

/** Card for a place clicked on the map that is not in the trip yet. */
function PoiCard({
  trip,
  actions,
  placeId,
  onClose,
}: {
  trip: TripDetail;
  actions: TripActions;
  placeId: string;
  onClose: () => void;
}) {
  const details = usePlaceDetails(placeId, true);
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const targets = trip.sections.filter((s) => sectionAccepts(s.type, 'place'));
  const added = placeIdsInTrip(trip).has(placeId);

  const add = async (sectionId: string) => {
    setAdding(true);
    const result = await actions.addItem(sectionId, { type: 'place', placeId });
    setAdding(false);
    const section = trip.sections.find((s) => s.id === sectionId);
    if (result && section) {
      toast.success(`Zu „${sectionLabel(trip, section)}" hinzugefügt`);
      onClose();
    }
  };

  if (details.isPending || details.isError) {
    return (
      <div className="absolute bottom-20 left-1/2 z-10 w-[min(92%,26rem)] -translate-x-1/2 rounded-2xl bg-white p-4 text-sm shadow-pop lg:bottom-4">
        {details.isPending ? (
          <span className="flex items-center gap-2 text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> Ort wird geladen …
          </span>
        ) : (
          <span className="text-red-600">{errorMessage(details.error)}</span>
        )}
      </div>
    );
  }
  return (
    <MapPlaceCard place={details.data} onClose={onClose}>
      {added ? (
        <span className="text-xs font-semibold text-emerald-700">Schon in der Reise</span>
      ) : (
        <Menu
          align="left"
          header="Hinzufügen zu"
          items={targets.map((s) => ({ label: sectionLabel(trip, s), onSelect: () => void add(s.id) }))}
          trigger={({ toggle, triggerProps }) => (
            <Button size="sm" loading={adding} onClick={toggle} {...triggerProps}>
              <Plus className="h-4 w-4" /> Hinzufügen
            </Button>
          )}
        />
      )}
    </MapPlaceCard>
  );
}

function TripMapCanvas({ trip, actions, onOpenReservation, mapId }: TripMapProps & { mapId: string }) {
  const ui = useTripUi();
  const [poiPlaceId, setPoiPlaceId] = useState<string | null>(null);
  const days = trip.sections.filter((s) => s.type === 'day');
  const scope = useMemo(() => mapScope(trip, ui.mapFilter), [trip, ui.mapFilter]);
  const statsOpen = ui.view === 'stats';
  const stats = useMapStats(trip, scope, statsOpen);
  // Ways of days (imported, GPX, drawn): with the activity, loaded once and kept.
  const activity = useTripActivity(trip.id).data;

  // The statistics get a map of their own: a raster map in greys (JSON styles do not apply to the
  // planner's vector map, whose look comes from the map ID's cloud style). It shows while the statistics
  // page is open. Each map is created the first time it is shown and then kept, hidden, so switching
  // reloads neither map nor heat overlay. Drawing happens on the planner map; the statistics come back afterwards.
  const statsShown = statsOpen && !ui.drawing;
  const mode: MapMode = statsShown ? 'stats' : 'planner';
  const plannerMap = useMap(PLANNER_MAP);
  const statsMap = useMap(STATS_MAP);
  const shownMap = mode === 'stats' ? statsMap : plannerMap;
  const [created, setCreated] = useState<ReadonlySet<MapMode>>(() => new Set([mode]));
  if (!created.has(mode)) setCreated(new Set([...created, mode]));
  const fitState = useRef<FitState>({ fittedFor: null, due: true, known: new Set() });
  // The view of the map switched away from: the map shown next takes it over, so nothing jumps. A map
  // made for the switch starts there (its default camera); one that exists already is moved there.
  const [carried, setCarried] = useState<{ to: MapMode; camera: Camera; move: boolean } | null>(null);
  const [shownMode, setShownMode] = useState(mode);
  if (shownMode !== mode) {
    // Adjusting state while rendering, as React recommends for "previous value" comparisons: the
    // statistics page opened or closed (or drawing began or ended), so the other map takes over the view.
    setShownMode(mode);
    const from = shownMode === 'stats' ? statsMap : plannerMap;
    const center = from?.getCenter();
    const zoom = from?.getZoom();
    const existing = mode === 'stats' ? statsMap : plannerMap;
    setCarried(
      center && zoom !== undefined ? { to: mode, camera: { center: center.toJSON(), zoom }, move: existing !== null } : null,
    );
    // A Google place's card belongs to the planner map (the statistics map shows no places).
    if (mode === 'stats') setPoiPlaceId(null);
  }
  useEffect(() => {
    if (shownMap && carried?.move && carried.to === mode) shownMap.moveCamera(carried.camera);
  }, [shownMap, carried, mode]);
  const startCamera = carried?.camera ?? null;

  // The filter view shows only the places of the chosen kinds; the map follows it, without the ways
  // between them (they would run through places it leaves out).
  const filters = ui.view === 'filter' ? ui.placeFilters : NO_FILTERS;
  const filtering = filters.size > 0;

  const routes = useQueries({ queries: days.map((section) => routeQueryOptions(trip, section)) });
  const routeBySection = new Map<string, SectionRoute | undefined>();
  days.forEach((section, i) => routeBySection.set(section.id, routes[i]?.data));

  const places = useMemo(() => {
    const result: MapPlace[] = [];
    for (const section of trip.sections) {
      if (!inScope(scope, section.id)) continue;
      // Hidden and filtered places count all the same, so the markers keep the numbers the plan shows.
      const numbers = section.type === 'day' ? placeNumbers(section) : null;
      for (const item of section.items) {
        // A stop at the lodging has the lodging's own marker; the legs still run through it.
        if (!item.place || isLodgingStop(item) || item.hiddenOnMap || !passesFilters(item, filters)) continue;
        const number = numbers?.get(item.id) ?? null;
        result.push({
          itemId: item.id,
          sectionId: section.id,
          place: item.place,
          color: sectionColor(trip, section),
          number,
          kind: item.placeKind,
        });
      }
    }
    return result;
  }, [trip, scope, filters]);
  const points = useMemo(() => places.map((p) => ({ lat: p.place.lat, lng: p.place.lng })), [places]);
  const [fitRequest, setFitRequest] = useState(0);
  // Hiding (or showing) a place is about what the map should cover: fit again when that is what
  // changed for a place in the current filter. Places that come or go (added, deleted, undone, a
  // deleted day) and places of other days do not count.
  const hiddenStates = useMemo(
    () =>
      new Map(
        trip.sections
          .filter((s) => inScope(scope, s.id))
          .flatMap((s) => s.items.filter((i) => i.place).map((i) => [i.id, i.hiddenOnMap] as const)),
      ),
    [trip.sections, scope],
  );
  const [seenHidden, setSeenHidden] = useState(hiddenStates);
  if (seenHidden !== hiddenStates) {
    // Adjusting state while rendering, as React recommends for "previous value" comparisons.
    setSeenHidden(hiddenStates);
    if ([...hiddenStates].some(([id, hidden]) => seenHidden.has(id) && seenHidden.get(id) !== hidden)) {
      setFitRequest((n) => n + 1);
    }
  }

  const lodging = trip.reservations.filter((r) => r.type === 'lodging' && r.place);
  const visibleDays = days.filter((d) => inScope(scope, d.id));
  const selected = places.find((p) => p.itemId === ui.selectedItemId) ?? null;
  const fallback = useMemo(
    () => ({ lat: trip.destination.lat, lng: trip.destination.lng }),
    [trip.destination.lat, trip.destination.lng],
  );
  const selectedLat = selected?.place.lat;
  const selectedLng = selected?.place.lng;
  const selectedPosition = useMemo(
    () => (selectedLat !== undefined && selectedLng !== undefined ? { lat: selectedLat, lng: selectedLng } : null),
    [selectedLat, selectedLng],
  );

  const { selectItem, mobileMap, view } = ui;
  const selectFromMap = useMemo(
    () => (itemId: string) => {
      setPoiPlaceId(null);
      // On a phone the map is a view of its own: show the card on the map instead of jumping to the list.
      // The filter view lists the place itself, so it stays.
      selectItem(itemId, { scroll: !mobileMap && view !== 'filter' });
    },
    [selectItem, mobileMap, view],
  );

  // While new legs load the previous ones are kept; draw only those that still connect neighbours
  // (or the day's first or last place with its lodging).
  const legs = (filtering ? [] : visibleDays).flatMap((section) => {
    // A leg to or from a hidden place would draw the far-away stopover back onto the map.
    const items = section.items.filter((i) => i.place && !i.hiddenOnMap);
    const color = sectionColor(trip, section);
    const shown = dayLegs(trip, section, section.items, routeBySection.get(section.id));
    const between = [...shown.byItem.values()].flatMap((segment) => {
      const from = items.find((i) => i.id === segment.fromItemId)?.place;
      const to = items.find((i) => i.id === segment.toItemId)?.place;
      return from && to
        ? [{ key: `${segment.fromItemId}-${segment.toItemId}`, segment, from, to, color, sectionId: section.id }]
        : [];
    });
    const drawn = (stop: LegStop) => stop.type === 'lodging' || items.some((i) => i.id === stop.id);
    const lodging = [shown.start, shown.end].flatMap((leg) =>
      leg?.segment && drawn(leg.ends.from) && drawn(leg.ends.to)
        ? [
            {
              key: `${section.id}:${leg.ends.from.id}-${leg.ends.to.id}`,
              segment: leg.segment,
              from: leg.ends.from.place,
              to: leg.ends.to.place,
              color,
              sectionId: section.id,
            },
          ]
        : [],
    );
    return [...between, ...lodging];
  });
  const standIn = legs.find((l) => l.segment.polyline && l.segment.fallbackMode)?.segment;
  const estimated = legs.some((l) => !l.segment.polyline);
  // Lines planned on the rail network from OpenStreetMap: credited on the map (ODbL).
  const onNetwork = legs.some((l) => l.segment.transit);

  // Drawing a way: the clicked points (a leg's line runs from its start through them to its end).
  const { drawing, setDrawing, setMobileMap } = ui;
  const [drawPoints, setDrawPoints] = useState<LatLng[]>([]);
  const [drawFor, setDrawFor] = useState(drawing);
  const [savingWay, setSavingWay] = useState(false);
  if (drawFor !== drawing) {
    setDrawFor(drawing);
    setDrawPoints([]);
  }
  const drawPath = useMemo(
    () => (drawing?.leg ? [drawing.leg.from, ...drawPoints, drawing.leg.to] : drawPoints),
    [drawing, drawPoints],
  );
  // A leg is drawn between its two ends: show both, wherever the map was.
  const legToDraw = drawing?.leg;
  useEffect(() => {
    if (!legToDraw || !plannerMap) return;
    // A frame later: on a phone the map has only just been shown and must know its size first.
    const frame = requestAnimationFrame(() => {
      const bounds = new google.maps.LatLngBounds();
      bounds.extend(legToDraw.from);
      bounds.extend(legToDraw.to);
      plannerMap.fitBounds(bounds, 80);
    });
    return () => cancelAnimationFrame(frame);
  }, [legToDraw, plannerMap]);
  const finishDrawing = () => {
    setDrawing(null);
    // On a phone, back to the plan or the statistics the drawing was started from.
    setMobileMap(false);
  };
  const saveWay = async () => {
    if (!drawing) return;
    setSavingWay(true);
    const polyline = encodePolyline(drawPath);
    const result = await actions.createTrack(
      drawing.leg
        ? { fromId: drawing.leg.fromId, toId: drawing.leg.toId, kind: drawing.kind, source: 'drawn', polyline }
        : { date: drawing.date!, kind: drawing.kind, source: 'drawn', name: drawing.label, polyline },
    );
    setSavingWay(false);
    if (result) finishDrawing();
  };
  // The current day stands out (focusDayOf); "today" is read on each render, which comes soon enough.
  const today = todayIn(trip.timeZone);
  const focusDay = focusDayOf(
    visibleDays.map((d) => d.id),
    trip.sections.find((s) => s.type === 'day' && s.date === today)?.id,
    ui.selectedItemId
      ? trip.sections.find((s) => s.type === 'day' && s.items.some((i) => i.id === ui.selectedItemId))?.id
      : undefined,
  );
  const focusShown = focusDay !== null;
  const emphasisOf = (sectionId: string): Emphasis | undefined =>
    focusShown ? (sectionId === focusDay ? 'focus' : 'muted') : undefined;
  const focusDate = focusShown ? trip.sections.find((s) => s.id === focusDay)?.date : undefined;
  const dayEmphasis = useCallback(
    (date: string): Emphasis | undefined => (focusDate === undefined ? undefined : date === focusDate ? 'focus' : 'muted'),
    [focusDate],
  );

  // The ways of the days the map shows, in their days' colours.
  const dayColor = useMemo(() => {
    const shownDays = trip.sections.filter((s) => s.type === 'day' && inScope(scope, s.id));
    const byDate = new Map(shownDays.map((d) => [d.date, sectionColor(trip, d)]));
    return (date: string) => byDate.get(date) ?? null;
  }, [trip, scope]);

  const onMapClick = (event: MapMouseEvent) => {
    if (drawing) {
      event.stop();
      const at = event.detail.latLng;
      if (at) setDrawPoints((points) => [...points, { lat: at.lat, lng: at.lng }]);
      return;
    }
    const placeId = event.detail.placeId;
    if (placeId) {
      // A Google POI: show our own card (with "Hinzufügen") instead of Google's info window.
      event.stop();
      ui.selectItem(null);
      setPoiPlaceId(placeId);
    } else {
      ui.selectItem(null);
      setPoiPlaceId(null);
    }
  };

  // In the map shown only: the other one is hidden and takes over this one's view when it shows.
  const fitBounds = (
    <FitBounds
      points={points}
      fallback={fallback}
      fitKey={`${scope?.key ?? 'all'}|${fitRequest}`}
      shown={ui.mobileMap}
      state={fitState}
    />
  );

  return (
    // The container the statistics lay out by (their map-wide variant is a container query on this width).
    <div className="relative h-full [container-type:inline-size]">
      <MapLayer shown={mode === 'planner'}>
        {created.has('planner') && (
          <GoogleMap
            id={PLANNER_MAP}
            mapId={mapId}
            defaultCenter={startCamera?.center ?? fallback}
            defaultZoom={startCamera?.zoom ?? 12}
            gestureHandling="greedy"
            clickableIcons
            disableDefaultUI
            zoomControl
            fullscreenControl={false}
            className="h-full w-full"
            onClick={onMapClick}
          >
            {mode === 'planner' && fitBounds}
            {mode === 'planner' && <PanToSelected position={selectedPosition} panelOpen={!ui.detailsFolded} />}
            {activity?.tracks && !filtering && (
              <DayWayLines tracks={activity.tracks} colorFor={dayColor} emphasisFor={dayEmphasis} />
            )}
            {drawing && drawPath.length >= 2 && <PathLine path={drawPath} color="#f75940" />}
            {legs.map(({ key, segment, from, to, color, sectionId }) => (
              <Polyline
                key={key}
                encoded={segment.polyline}
                from={from}
                to={to}
                color={color}
                fallback={!!segment.fallbackMode}
                emphasis={emphasisOf(sectionId)}
              />
            ))}

            {places.map((p) => (
              <PlaceMarker key={p.itemId} place={p} onSelect={selectFromMap} />
            ))}

            {lodging.map((r) => (
              <AdvancedMarker
                key={r.id}
                position={{ lat: r.place!.lat, lng: r.place!.lng }}
                title={`Unterkunft: ${r.title || r.place!.name}`}
                zIndex={500}
                onClick={() => onOpenReservation(r)}
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border-2 border-white bg-ink text-white shadow-md">
                  <BedDouble className="h-4 w-4" aria-hidden />
                </div>
              </AdvancedMarker>
            ))}
          </GoogleMap>
        )}
      </MapLayer>
      <MapLayer shown={mode === 'stats'}>
        {created.has('stats') && (
          <GoogleMap
            id={STATS_MAP}
            renderingType={RenderingType.RASTER}
            styles={MONOCHROME_STYLE}
            // Zoom as the vector map does (in fractions), so the view does not shift by a step when switching.
            isFractionalZoomEnabled
            defaultCenter={startCamera?.center ?? fallback}
            defaultZoom={startCamera?.zoom ?? 12}
            gestureHandling="greedy"
            clickableIcons={false}
            disableDefaultUI
            zoomControl
            fullscreenControl={false}
            className="h-full w-full"
          >
            {mode === 'stats' && fitBounds}
            <TripHeatmap points={stats.points} onStatus={stats.onHeatStatus} />
          </GoogleMap>
        )}
      </MapLayer>

      {/* Below the day chips, clear of the place card, the phone's list/map toggle and Google's logo. */}
      {!statsShown && !drawing && places.length > 0 && (
        <button
          type="button"
          onClick={() => setFitRequest((n) => n + 1)}
          aria-label="Ansicht anpassen"
          title="Karte auf alle gezeigten Orte anpassen"
          className={clsx(
            'absolute right-3 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink shadow-card hover:bg-gray-50',
            days.length > 0 ? 'top-14' : 'top-3',
          )}
        >
          <Scan className="h-5 w-5" aria-hidden />
        </button>
      )}
      {!statsShown && (standIn || estimated || onNetwork) && (
        <ul
          aria-label="Linien auf der Karte"
          className="pointer-events-none absolute left-3 top-14 z-10 space-y-0.5 rounded-lg bg-white/90 px-2 py-1 text-[11px] text-ink-muted shadow-card"
        >
          {standIn?.fallbackMode && (
            <li className="flex items-center gap-1.5">
              <LineSample pattern="dots" />
              {fallbackLabel(standIn.mode, standIn.fallbackMode)}
            </li>
          )}
          {estimated && (
            <li className="flex items-center gap-1.5">
              <LineSample pattern="dashes" /> Luftlinie, geschätzt
            </li>
          )}
          {onNetwork && <li>Bahnnetz {TRANSIT_ATTRIBUTION}</li>}
        </ul>
      )}
      {/* Above the maps (z-10, like the other overlays): the maps' layers come first in the page. */}
      {days.length > 0 && (
        <div
          className="scrollbar-thin absolute left-3 right-3 top-3 z-10 flex gap-1.5 overflow-x-auto pb-1"
          role="group"
          aria-label="Auf der Karte zeigen"
        >
          <DayChip label="Alle" active={!scope} onClick={() => ui.setMapFilter(null)} />
          {/* Each stage before its days: the stage shows all of them at once. */}
          {dayGroups(trip.sections).map(({ stage, days: groupDays }) => (
            <Fragment key={stage?.id ?? 'before'}>
              {stage && (
                <DayChip
                  label={stage.title}
                  stage
                  active={scope?.kind === 'stage' && scope.stage?.id === stage.id}
                  onClick={() => ui.setMapFilter(scope?.key === `stage:${stage.id}` ? null : { kind: 'stage', id: stage.id })}
                />
              )}
              {groupDays.map((d) => (
                <DayChip
                  key={d.id}
                  label={`Tag ${dayIndex(trip, d) + 1}`}
                  color={sectionColor(trip, d)}
                  active={ui.mapSectionId === d.id}
                  onClick={() => ui.setMapSectionId(ui.mapSectionId === d.id ? null : d.id)}
                />
              ))}
            </Fragment>
          ))}
        </div>
      )}
      {statsShown && <StatsPanel trip={trip} stats={stats} />}
      {drawing && (
        <DrawToolbar
          target={drawing}
          path={drawPath}
          saving={savingWay}
          onUndo={() => setDrawPoints((points) => points.slice(0, -1))}
          onCancel={finishDrawing}
          onSave={() => void saveWay()}
        />
      )}

      {statsShown || drawing ? null : poiPlaceId ? (
        <PoiCard key={poiPlaceId} trip={trip} actions={actions} placeId={poiPlaceId} onClose={() => setPoiPlaceId(null)} />
      ) : (
        // The unfolded details say all this already.
        selected &&
        ui.detailsFolded && (
          <MapPlaceCard place={selected.place} onClose={() => ui.selectItem(null)}>
            <button
              onClick={() => ui.selectItem(selected.itemId, { scroll: true })}
              className="text-xs font-semibold text-brand-600 hover:underline"
            >
              Im Plan zeigen
            </button>
          </MapPlaceCard>
        )
      )}
    </div>
  );
}

/**
 * One of the two maps, stacked in the same place. The hidden one stays in the page (so it keeps its
 * tiles, markers and overlay), invisible (which also takes no clicks) and out of the accessibility
 * tree. No z-index: the overlays after the maps in the page (chips, buttons, cards) stay on top.
 */
function MapLayer({ shown, children }: { shown: boolean; children: ReactNode }) {
  return (
    // inert as well as invisible: should anything of Google's inside set visibility back, the hidden map
    // still takes no clicks or focus (it lies above the planner's map in the page). React 18 has no inert type.
    <div
      className={clsx('absolute inset-0', !shown && 'invisible')}
      aria-hidden={shown ? undefined : true}
      {...(!shown && { inert: '' })}
    >
      {children}
    </div>
  );
}

/** A short piece of a dotted or dashed map line, for the legend. */
function LineSample({ pattern }: { pattern: 'dots' | 'dashes' }) {
  return (
    <svg width="18" height="6" viewBox="0 0 18 6" aria-hidden className="shrink-0">
      {pattern === 'dots' ? (
        [3, 9, 15].map((x) => <circle key={x} cx={x} cy={3} r={1.6} fill="currentColor" />)
      ) : (
        <path d="M1 3h4M8 3h4M15 3h2" stroke="currentColor" strokeWidth={2} />
      )}
    </svg>
  );
}

/** A filter of the map: everything, a day (with its colour) or a stage (its name, set apart from the days). */
function DayChip({
  label,
  color,
  stage,
  active,
  onClick,
}: {
  label: string;
  color?: string;
  stage?: boolean;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      aria-label={stage ? `Etappe ${label}` : undefined}
      className={clsx(
        'flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold shadow-card transition-colors',
        stage && 'ml-1.5 max-w-[10rem] uppercase tracking-wide',
        active ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-gray-50',
      )}
    >
      {color && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
      {stage && <Flag className="h-3 w-3 shrink-0" aria-hidden />}
      <span className="truncate">{label}</span>
    </button>
  );
}
