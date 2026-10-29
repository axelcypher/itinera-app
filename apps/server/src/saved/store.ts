import { randomUUID } from 'node:crypto';
import { MAX_SAVED_PLACES, type PlaceSnapshot, type SavedPlace } from '@itinera/shared';
import type { Db } from '../db/database';
import { StoreError } from '../trips/errors';

const full = () => new StoreError('conflict', `Die Merkliste ist voll (höchstens ${MAX_SAVED_PLACES} Orte)`);

interface SavedPlaceRow {
  id: string;
  owner_id: string;
  place_id: string;
  place_json: string;
  notes: string;
  created_at: string;
}

const toSavedPlace = (row: SavedPlaceRow): SavedPlace => ({
  id: row.id,
  place: JSON.parse(row.place_json) as PlaceSnapshot,
  notes: row.notes,
  createdAt: row.created_at,
});

/** The user's own list of places, apart from any trip. */
export class SavedPlacesStore {
  constructor(private readonly db: Db) {}

  /** Newest first. */
  list(ownerId: string): SavedPlace[] {
    return (
      this.db
        .prepare('SELECT * FROM saved_places WHERE owner_id = ? ORDER BY created_at DESC, rowid DESC')
        .all(ownerId) as SavedPlaceRow[]
    ).map(toSavedPlace);
  }

  /** Whether saving this place needs a new entry, and room for it; checked before spending a Google lookup. */
  checkRoom(ownerId: string, placeId: string): SavedPlace | undefined {
    const existing = this.db.prepare('SELECT * FROM saved_places WHERE owner_id = ? AND place_id = ?').get(ownerId, placeId) as
      SavedPlaceRow | undefined;
    if (existing) return toSavedPlace(existing);
    const count = (this.db.prepare('SELECT COUNT(*) AS n FROM saved_places WHERE owner_id = ?').get(ownerId) as { n: number }).n;
    if (count >= MAX_SAVED_PLACES) throw full();
    return undefined;
  }

  find(ownerId: string, id: string): SavedPlace | undefined {
    const row = this.db.prepare('SELECT * FROM saved_places WHERE id = ? AND owner_id = ?').get(id, ownerId) as
      SavedPlaceRow | undefined;
    return row ? toSavedPlace(row) : undefined;
  }

  /**
   * Saves a place, or returns the one already saved (a place is on the list once; its notes stay).
   * `created` tells the two apart.
   */
  save(ownerId: string, place: PlaceSnapshot & { placeId: string }, notes: string): { saved: SavedPlace; created: boolean } {
    return this.db.transaction(() => {
      const existing = this.db
        .prepare('SELECT * FROM saved_places WHERE owner_id = ? AND place_id = ?')
        .get(ownerId, place.placeId) as SavedPlaceRow | undefined;
      if (existing) return { saved: toSavedPlace(existing), created: false };
      const count = (this.db.prepare('SELECT COUNT(*) AS n FROM saved_places WHERE owner_id = ?').get(ownerId) as { n: number })
        .n;
      if (count >= MAX_SAVED_PLACES) throw full();
      const id = randomUUID();
      this.db
        .prepare('INSERT INTO saved_places (id, owner_id, place_id, place_json, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, ownerId, place.placeId, JSON.stringify(place), notes, new Date().toISOString());
      return { saved: this.find(ownerId, id)!, created: true };
    })();
  }

  updateNotes(ownerId: string, id: string, notes: string): SavedPlace | undefined {
    this.db.prepare('UPDATE saved_places SET notes = ? WHERE id = ? AND owner_id = ?').run(notes, id, ownerId);
    return this.find(ownerId, id);
  }

  delete(ownerId: string, id: string): boolean {
    return this.db.prepare('DELETE FROM saved_places WHERE id = ? AND owner_id = ?').run(id, ownerId).changes > 0;
  }
}
