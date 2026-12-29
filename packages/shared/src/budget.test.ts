import { describe, expect, it } from 'vitest';
import { ownShare, splitProblem } from './budget';
import { costSplitSchema } from './schemas';

describe('shared costs', () => {
  it('counts the whole amount, an even part to the cent, or the own part', () => {
    expect(ownShare(90, null)).toBe(90);
    expect(ownShare(100, { people: 3 })).toBe(33.33);
    expect(ownShare(0.05, { people: 2 })).toBe(0.03);
    expect(ownShare(90, { share: 25.5 })).toBe(25.5);
    expect(ownShare(90, { share: 10.555 })).toBe(10.56);
    // Defensive: a part above the amount (refused by the server) never counts more than the amount.
    expect(ownShare(20, { share: 25 })).toBe(20);
  });

  it('rounds every amount split in two the same way, half a cent up', () => {
    expect(ownShare(2.01, { people: 2 })).toBe(1.01);
    const wrong = [];
    for (let cents = 1; cents <= 10_000; cents++) {
      if (ownShare(cents / 100, { people: 2 }) !== Math.ceil(cents / 2) / 100) wrong.push(cents);
    }
    expect(wrong).toEqual([]);
  });

  it('names what does not fit', () => {
    expect(splitProblem(90, null)).toBeNull();
    expect(splitProblem(null, null)).toBeNull();
    expect(splitProblem(90, { share: 90 })).toBeNull();
    expect(splitProblem(90, { share: 90.01 })).toMatch(/höher als der Betrag/);
    expect(splitProblem(null, { people: 2 })).toMatch(/nichts aufzuteilen/);
  });

  it('accepts two to 99 people or an own part, never both', () => {
    expect(costSplitSchema.safeParse({ people: 2 }).success).toBe(true);
    expect(costSplitSchema.safeParse({ people: 1 }).success).toBe(false);
    expect(costSplitSchema.safeParse({ people: 2.5 }).success).toBe(false);
    expect(costSplitSchema.safeParse({ people: 100 }).success).toBe(false);
    expect(costSplitSchema.safeParse({ share: 0 }).success).toBe(true);
    expect(costSplitSchema.safeParse({ share: -1 }).success).toBe(false);
    expect(costSplitSchema.safeParse({ people: 2, share: 5 }).success).toBe(false);
  });
});
