import { Fragment, useEffect, useState, type MouseEvent } from 'react';
import { CalendarDays, ExternalLink, Images, MapPin, Play, Star, StickyNote } from 'lucide-react';
import clsx from 'clsx';
import { Link } from 'react-router-dom';
import {
  shownPhotos,
  stageOfDay,
  tripStages,
  type Item,
  type PresentedPhoto,
  type PresentedTrip,
  type Section,
} from '@itinera/shared';
import { CoverCredit, CoverImage } from '../../components/ui/CoverImage';
import { PlacePhoto } from '../../components/ui/PlacePhoto';
import { formatCount, formatDateRange, formatDayHeader, formatDayShort, formatRating } from '../../lib/format';
import { dayIndex, sectionColor, stageSummary } from '../../lib/sections';
import { useMedia } from '../present/media';

/** Own photos on a card; the last one leads to the rest. */
const STRIP_SIZE = 6;
/** The public proxy serves only a few widths (each width is billed by Google): the one for thumbnails. */
const GOOGLE_WIDTH = 400;
const COVER_WIDTH = 1200;

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const timeLabel = (item: Item) =>
  item.startTime ? (item.endTime ? `${item.startTime}–${item.endTime}` : `ab ${item.startTime}`) : null;
const dayAnchor = (section: Section) => `tag-${section.id}`;

function Marker({ color, number }: { color: string; number: number | null }) {
  return (
    <span
      aria-hidden
      className="mt-3 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-white text-xs font-bold text-white shadow-card"
      style={{ backgroundColor: color }}
    >
      {number ?? <span className="h-2 w-2 rounded-full bg-white" />}
    </span>
  );
}

