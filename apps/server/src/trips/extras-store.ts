import { randomUUID } from 'node:crypto';
import {
  isSameSpot,
  type Attachment,
  type CostSplit,
  type CreateExpenseInput,
  type Expense,
  type PlaceSnapshot,
  type Reservation,
  type ReservationType,
  type UpdateExpenseInput,
} from '@itinera/shared';
import type { Db } from '../db/database';
import { updateColumns } from '../db/update';
import { StoreError } from './errors';
import { toAttachment, toExpense, toReservation, type AttachmentRow, type ExpenseRow, type ReservationRow } from './mappers';

const now = () => new Date().toISOString();

export interface ReservationValues {
  type?: ReservationType;
  title?: string;
  confirmationCode?: string;
  startAt?: string | null;
  endAt?: string | null;
  /** undefined keeps the current place, null removes it. */
  place?: PlaceSnapshot | null;
  details?: Record<string, string>;
  cost?: number | null;
  costSplit?: CostSplit | null;
  notes?: string;
}

/** The columns of a split (undefined: unchanged). */
const splitColumns = (split: CostSplit | null | undefined) =>
  split === undefined
    ? { people: undefined, share: undefined }
    : { people: split && 'people' in split ? split.people : null, share: split && 'share' in split ? split.share : null };

/** Reservations, expenses and attachments: everything of a trip that is not part of the day plan. */
export class TripExtrasStore {
  constructor(private readonly db: Db) {}

  // --------------------------------------------------------- reservations

  /** In the trip's order (by start), as getTripDetail lists them. */
  listReservations(tripId: string): Reservation[] {
    return (
      this.db
        .prepare('SELECT * FROM reservations WHERE trip_id = ? ORDER BY start_at IS NULL, start_at, created_at')
        .all(tripId) as ReservationRow[]
    ).map(toReservation);
  }

  findReservation(tripId: string, id: string): Reservation | undefined {
    const row = this.db.prepare('SELECT * FROM reservations WHERE id = ? AND trip_id = ?').get(id, tripId) as
      ReservationRow | undefined;
    return row ? toReservation(row) : undefined;
  }

