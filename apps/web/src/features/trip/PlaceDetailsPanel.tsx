import { useState } from 'react';
import { ChevronDown, Clock, ExternalLink, Globe, Loader2, MapPin, Phone } from 'lucide-react';
import type { PlaceSnapshot } from '@itinera/shared';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { errorMessage } from '../../lib/api';
import { parseIsoDate } from '../../lib/format';
import { usePlaceDetails } from '../../lib/queries';

const PRICE = ['kostenlos', '€', '€€', '€€€', '€€€€'];

/** The Google details of a place, loaded when a card is expanded. `date` picks the weekday for opening hours. */
export function PlaceDetailsPanel({ place, date }: { place: PlaceSnapshot; date: string | null }) {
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
    <div className="mt-3 space-y-3 border-t border-gray-200 pt-3 text-sm">
      {d.summary && <p className="text-ink">{d.summary}</p>}
      {d.photos.length > 1 && (
        <div className="scrollbar-thin -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {d.photos.slice(0, 6).map((photo) => (
            <figure key={photo.name} className="shrink-0">
              <PlacePhoto photoName={photo.name} alt={d.name} width={320} className="h-24 w-32 rounded-lg" />
              {photo.attributions[0] && (
                <figcaption className="mt-0.5 max-w-32 truncate text-[10px] text-ink-soft">
                  {photo.attributions[0].uri ? (
                    <a href={photo.attributions[0].uri} target="_blank" rel="noreferrer noopener" className="hover:underline">
                      {photo.attributions[0].name}
                    </a>
                  ) : (
                    photo.attributions[0].name
                  )}
                </figcaption>
              )}
            </figure>
          ))}
        </div>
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
