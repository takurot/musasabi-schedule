import { lunchMenuImageLimit } from '../../shared/lunch-menu';
import { hex } from '../security/password';

const maxSide = 4096;
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const pngDepths: Record<number, readonly number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const imageTypes = ['image/png', 'image/jpeg'] as const;
type ImageType = (typeof imageTypes)[number];

export const isImageType = (type: string | undefined): type is ImageType =>
  imageTypes.some((value) => value === type);

const validDimensions = (width: number, height: number) =>
  width > 0 && height > 0 && width <= maxSide && height <= maxSide;

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++)
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function crc32(bytes: Uint8Array, start: number, end: number) {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++)
    crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function isPng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length < 45 ||
    !pngSignature.every((byte, index) => bytes[index] === byte) ||
    view.getUint32(8) !== 13 ||
    view.getUint32(12) !== 0x49484452 || // IHDR
    !validDimensions(view.getUint32(16), view.getUint32(20)) ||
    !pngDepths[bytes[25]]?.includes(bytes[24]) ||
    bytes[26] !== 0 ||
    bytes[27] !== 0 ||
    bytes[28] > 1
  )
    return false;

  let hasImageData = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = view.getUint32(offset);
    const kind = view.getUint32(offset + 4);
    const checksum = offset + size + 8;
    if (checksum + 4 > bytes.length) return false;
    if (crc32(bytes, offset + 4, checksum) !== view.getUint32(checksum))
      return false;
    offset = checksum + 4;
    if (kind === 0x49444154 && size > 0) hasImageData = true; // IDAT
    if (kind === 0x49454e44)
      return hasImageData && size === 0 && offset === bytes.length; // IEND
  }
  return false;
}

function isJpeg(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 2;
  if (end < 2 || view.getUint16(0) !== 0xffd8 || view.getUint16(end) !== 0xffd9)
    return false;

  let hasFrame = false;
  for (let offset = 2; offset + 4 < end;) {
    if (bytes[offset++] !== 0xff) return false;
    while (offset < end && bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (
      offset + 2 > end ||
      marker < 0xc0 ||
      marker >= 0xf0 ||
      (marker >= 0xd0 && marker <= 0xd9)
    )
      return false;
    const size = view.getUint16(offset);
    if (size < 2 || offset + size > end) return false;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (
        hasFrame ||
        size < 11 ||
        size !== 8 + 3 * bytes[offset + 7] ||
        !validDimensions(view.getUint16(offset + 5), view.getUint16(offset + 3))
      )
        return false;
      hasFrame = true;
    }
    if (marker === 0xda) {
      return (
        hasFrame &&
        size >= 8 &&
        size === 6 + 2 * bytes[offset + 2] &&
        offset + size < end
      );
    }
    offset += size;
  }
  return false;
}

export async function readMenuImageUpload(request: Request) {
  const type = request.headers.get('Content-Type')?.toLowerCase();
  if (!request.body || !isImageType(type)) return null;
  if (Number(request.headers.get('Content-Length')) > lunchMenuImageLimit) {
    await request.body.cancel();
    return null;
  }

  const reader = request.body.getReader();
  let buffer = new Uint8Array(16 * 1024);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const nextSize = size + value.byteLength;
      if (nextSize > lunchMenuImageLimit) {
        await reader.cancel();
        return null;
      }
      if (nextSize > buffer.length) {
        const expanded = new Uint8Array(Math.max(nextSize, buffer.length * 2));
        expanded.set(buffer);
        buffer = expanded;
      }
      buffer.set(value, size);
      size = nextSize;
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = buffer.subarray(0, size);
  if (!(type === 'image/png' ? isPng(bytes) : isJpeg(bytes))) return null;
  return { bytes, type };
}

const menuImagePrefix = (teamId: string) =>
  `lunch/${encodeURIComponent(teamId)}/`;

export const isTeamMenuImageKey = (key: string, teamId: string) => {
  const prefix = menuImagePrefix(teamId);
  return (
    key.startsWith(prefix) && /^[a-f0-9]{64}$/.test(key.slice(prefix.length))
  );
};

export const lunchImageRetired = `EXISTS(
  SELECT 1 FROM lunch_image_gc WHERE image_key=? AND retired_at IS NOT NULL
)`;

export const clearLunchImageObservation = (
  db: D1Database,
  key: string,
  receipt: string,
) =>
  db
    .prepare(
      `DELETE FROM lunch_image_gc WHERE image_key=? AND retired_at IS NULL
   AND EXISTS(SELECT 1 FROM audit_logs WHERE id=?)`,
    )
    .bind(key, receipt);

export async function storeMenuImage(
  db: D1Database,
  bucket: R2Bucket,
  teamId: string,
  currentKey: string | null,
  { bytes, type }: NonNullable<Awaited<ReturnType<typeof readMenuImageUpload>>>,
) {
  const checksum = hex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  );
  const retired = (key: string) =>
    db
      .prepare(`SELECT ${lunchImageRetired} AS retired`)
      .bind(key)
      .first<number>('retired');
  const prefix = menuImagePrefix(teamId);
  let key = prefix + checksum;
  if (await retired(key)) {
    if (
      currentKey &&
      currentKey !== key &&
      isTeamMenuImageKey(currentKey, teamId)
    ) {
      const stored = await bucket.head(currentKey);
      const hash = stored?.checksums.sha256;
      if (
        hash &&
        hex(new Uint8Array(hash)) === checksum &&
        !(await retired(currentKey))
      )
        return currentKey;
    }
    key = prefix + hex(crypto.getRandomValues(new Uint8Array(32)));
  }
  const object = await bucket.put(key, bytes, {
    onlyIf: new Headers({ 'If-None-Match': '*' }),
    httpMetadata: { contentType: type },
    sha256: checksum,
  });
  const stored = object ?? (await bucket.head(key));
  if (!stored && (await retired(key))) return key;
  if (
    stored?.size !== bytes.byteLength ||
    stored.httpMetadata?.contentType !== type
  )
    throw new Error('Lunch image write did not commit');
  return key;
}
