import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import gifenc from 'gifenc';
import { drawPixelText, type RGBA } from './pixel-font';

const { GIFEncoder, applyPalette, quantize } = gifenc;

export interface SpriteData {
  width: number;
  height: number;
  data: Uint8Array; // RGBA
}

export class PixelSurface {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number, fill?: RGBA) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
    if (fill) {
      this.fillRect(0, 0, width, height, fill);
    }
  }

  clone(): PixelSurface {
    const copy = new PixelSurface(this.width, this.height);
    copy.data.set(this.data);
    return copy;
  }

  setPixel(x: number, y: number, color: RGBA): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const a = color[3];
    if (a === 0) return;

    const idx = (iy * this.width + ix) * 4;
    if (a === 255) {
      this.data[idx] = color[0];
      this.data[idx + 1] = color[1];
      this.data[idx + 2] = color[2];
      this.data[idx + 3] = 255;
      return;
    }

    // Integer alpha blend
    const inv = 255 - a;
    this.data[idx] = (color[0] * a + this.data[idx] * inv) >> 8;
    this.data[idx + 1] = (color[1] * a + this.data[idx + 1] * inv) >> 8;
    this.data[idx + 2] = (color[2] * a + this.data[idx + 2] * inv) >> 8;
    this.data[idx + 3] = 255;
  }

  fillRect(x: number, y: number, w: number, h: number, color: RGBA): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.setPixel(px, py, color);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, color: RGBA, thickness = 1): void {
    this.fillRect(x, y, w, thickness, color);
    this.fillRect(x, y + h - thickness, w, thickness, color);
    this.fillRect(x, y, thickness, h, color);
    this.fillRect(x + w - thickness, y, thickness, h, color);
  }

  /**
   * Draw an industrial beveled dark CRT panel with corner rivets.
   */
  drawPanel(
    x: number,
    y: number,
    w: number,
    h: number,
    opts?: {
      bg?: RGBA;
      border?: RGBA;
      accent?: RGBA;
    }
  ): void {
    const bg = opts?.bg ?? ([10, 13, 18, 215] as const);
    const border = opts?.border ?? ([62, 74, 88, 255] as const);
    this.fillRect(x, y, w, h, bg);
    this.strokeRect(x, y, w, h, border, 1);
    if (opts?.accent) {
      // Corner CRT brackets
      this.fillRect(x, y, 4, 1, opts.accent);
      this.fillRect(x, y, 1, 4, opts.accent);
      this.fillRect(x + w - 4, y, 4, 1, opts.accent);
      this.fillRect(x + w - 1, y, 1, 4, opts.accent);
      this.fillRect(x, y + h - 1, 4, 1, opts.accent);
      this.fillRect(x, y + h - 4, 1, 4, opts.accent);
      this.fillRect(x + w - 4, y + h - 1, 4, 1, opts.accent);
      this.fillRect(x + w - 1, y + h - 4, 1, 4, opts.accent);
    }
  }

  blit(sprite: SpriteData, dx: number, dy: number, tint?: RGBA): void {
    const ox = Math.round(dx);
    const oy = Math.round(dy);
    for (let sy = 0; sy < sprite.height; sy++) {
      const py = oy + sy;
      if (py < 0 || py >= this.height) continue;
      for (let sx = 0; sx < sprite.width; sx++) {
        const px = ox + sx;
        if (px < 0 || px >= this.width) continue;
        const si = (sy * sprite.width + sx) * 4;
        const sa = sprite.data[si + 3];
        if (sa < 16) continue;
        let r = sprite.data[si];
        let g = sprite.data[si + 1];
        let b = sprite.data[si + 2];
        if (tint) {
          r = (r * tint[0]) >> 8;
          g = (g * tint[1]) >> 8;
          b = (b * tint[2]) >> 8;
        }
        this.setPixel(px, py, [r, g, b, tint ? Math.min(sa, tint[3]) : sa]);
      }
    }
  }

  blitScaled(sprite: SpriteData, dx: number, dy: number, targetW: number, targetH: number): void {
    const ox = Math.round(dx);
    const oy = Math.round(dy);
    const scaleX = sprite.width / targetW;
    const scaleY = sprite.height / targetH;

    for (let ty = 0; ty < targetH; ty++) {
      const py = oy + ty;
      if (py < 0 || py >= this.height) continue;
      const sy = Math.min(sprite.height - 1, Math.floor((ty + 0.5) * scaleY));
      for (let tx = 0; tx < targetW; tx++) {
        const px = ox + tx;
        if (px < 0 || px >= this.width) continue;
        const sx = Math.min(sprite.width - 1, Math.floor((tx + 0.5) * scaleX));
        const si = (sy * sprite.width + sx) * 4;
        const sa = sprite.data[si + 3];
        if (sa < 16) continue;
        this.setPixel(px, py, [sprite.data[si], sprite.data[si + 1], sprite.data[si + 2], sa]);
      }
    }
  }

  blitCentered(sprite: SpriteData, cx: number, cy: number, scale = 1): void {
    const w = Math.round(sprite.width * scale);
    const h = Math.round(sprite.height * scale);
    const dx = Math.round(cx - w / 2);
    const dy = Math.round(cy - h / 2);
    if (scale === 1) {
      this.blit(sprite, dx, dy);
    } else {
      this.blitScaled(sprite, dx, dy, w, h);
    }
  }

  text(
    str: string,
    x: number,
    y: number,
    color: RGBA,
    opts?: { scale?: number; align?: 'left' | 'center' | 'right'; shadow?: RGBA | false }
  ): void {
    drawPixelText(this, str, x, y, color, opts);
  }

  /**
   * Apply subtle authentic CRT scanlines & dark vignette.
   */
  applyCrtScanlines(alpha = 34): void {
    for (let y = 0; y < this.height; y += 2) {
      for (let x = 0; x < this.width; x++) {
        const idx = (y * this.width + x) * 4;
        const inv = 255 - alpha;
        this.data[idx] = (this.data[idx] * inv) >> 8;
        this.data[idx + 1] = (this.data[idx + 1] * inv) >> 8;
        this.data[idx + 2] = (this.data[idx + 2] * inv) >> 8;
      }
    }
  }

  /**
   * Camera recoil/shake shift (nearest-neighbor integer offset).
   */
  shifted(dx: number, dy: number): PixelSurface {
    if (dx === 0 && dy === 0) return this.clone();
    const out = new PixelSurface(this.width, this.height, [8, 9, 12, 255]);
    out.blit(this, dx, dy);
    return out;
  }

  /**
   * Razor-sharp nearest-neighbor integer upscale (e.g. 320x180 -> 640x360).
   */
  upscaleNearest(factor: number): PixelSurface {
    if (factor <= 1) return this.clone();
    const nw = this.width * factor;
    const nh = this.height * factor;
    const out = new PixelSurface(nw, nh);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const si = (y * this.width + x) * 4;
        const r = this.data[si];
        const g = this.data[si + 1];
        const b = this.data[si + 2];
        const a = this.data[si + 3];
        for (let fy = 0; fy < factor; fy++) {
          const dy = y * factor + fy;
          for (let fx = 0; fx < factor; fx++) {
            const di = (dy * nw + (x * factor + fx)) * 4;
            out.data[di] = r;
            out.data[di + 1] = g;
            out.data[di + 2] = b;
            out.data[di + 3] = a;
          }
        }
      }
    }
    return out;
  }

  toPngBuffer(): Buffer {
    const png = new PNG({ width: this.width, height: this.height });
    png.data = Buffer.from(this.data);
    return PNG.sync.write(png, { colorType: 6 });
  }
}

