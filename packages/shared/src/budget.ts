/**
 * A cost shared with others: split evenly among `people` (the user included), or `share` is the part the
 * user pays. Only that part counts towards the budget; the whole amount stays on record.
 */
export type CostSplit = { people: number } | { share: number };

export const MAX_SPLIT_PEOPLE = 99;

/**
 * The user's own part of an amount, to the cent: what counts towards the budget. A fixed part is never
 * more than the amount (the server refuses that; this only guards the sums).
 */
export function ownShare(amount: number, split: CostSplit | null): number {
  if (!split) return amount;
  // Whole cents first: 2.01 * 100 is 200.99999999999997, and half of that would round down.
  if ('people' in split) return Math.round(Math.round(amount * 100) / split.people) / 100;
  return Math.round(Math.min(split.share, amount) * 100) / 100;
}

/** Why a split does not fit its amount (null: it does); null amount: a reservation without a cost. */
export function splitProblem(amount: number | null, split: CostSplit | null): string | null {
  if (!split) return null;
  if (amount === null) return 'Ohne Kosten gibt es nichts aufzuteilen';
  if ('share' in split && split.share > amount) return 'Dein Anteil ist höher als der Betrag';
  return null;
}
