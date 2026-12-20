import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const output = join(process.cwd(), 'src-tauri', 'icons');
mkdirSync(output, { recursive: true });

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])));
  return Buffer.concat([length, typeBytes, data, crc]);
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSq));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function roundedRectAlpha(x, y, radius = 0.18) {
  const left = 0.02;
  const right = 0.98;
  const top = 0.02;
  const bottom = 0.98;
  if (x < left || x > right || y < top || y > bottom) return 0;
  const corners = [
    [left + radius, top + radius],
    [right - radius, top + radius],
    [left + radius, bottom - radius],
    [right - radius, bottom - radius],
  ];
  const insideCenter = x >= left + radius && x <= right - radius && y >= top + radius && y <= bottom - radius;
  if (insideCenter) return 255;
  const nearest = corners.reduce((best, [cx, cy]) => {
    const distance = Math.hypot(x - cx, y - cy);
    return distance < best.distance ? { distance, cx, cy } : best;
  }, { distance: Infinity, cx: 0, cy: 0 });
  return nearest.distance <= radius ? 255 : 0;
}

function pixel(x, y) {
  const alpha = roundedRectAlpha(x, y);
  if (alpha === 0) return [0, 0, 0, 0];

  const segments = [
    [0.25, 0.72, 0.25, 0.28],
    [0.25, 0.28, 0.5, 0.58],
    [0.5, 0.58, 0.75, 0.28],
    [0.75, 0.28, 0.75, 0.72],
  ];
  const onM = segments.some((s) => distanceToSegment(x, y, ...s) < 0.055);
  return onM ? [247, 246, 243, 255] : [32, 35, 31, 255];
}

function png(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  let offset = 0;
  for (let y = 0; y < size; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = pixel((x + 0.5) / size, (y + 0.5) / size);
      raw[offset++] = r;
      raw[offset++] = g;
      raw[offset++] = b;
      raw[offset++] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [32, 128, 256]) {
  const name = size === 256 ? '128x128@2x.png' : `${size}x${size}.png`;
  writeFileSync(join(output, name), png(size));
}

const iconPng = png(256);
const ico = Buffer.alloc(22);
ico.writeUInt16LE(0, 0);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(1, 4);
ico[6] = 0;
ico[7] = 0;
ico.writeUInt16LE(1, 8);
ico.writeUInt16LE(32, 10);
ico.writeUInt32LE(iconPng.length, 14);
ico.writeUInt32LE(22, 18);
writeFileSync(join(output, 'icon.ico'), Buffer.concat([ico, iconPng]));

console.log(`Generated icons in ${output}`);