export interface GifFrameInput {
  surface: PixelSurface;
  delayMs: number;
}

function upscaleIndexNearest(
  index: Uint8Array,
  w: number,
  h: number,
  factor: number
): Uint8Array {
  if (factor <= 1) return index;
  const nw = w * factor;
  const nh = h * factor;
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let fy = 0; fy < factor; fy++) {
      const dstRow = (y * factor + fy) * nw;
      for (let x = 0; x < w; x++) {
        const val = index[rowOff + x];
        const dstX = dstRow + x * factor;
        for (let fx = 0; fx < factor; fx++) {
          out[dstX + fx] = val;
        }
      }
    }
  }
  return out;
}

/**
 * Encodes a sequence of PixelSurface frames into a compact, crisp animated GIF.
 * Quantizes & maps palette at native resolution first, then upscales the 1-byte index
 * buffer nearest-neighbor (4x faster & 4x less RAM — enables smooth 12-15 FPS on Render Free!).
 */
export function encodeAnimatedGif(
  frames: GifFrameInput[],
  repeat = 0,
  upscaleFactor = 1
): Buffer {
  const gif = GIFEncoder();

  for (let i = 0; i < frames.length; i++) {
    const { surface, delayMs } = frames[i];
    const palette = quantize(surface.data, 256, { format: 'rgb565' });
    const nativeIndex = applyPalette(surface.data, palette, 'rgb565');
    const finalIndex =
      upscaleFactor > 1
        ? upscaleIndexNearest(nativeIndex, surface.width, surface.height, upscaleFactor)
        : nativeIndex;

    gif.writeFrame(
      finalIndex,
      surface.width * upscaleFactor,
      surface.height * upscaleFactor,
      {
        palette,
        delay: Math.max(40, Math.round(delayMs)),
        repeat: i === 0 ? repeat : undefined,
      }
    );
  }

  gif.finish();
  return Buffer.from(gif.bytesView());
}

// --- Cached Sprite Library Loader (loaded once, < 1.5MB RAM) ---

export type SpriteLibrary = Record<string, SpriteData>;

let cachedLibrary: SpriteLibrary | null = null;

export function getAssetsDir(): string {
  return path.join(process.cwd(), 'assets/pixel');
}

export function loadSpriteLibrary(): SpriteLibrary {
  if (cachedLibrary) return cachedLibrary;

  const baseDir = getAssetsDir();
  const manifestPath = path.join(baseDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
    string,
    { file: string }
  >;

  const library: SpriteLibrary = {};
  for (const [key, entry] of Object.entries(manifest)) {
    const pngBuf = fs.readFileSync(path.join(baseDir, entry.file));
    const parsed = PNG.sync.read(pngBuf);
    library[key] = {
      width: parsed.width,
      height: parsed.height,
      data: new Uint8Array(parsed.data),
    };
  }

  // Also load any additional pixel art PNGs in assets/pixel/ (e.g. rank_1..8, rank_1_lg..8_lg)
  for (const file of fs.readdirSync(baseDir)) {
    if (!file.endsWith('.png')) continue;
    const key = file.slice(0, -4);
    if (library[key]) continue;
    const pngBuf = fs.readFileSync(path.join(baseDir, file));
    const parsed = PNG.sync.read(pngBuf);
    library[key] = {
      width: parsed.width,
      height: parsed.height,
      data: new Uint8Array(parsed.data),
    };
  }

  cachedLibrary = library;
  return library;
}
