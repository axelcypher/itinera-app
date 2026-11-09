import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  carriedStageStarts,
  eachDate,
  fitsSection,
  type Destination,
  type Item,
  type ItemType,
  type LodgingLegPatch,
  type PlaceKind,
  type PlacePhoto,
  type PlaceSnapshot,
  type ReorderItemsInput,
  type Section,
  type SectionType,
  type Trip,
  type TripDetail,
  type TripSummary,
  type UpdateItemInput,
  type UpdateSectionInput,
  type UpdateTripInput,
} from '@itinera/shared';
import type { Db } from '../db/database';
import { updateColumns } from '../db/update';
import { listDayMetrics, listLegLines, listLegTracks } from './activity-store';
import { StoreError } from './errors';
import {
  toAttachment,
  toExpense,
  toItem,
  toItemPhoto,
  toReservation,
  toSection,
  toTrip,
  type AttachmentRow,
  type ExpenseRow,
  type ItemPhotoRow,
  type ItemRow,
  type ReservationRow,
  type SectionRow,
  type TripRow,
} from './mappers';

export const DEFAULT_LIST_TITLE = 'Orte zum Besuchen';

// Lists and checklists first (by position), then the days in calendar order.
const SECTION_ORDER = `ORDER BY CASE type WHEN 'day' THEN 1 ELSE 0 END, date, position`;
/** Soft-deleted items wait this long for "Rückgängig" before housekeeping purges them. */
export const DELETED_ITEM_RETENTION_MS = 24 * 60 * 60 * 1000;

const now = () => new Date().toISOString();
const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex');

/**
 * The columns a lodging leg's choice changes, like an item's leg columns: a mode or a time is set
 * together with the leg it is for (schema) and cleared together with it.
 */
function legColumns(leg: 'start_leg' | 'end_leg', patch: LodgingLegPatch | undefined): Record<string, unknown> {
  if (!patch) return {};
  // What a value is bound to follows it: unchanged (undefined), cleared (null), or set with it.
  const bound = (value: unknown, binding: string | undefined) =>
    value === undefined ? undefined : value === null ? null : binding;
  return {
    [`${leg}_mode`]: patch.legMode,
    [`${leg}_from`]: bound(patch.legMode, patch.from),
    [`${leg}_to`]: bound(patch.legMode, patch.to),
    [`${leg}_minutes`]: patch.legMinutes,
    [`${leg}_minutes_from`]: bound(patch.legMinutes, patch.from),
    [`${leg}_minutes_to`]: bound(patch.legMinutes, patch.to),
    [`${leg}_minutes_mode`]: bound(patch.legMinutes, patch.legMinutesMode),
  };
}

export class TripStore {
  constructor(private readonly db: Db) {}

  // ---------------------------------------------------------------- trips

  listTrips(ownerId: string): TripSummary[] {
    // The trip's stations (see isStation): places of their own, not the stops at a lodging.
    const rows = this.db
      .prepare(
        `SELECT t.*, (SELECT COUNT(*) FROM items i WHERE i.trip_id = t.id AND i.type = 'place' AND i.lodging_id IS NULL AND i.deleted_at IS NULL) AS place_count
         FROM trips t WHERE t.owner_id = ? ORDER BY t.start_date DESC, t.created_at DESC`,
      )
      .all(ownerId) as (TripRow & { place_count: number })[];
    return rows.map((row) => ({ ...toTrip(row), placeCount: row.place_count }));
  }

  /** The trip if it exists and belongs to the user. Unknown and foreign trips look the same (404), by design. */
  findTrip(ownerId: string, tripId: string): Trip | undefined {
    const row = this.db.prepare('SELECT * FROM trips WHERE id = ? AND owner_id = ?').get(tripId, ownerId) as TripRow | undefined;
    return row ? toTrip(row) : undefined;
  }

