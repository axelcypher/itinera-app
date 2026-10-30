import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import type { FastifyBaseLogger } from 'fastify';

/** Attachment and cover files on disk, named by random keys; the original filename lives only in the database. */
export class UploadStorage {
  constructor(private readonly dir: string) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private static readonly KEY = /^[0-9a-f-]{36}$/;

  private resolve(key: string): string {
    if (!UploadStorage.KEY.test(key)) throw new Error(`Invalid storage key: ${key}`);
    return path.join(this.dir, key);
  }

  /** Streams to disk; the caller checks `truncated` (multipart size limit hit) and discards the file then. */
  async save(stream: Readable): Promise<{ key: string; size: number }> {
    const key = randomUUID();
    const file = this.resolve(key);
    let size = 0;
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
    });
    try {
      await pipeline(stream, fs.createWriteStream(file, { flags: 'wx' }));
    } catch (error) {
      await fsp.rm(file, { force: true });
      throw error;
    }
    return { key, size };
  }

  open(key: string): fs.ReadStream {
    return fs.createReadStream(this.resolve(key));
  }

  /** The first `bytes` bytes of a file (fewer when it is shorter), e.g. to check its type by its signature. */
  async head(key: string, bytes: number): Promise<Buffer> {
    const handle = await fsp.open(this.resolve(key), 'r');
    try {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async remove(key: string): Promise<void> {
    await fsp.rm(this.resolve(key), { force: true });
  }

  /** For cleanup after the database already changed: a stuck file is logged, never turned into an error. */
  async removeQuietly(key: string, log: FastifyBaseLogger): Promise<void> {
    try {
      await this.remove(key);
    } catch (error) {
      log.warn({ err: error, key }, 'could not remove upload file');
    }
  }

  /** Deletes files no attachment or cover points to (left over from crashes mid-upload). */
  async sweepOrphans(knownKeys: Set<string>, log: FastifyBaseLogger): Promise<number> {
    const files = await fsp.readdir(this.dir);
    const orphans = files.filter((name) => UploadStorage.KEY.test(name) && !knownKeys.has(name));
    await Promise.all(orphans.map((key) => this.removeQuietly(key, log)));
    if (orphans.length > 0) log.info({ count: orphans.length }, 'removed orphaned upload files');
    return orphans.length;
  }
}
