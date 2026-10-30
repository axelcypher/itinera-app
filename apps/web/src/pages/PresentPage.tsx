import '@fontsource-variable/fraunces';
import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight, Maximize, Minimize, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import clsx from 'clsx';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { shownPhotos, type PresentedTrip, type TripDetail } from '@itinera/shared';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { ApiError } from '../lib/api';
import { useConfig, useTrip } from '../lib/queries';
import { DETAILS_STALE_MS, MediaProvider, signedInMedia, useMedia } from '../features/present/media';
import { DaySlide, EndSlide, ownCover, PhotoSlide, StationSlide, TitleSlide } from '../features/present/PresentSlides';
import { buildPresentation, chapterLabel, stationStep, type Presentation as Deck, type Slide } from '../features/present/slides';
import { NotFoundPage } from './NotFoundPage';

/** How long the slideshow stays on a photo, and on the other pages. */
const PHOTO_MS = 5000;
const PAGE_MS = 9000;
/** Controls fade out after this long without mouse, touch or keys (they come back on focus). */
const IDLE_MS = 3000;
const SWIPE_PX = 50;

/** Set by the planner's link, so leaving goes back in history instead of stacking another planner page. */
export interface PresentState {
  fromPlanner?: boolean;
}

/**
 * The trip as a presentation: title, then each day with its stations in the order they happened.
 * Every station has an overview (Google's details and photos, the plan's notes) followed by its own
 * Immich photos. ←/→ step through photos, ↑/↓ jump between stations.
 */
export function PresentPage() {
  const { tripId = '' } = useParams();
  const trip = useTrip(tripId);
  // Whether there is a photo library decides which slides exist; a link to a photo needs it first.
  const config = useConfig();
  if (trip.isPending || config.isPending) return <FullPageSpinner />;
  if (trip.isError && !trip.data) {
    const missing = trip.error instanceof ApiError && trip.error.status === 404;
    return <NotFoundPage message={missing ? 'Diese Reise gibt es nicht (mehr).' : 'Die Reise konnte nicht geladen werden.'} />;
  }
  return <SignedInPresentation trip={trip.data} />;
}

/** The owner's presentation: photos when the library is theirs, and a way back to the planner. */
function SignedInPresentation({ trip }: { trip: TripDetail }) {
  const navigate = useNavigate();
  const location = useLocation();
  const library = !!useConfig().data?.photos;
  // Read once: stepping through the slides replaces the history entry, and with it the state.
  const [fromPlanner] = useState(() => (location.state as PresentState | null)?.fromPlanner === true);
  const exit = useCallback(() => {
    if (fromPlanner) navigate(-1);
    else navigate(`/trips/${trip.id}`, { replace: true });
  }, [fromPlanner, navigate, trip.id]);
  const media = useMemo(() => signedInMedia(trip.id), [trip.id]);
  return (
    <MediaProvider value={media}>
      <Presentation trip={trip} library={library} onExit={exit} />
    </MediaProvider>
  );
}

const stationsLabel = (n: number) => (n === 1 ? '1 Station' : `${n} Stationen`);

function describe(trip: PresentedTrip, deck: Deck, slide: Slide): string {
  switch (slide.kind) {
    case 'title':
      return `${trip.title}, Titelseite`;
    case 'day':
      return `${chapterLabel(trip, slide.day)}, ${stationsLabel(slide.stations.length)}`;
    case 'station':
      return `Station ${slide.station + 1} von ${deck.stations.length}: ${deck.stations[slide.station]!.item.place.name}`;
    case 'photo': {
      const station = deck.stations[slide.station]!;
      return `${station.item.place.name}, Foto ${slide.photo + 1} von ${station.photos.length}`;
    }
    case 'end':
      return 'Ende der Präsentation';
  }
}

/** Checkboxes and buttons do not type: the presentation keys keep working while one of them has focus. */
const TEXT_INPUTS = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'date', 'time', 'datetime-local']);
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type)));

/** Whether ↑/↓ should scroll the focused panel (a long day, a station's info) instead of changing the station. */
function scrollsFirst(target: EventTarget | null, direction: 1 | -1): boolean {
  const panel = target instanceof HTMLElement ? target.closest<HTMLElement>('[data-scroll-y]') : null;
  if (!panel) return false;
  return direction === 1 ? panel.scrollTop + panel.clientHeight < panel.scrollHeight - 1 : panel.scrollTop > 0;
}

