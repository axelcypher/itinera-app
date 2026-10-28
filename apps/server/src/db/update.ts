import type { Db } from './database';

export type UpdatableTable = 'trips' | 'sections' | 'items' | 'reservations' | 'expenses';

/**
 * Updates the columns whose value is not undefined (null is written as NULL). Returns the number of
 * changed rows (0: the row is gone), or null when there was nothing to write.
 * Table and column names come from code, never from requests, so interpolating them is safe.
 */
export function updateColumns(db: Db, table: UpdatableTable, id: string, columns: Record<string, unknown>): number | null {
  const entries = Object.entries(columns).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return null;
  const assignments = entries.map(([column]) => `${column} = ?`).join(', ');
  return db.prepare(`UPDATE ${table} SET ${assignments} WHERE id = ?`).run(...entries.map(([, v]) => v), id).changes;
}
