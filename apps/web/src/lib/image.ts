/** Image types a cover upload accepts (the server checks the bytes again). */
export const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
/** Longest edge of an uploaded cover: sharp on a wide header, a fraction of a camera original's size. */
export const COVER_MAX_EDGE = 2400;
const QUALITY = 0.85;

/**
 * Scales an image down in the browser (the server has no image library) and re-encodes it, which
 * also drops its metadata, the camera's location among it. JPEG stays JPEG; PNG and WebP become WebP,
 * which keeps transparency (browsers that cannot write WebP produce PNG, which the server accepts too).
 */
export async function downscaleImage(file: Blob, maxEdge = COVER_MAX_EDGE): Promise<Blob> {
  // With the EXIF orientation applied, so portrait photos stay upright.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas not available');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Image could not be encoded'))), type, QUALITY),
    );
  } finally {
    bitmap.close();
  }
}

/** A file name for the encoded image, for the upload's form data. */
export const imageFileName = (blob: Blob) =>
  `titelbild.${blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/png' ? 'png' : 'webp'}`;
