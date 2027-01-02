/**
 * Procedural Original Pixel-Art Generator for VỊT NỔ (100% NEW art assets, zero reused Cò Quay art).
 * Generates crisp nearest-neighbor PNGs with ZERO anti-aliasing:
 * - 23 bespoke 44×60 card sprites with 4 UNMISTAKABLY DIFFERENT card templates:
 *     1) BÀI THƯỜNG / COMBO (5 lá): Bright warm cream paper card + wood border + "THƯỜNG" top tag
 *     2) BÀI CHỨC NĂNG (14 lá): Dark obsidian card + bright solid color-coded top banner + corner rivets
 *     3) BÀI PHÒNG THỦ (2 lá): Armored emerald-green shield card + bright green header
 *     4) BÀI BOM (2 lá): Hazard caution stripes + giant explosive/nuclear duck art
 * - 2 card utility sprites (44×60): card_back, card_blind
 * - 3 bespoke 320×200 backgrounds: table, lobby, victory
 * - 3 bespoke 48×48 duck mascots: duck_idle, duck_boom, duck_safe
 * - 5 VFX sprites: boom_1, boom_2, defuse_spark, nin_stamp, revolver_cylinder
 * - 4 status badges: tax, blind, armor, dead
 */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { drawPixelText } from '../src/render/pixel-font';

type RGBA = [number, number, number, number];

class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Buffer;

  constructor(width: number, height: number, fill?: RGBA) {
    this.width = width;
    this.height = height;
    this.data = Buffer.alloc(width * height * 4);
    if (fill) this.fillRect(0, 0, width, height, fill);
  }

  set(x: number, y: number, col: RGBA): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    if (col[3] === 0) return;
    const idx = (iy * this.width + ix) * 4;
    if (col[3] === 255) {
      this.data[idx] = col[0];
      this.data[idx + 1] = col[1];
      this.data[idx + 2] = col[2];
      this.data[idx + 3] = 255;
      return;
    }
    const a = col[3] / 255;
    const inv = 1 - a;
    this.data[idx] = Math.round(col[0] * a + this.data[idx] * inv);
    this.data[idx + 1] = Math.round(col[1] * a + this.data[idx + 1] * inv);
    this.data[idx + 2] = Math.round(col[2] * a + this.data[idx + 2] * inv);
    this.data[idx + 3] = Math.min(255, Math.round(col[3] + this.data[idx + 3] * inv));
  }

  fillRect(x: number, y: number, w: number, h: number, col: RGBA): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.set(x + dx, y + dy, col);
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, col: RGBA, thickness = 1): void {
    this.fillRect(x, y, w, thickness, col);
    this.fillRect(x, y + h - thickness, w, thickness, col);
    this.fillRect(x, y, thickness, h, col);
    this.fillRect(x + w - thickness, y, thickness, h, col);
  }

  fillCircle(cx: number, cy: number, r: number, col: RGBA): void {
    const r2 = r * r;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r2) this.set(cx + dx, cy + dy, col);
      }
    }
  }

  strokeCircle(cx: number, cy: number, r: number, col: RGBA): void {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 <= r * r && d2 >= (r - 1.3) * (r - 1.3)) this.set(cx + dx, cy + dy, col);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, col: RGBA, thick = 1): void {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    while (true) {
      if (thick <= 1) {
        this.set(ix0, iy0, col);
      } else {
        this.fillRect(ix0, iy0, thick, thick, col);
      }
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        ix0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        iy0 += sy;
      }
    }
  }

  setPixel(x: number, y: number, col: readonly [number, number, number, number]): void {
    this.set(x, y, [col[0], col[1], col[2], col[3]]);
  }

  text(
    str: string,
    x: number,
    y: number,
    col: RGBA,
    align: 'left' | 'center' | 'right' = 'center',
    opts?: { scale?: number; shadow?: RGBA | false }
  ): void {
    drawPixelText(this, str, x, y, col, {
      scale: opts?.scale ?? 1,
      align,
      shadow: opts?.shadow ?? false,
    });
  }

  toPngBuffer(): Buffer {
    const png = new PNG({ width: this.width, height: this.height });
    this.data.copy(png.data);
    return PNG.sync.write(png);
  }
}

// Crisp high-contrast palette
const BLACK: RGBA = [12, 13, 18, 255];
const WHITE: RGBA = [250, 250, 255, 255];
const DARK_INK: RGBA = [18, 20, 28, 255];
const CREAM: RGBA = [242, 232, 205, 255];
const CREAM_HI: RGBA = [252, 246, 228, 255];
const CREAM_SH: RGBA = [212, 198, 166, 255];
const WOOD: RGBA = [132, 92, 52, 255];
const WOOD_DARK: RGBA = [66, 44, 24, 255];
const NAVY_BG: RGBA = [18, 24, 38, 255];
const NAVY_INNER: RGBA = [26, 34, 52, 255];
const EMERALD_BG: RGBA = [11, 38, 25, 255];
const EMERALD_HI: RGBA = [46, 240, 128, 255];
const EMERALD_MID: RGBA = [24, 178, 92, 255];
const RED: RGBA = [242, 54, 64, 255];
const RED_DARK: RGBA = [58, 14, 18, 255];
const ORANGE: RGBA = [255, 132, 34, 255];
const ORANGE_DARK: RGBA = [196, 74, 18, 255];
const YELLOW: RGBA = [255, 218, 56, 255];
const GOLD: RGBA = [242, 186, 38, 255];
const CYAN: RGBA = [48, 224, 255, 255];
const CYAN_DARK: RGBA = [20, 134, 176, 255];
const PURPLE: RGBA = [210, 96, 255, 255];
const LIME: RGBA = [96, 255, 64, 255];
const LIME_DARK: RGBA = [20, 46, 18, 255];
const STEEL: RGBA = [196, 208, 224, 255];
const STEEL_DARK: RGBA = [112, 124, 144, 255];
const BROWN: RGBA = [148, 86, 42, 255];
const PINK: RGBA = [255, 108, 162, 255];

const CARD_W = 58;
const CARD_H = 68;

type CardTemplate = 'normal' | 'attack' | 'control' | 'intel' | 'counter' | 'defense' | 'bomb' | 'nuke';

