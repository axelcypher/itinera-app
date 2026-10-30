import { DEFAULT_COVER_POSITION, type CoverKind, type PlacePhoto, type TripCover } from '@itinera/shared';
import type { Db } from '../db/database';
import type { PlacesService } from '../places/service';
import { StoreError } from './errors';
import { toCover, type TripRow } from './mappers';

/** What the trips table holds about a cover; `ref` is the Immich asset id or the storage key of an upload. */
export interface StoredCover {
  kind: CoverKind;
  /** The Google photo; kept with the other kinds as the one to fall back to. */
  photoName: string | null;
  credit: PlacePhoto['attributions'];
  ref: string | null;
  type: string | null;
  /** As the API shows it. */
  cover: TripCover | null;
}

export type NewCover =
  | { kind: 'google'; photoName: string | null; credit: PlacePhoto['attributions'] }
  | { kind: 'immich'; assetId: string }
  | { kind: 'upload'; storageKey: string; type: string };

/** The trip's cover picture (columns of the trips table, see migration 13). */
export class TripCovers {
  constructor(private readonly db: Db) {}

  /** With `ownerId`, only a trip of that user. */
  find(tripId: string, ownerId?: string): StoredCover | undefined {
    const row = (
      ownerId === undefined
        ? this.db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId)
        : this.db.prepare('SELECT * FROM trips WHERE id = ? AND owner_id = ?').get(tripId, ownerId)
    ) as TripRow | undefined;
    if (!row) return undefined;
    return {
      kind: row.cover_kind,
      photoName: row.cover_photo_name,
      credit: row.cover_credit ? (JSON.parse(row.cover_credit) as PlacePhoto['attributions']) : [],
      ref: row.cover_ref,
      type: row.cover_type,
      cover: toCover(row),
    };
  }

  /**
   * Replaces the cover and starts at the middle of the picture again. Returns the storage key of an
   * uploaded cover it replaced, whose file the caller removes once this has been committed.
   */
  replace(
    tripId: string,
    cover: NewCover,
    position = DEFAULT_COVER_POSITION,
    /** Replaces only a cover this accepts (checked in the same transaction); otherwise nothing changes. */
    onlyIf?: (current: StoredCover) => boolean,
  ): string | null {
    return this.db.transaction(() => {
      const previous = this.find(tripId);
      if (!previous) throw new StoreError('not_found', 'Reise nicht gefunden');
      if (onlyIf && !onlyIf(previous)) return null;
      const google = cover.kind === 'google';
      this.db
        .prepare(
          `UPDATE trips SET cover_kind = ?, cover_ref = ?, cover_type = ?, cover_position = ?,
             cover_photo_name = CASE WHEN ? THEN ? ELSE cover_photo_name END,
             cover_credit = CASE WHEN ? THEN ? ELSE cover_credit END
           WHERE id = ?`,
        )
        .run(
          cover.kind,
          cover.kind === 'immich' ? cover.assetId : cover.kind === 'upload' ? cover.storageKey : null,
          cover.kind === 'upload' ? cover.type : null,
          position,
          google ? 1 : 0,
          google ? cover.photoName : null,
          google ? 1 : 0,
          google ? JSON.stringify(cover.credit) : null,
          tripId,
        );
      return previous.kind === 'upload' && previous.ref !== (cover.kind === 'upload' ? cover.storageKey : null)
        ? previous.ref
        : null;
    })();
  }

  /**
   * Back to the destination's own Google photo, as when the trip was created. Looked up in the
   * (cached) details; when Google cannot answer, the Google photo the trip had before stays. With
   * `immichRef`, only while that Immich photo is still the cover: one chosen meanwhile stays.
   */
  async resetToDestination(tripId: string, places: PlacesService, immichRef?: string): Promise<string | null> {
    const row = this.db.prepare('SELECT destination_place_id AS placeId FROM trips WHERE id = ?').get(tripId) as
      { placeId: string | null } | undefined;
    if (!row) throw new StoreError('not_found', 'Reise nicht gefunden');
    let cover: NewCover | null = null;
    if (row.placeId) {
      try {
        const destination = await places.details(row.placeId, undefined, 'snapshot');
        const photoName = destination?.photoName ?? null;
        const credit = destination?.photos.find((p) => p.name === photoName)?.attributions ?? [];
        cover = { kind: 'google', photoName, credit };
      } catch {
        // Google unavailable: keep the stored photo name below.
      }
    }
    const kept = this.find(tripId);
    if (!kept) throw new StoreError('not_found', 'Reise nicht gefunden');
    const onlyIf =
      immichRef === undefined ? undefined : (current: StoredCover) => current.kind === 'immich' && current.ref === immichRef;
    return this.replace(tripId, cover ?? { kind: 'google', photoName: kept.photoName, credit: kept.credit }, undefined, onlyIf);
  }

  setPosition(tripId: string, position: number): void {
    this.db.prepare('UPDATE trips SET cover_position = ? WHERE id = ?').run(position, tripId);
  }
}
