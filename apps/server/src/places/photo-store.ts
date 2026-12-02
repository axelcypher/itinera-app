import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Every Google photo request is billed, whatever its size: two sizes cover thumbnails and full-width views. */
export const PHOTO_WIDTHS = [480, 1600] as const;

/** The stored size a requested width is answered with. */
export function photoWidth(requested: number): number {
  return PHOTO_WIDTHS.find((w) => requested <= w) ?? PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1]!;
}

const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const EXTENSIONS = Object.fromEntries(Object.entries(TYPES).map(([type, ext]) => [ext, type])) as Record<string, string>;
const FILE = /^([0-9a-f]{64})\.(jpg|png|webp|gif)$/;

export interface StoredPhoto {
  bytes: Buffer;
  contentType: string;
}

export const isStorableImageType = (contentType: string) => contentType in TYPES;

/**
 * Google place photos on disk (DATA_DIR/place-photos), so a photo costs one billed request per
 * `maxAgeMs` instead of one per view and restart. Null `maxAgeMs` keeps them until the place's
 * photo name changes.
 */
export class PlacePhotoStore {
  constructor(
    private readonly dir: string,
    private readonly maxAgeMs: number | null,
  ) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private base(photoName: string, width: number): string {
    return createHash('sha256').update(`${photoName}@${width}`).digest('hex');
  }

  read(photoName: string, width: number): StoredPhoto | null {
    const base = this.base(photoName, width);
    for (const [ext, contentType] of Object.entries(EXTENSIONS)) {
      const file = path.join(this.dir, `${base}.${ext}`);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (this.expired(stat.mtimeMs)) return null;
      try {
        return { bytes: fs.readFileSync(file), contentType };
      } catch {
        return null;
      }
    }
    return null;
  }

  write(photoName: string, width: number, photo: StoredPhoto): void {
    const ext = TYPES[photo.contentType];
    if (!ext) return;
    const base = this.base(photoName, width);
    // Another type of the same photo would shadow the new file on read.
    for (const other of Object.keys(EXTENSIONS)) fs.rmSync(path.join(this.dir, `${base}.${other}`), { force: true });
    // Written beside and renamed, so a parallel read never sees half a file.
    const tmp = path.join(this.dir, `${base}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, photo.bytes);
    fs.renameSync(tmp, path.join(this.dir, `${base}.${ext}`));
  }

  /** Removes expired photos and leftovers of interrupted writes; returns how many files went. */
  prune(now = Date.now()): number {
    let removed = 0;
    for (const name of fs.readdirSync(this.dir)) {
      const file = path.join(this.dir, name);
      try {
        const stat = fs.statSync(file);
        const leftover = !FILE.test(name) && now - stat.mtimeMs > 60 * 60 * 1000;
        if (leftover || (FILE.test(name) && this.expired(stat.mtimeMs, now))) {
          fs.rmSync(file, { force: true });
          removed++;
        }
      } catch {
        // Gone in the meantime.
      }
    }
    return removed;
  }

  private expired(mtimeMs: number, now = Date.now()): boolean {
    return this.maxAgeMs !== null && now - mtimeMs > this.maxAgeMs;
  }
}