function makeCardBase(
  template: CardTemplate,
  topTag: string,
  bottomName: string
): PixelCanvas {
  const c = new PixelCanvas(CARD_W, CARD_H, [0, 0, 0, 0]);

  // Rounded crisp outer silhouette (1px cut corners)
  const drawFrame = (bg: RGBA, border: RGBA, innerBorder: RGBA) => {
    c.fillRect(1, 0, CARD_W - 2, CARD_H, BLACK);
    c.fillRect(0, 1, CARD_W, CARD_H - 2, BLACK);
    c.fillRect(2, 1, CARD_W - 4, CARD_H - 2, border);
    c.fillRect(1, 2, CARD_W - 2, CARD_H - 4, border);
    c.fillRect(3, 3, CARD_W - 6, CARD_H - 6, bg);
    c.strokeRect(3, 3, CARD_W - 6, CARD_H - 6, innerBorder, 1);
  };

  if (template === 'normal') {
    // 1) BÀI THƯỜNG / COMBO — BRIGHT CREAM PAPER CARD (INSTANTLY DISTINCT FROM DARK ACTION CARDS!)
    drawFrame(CREAM, WOOD, CREAM_HI);
    // Warm cream top bar with crisp dark-brown "THƯỜNG" label + subtle corner combo pips
    c.fillRect(4, 4, CARD_W - 8, 10, CREAM_SH);
    c.fillRect(4, 14, CARD_W - 8, 1, WOOD);
    c.text(topTag, CARD_W / 2, 6, WOOD_DARK, 'center');
    // Subtle corner pips in illustration box
    c.fillRect(6, 17, 2, 2, WOOD);
    c.fillRect(CARD_W - 8, 17, 2, 2, WOOD);
    // Clean espresso bottom name bar with generous 2px margin!
    c.fillRect(4, CARD_H - 15, CARD_W - 8, 11, WOOD_DARK);
    c.fillRect(4, CARD_H - 16, CARD_W - 8, 1, WOOD);
    c.text(bottomName, CARD_W / 2, CARD_H - 13, CREAM_HI, 'center');
    return c;
  }

  if (template === 'bomb' || template === 'nuke') {
    // 4) BÀI BOM — HAZARD CAUTION STRIPES + DARK EXPLOSIVE BODY!
    const isNuke = template === 'nuke';
    const accent = isNuke ? LIME : RED;
    const stripeA = isNuke ? LIME : YELLOW;
    const body = isNuke ? LIME_DARK : RED_DARK;
    drawFrame(body, accent, BLACK);

    // Hazard diagonal stripes at top (y = 3..6)
    for (let x = 3; x < CARD_W - 3; x++) {
      for (let y = 3; y <= 5; y++) {
        c.set(x, y, Math.floor((x + y) / 3) % 2 === 0 ? stripeA : BLACK);
      }
    }
    // Solid warning header bar
    c.fillRect(4, 6, CARD_W - 8, 9, accent);
    c.text(topTag, CARD_W / 2, 7, BLACK, 'center');
    // Bottom crisp black plate with bright name
    c.fillRect(4, CARD_H - 15, CARD_W - 8, 11, BLACK);
    c.fillRect(4, CARD_H - 16, CARD_W - 8, 1, accent);
    c.text(bottomName, CARD_W / 2, CARD_H - 13, isNuke ? LIME : YELLOW, 'center');
    return c;
  }

  if (template === 'defense') {
    // 3) BÀI PHÒNG THỦ — ARMORED EMERALD SHIELD CARD!
    drawFrame(EMERALD_BG, EMERALD_HI, EMERALD_MID);
    // Solid bright emerald top header with dark text (super readable!)
    c.fillRect(4, 4, CARD_W - 8, 10, EMERALD_HI);
    c.text(topTag, CARD_W / 2, 6, BLACK, 'center');
    // Metallic corner shield studs
    c.fillRect(5, 16, 2, 2, EMERALD_HI);
    c.fillRect(CARD_W - 7, 16, 2, 2, EMERALD_HI);
    // Bottom armored footer
    c.fillRect(4, CARD_H - 15, CARD_W - 8, 11, [8, 22, 16, 255]);
    c.fillRect(4, CARD_H - 16, CARD_W - 8, 1, EMERALD_HI);
    c.text(bottomName, CARD_W / 2, CARD_H - 13, EMERALD_HI, 'center');
    return c;
  }

  // 2) BÀI CHỨC NĂNG — DARK OBSIDIAN TACTICAL CARD WITH COLOR-CODED SOLID HEADER!
  const headerColors: Record<'attack' | 'control' | 'intel' | 'counter', RGBA> = {
    attack: ORANGE,
    control: CYAN,
    intel: GOLD,
    counter: PURPLE,
  };
  const accent = headerColors[template];
  drawFrame(NAVY_BG, accent, NAVY_INNER);

  // Solid vivid top category bar with bold DARK text (highest contrast possible!)
  c.fillRect(4, 4, CARD_W - 8, 10, accent);
  c.text(topTag, CARD_W / 2, 6, BLACK, 'center');

  // Bright metallic tactical corner rivets inside art frame
  c.fillRect(5, 16, 2, 2, accent);
  c.fillRect(CARD_W - 7, 16, 2, 2, accent);
  c.fillRect(5, CARD_H - 19, 2, 2, accent);
  c.fillRect(CARD_W - 7, CARD_H - 19, 2, 2, accent);

  // Clean bottom name strip with crisp white text and full 2px padding!
  c.fillRect(4, CARD_H - 15, CARD_W - 8, 11, [10, 14, 24, 255]);
  c.fillRect(4, CARD_H - 16, CARD_W - 8, 1, accent);
  c.text(bottomName, CARD_W / 2, CARD_H - 13, WHITE, 'center');

  return c;
}

/**
 * Helper: crisp outlined duck head/body at center (cx, cy)
 */
