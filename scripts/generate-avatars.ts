import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

type RGBA = [number, number, number, number];

const W = 52;
const H = 52;

const OUT_DIR = path.join(process.cwd(), 'assets/pixel/characters');
const MANIFEST_PATH = path.join(process.cwd(), 'assets/pixel/manifest.json');

class Canvas52 {
  readonly data = new Uint8Array(W * H * 4);

  set(x: number, y: number, c: RGBA): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= W || iy < 0 || iy >= H || c[3] === 0) return;
    const i = (iy * W + ix) * 4;
    if (c[3] === 255) {
      this.data[i] = c[0];
      this.data[i + 1] = c[1];
      this.data[i + 2] = c[2];
      this.data[i + 3] = 255;
      return;
    }
    const a = c[3];
    const inv = 255 - a;
    this.data[i] = (c[0] * a + this.data[i] * inv) >> 8;
    this.data[i + 1] = (c[1] * a + this.data[i + 1] * inv) >> 8;
    this.data[i + 2] = (c[2] * a + this.data[i + 2] * inv) >> 8;
    this.data[i + 3] = Math.min(255, this.data[i + 3] + a);
  }

  getAlpha(x: number, y: number): number {
    if (x < 0 || x >= W || y < 0 || y >= H) return 0;
    return this.data[(y * W + x) * 4 + 3];
  }

  rect(x: number, y: number, w: number, h: number, c: RGBA): void {
    for (let py = Math.round(y); py < Math.round(y + h); py++) {
      for (let px = Math.round(x); px < Math.round(x + w); px++) {
        this.set(px, py, c);
      }
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, c: RGBA): void {
    for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
      for (let px = Math.floor(cx - rx); px <= Math.ceil(cx + rx); px++) {
        const dx = (px - cx) / rx;
        const dy = (py - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) this.set(px, py, c);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, c: RGBA, thick = 1): void {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++) {
      const px = x0 + ((x1 - x0) * i) / steps;
      const py = y0 + ((y1 - y0) * i) / steps;
      if (thick <= 1) this.set(px, py, c);
      else this.rect(px - Math.floor(thick / 2), py - Math.floor(thick / 2), thick, thick, c);
    }
  }

  poly(pts: Array<[number, number]>, c: RGBA): void {
    let minY = H;
    let maxY = 0;
    for (const [, y] of pts) {
      minY = Math.min(minY, Math.floor(y));
      maxY = Math.max(maxY, Math.ceil(y));
    }
    for (let y = Math.max(0, minY); y <= Math.min(H - 1, maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const xStart = Math.round(xs[i]);
        const xEnd = Math.round(xs[i + 1]);
        for (let x = xStart; x <= xEnd; x++) this.set(x, y, c);
      }
    }
  }

  /** Draws a clean dark pixel outline around all opaque character pixels + subtle rim vignette */
  outline(color: RGBA = [8, 8, 16, 255]): void {
    const snap = new Uint8Array(this.data);
    const has = (x: number, y: number) =>
      x >= 0 && x < W && y >= 0 && y < H && snap[(y * W + x) * 4 + 3] > 200;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (has(x, y)) continue;
        if (has(x - 1, y) || has(x + 1, y) || has(x, y - 1) || has(x, y + 1)) {
          this.set(x, y, color);
        }
      }
    }
  }

  /** Paints a cohesive dark CRT portrait backdrop behind the character */
  backdrop(top: RGBA, bottom: RGBA, glow: RGBA, glowY = 22): void {
    const out = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) {
      const t = y / (H - 1);
      for (let x = 0; x < W; x++) {
        const dx = (x - 26) / 26;
        const dy = (y - glowY) / 26;
        const g = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
        const g2 = g * g * 0.45;
        const br = Math.min(255, Math.round(top[0] * (1 - t) + bottom[0] * t + glow[0] * g2));
        const bg = Math.min(255, Math.round(top[1] * (1 - t) + bottom[1] * t + glow[1] * g2));
        const bb = Math.min(255, Math.round(top[2] * (1 - t) + bottom[2] * t + glow[2] * g2));
        const scan = y % 2 === 0 ? 0.92 : 1;
        const i = (y * W + x) * 4;
        if (this.data[i + 3] > 180) {
          out[i] = this.data[i];
          out[i + 1] = this.data[i + 1];
          out[i + 2] = this.data[i + 2];
          out[i + 3] = 255;
        } else {
          out[i] = Math.round(br * scan);
          out[i + 1] = Math.round(bg * scan);
          out[i + 2] = Math.round(bb * scan);
          out[i + 3] = 255;
        }
      }
    }
    this.data.set(out);
  }

  toPngBuffer(): Buffer {
    const png = new PNG({ width: W, height: H });
    png.data.set(this.data);
    return PNG.sync.write(png);
  }
}

