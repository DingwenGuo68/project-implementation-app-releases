// Prepares the desktop package: the App page (app/index.html from the standalone build),
// the editor read/write bundle (build/editor-ops.js) and the app icon (build/icon.png).
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const desktop = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const appRoot = path.dirname(desktop);
const standalone = path.join(appRoot, '打开原型.html');

if (process.argv.includes('--build-app') || !fs.existsSync(standalone)) execSync('npm run build', { cwd: appRoot, stdio: 'inherit' });
fs.mkdirSync(path.join(desktop, 'app'), { recursive: true });
fs.copyFileSync(standalone, path.join(desktop, 'app', 'index.html'));

fs.mkdirSync(path.join(desktop, 'build'), { recursive: true });
const ops = await build({
  entryPoints: [path.join(desktop, 'editor-ops-entry.mjs')],
  bundle: true, format: 'iife', target: 'es2020', write: false, charset: 'utf8', minify: true,
});
fs.writeFileSync(path.join(desktop, 'build', 'editor-ops.js'), ops.outputFiles[0].text);

// Icon: the App's red tile with a white 2×2 grid, drawn directly as a 256×256 PNG.
function icon(size = 256) {
  const px = Buffer.alloc(size * size * 4);
  const inRounded = (x, y, x0, y0, x1, y1, r) => {
    if (x < x0 || x >= x1 || y < y0 || y >= y1) return false;
    const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  const s = size / 256;
  const cells = [[60, 60], [140, 60], [60, 140], [140, 140]];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    if (!inRounded(x + 0.5, y + 0.5, 8 * s, 8 * s, 248 * s, 248 * s, 52 * s)) continue;
    const outer = cells.some(([cx, cy]) => inRounded(x + 0.5, y + 0.5, cx * s, cy * s, (cx + 56) * s, (cy + 56) * s, 10 * s));
    const inner = cells.some(([cx, cy]) => inRounded(x + 0.5, y + 0.5, (cx + 12) * s, (cy + 12) * s, (cx + 44) * s, (cy + 44) * s, 4 * s));
    const white = outer && !inner;
    px[i] = white ? 255 : 0xc8; px[i + 1] = white ? 255 : 0x37; px[i + 2] = white ? 255 : 0x2d; px[i + 3] = 255;
  }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
fs.writeFileSync(path.join(desktop, 'build', 'icon.png'), icon());
console.log('desktop prepared: app/index.html, build/editor-ops.js, build/icon.png');
