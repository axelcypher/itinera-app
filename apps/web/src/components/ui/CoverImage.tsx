import { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import clsx from 'clsx';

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
  if (!src || failed) {
    return (
      <div
        className={clsx('flex items-center justify-center bg-gradient-to-br from-gray-100 to-gray-200 text-gray-400', className)}
      >
        <MapPin className="h-1/3 max-h-8 w-1/3 max-w-8" aria-hidden />
      </div>
    );
  }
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
