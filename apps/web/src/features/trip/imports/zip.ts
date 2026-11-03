import { unzipSync } from 'fflate';

/** A file to parse: a picked file, or an entry of a picked zip. */
export interface ExportFile {
  /** The file name, or the entry's path inside its zip ("Takeout/Fit/…/Daily activity metrics.csv"). */
  name: string;
  text: () => Promise<string>;
}

const READABLE = /\.(csv|json|gpx)$/i;

/** A zip is read whole into the tab's memory: beyond this, the export should be made smaller. */
export const MAX_ZIP_BYTES = 1024 * 1024 * 1024;
/** One file (or zip entry) unpacked: a year of Timeline is far below; more is no export of ours (or a zip bomb). */
export const MAX_ENTRY_BYTES = 512 * 1024 * 1024;

const tooLarge = (name: string) =>
  new Error(
    `„${name}“ ist zu groß für den Import im Browser – bitte nur die nötigen Teile exportieren (z. B. nur „Fit“ oder einzelne Monate)`,
  );

const stripBom = (text: string) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** A file's bytes; FileReader where Blob.arrayBuffer is missing (older browsers, jsdom). */
function readBytes(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Die Datei konnte nicht gelesen werden'));
    reader.readAsArrayBuffer(file);
  });
}

const decode = (bytes: Uint8Array) => stripBom(new TextDecoder('utf-8').decode(bytes));

/**
 * The files to parse: zips expanded to their CSV, JSON and GPX entries (those `accept` lets through),
 * other files as they are. Entries are filtered by name before they are inflated, so a Takeout zip's
 * photos or its huge raw location records never take memory.
 */
export async function readExportFiles(files: File[], accept: (name: string) => boolean = () => true): Promise<ExportFile[]> {
  const out: ExportFile[] = [];
  for (const file of files) {
    if (!/\.zip$/i.test(file.name)) {
      if (file.size > MAX_ENTRY_BYTES) throw tooLarge(file.name);
      out.push({ name: file.name, text: () => readBytes(file).then(decode) });
      continue;
    }
    if (file.size > MAX_ZIP_BYTES) throw tooLarge(file.name);
    let entries: Record<string, Uint8Array>;
    let oversized: string | null = null;
    try {
      entries = unzipSync(await readBytes(file), {
        filter: (entry) => {
          if (!READABLE.test(entry.name) || !accept(entry.name)) return false;
          // What the entry says it unpacks to: refused before inflating.
          if (entry.originalSize > MAX_ENTRY_BYTES) oversized ??= entry.name;
          return entry.originalSize <= MAX_ENTRY_BYTES;
        },
      });
    } catch {
      throw new Error(`Die ZIP-Datei „${file.name}“ konnte nicht entpackt werden`);
    }
    if (oversized) throw tooLarge(baseName(oversized));
    for (const [name, bytes] of Object.entries(entries)) out.push({ name, text: async () => decode(bytes) });
  }
  return out;
}

/** The last part of a path ("Takeout/Fit/x.csv" → "x.csv"). */
export const baseName = (name: string) => name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
