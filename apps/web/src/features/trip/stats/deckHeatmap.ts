// Loaded on demand (dynamic import), so deck.gl only reaches users who open the map's statistics.
// Google's own HeatmapLayer is gone from the Maps JavaScript API (deprecated May 2025, unavailable
// since May 2026); Google points to deck.gl's HeatmapLayer instead.
import { HeatmapLayer } from '@deck.gl/aggregation-layers';
import { GoogleMapsOverlay } from '@deck.gl/google-maps';

export interface HeatPoint {
  lat: number;
  lng: number;
  weight: number;
}

export interface Heatmap {
  setPoints: (points: HeatPoint[]) => void;
  destroy: () => void;
}

// From transparent cool to hot, readable over the light map style.
const COLORS: [number, number, number][] = [
  [255, 237, 160],
  [254, 217, 118],
  [254, 178, 76],
  [253, 141, 60],
  [240, 59, 32],
  [189, 0, 38],
];

export function createHeatmap(map: google.maps.Map): Heatmap {
  // Not interleaved: deck draws into a canvas of its own above the tiles (and below the markers) instead
  // of sharing Google's WebGL context, which keeps the heatmap's offscreen passes out of the map's state.
  const overlay = new GoogleMapsOverlay({ interleaved: false, layers: [] });
  overlay.setMap(map);
  return {
    setPoints: (points) =>
      overlay.setProps({
        layers: [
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
    destroy: () => overlay.finalize(),
  };
}
