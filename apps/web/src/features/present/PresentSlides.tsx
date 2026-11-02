import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Clock, ExternalLink, Globe, Images, MapPin, Phone, Play, Star, StickyNote } from 'lucide-react';
import clsx from 'clsx';
import { stageOfDay, tripStages, type PlaceDetails, type PlacePhoto, type PresentedTrip } from '@itinera/shared';
import { formatCount, formatDateRange, formatDateTime, formatDayHeader, formatRating, parseIsoDate } from '../../lib/format';
import { CoverCredit } from '../../components/ui/CoverImage';
import { useMedia, useStationDetails, type PresentationMedia } from './media';
import { chapterLabel, type Presentation, type Slide, type Station } from './slides';

const PRICE = ['kostenlos', '€', '€€', '€€€', '€€€€'];
/** Google bills every photo size separately (and the server caches per size): the large slot uses one width everywhere. */
const GOOGLE_LARGE = 1600;
const GOOGLE_SMALL = 800;

/** An image that disappears (instead of showing a broken icon) when it cannot be loaded. */
function Img({
  src,
  alt,
  className,
  lazy,
  position,
}: {
  src: string;
  alt: string;
  className?: string;
  lazy?: boolean;
  /** Vertical focal point of a cropped picture (0 top, 100 bottom). */
  position?: number;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (failed) return null;
  return (
    <img
      src={src}
      alt={alt}
      loading={lazy ? 'lazy' : undefined}
      className={className}
      style={position === undefined ? undefined : { objectPosition: `50% ${position}%` }}
      onError={() => setFailed(true)}
    />
  );
}

/**
 * The station's first own photo. Backdrops only use the user's own pictures: Google photos need
 * their author named next to them, which a full-bleed background cannot do well.
 */
export function ownCover(media: PresentationMedia, station: Station | undefined): string | null {
  return station?.photos[0] ? media.ownPhoto(station.photos[0], 'preview') : null;
}

export function Marker({ station, className }: { station: Station; className?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white ring-2 ring-white/80',
        className,
      )}
      style={{ backgroundColor: station.color }}
      aria-hidden
    >
      {station.number ?? <MapPin className="h-1/2 w-1/2" />}
    </span>
  );
}

