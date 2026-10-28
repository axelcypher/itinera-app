import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './database';

const SNAPSHOT = /^itinera-(\d{4}-\d{2}-\d{2})\.db$/;

/**
 * Keeps one consistent SQLite snapshot per day in `dir` (SQLite's online backup API), and only the
 * newest `keep` of them. File-level backups (restic) of the live database can catch it mid-write
 * with a separate WAL file; these snapshots are always complete on their own.
 */
export async function snapshotDatabase(db: Db, dir: string, keep: number, log: FastifyBaseLogger): Promise<string | null> {
  if (keep <= 0) return null;
  await fsp.mkdir(dir, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const target = path.join(dir, `itinera-${today}.db`);
  let created: string | null = null;
  // Partial files are what a crash or a full disk leaves behind; they would make the next backup fail.
  const leftovers = (await fsp.readdir(dir)).filter((name) => name.endsWith('.db.partial'));
  await Promise.all(leftovers.map((name) => fsp.rm(path.join(dir, name), { force: true })));
  if (!fs.existsSync(target)) {
    const partial = `${target}.partial`;
    await db.backup(partial);
    await fsp.rename(partial, target);
    log.info({ file: target }, 'database snapshot written');
    created = target;
  }
  const snapshots = (await fsp.readdir(dir))
    .filter((name) => SNAPSHOT.test(name))
    .sort()
    .reverse();
  await Promise.all(snapshots.slice(keep).map((name) => fsp.rm(path.join(dir, name), { force: true })));
  return created;
}