/**
 * The presentation itself, for the owner and for a public link alike. `library`: the trip's own
 * photos can be shown; `onExit` leaves it (to the planner, or to a public link's plan), and
 * `exitLabel` names where to.
 */
export function Presentation({
  trip,
  library,
  onExit,
  exitLabel = 'Zur Reise',
}: {
  trip: PresentedTrip;
  library: boolean;
  onExit?: () => void;
  exitLabel?: string;
}) {
  const queryClient = useQueryClient();
  const media = useMedia();
  // Without a library the thumbnails cannot load: present the places alone. Hidden photos are the owner's choice.
  const photos = useMemo(() => (library ? shownPhotos(trip.photos) : []), [library, trip.photos]);
  const [params, setParams] = useSearchParams();
  const withoutPhotos = photos.length === 0 || params.get('alle') === '1';
  const deck = useMemo(() => buildPresentation({ ...trip, photos }, { withoutPhotos }), [trip, photos, withoutPhotos]);
  const { slides, stations } = deck;
  const found = slides.findIndex((s) => s.key === params.get('s'));
  const index = found === -1 ? 0 : found;
  const slide = slides[index]!;
  const currentStation = 'station' in slide ? slide.station : null;
  // How far the progress bar is filled: up to the station shown, or the last one before a chapter page.
  const progress =
    slide.kind === 'end' ? stations.length - 1 : slide.kind === 'day' ? slide.stations[0]! - 1 : (currentStation ?? -1);

  const rootRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [idle, setIdle] = useState(false);

  const setParam = useCallback(
    (name: string, value: string | null) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value === null) next.delete(name);
          else next.set(name, value);
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const go = useCallback(
    (to: number) => setParam('s', slides[Math.max(0, Math.min(slides.length - 1, to))]!.key),
    [setParam, slides],
  );
  const step = useCallback((by: 1 | -1) => go(index + by), [go, index]);
  const jump = useCallback((by: 1 | -1) => go(stationStep(slides, index, by)), [go, slides, index]);
  const goToPhoto = (station: number, photo: number) =>
    go(slides.findIndex((s) => s.kind === 'photo' && s.station === station && s.photo === photo));
  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    onExit?.();
  }, [onExit]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void rootRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = `${trip.title} – Präsentation`;
    return () => {
      document.title = previous;
    };
  }, [trip.title]);

  // A swipe down would otherwise trigger pull-to-refresh (and reload the page) on mobile browsers.
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overscrollBehavior;
    root.style.overscrollBehavior = 'none';
    return () => {
      root.style.overscrollBehavior = previous;
    };
  }, []);

  // Keys of a presenter remote (PageUp/PageDown) work like ←/→.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || isTyping(event.target)) return;
      const onButton = event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement;
      const station = (direction: 1 | -1) => () => {
        if (!scrollsFirst(event.target, direction)) jump(direction);
        else return 'scroll';
      };
      const actions: Record<string, () => void | 'scroll'> = {
        ArrowRight: () => step(1),
        PageDown: () => step(1),
        ArrowLeft: () => step(-1),
        PageUp: () => step(-1),
        ArrowDown: station(1),
        ArrowUp: station(-1),
        Home: () => go(0),
        End: () => go(slides.length - 1),
        f: toggleFullscreen,
        F: toggleFullscreen,
        p: () => setPlaying((v) => !v),
        P: () => setPlaying((v) => !v),
        // The browser leaves full screen by itself on Escape; only outside of it does Escape end the show.
        Escape: () => {
          if (!document.fullscreenElement && onExit) exit();
        },
      };
      // Space activates a focused button or checkbox; elsewhere it steps on.
      if (event.key === ' ' && !onButton && !(event.target instanceof HTMLInputElement)) {
        actions[' '] = () => step(event.shiftKey ? -1 : 1);
      }
      const action = actions[event.key];
      if (!action) return;
      if (action() !== 'scroll') event.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step, jump, go, slides.length, toggleFullscreen, exit, onExit]);

  // The slideshow runs until the end; stepping by hand restarts the wait.
  useEffect(() => {
    if (!playing) return;
    if (index === slides.length - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => step(1), slide.kind === 'photo' ? PHOTO_MS : PAGE_MS);
    return () => clearTimeout(timer);
  }, [playing, index, slides.length, slide.kind, step]);

  const idleTimer = useRef<ReturnType<typeof setTimeout>>();
  const wake = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), IDLE_MS);
  }, []);
  useEffect(() => {
    wake();
    const events = ['mousemove', 'pointerdown', 'keydown'] as const;
    events.forEach((e) => document.addEventListener(e, wake));
    return () => {
      events.forEach((e) => document.removeEventListener(e, wake));
      clearTimeout(idleTimer.current);
    };
  }, [wake]);

  // The focused control may belong to the slide that just went away: keep focus in the presentation.
  useEffect(() => {
    if (!rootRef.current?.contains(document.activeElement)) rootRef.current?.focus({ preventScroll: true });
  }, [slide.key]);

  // The next two slides: their pictures and Google details load ahead, so stepping on does not wait.
  useEffect(() => {
    for (const next of slides.slice(index + 1, index + 3)) {
      if (next.kind === 'photo') {
        new Image().src = media.ownPhoto(deck.stations[next.station]!.photos[next.photo]!, 'preview');
      } else if (next.kind === 'station') {
        const station = deck.stations[next.station]!;
        const cover = ownCover(media, station);
        if (cover) new Image().src = cover;
        const placeId = station.item.place.placeId;
        if (placeId) {
          void queryClient.prefetchQuery({
            queryKey: media.detailsKey(placeId),
            queryFn: () => media.details(placeId),
            staleTime: DETAILS_STALE_MS,
          });
        }
      }
    }
  }, [deck, slides, index, queryClient, media]);

  // Swipes: sideways through the photos, up and down between stations; not where a strip or panel scrolls itself.
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    touchStart.current = touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchEnd = (event: TouchEvent) => {
    const start = touchStart.current;
    const touch = event.changedTouches[0];
    touchStart.current = null;
    if (!start || !touch) return;
    const target = event.target as HTMLElement;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > Math.abs(dy)) {
      if (Math.abs(dx) > SWIPE_PX && !target.closest('[data-scroll-x]')) step(dx < 0 ? 1 : -1);
    } else if (Math.abs(dy) > SWIPE_PX && !target.closest('[data-scroll-y]')) {
      jump(dy < 0 ? 1 : -1);
    }
  };

  const station = currentStation !== null ? stations[currentStation]! : null;
  const photoCount = stations.reduce((n, s) => n + s.photos.length, 0);
  const chrome = clsx(
    'transition-opacity duration-500 focus-within:pointer-events-auto focus-within:opacity-100',
    idle && (fullscreen ? 'pointer-events-none opacity-0' : 'opacity-30'),
  );
  const control =
    'inline-flex h-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold text-white/90 hover:bg-white/15 disabled:opacity-30 disabled:hover:bg-transparent';

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={clsx(
        'fixed inset-0 overflow-hidden overscroll-none bg-neutral-950 text-white outline-none',
        idle && 'cursor-none',
      )}
      role="region"
      aria-roledescription="Präsentation"
      aria-label={trip.title}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <main key={slide.key} className="absolute inset-0">
        {slide.kind === 'title' && (
          <TitleSlide
            trip={trip}
            deck={deck}
            photoCount={photoCount}
            library={library}
            canExit={!!onExit}
            withoutPhotos={withoutPhotos}
            onToggleWithoutPhotos={(value) => setParam('alle', value ? '1' : null)}
            onStart={() => step(1)}
          />
        )}
        {slide.kind === 'day' && <DaySlide trip={trip} slide={slide} deck={deck} />}
        {slide.kind === 'station' && (
          <StationSlide trip={trip} station={stations[slide.station]!} onOpenPhoto={(p) => goToPhoto(slide.station, p)} />
        )}
        {slide.kind === 'photo' && (
          <PhotoSlide
            trip={trip}
            station={stations[slide.station]!}
            photo={slide.photo}
            onOpenPhoto={(p) => goToPhoto(slide.station, p)}
          />
        )}
        {slide.kind === 'end' && (
          <EndSlide
            trip={trip}
            deck={deck}
            photoCount={photoCount}
            onRestart={() => go(0)}
            onExit={onExit ? exit : undefined}
            exitLabel={exitLabel}
          />
        )}
      </main>

      <p className="sr-only" aria-live="polite">
        {describe(trip, deck, slide)}
      </p>

      <header
        className={clsx(
          'absolute inset-x-0 top-0 flex items-center justify-between gap-3 bg-gradient-to-b from-black/70 to-transparent px-3 py-3 sm:px-6',
          chrome,
        )}
      >
        {onExit ? (
          <button onClick={exit} className={control} aria-label="Präsentation beenden">
            <X className="h-5 w-5" aria-hidden />
            <span className="hidden sm:inline" aria-hidden>
              Beenden
            </span>
          </button>
        ) : (
          <span className="w-11" aria-hidden />
        )}
        <p className="truncate text-sm font-semibold text-white/80">{trip.title}</p>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setPlaying((v) => !v)}
            className={control}
            aria-label={playing ? 'Diashow anhalten' : 'Diashow starten'}
            aria-pressed={playing}
            disabled={stations.length === 0}
          >
            {playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="h-5 w-5" aria-hidden />}
          </button>
          {document.fullscreenEnabled && (
            <button onClick={toggleFullscreen} className={control} aria-label={fullscreen ? 'Vollbild beenden' : 'Vollbild'}>
              {fullscreen ? <Minimize className="h-5 w-5" aria-hidden /> : <Maximize className="h-5 w-5" aria-hidden />}
            </button>
          )}
        </div>
      </header>

      {stations.length > 0 && (
        <nav
          aria-label="Präsentation steuern"
          className={clsx(
            'absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-4 pt-10 sm:px-6',
            chrome,
          )}
        >
          <ol className="flex gap-1" aria-label="Stationen">
            {stations.map((s, i) => (
              <li key={s.item.id} className="flex-1">
                <button
                  onClick={() => go(slides.findIndex((x) => x.kind === 'station' && x.station === i))}
                  aria-label={`Station ${i + 1}: ${s.item.place.name}`}
                  aria-current={i === currentStation ? 'step' : undefined}
                  title={s.item.place.name}
                  className="group block w-full py-2"
                >
                  <span
                    className={clsx('block h-1.5 rounded-full transition-all group-hover:h-2.5', i > progress && 'bg-white/25')}
                    style={i <= progress ? { backgroundColor: s.color } : undefined}
                  />
                </button>
              </li>
            ))}
          </ol>
          <div className="mt-1 flex items-center justify-between gap-2">
            <div className="flex items-center">
              <button onClick={() => jump(-1)} disabled={index === 0} className={control} aria-label="Vorherige Station">
                <SkipBack className="h-5 w-5" aria-hidden />
                <span className="hidden md:inline" aria-hidden>
                  Station
                </span>
              </button>
              <button onClick={() => step(-1)} disabled={index === 0} className={control} aria-label="Zurück">
                <ChevronLeft className="h-6 w-6" aria-hidden />
              </button>
            </div>
            <p className="min-w-0 truncate text-center text-sm text-white/80" aria-hidden>
              {station ? (
                <>
                  <span className="font-semibold text-white">
                    Station {currentStation! + 1}/{stations.length}
                  </span>
                  {slide.kind === 'photo' && ` · Foto ${slide.photo + 1}/${station.photos.length}`}
                  {slide.kind === 'station' && station.photos.length > 0 && ` · ${station.photos.length} Fotos`}
                </>
              ) : slide.kind === 'day' ? (
                chapterLabel(trip, slide.day)
              ) : slide.kind === 'end' ? (
                'Ende'
              ) : (
                'Titel'
              )}
            </p>
            <div className="flex items-center">
              <button onClick={() => step(1)} disabled={index === slides.length - 1} className={control} aria-label="Weiter">
                <ChevronRight className="h-6 w-6" aria-hidden />
              </button>
              <button
                onClick={() => jump(1)}
                disabled={index === slides.length - 1}
                className={control}
                aria-label="Nächste Station"
              >
                <span className="hidden md:inline" aria-hidden>
                  Station
                </span>
                <SkipForward className="h-5 w-5" aria-hidden />
              </button>
            </div>
          </div>
        </nav>
      )}
    </div>
  );
}
