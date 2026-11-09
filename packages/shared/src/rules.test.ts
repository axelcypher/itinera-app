import { describe, expect, it } from 'vitest';
import {
  countsAsPlace,
  effectiveRating,
  firstLine,
  fitsSection,
  foodAverage,
  hasFoodRating,
  isRestaurant,
  isStation,
  isTransit,
  markedName,
  ratingFromFood,
  stayEnd,
  stayLabel,
} from './rules';
import { NO_FOOD_RATING, type FoodRating } from './types';

describe('place kinds', () => {
  const times = { startTime: '10:00', endTime: '11:30' };

  it('gives a transit station no stay, keeping its stored end out of sight', () => {
    expect(isTransit({ placeKind: 'transit' })).toBe(true);
    expect(isTransit({ placeKind: 'highlight' })).toBe(false);
    expect(isTransit('transit')).toBe(true);
    expect(stayEnd({ placeKind: 'transit', ...times })).toBeNull();
    expect(stayEnd({ placeKind: 'highlight', ...times })).toBe('11:30');
  });

  it('labels the planned time: a span, an open end, or the bare time of a transit station', () => {
    expect(stayLabel({ placeKind: 'normal', ...times })).toBe('10:00–11:30');
    expect(stayLabel({ placeKind: 'normal', startTime: '10:00', endTime: null })).toBe('ab 10:00');
    expect(stayLabel({ placeKind: 'transit', ...times })).toBe('10:00');
    expect(stayLabel({ placeKind: 'normal', startTime: null, endTime: '11:30' })).toBeNull();
    // The printout says no "ab".
    expect(stayLabel({ placeKind: 'normal', startTime: '10:00', endTime: null }, '')).toBe('10:00');
  });

  it('counts only places that are no transit stations, and stars the highlights', () => {
    const place = { name: 'Kiyomizu-dera', lat: 0, lng: 0 } as never;
    expect(countsAsPlace({ placeKind: 'normal', place, lodgingId: null })).toBe(true);
    expect(countsAsPlace({ placeKind: 'transit', place, lodgingId: null })).toBe(false);
    expect(countsAsPlace({ placeKind: 'normal', place: null, lodgingId: null })).toBe(false);
    expect(markedName('Kiyomizu-dera', 'highlight')).toBe('★ Kiyomizu-dera');
    expect(markedName('Shin-Osaka', 'transit')).toBe('Shin-Osaka');
  });

  it('makes a stop at the lodging no station, and keeps it to the days', () => {
    const place = { name: 'Hotel Gracery', lat: 0, lng: 0 } as never;
    const stop = { type: 'place' as const, placeKind: 'normal' as const, place, lodgingId: 'r1' };
    expect(isStation(stop)).toBe(false);
    expect(countsAsPlace(stop)).toBe(false);
    expect(isStation({ ...stop, lodgingId: null })).toBe(true);
    expect(fitsSection('day', stop)).toBe(true);
    expect(fitsSection('list', stop)).toBe(false);
    expect(fitsSection('list', { ...stop, lodgingId: null })).toBe(true);
    expect(fitsSection('checklist', { type: 'todo', lodgingId: null })).toBe(true);
  });

  it('takes the first line of a note, whatever its line breaks', () => {
    expect(firstLine('  Gleis 22\r\nShinkansen nach Tokio')).toBe('Gleis 22');
    expect(firstLine('Gleis 22')).toBe('Gleis 22');
    expect(firstLine('   ')).toBe('');
  });
});

describe('restaurants', () => {
  const food = (rating: Partial<FoodRating>): FoodRating => ({ ...NO_FOOD_RATING, ...rating });
  const restaurant = {
    placeKind: 'normal' as const,
    restaurant: true,
    rating: null,
    foodRating: food({ taste: 5, service: 3, value: 4 }),
  };

  it('takes the mean of the rated criteria as the overall stars, rounded to whole ones', () => {
    expect(foodAverage(restaurant)).toBe(4);
    expect(effectiveRating(restaurant)).toBe(4);
    expect(ratingFromFood(restaurant)).toBe(true);
    const halfway = { ...restaurant, foodRating: food({ taste: 4, service: 3 }) };
    expect(foodAverage(halfway)).toBe(3.5);
    expect(effectiveRating(halfway)).toBe(4);
  });

  it('lets the own overall rating win over the food', () => {
    expect(effectiveRating({ ...restaurant, rating: 2 })).toBe(2);
    expect(ratingFromFood({ ...restaurant, rating: 2 })).toBe(false);
  });

  it('counts the food only while the place is a restaurant, and never at a transit station', () => {
    expect(effectiveRating({ ...restaurant, restaurant: false })).toBeNull();
    expect(effectiveRating({ ...restaurant, foodRating: food({}) })).toBeNull();
    const transit = { ...restaurant, placeKind: 'transit' as const };
    expect(isRestaurant(transit)).toBe(false);
    expect(foodAverage(transit)).toBeNull();
    expect(effectiveRating({ ...transit, rating: 5 })).toBeNull();
    expect(isRestaurant({ placeKind: 'highlight', restaurant: true })).toBe(true);
  });

  it('tells whether any criterion has stars, a cleared one counting as none', () => {
    expect(hasFoodRating(NO_FOOD_RATING)).toBe(false);
    expect(hasFoodRating({ service: null })).toBe(false);
    expect(hasFoodRating({ service: null, value: 2 })).toBe(true);
  });
});
