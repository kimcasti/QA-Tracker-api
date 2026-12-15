import pngjs from 'pngjs';

const { PNG } = pngjs;
const HEADER = 32;
const GAP = 4;
const FONT = {
  A: [14, 17, 17, 31, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  T: [31, 4, 4, 4, 4, 4, 4],
  E: [31, 16, 16, 30, 16, 16, 31],
  S: [15, 16, 16, 14, 1, 1, 30],
  D: [30, 17, 17, 17, 17, 17, 30],
  P: [30, 17, 17, 30, 16, 16, 16],
  U: [17, 17, 17, 17, 17, 17, 14],
  F: [31, 16, 16, 30, 16, 16, 16],
  L: [16, 16, 16, 16, 16, 16, 31],
  O: [14, 17, 17, 17, 17, 17, 14],
};

function decode(buffer) {
  if (buffer.length < 24 || buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw new Error('PNG requerido');
  const width = buffer.readUInt32BE(16),
    height = buffer.readUInt32BE(20);
  if (!width || !height || width > 4096 || height > 8192 || width * height > 8_000_000)
    throw new Error('PNG demasiado grande');
  return PNG.sync.read(buffer);
}

function pixel(png, x, y, color) {
  if (x < png.width && y < png.height) png.data.set(color, (png.width * y + x) * 4);
}

function header(png, y, text) {
  for (let row = y; row < y + HEADER; row++) {
    for (let x = 0; x < png.width; x++) pixel(png, x, row, [26, 39, 84, 255]);
  }
  for (const [index, character] of [...text].entries()) {
    for (const [row, bits] of FONT[character].entries()) {
      for (let col = 0; col < 5; col++)
        if (bits & (1 << (4 - col))) {
          for (let dy = 0; dy < 2; dy++)
            for (let dx = 0; dx < 2; dx++) {
              pixel(
                png,
                12 + index * 12 + col * 2 + dx,
                y + 9 + row * 2 + dy,
                [255, 255, 255, 255],
              );
            }
        }
    }
  }
}

/** Mantiene el contrato de una imagen por caso de QA Tracker. */
export function comparisonPng(beforeBuffer, afterBuffer, failed = false) {
  const before = decode(beforeBuffer),
    after = decode(afterBuffer);
  const width = Math.max(128, before.width, after.width);
  const height = before.height + after.height + HEADER * 2 + GAP;
  if (width * height > 16_000_000) throw new Error('Comparativa demasiado grande');
  const sheet = new PNG({ width, height });
  sheet.data.fill(255);
  header(sheet, 0, 'ANTES');
  PNG.bitblt(
    before,
    sheet,
    0,
    0,
    before.width,
    before.height,
    Math.floor((width - before.width) / 2),
    HEADER,
  );
  const second = HEADER + before.height + GAP;
  header(sheet, second, failed ? 'FALLO' : 'DESPUES');
  PNG.bitblt(
    after,
    sheet,
    0,
    0,
    after.width,
    after.height,
    Math.floor((width - after.width) / 2),
    second + HEADER,
  );
  return PNG.sync.write(sheet);
}
