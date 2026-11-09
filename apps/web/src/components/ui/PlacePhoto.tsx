import { useState } from 'react';
import { MapPin } from 'lucide-react';
import clsx from 'clsx';
import { photoUrl } from '../../lib/api';

interface PlacePhotoProps {
  photoName: string | null;
  alt: string;
  width?: number;
  /** cover fills the element (a thumbnail); contain shows the whole photo (a viewer). */
  fit?: 'cover' | 'contain';
  className?: string;
  /** Where the picture comes from; a public link has its own proxy. */
  url?: (photoName: string, width: number) => string;
}

/** What stands in for a missing or broken picture: calm, the size of the picture. */
export function PhotoFallback({ className }: { className?: string }) {
  return (
    <div
      className={clsx('flex items-center justify-center bg-gradient-to-br from-gray-100 to-gray-200 text-gray-400', className)}
    >
      <MapPin className="h-1/3 max-h-8 w-1/3 max-w-8" aria-hidden />
    </div>
  );
}

/** Google place photo through the server proxy (the API key never reaches the browser), with a calm fallback. */
export function PlacePhoto({ photoName, alt, width = 400, fit = 'cover', className, url = photoUrl }: PlacePhotoProps) {
  const [failed, setFailed] = useState(false);
  if (!photoName || failed) return <PhotoFallback className={className} />;
  return (
    <img
      src={url(photoName, width)}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      // One fit class only: with both, the stylesheet's order decides.
      className={clsx('bg-gray-100', fit === 'contain' ? 'object-contain' : 'object-cover', className)}
    />
  );
}