function drawBigDuck(c: PixelCanvas, cx: number, cy: number, mode: 'bomb' | 'nuke'): void {
  const body = mode === 'nuke' ? [34, 44, 40, 255] as RGBA : YELLOW;
  const hi = mode === 'nuke' ? [74, 102, 82, 255] as RGBA : [255, 242, 144, 255] as RGBA;
  const beak = mode === 'nuke' ? LIME : ORANGE;
  const eye = mode === 'nuke' ? LIME : RED;

  // Outline halo
  c.fillCircle(cx - 1, cy + 4, 8, BLACK);
  c.fillCircle(cx - 2, cy - 4, 6, BLACK);
  // Body & head
  c.fillCircle(cx - 1, cy + 4, 7, body);
  c.fillCircle(cx - 2, cy - 4, 5, body);
  // Highlight
  c.fillRect(cx - 5, cy - 7, 3, 2, hi);
  c.fillRect(cx - 6, cy + 1, 3, 3, hi);
  // Angry eyes + brows
  c.fillRect(cx - 5, cy - 6, 3, 1, BLACK);
  c.fillRect(cx - 1, cy - 6, 3, 1, BLACK);
  c.fillRect(cx - 4, cy - 5, 2, 2, eye);
  c.fillRect(cx, cy - 5, 2, 2, eye);
  // Beak
  c.fillRect(cx + 3, cy - 3, 6, 3, BLACK);
  c.fillRect(cx + 3, cy - 2, 5, 2, beak);
  // Lit bomb / radioactive core on chest
  if (mode === 'bomb') {
    c.fillCircle(cx + 7, cy + 4, 4, BLACK);
    c.fillCircle(cx + 7, cy + 4, 3, [46, 52, 66, 255]);
    c.fillRect(cx + 6, cy + 2, 2, 1, WHITE);
    // Fuse & spark
    c.line(cx + 8, cy, cx + 11, cy - 4, GOLD, 1);
    c.fillRect(cx + 10, cy - 6, 3, 3, ORANGE);
    c.set(cx + 11, cy - 5, WHITE);
    c.set(cx + 12, cy - 7, YELLOW);
    c.set(cx + 9, cy - 7, RED);
  } else {
    // Glowing green radiation trefoil emblem
    c.fillCircle(cx - 1, cy + 4, 4, BLACK);
    c.fillRect(cx - 2, cy + 1, 3, 2, LIME);
    c.fillRect(cx - 4, cy + 5, 2, 2, LIME);
    c.fillRect(cx + 1, cy + 5, 2, 2, LIME);
    c.set(cx - 1, cy + 4, WHITE);
    // Toxic aura dots
    c.set(cx - 10, cy - 6, LIME);
    c.set(cx + 10, cy - 5, LIME);
    c.set(cx + 9, cy + 8, LIME);
  }
  // Feet
  c.fillRect(cx - 5, cy + 11, 3, 2, beak);
  c.fillRect(cx + 1, cy + 11, 3, 2, beak);
}

