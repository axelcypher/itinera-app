import clsx from 'clsx';
import type { PlacePhoto as GooglePhoto, PlaceSnapshot } from '@itinera/shared';
import { Modal } from '../../components/ui/Modal';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { usePlaceDetails } from '../../lib/queries';
import { StepButtons, usePhotoSteps } from './photoSteps';

/**
 * A place's Google photo that opens the viewer with a click; without one, the calm stand-in. `className`
 * sizes and rounds it.
 */
export function PhotoButton({
  place,
  width,
  className,
  onOpen,
}: {
  place: PlaceSnapshot;
  width: number;
  className: string;
  onOpen: () => void;
}) {
  if (!place.photoName) return <PlacePhoto photoName={null} alt="" className={className} />;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Fotos von ${place.name} vergrößern`}
      className={clsx('overflow-hidden', className)}
    >
      <PlacePhoto photoName={place.photoName} alt="" width={width} className="h-full w-full" />
    </button>
  );
}

/** The author Google names for a photo, linked where Google gives a page; nothing without one. */
export function PhotoCredit({ photo, className }: { photo: GooglePhoto; className?: string }) {
  const author = photo.attributions[0];
  if (!author) return null;
  return (
    <span className={className}>
      {author.uri ? (
        <a href={author.uri} target="_blank" rel="noreferrer noopener" className="hover:underline">
          {author.name}
        </a>
      ) : (
        author.name
      )}
    </span>
  );
}

/**
 * Google's photos of a place, large and one at a time: those its details list (loaded on opening), the
 * card's own photo until they are there. Each names its author, as Google asks.
 */
export function GooglePhotoViewer({ place, start = 0, onClose }: { place: PlaceSnapshot; start?: number; onClose: () => void }) {
  const details = usePlaceDetails(place.placeId, true);
  const listed = details.data?.photos ?? [];
  const photos: GooglePhoto[] = listed.length > 0 ? listed : place.photoName ? [{ name: place.photoName, attributions: [] }] : [];
  const count = photos.length;
  const { index, step } = usePhotoSteps(count, start);
  const current = photos[index];
  if (!current) return null;
  const label = `Foto ${index + 1} von ${count}`;

  return (
    <Modal open onClose={onClose} size="xl" title={count > 1 ? `${place.name} · ${index + 1}/${count}` : place.name}>
      <figure className="space-y-2">
        <div className="relative flex items-center justify-center">
          <PlacePhoto
            key={current.name}
            photoName={current.name}
            alt={`${place.name}, ${label}`}
            width={1600}
            fit="contain"
            className="max-h-[65vh] min-h-48 w-full rounded-lg"
          />
          <StepButtons count={count} onStep={step} />
        </div>
        <figcaption className="text-center text-sm text-ink-muted">
          {current.attributions.length > 0 ? (
            <>
              Foto: <PhotoCredit photo={current} />
            </>
          ) : (
            'Foto von Google'
          )}
        </figcaption>
      </figure>
    </Modal>
  );
}
