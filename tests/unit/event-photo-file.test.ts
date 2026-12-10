import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PhotoPreparationError,
  prepareEventPhoto,
} from '../../src/client/lib/event-photo-file';
import { lunchMenuImageLimit } from '../../src/shared/lunch-menu';

const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaPgPAAIDAYAkYfWXAAAAAElFTkSuQmCC',
  'base64',
);

function pngHeader(width: number, height: number) {
  const bytes = Uint8Array.from(tinyPng);
  const header = new DataView(bytes.buffer);
  header.setUint32(16, width);
  header.setUint32(20, height);
  return bytes;
}

function jpegFrame(marker = 0xc0) {
  // One 1×1, 8-bit frame. These tests exercise the file header, not JPEG decoding.
  return new Uint8Array([
    0xff,
    0xff,
    marker,
    0,
    11,
    8,
    0,
    1,
    0,
    1,
    1,
    1,
    0x11,
    0,
    0xff,
    0xd9,
  ]);
}

function jpegFile(...segments: BlobPart[]) {
  return new File([new Uint8Array([0xff, 0xd8]), ...segments], 'photo.jpg', {
    type: 'image/jpeg',
  });
}

function browserImage(encoded: (Blob | null)[], width = 4200, height = 2800) {
  const bitmap = { width, height, close: vi.fn() };
  const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => context),
    toBlob: vi.fn((callback: (blob: Blob | null) => void) =>
      callback(encoded.shift() ?? null),
    ),
  };
  const decode = vi.fn().mockResolvedValue(bitmap);
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('document', { createElement: vi.fn(() => canvas) });
  return { canvas, bitmap, decode, context };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('event photo preparation', () => {
  it('passes a compatible PNG through untouched and supplies a missing MIME type', async () => {
    const defined = new File([tinyPng], 'photo.png', { type: 'image/png' });
    expect(await prepareEventPhoto(defined)).toBe(defined);

    const untyped = new File([tinyPng], 'photo.png');
    const typed = await prepareEventPhoto(untyped);
    expect(typed.name).toBe(untyped.name);
    expect(typed.type).toBe('image/png');
    expect(await typed.arrayBuffer()).toEqual(await untyped.arrayBuffer());
  });

  it.each([
    [
      'unsupported type',
      new File(['ftypheic'], 'photo.heic', { type: 'image/heic' }),
    ],
    [
      'mismatched MIME',
      new File([tinyPng], 'photo.jpg', { type: 'image/jpeg' }),
    ],
    [
      'incomplete JPEG signature',
      new File([new Uint8Array([0xff])], 'photo.jpg'),
    ],
  ])('rejects %s', async (_label, file) => {
    await expect(prepareEventPhoto(file)).rejects.toThrow(
      'JPEGまたはPNGの写真',
    );
  });

  it.each([
    ['truncated header', tinyPng.subarray(0, 20)],
    [
      'invalid chunk length',
      Uint8Array.from(tinyPng, (byte, index) => (index === 11 ? 12 : byte)),
    ],
    [
      'missing IHDR',
      Uint8Array.from(tinyPng, (byte, index) => (index === 12 ? 0 : byte)),
    ],
    ['zero width', pngHeader(0, 1)],
    ['zero height', pngHeader(1, 0)],
  ])('rejects PNGs with %s before decode', async (_label, bytes) => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    const file = new File([bytes], 'broken.png', { type: 'image/png' });
    await expect(prepareEventPhoto(file)).rejects.toThrow(
      '画像を読み込めませんでした',
    );
    expect(decode).not.toHaveBeenCalled();
  });

  it.each([0xc0, 0xc1, 0xc2])(
    'accepts the dimensions of JPEG frame marker %i',
    async (marker) => {
      const file = jpegFile(jpegFrame(marker));
      expect(await prepareEventPhoto(file)).toBe(file);
    },
  );

  it.each([
    ['data before a marker', [0x00, 0xff, 0xc0, 0, 11]],
    ['truncated marker fill', [0xff, 0xff, 0xff, 0xff, 0xff]],
    ['start of scan without a frame', [0xff, 0xda, 0, 2, 0]],
    ['end of image without a frame', [0xff, 0xd9, 0, 2, 0]],
    ['invalid segment length', [0xff, 0xe1, 0, 1, 0]],
    ['truncated segment', [0xff, 0xe1, 0, 50, 0]],
    ['short frame', [0xff, 0xc0, 0, 3, 0]],
  ])('rejects a malformed JPEG with %s', async (_label, bytes) => {
    await expect(
      prepareEventPhoto(jpegFile(new Uint8Array(bytes))),
    ).rejects.toThrow('画像を読み込めませんでした');
  });

  it('bounds input bytes, edge length and total pixels before decode', async () => {
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    const tooBig = new File(
      [new Uint8Array(16 * lunchMenuImageLimit + 1)],
      'huge.png',
    );
    for (const file of [
      tooBig,
      new File([pngHeader(8193, 1)], 'wide.png'),
      new File([pngHeader(6000, 5000)], 'dense.png'),
    ]) {
      await expect(prepareEventPhoto(file)).rejects.toThrow(
        '画像が大きすぎます',
      );
    }
    expect(decode).not.toHaveBeenCalled();
  });

  it('finds a JPEG frame past large metadata within the input limit', async () => {
    const metadata = new Uint8Array(65_537);
    metadata.set([0xff, 0xe1, 0xff, 0xff]);
    const file = jpegFile(...Array<BlobPart>(17).fill(metadata), jpegFrame());
    expect(file.size).toBeGreaterThan(lunchMenuImageLimit);
    const { decode, bitmap } = browserImage(
      [new Blob(['re-encoded'], { type: 'image/jpeg' })],
      1,
      1,
    );
    const prepared = await prepareEventPhoto(file);
    expect(prepared.type).toBe('image/jpeg');
    expect(await prepared.text()).toBe('re-encoded');
    expect(decode).toHaveBeenCalledWith(file);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it('resizes a large photo, retries within the size limit and releases the working image', async () => {
    const output = new Blob(['valid JPEG result'], { type: 'image/jpeg' });
    const { bitmap, canvas, context } = browserImage([
      new Blob([new Uint8Array(lunchMenuImageLimit + 1)], {
        type: 'image/jpeg',
      }),
      new Blob(['unexpected encoder format'], { type: 'image/png' }),
      output,
    ]);
    const prepared = await prepareEventPhoto(
      new File([pngHeader(4200, 2800)], 'large.png'),
    );
    expect(prepared.type).toBe('image/jpeg');
    expect(prepared.size).toBe(output.size);
    expect(context.fillStyle).toBe('white');
    expect(context.drawImage.mock.calls).toEqual([
      [bitmap, 0, 0, 2048, 1365],
      [bitmap, 0, 0, 1440, 960],
      [bitmap, 0, 0, 1024, 683],
    ]);
    expect(context.fillRect).toHaveBeenCalledTimes(3);
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect([canvas.width, canvas.height]).toEqual([1, 1]);
  });

  it('reports decode and render failures and closes the bitmap when available', async () => {
    const file = new File([pngHeader(4200, 2800)], 'large.png');
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error()));
    await expect(prepareEventPhoto(file)).rejects.toThrow(
      PhotoPreparationError,
    );

    const missingContext = browserImage([]);
    // Browsers may fail to allocate a rendering context.
    vi.stubGlobal('document', {
      createElement: () => ({
        ...missingContext.canvas,
        getContext: () => null,
      }),
    });
    await expect(prepareEventPhoto(file)).rejects.toThrow(
      '画像を読み込めませんでした',
    );
    expect(missingContext.bitmap.close).toHaveBeenCalledOnce();

    const encodingFailed = browserImage([null, null, null]);
    await expect(prepareEventPhoto(file)).rejects.toThrow('画像が大きすぎます');
    expect(encodingFailed.canvas.toBlob).toHaveBeenCalledTimes(3);
    expect(encodingFailed.bitmap.close).toHaveBeenCalledOnce();
    expect([encodingFailed.canvas.width, encodingFailed.canvas.height]).toEqual(
      [1, 1],
    );
  });
});
