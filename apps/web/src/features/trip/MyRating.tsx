import { useState } from 'react';
import { Star } from 'lucide-react';
import clsx from 'clsx';
import { effectiveRating, foodAverage, MAX_RATING, ratingFromFood, type Item } from '@itinera/shared';
import { formatRating } from '../../lib/format';

const STARS = Array.from({ length: MAX_RATING }, (_, i) => i + 1);

/**
 * A row of the user's own stars: radio buttons; choosing the current value again clears it. Hovering
 * previews a value. A `derived` value is not set but follows from elsewhere: it shows paler, no star is
 * checked, and choosing one sets it.
 */
export function StarRow({
  value,
  label,
  onChange,
  derived = false,
  clearTitle = 'Bewertung entfernen',
  size = 'md',
}: {
  value: number | null;
  label: string;
  onChange: (stars: number | null) => void;
  derived?: boolean;
  clearTitle?: string;
  size?: 'sm' | 'md';
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const shown = preview ?? value ?? 0;
  const pale = derived && preview === null;
  return (
    <div role="radiogroup" aria-label={label} className="flex" onPointerLeave={() => setPreview(null)}>
      {STARS.map((stars) => {
        const checked = !derived && value === stars;
        return (
          <button
            key={stars}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={stars === 1 ? '1 Stern' : `${stars} Sterne`}
            title={checked ? clearTitle : undefined}
            // Only a mouse previews: a touch fires mouseenter without a leave, which would keep the preview.
            onPointerEnter={(e) => e.pointerType === 'mouse' && setPreview(stars)}
            onClick={() => {
              setPreview(null);
              onChange(checked ? null : stars);
            }}
            className="rounded p-0.5 hover:bg-gray-200/70"
          >
            <Star
              className={clsx(
                size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4',
                stars > shown ? 'text-gray-300' : pale ? 'fill-brand-200 text-brand-300' : 'fill-brand-500 text-brand-500',
              )}
              aria-hidden
            />
          </button>
        );
      })}
    </div>
  );
}

/**
 * The user's own stars for a place (not Google's rating). Without them a restaurant shows the mean of
 * its food in whole stars, paler (see effectiveRating); choosing a star sets an own rating, which wins.
 */
export function MyRating({
  item,
  placeName,
  onChange,
}: {
  item: Pick<Item, 'placeKind' | 'rating' | 'restaurant' | 'foodRating'>;
  placeName: string;
  onChange: (rating: number | null) => void;
}) {
  const foodMean = foodAverage(item);
  const fromFood = ratingFromFood(item);
  const mean = foodMean === null ? '' : formatRating(foodMean);
  let caption = 'Bewerten';
  if (item.rating !== null) caption = 'Deine Bewertung';
  else if (fromFood) caption = `Ø ${mean} aus dem Essen`;
  return (
    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-muted">
      <span aria-hidden>{caption}</span>
      <StarRow
        value={effectiveRating(item)}
        derived={fromFood}
        label={
          fromFood ? `Deine Bewertung für ${placeName}, ohne sie Ø ${mean} aus dem Essen` : `Deine Bewertung für ${placeName}`
        }
        clearTitle={foodMean !== null ? 'Eigene Bewertung entfernen (dann zählt das Essen)' : 'Bewertung entfernen'}
        onChange={onChange}
      />
    </div>
  );
}
