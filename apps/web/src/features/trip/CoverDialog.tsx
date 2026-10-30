import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Check, ImageOff, Upload } from 'lucide-react';
import clsx from 'clsx';
import { useQuery } from '@tanstack/react-query';
import { DEFAULT_COVER_POSITION, type PlacePhoto, type TripDetail, type TripMutationResult } from '@itinera/shared';
import { Button } from '../../components/ui/Button';
import { CoverImage } from '../../components/ui/CoverImage';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../components/ui/Toast';
import { api, coverUrl, libraryPhotoUrl, photoUrl } from '../../lib/api';
import { COVER_TYPES, downscaleImage, imageFileName } from '../../lib/image';
import { keys, useConfig, usePlaceDetails } from '../../lib/queries';
import type { TripActions } from './useTripActions';

type Source = 'google' | 'immich' | 'upload';
const SOURCES: { id: Source; label: string }[] = [
  { id: 'google', label: 'Fotos der Orte' },
  { id: 'immich', label: 'Immich-Album' },
  { id: 'upload', label: 'Hochladen' },
];

interface Choice {
  key: string;
  src: string;
  label: string;
  /** The photo's authors (Google photos), named under it. */
  credit?: string;
  selected: boolean;
  pick: () => void;
}

const credit = (attributions: PlacePhoto['attributions']) =>
  attributions.length > 0 ? attributions.map((a) => a.name).join(', ') : undefined;

