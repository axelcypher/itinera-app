import { UtensilsCrossed } from 'lucide-react';
import {
  activityGroup,
  FOOD_CRITERIA,
  FOOD_CRITERION_LABELS,
  type FoodRating,
  type FoodRatingPatch,
  type Item,
} from '@itinera/shared';
import type { MenuItem } from '../../components/ui/Menu';
import { StarRow } from './MyRating';

/**
 * Next to the stars of a place not marked as a restaurant: where Google files it among those to eat at
 * (by its category), an offer to rate its food, which marks it as a restaurant.
 */
export function RateFoodOffer({ item, onAccept }: { item: Pick<Item, 'restaurant' | 'place'>; onAccept: () => void }) {
  if (item.restaurant || activityGroup(item.place?.category ?? null) !== 'food') return null;
  return (
    <button
      type="button"
      onClick={onAccept}
      className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"
    >
      <UtensilsCrossed className="h-3 w-3" aria-hidden /> Essen bewerten
    </button>
  );
}

/** The small word under a restaurant's name, next to the kind's. */
export function RestaurantBadge() {
  return (
    <span className="inline-flex items-center gap-0.5 font-semibold text-ink">
      <UtensilsCrossed className="h-3 w-3" aria-hidden /> Restaurant
    </span>
  );
}

/** The menu entry that marks a place as a restaurant, or takes the mark away (its stars stay stored). */
export const restaurantMenuItem = (restaurant: boolean, onSelect: (restaurant: boolean) => void): MenuItem => ({
  label: restaurant ? 'Keine Restaurant-Markierung' : 'Als Restaurant markieren',
  icon: <UtensilsCrossed className="h-4 w-4" />,
  onSelect: () => onSelect(!restaurant),
});

/**
 * A restaurant's food in stars by criterion: one row each on a narrow card, two criteria a row on a
 * wider one. Each criterion changes by itself.
 */
export function FoodRatingMatrix({
  rating,
  placeName,
  onChange,
}: {
  rating: FoodRating;
  placeName: string;
  onChange: (patch: FoodRatingPatch) => void;
}) {
  return (
    <div
      role="group"
      aria-label={`Essen in ${placeName}`}
      className="mt-1 grid w-fit grid-cols-[auto_auto] items-center gap-x-2 rounded-lg bg-white/70 px-2 py-1 text-xs text-ink-muted sm:grid-cols-[auto_auto_auto_auto] sm:gap-x-3"
    >
      {FOOD_CRITERIA.map((criterion) => (
        <div key={criterion} className="contents">
          <span aria-hidden>{FOOD_CRITERION_LABELS[criterion]}</span>
          <StarRow
            size="sm"
            value={rating[criterion]}
            label={`${FOOD_CRITERION_LABELS[criterion]} in ${placeName}`}
            onChange={(stars) => onChange({ [criterion]: stars })}
          />
        </div>
      ))}
    </div>
  );
}
