import fs from 'node:fs';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

const ROOT = process.cwd();
const LOW_IMG = path.join(ROOT, 'src/assets/images/rank_badges_low_1798616215045.jpg');
const HIGH_IMG = path.join(ROOT, 'src/assets/images/rank_badges_high_1798616207801.jpg');
const PIXEL_DIR = path.join(ROOT, 'assets/pixel');
const EMOJI_DIR = path.join(ROOT, 'assets/pixel/emojis');

interface RawRgba {
  width: number;
  height: number;
  data: Uint8Array;
}

function loadJpg(filePath: string): RawRgba {
  const buf = fs.readFileSync(filePath);
  const decoded = jpeg.decode(buf, { useTArray: true });
  return {
    width: decoded.width,
    height: decoded.height,
    data: new Uint8Array(decoded.data),
  };
}

function extractQuadrant(
  img: RawRgba,
  qx: 0 | 1,
  qy: 0 | 1,
  insetRatio = 0.04
): RawRgba {
  const halfW = Math.floor(img.width / 2);
  const halfH = Math.floor(img.height / 2);
  const insetX = Math.floor(halfW * insetRatio);
  const insetY = Math.floor(halfH * insetRatio);
  const sx = qx * halfW + insetX;
  const sy = qy * halfH + insetY;
  const w = halfW - insetX * 2;
  const h = halfH - insetY * 2;

  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const srcIdx = ((sy + y) * img.width + (sx + x)) * 4;
      const dstIdx = (y * w + x) * 4;
      out[dstIdx] = img.data[srcIdx];
      out[dstIdx + 1] = img.data[srcIdx + 1];
      out[dstIdx + 2] = img.data[srcIdx + 2];
      out[dstIdx + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

function removeBlackBgFloodFill(img: RawRgba, threshold = 34): RawRgba {
  const { width, height } = img;
  const data = new Uint8Array(img.data);
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const isBg = (idx: number): boolean => {
    const o = idx * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const maxC = Math.max(r, g, b);
    return maxC <= threshold;
  };

  const enqueue = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const idx = y * width + x;
    if (visited[idx]) return;
    if (!isBg(idx)) return;
    visited[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  while (head < tail) {
    const idx = queue[head++];
    data[idx * 4 + 3] = 0;
    const x = idx % width;
    const y = (idx - x) / width;
    enqueue(x + 1, y);
    enqueue(x - 1, y);
    enqueue(x, y + 1);
    enqueue(x, y - 1);
  }

  return { width, height, data };
}

function trimAndCenterScale(img: RawRgba, targetSize: number, padPx = 1): PNG {
  let minX = img.width;
  let minY = img.height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const a = img.data[(y * img.width + x) * 4 + 3];
      if (a > 128) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const png = new PNG({ width: targetSize, height: targetSize });
  png.data.fill(0);
  if (maxX < minX || maxY < minY) return png;

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  const innerSize = targetSize - padPx * 2;
  const scale = Math.min(innerSize / cropW, innerSize / cropH);
  const drawW = Math.max(1, Math.round(cropW * scale));
  const drawH = Math.max(1, Math.round(cropH * scale));
  const offX = Math.floor((targetSize - drawW) / 2);
  const offY = Math.floor((targetSize - drawH) / 2);

  // Sample 3x3 majority / center pixel per output pixel to keep crisp 16-bit pixel art edges
  for (let dy = 0; dy < drawH; dy++) {
    const sy = minY + Math.min(cropH - 1, Math.floor(((dy + 0.5) / drawH) * cropH));
    for (let dx = 0; dx < drawW; dx++) {
      const sx = minX + Math.min(cropW - 1, Math.floor(((dx + 0.5) / drawW) * cropW));
      const srcO = (sy * img.width + sx) * 4;
      const a = img.data[srcO + 3];
      if (a <= 128) continue;
      const dstO = ((offY + dy) * targetSize + (offX + dx)) * 4;
      png.data[dstO] = img.data[srcO];
      png.data[dstO + 1] = img.data[srcO + 1];
      png.data[dstO + 2] = img.data[srcO + 2];
      png.data[dstO + 3] = 255;
    }
  }

  return png;
}

function main() {
  fs.mkdirSync(PIXEL_DIR, { recursive: true });
  fs.mkdirSync(EMOJI_DIR, { recursive: true });

  const low = loadJpg(LOW_IMG);
  const high = loadJpg(HIGH_IMG);

  const specs: Array<{ id: number; src: RawRgba; qx: 0 | 1; qy: 0 | 1; inset: number }> = [
    { id: 1, src: low, qx: 0, qy: 0, inset: 0.05 },
    { id: 2, src: low, qx: 1, qy: 0, inset: 0.05 },
    { id: 3, src: low, qx: 0, qy: 1, inset: 0.05 },
    { id: 4, src: low, qx: 1, qy: 1, inset: 0.05 },
    { id: 5, src: high, qx: 0, qy: 0, inset: 0.02 },
    { id: 6, src: high, qx: 1, qy: 0, inset: 0.02 },
    { id: 7, src: high, qx: 0, qy: 1, inset: 0.02 },
    { id: 8, src: high, qx: 1, qy: 1, inset: 0.02 },
  ];

  for (const s of specs) {
    const quad = extractQuadrant(s.src, s.qx, s.qy, s.inset);
    const cleaned = removeBlackBgFloodFill(quad, 36);

    const sm = trimAndCenterScale(cleaned, 24, 1);
    const lg = trimAndCenterScale(cleaned, 48, 2);
    const emoji = trimAndCenterScale(cleaned, 64, 2);

    fs.writeFileSync(path.join(PIXEL_DIR, `rank_${s.id}.png`), PNG.sync.write(sm));
    fs.writeFileSync(path.join(PIXEL_DIR, `rank_${s.id}_lg.png`), PNG.sync.write(lg));
    fs.writeFileSync(path.join(EMOJI_DIR, `px_rank_${s.id}.png`), PNG.sync.write(emoji));
  }

  // Delete the raw source JPGs so repo stays super lean for Render
  fs.rmSync(LOW_IMG, { force: true });
  fs.rmSync(HIGH_IMG, { force: true });
  console.log('Processed all 8 pixel art rank badges (24px, 48px, 64px Discord emojis)!');
}

main();