function buildAllCards(): Record<string, PixelCanvas> {
  const out: Record<string, PixelCanvas> = {};
  const cx = 29;
  const cy = 34;

  // ==================== 1) BÀI BOM (2) ====================
  {
    const c = makeCardBase('bomb', 'BOM!', 'VỊT NỔ');
    drawBigDuck(c, cx - 2, cy, 'bomb');
    out.card_vit_no = c;
  }
  {
    const c = makeCardBase('nuke', 'HẠT NHÂN', 'VỊT ĐEN');
    drawBigDuck(c, cx, cy, 'nuke');
    out.card_vit_den = c;
  }

  // ==================== 2) BÀI PHÒNG THỦ (2) ====================
  {
    // Dập Ngòi: Giant crisp scissors snipping a lit fuse!
    const c = makeCardBase('defense', 'GỠ BOM', 'DẬP NGÒI');
    // Fuse burning on top-right
    c.line(cx + 2, cy - 8, cx + 11, cy - 5, BROWN, 2);
    c.fillRect(cx + 10, cy - 7, 3, 3, ORANGE);
    c.set(cx + 11, cy - 6, YELLOW);
    // Silver scissor blades
    c.line(cx - 7, cy - 9, cx + 7, cy + 5, STEEL, 2);
    c.line(cx + 7, cy - 9, cx - 7, cy + 5, WHITE, 2);
    c.fillCircle(cx, cy - 2, 2, GOLD);
    // Bright green scissor handles
    c.strokeCircle(cx - 7, cy + 7, 4, EMERALD_HI);
    c.strokeCircle(cx + 7, cy + 7, 4, EMERALD_HI);
    // Spark snip
    c.set(cx, cy - 9, YELLOW);
    c.set(cx + 2, cy - 11, WHITE);
    out.card_dap_ngoi = c;
  }
  {
    // Chồng Giáp Vịt: Armored emerald & gold duck shield
    const c = makeCardBase('defense', 'GIÁP ÔM', 'GIÁP VỊT');
    c.fillRect(cx - 10, cy - 10, 20, 14, BLACK);
    c.fillRect(cx - 8, cy + 4, 16, 4, BLACK);
    c.fillRect(cx - 5, cy + 8, 10, 3, BLACK);
    c.fillRect(cx - 9, cy - 9, 18, 12, STEEL);
    c.fillRect(cx - 7, cy + 3, 14, 4, STEEL);
    c.fillRect(cx - 4, cy + 7, 8, 3, STEEL);
    c.strokeRect(cx - 9, cy - 9, 18, 12, EMERALD_HI, 1);
    // Cute yellow duck emblem inside shield
    c.fillRect(cx - 5, cy - 5, 9, 7, YELLOW);
    c.fillRect(cx + 4, cy - 3, 3, 2, ORANGE);
    c.fillRect(cx - 2, cy - 3, 2, 2, BLACK);
    out.card_chong_giap_vit = c;
  }

  // ==================== 3) BÀI CHỨC NĂNG — CHẶN (1) ====================
  {
    // Nín!: Giant yellow STOP hand with purple shockwaves!
    const c = makeCardBase('counter', 'CHẶN!', 'NÍN!');
    // Rays
    c.line(cx - 13, cy - 9, cx - 9, cy - 6, PURPLE, 1);
    c.line(cx + 13, cy - 9, cx + 9, cy - 6, PURPLE, 1);
    c.line(cx - 13, cy + 7, cx - 9, cy + 4, PURPLE, 1);
    c.line(cx + 13, cy + 7, cx + 9, cy + 4, PURPLE, 1);
    // Hand outline
    c.fillRect(cx - 7, cy - 2, 14, 10, BLACK);
    for (let f = -6; f <= 4; f += 3) {
      c.fillRect(cx + f, cy - 10, 3, 10, BLACK);
    }
    // Palm & 4 fingers + thumb
    c.fillRect(cx - 6, cy - 1, 12, 8, YELLOW);
    c.fillRect(cx - 5, cy - 9, 2, 9, YELLOW);
    c.fillRect(cx - 2, cy - 10, 2, 10, YELLOW);
    c.fillRect(cx + 1, cy - 10, 2, 10, YELLOW);
    c.fillRect(cx + 4, cy - 8, 2, 8, YELLOW);
    c.fillRect(cx - 9, cy + 1, 4, 3, YELLOW);
    // Wrist cuff
    c.fillRect(cx - 5, cy + 8, 10, 3, RED);
    out.card_nin = c;
  }

  // ==================== 4) BÀI CHỨC NĂNG — TẤN CÔNG (4) ====================
  {
    // Dí Đòn x2: Twin blazing boxing gloves / arrows punching right!
    const c = makeCardBase('attack', 'CÔNG X2', 'DÍ ĐÒN');
    // Top blazing arrow
    c.fillRect(cx - 13, cy - 7, 16, 4, YELLOW);
    c.fillRect(cx - 13, cy - 6, 14, 2, ORANGE);
    c.fillRect(cx + 2, cy - 10, 4, 10, RED);
    c.fillRect(cx + 6, cy - 8, 4, 6, RED);
    c.fillRect(cx + 10, cy - 6, 3, 2, YELLOW);
    // Bottom blazing arrow
    c.fillRect(cx - 9, cy + 3, 16, 4, YELLOW);
    c.fillRect(cx - 9, cy + 4, 14, 2, ORANGE);
    c.fillRect(cx + 6, cy, 4, 10, RED);
    c.fillRect(cx + 10, cy + 2, 3, 6, RED);
    out.card_di_don = c;
  }
  {
    // Chỉ Đích Danh x2: Giant red sniper crosshair
    const c = makeCardBase('attack', 'CHỈ X2', 'CHỈ DANH');
    c.strokeCircle(cx, cy, 10, RED);
    c.strokeCircle(cx, cy, 6, ORANGE);
    c.fillCircle(cx, cy, 2, YELLOW);
    c.fillRect(cx - 13, cy - 1, 9, 2, RED);
    c.fillRect(cx + 5, cy - 1, 9, 2, RED);
    c.fillRect(cx - 1, cy - 13, 2, 9, RED);
    c.fillRect(cx - 1, cy + 5, 2, 9, RED);
    out.card_chi_dich_danh = c;
  }
  {
    // Đóng Thuế: Official tax paper scroll with bold red stamp!
    const c = makeCardBase('attack', 'GÀI BẪY', 'THU THUẾ');
    c.fillRect(cx - 9, cy - 11, 18, 22, BLACK);
    c.fillRect(cx - 8, cy - 10, 16, 20, CREAM_HI);
    c.fillRect(cx - 6, cy - 7, 12, 2, WOOD_DARK);
    c.fillRect(cx - 6, cy - 3, 9, 2, WOOD_DARK);
    // Red circular stamp
    c.strokeCircle(cx + 2, cy + 4, 5, RED);
    c.fillRect(cx, cy + 3, 5, 2, RED);
    out.card_dong_thue = c;
  }
  {
    // Mù Tạm Thời: Bold black sleep blindfold mask with glowing red X eyes!
    const c = makeCardBase('attack', 'BỊT MẮT', 'MÙ BÀI');
    // Strap
    c.fillRect(cx - 14, cy - 2, 28, 3, STEEL_DARK);
    // Big mask body
    c.fillRect(cx - 11, cy - 6, 22, 12, BLACK);
    c.strokeRect(cx - 11, cy - 6, 22, 12, ORANGE, 1);
    c.fillRect(cx - 2, cy + 4, 4, 3, NAVY_BG); // nose bridge cutout
    // Red X eyes
    c.line(cx - 8, cy - 3, cx - 4, cy + 1, RED, 1);
    c.line(cx - 4, cy - 3, cx - 8, cy + 1, RED, 1);
    c.line(cx + 4, cy - 3, cx + 8, cy + 1, RED, 1);
    c.line(cx + 8, cy - 3, cx + 4, cy + 1, RED, 1);
    // Floating question mark
    c.text('?', cx, cy - 13, YELLOW, 'center');
    out.card_mu_tam_thoi = c;
  }

  // ==================== 5) BÀI CHỨC NĂNG — NÉ / ĐIỀU KHIỂN (5) ====================
  {
    // Lượn: Winged sneaker dashing right with speed lines!
    const c = makeCardBase('control', 'BỎ LƯỢT', 'LƯỢN');
    // Speed wind streaks
    c.fillRect(cx - 13, cy - 4, 7, 2, CYAN);
    c.fillRect(cx - 14, cy + 1, 9, 2, WHITE);
    c.fillRect(cx - 11, cy + 6, 6, 2, CYAN);
    // Sneaker
    c.fillRect(cx - 4, cy - 5, 12, 10, WHITE);
    c.fillRect(cx - 4, cy + 5, 16, 4, ORANGE);
    c.fillRect(cx - 4, cy + 8, 16, 2, WHITE);
    c.fillRect(cx + 6, cy, 6, 5, CYAN);
    // Wing
    c.fillRect(cx - 7, cy - 9, 8, 3, CYAN);
    c.fillRect(cx - 5, cy - 6, 6, 2, WHITE);
    out.card_luon = c;
  }
  {
    // Chạy Sấp Mặt: Super rocket-boosted dash clearing ALL stacked turns!
    const c = makeCardBase('control', 'NÉ HẾT!', 'CHẠY SẤP');
    // Twin cyan/gold booster flames
    c.fillRect(cx - 14, cy - 3, 10, 6, ORANGE);
    c.fillRect(cx - 12, cy - 2, 7, 4, YELLOW);
    c.fillRect(cx - 8, cy - 1, 4, 2, WHITE);
    // Sleek arrow-rocket pointing right
    c.fillRect(cx - 4, cy - 6, 12, 12, CYAN);
    c.fillRect(cx + 8, cy - 4, 4, 8, WHITE);
    c.fillRect(cx + 12, cy - 2, 2, 4, WHITE);
    c.fillRect(cx - 2, cy - 3, 6, 6, NAVY_BG);
    c.fillRect(cx, cy - 1, 3, 2, YELLOW);
    out.card_chay_sap_mat = c;
  }
  {
    // Đảo Chiều: Giant crisp double U-turn arrows
    const c = makeCardBase('control', 'ĐẢO VÒNG', 'ĐẢO LƯỢT');
    // Top arrow pointing left
    c.fillRect(cx - 8, cy - 8, 18, 4, CYAN);
    c.fillRect(cx - 10, cy - 10, 4, 8, CYAN);
    c.fillRect(cx - 12, cy - 8, 2, 4, WHITE);
    // Bottom arrow pointing right
    c.fillRect(cx - 10, cy + 4, 18, 4, WHITE);
    c.fillRect(cx + 6, cy + 2, 4, 8, WHITE);
    c.fillRect(cx + 10, cy + 4, 2, 4, CYAN);
    out.card_dao_chieu = c;
  }
  {
    // Móc Đáy: Giant steel fishing hook pulling bottom card!
    const c = makeCardBase('control', 'RÚT ĐÁY', 'MÓC ĐÁY');
    // Fishing hook shaft
    c.fillRect(cx + 2, cy - 11, 3, 15, STEEL);
    c.fillRect(cx - 4, cy + 3, 9, 3, STEEL);
    c.fillRect(cx - 5, cy - 1, 3, 5, STEEL);
    c.fillRect(cx - 7, cy, 2, 2, WHITE); // barb
    // Card hooked at bottom
    c.fillRect(cx - 9, cy + 6, 18, 6, CYAN);
    c.strokeRect(cx - 9, cy + 6, 18, 6, WHITE, 1);
    out.card_moc_day = c;
  }
  {
    // Đổi Đỉnh Đáy: Top & bottom cards with bold up/down swap arrows!
    const c = makeCardBase('control', 'HOÁN ĐỔI', 'ĐỈNH ĐÁY');
    // Top card bar
    c.fillRect(cx - 10, cy - 11, 20, 5, CYAN);
    c.fillRect(cx - 8, cy - 10, 16, 3, WHITE);
    // Bottom card bar
    c.fillRect(cx - 10, cy + 6, 20, 5, ORANGE);
    c.fillRect(cx - 8, cy + 7, 16, 3, YELLOW);
    // Up arrow left
    c.fillRect(cx - 5, cy - 4, 3, 9, WHITE);
    c.fillRect(cx - 7, cy - 3, 7, 2, WHITE);
    // Down arrow right
    c.fillRect(cx + 3, cy - 4, 3, 9, YELLOW);
    c.fillRect(cx + 1, cy + 2, 7, 2, YELLOW);
    out.card_doi_dinh_day = c;
  }

  // ==================== 6) BÀI CHỨC NĂNG — MẸO / SOI (4) ====================
  {
    // Soi 3 Lá: Giant glowing radar eye + 3 mini cards below!
    const c = makeCardBase('intel', 'XEM 3 LÁ', 'SOI 3 LÁ');
    // Big eye
    c.fillRect(cx - 11, cy - 6, 22, 6, WHITE);
    c.fillRect(cx - 8, cy - 8, 16, 10, WHITE);
    c.fillCircle(cx, cy - 3, 4, CYAN);
    c.fillCircle(cx, cy - 3, 2, BLACK);
    c.set(cx - 1, cy - 4, WHITE);
    // 3 little glowing cards underneath
    c.fillRect(cx - 11, cy + 4, 6, 8, GOLD);
    c.fillRect(cx - 3, cy + 4, 6, 8, RED);
    c.fillRect(cx + 5, cy + 4, 6, 8, CYAN);
    out.card_soi_3_la = c;
  }
  {
    // Xếp 3 Lá: 3 cards with golden circular reorder arrows!
    const c = makeCardBase('intel', 'SẮP XẾP', 'XẾP 3 LÁ');
    // 3 vertical cards
    c.fillRect(cx - 12, cy - 5, 6, 10, RED);
    c.fillRect(cx - 3, cy - 5, 6, 10, GOLD);
    c.fillRect(cx + 6, cy - 5, 6, 10, CYAN);
    c.strokeRect(cx - 12, cy - 5, 6, 10, WHITE, 1);
    c.strokeRect(cx - 3, cy - 5, 6, 10, WHITE, 1);
    c.strokeRect(cx + 6, cy - 5, 6, 10, WHITE, 1);
    // Swap arc above & below
    c.fillRect(cx - 8, cy - 10, 16, 2, GOLD);
    c.fillRect(cx + 6, cy - 11, 3, 4, WHITE);
    c.fillRect(cx - 8, cy + 8, 16, 2, GOLD);
    c.fillRect(cx - 9, cy + 7, 3, 4, WHITE);
    out.card_xep_3_la = c;
  }
  {
    // Xào Tung: Swirl of flying mini-cards being shuffled!
    const c = makeCardBase('intel', 'TRỘN XẤP', 'XÀO TUNG');
    // Tornado spiral
    c.strokeCircle(cx, cy, 10, GOLD);
    c.strokeCircle(cx, cy, 6, ORANGE);
    // 3 tilted mini cards flying
    c.fillRect(cx - 12, cy - 9, 7, 9, WHITE);
    c.strokeRect(cx - 12, cy - 9, 7, 9, BLACK, 1);
    c.fillRect(cx + 5, cy - 7, 7, 9, CYAN);
    c.strokeRect(cx + 5, cy - 7, 7, 9, BLACK, 1);
    c.fillRect(cx - 3, cy + 2, 7, 9, GOLD);
    c.strokeRect(cx - 3, cy + 2, 7, 9, BLACK, 1);
    out.card_xao_tung = c;
  }
  {
    // Xin Đểu: Greedy open hand grabbing a golden card!
    const c = makeCardBase('intel', 'ĐÒI 1 LÁ', 'XIN ĐỂU');
    // Grabbed card
    c.fillRect(cx + 2, cy - 11, 10, 13, GOLD);
    c.strokeRect(cx + 2, cy - 11, 10, 13, WHITE, 1);
    c.fillRect(cx + 5, cy - 7, 4, 5, RED);
    // Reaching hand from left
    c.fillRect(cx - 13, cy + 1, 15, 6, ORANGE);
    c.fillRect(cx - 2, cy - 2, 7, 4, YELLOW);
    c.fillRect(cx - 1, cy + 4, 8, 3, YELLOW);
    out.card_xin_deu = c;
  }

  // ==================== 7) BÀI THƯỜNG / COMBO (5 LÁ — CREAM PAPER!) ====================
  {
    // Dép Tổ Ong: Iconic white Vietnamese honeycomb sandal with crisp holes!
    const c = makeCardBase('normal', 'THƯỜNG', 'DÉP');
    // Dark outline
    c.fillRect(cx - 8, cy - 11, 16, 22, WOOD_DARK);
    c.fillRect(cx - 9, cy - 8, 18, 16, WOOD_DARK);
    // Bright white rubber body
    c.fillRect(cx - 7, cy - 10, 14, 20, WHITE);
    c.fillRect(cx - 8, cy - 7, 16, 14, WHITE);
    // Strap ridge
    c.fillRect(cx - 8, cy - 4, 16, 8, [224, 232, 238, 255]);
    // Iconic honeycomb holes!
    for (const [hx, hy] of [
      [-4, -2], [0, -2], [4, -2],
      [-5, 1], [-1, 1], [3, 1],
      [-3, 4], [1, 4],
    ]) {
      c.fillRect(cx + hx, cy + hy, 2, 2, WOOD_DARK);
    }
    out.card_dep_to_ong = c;
  }
  {
    // Pháo Đập: Bright red street firecracker with gold bands & sparks!
    const c = makeCardBase('normal', 'THƯỜNG', 'PHÁO');
    // Red cylinder with dark outline
    c.fillRect(cx - 6, cy - 7, 12, 18, BLACK);
    c.fillRect(cx - 5, cy - 6, 10, 16, RED);
    // Gold paper bands
    c.fillRect(cx - 5, cy - 2, 10, 3, YELLOW);
    c.fillRect(cx - 5, cy + 5, 10, 2, YELLOW);
    // Fuse & loud sparks on top
    c.fillRect(cx - 1, cy - 11, 2, 4, WOOD_DARK);
    c.fillRect(cx - 3, cy - 13, 6, 3, ORANGE);
    c.fillRect(cx - 1, cy - 12, 2, 2, WHITE);
    c.set(cx - 7, cy - 11, YELLOW);
    c.set(cx + 7, cy - 11, RED);
    out.card_phao_dap = c;
  }
  {
    // Trà Đá: Iced tea glass with golden tea, white ice cubes & red straw!
    const c = makeCardBase('normal', 'THƯỜNG', 'TRÀ ĐÁ');
    // Red straw poking out top-right
    c.line(cx + 2, cy - 3, cx + 8, cy - 12, RED, 2);
    // Glass outline
    c.fillRect(cx - 8, cy - 7, 16, 19, WOOD_DARK);
    // Glass interior + amber iced tea
    c.fillRect(cx - 7, cy - 6, 14, 17, CYAN);
    c.fillRect(cx - 7, cy - 2, 14, 13, GOLD);
    c.fillRect(cx - 7, cy + 4, 14, 7, ORANGE);
    // Crisp white ice cubes floating
    c.fillRect(cx - 5, cy - 4, 4, 4, WHITE);
    c.fillRect(cx + 1, cy - 3, 4, 4, WHITE);
    c.fillRect(cx - 2, cy + 2, 4, 3, [255, 245, 200, 255]);
    out.card_tra_da = c;
  }
  {
    // Chảo Gang: Heavy cast-iron skillet with wooden handle & hot steam!
    const c = makeCardBase('normal', 'THƯỜNG', 'CHẢO');
    // Rising steam wisps
    c.fillRect(cx - 6, cy - 12, 2, 5, STEEL_DARK);
    c.fillRect(cx - 1, cy - 13, 2, 6, WHITE);
    // Long brown wooden handle to the right
    c.fillRect(cx + 5, cy, 10, 4, BLACK);
    c.fillRect(cx + 6, cy + 1, 8, 2, BROWN);
    // Heavy cast-iron pan circle
    c.fillCircle(cx - 3, cy + 2, 9, BLACK);
    c.fillCircle(cx - 3, cy + 2, 7, [54, 60, 72, 255]);
    c.fillCircle(cx - 3, cy + 2, 5, [32, 36, 46, 255]);
    c.fillRect(cx - 7, cy - 1, 3, 2, STEEL); // metallic gleam
    out.card_chao_gang = c;
  }
  {
    // Loa Kẹo Kéo: Portable street karaoke trolley speaker + music notes!
    const c = makeCardBase('normal', 'THƯỜNG', 'LOA');
    // Trolley pull handle
    c.strokeRect(cx - 6, cy - 12, 8, 5, STEEL_DARK, 1);
    // Speaker cabinet
    c.fillRect(cx - 9, cy - 7, 14, 19, BLACK);
    c.fillRect(cx - 8, cy - 6, 12, 17, [48, 54, 68, 255]);
    // Top tweeter + big woofer
    c.fillCircle(cx - 2, cy - 2, 2, GOLD);
    c.fillCircle(cx - 2, cy + 5, 4, BLACK);
    c.fillCircle(cx - 2, cy + 5, 2, PINK);
    // Colorful music note blasting out right
    c.fillRect(cx + 7, cy - 6, 2, 8, CYAN_DARK);
    c.fillRect(cx + 7, cy - 6, 5, 2, CYAN_DARK);
    c.fillRect(cx + 5, cy + 1, 3, 2, RED);
    out.card_loa_keo_keo = c;
  }

  // ==================== 8) CARD BACK & BLIND (44×60) ====================
  {
    const c = new PixelCanvas(CARD_W, CARD_H, [0, 0, 0, 0]);
    c.fillRect(1, 0, CARD_W - 2, CARD_H, BLACK);
    c.fillRect(0, 1, CARD_W, CARD_H - 2, BLACK);
    c.fillRect(2, 1, CARD_W - 4, CARD_H - 2, GOLD);
    c.fillRect(1, 2, CARD_W - 2, CARD_H - 4, GOLD);
    c.fillRect(3, 3, CARD_W - 6, CARD_H - 6, [18, 34, 30, 255]);
    // Subtle retro diamond pattern
    for (let y = 6; y < CARD_H - 6; y += 6) {
      for (let x = 6; x < CARD_W - 6; x += 6) {
        c.set(x, y, [32, 62, 54, 255]);
      }
    }
    c.strokeRect(5, 5, CARD_W - 10, CARD_H - 10, [188, 142, 42, 255], 1);
    // Cute yellow pixel duck emblem in center
    c.fillRect(cx - 5, cy - 7, 9, 8, YELLOW);
    c.fillRect(cx + 4, cy - 5, 4, 3, ORANGE);
    c.fillRect(cx - 2, cy - 5, 2, 2, BLACK);
    c.text('VỊT NỔ', cx, cy + 8, GOLD, 'center');
    out.card_back = c;
  }
  {
    const c = new PixelCanvas(CARD_W, CARD_H, [0, 0, 0, 0]);
    c.fillRect(1, 0, CARD_W - 2, CARD_H, BLACK);
    c.fillRect(0, 1, CARD_W, CARD_H - 2, BLACK);
    c.fillRect(2, 1, CARD_W - 4, CARD_H - 2, PURPLE);
    c.fillRect(1, 2, CARD_W - 2, CARD_H - 4, PURPLE);
    c.fillRect(3, 3, CARD_W - 6, CARD_H - 6, [28, 14, 34, 255]);
    // Giant crisp "?"
    c.fillRect(cx - 5, cy - 12, 10, 3, YELLOW);
    c.fillRect(cx + 3, cy - 10, 3, 6, YELLOW);
    c.fillRect(cx - 1, cy - 5, 6, 3, YELLOW);
    c.fillRect(cx - 1, cy - 3, 3, 5, YELLOW);
    c.fillRect(cx - 1, cy + 4, 3, 3, YELLOW);
    c.fillRect(4, CARD_H - 15, CARD_W - 8, 11, BLACK);
    c.text('BỊ MÙ!', cx, CARD_H - 13, RED, 'center');
    out.card_blind = c;
  }

  return out;
}

