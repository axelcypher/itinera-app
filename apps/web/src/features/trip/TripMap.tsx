import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueries } from '@tanstack/react-query';
import { AdvancedMarker, APIProvider, Map as GoogleMap, useMap, type MapMouseEvent } from '@vis.gl/react-google-maps';
import { BedDouble, Loader2, MapPinOff, Plus, Scan, Star, X } from 'lucide-react';
import clsx from 'clsx';
import {
  decodePolyline,
  sectionAccepts,
  type LatLng,
  type PlaceSnapshot,
  type Reservation,
  type RouteSegment,
  type TripDetail,
} from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { Menu } from '../../components/ui/Menu';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { errorMessage } from '../../lib/api';
import { formatRating } from '../../lib/format';
import { routeQueryOptions, useConfig, usePlaceDetails } from '../../lib/queries';
import { dayIndex, placeIdsInTrip, sectionColor, sectionLabel } from '../../lib/sections';
import { legsByItem } from './travel';
import { useHoveredItem, useSetHoveredItem, useTripUi } from './TripUi';
import type { TripActions } from './useTripActions';

interface MapPlace {
  itemId: string;
  sectionId: string;
  place: PlaceSnapshot;
  color: string;
  number: number | null;
}

interface TripMapProps {
  trip: TripDetail;
  actions: TripActions;
  onOpenReservation: (reservation: Reservation) => void;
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
}

/** One leg on the map. Decoding is memoised on the encoded string, so re-renders do not touch the map object. */
function Polyline({ encoded, from, to, color, fallback }: PolylineProps) {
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
    line.current?.setOptions({
      path,
      strokeColor: color,
      strokeWeight: 4,
      strokeOpacity: pattern ? 0 : 0.85,
      icons: pattern ? [pattern] : [],
    });
  }, [path, color, encoded, fallback]);
  return null;
}

const pointKey = (p: LatLng) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;

/**
 * Fits the map to the visible places on first load, when the day filter or the hidden places change,
 * and on request. Other edits keep the user's pan and zoom: a place added outside the view is only
 * panned to, at the same zoom, instead of zooming out to everything.
 */
function FitBounds({ points, fallback, filterKey }: { points: LatLng[]; fallback: LatLng; filterKey: string }) {
  const map = useMap();
  const fittedFor = useRef<string | null>(null);
  const known = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!map) return;
    const keys = new Set(points.map(pointKey));
    if (fittedFor.current === filterKey) {
      const added = points.filter((p) => !known.current.has(pointKey(p)));
      known.current = keys;
      const bounds = map.getBounds();
      const outside = added.filter((p) => bounds && !bounds.contains(p));
      if (outside.length > 0) map.panTo(outside[outside.length - 1]!);
      return;
    }
    fittedFor.current = filterKey;
    known.current = keys;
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
  }, [map, points, fallback, filterKey]);
  return null;
}

