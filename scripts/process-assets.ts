import fs from 'node:fs';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

interface RawImage {
  width: number;
  height: number;
  data: Uint8Array; // RGBA
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface SpriteSpec {
  name: string;
  category: 'characters' | 'weapons' | 'items' | 'hud' | 'vfx';
  /** Normalized region [0..1] inside source sheet */
  region: { x0: number; y0: number; x1: number; y1: number };
  /** Max bounding size in native pixel canvas (320x180 world) */
  maxW: number;
  maxH: number;
  /** Also export horizontally flipped `_left` variant */
  flipVariant?: boolean;
  /** Tighter magenta threshold for sprites with red/pink glow */
  preserveRedGlow?: boolean;
}

const ROOT = process.cwd();
const RAW_DIR = path.join(ROOT, 'src/assets/images');
const OUT_DIR = path.join(ROOT, 'assets/pixel');

function loadJpeg(filename: string): RawImage {
  const fullPath = path.join(RAW_DIR, filename);
  const buf = fs.readFileSync(fullPath);
  const decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  return {
    width: decoded.width,
    height: decoded.height,
    data: new Uint8Array(decoded.data),
  };
}

function savePng(img: RawImage, outPath: string): void {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  fs.writeFileSync(outPath, PNG.sync.write(png, { colorType: 6 }));
}

function crop(img: RawImage, rect: Rect): RawImage {
  const out = new Uint8Array(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y++) {
    const sy = rect.y + y;
    for (let x = 0; x < rect.w; x++) {
      const sx = rect.x + x;
      const si = (sy * img.width + sx) * 4;
      const di = (y * rect.w + x) * 4;
      out[di] = img.data[si];
      out[di + 1] = img.data[si + 1];
      out[di + 2] = img.data[si + 2];
      out[di + 3] = img.data[si + 3];
    }
  }
  return { width: rect.w, height: rect.h, data: out };
}

/**
 * Nearest-neighbor resize — preserves razor-sharp pixel art edges with zero anti-aliasing.
 * For downscaling sprite sheets generated at high res, we sample the center of each cell
 * (and for sprites with alpha, majority/center alpha voting avoids stray transparent pinholes).
 */
function resizeNearest(img: RawImage, targetW: number, targetH: number, isBackground = false): RawImage {
  const out = new Uint8Array(targetW * targetH * 4);
  const scaleX = img.width / targetW;
  const scaleY = img.height / targetH;

  for (let y = 0; y < targetH; y++) {
    const sy = Math.min(img.height - 1, Math.floor((y + 0.5) * scaleY));
    for (let x = 0; x < targetW; x++) {
      const sx = Math.min(img.width - 1, Math.floor((x + 0.5) * scaleX));
      const si = (sy * img.width + sx) * 4;
      const di = (y * targetW + x) * 4;
      out[di] = img.data[si];
      out[di + 1] = img.data[si + 1];
      out[di + 2] = img.data[si + 2];
      out[di + 3] = isBackground ? 255 : img.data[si + 3];
    }
  }
  return { width: targetW, height: targetH, data: out };
}

function flipHorizontal(img: RawImage): RawImage {
  const out = new Uint8Array(img.width * img.height * 4);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const si = (y * img.width + (img.width - 1 - x)) * 4;
      const di = (y * img.width + x) * 4;
      out[di] = img.data[si];
      out[di + 1] = img.data[si + 1];
      out[di + 2] = img.data[si + 2];
      out[di + 3] = img.data[si + 3];
    }
  }
  return { width: img.width, height: img.height, data: out };
}

/**
 * Chroma-key + exterior flood-fill + interior pure-magenta cutout + JPEG fringe despill.
 */