function buildBackgrounds(): Record<string, PixelCanvas> {
  const out: Record<string, PixelCanvas> = {};
  const W = 320;
  const H = 200;

  // 1) Underground Retro Pixel Table
  {
    const c = new PixelCanvas(W, H, [14, 18, 26, 255]);
    // Brick border walls
    for (let y = 0; y < H; y += 8) {
      for (let x = 0; x < W; x += 16) {
        const off = (y / 8) % 2 === 0 ? 0 : 8;
        c.strokeRect(x + off, y, 16, 8, [22, 28, 40, 255], 1);
      }
    }
    // Warm wooden card table frame
    c.fillRect(12, 18, W - 24, H - 36, [72, 46, 26, 255]);
    c.strokeRect(12, 18, W - 24, H - 36, [118, 78, 42, 255], 2);
    // Deep emerald underground felt surface
    c.fillRect(18, 24, W - 36, H - 48, [16, 56, 42, 255]);
    c.strokeRect(18, 24, W - 36, H - 48, [28, 86, 66, 255], 1);
    // Soft stepped radial spotlight in center (crisp pixel rings, zero blur!)
    c.fillCircle(W / 2, H / 2, 58, [20, 68, 52, 255]);
    c.fillCircle(W / 2, H / 2, 38, [26, 80, 60, 255]);
    // Gold table corner ornaments
    for (let i = 0; i < 6; i++) {
      c.fillRect(24 + i * 6, H - 31, 3, 2, [196, 152, 42, 255]);
      c.fillRect(W - 60 + i * 6, H - 31, 3, 2, [196, 152, 42, 255]);
    }
    out.bg_vitno_table = c;
  }

  // 2) Lobby Background
  {
    const c = new PixelCanvas(W, H, [15, 16, 24, 255]);
    for (let y = 0; y < H; y += 10) {
      for (let x = 0; x < W; x += 20) {
        const off = (y / 10) % 2 === 0 ? 0 : 10;
        c.strokeRect(x + off, y, 20, 10, [24, 26, 38, 255], 1);
      }
    }
    c.fillRect(10, 14, W - 20, H - 28, [18, 22, 34, 235]);
    c.strokeRect(10, 14, W - 20, H - 28, GOLD, 2);
    out.bg_vitno_lobby = c;
  }

  // 3) Victory Background
  {
    const c = new PixelCanvas(W, H, [18, 16, 28, 255]);
    c.fillCircle(W / 2, H / 2 - 6, 82, [34, 28, 46, 255]);
    c.fillCircle(W / 2, H / 2 - 6, 54, [52, 42, 26, 255]);
    c.strokeRect(8, 8, W - 16, H - 16, GOLD, 2);
    out.bg_vitno_victory = c;
  }

  return out;
}

