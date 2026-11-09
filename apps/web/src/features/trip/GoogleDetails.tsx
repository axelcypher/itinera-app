import { useState } from 'react';
import { ChevronDown, Clock, ExternalLink, Globe, Loader2, MapPin, Phone, Star } from 'lucide-react';
import type { PlaceSnapshot } from '@itinera/shared';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { errorMessage } from '../../lib/api';
import { formatCount, formatRating, parseIsoDate } from '../../lib/format';
import { usePlaceDetails } from '../../lib/queries';
import { PhotoCredit } from './GooglePhotos';

const PRICE = ['kostenlos', '€', '€€', '€€€', '€€€€'];

/** Google's stars for a place and how many rated it; nothing without a rating. */
export function GoogleRating({ place }: { place: Pick<PlaceSnapshot, 'rating' | 'ratingCount'> }) {
  if (place.rating === null) return null;
  return (
    <span className="inline-flex items-center gap-0.5">
      <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
      {formatRating(place.rating)}
      {place.ratingCount !== null && <span className="text-ink-soft">({formatCount(place.ratingCount)})</span>}
    </span>
  );
}

/**
 * The Google details of a place, loaded when its panel opens: summary, photos (a click shows one large),
 * address, opening hours, website, phone and price. `date` picks the weekday for the opening hours.
 */
export function GoogleDetails({
  place,
  date,
  onOpenPhoto,
}: {
  place: PlaceSnapshot;
  date: string | null;
  onOpenPhoto: (index: number) => void;
}) {
  const details = usePlaceDetails(place.placeId, true);
  const [hoursOpen, setHoursOpen] = useState(false);

  if (!place.placeId) return null;
  if (details.isPending) {
    return (
      <div className="flex items-center gap-2 py-3 text-sm text-ink-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Details werden geladen …
      </div>
    );
  }
  if (details.isError) return <p className="py-2 text-sm text-red-600">{errorMessage(details.error)}</p>;
  const d = details.data;
  // Google lists Monday first; show the day the place is planned for, or today for list entries.
  const weekday = ((date ? parseIsoDate(date) : new Date()).getDay() + 6) % 7;

  return (
    <div className="space-y-3 text-sm">
      {d.summary && <p className="text-ink">{d.summary}</p>}
      {d.photos.length > 1 && (
        <ul aria-label={`Fotos von ${d.name}`} className="grid grid-cols-3 gap-2">
          {d.photos.map((photo, index) => (
            <li key={photo.name} className="min-w-0">
              <button
                type="button"
                onClick={() => onOpenPhoto(index)}
                aria-label={`Foto ${index + 1} von ${d.photos.length} vergrößern`}
                className="block w-full overflow-hidden rounded-lg"
              >
                <PlacePhoto
                  photoName={photo.name}
                  alt=""
                  width={320}
                  className="aspect-[4/3] w-full transition-transform hover:scale-105"
                />
              </button>
              <PhotoCredit photo={photo} className="mt-0.5 block truncate text-[10px] text-ink-soft" />
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-1.5 text-ink-muted">
        {d.address && (
          <li className="flex gap-2">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{d.address}</span>
          </li>
        )}
        {d.openingHours.length > 0 && (
          <li className="flex gap-2">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <button
                onClick={() => setHoursOpen((v) => !v)}
                aria-expanded={hoursOpen}
                className="inline-flex items-center gap-1 text-left hover:text-ink"
              >
                {d.openingHours[weekday] ?? d.openingHours[0]}
                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${hoursOpen ? 'rotate-180' : ''}`} />
              </button>
              {hoursOpen && (
                <ul className="mt-1 space-y-0.5 text-xs">
                  {d.openingHours.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
          </li>
        )}
        {d.website && (
          <li className="flex gap-2">
            <Globe className="mt-0.5 h-4 w-4 shrink-0" />
            <a href={d.website} target="_blank" rel="noreferrer noopener" className="truncate text-brand-600 hover:underline">
              {d.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
            </a>
          </li>
        )}
        {d.phone && (
          <li className="flex gap-2">
            <Phone className="mt-0.5 h-4 w-4 shrink-0" />
            <a href={`tel:${d.phone.replace(/\s/g, '')}`} className="hover:text-ink">
              {d.phone}
            </a>
          </li>
        )}
        {d.priceLevel !== null && <li className="pl-6">Preisniveau: {PRICE[d.priceLevel]}</li>}
      </ul>
      {d.googleMapsUri && (
        <a
          href={d.googleMapsUri}
          target="_blank"
          rel="noreferrer noopener"
          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"
        >
          In Google Maps öffnen <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