function Tile({ choice, disabled }: { choice: Choice; disabled: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      aria-pressed={choice.selected}
      aria-label={choice.label}
      title={choice.credit ? `${choice.label} – Foto: ${choice.credit}` : choice.label}
      disabled={disabled}
      onClick={choice.pick}
      className={clsx(
        'relative aspect-[4/3] overflow-hidden rounded-lg bg-gray-100 outline-none ring-offset-2 focus-visible:ring-2 focus-visible:ring-brand-500 disabled:cursor-wait',
        choice.selected && 'ring-2 ring-brand-500',
      )}
    >
      {failed ? (
        <ImageOff className="m-auto h-6 w-6 text-gray-400" aria-hidden />
      ) : (
        <img src={choice.src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />
      )}
      {choice.credit && (
        <span className="absolute inset-x-0 bottom-0 truncate bg-black/45 px-1 text-left text-[10px] text-white">
          {choice.credit}
        </span>
      )}
      {choice.selected && (
        <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-white shadow-card">
          <Check className="h-3.5 w-3.5" aria-hidden />
        </span>
      )}
    </button>
  );
}

function Choices({ title, choices, disabled }: { title: string; choices: Choice[]; disabled: boolean }) {
  if (choices.length === 0) return null;
  return (
    <section aria-label={title} className="space-y-2">
      <h4 className="text-sm font-bold">{title}</h4>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {choices.map((choice) => (
          <Tile key={choice.key} choice={choice} disabled={disabled} />
        ))}
      </div>
    </section>
  );
}

const Hint = ({ children }: { children: ReactNode }) => <p className="text-sm text-ink-muted">{children}</p>;

/**
 * The Google photos the trip already has: the destination's (from its cached details) and the first
 * photo of each of its places. The server takes only these.
 */
function GoogleChoices({ trip, disabled, onPick }: { trip: TripDetail; disabled: boolean; onPick: (name: string) => void }) {
  const destination = usePlaceDetails(trip.destination.placeId, true);
  const current = trip.cover?.kind === 'google' ? trip.cover.photoName : null;
  const seen = new Set<string>();
  const authors = new Map(destination.data?.photos.map((p) => [p.name, credit(p.attributions)]));
  const choice = (name: string, label: string): Choice[] => {
    if (seen.has(name)) return [];
    seen.add(name);
    return [
      { key: name, src: photoUrl(name), label, credit: authors.get(name), selected: name === current, pick: () => onPick(name) },
    ];
  };
  const destinationNames = [
    ...new Set([
      ...(destination.data?.photoName ? [destination.data.photoName] : []),
      ...(destination.data?.photos.map((p) => p.name) ?? []),
    ]),
  ];
  const ofDestination = destinationNames.flatMap((name, i) => choice(name, `${trip.destination.name}, Foto ${i + 1}`));
  const ofPlaces = trip.sections.flatMap((s) =>
    s.items.flatMap((item) => (item.place?.photoName ? choice(item.place.photoName, item.place.name) : [])),
  );
  if (ofDestination.length === 0 && ofPlaces.length === 0) {
    return (
      <Hint>{destination.isPending && trip.destination.placeId ? 'Lädt …' : 'Zu dieser Reise gibt es keine Google-Fotos.'}</Hint>
    );
  }
  return (
    <div className="space-y-4">
      <Choices title={trip.destination.name} choices={ofDestination} disabled={disabled} />
      <Choices title="Orte der Reise" choices={ofPlaces} disabled={disabled} />
      <Hint>Google-Fotos können sich mit der Zeit ändern.</Hint>
    </div>
  );
}

/** The trip's assigned (shown) photos first; the whole album on request. */
function ImmichChoices({ trip, disabled, onPick }: { trip: TripDetail; disabled: boolean; onPick: (assetId: string) => void }) {
  const library = !!useConfig().data?.photos;
  const [browsing, setBrowsing] = useState(false);
  const albumId = trip.photoAlbumId;
  const album = useQuery({
    queryKey: keys.albumPhotos(albumId ?? ''),
    queryFn: () => api.albumPhotos(albumId!),
    enabled: browsing && !!albumId,
    staleTime: 60_000,
  });
  if (!library) return <Hint>Keine Fotobibliothek (Immich) für dieses Konto eingerichtet.</Hint>;
  if (!albumId) return <Hint>Die Reise ist mit keinem Immich-Album verknüpft. Das geht oben über „Fotos“.</Hint>;
  const current = trip.cover?.kind === 'immich' ? trip.cover.assetId : null;
  const choice = (assetId: string, label: string): Choice => ({
    key: assetId,
    src: libraryPhotoUrl(assetId),
    label,
    selected: assetId === current,
    pick: () => onPick(assetId),
  });
  const placeName = new Map(trip.sections.flatMap((s) => s.items.map((i) => [i.id, i.place?.name ?? 'Foto'] as const)));
  const assigned = trip.photos.filter((p) => !p.hidden);
  // Hidden photos are kept from the link, and so from the cover too.
  const offered = new Set(trip.photos.map((p) => p.assetId));
  const rest = (album.data ?? []).filter((p) => !offered.has(p.id));
  return (
    <div className="space-y-4">
      {assigned.length > 0 ? (
        <Choices
          title="Den Orten zugeordnet"
          choices={assigned.map((p) => choice(p.assetId, `Foto von ${placeName.get(p.itemId) ?? 'einem Ort'}`))}
          disabled={disabled}
        />
      ) : (
        <Hint>Noch keine Fotos den Orten zugeordnet.</Hint>
      )}
      {!browsing ? (
        <Button variant="secondary" size="sm" onClick={() => setBrowsing(true)}>
          Ganzes Album durchsuchen
        </Button>
      ) : album.isPending ? (
        <Hint>Lädt …</Hint>
      ) : album.isError ? (
        <Hint>Das Album konnte nicht geladen werden.</Hint>
      ) : (
        <Choices
          title="Weitere Fotos des Albums"
          choices={rest.map((p) => choice(p.id, p.fileName || 'Foto'))}
          disabled={disabled}
        />
      )}
    </div>
  );
}

/**
 * Picks the trip's cover: a Google photo of the destination or its places, a photo of its Immich
 * album, or an own image (scaled down in the browser before it is uploaded). Each pick is saved at
 * once; the crop's vertical position when the dialog closes.
 */
export function CoverDialog({ trip, actions, onClose }: { trip: TripDetail; actions: TripActions; onClose: () => void }) {
  const toast = useToast();
  const [source, setSource] = useState<Source>(trip.cover?.kind ?? 'google');
  const [position, setPosition] = useState(trip.cover?.position ?? DEFAULT_COVER_POSITION);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const announcing = useRef<number>();
  useEffect(() => () => window.clearTimeout(announcing.current), []);

  /** Empties the live region first, so the same message (a second pick) is announced again. */
  const announce = (message: string) => {
    setStatus('');
    window.clearTimeout(announcing.current);
    announcing.current = window.setTimeout(() => setStatus(message), 100);
  };

  const change = async (call: () => Promise<TripMutationResult>, done: string) => {
    setBusy(true);
    const result = await actions.mutate(call);
    setBusy(false);
    if (result) {
      setPosition(result.trip.cover?.position ?? DEFAULT_COVER_POSITION);
      announce(done);
    }
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // The same file again is a new choice.
    event.target.value = '';
    if (!file) return;
    if (!COVER_TYPES.includes(file.type)) {
      toast.error('Bitte ein JPEG-, PNG- oder WebP-Bild wählen.');
      return;
    }
    setBusy(true);
    let image: Blob;
    try {
      image = await downscaleImage(file);
    } catch {
      setBusy(false);
      toast.error('Das Bild konnte nicht gelesen werden.');
      return;
    }
    await change(() => api.uploadCover(trip.id, image, imageFileName(image)), 'Eigenes Bild als Titelbild gespeichert.');
  };

  const close = async () => {
    if (trip.cover && position !== trip.cover.position) {
      setBusy(true);
      await actions.mutate(() => api.setCoverPosition(trip.id, position));
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={() => void close()}
      title="Titelbild ändern"
      size="lg"
      footer={
        <>
          <Button
            variant="ghost"
            className="mr-auto"
            disabled={busy}
            onClick={() => void change(() => api.resetCover(trip.id), 'Titelbild zurückgesetzt.')}
          >
            Zurücksetzen
          </Button>
          <Button onClick={() => void close()} loading={busy}>
            Fertig
          </Button>
        </>
      }
    >
      <p role="status" className="sr-only">
        {status}
      </p>
      <div className="space-y-4">
        <CoverImage
          src={trip.cover && coverUrl(trip.id, trip.cover, 1200)}
          position={position}
          alt="Aktuelles Titelbild"
          className="h-40 w-full rounded-xl sm:h-48"
        />
        <label className="label block">
          Bildausschnitt
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={position}
            disabled={!trip.cover}
            onChange={(e) => setPosition(Number(e.target.value))}
            aria-valuetext={position <= 30 ? 'oben' : position >= 70 ? 'unten' : 'Mitte'}
            className="mt-1 w-full accent-brand-500"
          />
        </label>

        <div role="group" aria-label="Quelle" className="flex rounded-full bg-gray-100 p-0.5">
          {SOURCES.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={source === id}
              onClick={() => setSource(id)}
              className={clsx(
                'flex-1 rounded-full px-3 py-1.5 text-sm font-semibold',
                source === id ? 'bg-white text-ink shadow-card' : 'text-ink-muted hover:text-ink',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div>
          {source === 'google' && (
            <GoogleChoices
              trip={trip}
              disabled={busy}
              onPick={(photoName) =>
                void change(() => api.setCover(trip.id, { kind: 'google', photoName }), 'Foto als Titelbild gespeichert.')
              }
            />
          )}
          {source === 'immich' && (
            <ImmichChoices
              trip={trip}
              disabled={busy}
              onPick={(assetId) =>
                void change(() => api.setCover(trip.id, { kind: 'immich', assetId }), 'Immich-Foto als Titelbild gespeichert.')
              }
            />
          )}
          {source === 'upload' && (
            <div className="space-y-3">
              <Hint>
                Ein eigenes Foto (JPEG, PNG oder WebP). Es wird vor dem Hochladen verkleinert; Aufnahmeort und andere Metadaten
                fallen dabei weg. Über den öffentlichen Link ist es zu sehen.
              </Hint>
              <input
                ref={fileInput}
                type="file"
                accept={COVER_TYPES.join(',')}
                aria-label="Bild hochladen"
                tabIndex={-1}
                className="sr-only"
                onChange={(e) => void onFile(e)}
              />
              <Button variant="secondary" onClick={() => fileInput.current?.click()} loading={busy}>
                <Upload className="h-4 w-4" aria-hidden />
                Bild auswählen
              </Button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
