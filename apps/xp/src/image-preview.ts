import fs from 'node:fs/promises';
import sharp from 'sharp';
import { imageDimensionsAreSafe, parseSafeImageMetadata, SAFE_IMAGE_MAX_PIXELS } from './image-metadata.js';

export const XP_UPLOAD_MAX_BYTES = 3 * 1024 * 1024;
type Size = 'avatar' | 'full';
const PREVIEW_EDGE = { avatar: 192, full: 1600 };
const CACHE_LIMIT = 8 * 1024 * 1024;
const cache = new Map<string, Buffer>();
const inFlight = new Map<string, Promise<Buffer>>();
let cacheBytes = 0;

export async function photoPreview(input: Buffer, size: Size, newUpload = false): Promise<Buffer> {
  if (input.length === 0 || input.length > XP_UPLOAD_MAX_BYTES) {
    throw new Error('A foto precisa ter até 3 MB.');
  }
  const dimensions = parseSafeImageMetadata(input);
  if (!imageDimensionsAreSafe(dimensions, newUpload ? 80 : 1)) {
    throw new Error('A foto deve ter entre 80 e 8192 px por lado e no máximo 40 megapixels.');
  }
  // Decode before accepting an upload. Only the resized, auto-oriented copy is sent
  // to the browser. Sharp strips the original metadata, including GPS, by default.
  try {
    const edge = PREVIEW_EDGE[size];
    return await sharp(input, { limitInputPixels: SAFE_IMAGE_MAX_PIXELS, failOn: 'warning' })
      .autoOrient()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: size === 'avatar' ? 82 : 86 })
      .toBuffer();
  } catch {
    throw new Error('Não foi possível ler a foto. Escolha outro arquivo JPG, PNG ou WEBP.');
  }
}

// Authorization and the active profile check always happen before this private
// cache. Bound both the number of small avatars and the total bytes of large views.
export async function readPhotoPreview(file: string, size: Size): Promise<Buffer> {
  const info = await fs.lstat(file);
  if (!info.isFile() || !info.size || info.size > XP_UPLOAD_MAX_BYTES) throw new Error('Foto inválida.');
  const key = [file, info.mtimeMs, info.size, size].join(':');
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = inFlight.get(key);
  if (pending) return pending;
  if (inFlight.size >= 32) throw new Error('Fotos temporariamente indisponíveis.');
  const request = fs.readFile(file).then(data => photoPreview(data, size));
  inFlight.set(key, request);
  try {
    const result = await request;
    if (result.length <= CACHE_LIMIT) {
      while (cache.size >= 128 || cacheBytes + result.length > CACHE_LIMIT) {
        const oldest = cache.entries().next().value;
        if (!oldest) break;
        cache.delete(oldest[0]);
        cacheBytes -= oldest[1].length;
      }
      cache.set(key, result);
      cacheBytes += result.length;
    }
    return result;
  } finally {
    inFlight.delete(key);
  }
}