function removeMagentaBackground(img: RawImage, preserveRedGlow = false): RawImage {
  const { width, height } = img;
  const out = new Uint8Array(img.data);
  const visited = new Uint8Array(width * height);
  const isBg = new Uint8Array(width * height);

  const isMagentaBg = (r: number, g: number, b: number, strict: boolean): boolean => {
    // Pure magenta is (255, 0, 255). JPEG blocks around edges can drop to ~170..255 R/B and raise G up to ~120.
    if (strict) {
      return r > 185 && b > 175 && g < 95 && r - g > 95 && b - g > 85 && Math.abs(r - b) < 75;
    }
    if (preserveRedGlow) {
      return r > 140 && b > 140 && g < 130 && r - g > 45 && b - g > 50 && b > r * 0.68;
    }
    return r > 130 && b > 125 && g < 135 && r - g > 40 && b - g > 40 && b > r * 0.62;
  };

  // 1) Exterior flood-fill starting from all 4 border edges
  const queue = new Int32Array(width * height);
  let qHead = 0;
  let qTail = 0;

  const trySeed = (x: number, y: number) => {
    const idx = y * width + x;
    if (visited[idx]) return;
    const p = idx * 4;
    if (isMagentaBg(out[p], out[p + 1], out[p + 2], false)) {
      visited[idx] = 1;
      isBg[idx] = 1;
      queue[qTail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    trySeed(x, 0);
    trySeed(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    trySeed(0, y);
    trySeed(width - 1, y);
  }

  while (qHead < qTail) {
    const idx = queue[qHead++];
    const x = idx % width;
    const y = (idx - x) / width;

    const neighbors = [
      x > 0 ? idx - 1 : -1,
      x + 1 < width ? idx + 1 : -1,
      y > 0 ? idx - width : -1,
      y + 1 < height ? idx + width : -1,
    ];
    for (const n of neighbors) {
      if (n < 0 || visited[n]) continue;
      const p = n * 4;
      if (isMagentaBg(out[p], out[p + 1], out[p + 2], false)) {
        visited[n] = 1;
        isBg[n] = 1;
        queue[qTail++] = n;
      }
    }
  }

  // 2) Interior enclosed holes (e.g. inside handcuffs, smoke ring, reticle, chains)
  for (let i = 0; i < width * height; i++) {
    if (isBg[i]) continue;
    const p = i * 4;
    if (isMagentaBg(out[p], out[p + 1], out[p + 2], true)) {
      isBg[i] = 1;
    }
  }

  // 3) Expand 1px into magenta-contaminated JPEG edge halo pixels
  const haloMask = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (isBg[idx]) continue;
      const touchesBg =
        isBg[idx - 1] || isBg[idx + 1] || isBg[idx - width] || isBg[idx + width];
      if (!touchesBg) continue;
      const p = idx * 4;
      const r = out[p];
      const g = out[p + 1];
      const b = out[p + 2];
      // Strong magenta tint touching background -> strip as halo
      if (r > 105 && b > 105 && r - g > 30 && b - g > 30 && b > r * 0.65) {
        haloMask[idx] = 1;
      }
    }
  }

  for (let i = 0; i < width * height; i++) {
    if (isBg[i] || haloMask[i]) {
      const p = i * 4;
      out[p] = 0;
      out[p + 1] = 0;
      out[p + 2] = 0;
      out[p + 3] = 0;
    }
  }

  // 4) Despill remaining 1px silhouette edge pixels so zero pink/magenta tint leaks onto dark backgrounds
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 4;
      if (out[p + 3] === 0) continue;
      const touchesTransparent =
        (x > 0 && out[(idx - 1) * 4 + 3] === 0) ||
        (x + 1 < width && out[(idx + 1) * 4 + 3] === 0) ||
        (y > 0 && out[(idx - width) * 4 + 3] === 0) ||
        (y + 1 < height && out[(idx + width) * 4 + 3] === 0);

      if (touchesTransparent) {
        const r = out[p];
        const g = out[p + 1];
        const b = out[p + 2];
        // If pixel has magenta bleed (R and B both higher than G), clamp purple cast
        if (r > g + 18 && b > g + 18) {
          const luminance = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
          if (luminance < 90) {
            // Dark outline pixel contaminated by magenta -> snap to crisp dark CRT outline
            out[p] = 14;
            out[p + 1] = 16;
            out[p + 2] = 22;
          } else {
            // Despill blue/red toward neutral or warmer/cooler dominant channel
            out[p + 2] = Math.min(b, g + 12);
            if (!preserveRedGlow) {
              out[p] = Math.min(r, Math.max(g + 20, Math.round(r * 0.72)));
            }
          }
        }
      }
    }
  }

  return { width, height, data: out };
}

