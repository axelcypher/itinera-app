import { describe, expect, it } from 'vitest';
import { activityGroup, cuisine } from './activity';

describe('activityGroup', () => {
  it('sorts Google categories (German and English) into activities', () => {
    expect(activityGroup('Ramen-Restaurant')).toBe('food');
    expect(activityGroup('Café')).toBe('food');
    expect(activityGroup('Coffee shop')).toBe('food');
    expect(activityGroup('Bar')).toBe('nightlife');
    expect(activityGroup('Cocktailbar')).toBe('nightlife');
    expect(activityGroup('Museum')).toBe('museums');
    expect(activityGroup('Kunstgalerie')).toBe('museums');
    expect(activityGroup('Shinto-Schrein')).toBe('sights');
    expect(activityGroup('Burg')).toBe('sights');
    expect(activityGroup('Stadtviertel')).toBe('sights');
    expect(activityGroup('Park')).toBe('nature');
    expect(activityGroup('Aussichtspunkt')).toBe('nature');
    expect(activityGroup('Einkaufszentrum')).toBe('shopping');
    expect(activityGroup('Hotel')).toBe('lodging');
    expect(activityGroup('Bahnhof')).toBe('transport');
    expect(activityGroup('Stadt')).toBe('other');
    expect(activityGroup(null)).toBe('other');
  });
});

describe('cuisine', () => {
  it('names the kind of food a place stands for', () => {
    expect(cuisine('Ramen-Restaurant')).toBe('Ramen');
    expect(cuisine('Sushi Restaurant')).toBe('Sushi');
    expect(cuisine('Restaurant für Meeresfrüchte')).toBe('Meeresfrüchte');
    expect(cuisine('Café')).toBe('Café');
    expect(cuisine('Restaurant')).toBe('Restaurant');
    expect(cuisine('italienisches Restaurant')).toBe('Italienisches');
  });
});
