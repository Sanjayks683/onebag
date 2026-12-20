/**
 * Zero-dependency PNG generator creating crisp 16/48/128px OneBag tote icons.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../apps/extension/public/icons');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function insideRoundedRect(x, y, rx, ry, rw, rh, rad) {
  const cx = Math.max(rx + rad, Math.min(x, rx + rw - rad));
  const cy = Math.max(ry + rad, Math.min(y, ry + rh - rad));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= rad * rad;
}

function drawIcon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = size / 28;

  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter byte
    for (let x = 0; x < size; x += 1) {
      const px = (x + 0.5) / s;
      const py = (y + 0.5) / s;
      let r = 246;
      let g = 243;
      let b = 236;
      let a = 255;

      // Linen rounded background
      if (!insideRoundedRect(px, py, 0, 0, 28, 28, 6.5)) {
        a = 0;
      } else {
        // Tote handle arc
        const hdx = px - 14;
        const hdy = py - 9.5;
        const hDist = Math.hypot(hdx, hdy);
        if (py <= 11 && hDist >= 3.2 && hDist <= 5.4) {
          r = 31; g = 27; b = 22;
        }
        // Tote body
        if (insideRoundedRect(px, py, 5.2, 9.6, 17.6, 13.8, 3.0)) {
          r = 31; g = 27; b = 22;
          // Linen fold line
          if (py >= 14.2 && py <= 15.6 && px >= 9.2 && px <= 18.8) {
            r = 246; g = 243; b = 236;
          }
          // Burnished brass rivet dot
          if (Math.hypot(px - 14, py - 18.7) <= 1.55) {
            r = 201; g = 151; b = 90;
          }
        }
      }

      const idx = rowStart + 1 + x * 4;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(path.join(outDir, `${size}.png`), png);
}

[16, 48, 128].forEach(drawIcon);
console.log('Generated icons: 16.png, 48.png, 128.png');
