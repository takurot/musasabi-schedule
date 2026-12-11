import { lunchMenuImageLimit } from '../../shared/lunch-menu';

const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
const inputByteLimit = 16 * lunchMenuImageLimit;
const inputPixelLimit = 25_000_000;
const inputSideLimit = 8192;
const uploadSideLimit = 4096;
const formatError = 'JPEGまたはPNGの写真を選んでください。';
const sizeError = '画像が大きすぎます。小さい写真を選んでください。';
const decodeError =
  '画像を読み込めませんでした。別のJPEGまたはPNGを選んでください。';

export class PhotoPreparationError extends Error {}

function jpegDimensions(bytes: DataView) {
  for (let offset = 2; offset + 4 < bytes.byteLength;) {
    if (bytes.getUint8(offset++) !== 0xff) break;
    while (offset < bytes.byteLength && bytes.getUint8(offset) === 0xff)
      offset++;
    if (offset + 3 > bytes.byteLength) break;
    const marker = bytes.getUint8(offset++);
    if (marker === 0xda || marker === 0xd9) break;
    const length = bytes.getUint16(offset);
    if (length < 2 || offset + length > bytes.byteLength) break;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8) break;
      return {
        width: bytes.getUint16(offset + 5),
        height: bytes.getUint16(offset + 3),
      };
    }
    offset += length;
  }
}

export async function prepareEventPhoto(file: File): Promise<File> {
  if (file.size > inputByteLimit) throw new PhotoPreparationError(sizeError);
  const header = new Uint8Array(await file.slice(0, 24).arrayBuffer());
  const isPng = pngSignature.every((byte, index) => header[index] === byte);
  const isJpeg = header[0] === 0xff && header[1] === 0xd8;
  const type = isPng ? 'image/png' : isJpeg ? 'image/jpeg' : undefined;
  if (!type || (file.type && file.type !== type))
    throw new PhotoPreparationError(formatError);
  const headerView = new DataView(header.buffer);
  let dimensions = isPng
    ? header.length === 24 &&
      headerView.getUint32(8) === 13 &&
      headerView.getUint32(12) === 0x49484452 && {
        width: headerView.getUint32(16),
        height: headerView.getUint32(20),
      }
    : jpegDimensions(
        new DataView(await file.slice(0, lunchMenuImageLimit).arrayBuffer()),
      );
  if (!isPng && !dimensions && file.size > lunchMenuImageLimit) {
    // Metadata may precede the JPEG frame header. The input cap also bounds this scan.
    dimensions = jpegDimensions(new DataView(await file.arrayBuffer()));
  }
  if (!dimensions || !dimensions.width || !dimensions.height)
    throw new PhotoPreparationError(decodeError);
  const { width, height } = dimensions;
  if (
    Math.max(width, height) > inputSideLimit ||
    width * height > inputPixelLimit
  )
    throw new PhotoPreparationError(sizeError);

  const image = file.type ? file : new File([file], file.name, { type });
  if (
    file.size <= lunchMenuImageLimit &&
    Math.max(width, height) <= uploadSideLimit
  )
    return image;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(image);
  } catch {
    throw new PhotoPreparationError(decodeError);
  }
  const canvas = document.createElement('canvas');
  try {
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new PhotoPreparationError(decodeError);
    for (const [maxSide, quality] of [
      [2048, 0.84],
      [1440, 0.75],
      [1024, 0.7],
    ]) {
      const scale = Math.min(
        1,
        maxSide / Math.max(bitmap.width, bitmap.height),
      );
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      );
      if (blob?.type === 'image/jpeg' && blob.size <= lunchMenuImageLimit)
        return new File([blob], 'photo.jpg', { type: blob.type });
    }
    throw new PhotoPreparationError(sizeError);
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 1;
  }
}