function dayLabel(trip: PresentedTrip, station: Station): string {
  if (!station.day?.date) return station.section.title || 'Weitere Orte';
  return `${chapterLabel(trip, station.day)} · ${formatDayHeader(station.day.date)}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** A full-bleed picture under a dark gradient, for the title and end pages; `position`: its vertical focal point. */
function Backdrop({
  src,
  position = 50,
  credit,
  children,
}: {
  src: string | null;
  position?: number;
  /** Who took the picture, when it must be named (Google). */
  credit?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative h-full w-full overflow-hidden">
      {src ? (
        <Img src={src} alt="" position={position} className="ken-burns absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,#f75940_0%,#1c1917_55%,#0c0a09_100%)]" />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/60 to-black/20" />
      <div className="relative flex h-full flex-col justify-end px-6 pb-36 pt-24 sm:px-16">{children}</div>
      {credit}
    </div>
  );
}

export function TitleSlide({
  trip,
  deck,
  photoCount,
  library,
  canExit,
  withoutPhotos,
  onToggleWithoutPhotos,
  onStart,
}: {
  trip: PresentedTrip;
  deck: Presentation;
  photoCount: number;
  library: boolean;
  /** Escape leaves the presentation. */
  canExit: boolean;
  withoutPhotos: boolean;
  onToggleWithoutPhotos: (value: boolean) => void;
  onStart: () => void;
}) {
  const media = useMedia();
  const days = new Set(deck.stations.flatMap((s) => (s.day ? [s.day.id] : []))).size;
  // A cover of the user's own (uploaded or from Immich) comes first. A Google cover (the planner's
  // header) only stands in when no station has an own photo: it needs its author named.
  const own = trip.cover && trip.cover.kind !== 'google' ? trip.cover : null;
  const withPhotos = deck.stations.find((s) => s.photos.length > 0);
  const station = own ? null : ownCover(media, withPhotos);
  const cover = own ? media.cover(own, 1200) : (station ?? (trip.cover ? media.cover(trip.cover, 1200) : null));
  const hasPlaces = trip.sections.some((s) => s.items.some((i) => i.place));
  return (
    <Backdrop
      src={cover}
      position={station ? 50 : trip.cover?.position}
      credit={!own && !station && <CoverCredit cover={trip.cover} className="absolute left-4 top-4" />}
    >
      <p className="slide-in text-sm font-semibold uppercase tracking-[0.3em] text-white/70">{trip.destination.name}</p>
      <h1 className="slide-in mt-3 max-w-4xl font-display text-5xl font-semibold leading-[1.05] sm:text-7xl">{trip.title}</h1>
      <p className="slide-in mt-4 text-lg text-white/80 sm:text-xl">{formatDateRange(trip.startDate, trip.endDate)}</p>
      {deck.stations.length > 0 && (
        <ul className="slide-in mt-6 flex flex-wrap gap-2 text-sm font-semibold">
          {[
            ...(days > 0 ? [plural(days, 'Tag', 'Tage')] : []),
            plural(deck.stations.length, 'Station', 'Stationen'),
            ...(library && photoCount > 0 ? [plural(photoCount, 'Foto', 'Fotos')] : []),
          ].map((chip) => (
            <li key={chip} className="rounded-full bg-white/15 px-3 py-1 backdrop-blur">
              {chip}
            </li>
          ))}
        </ul>
      )}
      <div className="slide-in mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        {deck.stations.length > 0 ? (
          <button
            onClick={onStart}
            className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-bold text-neutral-900 shadow-pop hover:bg-white/90"
          >
            <Play className="h-5 w-5 fill-current" aria-hidden /> Präsentation starten
          </button>
        ) : (
          <p className="rounded-xl bg-white/10 px-4 py-3 text-white/90">
            {hasPlaces
              ? media.readOnly
                ? 'Zu dieser Reise gibt es noch nichts zu zeigen.'
                : 'Die Orte der Reise liegen nur in Listen – für die Präsentation Tagen zuordnen oder ihnen Fotos geben.'
              : 'Die Reise hat noch keine Orte.'}
          </p>
        )}
        {library && photoCount > 0 && (
          <label className="inline-flex items-center gap-2 text-sm text-white/80">
            <input
              type="checkbox"
              checked={withoutPhotos}
              onChange={(e) => onToggleWithoutPhotos(e.target.checked)}
              className="h-4 w-4 accent-brand-500"
            />
            {media.readOnly ? 'Auch Orte ohne Fotos zeigen' : 'Auch Orte ohne eigene Fotos zeigen'}
          </label>
        )}
      </div>
      <p className="mt-8 hidden text-xs text-white/50 sm:block">
        ←/→ Bilder · ↑/↓ Stationen · Leertaste weiter · F Vollbild · P Diashow{canExit ? ' · Esc beenden' : ''}
      </p>
    </Backdrop>
  );
}

export function DaySlide({
  trip,
  slide,
  deck,
}: {
  trip: PresentedTrip;
  slide: Extract<Slide, { kind: 'day' }>;
  deck: Presentation;
}) {
  const media = useMedia();
  const stations = slide.stations.map((i) => deck.stations[i]!);
  const seen = new Set<string>();
  // One picture per station with own photos; the same place twice in a day shows once.
  const covers = stations.flatMap((station) => {
    const src = ownCover(media, station);
    if (!src || seen.has(src)) return [];
    seen.add(src);
    return [{ id: station.item.id, src }];
  });
  const shown = covers.slice(0, 4);
  const stage = slide.day ? stageOfDay(tripStages(trip.sections), slide.day.id) : undefined;
  return (
    <div
      className={clsx(
        'grid h-full w-full gap-8 px-6 pb-36 pt-24 sm:px-16',
        shown.length > 0 && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]',
      )}
    >
      <div className="flex min-h-0 flex-col justify-center">
        <span
          className="slide-in inline-block h-1.5 w-16 shrink-0 rounded-full"
          style={{ backgroundColor: stations[0]!.color }}
        />
        {stage && (
          <p className="slide-in mt-5 text-sm font-bold uppercase tracking-[0.2em] text-white/70">Etappe {stage.title}</p>
        )}
        <h2 className="slide-in mt-5 font-display text-6xl font-semibold sm:text-7xl xl:text-8xl">
          {chapterLabel(trip, slide.day)}
        </h2>
        {slide.day?.date && <p className="slide-in mt-3 text-xl text-white/80">{formatDayHeader(slide.day.date)}</p>}
        {slide.day?.subtitle && <p className="slide-in mt-1 text-lg italic text-white/60">{slide.day.subtitle}</p>}
        {/* A long day scrolls instead of running under the controls. */}
        <ol
          className="slide-in scrollbar-thin mt-8 min-h-0 space-y-3 overflow-y-auto pr-2"
          data-scroll-y
          tabIndex={0}
          aria-label={`Stationen ${chapterLabel(trip, slide.day)}`}
        >
          {stations.map((station) => (
            <li key={station.item.id} className="flex items-center gap-3 text-lg">
              <Marker station={station} className="h-8 w-8 text-sm" />
              <span className="truncate">{station.item.place.name}</span>
              {station.photos.length > 0 && (
                <span className="ml-auto shrink-0 text-sm text-white/50">{plural(station.photos.length, 'Foto', 'Fotos')}</span>
              )}
            </li>
          ))}
        </ol>
      </div>
      {shown.length > 0 && (
        <div
          className={clsx(
            'slide-in hidden min-h-0 gap-3 lg:grid',
            shown.length === 2 && 'grid-cols-2',
            shown.length >= 3 && 'grid-cols-2 grid-rows-2',
          )}
          aria-hidden
        >
          {shown.map((cover, i) => (
            <div
              key={cover.id}
              className={clsx('overflow-hidden rounded-2xl bg-white/5', shown.length === 3 && i === 0 && 'row-span-2')}
            >
              <Img src={cover.src} alt="" className="h-full w-full object-cover" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Attribution({ photo }: { photo: PlacePhoto }) {
  const author = photo.attributions[0];
  if (!author) return null;
  return (
    <span className="absolute bottom-1.5 right-2 max-w-[80%] truncate rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white/90">
      Foto:{' '}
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

function GooglePhoto({ photo, alt, width, className }: { photo: PlacePhoto; alt: string; width: number; className?: string }) {
  const media = useMedia();
  return (
    <figure className={clsx('relative overflow-hidden rounded-2xl bg-white/5', className)}>
      {/* Lazy: the copy hidden by CSS on the other screen size is then not downloaded (each one is billed). */}
      <Img src={media.googlePhoto(photo.name, width)} alt={alt} lazy className="h-full w-full object-cover" />
      <Attribution photo={photo} />
    </figure>
  );
}

/** Google's photos of the place: one large on top, up to two below; the own first photo when Google has none. */
function GoogleCollage({
  details,
  loading,
  station,
  compact,
}: {
  details: PlaceDetails | undefined;
  /** Still waiting for Google; after a failure the fallback shows instead. */
  loading: boolean;
  station: Station;
  compact?: boolean;
}) {
  const media = useMedia();
  const name = station.item.place.name;
  if (loading) {
    return <div className="h-full animate-pulse rounded-2xl bg-white/5 motion-reduce:animate-none" aria-hidden />;
  }
  const photos = details?.photos.slice(0, compact ? 1 : 3) ?? [];
  if (photos.length === 0) {
    const own = ownCover(media, station);
    return own ? (
      <div className="h-full overflow-hidden rounded-2xl bg-white/5">
        <Img src={own} alt={name} className="h-full w-full object-cover" />
      </div>
    ) : (
      <div className="flex h-full items-center justify-center rounded-2xl bg-white/5 text-white/30">
        <MapPin className="h-16 w-16" aria-hidden />
      </div>
    );
  }
  return (
    <div className={clsx('grid h-full grid-cols-2 gap-3', photos.length > 1 && 'grid-rows-[2fr_1fr]')}>
      {photos.map((photo, i) => (
        <GooglePhoto
          key={photo.name}
          photo={photo}
          alt={i === 0 ? `${name} (Foto von Google)` : ''}
          width={i === 0 ? GOOGLE_LARGE : GOOGLE_SMALL}
          className={clsx((i === 0 || photos.length === 2) && 'col-span-2')}
        />
      ))}
    </div>
  );
}

/** The overview of a station: what Google knows about the place, the plan's notes, and its own photos. */
export function StationSlide({
  trip,
  station,
  onOpenPhoto,
}: {
  trip: PresentedTrip;
  station: Station;
  onOpenPhoto: (photo: number) => void;
}) {
  const { item } = station;
  const place = item.place;
  const media = useMedia();
  const details = useStationDetails(place.placeId);
  const d = details.data;
  const loadingDetails = details.isPending && !!place.placeId;
  const date = station.day?.date ?? null;
  // Google lists Monday first.
  const hours = d?.openingHours.length && date ? d.openingHours[(parseIsoDate(date).getDay() + 6) % 7] : null;
  const time = item.startTime ? (item.endTime ? `${item.startTime}–${item.endTime}` : `ab ${item.startTime}`) : null;
  const rating = d?.rating ?? place.rating;
  const ratingCount = d?.ratingCount ?? place.ratingCount;
  const mapsUri = d?.googleMapsUri ?? place.googleMapsUri;
  const category = d?.category ?? place.category;
  const address = d?.address ?? place.address;

  return (
    <div className="grid h-full w-full gap-6 px-6 pb-36 pt-20 sm:px-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-10">
      <div
        className="scrollbar-thin min-h-0 overflow-y-auto rounded-xl pr-1 outline-none focus-visible:ring-2 focus-visible:ring-white/60 lg:py-6"
        data-scroll-y
        tabIndex={0}
        aria-label={`Infos zu ${place.name}`}
      >
        {/* Small screens: Google's main photo on top of the text instead of the collage beside it. */}
        <div className="slide-in mb-6 h-48 sm:h-64 lg:hidden">
          <GoogleCollage details={d} loading={loadingDetails} station={station} compact />
        </div>
        <p className="slide-in flex items-center gap-3 text-sm font-semibold uppercase tracking-widest text-white/70">
          <Marker station={station} className="h-9 w-9 text-base" />
          <span>
            {dayLabel(trip, station)}
            {time && ` · ${time}`}
          </span>
        </p>
        <h2 className="slide-in mt-4 font-display text-4xl font-semibold leading-tight sm:text-6xl">{place.name}</h2>
        <div className="slide-in mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-white/75">
          {category && <span>{category}</span>}
          {rating !== null && (
            <span className="inline-flex items-center gap-1">
              <Star className="h-4 w-4 fill-amber-400 text-amber-400" aria-hidden />
              <span>
                {formatRating(rating)}
                {ratingCount !== null && <span className="text-white/60"> ({formatCount(ratingCount)})</span>}
              </span>
            </span>
          )}
          {d?.priceLevel != null && <span>{PRICE[d.priceLevel]}</span>}
        </div>
        {d?.summary && <p className="slide-in mt-5 max-w-xl text-lg leading-relaxed text-white/90">{d.summary}</p>}
        <ul className="slide-in mt-5 space-y-2 text-white/80">
          {address && (
            <li className="flex gap-2.5">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{address}</span>
            </li>
          )}
          {hours && (
            <li className="flex gap-2.5">
              <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{hours}</span>
            </li>
          )}
          {d?.website && (
            <li className="flex gap-2.5">
              <Globe className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <a href={d.website} target="_blank" rel="noreferrer noopener" className="truncate hover:text-white hover:underline">
                {d.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
              </a>
            </li>
          )}
          {d?.phone && (
            <li className="flex gap-2.5">
              <Phone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <a href={`tel:${d.phone.replace(/\s/g, '')}`} className="hover:text-white hover:underline">
                {d.phone}
              </a>
            </li>
          )}
        </ul>
        {details.isPending && place.placeId && <p className="mt-4 text-sm text-white/60">Details von Google werden geladen …</p>}
        {mapsUri && (
          <p className="mt-4 text-xs text-white/60">
            Infos und Fotos: Google Maps ·{' '}
            <a
              href={mapsUri}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 hover:text-white hover:underline"
            >
              In Google Maps öffnen <ExternalLink className="h-3 w-3" aria-hidden />
            </a>
          </p>
        )}
        {item.notes.trim() && (
          <blockquote className="slide-in mt-6 flex max-w-xl gap-3 rounded-xl bg-white/10 p-4 text-white/90">
            <StickyNote className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />
            <span className="whitespace-pre-line">{item.notes}</span>
          </blockquote>
        )}
        {station.photos.length > 0 && (
          <div className="slide-in mt-8">
            <button
              onClick={() => onOpenPhoto(0)}
              className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 font-bold text-neutral-900 hover:bg-white/90"
            >
              <Images className="h-4 w-4" aria-hidden />
              {media.readOnly
                ? plural(station.photos.length, 'Foto', 'Fotos') + ' ansehen'
                : station.photos.length === 1
                  ? 'Eigenes Foto ansehen'
                  : `${station.photos.length} eigene Fotos ansehen`}
            </button>
            <ul
              className="scrollbar-thin mt-4 flex gap-2 overflow-x-auto pb-1"
              data-scroll-x
              aria-label={media.readOnly ? 'Fotos' : 'Eigene Fotos'}
            >
              {station.photos.slice(0, 12).map((photo, i) => (
                <li key={photo.id} className="shrink-0">
                  <button
                    onClick={() => onOpenPhoto(i)}
                    aria-label={`Foto ${i + 1} von ${station.photos.length}`}
                    className="block h-16 w-16 overflow-hidden rounded-lg bg-white/10 sm:h-20 sm:w-20"
                  >
                    <Img src={media.ownPhoto(photo, 'thumbnail')} alt="" lazy className="h-full w-full object-cover" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="slide-in hidden min-h-0 lg:block">
        <GoogleCollage details={d} loading={loadingDetails} station={station} />
      </div>
    </div>
  );
}

/** One of the station's own photos, as large as the screen allows, on a blurred copy of itself. */
export function PhotoSlide({
  trip,
  station,
  photo,
  onOpenPhoto,
}: {
  trip: PresentedTrip;
  station: Station;
  photo: number;
  onOpenPhoto: (photo: number) => void;
}) {
  const current = station.photos[photo]!;
  const media = useMedia();
  const src = media.ownPhoto(current, 'preview');
  const stripRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    stripRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
  }, [photo]);
  return (
    <figure className="relative h-full w-full overflow-hidden bg-black">
      <Img src={src} alt="" className="absolute inset-0 h-full w-full scale-110 object-cover opacity-40 blur-2xl" />
      <div className="absolute inset-0 flex items-center justify-center px-4 pb-40 pt-16 sm:px-16">
        <Img
          key={current.id}
          src={src}
          alt={`${station.item.place.name}, Foto ${photo + 1} von ${station.photos.length}`}
          className="ken-burns max-h-full max-w-full rounded-lg object-contain shadow-2xl"
        />
      </div>
      {/* The scrim keeps the caption readable where it overlaps a tall photo on small screens. */}
      <figcaption className="absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-3 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-6 pb-28 pt-16 sm:px-16">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-display text-2xl font-semibold sm:text-3xl">
            <Marker station={station} className="h-7 w-7 font-sans text-xs" />
            <span className="truncate">{station.item.place.name}</span>
          </p>
          <p className="mt-1 text-sm text-white/75">
            {current.takenAt ? formatDateTime(current.takenAt) : dayLabel(trip, station)}
          </p>
        </div>
        {station.photos.length > 1 && (
          <ol
            ref={stripRef}
            className="scrollbar-thin flex max-w-full gap-1.5 overflow-x-auto pb-1 sm:max-w-[50%]"
            data-scroll-x
            aria-label="Fotos dieser Station"
          >
            {station.photos.map((p, i) => (
              <li key={p.id} className="shrink-0">
                <button
                  onClick={() => onOpenPhoto(i)}
                  aria-label={`Foto ${i + 1}`}
                  aria-current={i === photo ? 'true' : undefined}
                  className={clsx(
                    'block h-11 w-11 overflow-hidden rounded-md bg-white/10 transition',
                    i === photo ? 'ring-2 ring-white' : 'opacity-60 hover:opacity-100',
                  )}
                >
                  <Img src={media.ownPhoto(p, 'thumbnail')} alt="" lazy className="h-full w-full object-cover" />
                </button>
              </li>
            ))}
          </ol>
        )}
      </figcaption>
    </figure>
  );
}

export function EndSlide({
  trip,
  deck,
  photoCount,
  onRestart,
  onExit,
  exitLabel,
}: {
  trip: PresentedTrip;
  deck: Presentation;
  photoCount: number;
  onRestart: () => void;
  onExit?: () => void;
  exitLabel: string;
}) {
  const media = useMedia();
  const withPhotos = deck.stations.filter((s) => s.photos.length > 0);
  return (
    <Backdrop src={ownCover(media, withPhotos[withPhotos.length - 1])}>
      <p className="slide-in text-sm font-semibold uppercase tracking-[0.3em] text-white/70">Ende</p>
      <h2 className="slide-in mt-3 font-display text-5xl font-semibold sm:text-7xl">{trip.title}</h2>
      <p className="slide-in mt-4 text-lg text-white/80">
        {plural(deck.stations.length, 'Station', 'Stationen')}
        {photoCount > 0 && ` · ${plural(photoCount, 'Foto', 'Fotos')}`} · {formatDateRange(trip.startDate, trip.endDate)}
      </p>
      <div className="slide-in mt-8 flex flex-wrap gap-3">
        <button
          onClick={onRestart}
          className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-bold text-neutral-900 hover:bg-white/90"
        >
          Von vorn
        </button>
        {onExit && (
          <button
            onClick={onExit}
            className="inline-flex items-center gap-2 rounded-full bg-white/15 px-6 py-3 font-bold text-white backdrop-blur hover:bg-white/25"
          >
            {exitLabel}
          </button>
        )}
      </div>
    </Backdrop>
  );
}