function buildMascots(): Record<string, PixelCanvas> {
  const out: Record<string, PixelCanvas> = {};
  const S = 48;
  const cx = 24;
  const cy = 26;

  const drawMascot = (mood: 'idle' | 'boom' | 'safe'): PixelCanvas => {
    const c = new PixelCanvas(S, S, [0, 0, 0, 0]);
    const body: RGBA = mood === 'boom' ? [60, 56, 66, 255] : YELLOW;
    const shade: RGBA = mood === 'boom' ? [38, 34, 42, 255] : GOLD;
    // Shadow
    c.fillRect(cx - 10, cy + 14, 20, 3, [0, 0, 0, 120]);
    // Feet
    c.fillRect(cx - 8, cy + 11, 5, 3, ORANGE);
    c.fillRect(cx + 3, cy + 11, 5, 3, ORANGE);
    // Body + Head outline
    c.fillCircle(cx, cy + 4, 11, BLACK);
    c.fillCircle(cx, cy - 7, 9, BLACK);
    // Body + Head fill
    c.fillCircle(cx, cy + 4, 9, body);
    c.fillCircle(cx, cy - 7, 7, body);
    c.fillRect(cx - 4, cy + 4, 8, 5, shade);
    // Red street bandana!
    c.fillRect(cx - 7, cy - 13, 14, 4, RED);
    c.fillRect(cx + 7, cy - 12, 4, 2, RED);
    c.fillRect(cx + 8, cy - 10, 3, 2, ORANGE);
    // Eyes
    if (mood === 'boom') {
      c.line(cx - 5, cy - 9, cx - 2, cy - 6, RED, 1);
      c.line(cx - 2, cy - 9, cx - 5, cy - 6, RED, 1);
      c.line(cx + 2, cy - 9, cx + 5, cy - 6, RED, 1);
      c.line(cx + 5, cy - 9, cx + 2, cy - 6, RED, 1);
    } else if (mood === 'safe') {
      // Cool sunglasses
      c.fillRect(cx - 6, cy - 9, 5, 3, BLACK);
      c.fillRect(cx + 1, cy - 9, 5, 3, BLACK);
      c.fillRect(cx - 1, cy - 8, 2, 1, BLACK);
      c.set(cx - 5, cy - 8, CYAN);
      c.set(cx + 2, cy - 8, CYAN);
    } else {
      c.fillRect(cx - 4, cy - 9, 2, 3, BLACK);
      c.fillRect(cx + 2, cy - 9, 2, 3, BLACK);
    }
    // Beak
    c.fillRect(cx + 4, cy - 6, 8, 4, BLACK);
    c.fillRect(cx + 4, cy - 5, 7, 3, ORANGE);
    return c;
  };

  out.duck_mascot_idle = drawMascot('idle');
  out.duck_mascot_boom = drawMascot('boom');
  out.duck_mascot_safe = drawMascot('safe');
  return out;
}

