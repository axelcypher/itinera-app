import { useState } from 'react';
import { Star } from 'lucide-react';
import clsx from 'clsx';
import { MAX_RATING } from '@itinera/shared';

const STARS = Array.from({ length: MAX_RATING }, (_, i) => i + 1);

/**
 * The user's own stars for a place (not Google's rating): a row of radio buttons; choosing the
 * current value again clears it. Hovering previews a value.
 */
export function MyRating({
  value,
  placeName,
  onChange,
}: {
  value: number | null;
  placeName: string;
  onChange: (rating: number | null) => void;
}) {
  const [preview, setPreview] = useState<number | null>(null);
  const shown = preview ?? value ?? 0;
  return (
    <div className="mt-1.5 flex items-center gap-1.5 text-xs text-ink-muted">
      <span aria-hidden>{value ? 'Deine Bewertung' : 'Bewerten'}</span>
      <div
        role="radiogroup"
        aria-label={`Deine Bewertung für ${placeName}`}
        className="flex"
        onPointerLeave={() => setPreview(null)}
      >
        {STARS.map((stars) => (
          <button
            key={stars}
            type="button"
            role="radio"
            aria-checked={value === stars}
            aria-label={stars === 1 ? '1 Stern' : `${stars} Sterne`}
            title={value === stars ? 'Bewertung entfernen' : undefined}
            // Only a mouse previews: a touch fires mouseenter without a leave, which would keep the preview.
            onPointerEnter={(e) => e.pointerType === 'mouse' && setPreview(stars)}
            onClick={() => {
              setPreview(null);
              onChange(value === stars ? null : stars);
            }}
            className="rounded p-0.5 hover:bg-gray-200/70"
          >
            <Star className={clsx('h-4 w-4', stars <= shown ? 'fill-brand-500 text-brand-500' : 'text-gray-300')} aria-hidden />
          </button>
        ))}
      </div>
    </div>
  );
}
