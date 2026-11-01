// Loaded on demand (dynamic import), so deck.gl only reaches users who open the map's statistics.
// Google's own HeatmapLayer is gone from the Maps JavaScript API (deprecated May 2025, unavailable
// since May 2026); Google points to deck.gl's HeatmapLayer instead.
import { HeatmapLayer } from '@deck.gl/aggregation-layers';
import { GoogleMapsOverlay } from '@deck.gl/google-maps';
import type { Device } from '@luma.gl/core';

export interface HeatPoint {
  lat: number;
  lng: number;
  weight: number;
}

/** One overlay per map: kept while the map lives (closing the statistics only empties it). */
export interface Heatmap {
  /** Draws these points; an empty list draws nothing. */
  setPoints: (points: HeatPoint[]) => void;
  /** Releases the overlay, its canvas and its WebGL context; for when the map goes away. */
  destroy: () => void;
}

// From pale to hot in one hue family: the only colour on the statistics' grey map. The pale end fades
// into the light greys (sparse spots stay quiet), the hot cores stand out against them.
const COLORS: [number, number, number][] = [
  [255, 237, 160],
  [254, 217, 118],
  [254, 178, 76],
  [253, 141, 60],
  [240, 59, 32],
  [189, 0, 38],
];

// What deck.gl's GoogleMapsOverlay leaves behind on a vector map (it puts its canvas in this div). The
// statistics' raster map has none (deck's canvas goes straight into the overlay pane): nothing to remove.
const POSITIONING_CONTAINER = '#deck-gl-google-maps-container';

export function createHeatmap(map: google.maps.Map): Heatmap {
  // Not interleaved: deck draws into a canvas of its own above the tiles instead of sharing Google's WebGL
  // context. On the statistics' raster map there is no such context anyway (deck uses an OverlayView);
  // on a vector map this keeps the heatmap's offscreen passes out of the map's state.
  const overlay = new GoogleMapsOverlay({ interleaved: false, layers: [] });
  overlay.setMap(map);
  return {
    setPoints: (points) =>
      overlay.setProps({
        layers:
          points.length === 0
            ? []
            : [
                new HeatmapLayer<HeatPoint>({
                  id: 'trip-heat',
                  data: points,
                  getPosition: (p) => [p.lng, p.lat],
                  getWeight: (p) => p.weight,
                  aggregation: 'SUM',
                  radiusPixels: 35,
                  intensity: 1,
                  threshold: 0.05,
                  colorRange: COLORS,
                  opacity: 0.75,
                  pickable: false,
                }),
              ],
      }),
    destroy: () => {
      // finalize() stops deck and removes its canvas, but keeps the WebGL context it created and the
      // positioning div; losing the context frees it (destroy() does nothing for reused devices).
      // Both are internals: deck keeps its device protected.
      const device = (overlay as unknown as { _deck?: { device?: Device | null } | null })._deck?.device;
      overlay.finalize();
      device?.loseDevice();
      map.getDiv().querySelector(POSITIONING_CONTAINER)?.remove();
    },
  };
}