function buildVfxAndBadges(): Record<string, PixelCanvas> {
  const out: Record<string, PixelCanvas> = {};

  // Explosion frames (64×64)
  {
    const b1 = new PixelCanvas(64, 64, [0, 0, 0, 0]);
    b1.fillCircle(32, 32, 22, RED);
    b1.fillCircle(32, 32, 16, ORANGE);
    b1.fillCircle(32, 32, 10, YELLOW);
    b1.fillCircle(32, 32, 5, WHITE);
    out.vfx_boom_1 = b1;

    const b2 = new PixelCanvas(64, 64, [0, 0, 0, 0]);
    b2.fillCircle(32, 32, 30, RED);
    b2.fillCircle(20, 22, 14, ORANGE);
    b2.fillCircle(44, 24, 13, ORANGE);
    b2.fillCircle(32, 44, 14, ORANGE);
    b2.fillCircle(32, 32, 20, YELLOW);
    b2.fillCircle(32, 32, 10, WHITE);
    out.vfx_boom_2 = b2;
  }

  // Defuse spark (48×48)
  {
    const sp = new PixelCanvas(48, 48, [0, 0, 0, 0]);
    sp.strokeCircle(24, 24, 18, EMERALD_HI);
    sp.line(6, 24, 42, 24, EMERALD_HI, 2);
    sp.line(24, 6, 24, 42, EMERALD_HI, 2);
    sp.line(11, 11, 37, 37, YELLOW, 2);
    sp.line(37, 11, 11, 37, YELLOW, 2);
    sp.fillCircle(24, 24, 6, WHITE);
    out.vfx_defuse_spark = sp;
  }

  // Nín! stamp (96×28)
  {
    const st = new PixelCanvas(96, 28, [0, 0, 0, 0]);
    st.fillRect(2, 2, 92, 24, [36, 10, 52, 245]);
    st.strokeRect(1, 1, 94, 26, PURPLE, 2);
    st.strokeRect(4, 4, 88, 20, WHITE, 1);
    st.text('NÍN! CHẶN', 48, 8, YELLOW, 'center', { scale: 1, shadow: BLACK });
    out.vfx_nin_stamp = st;
  }

  // Revolver cylinder (48×48)
  {
    const rev = new PixelCanvas(48, 48, [0, 0, 0, 0]);
    rev.fillCircle(24, 24, 21, BLACK);
    rev.fillCircle(24, 24, 19, STEEL_DARK);
    rev.strokeCircle(24, 24, 19, STEEL);
    rev.fillCircle(24, 24, 4, BLACK);
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3 - Math.PI / 2;
      const hx = Math.round(24 + Math.cos(a) * 11);
      const hy = Math.round(24 + Math.sin(a) * 11);
      rev.fillCircle(hx, hy, 4, BLACK);
      rev.fillCircle(hx, hy, 3, i === 0 ? EMERALD_HI : RED);
    }
    out.vfx_revolver_cylinder = rev;
  }

  // 4 crisp 14×14 status badges
  const makeBadge = (bg: RGBA, border: RGBA, ch: string, fg: RGBA) => {
    const b = new PixelCanvas(14, 14, bg);
    b.strokeRect(0, 0, 14, 14, border, 1);
    b.text(ch, 7, 3, fg, 'center');
    return b;
  };
  out.badge_tax = makeBadge([54, 26, 8, 255], ORANGE, 'T', YELLOW);
  out.badge_blind = makeBadge([42, 12, 54, 255], PURPLE, '?', WHITE);
  out.badge_armor = makeBadge(EMERALD_BG, EMERALD_HI, 'G', EMERALD_HI);
  out.badge_dead = makeBadge(RED_DARK, RED, 'X', RED);

  return out;
}