  createReservation(tripId: string, values: ReservationValues & { type: ReservationType }): Reservation {
    const id = randomUUID();
    const split = splitColumns(values.cost == null ? null : values.costSplit);
    this.db
      .prepare(
        `INSERT INTO reservations (id, trip_id, type, title, confirmation_code, start_at, end_at, place_json, details_json, cost,
           cost_split_people, cost_split_share, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        tripId,
        values.type,
        values.title ?? '',
        values.confirmationCode ?? '',
        values.startAt ?? null,
        values.endAt ?? null,
        values.place ? JSON.stringify(values.place) : null,
        JSON.stringify(values.details ?? {}),
        values.cost ?? null,
        split.people ?? null,
        split.share ?? null,
        values.notes ?? '',
        now(),
      );
    return this.findReservation(tripId, id)!;
  }

  updateReservation(tripId: string, id: string, values: ReservationValues): Reservation {
    return this.db.transaction(() => {
      const before = this.findReservation(tripId, id);
      // Without a cost there is nothing left to share.
      const split = splitColumns(values.cost === null ? null : values.costSplit);
      const changed = updateColumns(this.db, 'reservations', id, {
        type: values.type,
        title: values.title,
        confirmation_code: values.confirmationCode,
        start_at: values.startAt,
        end_at: values.endAt,
        place_json: values.place === undefined ? undefined : values.place ? JSON.stringify(values.place) : null,
        details_json: values.details === undefined ? undefined : JSON.stringify(values.details),
        cost: values.cost,
        cost_split_people: split.people,
        cost_split_share: split.share,
        notes: values.notes,
      });
      const reservation = this.findReservation(tripId, id);
      // Deleted meanwhile (e.g. in another tab while this request waited for Google).
      if (changed === 0 || !reservation) throw new StoreError('not_found', 'Reservierung nicht gefunden');
      // Booked somewhere else (not the same hotel looked up again): the way there is another one.
      const moved = before?.place && values.place !== undefined && !(values.place && isSameSpot(before.place, values.place));
      if (moved) this.forgetLodgingLegs(tripId, id);
      this.syncLodgingStops(tripId, reservation, !!moved);
      return reservation;
    })();
  }

  /**
   * Keeps the stops at a lodging (see Item.lodgingId) in step with it: at its place, and when it moved
   * elsewhere without the modes and travel times chosen for the legs to and from them (as for its own
   * legs, see forgetLodgingLegs). A booking that is no lodging with a place any more lets them go: they
   * stay as the places they were.
   */
  private syncLodgingStops(tripId: string, reservation: Reservation, moved: boolean): void {
    if (reservation.type !== 'lodging' || !reservation.place) {
      this.db.prepare('UPDATE items SET lodging_id = NULL WHERE trip_id = ? AND lodging_id = ?').run(tripId, reservation.id);
      return;
    }
    this.db
      .prepare('UPDATE items SET place_json = ? WHERE trip_id = ? AND lodging_id = ?')
      .run(JSON.stringify(reservation.place), tripId, reservation.id);
    if (!moved) return;
    const stopIds = this.db.prepare('SELECT id FROM items WHERE trip_id = ? AND lodging_id = ?').all(tripId, reservation.id) as {
      id: string;
    }[];
    for (const { id } of stopIds) this.forgetLodgingLegs(tripId, id);
    const stops = 'SELECT id FROM items WHERE trip_id = @tripId AND lodging_id = @id';
    this.db
      .prepare(
        `UPDATE items SET leg_mode = NULL, leg_to = NULL
         WHERE trip_id = @tripId AND (id IN (${stops}) OR leg_to IN (${stops}))`,
      )
      .run({ tripId, id: reservation.id });
    this.db
      .prepare(
        `UPDATE items SET leg_minutes = NULL, leg_minutes_to = NULL, leg_minutes_mode = NULL
         WHERE trip_id = @tripId AND (id IN (${stops}) OR leg_minutes_to IN (${stops}))`,
      )
      .run({ tripId, id: reservation.id });
  }

  /**
   * Clears the modes and travel times chosen for the legs to and from a lodging (sections' start_leg_*
   * and end_leg_*) that have this end: the reservation, or a stop at it as a day's first or last place.
   * They were chosen for its old place.
   */
  private forgetLodgingLegs(tripId: string, end: string): void {
    for (const leg of ['start_leg', 'end_leg']) {
      this.db
        .prepare(
          `UPDATE sections SET ${leg}_mode = NULL, ${leg}_from = NULL, ${leg}_to = NULL
           WHERE trip_id = ? AND ? IN (${leg}_from, ${leg}_to)`,
        )
        .run(tripId, end);
      this.db
        .prepare(
          `UPDATE sections SET ${leg}_minutes = NULL, ${leg}_minutes_from = NULL, ${leg}_minutes_to = NULL, ${leg}_minutes_mode = NULL
           WHERE trip_id = ? AND ? IN (${leg}_minutes_from, ${leg}_minutes_to)`,
        )
        .run(tripId, end);
    }
  }

  deleteReservation(id: string): void {
    this.db.prepare('DELETE FROM reservations WHERE id = ?').run(id);
  }

  // ------------------------------------------------------------- expenses

  findExpense(tripId: string, id: string): Expense | undefined {
    const row = this.db.prepare('SELECT * FROM expenses WHERE id = ? AND trip_id = ?').get(id, tripId) as ExpenseRow | undefined;
    return row ? toExpense(row) : undefined;
  }

  createExpense(tripId: string, input: CreateExpenseInput): Expense {
    const id = randomUUID();
    const split = splitColumns(input.split);
    this.db
      .prepare(
        `INSERT INTO expenses (id, trip_id, title, amount, category, date, item_id, split_people, split_share, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        tripId,
        input.title,
        input.amount,
        input.category,
        input.date ?? null,
        input.itemId ?? null,
        split.people ?? null,
        split.share ?? null,
        input.notes ?? '',
        now(),
      );
    return this.findExpense(tripId, id)!;
  }

  updateExpense(tripId: string, id: string, input: UpdateExpenseInput): Expense {
    const split = splitColumns(input.split);
    updateColumns(this.db, 'expenses', id, {
      title: input.title,
      amount: input.amount,
      category: input.category,
      date: input.date,
      item_id: input.itemId,
      split_people: split.people,
      split_share: split.share,
      notes: input.notes,
    });
    return this.findExpense(tripId, id)!;
  }

  deleteExpense(id: string): void {
    this.db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
  }

  // ---------------------------------------------------------- attachments

  findAttachment(tripId: string, id: string): (Attachment & { storageKey: string }) | undefined {
    const row = this.db.prepare('SELECT * FROM attachments WHERE id = ? AND trip_id = ?').get(id, tripId) as
      AttachmentRow | undefined;
    return row ? { ...toAttachment(row), storageKey: row.storage_key } : undefined;
  }

  createAttachment(
    tripId: string,
    input: { reservationId: string | null; filename: string; mimeType: string; size: number; storageKey: string },
  ): Attachment {
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO attachments (id, trip_id, reservation_id, filename, mime_type, size, storage_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, tripId, input.reservationId, input.filename, input.mimeType, input.size, input.storageKey, now());
    return this.findAttachment(tripId, id)!;
  }

  storageKeys(): Set<string> {
    // Uploaded covers live in the same folder.
    const rows = this.db
      .prepare(`SELECT storage_key FROM attachments UNION ALL SELECT cover_ref FROM trips WHERE cover_kind = 'upload'`)
      .all() as { storage_key: string }[];
    return new Set(rows.map((r) => r.storage_key));
  }

  deleteAttachment(id: string): void {
    this.db.prepare('DELETE FROM attachments WHERE id = ?').run(id);
  }
}
