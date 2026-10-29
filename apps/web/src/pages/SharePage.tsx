import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Logo } from '../components/Logo';
import { api, ApiError, errorMessage } from '../lib/api';
import { readSetting, writeSetting } from '../lib/browser';
import { MediaProvider, publicMedia } from '../features/present/media';
import { SharedPlan } from '../features/share/SharedPlan';
import { Presentation } from './PresentPage';

/** `?ansicht=praesentation` shows the presentation; a link to one of its slides (`?s=…`) does too. */
const VIEW = 'ansicht';
const PRESENTATION = 'praesentation';
/** `?fotos=0` hides the plan's pictures; without it the viewer's last choice counts. */
const PHOTOS = 'fotos';
const PHOTOS_SETTING = 'itinera.share.photos';
/** The presentation's own parameters (slide, places without photos). */
const PRESENTATION_PARAMS = [VIEW, 's', 'alle'];

/**
 * A trip behind its public link: read-only, no account needed. Opens on the plan (every day with
 * its places); the presentation is one click away and leads back to it. Everything shown comes from
 * the link's own endpoints, which serve only the shared trip.
 */
export function SharePage() {
  const { token = '' } = useParams();
  const media = useMemo(() => publicMedia(token), [token]);
  const trip = useQuery({ queryKey: ['public-trip', token], queryFn: () => api.publicTrip(token), staleTime: 5 * 60 * 1000 });
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const presenting = params.get(VIEW) === PRESENTATION || params.has('s');

  const [storedPhotos, setStoredPhotos] = useState(() => readSetting(PHOTOS_SETTING));
  const photosParam = params.get(PHOTOS);
  const showPhotos = photosParam !== null ? photosParam !== '0' : storedPhotos !== '0';
  const setShowPhotos = useCallback(
    (value: boolean) => {
      const stored = value ? '1' : '0';
      writeSetting(PHOTOS_SETTING, stored);
      setStoredPhotos(stored);
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value) next.delete(PHOTOS);
          else next.set(PHOTOS, '0');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // The plan stays mounted under the presentation; coming back restores where the viewer was.
  const fromPlan = useRef(false);
  const planState = useRef<{ scrollY: number; focus: Element | null } | null>(null);
  const rememberPlan = useCallback((event: MouseEvent) => {
    // A new tab or window (Ctrl, Cmd, Shift, middle click) leaves this one on the plan.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    fromPlan.current = true;
    planState.current = { scrollY: window.scrollY, focus: document.activeElement };
  }, []);
  useEffect(() => {
    if (presenting) return;
    fromPlan.current = false;
    const saved = planState.current;
    planState.current = null;
    if (!saved) return;
    if (saved.scrollY) window.scrollTo(0, saved.scrollY);
    if (saved.focus instanceof HTMLElement) saved.focus.focus({ preventScroll: true });
  }, [presenting]);

  const presentationHref = useCallback(
    (slide?: string) => {
      const next = new URLSearchParams(params);
      for (const name of PRESENTATION_PARAMS) next.delete(name);
      next.set(VIEW, PRESENTATION);
      if (slide) next.set('s', slide);
      return `?${next}`;
    },
    [params],
  );
  const exitPresentation = useCallback(() => {
    // Opened from the plan: back in history, like the browser's own button. Opened by a link: replace it.
    if (fromPlan.current) {
      navigate(-1);
      return;
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const name of PRESENTATION_PARAMS) next.delete(name);
        return next;
      },
      { replace: true },
    );
  }, [navigate, setParams]);

  if (trip.isPending) return <FullPageSpinner />;
  if (trip.isError) {
    const gone = trip.error instanceof ApiError && trip.error.status === 404;
    return (
      <main className="flex h-full flex-col items-center justify-center gap-6 bg-canvas px-4 text-center">
        <Logo />
        <p role="alert" className="max-w-md text-lg text-ink-muted">
          {gone
            ? 'Diesen Link gibt es nicht (mehr). Vielleicht wurde die Freigabe beendet oder durch einen neuen Link ersetzt.'
            : `Die Reise konnte nicht geladen werden: ${errorMessage(trip.error)}`}
        </p>
      </main>
    );
  }
  const library = trip.data.photos.length > 0;
  return (
    <MediaProvider value={media}>
      <div hidden={presenting} className="h-full">
        <SharedPlan
          trip={trip.data}
          library={library}
          showPhotos={showPhotos}
          onShowPhotosChange={setShowPhotos}
          presentationHref={presentationHref}
          onPresent={rememberPlan}
        />
      </div>
      {presenting && <Presentation trip={trip.data} library={library} onExit={exitPresentation} exitLabel="Zum Plan" />}
    </MediaProvider>
  );
}