/**
 * Finds tight bounding box around non-transparent sprite content, ignoring tiny 1-2px specks.
 */
function trimTransparent(img: RawImage): RawImage {
  const { width, height, data } = img;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    let rowCount = 0;
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 128) rowCount++;
    }
    if (rowCount < 2) continue;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  for (let x = 0; x < width; x++) {
    let colCount = 0;
    for (let y = Math.max(0, minY); y <= Math.min(height - 1, maxY); y++) {
      if (data[(y * width + x) * 4 + 3] > 128) colCount++;
    }
    if (colCount < 2) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }

  if (maxX < minX || maxY < minY) {
    return img;
  }

  return crop(img, {
    x: minX,
    y: minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
  });
}

/**
 * Subtle CRT industrial palette harmonization (quantizes slight JPEG color noise into crisp pixel tones).
 */
function sharpenPixelColors(img: RawImage, step = 12): RawImage {
  const out = new Uint8Array(img.data);
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] < 128) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
      continue;
    }
    out[i] = Math.min(255, Math.round(out[i] / step) * step);
    out[i + 1] = Math.min(255, Math.round(out[i + 1] / step) * step);
    out[i + 2] = Math.min(255, Math.round(out[i + 2] / step) * step);
    out[i + 3] = 255;
  }
  return { width: img.width, height: img.height, data: out };
}

function fitDimensions(w: number, h: number, maxW: number, maxH: number): { w: number; h: number } {
  const ratio = Math.min(maxW / w, maxH / h);
  return {
    w: Math.max(8, Math.round(w * ratio)),
    h: Math.max(8, Math.round(h * ratio)),
  };
}

