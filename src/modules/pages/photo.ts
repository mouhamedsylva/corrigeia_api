import sharp from 'sharp';
import { unprocessable } from '../../common/http/errors.js';

export interface Photo {
  data: Buffer;
  width: number;
  height: number;
}

/** Long side, in pixels: enough to read handwriting, and no more tokens than needed. */
const MAX_SIDE = 1600;
const TARGET_BYTES = 400_000;
const QUALITIES = [80, 70, 60, 50];
const ACCEPTED = new Set(['jpeg', 'png', 'webp']);
/** Refuses "decompression bombs": a tiny file that expands to a huge bitmap. */
const MAX_PIXELS = 60_000_000;

/**
 * Turns an uploaded photo into an upright JPEG of at most about 400 KB.
 * Re-encoding also drops the metadata (GPS position, phone model…).
 */
export async function normalizePhoto(input: Buffer): Promise<Photo> {
  try {
    const options = { limitInputPixels: MAX_PIXELS };
    const { format } = await sharp(input, options).metadata();
    if (!format || !ACCEPTED.has(format)) throw new Error('format');

    // Decode and resize once; only the JPEG encoding is tried again.
    const { data: pixels, info } = await sharp(input, options)
      .rotate()
      .resize({
        width: MAX_SIDE,
        height: MAX_SIDE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .raw()
      .toBuffer({ resolveWithObject: true });

    let data = input;
    for (const quality of QUALITIES) {
      data = await sharp(pixels, {
        raw: {
          width: info.width,
          height: info.height,
          channels: info.channels,
        },
      })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (data.length <= TARGET_BYTES) break;
    }
    return { data, width: info.width, height: info.height };
  } catch {
    throw unprocessable(
      'image_unreadable',
      'Photo illisible : envoyez une image JPEG, PNG ou WebP.',
    );
  }
}
