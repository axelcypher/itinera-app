import { MAX_TRIP_PHOTOS, type PhotoAlbum, type PhotoAsset } from '@itinera/shared';

export type ThumbnailSize = 'thumbnail' | 'preview';

export interface Thumbnail {
  data: Buffer;
  contentType: string;
}

/** The photo library the trip photos come from: Immich in production, a fake in tests. */
export interface PhotoLibrary {
  /** Own albums and those shared with the key's user. */
  albums(): Promise<PhotoAlbum[]>;
  /** The album's photos (no videos), oldest first; null when there is no such album. */
  albumPhotos(albumId: string): Promise<PhotoAsset[] | null>;
  /** A JPEG/WebP rendition of the photo; null when there is no such photo. */
  thumbnail(assetId: string, size: ThumbnailSize): Promise<Thumbnail | null>;
}

/** `message` is safe to show to users; `upstreamDetail` is Immich's own text, for logs only. */
export class PhotoLibraryError extends Error {
  constructor(
    message: string,
    readonly upstreamStatus?: number,
    readonly upstreamDetail?: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 20_000;
const SEARCH_PAGE_SIZE = 1000;

interface ImmichAsset {
  id: string;
  type?: string;
  originalFileName?: string;
  /** The camera's local wall-clock time, written as if it were UTC. */
  localDateTime?: string;
  isTrashed?: boolean;
  exifInfo?: { latitude?: number | null; longitude?: number | null } | null;
}

interface ImmichAlbum {
  id: string;
  albumName: string;
  assetCount: number;
  startDate?: string | null;
  endDate?: string | null;
  albumThumbnailAssetId?: string | null;
  shared?: boolean;
  assets?: ImmichAsset[];
}

function upstreamMessage(status: number): string {
  if (status === 401 || status === 403) {
    return 'Immich hat die Anfrage abgelehnt – API-Schlüssel und Berechtigungen (album.read, asset.read, asset.view) prüfen';
  }
  return 'Immich konnte die Anfrage nicht beantworten';
}

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A coordinate pair as Immich stores it; 0/0 is what some cameras write when they have no fix. */
function location(exif: ImmichAsset['exifInfo']): { lat: number; lng: number } | null {
  const lat = exif?.latitude;
  const lng = exif?.longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

export function mapImmichAsset(asset: ImmichAsset): PhotoAsset {
  const at = location(asset.exifInfo);
  return {
    id: asset.id,
    fileName: asset.originalFileName ?? '',
    takenAt: asset.localDateTime && LOCAL_TIME.test(asset.localDateTime) ? asset.localDateTime.slice(0, 16) : null,
    lat: at?.lat ?? null,
    lng: at?.lng ?? null,
  };
}

export function mapImmichAlbum(album: ImmichAlbum): PhotoAlbum {
  return {
    id: album.id,
    name: album.albumName,
    assetCount: album.assetCount,
    startDate: album.startDate?.slice(0, 10) ?? null,
    endDate: album.endDate?.slice(0, 10) ?? null,
    coverAssetId: album.albumThumbnailAssetId ?? null,
    shared: album.shared ?? false,
  };
}

const byTakenAt = (a: PhotoAsset, b: PhotoAsset) => (a.takenAt ?? '').localeCompare(b.takenAt ?? '') || a.id.localeCompare(b.id);

export class ImmichLibrary implements PhotoLibrary {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /** The response, or null for 400/404 (Immich answers 400 for ids it does not know or the key may not see). */
  private async call(path: string, init: RequestInit = {}): Promise<Response | null> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/api${path}`, {
        ...init,
        headers: { 'x-api-key': this.apiKey, Accept: 'application/json', ...init.headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new PhotoLibraryError('Immich ist nicht erreichbar', undefined, String(error));
    }
    if (response.status === 400 || response.status === 404) return null;
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300);
      throw new PhotoLibraryError(upstreamMessage(response.status), response.status, detail);
    }
    return response;
  }

  private async json<T>(path: string, init?: RequestInit): Promise<T | null> {
    const response = await this.call(path, init);
    if (!response) return null;
    try {
      return (await response.json()) as T;
    } catch (error) {
      throw new PhotoLibraryError('Immich hat eine unlesbare Antwort geschickt', response.status, String(error));
    }
  }

  async albums(): Promise<PhotoAlbum[]> {
    // Without `shared`, Immich lists only the user's own albums; trips often end up in a companion's shared one.
    const [owned, shared] = await Promise.all([
      this.json<ImmichAlbum[]>('/albums'),
      this.json<ImmichAlbum[]>('/albums?shared=true'),
    ]);
    // An album can be in both lists; the owner's copy wins.
    const byId = new Map([...(shared ?? []), ...(owned ?? [])].map((album) => [album.id, album]));
    return [...byId.values()].map(mapImmichAlbum);
  }

  async albumPhotos(albumId: string): Promise<PhotoAsset[] | null> {
    const album = await this.json<ImmichAlbum>(`/albums/${encodeURIComponent(albumId)}?withoutAssets=false`);
    if (!album) return null;
    // Immich 2.0 lists the assets (with EXIF) in the album; should a later version leave them out, search by album.
    const assets = album.assets?.length || album.assetCount === 0 ? (album.assets ?? []) : await this.searchAlbum(albumId);
    return assets
      .filter((asset) => (asset.type ?? 'IMAGE') === 'IMAGE' && !asset.isTrashed)
      .map(mapImmichAsset)
      .sort(byTakenAt);
  }

  private async searchAlbum(albumId: string): Promise<ImmichAsset[]> {
    const assets: ImmichAsset[] = [];
    for (let page = 1; assets.length < MAX_TRIP_PHOTOS; page++) {
      const result = await this.json<{ assets: { items: ImmichAsset[]; nextPage: string | null } }>('/search/metadata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ albumIds: [albumId], type: 'IMAGE', withExif: true, size: SEARCH_PAGE_SIZE, page }),
      });
      assets.push(...(result?.assets.items ?? []));
      if (!result?.assets.nextPage) break;
    }
    return assets;
  }

  async thumbnail(assetId: string, size: ThumbnailSize): Promise<Thumbnail | null> {
    const response = await this.call(`/assets/${encodeURIComponent(assetId)}/thumbnail?size=${size}`, {
      headers: { Accept: 'image/*' },
    });
    if (!response) return null;
    const contentType = response.headers.get('content-type') ?? '';
    // Only images go back to the browser, whatever else an upstream might answer with.
    if (!/^image\/(jpeg|webp|png|avif)$/i.test(contentType.split(';')[0]!.trim())) {
      throw new PhotoLibraryError('Immich hat kein Bild geliefert', response.status, contentType);
    }
    return { data: Buffer.from(await response.arrayBuffer()), contentType: contentType.split(';')[0]!.trim() };
  }
}