function main() {
  console.log('=== Processing Buckshot Roulette Pixel Art Asset Library ===');

  const manifest: Record<string, { file: string; width: number; height: number; category: string }> = {};

  // 1) Process 4 Backgrounds from 2x2 bg_tables_sheet
  const bgSheet = loadJpeg('bg_tables_sheet_1798608637976.jpg');
  const bgSpecs = [
    { name: 'lobby', col: 0, row: 0 },
    { name: 'table_normal', col: 1, row: 0 },
    { name: 'table_sudden_death', col: 0, row: 1 },
    { name: 'execution_victory', col: 1, row: 1 },
  ];

  const halfW = Math.floor(bgSheet.width / 2);
  const halfH = Math.floor(bgSheet.height / 2);
  const padX = Math.floor(bgSheet.width * 0.008);
  const padY = Math.floor(bgSheet.height * 0.012);

  for (const bg of bgSpecs) {
    const cropped = crop(bgSheet, {
      x: bg.col * halfW + padX,
      y: bg.row * halfH + padY,
      w: halfW - padX * 2,
      h: halfH - padY * 2,
    });
    // Native retro 320x180 pixel art resolution (scaled 2x nearest-neighbor -> 640x360)
    const resized = resizeNearest(cropped, 320, 180, true);
    const cleaned = sharpenPixelColors(resized, 8);
    const relPath = `backgrounds/${bg.name}.png`;
    savePng(cleaned, path.join(OUT_DIR, relPath));
    manifest[`bg_${bg.name}`] = { file: relPath, width: 320, height: 180, category: 'backgrounds' };
  }

  // 2) Helper to extract a batch of sprites from a sheet
  const processSheet = (filename: string, specs: SpriteSpec[]) => {
    const sheet = loadJpeg(filename);
    for (const spec of specs) {
      const rx = Math.floor(spec.region.x0 * sheet.width);
      const ry = Math.floor(spec.region.y0 * sheet.height);
      const rw = Math.floor((spec.region.x1 - spec.region.x0) * sheet.width);
      const rh = Math.floor((spec.region.y1 - spec.region.y0) * sheet.height);

      const cell = crop(sheet, { x: rx, y: ry, w: rw, h: rh });
      const keyed = removeMagentaBackground(cell, spec.preserveRedGlow);
      const trimmed = trimTransparent(keyed);
      const target = fitDimensions(trimmed.width, trimmed.height, spec.maxW, spec.maxH);
      const scaled = resizeNearest(trimmed, target.w, target.h, false);
      const crisp = sharpenPixelColors(scaled, 10);

      const relPath = `${spec.category}/${spec.name}.png`;
      savePng(crisp, path.join(OUT_DIR, relPath));
      manifest[spec.name] = {
        file: relPath,
        width: crisp.width,
        height: crisp.height,
        category: spec.category,
      };

      if (spec.flipVariant) {
        const flipped = flipHorizontal(crisp);
        const flipRelPath = `${spec.category}/${spec.name}_left.png`;
        savePng(flipped, path.join(OUT_DIR, flipRelPath));
        manifest[`${spec.name}_left`] = {
          file: flipRelPath,
          width: flipped.width,
          height: flipped.height,
          category: spec.category,
        };
      }
    }
  };

  // Grid helper for standard 4x2 sheets
  const grid4x2 = (col: number, row: number) => ({
    x0: col * 0.25 + 0.005,
    y0: row * 0.5 + 0.01,
    x1: (col + 1) * 0.25 - 0.005,
    y1: (row + 1) * 0.5 - 0.01,
  });

  // Sheet 2: Characters & Portraits (4x2)
  processSheet('dealer_characters_sheet_1798608640726.jpg', [
    { name: 'dealer_idle', category: 'characters', region: grid4x2(0, 0), maxW: 52, maxH: 52 },
    { name: 'dealer_aim', category: 'characters', region: grid4x2(1, 0), maxW: 52, maxH: 52, preserveRedGlow: true },
    { name: 'dealer_hurt', category: 'characters', region: grid4x2(2, 0), maxW: 52, maxH: 52, preserveRedGlow: true },
    { name: 'player_gas_mask', category: 'characters', region: grid4x2(3, 0), maxW: 52, maxH: 52 },
    { name: 'player_rebel', category: 'characters', region: grid4x2(0, 1), maxW: 52, maxH: 52 },
    { name: 'skull_dead', category: 'characters', region: grid4x2(1, 1), maxW: 48, maxH: 48 },
    { name: 'cuffed_silhouette', category: 'characters', region: grid4x2(2, 1), maxW: 48, maxH: 48 },
    { name: 'winner_skull', category: 'characters', region: grid4x2(3, 1), maxW: 52, maxH: 52 },
  ]);

  // Sheet 3: Weapons & Shells (3-row custom layout matched directly to generated sheet)
  processSheet('weapons_shells_sheet_1798608641808.jpg', [
    // Row 1: shotguns
    { name: 'shotgun_idle', category: 'weapons', region: { x0: 0.01, y0: 0.04, x1: 0.39, y1: 0.27 }, maxW: 96, maxH: 34, flipVariant: true },
    { name: 'shotgun_sawed', category: 'weapons', region: { x0: 0.43, y0: 0.04, x1: 0.72, y1: 0.27 }, maxW: 84, maxH: 34, flipVariant: true, preserveRedGlow: true },
    { name: 'shotgun_barrel_blast', category: 'weapons', region: { x0: 0.74, y0: 0.02, x1: 0.99, y1: 0.28 }, maxW: 84, maxH: 44, flipVariant: true, preserveRedGlow: true },
    // Row 2: firing states
    { name: 'shotgun_fire_live', category: 'weapons', region: { x0: 0.01, y0: 0.26, x1: 0.42, y1: 0.54 }, maxW: 112, maxH: 48, flipVariant: true, preserveRedGlow: true },
    { name: 'shotgun_fire_blank', category: 'weapons', region: { x0: 0.43, y0: 0.28, x1: 0.74, y1: 0.53 }, maxW: 96, maxH: 40, flipVariant: true },
    { name: 'shotgun_smoke_cool', category: 'weapons', region: { x0: 0.74, y0: 0.28, x1: 0.99, y1: 0.53 }, maxW: 86, maxH: 40, flipVariant: true },
    // Row 3: 4 shells
    { name: 'shell_live', category: 'weapons', region: { x0: 0.03, y0: 0.54, x1: 0.23, y1: 0.98 }, maxW: 20, maxH: 36, preserveRedGlow: true },
    { name: 'shell_blank', category: 'weapons', region: { x0: 0.27, y0: 0.54, x1: 0.48, y1: 0.98 }, maxW: 20, maxH: 36 },
    { name: 'shell_unknown', category: 'weapons', region: { x0: 0.52, y0: 0.54, x1: 0.73, y1: 0.98 }, maxW: 20, maxH: 36 },
    { name: 'shell_spent', category: 'weapons', region: { x0: 0.75, y0: 0.55, x1: 0.98, y1: 0.98 }, maxW: 26, maxH: 32 },
  ]);

  // Sheet 4: Core Items 1 (4x2)
  processSheet('items_sheet_one_1798608643315.jpg', [
    { name: 'item_magnifying_glass', category: 'items', region: grid4x2(0, 0), maxW: 24, maxH: 24 },
    { name: 'item_handsaw', category: 'items', region: grid4x2(1, 0), maxW: 24, maxH: 24 },
    { name: 'item_beer', category: 'items', region: grid4x2(2, 0), maxW: 24, maxH: 24 },
    { name: 'item_cigarettes', category: 'items', region: grid4x2(3, 0), maxW: 24, maxH: 24, preserveRedGlow: true },
    { name: 'item_handcuffs', category: 'items', region: grid4x2(0, 1), maxW: 24, maxH: 24 },
    { name: 'item_burner_phone', category: 'items', region: grid4x2(1, 1), maxW: 24, maxH: 24 },
    { name: 'item_inverter', category: 'items', region: grid4x2(2, 1), maxW: 24, maxH: 24, preserveRedGlow: true },
    { name: 'item_adrenaline', category: 'items', region: grid4x2(3, 1), maxW: 24, maxH: 24 },
  ]);

  // Sheet 5: Bonus Items & HUD Badges (4x2)
  processSheet('items_hud_sheet_two_1798608644205.jpg', [
    { name: 'item_expired_meds', category: 'items', region: grid4x2(0, 0), maxW: 24, maxH: 24, preserveRedGlow: true },
    { name: 'item_jammer', category: 'items', region: grid4x2(1, 0), maxW: 24, maxH: 24, preserveRedGlow: true },
    { name: 'hud_charge_full', category: 'hud', region: grid4x2(2, 0), maxW: 15, maxH: 15 },
    { name: 'hud_charge_empty', category: 'hud', region: grid4x2(3, 0), maxW: 15, maxH: 15 },
    { name: 'hud_badge_double_dmg', category: 'hud', region: grid4x2(0, 1), maxW: 22, maxH: 22, preserveRedGlow: true },
    { name: 'hud_badge_cuffed', category: 'hud', region: grid4x2(1, 1), maxW: 20, maxH: 20 },
    { name: 'hud_penalty_wheel', category: 'hud', region: grid4x2(2, 1), maxW: 32, maxH: 32, preserveRedGlow: true },
    { name: 'hud_crt_alert', category: 'hud', region: grid4x2(3, 1), maxW: 22, maxH: 22, preserveRedGlow: true },
  ]);

  // Sheet 6: VFX Animation Frames (4x2)
  processSheet('vfx_frames_sheet_1798608647258.jpg', [
    { name: 'vfx_muzzle_1', category: 'vfx', region: grid4x2(0, 0), maxW: 36, maxH: 36, preserveRedGlow: true },
    { name: 'vfx_muzzle_2', category: 'vfx', region: grid4x2(1, 0), maxW: 54, maxH: 54, preserveRedGlow: true },
    { name: 'vfx_blood_hit', category: 'vfx', region: grid4x2(2, 0), maxW: 48, maxH: 48, preserveRedGlow: true },
    { name: 'vfx_blank_puff', category: 'vfx', region: grid4x2(3, 0), maxW: 42, maxH: 42 },
    { name: 'vfx_scan_reticle', category: 'vfx', region: grid4x2(0, 1), maxW: 46, maxH: 46 },
    { name: 'vfx_heal_shock', category: 'vfx', region: grid4x2(1, 1), maxW: 48, maxH: 48 },
    { name: 'vfx_glitch_shatter', category: 'vfx', region: grid4x2(2, 1), maxW: 48, maxH: 48, preserveRedGlow: true },
    { name: 'vfx_reload_clink', category: 'vfx', region: grid4x2(3, 1), maxW: 36, maxH: 36 },
  ]);

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const total = Object.keys(manifest).length;
  console.log(`Generated ${total} crisp pixel art assets in assets/pixel/`);
}

main();