  getTripDetail(tripId: string): TripDetail {
    const row = this.db.prepare('SELECT * FROM trips WHERE id = ?').get(tripId) as TripRow | undefined;
    if (!row) throw new StoreError('not_found', 'Reise nicht gefunden');
    const itemsBySection = new Map<string, Item[]>();
    const itemRows = this.db
      .prepare('SELECT * FROM items WHERE trip_id = ? AND deleted_at IS NULL ORDER BY position, created_at')
      .all(tripId) as ItemRow[];
    for (const itemRow of itemRows) {
      const list = itemsBySection.get(itemRow.section_id) ?? [];
      list.push(toItem(itemRow));
      itemsBySection.set(itemRow.section_id, list);
    }
    const sections = (
      this.db.prepare(`SELECT * FROM sections WHERE trip_id = ? ${SECTION_ORDER}`).all(tripId) as SectionRow[]
    ).map((s) => toSection(s, itemsBySection.get(s.id) ?? []));
    const reservations = (
      this.db
        .prepare('SELECT * FROM reservations WHERE trip_id = ? ORDER BY start_at IS NULL, start_at, created_at')
        .all(tripId) as ReservationRow[]
    ).map(toReservation);
    const expenses = (
      this.db
        .prepare('SELECT * FROM expenses WHERE trip_id = ? ORDER BY date IS NULL, date, created_at')
        .all(tripId) as ExpenseRow[]
    ).map(toExpense);
    const attachments = (
      this.db.prepare('SELECT * FROM attachments WHERE trip_id = ? ORDER BY created_at').all(tripId) as AttachmentRow[]
    ).map(toAttachment);
    // Photos of a removed place stay hidden until "Rückgängig" brings the place back (or it is purged).
    const photos = (
      this.db
        .prepare(
          `SELECT p.* FROM item_photos p JOIN items i ON i.id = p.item_id
           WHERE p.trip_id = ? AND i.deleted_at IS NULL ORDER BY p.taken_at IS NULL, p.taken_at, p.created_at`,
        )
        .all(tripId) as ItemPhotoRow[]
    ).map(toItemPhoto);
    return {
      ...toTrip(row),
      calendarFeedActive: row.calendar_token_hash !== null,
      publicShare: row.share_token_hash !== null ? { notes: row.share_notes === 1 } : null,
      photoAlbumId: row.photo_album_id,
      photos,
      sections,
      reservations,
      expenses,
      attachments,
      tracks: listLegTracks(this.db, tripId),
      legLines: listLegLines(this.db, tripId),
      dayMetrics: listDayMetrics(this.db, tripId),
    };
  }

