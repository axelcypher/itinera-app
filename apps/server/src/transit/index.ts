// Public transport on the rail networks of greater Tokyo and Kansai and the Shinkansen (OpenStreetMap
// data), where Google's Routes API has no transit: plans for legs, and the lines of recorded ways.

export { linesNear, transitArea, transitLine, transitLines } from './network';
export { planTransit, transitOptions } from './plan';
export { matchLines } from './match';
export { TRANSIT_ATTRIBUTION } from '@itinera/shared';