/** An own photo of the link; it disappears instead of showing a broken image. */
function OwnThumbnail({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="block h-full w-full bg-gray-100" />;
  return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-cover" />;
}

function PhotoStrip({
  placeName,
  photos,
  photoHref,
  onPresent,
}: {
  placeName: string;
  photos: PresentedPhoto[];
  photoHref: (photo: PresentedPhoto) => string;
  onPresent: (event: MouseEvent) => void;
}) {
  const media = useMedia();
  const shown = photos.slice(0, STRIP_SIZE);
  const more = photos.length - shown.length;
  return (
    <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={`Fotos von ${placeName}`}>
      {shown.map((photo, i) => {
        const rest = i === shown.length - 1 && more > 0;
        return (
          <li key={photo.id}>
            {/* Opens the presentation at this photo: the full-screen viewer with keys and swipes. */}
            <Link
              to={{ search: photoHref(photo) }}
              onClick={onPresent}
              aria-label={rest ? `Alle ${photos.length} Fotos ansehen` : `Foto ${i + 1} von ${photos.length} ansehen`}
              className="relative block h-16 w-16 overflow-hidden rounded-lg bg-gray-100 sm:h-20 sm:w-20"
            >
              <OwnThumbnail src={media.ownPhoto(photo, 'thumbnail')} />
              {rest && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-sm font-bold text-white">
                  +{more}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function PlaceEntry({
  item,
  color,
  number,
  photos,
  showPhotos,
  photoHref,
  onPresent,
}: {
  item: Item & { place: NonNullable<Item['place']> };
  color: string;
  number: number | null;
  photos: PresentedPhoto[];
  showPhotos: boolean;
  photoHref: (photo: PresentedPhoto) => string;
  onPresent: (event: MouseEvent) => void;
}) {
  const media = useMedia();
  const { place } = item;
  const time = timeLabel(item);
  return (
    <li className="flex gap-3">
      <Marker color={color} number={number} />
      <article className="min-w-0 flex-1 rounded-xl bg-white p-3 shadow-card sm:p-4">
        <div className="flex gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-bold leading-snug">
              {number !== null && <span className="sr-only">{number}. </span>}
              {place.name}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
              {time && (
                <span className="rounded-full bg-gray-100 px-2 py-0.5 font-semibold text-ink">
                  <span className="sr-only">Uhrzeit: </span>
                  {time}
                </span>
              )}
              {place.category && <span>{place.category}</span>}
              {place.rating !== null && (
                <span className="inline-flex items-center gap-0.5">
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" aria-hidden />
                  <span className="sr-only">Bewertung </span>
                  {formatRating(place.rating)}
                  {place.ratingCount !== null && (
                    <span className="text-ink-soft">
                      ({formatCount(place.ratingCount)}
                      <span className="sr-only"> Bewertungen</span>)
                    </span>
                  )}
                </span>
              )}
            </div>
            {place.address && (
              <p className="mt-1.5 flex gap-1.5 text-sm text-ink-muted">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span className="sr-only">Adresse: </span>
                <span>{place.address}</span>
              </p>
            )}
            {item.notes.trim() && (
              <p className="mt-2 flex gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-sm text-ink">
                <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
                <span className="sr-only">Notiz: </span>
                <span className="min-w-0 whitespace-pre-line break-words">{item.notes}</span>
              </p>
            )}
            {place.googleMapsUri && (
              <a
                href={place.googleMapsUri}
                target="_blank"
                rel="noreferrer noopener"
                className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline"
              >
                In Google Maps öffnen <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            )}
          </div>
          {showPhotos && place.photoName && (
            <PlacePhoto
              photoName={place.photoName}
              alt={`${place.name} (Foto von Google)`}
              width={GOOGLE_WIDTH}
              url={media.googlePhoto}
              className="h-20 w-20 shrink-0 rounded-lg sm:h-24 sm:w-24"
            />
          )}
        </div>
        {showPhotos && photos.length > 0 && (
          <PhotoStrip placeName={place.name} photos={photos} photoHref={photoHref} onPresent={onPresent} />
        )}
      </article>
    </li>
  );
}

/**
 * The whole itinerary behind a public link, read-only: every day with its places (numbered as in the
 * planner) and times, then the lists. Shows what the link shares and nothing else; pictures (Google's
 * and the own ones) can be switched off for a compact plan.
 */
export function SharedPlan({
  trip,
  library,
  showPhotos,
  onShowPhotosChange,
  presentationHref,
  onPresent,
}: {
  trip: PresentedTrip;
  /** The trip's own photos can be shown. */
  library: boolean;
  showPhotos: boolean;
  onShowPhotosChange: (value: boolean) => void;
  /** Search string of the presentation, optionally at one of its slides. */
  presentationHref: (slide?: string) => string;
  /** Called by a click that switches to the presentation (or opens it in a new tab). */
  onPresent: (event: MouseEvent) => void;
}) {
  const media = useMedia();
  useEffect(() => {
    const previous = document.title;
    document.title = `${trip.title} – Reiseplan`;
    return () => {
      document.title = previous;
    };
  }, [trip.title]);

  const photos = library ? shownPhotos(trip.photos) : [];
  const photosByItem = new Map<string, PresentedPhoto[]>();
  for (const photo of photos) photosByItem.set(photo.itemId, [...(photosByItem.get(photo.itemId) ?? []), photo]);
  const days = trip.sections.filter((s) => s.type === 'day');
  const stages = tripStages(trip.sections);
  const lists = trip.sections.filter((s) => s.type === 'list' && s.items.some((i) => i.place));
  const placeCount = trip.sections.reduce((n, s) => n + s.items.filter((i) => i.place).length, 0);
  const hasPictures = photos.length > 0 || !!trip.cover || trip.sections.some((s) => s.items.some((i) => i.place?.photoName));
  const photoHref = (photo: PresentedPhoto) => presentationHref(`photo:${photo.id}`);

  const places = (section: Section, numbered: boolean) => {
    const color = sectionColor(trip, section);
    let number = 0;
    return (
      <ol className="mt-3 space-y-2.5">
        {section.items.map((item) => {
          if (!item.place) return null;
          number++;
          return (
            <PlaceEntry
              key={item.id}
              item={item as Item & { place: NonNullable<Item['place']> }}
              color={color}
              number={numbered ? number : null}
              photos={photosByItem.get(item.id) ?? []}
              showPhotos={showPhotos}
              photoHref={photoHref}
              onPresent={onPresent}
            />
          );
        })}
      </ol>
    );
  };

  // One row on phones too (icons only, a short switch label), so the day headings land below it.
  const tab = 'inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-semibold sm:px-3.5';
  const wide = 'sr-only sm:not-sr-only';
  return (
    <div className="min-h-full bg-canvas text-ink">
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-2.5 sm:gap-4">
          <p className="min-w-0 flex-1 truncate text-sm font-bold" aria-hidden>
            {trip.title}
          </p>
          <nav aria-label="Ansicht" className="shrink-0">
            <ul className="flex rounded-full bg-gray-100 p-0.5">
              <li>
                <span aria-current="page" title="Plan" className={clsx(tab, 'bg-white text-ink shadow-card')}>
                  <CalendarDays className="h-4 w-4" aria-hidden /> <span className={wide}>Plan</span>
                </span>
              </li>
              <li>
                <Link
                  to={{ search: presentationHref() }}
                  onClick={onPresent}
                  title="Präsentation"
                  className={clsx(tab, 'text-ink-muted hover:text-ink')}
                >
                  <Play className="h-4 w-4" aria-hidden /> <span className={wide}>Präsentation</span>
                </Link>
              </li>
            </ul>
          </nav>
          {hasPictures && (
            <label
              title="Gilt für den Plan; die Präsentation zeigt ihre Fotos immer."
              className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-sm font-semibold text-ink-muted"
            >
              <input
                type="checkbox"
                role="switch"
                checked={showPhotos}
                onChange={(e) => onShowPhotosChange(e.target.checked)}
                className="peer sr-only"
              />
              <span
                aria-hidden
                className="relative h-5 w-9 rounded-full bg-gray-300 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow-card after:transition-transform peer-checked:bg-brand-500 peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-400 peer-focus-visible:ring-offset-1"
              />
              <span>
                Fotos<span className={wide}> anzeigen</span>
              </span>
            </label>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-3xl pb-12">
        <div className="relative">
          {showPhotos && trip.cover ? (
            <>
              <CoverImage
                src={media.cover(trip.cover, COVER_WIDTH)}
                position={trip.cover.position}
                alt=""
                className="h-44 w-full sm:h-56 sm:rounded-b-2xl"
              />
              <CoverCredit cover={trip.cover} className="absolute left-3 top-3" />
            </>
          ) : (
            <div className="h-16 sm:h-20" />
          )}
          <div className="relative -mt-12 px-4 sm:px-6">
            <div className="rounded-2xl bg-white p-5 shadow-pop">
              <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{trip.title}</h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-muted">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CalendarDays className="h-4 w-4" aria-hidden />
                  {formatDateRange(trip.startDate, trip.endDate)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-4 w-4" aria-hidden />
                  {trip.destination.name} · {plural(placeCount, 'Ort', 'Orte')}
                </span>
                {photos.length > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <Images className="h-4 w-4" aria-hidden />
                    {plural(photos.length, 'Foto', 'Fotos')}
                  </span>
                )}
              </p>
            </div>
          </div>
        </div>

        {days.length > 1 && placeCount > 0 && (
          <nav aria-label="Tage" className="mt-5 px-4 sm:px-6">
            <ul className="scrollbar-thin -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {days.map((day) => {
                const stage = stages.find((s) => s.id === day.id);
                return (
                  <Fragment key={day.id}>
                    {/* Each stage's name before its days. */}
                    {stage && (
                      <li className="flex shrink-0 items-center pl-1.5">
                        <a
                          href={`#etappe-${stage.id}`}
                          className="max-w-[10rem] truncate text-[11px] font-bold uppercase tracking-wide text-ink-muted hover:text-ink"
                        >
                          {stage.title}
                        </a>
                      </li>
                    )}
                    <li className="shrink-0">
                      <a
                        href={`#${dayAnchor(day)}`}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold shadow-card hover:bg-gray-50"
                      >
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: sectionColor(trip, day) }} aria-hidden />
                        Tag {dayIndex(trip, day) + 1}
                        {day.date && <span className="font-normal text-ink-muted">{formatDayShort(day.date)}</span>}
                      </a>
                    </li>
                  </Fragment>
                );
              })}
            </ul>
          </nav>
        )}

        {/* Without any place, one sentence instead of "Keine Orte geplant." for every day. */}
        {placeCount === 0 ? (
          <p className="mt-8 px-4 text-center text-ink-muted sm:px-6">Die Reise hat noch keine Orte.</p>
        ) : (
          <div className="mt-6 space-y-8 px-4 sm:px-6">
            {days.map((day) => {
              const n = dayIndex(trip, day) + 1;
              const headingId = `${dayAnchor(day)}-titel`;
              const stage = stages.find((s) => s.id === day.id);
              // The days of a stage are headed below it.
              const DayHeading = stageOfDay(stages, day.id) ? 'h3' : 'h2';
              return (
                <Fragment key={day.id}>
                  {stage && (
                    <div id={`etappe-${stage.id}`} className="scroll-mt-20 border-b-2 border-ink pb-2">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-ink-soft">Etappe</p>
                      <h2 className="text-2xl font-extrabold">{stage.title}</h2>
                      <p className="mt-0.5 text-sm text-ink-muted">{stageSummary(stage)}</p>
                    </div>
                  )}
                  <section id={dayAnchor(day)} aria-labelledby={headingId} className="scroll-mt-20">
                    <DayHeading id={headingId} className="flex items-center gap-2 text-xl font-extrabold">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: sectionColor(trip, day) }}
                        aria-hidden
                      />
                      <span>
                        Tag {n}
                        {day.date && <span className="font-semibold text-ink-muted"> · {formatDayHeader(day.date)}</span>}
                      </span>
                    </DayHeading>
                    {day.subtitle && <p className="mt-0.5 pl-5 text-sm font-semibold text-ink-muted">{day.subtitle}</p>}
                    {day.items.some((i) => i.place) ? (
                      places(day, true)
                    ) : (
                      <p className="mt-2 pl-5 text-sm text-ink-muted">Keine Orte geplant.</p>
                    )}
                  </section>
                </Fragment>
              );
            })}

            {lists.map((list) => {
              const headingId = `liste-${list.id}-titel`;
              return (
                <section key={list.id} aria-labelledby={headingId}>
                  <h2 id={headingId} className="flex items-center gap-2 text-xl font-extrabold">
                    <span
                      className="h-3 w-3 shrink-0 rounded-full"
                      style={{ backgroundColor: sectionColor(trip, list) }}
                      aria-hidden
                    />
                    {list.title || 'Liste'}
                  </h2>
                  {places(list, false)}
                </section>
              );
            })}
          </div>
        )}
      </main>

      <footer className="border-t border-gray-200 px-4 py-6 text-center text-xs text-ink-muted">
        Nur zum Ansehen – geteilt aus itinera.
        {placeCount > 0 && ' Infos und Fotos der Orte: Google Maps.'}
      </footer>
    </div>
  );
}
