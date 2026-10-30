import { afterEach, describe, expect, it, vi } from 'vitest';
import { downscaleImage, imageFileName } from './image';

/** jsdom has no image decoding or canvas: stand-ins that record what the scaling asks of them. */
function stubCanvas(width: number, height: number) {
  const close = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width, height, close })),
  );
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
    type,
  ) {
    callback(new Blob([`${this.width}x${this.height}`], { type }));
  });
  return { drawImage, toBlob, close };
}

describe('cover downscale', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fits the longest edge into 2400 px and keeps JPEG as JPEG', async () => {
    const { drawImage, toBlob, close } = stubCanvas(4800, 3200);
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    const result = await downscaleImage(file);
    expect(createImageBitmap).toHaveBeenCalledWith(file, { imageOrientation: 'from-image' });
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2400, 1600);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.85);
    expect(result.type).toBe('image/jpeg');
    expect(close).toHaveBeenCalled();
    expect(imageFileName(result)).toBe('titelbild.jpg');
  });

  it('never scales up, and writes PNG and WebP as WebP', async () => {
    const { drawImage, toBlob } = stubCanvas(800, 1200);
    const result = await downscaleImage(new File(['x'], 'a.png', { type: 'image/png' }));
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 800, 1200);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.85);
    expect(imageFileName(result)).toBe('titelbild.webp');
  });

  it('fails when the image cannot be decoded', async () => {
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new DOMException('broken', 'InvalidStateError');
      }),
    );
    await expect(downscaleImage(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).rejects.toThrow('broken');
  });
});
