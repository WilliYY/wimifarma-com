import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { imageDimensionsAreSafe, parseSafeImageMetadata } from './image-metadata.js';
import { photoPreview, readPhotoPreview, XP_UPLOAD_MAX_BYTES } from './image-preview.js';

test('le dimensoes de PNG sem decodificar conteudo arbitrario', () => {
  const buffer = Buffer.alloc(24);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'ascii');
  buffer.writeUInt32BE(320, 16);
  buffer.writeUInt32BE(240, 20);

  assert.deepEqual(parseSafeImageMetadata(buffer), { type: 'png', width: 320, height: 240 });
});

test('le dimensoes de JPEG percorrendo apenas segmentos limitados', () => {
  const buffer = Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x64, 0x00, 0xc8, 0x03, 0x00, 0x00, 0x00,
    0xff, 0xd9,
  ]);

  assert.deepEqual(parseSafeImageMetadata(buffer), { type: 'jpg', width: 200, height: 100 });
});

test('le dimensoes de WEBP VP8X', () => {
  const buffer = Buffer.alloc(30);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(22, 4);
  buffer.write('WEBP', 8, 'ascii');
  buffer.write('VP8X', 12, 'ascii');
  buffer.writeUInt32LE(10, 16);
  buffer.writeUIntLE(639, 24, 3);
  buffer.writeUIntLE(479, 27, 3);

  assert.deepEqual(parseSafeImageMetadata(buffer), { type: 'webp', width: 640, height: 480 });
});

test('rejeita formatos fora da lista mesmo quando possuem dimensoes internas', () => {
  const forbidden = [
    Buffer.from('69636e7300000010', 'hex'),
    Buffer.from('0000000c4a584c20', 'hex'),
    Buffer.from('000000186674797068656963', 'hex'),
  ];

  for (const buffer of forbidden) {
    assert.throws(() => parseSafeImageMetadata(buffer), /JPG, PNG ou WEBP/);
  }
});

test('rejeita JPEG truncado sem repetir leitura indefinidamente', () => {
  const buffer = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]);
  assert.throws(() => parseSafeImageMetadata(buffer), /JPG, PNG ou WEBP/);
});

test('limita dimensoes e total de pixels para evitar imagem de descompressao excessiva', () => {
  assert.equal(imageDimensionsAreSafe({ type: 'png', width: 800, height: 800 }), true);
  assert.equal(imageDimensionsAreSafe({ type: 'png', width: 79, height: 800 }), false);
  assert.equal(imageDimensionsAreSafe({ type: 'png', width: 8193, height: 100 }), false);
  assert.equal(imageDimensionsAreSafe({ type: 'png', width: 8000, height: 6000 }), false);
});

test('o avatar e a foto inteira preservam o enquadramento e a orientação sem expor EXIF', async () => {
  const input = await sharp({ create: { width: 2048, height: 1024, channels: 3, background: '#4466cc' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const original = Buffer.from(input);
  const thumb = await photoPreview(input, 'avatar', true);
  const full = await photoPreview(input, 'full');
  assert.deepEqual(parseSafeImageMetadata(thumb), { type: 'webp', width: 96, height: 192 });
  assert.deepEqual(parseSafeImageMetadata(full), { type: 'webp', width: 800, height: 1600 });
  assert.ok(thumb.length < input.length);
  assert.equal((await sharp(full).metadata()).exif, undefined);
  assert.deepEqual(input, original);
});

test('recusa conteúdo incompleto após o cabeçalho, arquivo excessivo e upload pequeno', async () => {
  const image = await sharp({ create: { width: 80, height: 120, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.equal(parseSafeImageMetadata(image.subarray(0, 24)).width, 80);
  await assert.rejects(photoPreview(image.subarray(0, 24), 'avatar', true), /ler a foto/);
  await assert.rejects(photoPreview(Buffer.alloc(XP_UPLOAD_MAX_BYTES + 1), 'avatar', true), /3 MB/);
  const small = await sharp(image).resize(40).webp().toBuffer();
  await assert.rejects(photoPreview(small, 'avatar', true), /80 e 8192/);
  assert.deepEqual(parseSafeImageMetadata(await photoPreview(small, 'avatar')), { type: 'webp', width: 40, height: 60 });
});

test('reutiliza a miniatura e invalida o cache quando o original é trocado ou removido', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'xp-preview-'));
  const file = path.join(folder, 'fixture.png');
  try {
    const source = await sharp({ create: { width: 400, height: 100, channels: 4, background: '#12fe56' } }).png().toBuffer();
    await fs.writeFile(file, source);
    const [first, second] = await Promise.all([readPhotoPreview(file, 'avatar'), readPhotoPreview(file, 'avatar')]);
    assert.equal(first, second);
    assert.equal(first, await readPhotoPreview(file, 'avatar'));
    assert.equal(parseSafeImageMetadata(first).width, 192);
    assert.equal(parseSafeImageMetadata(await readPhotoPreview(file, 'full')).width, 400);
    assert.deepEqual(await fs.readFile(file), source);
    await fs.writeFile(file, await sharp(source).resize(140).png().toBuffer());
    assert.equal(parseSafeImageMetadata(await readPhotoPreview(file, 'avatar')).width, 140);
    await fs.unlink(file);
    await assert.rejects(readPhotoPreview(file, 'avatar'), { code: 'ENOENT' });
  } finally {
    await fs.rm(file, { force: true });
    await fs.rmdir(folder);
  }
});
