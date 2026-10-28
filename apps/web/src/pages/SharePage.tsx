import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { FullPageSpinner } from '../components/FullPageSpinner';
import { Logo } from '../components/Logo';
import { api, ApiError, errorMessage } from '../lib/api';
import { MediaProvider, publicMedia } from '../features/present/media';
import { Presentation } from './PresentPage';

/**
 * A trip's presentation behind its public link: read-only, no account needed. Everything it shows
 * comes from the link's own endpoints, which serve only the shared trip.
 */
export function SharePage() {
  const { token = '' } = useParams();
  const media = useMemo(() => publicMedia(token), [token]);
  const trip = useQuery({ queryKey: ['public-trip', token], queryFn: () => api.publicTrip(token), staleTime: 5 * 60 * 1000 });
  if (trip.isPending) return <FullPageSpinner />;
  if (trip.isError) {
    const gone = trip.error instanceof ApiError && trip.error.status === 404;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 bg-neutral-950 px-4 text-center text-white">
        <Logo className="text-white" />
        <p role="alert" className="max-w-md text-lg text-white/80">
          {gone
            ? 'Diesen Link gibt es nicht (mehr). Vielleicht wurde die Freigabe beendet oder durch einen neuen Link ersetzt.'
            : `Die Präsentation konnte nicht geladen werden: ${errorMessage(trip.error)}`}
        </p>
      </div>
    );
  }
  return (
    <MediaProvider value={media}>
      <Presentation trip={trip.data} library={trip.data.photos.length > 0} />
    </MediaProvider>
  );
}
