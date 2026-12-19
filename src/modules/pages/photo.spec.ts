import sharp from 'sharp';
import { normalizePhoto } from './photo.js';

const noise = (width: number, height: number) =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#fff',
      noise: { type: 'gaussian', mean: 160, sigma: 60 },
    },
  });

describe('normalizePhoto', () => {
  it('turns the photo upright, shrinks it and drops its metadata', async () => {
    const input = await noise(3000, 2000)
      .withExif({ IFD0: { Make: 'Tecno' } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const photo = await normalizePhoto(input);
    // Orientation 6: the camera was held upright, so the page is taller than wide.
    expect([photo.width, photo.height]).toEqual([1067, 1600]);
    const meta = await sharp(photo.data).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 1067, height: 1600 });
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(photo.data.length).toBeLessThan(input.length);
  });

  it('does not enlarge a small photo', async () => {
    const photo = await normalizePhoto(await noise(400, 300).png().toBuffer());
    expect([photo.width, photo.height]).toEqual([400, 300]);
  });

  it.each([
    ['text', Buffer.from('not an image')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['nothing', Buffer.alloc(0)],
  ])('refuses %s', async (_name, input) => {
    await expect(normalizePhoto(input)).rejects.toMatchObject({ status: 422 });
  });
});
