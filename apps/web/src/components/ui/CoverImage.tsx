import { useEffect, useState } from 'react';
import clsx from 'clsx';
import type { TripCover } from '@itinera/shared';
import { PhotoFallback } from './PlacePhoto';

/**
 * A trip's cover, cropped to the element: `position` is the vertical focal point (0 top, 100 bottom).
 * Without a picture, or when it cannot be loaded, the same calm fallback as a place photo.
 */
export function CoverImage({
  src,
  position = 50,
  alt,
  className,
}: {
  src: string | null;
  position?: number;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <PhotoFallback className={className} />;
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      style={{ objectPosition: `50% ${position}%` }}
      className={clsx('bg-gray-100 object-cover', className)}
    />
  );
}

/** The authors of a Google cover, as Google asks to name them; nothing for the user's own pictures. */
export function CoverCredit({ cover, className }: { cover: TripCover | null; className?: string }) {
  if (cover?.kind !== 'google') return null;
  const authors = cover.credit.length > 0 ? cover.credit : [{ name: 'Google', uri: null }];
  return (
    <p className={clsx('max-w-[60%] truncate rounded bg-black/45 px-1.5 py-0.5 text-[10px] text-white', className)}>
      Foto:{' '}
      {authors.map((author, i) => (
        <span key={`${author.name}-${i}`}>
          {i > 0 && ', '}
          {author.uri ? (
            <a href={author.uri} target="_blank" rel="noreferrer noopener" className="hover:underline">
              {author.name}
            </a>
          ) : (
            author.name
          )}
        </span>
      ))}
    </p>
  );
}