function drawShoulders(c: Canvas52, main: RGBA, shade: RGBA, hi: RGBA, collar?: RGBA): void {
  c.poly(
    [
      [4, 52],
      [7, 40],
      [18, 36],
      [34, 36],
      [45, 40],
      [48, 52],
    ],
    main
  );
  c.poly(
    [
      [4, 52],
      [7, 40],
      [18, 36],
      [22, 36],
      [17, 52],
    ],
    shade
  );
  c.line(8, 40, 18, 36, hi, 1);
  c.line(34, 36, 44, 40, hi, 1);
  c.rect(21, 32, 10, 10, shade);
  if (collar) {
    c.poly(
      [
        [16, 36],
        [26, 43],
        [36, 36],
        [38, 40],
        [26, 47],
        [14, 40],
      ],
      collar
    );
  }
}

interface AvatarSpec {
  key: string;
  label: string;
  bgGlow: RGBA;
  draw: (c: Canvas52) => void;
}

const AVATARS: AvatarSpec[] = [
  {
    key: 'avatar_01',
    label: 'Mặt Nạ Khí',
    bgGlow: [58, 255, 118, 255],
    draw(c) {
      drawShoulders(c, [48, 60, 44, 255], [28, 36, 26, 255], [82, 102, 72, 255], [38, 46, 34, 255]);
      c.ellipse(26, 23, 14, 15, [62, 74, 56, 255]); // olive hood
      c.ellipse(26, 23, 11, 12, [40, 44, 42, 255]); // mask rubber
      c.ellipse(20, 22, 4.5, 4.5, [22, 42, 28, 255]); // left lens rim
      c.ellipse(32, 22, 4.5, 4.5, [22, 42, 28, 255]); // right lens rim
      c.ellipse(20, 22, 3.2, 3.2, [72, 255, 120, 255]); // glowing green lens
      c.ellipse(32, 22, 3.2, 3.2, [72, 255, 120, 255]);
      c.rect(18, 20, 2, 1, [220, 255, 228, 255]);
      c.rect(30, 20, 2, 1, [220, 255, 228, 255]);
      c.ellipse(26, 31, 5.5, 5, [76, 84, 78, 255]); // filter canister
      c.rect(23, 30, 6, 3, [32, 36, 34, 255]);
      c.line(22, 31, 14, 38, [56, 62, 58, 255], 3); // hose
      c.rect(23, 12, 6, 2, [96, 114, 86, 255]); // hood highlight
    },
  },
  {
    key: 'avatar_02',
    label: 'Khăn Đỏ',
    bgGlow: [255, 72, 86, 255],
    draw(c) {
      drawShoulders(c, [46, 42, 44, 255], [26, 24, 26, 255], [84, 76, 78, 255], [168, 34, 48, 255]);
      c.ellipse(26, 22, 14, 15, [38, 34, 40, 255]); // dark hood
      c.ellipse(26, 22, 10, 11, [214, 168, 134, 255]); // skin
      c.rect(16, 24, 20, 11, [196, 38, 52, 255]); // red bandana mask
      c.line(16, 27, 36, 27, [138, 22, 34, 255], 1);
      c.line(16, 31, 36, 31, [232, 74, 86, 255], 1);
      c.rect(18, 19, 6, 3, [20, 18, 24, 255]); // dark brow
      c.rect(28, 19, 6, 3, [20, 18, 24, 255]);
      c.rect(20, 20, 3, 2, [255, 196, 68, 255]); // amber eyes
      c.rect(29, 20, 3, 2, [255, 196, 68, 255]);
      c.poly([[12, 16], [26, 6], [40, 16], [37, 20], [15, 20]], [54, 48, 56, 255]);
      c.line(17, 13, 35, 13, [210, 48, 58, 255], 1);
    },
  },
  {
    key: 'avatar_03',
    label: 'Kính Quét',
    bgGlow: [62, 224, 255, 255],
    draw(c) {
      drawShoulders(c, [24, 34, 52, 255], [14, 20, 34, 255], [64, 210, 255, 255], [38, 186, 232, 255]);
      c.ellipse(26, 24, 10, 12, [224, 182, 152, 255]); // face
      c.poly([[14, 22], [15, 10], [26, 7], [38, 11], [37, 22], [32, 15], [20, 16]], [26, 32, 48, 255]); // hair
      c.line(19, 9, 32, 10, [68, 232, 255, 255], 1);
      c.rect(15, 19, 22, 6, [12, 22, 34, 255]); // visor frame
      c.rect(17, 20, 18, 4, [52, 236, 255, 255]); // glowing cyan visor
      c.rect(18, 20, 16, 1, [215, 252, 255, 255]);
      c.rect(24, 21, 4, 2, [22, 120, 180, 255]); // scanner bar
      c.line(22, 30, 30, 30, [156, 108, 86, 255], 1); // mouth
    },
  },
  {
    key: 'avatar_04',
    label: 'Cao Bồi',
    bgGlow: [255, 186, 62, 255],
    draw(c) {
      drawShoulders(c, [124, 72, 40, 255], [76, 44, 24, 255], [168, 108, 62, 255], [198, 148, 72, 255]);
      c.ellipse(26, 25, 10, 11, [216, 168, 128, 255]); // face
      c.ellipse(26, 30, 9, 5, [118, 86, 62, 255]); // stubble beard
      c.rect(19, 21, 4, 2, [34, 26, 22, 255]);
      c.rect(29, 21, 4, 2, [34, 26, 22, 255]);
      c.rect(20, 22, 2, 1, [242, 234, 220, 255]);
      c.rect(30, 22, 2, 1, [242, 234, 220, 255]);
      // Wide cowboy hat
      c.ellipse(26, 17, 22, 4, [96, 58, 34, 255]);
      c.poly([[15, 16], [17, 7], [26, 9], [35, 7], [37, 16]], [116, 70, 40, 255]);
      c.rect(15, 13, 22, 3, [224, 176, 64, 255]); // gold hatband
      c.line(27, 29, 36, 31, [216, 206, 188, 255], 2); // cigar
      c.rect(35, 30, 2, 2, [255, 102, 42, 255]); // glowing ember
    },
  },
  {
    key: 'avatar_05',
    label: 'Tóc Đinh',
    bgGlow: [255, 68, 198, 255],
    draw(c) {
      drawShoulders(c, [34, 28, 38, 255], [18, 14, 22, 255], [180, 180, 195, 255], [220, 56, 172, 255]);
      // Studded leather shoulders
      c.rect(10, 38, 2, 2, [225, 230, 240, 255]);
      c.rect(14, 37, 2, 2, [225, 230, 240, 255]);
      c.rect(36, 37, 2, 2, [225, 230, 240, 255]);
      c.rect(40, 38, 2, 2, [225, 230, 240, 255]);
      c.ellipse(26, 25, 10, 11, [228, 184, 152, 255]); // skin
      // Tall magenta mohawk spikes
      c.poly([[21, 15], [19, 4], [25, 12], [26, 2], [29, 12], [33, 5], [31, 15]], [244, 62, 186, 255]);
      c.poly([[23, 15], [25, 6], [28, 15]], [255, 164, 224, 255]);
      // Triangular shades
      c.poly([[15, 20], [25, 20], [23, 25], [17, 25]], [22, 18, 30, 255]);
      c.poly([[27, 20], [37, 20], [35, 25], [29, 25]], [22, 18, 30, 255]);
      c.rect(25, 21, 2, 2, [255, 86, 198, 255]);
      c.line(18, 22, 22, 22, [255, 132, 218, 255], 1);
      c.line(30, 22, 34, 22, [255, 132, 218, 255], 1);
      c.line(22, 30, 30, 29, [160, 74, 86, 255], 1);
    },
  },
  {
    key: 'avatar_06',
    label: 'Bác Sĩ Quạ',
    bgGlow: [192, 176, 108, 255],
    draw(c) {
      drawShoulders(c, [28, 26, 30, 255], [16, 14, 18, 255], [76, 72, 78, 255], [88, 78, 62, 255]);
      c.ellipse(26, 23, 11, 12, [40, 38, 42, 255]); // black cowl
      // Wide brim hat
      c.ellipse(26, 15, 20, 3.5, [28, 24, 30, 255]);
      c.rect(16, 6, 20, 10, [36, 32, 40, 255]);
      c.rect(16, 13, 20, 2, [196, 162, 74, 255]);
      // Glowing circular goggles
      c.ellipse(20, 22, 4, 4, [242, 202, 78, 255]);
      c.ellipse(32, 22, 4, 4, [242, 202, 78, 255]);
      c.ellipse(20, 22, 2, 2, [255, 248, 206, 255]);
      c.ellipse(32, 22, 2, 2, [255, 248, 206, 255]);
      // Long pale beak mask
      c.poly([[20, 24], [32, 24], [35, 36], [26, 39], [19, 32]], [222, 212, 186, 255]);
      c.poly([[26, 24], [32, 24], [35, 36], [26, 39]], [176, 164, 138, 255]);
      c.line(23, 30, 27, 30, [96, 86, 72, 255], 1);
    },
  },
  {
    key: 'avatar_07',
    label: 'Bóng Đêm',
    bgGlow: [255, 48, 72, 255],
    draw(c) {
      drawShoulders(c, [24, 28, 42, 255], [14, 16, 26, 255], [64, 72, 98, 255], [186, 36, 52, 255]);
      c.ellipse(26, 23, 12, 14, [32, 36, 52, 255]); // ninja hood
      c.rect(16, 19, 20, 6, [18, 16, 24, 255]); // eye slit
      c.rect(19, 21, 5, 2, [255, 58, 78, 255]); // glowing red eyes
      c.rect(28, 21, 5, 2, [255, 58, 78, 255]);
      c.rect(20, 21, 2, 1, [255, 224, 224, 255]);
      c.rect(29, 21, 2, 1, [255, 224, 224, 255]);
      // Steel headband plate
      c.rect(15, 13, 22, 4, [186, 36, 52, 255]);
      c.rect(20, 12, 12, 6, [168, 178, 196, 255]);
      c.rect(22, 14, 8, 2, [58, 66, 82, 255]);
      // Lower wrap mask
      c.poly([[14, 25], [38, 25], [36, 36], [16, 36]], [26, 30, 44, 255]);
      c.line(16, 29, 36, 29, [52, 60, 82, 255], 1);
      c.line(17, 33, 35, 33, [52, 60, 82, 255], 1);
    },
  },
  {
    key: 'avatar_08',
    label: 'Bảo Hộ',
    bgGlow: [255, 216, 48, 255],
    draw(c) {
      drawShoulders(c, [224, 184, 42, 255], [156, 118, 24, 255], [255, 228, 108, 255], [46, 50, 56, 255]);
      c.ellipse(26, 23, 14, 14, [238, 198, 48, 255]); // yellow suit hood
      c.ellipse(26, 23, 10, 10, [24, 34, 48, 255]); // dark visor glass
      c.ellipse(22, 19, 4, 2.5, [118, 188, 224, 255]); // glass reflection
      c.rect(19, 25, 14, 2, [255, 220, 72, 255]); // HUD reflection
      c.rect(24, 41, 4, 4, [22, 24, 28, 255]); // hazard badge
      c.rect(25, 42, 2, 2, [255, 198, 36, 255]);
      c.rect(14, 31, 4, 4, [72, 78, 86, 255]); // suit bolts
      c.rect(34, 31, 4, 4, [72, 78, 86, 255]);
    },
  },
  {
    key: 'avatar_09',
    label: 'Thám Tử',
    bgGlow: [152, 196, 255, 255],
    draw(c) {
      drawShoulders(c, [142, 126, 98, 255], [88, 76, 58, 255], [186, 168, 136, 255], [176, 158, 124, 255]);
      c.ellipse(26, 24, 10, 11, [196, 164, 138, 255]); // face in shadow
      c.rect(16, 16, 20, 9, [26, 28, 38, 255]); // dark hat shadow
      // Classic grey fedora
      c.ellipse(26, 16, 19, 3.5, [76, 82, 92, 255]);
      c.poly([[16, 15], [18, 7], [26, 9], [34, 7], [36, 15]], [98, 104, 116, 255]);
      c.rect(16, 13, 20, 2, [34, 38, 48, 255]);
      // Bright glinting glasses
      c.rect(18, 20, 6, 4, [212, 234, 255, 255]);
      c.rect(28, 20, 6, 4, [212, 234, 255, 255]);
      c.rect(24, 21, 4, 1, [140, 152, 168, 255]);
      c.line(19, 21, 22, 23, [255, 255, 255, 255], 1);
      c.line(29, 21, 32, 23, [255, 255, 255, 255], 1);
      c.line(22, 30, 29, 30, [92, 68, 56, 255], 1);
      // Popped trench collar
      c.poly([[12, 36], [20, 32], [22, 46], [10, 44]], [162, 144, 112, 255]);
      c.poly([[40, 36], [32, 32], [30, 46], [42, 44]], [162, 144, 112, 255]);
    },
  },
  {
    key: 'avatar_10',
    label: 'Thợ Hàn',
    bgGlow: [255, 134, 42, 255],
    draw(c) {
      drawShoulders(c, [74, 78, 84, 255], [44, 48, 54, 255], [136, 142, 152, 255], [116, 76, 44, 255]);
      // Heavy iron dome helmet
      c.rect(13, 10, 26, 26, [84, 90, 98, 255]);
      c.ellipse(26, 12, 13, 6, [104, 110, 120, 255]);
      c.rect(15, 14, 22, 18, [64, 68, 76, 255]);
      c.rect(17, 19, 18, 6, [24, 18, 16, 255]); // visor recess
      c.rect(19, 21, 14, 3, [255, 148, 42, 255]); // glowing orange slit
      c.rect(21, 21, 10, 1, [255, 240, 178, 255]);
      // Rivets & breathing vents
      c.rect(15, 15, 2, 2, [168, 174, 184, 255]);
      c.rect(35, 15, 2, 2, [168, 174, 184, 255]);
      c.rect(15, 29, 2, 2, [168, 174, 184, 255]);
      c.rect(35, 29, 2, 2, [168, 174, 184, 255]);
      c.rect(21, 28, 10, 1, [26, 28, 32, 255]);
      c.rect(21, 30, 10, 1, [26, 28, 32, 255]);
    },
  },
  {
    key: 'avatar_11',
    label: 'Mặt Nạ Quỷ',
    bgGlow: [255, 62, 62, 255],
    draw(c) {
      drawShoulders(c, [58, 24, 28, 255], [32, 12, 16, 255], [224, 176, 72, 255], [40, 38, 46, 255]);
      // Dark kabuto helmet
      c.poly([[10, 22], [16, 10], [36, 10], [42, 22], [38, 24], [14, 24]], [36, 34, 44, 255]);
      // Gold crescent crest
      c.poly([[19, 10], [26, 14], [33, 10], [28, 16], [24, 16]], [244, 198, 68, 255]);
      // Horns
      c.poly([[15, 14], [10, 4], [19, 12]], [242, 224, 186, 255]);
      c.poly([[37, 14], [42, 4], [33, 12]], [242, 224, 186, 255]);
      // Crimson Oni mask
      c.ellipse(26, 27, 11, 10, [198, 36, 46, 255]);
      c.rect(18, 21, 5, 3, [255, 222, 72, 255]); // fierce gold eyes
      c.rect(29, 21, 5, 3, [255, 222, 72, 255]);
      c.rect(20, 29, 12, 4, [28, 12, 16, 255]); // grin
      c.rect(21, 29, 2, 2, [246, 236, 216, 255]); // fangs
      c.rect(29, 29, 2, 2, [246, 236, 216, 255]);
      c.rect(24, 31, 4, 1, [246, 236, 216, 255]);
    },
  },
  {
    key: 'avatar_12',
    label: 'Y Tá',
    bgGlow: [62, 232, 198, 255],
    draw(c) {
      drawShoulders(c, [42, 138, 132, 255], [24, 86, 84, 255], [96, 214, 206, 255], [236, 240, 244, 255]);
      c.ellipse(26, 24, 10, 11, [228, 188, 162, 255]); // face
      c.rect(17, 25, 18, 9, [228, 238, 244, 255]); // surgical mask
      c.line(17, 28, 35, 28, [186, 204, 216, 255], 1);
      c.rect(19, 20, 4, 2, [34, 48, 56, 255]);
      c.rect(29, 20, 4, 2, [34, 48, 56, 255]);
      c.rect(20, 21, 2, 1, [72, 238, 214, 255]);
      c.rect(30, 21, 2, 1, [72, 238, 214, 255]);
      // White medic helmet with red cross
      c.ellipse(26, 15, 13, 8, [238, 242, 246, 255]);
      c.rect(14, 13, 24, 5, [218, 224, 232, 255]);
      c.rect(24, 8, 4, 9, [228, 44, 58, 255]);
      c.rect(21, 11, 10, 3, [228, 44, 58, 255]);
    },
  },
  {
    key: 'avatar_13',
    label: 'Cựu Binh',
    bgGlow: [148, 188, 96, 255],
    draw(c) {
      drawShoulders(c, [72, 86, 56, 255], [44, 54, 34, 255], [118, 136, 92, 255], [96, 76, 52, 255]);
      c.ellipse(26, 25, 10, 11, [206, 158, 122, 255]); // face
      c.line(21, 19, 34, 27, [146, 86, 78, 255], 1); // scar
      c.line(18, 21, 35, 16, [22, 22, 26, 255], 1); // eyepatch strap
      c.ellipse(21, 21, 4, 3.5, [24, 24, 28, 255]); // eyepatch
      c.rect(29, 20, 4, 2, [34, 28, 24, 255]);
      c.rect(30, 21, 2, 1, [236, 238, 242, 255]);
      // Tilted tactical beret
      c.poly([[12, 17], [16, 8], [32, 6], [41, 13], [36, 18], [16, 18]], [136, 36, 44, 255]);
      c.rect(21, 12, 3, 3, [238, 196, 68, 255]); // beret emblem
      c.line(22, 30, 30, 30, [118, 76, 62, 255], 1);
      c.ellipse(26, 32, 9, 4, [96, 78, 62, 255]); // short beard
    },
  },
  {
    key: 'avatar_14',
    label: 'Áo Trùm',
    bgGlow: [164, 96, 255, 255],
    draw(c) {
      drawShoulders(c, [58, 42, 98, 255], [34, 24, 62, 255], [142, 102, 242, 255], [108, 68, 196, 255]);
      c.ellipse(26, 23, 14, 15, [68, 50, 114, 255]); // hoodie
      c.ellipse(26, 24, 9, 10, [18, 14, 26, 255]); // shadow inside hood
      // Neon headphones on sides
      c.rect(10, 19, 4, 11, [168, 92, 255, 255]);
      c.rect(38, 19, 4, 11, [168, 92, 255, 255]);
      c.rect(11, 21, 2, 7, [232, 192, 255, 255]);
      c.rect(39, 21, 2, 7, [232, 192, 255, 255]);
      // Glowing pixel eyes + grin mask
      c.rect(20, 20, 4, 3, [202, 134, 255, 255]);
      c.rect(28, 20, 4, 3, [202, 134, 255, 255]);
      c.line(20, 28, 23, 30, [202, 134, 255, 255], 1);
      c.line(23, 30, 29, 30, [202, 134, 255, 255], 1);
      c.line(29, 30, 32, 28, [202, 134, 255, 255], 1);
    },
  },
  {
    key: 'avatar_15',
    label: 'Phi Công',
    bgGlow: [118, 198, 255, 255],
    draw(c) {
      drawShoulders(c, [96, 62, 38, 255], [58, 36, 22, 255], [148, 102, 66, 255], [228, 224, 212, 255]);
      // White wool flight scarf
      c.rect(16, 33, 20, 7, [232, 228, 218, 255]);
      c.rect(28, 38, 6, 12, [216, 210, 198, 255]);
      c.ellipse(26, 24, 10, 11, [218, 174, 140, 255]); // face
      // Leather flight cap with ear flaps
      c.ellipse(26, 17, 13, 10, [112, 72, 42, 255]);
      c.rect(13, 19, 4, 12, [96, 60, 34, 255]);
      c.rect(35, 19, 4, 12, [96, 60, 34, 255]);
      // Brass aviator goggles on forehead/eyes
      c.ellipse(20, 18, 5, 4.5, [208, 162, 64, 255]);
      c.ellipse(32, 18, 5, 4.5, [208, 162, 64, 255]);
      c.ellipse(20, 18, 3.2, 2.8, [96, 204, 244, 255]);
      c.ellipse(32, 18, 3.2, 2.8, [96, 204, 244, 255]);
      c.rect(18, 16, 2, 1, [225, 248, 255, 255]);
      c.rect(30, 16, 2, 1, [225, 248, 255, 255]);
      c.rect(20, 24, 3, 2, [34, 28, 24, 255]);
      c.rect(29, 24, 3, 2, [34, 28, 24, 255]);
      c.line(23, 30, 29, 29, [132, 86, 68, 255], 1);
    },
  },
  {
    key: 'avatar_16',
    label: 'Chú Hề',
    bgGlow: [255, 198, 58, 255],
    draw(c) {
      drawShoulders(c, [96, 38, 134, 255], [58, 22, 82, 255], [242, 196, 68, 255], [238, 192, 64, 255]);
      // Jester two-tone floppy horns
      c.poly([[18, 14], [6, 5], [14, 19]], [136, 52, 184, 255]);
      c.poly([[34, 14], [46, 5], [38, 19]], [232, 184, 54, 255]);
      c.ellipse(6, 5, 2.5, 2.5, [242, 196, 68, 255]);
      c.ellipse(46, 5, 2.5, 2.5, [186, 82, 232, 255]);
      // Split pale mask face
      c.ellipse(26, 24, 11, 12, [238, 232, 220, 255]);
      c.poly([[26, 12], [37, 24], [26, 36]], [42, 28, 58, 255]); // dark half
      // Diamond eyes
      c.poly([[18, 21], [21, 17], [24, 21], [21, 25]], [136, 48, 188, 255]);
      c.rect(20, 20, 2, 2, [255, 232, 88, 255]);
      c.poly([[28, 21], [31, 17], [34, 21], [31, 25]], [236, 188, 58, 255]);
      c.rect(30, 20, 2, 2, [255, 72, 92, 255]);
      // Red grin
      c.line(19, 28, 26, 32, [218, 38, 56, 255], 2);
      c.line(26, 32, 33, 28, [218, 38, 56, 255], 2);
    },
  },
];

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as Record<
    string,
    { file: string; width: number; height: number; category: string }
  >;

  for (const spec of AVATARS) {
    const canvas = new Canvas52();
    spec.draw(canvas);
    canvas.outline([8, 8, 16, 255]);
    canvas.backdrop([14, 18, 28, 255], [8, 10, 16, 255], spec.bgGlow, 24);
    const buf = canvas.toPngBuffer();
    const filePath = path.join(OUT_DIR, `${spec.key}.png`);
    fs.writeFileSync(filePath, buf);
    manifest[spec.key] = {
      file: `characters/${spec.key}.png`,
      width: W,
      height: H,
      category: 'characters',
    };
  }

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Generated ${AVATARS.length} cohesive 52x52 pixel-art avatars & updated manifest.json`);
}

main();