  createTrip(input: {
    ownerId: string;
    title: string;
    destination: Destination;
    startDate: string;
    endDate: string;
    coverPhotoName: string | null;
    /** The authors of the cover photo. */
    coverCredit: PlacePhoto['attributions'];
    timeZone: string | null;
  }): string {
    const id = randomUUID();
    const timestamp = now();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO trips (id, owner_id, title, destination_name, destination_place_id, destination_lat, destination_lng,
             start_date, end_date, time_zone, cover_photo_name, cover_credit, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.ownerId,
          input.title,
          input.destination.name,
          input.destination.placeId,
          input.destination.lat,
          input.destination.lng,
          input.startDate,
          input.endDate,
          input.timeZone,
          input.coverPhotoName,
          JSON.stringify(input.coverCredit),
          timestamp,
          timestamp,
        );
      this.insertSection(id, 'list', DEFAULT_LIST_TITLE, null, 0);
      eachDate(input.startDate, input.endDate).forEach((date, i) => this.insertSection(id, 'day', '', date, i));
    })();
    return id;
  }

  updateTrip(tripId: string, patch: UpdateTripInput): void {
    this.db.transaction(() => {
      if (patch.startDate && patch.endDate) this.syncDays(tripId, patch.startDate, patch.endDate);
      updateColumns(this.db, 'trips', tripId, {
        title: patch.title,
        start_date: patch.startDate,
        end_date: patch.endDate,
        notes: patch.notes,
        budget: patch.budget,
        currency: patch.currency,
        time_zone: patch.timeZone,
        updated_at: now(),
      });
    })();
  }

  /**
   * Fits the day sections to a new date range without losing anything:
   * - Ranges that overlap keep every plan on its calendar date (trimming or extending at either end);
   *   new dates get empty days.
   * - A range that does not overlap at all is a moved trip: the days keep their order and are re-dated
   *   from the new start, so "the same trip a month later" keeps its plan.
   * Items of days that no longer exist go to the first list. A stage that started at a removed day
   * starts at its first remaining day instead; one without remaining days is gone (carriedStageStarts).
   */
  private syncDays(tripId: string, startDate: string, endDate: string): void {
    const trip = this.db.prepare('SELECT start_date, end_date FROM trips WHERE id = ?').get(tripId) as {
      start_date: string;
      end_date: string;
    };
    const days = this.db
      .prepare(`SELECT * FROM sections WHERE trip_id = ? AND type = 'day' ORDER BY date, position`)
      .all(tripId) as SectionRow[];
    const dates = eachDate(startDate, endDate);
    const overlaps = startDate <= trip.end_date && endDate >= trip.start_date;

    const assigned = new Map<string, string>(); // date -> section id
    const removed: SectionRow[] = [];
    if (overlaps) {
      for (const day of days) {
        if (day.date && dates.includes(day.date) && !assigned.has(day.date)) assigned.set(day.date, day.id);
        else removed.push(day);
      }
    } else {
      days.forEach((day, i) => (i < dates.length ? assigned.set(dates[i]!, day.id) : removed.push(day)));
    }

    const redate = this.db.prepare('UPDATE sections SET date = ?, position = ? WHERE id = ?');
    dates.forEach((date, position) => {
      const id = assigned.get(date);
      if (id) redate.run(date, position, id);
      else this.insertSection(tripId, 'day', '', date, position);
    });

    if (removed.length > 0) {
      const kept = new Set(assigned.values());
      // Carried by the removed start's id, so its colour scheme moves along with its name, and with a
      // scheme the start's colour, its base (unless the new start has a colour of its own).
      const carried = carriedStageStarts(
        days.map((day) => ({ id: day.id, stageTitle: day.stage_title !== null ? day.id : null })),
        kept,
      );
      const byId = new Map(days.map((day) => [day.id, day]));
      const restage = this.db.prepare(
        'UPDATE sections SET stage_title = ?, stage_scheme = ?, color = coalesce(color, ?) WHERE id = ?',
      );
      for (const [id, from] of carried) {
        const start = byId.get(from)!;
        restage.run(start.stage_title, start.stage_scheme, start.stage_scheme ? start.color : null, id);
      }

      const target = this.firstListOrCreate(tripId);
      let position = this.nextItemPosition(target);
      // A stop at the lodging becomes the place it was: a list holds no stops (see fitsSection).
      const move = this.db.prepare('UPDATE items SET section_id = ?, position = ?, lodging_id = NULL WHERE id = ?');
      for (const day of removed) {
        // Live items first, so the moved ones get consecutive positions; soft-deleted ones go behind them.
        const items = this.db
          .prepare('SELECT id FROM items WHERE section_id = ? ORDER BY deleted_at IS NOT NULL, position')
          .all(day.id) as { id: string }[];
        for (const item of items) move.run(target, position++, item.id);
        this.db.prepare('DELETE FROM sections WHERE id = ?').run(day.id);
      }
    }
  }

  private firstListOrCreate(tripId: string): string {
    const list = this.db
      .prepare(`SELECT id FROM sections WHERE trip_id = ? AND type = 'list' ORDER BY position LIMIT 1`)
      .get(tripId) as { id: string } | undefined;
    return list?.id ?? this.insertSection(tripId, 'list', DEFAULT_LIST_TITLE, null, 0);
  }

  /** Returns storage keys of the trip's attachments and uploaded cover so the caller can remove the files. */
  deleteTrip(tripId: string): string[] {
    const keys = (
      this.db
        .prepare(
          `SELECT storage_key FROM attachments WHERE trip_id = ?
           UNION ALL SELECT cover_ref FROM trips WHERE id = ? AND cover_kind = 'upload' AND cover_ref IS NOT NULL`,
        )
        .all(tripId, tripId) as { storage_key: string }[]
    ).map((r) => r.storage_key);
    this.db.prepare('DELETE FROM trips WHERE id = ?').run(tripId);
    return keys;
  }

  /**
   * Creates (or replaces) the trip's calendar subscription secret. Only its hash is stored, like
   * session tokens: the link is shown once, and a new one invalidates the old.
   */
  createCalendarToken(tripId: string): string {
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('UPDATE trips SET calendar_token_hash = ? WHERE id = ?').run(hashSecret(token), tripId);
    return token;
  }

  /** A new public presentation link; it replaces (and so revokes) the old one. */
  createShareToken(tripId: string, notes: boolean): string {
    const token = randomBytes(32).toString('base64url');
    this.db
      .prepare('UPDATE trips SET share_token_hash = ?, share_notes = ? WHERE id = ?')
      .run(hashSecret(token), notes ? 1 : 0, tripId);
    return token;
  }

  revokeShareToken(tripId: string): void {
    this.db.prepare('UPDATE trips SET share_token_hash = NULL, share_notes = 0 WHERE id = ?').run(tripId);
  }

  /** The shared trip, its owner and whether the link shows notes. */
  findShare(token: string): { tripId: string; ownerId: string; notes: boolean } | undefined {
    const row = this.db
      .prepare('SELECT id, owner_id, share_notes FROM trips WHERE share_token_hash = ?')
      .get(hashSecret(token)) as { id: string; owner_id: string; share_notes: number } | undefined;
    return row ? { tripId: row.id, ownerId: row.owner_id, notes: row.share_notes === 1 } : undefined;
  }

  revokeCalendarToken(tripId: string): void {
    this.db.prepare('UPDATE trips SET calendar_token_hash = NULL WHERE id = ?').run(tripId);
  }

  findTripIdByCalendarToken(token: string): string | undefined {
    const row = this.db.prepare('SELECT id FROM trips WHERE calendar_token_hash = ?').get(hashSecret(token)) as
      { id: string } | undefined;
    return row?.id;
  }

  // --------------------------------------------------------------- photos

  /**
   * Links the trip to an album and replaces the photo assignments of its places. Photos of removed
   * places stay for "Rückgängig", unless the album changes or the photo now goes to another place.
   * A photo keeps its `hidden` flag unless the assignment sets one; another album starts over.
   */
  replacePhotos(
    tripId: string,
    albumId: string | null,
    assignments: { assetId: string; itemId: string; takenAt: string | null; hidden?: boolean }[],
  ): void {
    this.db.transaction(() => {
      const itemIds = [...new Set(assignments.map((a) => a.itemId))];
      const found = itemIds.length
        ? (
            this.db
              .prepare(
                `SELECT COUNT(*) AS n FROM items WHERE trip_id = ? AND type = 'place' AND place_json IS NOT NULL
                 AND deleted_at IS NULL AND id IN (${itemIds.map(() => '?').join(',')})`,
              )
              .get(tripId, ...itemIds) as { n: number }
          ).n
        : 0;
      if (found !== itemIds.length) throw new StoreError('invalid', 'Fotos lassen sich nur Orten dieser Reise zuordnen');
      const current = this.db.prepare('SELECT photo_album_id FROM trips WHERE id = ?').get(tripId) as
        { photo_album_id: string | null } | undefined;
      // Deleted while the album was being fetched.
      if (!current) throw new StoreError('not_found', 'Reise nicht gefunden');
      const wasHidden = new Set<string>();
      if (current.photo_album_id !== albumId) {
        this.db.prepare('DELETE FROM item_photos WHERE trip_id = ?').run(tripId);
      } else {
        const hidden = this.db.prepare('SELECT asset_id FROM item_photos WHERE trip_id = ? AND hidden = 1').all(tripId) as {
          asset_id: string;
        }[];
        for (const row of hidden) wasHidden.add(row.asset_id);
        this.db
          .prepare('DELETE FROM item_photos WHERE trip_id = ? AND item_id IN (SELECT id FROM items WHERE deleted_at IS NULL)')
          .run(tripId);
        const drop = this.db.prepare('DELETE FROM item_photos WHERE trip_id = ? AND asset_id = ?');
        for (const a of assignments) drop.run(tripId, a.assetId);
      }
      const insert = this.db.prepare(
        'INSERT INTO item_photos (id, trip_id, item_id, asset_id, taken_at, hidden, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      );
      const createdAt = now();
      for (const a of assignments) {
        const hidden = a.hidden ?? wasHidden.has(a.assetId);
        insert.run(randomUUID(), tripId, a.itemId, a.assetId, a.takenAt, hidden ? 1 : 0, createdAt);
      }
      this.db.prepare('UPDATE trips SET photo_album_id = ? WHERE id = ?').run(albumId, tripId);
    })();
  }

  /** Hides photos from the presentation and the public link, or shows them again; all or none of them. */
  setPhotosHidden(tripId: string, photoIds: string[], hidden: boolean): void {
    const ids = [...new Set(photoIds)];
    this.db.transaction(() => {
      const changed = this.db
        .prepare(`UPDATE item_photos SET hidden = ? WHERE trip_id = ? AND id IN (${ids.map(() => '?').join(',')})`)
        .run(hidden ? 1 : 0, tripId, ...ids).changes;
      // A photo taken off its place meanwhile (or another trip's): the client's view is out of date.
      if (changed !== ids.length) throw new StoreError('not_found', 'Foto nicht gefunden – bitte neu laden');
    })();
  }

  /** Takes one photo off its place; false when the trip has no such photo. */
  removePhoto(tripId: string, photoId: string): boolean {
    return this.db.prepare('DELETE FROM item_photos WHERE id = ? AND trip_id = ?').run(photoId, tripId).changes > 0;
  }

  touch(tripId: string): void {
    this.db.prepare('UPDATE trips SET updated_at = ? WHERE id = ?').run(now(), tripId);
  }

  // ------------------------------------------------------------- sections

  private insertSection(tripId: string, type: SectionType, title: string, date: string | null, position: number): string {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO sections (id, trip_id, type, title, date, position) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, tripId, type, title, date, position);
    return id;
  }

  findSection(tripId: string, sectionId: string): Section | undefined {
    const row = this.db.prepare('SELECT * FROM sections WHERE id = ? AND trip_id = ?').get(sectionId, tripId) as
      SectionRow | undefined;
    if (!row) return undefined;
    const items = (
      this.db
        .prepare('SELECT * FROM items WHERE section_id = ? AND deleted_at IS NULL ORDER BY position, created_at')
        .all(row.id) as ItemRow[]
    ).map(toItem);
    return toSection(row, items);
  }

  createSection(tripId: string, type: 'list' | 'checklist', title: string): string {
    const { next } = this.db
      .prepare(`SELECT COALESCE(MAX(position), -1) + 1 AS next FROM sections WHERE trip_id = ? AND type != 'day'`)
      .get(tripId) as { next: number };
    return this.insertSection(tripId, type, title, null, next);
  }

  updateSection(sectionId: string, patch: UpdateSectionInput): void {
    updateColumns(this.db, 'sections', sectionId, {
      title: patch.title,
      subtitle: patch.subtitle,
      travel_mode: patch.travelMode,
      stage_title: patch.stageTitle,
      color: patch.color,
      // A stage that ends takes its scheme with it.
      stage_scheme: patch.stageTitle === null ? null : patch.stageScheme,
      ...legColumns('start_leg', patch.startLeg),
      ...legColumns('end_leg', patch.endLeg),
    });
  }

  deleteSection(sectionId: string): void {
    this.db.prepare('DELETE FROM sections WHERE id = ?').run(sectionId);
  }

  // ---------------------------------------------------------------- items

  private nextItemPosition(sectionId: string): number {
    return (
      this.db
        .prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM items WHERE section_id = ? AND deleted_at IS NULL')
        .get(sectionId) as { next: number }
    ).next;
  }

  createItem(
    tripId: string,
    sectionId: string,
    input: {
      type: ItemType;
      text?: string;
      notes?: string;
      place?: PlaceSnapshot;
      startTime?: string;
      endTime?: string;
      placeKind?: PlaceKind;
      restaurant?: boolean;
      /** A stop at this lodging (its reservation's id); `place` is then the lodging's. */
      lodgingId?: string;
    },
  ): Item {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO items (id, trip_id, section_id, type, position, text, notes, place_json, start_time, end_time, place_kind, restaurant, lodging_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        tripId,
        sectionId,
        input.type,
        this.nextItemPosition(sectionId),
        input.text ?? '',
        input.notes ?? '',
        input.place ? JSON.stringify(input.place) : null,
        input.startTime ?? null,
        input.endTime ?? null,
        input.placeKind ?? 'normal',
        input.restaurant ? 1 : 0,
        input.lodgingId ?? null,
        now(),
      );
    return this.getItem(id);
  }

  private getItem(itemId: string): Item {
    return toItem(this.db.prepare('SELECT * FROM items WHERE id = ?').get(itemId) as ItemRow);
  }

  findItem(tripId: string, itemId: string): Item | undefined {
    const row = this.db.prepare('SELECT * FROM items WHERE id = ? AND trip_id = ? AND deleted_at IS NULL').get(itemId, tripId) as
      ItemRow | undefined;
    return row ? toItem(row) : undefined;
  }

  /** Live place items of the trip in the given order; throws if any id is not one. */
  placesInOrder(tripId: string, itemIds: string[]): (Item & { place: PlaceSnapshot })[] {
    if (itemIds.length === 0) return [];
    const rows = this.db
      .prepare(
        `SELECT * FROM items WHERE trip_id = ? AND type = 'place' AND deleted_at IS NULL AND id IN (${itemIds.map(() => '?').join(',')})`,
      )
      .all(tripId, ...itemIds) as ItemRow[];
    const byId = new Map(rows.map((row) => [row.id, toItem(row)]));
    return itemIds.map((id) => {
      const item = byId.get(id);
      if (!item?.place) throw new StoreError('not_found', 'Ort nicht gefunden');
      return item as Item & { place: PlaceSnapshot };
    });
  }

  updateItem(itemId: string, patch: UpdateItemInput): Item {
    updateColumns(this.db, 'items', itemId, {
      text: patch.text,
      notes: patch.notes,
      start_time: patch.startTime,
      end_time: patch.endTime,
      checked: patch.checked === undefined ? undefined : patch.checked ? 1 : 0,
      leg_mode: patch.legMode,
      // Clearing the mode clears its target; setting one always comes with the target (schema).
      leg_to: patch.legMode === null ? null : patch.legTo,
      // The same for a time and its leg (place and mode): set together (schema), cleared together.
      leg_minutes: patch.legMinutes,
      leg_minutes_to: patch.legMinutes === null ? null : patch.legMinutesTo,
      leg_minutes_mode: patch.legMinutes === null ? null : patch.legMinutesMode,
      hidden_on_map: patch.hiddenOnMap === undefined ? undefined : patch.hiddenOnMap ? 1 : 0,
      place_kind: patch.placeKind,
      rating: patch.rating,
      restaurant: patch.restaurant === undefined ? undefined : patch.restaurant ? 1 : 0,
      // Only the criteria given change.
      food_taste: patch.foodRating?.taste,
      food_service: patch.foodRating?.service,
      food_ambience: patch.foodRating?.ambience,
      food_value: patch.foodRating?.value,
    });
    return this.getItem(itemId);
  }

  /**
   * Hides the item; restoreItem brings it back until housekeeping purges it. The remaining items are
   * renumbered, so the hidden item's position stays its index among the items around it, which keeps
   * several undos in a row in the right order.
   */
  deleteItem(itemId: string): void {
    this.db.transaction(() => {
      const row = this.db.prepare('SELECT section_id FROM items WHERE id = ?').get(itemId) as { section_id: string } | undefined;
      this.db.prepare('UPDATE items SET deleted_at = ? WHERE id = ?').run(now(), itemId);
      if (row) this.renumber(row.section_id);
    })();
  }

  private renumber(sectionId: string): void {
    const ids = this.db
      .prepare('SELECT id FROM items WHERE section_id = ? AND deleted_at IS NULL ORDER BY position, created_at')
      .all(sectionId) as { id: string }[];
    const update = this.db.prepare('UPDATE items SET position = ? WHERE id = ?');
    ids.forEach((row, position) => update.run(position, row.id));
  }

  /** Puts a soft-deleted item back at its old index in its section (which may have changed meanwhile). */
  restoreItem(tripId: string, itemId: string): void {
    this.db.transaction(() => {
      const row = this.db
        .prepare('SELECT * FROM items WHERE id = ? AND trip_id = ? AND deleted_at IS NOT NULL')
        .get(itemId, tripId) as ItemRow | undefined;
      if (!row) throw new StoreError('not_found', 'Eintrag kann nicht wiederhergestellt werden');
      const live = (
        this.db
          .prepare('SELECT id FROM items WHERE section_id = ? AND deleted_at IS NULL ORDER BY position, created_at')
          .all(row.section_id) as { id: string }[]
      ).map((r) => r.id);
      live.splice(Math.min(row.position, live.length), 0, row.id);
      const place = this.db.prepare('UPDATE items SET position = ?, deleted_at = NULL WHERE id = ?');
      live.forEach((id, position) => place.run(position, id));
    })();
  }

  purgeDeletedItems(olderThanMs = DELETED_ITEM_RETENTION_MS): number {
    const cutoff = new Date(Date.now() - olderThanMs).toISOString();
    return this.db.transaction(() => {
      // The ways and lines set for legs to or from a place that is gone for good go with it.
      this.db
        .prepare(
          `DELETE FROM tracks WHERE from_id IS NOT NULL AND EXISTS (
             SELECT 1 FROM items i WHERE i.deleted_at IS NOT NULL AND i.deleted_at < ? AND i.id IN (tracks.from_id, tracks.to_id))`,
        )
        .run(cutoff);
      this.db
        .prepare(
          `DELETE FROM leg_lines WHERE EXISTS (
             SELECT 1 FROM items i WHERE i.deleted_at IS NOT NULL AND i.deleted_at < ? AND i.id IN (leg_lines.from_id, leg_lines.to_id))`,
        )
        .run(cutoff);
      return this.db.prepare('DELETE FROM items WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(cutoff).changes;
    })();
  }

  /**
   * Applies a drag-and-drop result: each listed section gets the given items in the given order.
   * Ids must belong to the listed sections, so a stale or forged request cannot pull items in from
   * elsewhere; live items it does not mention (added meanwhile) are kept after the ordered ones, so
   * nothing is ever dropped. Leg modes need no care here: they are bound to their target place
   * (effectiveLegMode), so a new order simply makes other pairs use the day's mode.
   */
  reorderItems(tripId: string, input: ReorderItemsInput): void {
    this.db.transaction(() => {
      const sectionIds = input.sections.map((s) => s.sectionId);
      if (new Set(sectionIds).size !== sectionIds.length) throw new StoreError('invalid', 'Abschnitt mehrfach angegeben');
      const placeholders = sectionIds.map(() => '?').join(',');
      const sections = this.db
        .prepare(`SELECT id, type FROM sections WHERE trip_id = ? AND id IN (${placeholders})`)
        .all(tripId, ...sectionIds) as { id: string; type: SectionType }[];
      if (sections.length !== sectionIds.length) throw new StoreError('not_found', 'Abschnitt nicht gefunden');
      const sectionType = new Map(sections.map((s) => [s.id, s.type]));

      const current = this.db
        .prepare(
          `SELECT id, type, lodging_id AS lodgingId FROM items WHERE trip_id = ? AND deleted_at IS NULL AND section_id IN (${placeholders})`,
        )
        .all(tripId, ...sectionIds) as Pick<Item, 'id' | 'type' | 'lodgingId'>[];
      const itemById = new Map(current.map((i) => [i.id, i]));
      const requested = input.sections.flatMap((s) => s.itemIds);
      if (new Set(requested).size !== requested.length) throw new StoreError('invalid', 'Eintrag mehrfach angegeben');
      if (requested.some((id) => !itemById.has(id))) {
        throw new StoreError('conflict', 'Die Reihenfolge ist veraltet, bitte neu laden');
      }
      const update = this.db.prepare('UPDATE items SET section_id = ?, position = ? WHERE id = ?');
      for (const section of input.sections) {
        const type = sectionType.get(section.sectionId)!;
        section.itemIds.forEach((itemId, position) => {
          if (!fitsSection(type, itemById.get(itemId)!)) {
            throw new StoreError('invalid', 'Dieser Eintrag passt nicht in diesen Abschnitt');
          }
          update.run(section.sectionId, position, itemId);
        });
      }
      // Items the client did not know yet (added while it was dragging) stay where they are, after the
      // ordered ones, instead of failing the whole drop as stale.
      const listed = new Set(requested);
      for (const sectionId of sectionIds) {
        const unlisted = (
          this.db
            .prepare('SELECT id FROM items WHERE section_id = ? AND deleted_at IS NULL ORDER BY position, created_at')
            .all(sectionId) as { id: string }[]
        ).filter((row) => !listed.has(row.id));
        const offset = input.sections.find((s) => s.sectionId === sectionId)!.itemIds.length;
        unlisted.forEach((row, i) => update.run(sectionId, offset + i, row.id));
      }
    })();
  }
}
