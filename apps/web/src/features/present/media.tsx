import { createContext, useContext } from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import type { PlaceDetails, PresentedPhoto } from '@itinera/shared';
import { api, libraryPhotoUrl, photoUrl, publicUrls } from '../../lib/api';
import { keys } from '../../lib/queries';

/**
 * Where the presentation gets its pictures and Google details: through the signed-in API in the
 * app, through the link's own proxies (limited to the shared trip) on a public link.
 */
export interface PresentationMedia {
  /** A public link: viewers cannot edit the trip and have no planner to go back to. */
  readOnly: boolean;
  ownPhoto: (photo: PresentedPhoto, size: 'thumbnail' | 'preview') => string;
  googlePhoto: (photoName: string, width: number) => string;
  detailsKey: (placeId: string) => QueryKey;
  details: (placeId: string) => Promise<PlaceDetails>;
}

export const signedInMedia: PresentationMedia = {
  readOnly: false,
  ownPhoto: (photo, size) => libraryPhotoUrl(photo.assetId, size),
  googlePhoto: photoUrl,
  // Shared with the planner's cards: what was looked up there is not looked up again.
  detailsKey: keys.place,
  details: api.placeDetails,
};

export function publicMedia(token: string): PresentationMedia {
  const urls = publicUrls(token);
  return {
    readOnly: true,
    ownPhoto: (photo, size) => urls.photo(photo.id, size),
    googlePhoto: urls.placePhoto,
    detailsKey: (placeId) => ['public-place', token, placeId],
    details: (placeId) => api.publicPlaceDetails(token, placeId),
  };
}

const MediaContext = createContext<PresentationMedia>(signedInMedia);
export const MediaProvider = MediaContext.Provider;
export const useMedia = () => useContext(MediaContext);

export const DETAILS_STALE_MS = 60 * 60 * 1000;

export function useStationDetails(placeId: string | null) {
  const media = useMedia();
  return useQuery({
    queryKey: media.detailsKey(placeId ?? ''),
    queryFn: () => media.details(placeId!),
    enabled: !!placeId,
    staleTime: DETAILS_STALE_MS,
  });
}
