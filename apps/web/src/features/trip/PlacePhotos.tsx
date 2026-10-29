import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Eye, EyeOff, ImageOff, Trash2 } from 'lucide-react';
import clsx from 'clsx';
import type { ItemPhoto, TripDetail } from '@itinera/shared';
import { Button, IconButton } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { api, libraryPhotoUrl } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { TripActions } from './useTripActions';

/** Thumbnails shown on a card; the rest open in the viewer. */
const STRIP_SIZE = 5;

/** What a hidden photo means, for the badge's tooltip and the viewer. */
export const HIDDEN_HINT = 'Ausgeblendet: nicht in der Präsentation und nicht im geteilten Link';

function LibraryImage({
  assetId,
  size,
  alt,
  fit = 'cover',
  className,
}: {
  assetId: string;
  size: 'thumbnail' | 'preview';
  alt: string;
  /** cover fills a thumbnail's square; contain shows the whole photo (portrait ones too). */
  fit?: 'cover' | 'contain';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [assetId]);
  if (failed) {
    return (
      <span className={clsx('flex items-center justify-center bg-gray-100 text-gray-400', className)}>
        <ImageOff className="h-1/3 max-h-8 w-1/3 max-w-8" aria-hidden />
        <span className="sr-only">{alt} (nicht verfügbar)</span>
      </span>
    );
  }
  return (
    <img
      src={libraryPhotoUrl(assetId, size)}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      // One fit class only: with both, the stylesheet's order decides, and object-cover wins.
      className={clsx('bg-gray-100', fit === 'contain' ? 'object-contain' : 'object-cover', className)}
    />
  );
}

function PhotoViewer({
  trip,
  photos,
  placeName,
  start,
  webUrl,
  actions,
  onClose,
}: {
  trip: TripDetail;
  photos: ItemPhoto[];
  placeName: string;
  start: number;
  webUrl: string;
  actions: TripActions;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(start);
  const [busy, setBusy] = useState<'remove' | 'hide' | null>(null);
  const current = photos[Math.min(index, photos.length - 1)];
  const count = photos.length;
  const step = (by: number) => setIndex((i) => (i + by + count) % count);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || count < 2) return;
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (!current) return null;
  const position = photos.indexOf(current);
  const label = `Foto ${position + 1} von ${count}`;

  const remove = async () => {
    setBusy('remove');
    const result = await actions.mutate(() => api.deletePhoto(trip.id, current.id));
    setBusy(null);
    if (result && count === 1) onClose();
  };
  const toggleHidden = async () => {
    setBusy('hide');
    await actions.mutate(() => api.hidePhotos(trip.id, { photoIds: [current.id], hidden: !current.hidden }));
    setBusy(null);
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`${placeName} · ${position + 1}/${count}`}
      footer={
        <>
          <Button
            variant="ghost"
            className="mr-auto text-red-600"
            loading={busy === 'remove'}
            disabled={busy !== null}
            onClick={() => void remove()}
          >
            <Trash2 className="h-4 w-4" aria-hidden /> Vom Ort entfernen
          </Button>
          <Button variant="secondary" loading={busy === 'hide'} disabled={busy !== null} onClick={() => void toggleHidden()}>
            {current.hidden ? <Eye className="h-4 w-4" aria-hidden /> : <EyeOff className="h-4 w-4" aria-hidden />}
            {current.hidden ? 'Einblenden' : 'Ausblenden'}
          </Button>
          {/* Focus starts here, never on "Vom Ort entfernen": Enter right after opening must not remove the photo. */}
          <a
            href={`${webUrl}/photos/${current.assetId}`}
            target="_blank"
            rel="noopener noreferrer"
            data-autofocus
            className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink-muted hover:bg-gray-100 hover:text-ink"
          >
            <ExternalLink className="h-4 w-4" aria-hidden /> In Immich öffnen
          </a>
        </>
      }
    >
      <figure className="space-y-2">
        <div className="relative flex items-center justify-center">
          <LibraryImage
            key={current.id}
            assetId={current.assetId}
            size="preview"
            alt={`${placeName}, ${label}`}
            fit="contain"
            className={clsx('max-h-[65vh] min-h-48 w-full rounded-lg', current.hidden && 'opacity-50')}
          />
          {current.hidden && (
            <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-ink/80 px-2.5 py-1 text-xs font-semibold text-white">
              <EyeOff className="h-3.5 w-3.5" aria-hidden /> Ausgeblendet
            </span>
          )}
          {count > 1 && (
            <>
              <IconButton label="Vorheriges Foto" onClick={() => step(-1)} className="absolute left-2 bg-white/90 shadow-card">
                <ChevronLeft className="h-5 w-5" />
              </IconButton>
              <IconButton label="Nächstes Foto" onClick={() => step(1)} className="absolute right-2 bg-white/90 shadow-card">
                <ChevronRight className="h-5 w-5" />
              </IconButton>
            </>
          )}
        </div>
        {/* Live: toggling announces the new state, which the button's new label alone would not. */}
        <figcaption className="text-center text-sm text-ink-muted" aria-live="polite">
          {current.takenAt ? formatDateTime(current.takenAt) : 'Aufnahmezeit unbekannt'}
          {current.hidden && <span className="block">{HIDDEN_HINT}.</span>}
        </figcaption>
      </figure>
    </Modal>
  );
}

/** The photos assigned to a place, as a strip of thumbnails that opens a viewer; hidden ones dimmed. */
export function PlacePhotoStrip({
  trip,
  photos,
  placeName,
  webUrl,
  actions,
}: {
  trip: TripDetail;
  photos: ItemPhoto[];
  placeName: string;
  webUrl: string;
  actions: TripActions;
}) {
  const [open, setOpen] = useState<number | null>(null);
  if (photos.length === 0) return null;
  const shown = photos.slice(0, STRIP_SIZE);
  const more = photos.length - shown.length;
  return (
    <>
      <ul className="mt-2 flex gap-1.5" aria-label={`Fotos von ${placeName}`}>
        {shown.map((photo, i) => {
          const rest = i === shown.length - 1 && more > 0;
          return (
            <li key={photo.id}>
              <button
                onClick={() => setOpen(i)}
                aria-label={
                  rest
                    ? `Alle ${photos.length} Fotos ansehen`
                    : `Foto ${i + 1} von ${photos.length} ansehen${photo.hidden ? ' (ausgeblendet)' : ''}`
                }
                title={photo.hidden && !rest ? HIDDEN_HINT : undefined}
                className="relative block h-14 w-14 overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
              >
                <LibraryImage
                  assetId={photo.assetId}
                  size="thumbnail"
                  alt=""
                  className={clsx('h-full w-full', photo.hidden && 'opacity-40 grayscale')}
                />
                {photo.hidden && !rest && (
                  <span className="absolute bottom-0.5 right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-ink/80 text-white">
                    <EyeOff className="h-3 w-3" aria-hidden />
                  </span>
                )}
                {rest && (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-sm font-bold text-white">
                    +{more}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {open !== null && (
        <PhotoViewer
          trip={trip}
          photos={photos}
          placeName={placeName}
          start={open}
          webUrl={webUrl}
          actions={actions}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