function main(): void {
  const baseDir = path.join(process.cwd(), 'assets/pixel/vitno');
  const cardsDir = path.join(baseDir, 'cards');
  const bgDir = path.join(baseDir, 'bg');
  const vfxDir = path.join(baseDir, 'vfx');
  for (const d of [baseDir, cardsDir, bgDir, vfxDir]) {
    fs.mkdirSync(d, { recursive: true });
  }

  const manifest: Record<string, { file: string; width: number; height: number }> = {};

  const cards = buildAllCards();
  for (const [key, canvas] of Object.entries(cards)) {
    const rel = `cards/${key}.png`;
    fs.writeFileSync(path.join(baseDir, rel), canvas.toPngBuffer());
    manifest[key] = { file: rel, width: canvas.width, height: canvas.height };
  }

  const bgs = buildBackgrounds();
  for (const [key, canvas] of Object.entries(bgs)) {
    const rel = `bg/${key}.png`;
    fs.writeFileSync(path.join(baseDir, rel), canvas.toPngBuffer());
    manifest[key] = { file: rel, width: canvas.width, height: canvas.height };
  }

  const mascots = buildMascots();
  for (const [key, canvas] of Object.entries(mascots)) {
    const rel = `vfx/${key}.png`;
    fs.writeFileSync(path.join(baseDir, rel), canvas.toPngBuffer());
    manifest[key] = { file: rel, width: canvas.width, height: canvas.height };
  }

  const vfx = buildVfxAndBadges();
  for (const [key, canvas] of Object.entries(vfx)) {
    const rel = `vfx/${key}.png`;
    fs.writeFileSync(path.join(baseDir, rel), canvas.toPngBuffer());
    manifest[key] = { file: rel, width: canvas.width, height: canvas.height };
  }

  fs.writeFileSync(path.join(baseDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`[vitno-assets] Regenerated ${Object.keys(manifest).length} reworked crisp 52x68 pixel-art sprites!`);
}

main();