function PanToSelected({ position }: { position: LatLng | null }) {
  const map = useMap();
  useEffect(() => {
    if (map && position) map.panTo(position);
  }, [map, position]);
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
      title={place.place.name}
      zIndex={active ? 1000 : (place.number ?? 1)}
      onClick={() => onSelect(place.itemId)}
      onMouseEnter={() => setHovered(place.itemId)}
      onMouseLeave={() => setHovered(null)}
    >
      <div
        className={clsx(
          'flex h-7 w-7 items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow-md transition-transform',
          active && 'scale-125',
        )}
        style={{ backgroundColor: place.color }}
      >
        {place.number ?? <span className="h-2 w-2 rounded-full bg-white" />}
      </div>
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

  const routes = useQueries({ queries: days.map((section) => routeQueryOptions(trip.id, section)) });
  const segmentsBySection = new Map<string, RouteSegment[]>();
  days.forEach((section, i) => segmentsBySection.set(section.id, routes[i]?.data?.segments ?? []));

  const places = useMemo(() => {
    const result: MapPlace[] = [];
    for (const section of trip.sections) {
      if (ui.mapSectionId && section.id !== ui.mapSectionId) continue;
      let n = 0;
      for (const item of section.items) {
        if (!item.place) continue;
        // Counted all the same, so the markers keep the numbers the plan shows.
        const number = section.type === 'day' ? ++n : null;
        if (item.hiddenOnMap) continue;
        result.push({
          itemId: item.id,
          sectionId: section.id,
          place: item.place,
          color: sectionColor(trip, section),
          number,
        });
      }
    }
    return result;
  }, [trip, ui.mapSectionId]);
  const points = useMemo(() => places.map((p) => ({ lat: p.place.lat, lng: p.place.lng })), [places]);
  // Hiding (or showing) a place is about what the map should cover: fit again when it changes.
  const hiddenKey = trip.sections
    .flatMap((s) => s.items.filter((i) => i.hiddenOnMap).map((i) => i.id))
    .sort()
    .join(',');
  const [fitRequest, setFitRequest] = useState(0);

  const lodging = trip.reservations.filter((r) => r.type === 'lodging' && r.place);
  const visibleDays = days.filter((d) => !ui.mapSectionId || d.id === ui.mapSectionId);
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

  const { selectItem, mobileMap } = ui;
  const selectFromMap = useMemo(
    () => (itemId: string) => {
      setPoiPlaceId(null);
      // On a phone the map is a view of its own: show the card on the map instead of jumping to the list.
      selectItem(itemId, { scroll: !mobileMap });
    },
    [selectItem, mobileMap],
  );

  const onMapClick = (event: MapMouseEvent) => {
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

  return (
    <div className="relative h-full">
      <GoogleMap
        mapId={mapId}
        defaultCenter={fallback}
        defaultZoom={12}
        gestureHandling="greedy"
        clickableIcons
        disableDefaultUI
        zoomControl
        fullscreenControl={false}
        className="h-full w-full"
        onClick={onMapClick}
      >
        {/* A phone shows the map only on demand; it was 0×0 until then, so fit again when it appears. */}
        <FitBounds
          points={points}
          fallback={fallback}
          filterKey={`${ui.mapSectionId ?? 'all'}|${ui.mobileMap}|${hiddenKey}|${fitRequest}`}
        />
        <PanToSelected position={selectedPosition} />

        {visibleDays.map((section) => {
          // A leg to or from a hidden place would draw the far-away stopover back onto the map.
          const items = section.items.filter((i) => i.place && !i.hiddenOnMap);
          const color = sectionColor(trip, section);
          // While new legs load the previous ones are kept; draw only those that still connect neighbours.
          return [...legsByItem(section.items, segmentsBySection.get(section.id) ?? []).values()].map((segment) => {
            const from = items.find((i) => i.id === segment.fromItemId)?.place;
            const to = items.find((i) => i.id === segment.toItemId)?.place;
            if (!from || !to) return null;
            return (
              <Polyline
                key={`${segment.fromItemId}-${segment.toItemId}`}
                encoded={segment.polyline}
                from={from}
                to={to}
                color={color}
                fallback={segment.fallbackMode !== null}
              />
            );
          });
        })}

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

      {places.length > 0 && (
        <button
          type="button"
          onClick={() => setFitRequest((n) => n + 1)}
          className="absolute bottom-6 left-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-2 text-xs font-semibold text-ink shadow-card hover:bg-gray-50"
        >
          <Scan className="h-4 w-4" aria-hidden /> Ansicht anpassen
        </button>
      )}
      {days.length > 0 && (
        <div
          className="scrollbar-thin absolute left-3 right-3 top-3 flex gap-1.5 overflow-x-auto pb-1"
          role="group"
          aria-label="Tag auf der Karte"
        >
          <DayChip label="Alle" active={!ui.mapSectionId} onClick={() => ui.setMapSectionId(null)} />
          {days.map((d) => (
            <DayChip
              key={d.id}
              label={`Tag ${dayIndex(trip, d) + 1}`}
              color={sectionColor(trip, d)}
              active={ui.mapSectionId === d.id}
              onClick={() => ui.setMapSectionId(ui.mapSectionId === d.id ? null : d.id)}
            />
          ))}
        </div>
      )}

      {poiPlaceId ? (
        <PoiCard key={poiPlaceId} trip={trip} actions={actions} placeId={poiPlaceId} onClose={() => setPoiPlaceId(null)} />
      ) : (
        selected && (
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

function DayChip({ label, color, active, onClick }: { label: string; color?: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={clsx(
        'flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold shadow-card transition-colors',
        active ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-gray-50',
      )}
    >
      {color && <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
      {label}
    </button>
  );
}
