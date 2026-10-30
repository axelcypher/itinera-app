import { DEFAULT_COVER_POSITION, type CoverKind } from '@itinera/shared';
import type { Db } from '../db/database';
import { StoreError } from './errors';

/** What the trips table holds about a cover; `ref` is the Immich asset id or the storage key of an upload. */
export interface StoredCover {
  kind: CoverKind;
  photoName: string | null;
  ref: string | null;
  type: string | null;
}

export type NewCover =
  | { kind: 'google'; photoName: string | null }
  | { kind: 'immich'; assetId: string }
  | { kind: 'upload'; storageKey: string; type: string };

/** The trip's cover picture (columns of the trips table, see migration 13). */
export class TripCovers {
  constructor(private readonly db: Db) {}

  find(tripId: string): StoredCover | undefined {
    return this.db
      .prepare(
        'SELECT cover_kind AS kind, cover_photo_name AS photoName, cover_ref AS ref, cover_type AS type FROM trips WHERE id = ?',
      )
      .get(tripId) as StoredCover | undefined;
  }

  /**
   * Replaces the cover and starts at the middle of the picture again. Returns the storage key of an
   * uploaded cover it replaced, whose file the caller removes once this has been committed.
   */
  replace(tripId: string, cover: NewCover, position = DEFAULT_COVER_POSITION): string | null {
    return this.db.transaction(() => {
      const previous = this.find(tripId);
      if (!previous) throw new StoreError('not_found', 'Reise nicht gefunden');
      this.db
        .prepare(
          `UPDATE trips SET cover_kind = ?, cover_photo_name = ?, cover_ref = ?, cover_type = ?, cover_position = ?
           WHERE id = ?`,
        )
        .run(
          cover.kind,
          cover.kind === 'google' ? cover.photoName : null,
          cover.kind === 'immich' ? cover.assetId : cover.kind === 'upload' ? cover.storageKey : null,
          cover.kind === 'upload' ? cover.type : null,
          position,
          tripId,
        );
      return previous.kind === 'upload' && previous.ref !== (cover.kind === 'upload' ? cover.storageKey : null)
        ? previous.ref
        : null;
    })();
  }

  setPosition(tripId: string, position: number): void {
    this.db.prepare('UPDATE trips SET cover_position = ? WHERE id = ?').run(position, tripId);
  }
}
