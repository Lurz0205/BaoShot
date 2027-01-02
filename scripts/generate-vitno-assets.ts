/**
 * Procedural Retro Pixel-Art Asset Generator for VỊT NỔ (BaoShot).
 * Generates 40 crisp, 100% original pixel-art PNG sprites (zero blur, zero anti-aliasing,
 * strictly nearest-neighbor integer pixels) into `assets/pixel/vitno/` + `manifest.json`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { RGBA } from '../src/render/pixel-font';
import { PixelSurface } from '../src/render/surface';

const OUT_DIR = path.join(process.cwd(), 'assets/pixel/vitno');

interface ManifestEntry {
  file: string;
  width: number;
  height: number;
  category: 'cards' | 'backgrounds' | 'mascots' | 'vfx' | 'badges';
}

const manifest: Record<string, ManifestEntry> = {};

function saveSprite(
  key: string,
  category: ManifestEntry['category'],
  relFile: string,
  surface: PixelSurface
): void {
  const fullPath = path.join(OUT_DIR, relFile);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  const png = new PNG({ width: surface.width, height: surface.height });
  png.data = Buffer.from(surface.data);
  fs.writeFileSync(fullPath, PNG.sync.write(png, { colorType: 6 }));
  manifest[key] = {
    file: relFile,
    width: surface.width,
    height: surface.height,
    category,
  };
}

// --- Shared Pixel Drawing Helpers ---

function drawPattern(
  s: PixelSurface,
  ox: number,
  oy: number,
  rows: string[],
  palette: Record<string, RGBA>,
  scale = 1
): void {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.' || ch === ' ') continue;
      const col = palette[ch];
      if (!col) continue;
      if (scale === 1) {
        s.setPixel(ox + x, oy + y, col);
      } else {
        s.fillRect(ox + x * scale, oy + y * scale, scale, scale, col);
      }
    }
  }
}

function drawCircle(
  s: PixelSurface,
  cx: number,
  cy: number,
  r: number,
  color: RGBA
): void {
  const r2 = r * r;
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r2) {
        s.setPixel(cx + x, cy + y, color);
      }
    }
  }
}

function drawLine(
  s: PixelSurface,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: RGBA
): void {
  let dx = Math.abs(x1 - x0);
  let dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  let x = x0;
  let y = y0;
  while (true) {
    s.setPixel(x, y, color);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x += sx;
    }
    if (e2 < dx) {
      err += dx;
      y += sy;
    }
  }
}

// --- Category Palettes for 32x48 Cards ---

interface CardTheme {
  outer: RGBA;
  border: RGBA;
  borderHi: RGBA;
  bgTop: RGBA;
  bgBot: RGBA;
  artBg: RGBA;
  tagColor: RGBA;
}

const THEMES: Record<string, CardTheme> = {
  bomb: {
    outer: [14, 6, 8, 255],
    border: [232, 42, 58, 255],
    borderHi: [255, 134, 112, 255],
    bgTop: [54, 12, 18, 255],
    bgBot: [28, 8, 12, 255],
    artBg: [24, 9, 13, 255],
    tagColor: [255, 210, 62, 255],
  },
  nuke: {
    outer: [8, 12, 8, 255],
    border: [92, 255, 76, 255],
    borderHi: [215, 255, 160, 255],
    bgTop: [16, 30, 18, 255],
    bgBot: [10, 16, 12, 255],
    artBg: [12, 18, 14, 255],
    tagColor: [110, 255, 80, 255],
  },
  defense: {
    outer: [8, 18, 12, 255],
    border: [46, 224, 118, 255],
    borderHi: [166, 255, 200, 255],
    bgTop: [14, 48, 30, 255],
    bgBot: [10, 28, 20, 255],
    artBg: [12, 32, 24, 255],
    tagColor: [128, 255, 178, 255],
  },
  counter: {
    outer: [16, 8, 24, 255],
    border: [196, 76, 255, 255],
    borderHi: [242, 176, 255, 255],
    bgTop: [46, 16, 66, 255],
    bgBot: [24, 10, 38, 255],
    artBg: [26, 12, 42, 255],
    tagColor: [255, 228, 92, 255],
  },
  attack: {
    outer: [22, 10, 6, 255],
    border: [255, 120, 38, 255],
    borderHi: [255, 202, 118, 255],
    bgTop: [58, 24, 12, 255],
    bgBot: [32, 14, 10, 255],
    artBg: [34, 15, 12, 255],
    tagColor: [255, 200, 82, 255],
  },
  control: {
    outer: [8, 16, 24, 255],
    border: [54, 198, 255, 255],
    borderHi: [176, 236, 255, 255],
    bgTop: [14, 38, 58, 255],
    bgBot: [10, 22, 36, 255],
    artBg: [12, 26, 42, 255],
    tagColor: [140, 232, 255, 255],
  },
  intel: {
    outer: [22, 16, 6, 255],
    border: [255, 198, 48, 255],
    borderHi: [255, 240, 158, 255],
    bgTop: [52, 38, 12, 255],
    bgBot: [30, 22, 10, 255],
    artBg: [30, 22, 12, 255],
    tagColor: [255, 232, 120, 255],
  },
  combo: {
    outer: [20, 12, 18, 255],
    border: [244, 126, 178, 255],
    borderHi: [255, 206, 228, 255],
    bgTop: [48, 24, 42, 255],
    bgBot: [28, 16, 28, 255],
    artBg: [30, 20, 32, 255],
    tagColor: [255, 222, 148, 255],
  },
};

function createCardBase(theme: CardTheme, code: string): PixelSurface {
  const s = new PixelSurface(32, 48);
  // Crisp rounded-corner pixel card frame (1px cut corners)
  s.fillRect(1, 0, 30, 48, theme.outer);
  s.fillRect(0, 1, 32, 46, theme.outer);
  // Colored category border (2px)
  s.fillRect(2, 1, 28, 46, theme.border);
  s.fillRect(1, 2, 30, 44, theme.border);
  // Top-left bevel highlight
  s.fillRect(2, 1, 26, 1, theme.borderHi);
  s.fillRect(1, 2, 1, 42, theme.borderHi);
  // Inner body split gradient (retro two-tone)
  s.fillRect(3, 3, 26, 22, theme.bgTop);
  s.fillRect(3, 25, 26, 20, theme.bgBot);
  // Artwork frame window (24x24 at x=4, y=10)
  s.fillRect(4, 10, 24, 24, theme.artBg);
  s.strokeRect(4, 10, 24, 24, theme.outer, 1);
  // Corner pixels inside art box
  s.setPixel(5, 11, theme.border);
  s.setPixel(26, 11, theme.border);
  s.setPixel(5, 32, theme.border);
  s.setPixel(26, 32, theme.border);

  // Crisp top header label (tiny 3px-wide pixel code or icon pip)
  s.text(code, 16, 4, theme.tagColor, { align: 'center', shadow: [8, 8, 12, 255] });

  // Bottom footer bar with category stripe
  s.fillRect(4, 36, 24, 8, [12, 14, 20, 235]);
  s.strokeRect(4, 36, 24, 8, theme.border, 1);
  return s;
}

function finalizeCard(s: PixelSurface, footerLabel: string, color: RGBA): PixelSurface {
  s.text(footerLabel, 16, 37, color, { align: 'center', shadow: false });
  return s;
}

// Shared vibrant pixel art colors
const P: Record<string, RGBA> = {
  K: [14, 14, 18, 255], // outline black
  W: [248, 250, 255, 255], // pure white
  S: [184, 198, 214, 255], // silver/steel
  G: [108, 120, 136, 255], // dark gray
  Y: [255, 216, 48, 255], // duck yellow
  y: [218, 158, 20, 255], // duck shadow yellow
  O: [255, 122, 32, 255], // beak orange
  R: [244, 48, 62, 255], // alarm red
  r: [164, 24, 38, 255], // dark red
  E: [62, 255, 118, 255], // neon green
  e: [26, 152, 72, 255], // dark green
  C: [62, 218, 255, 255], // cyan
  B: [56, 126, 244, 255], // blue
  b: [28, 64, 148, 255], // navy blue
  P: [204, 82, 255, 255], // neon purple
  p: [118, 36, 178, 255], // dark purple
  M: [255, 116, 182, 255], // pink
  N: [154, 96, 52, 255], // brown
  n: [96, 58, 32, 255], // dark brown
  D: [34, 38, 46, 255], // charcoal
  F: [255, 244, 168, 255], // spark flash
};

function generateAllCards(): void {
  // 1. VỊT NỔ (Duck holding lit dynamite!)
  {
    const s = createCardBase(THEMES.bomb, 'BOM');
    drawPattern(
      s,
      8,
      13,
      [
        '......FF..F.....',
        '.....FOOOF......',
        '....KKKK.F......',
        '...KYYYYK.......',
        '..KYKYYKYYK.....',
        '..KYYYYYYOOOK...',
        '..KYYYYYOOOOK...',
        '...KYYYYKKK.....',
        '..KYYYYYYKRRK...',
        '.KYYYYYYKRRRK...',
        '.KYyyyyYKRRRK...',
        '..KyyyyKKRRK....',
        '...KKKK..KK.....',
        '....OO..OO......',
      ],
      P
    );
    saveSprite('card_vit_no', 'cards', 'cards/vit_no.png', finalizeCard(s, 'V.NỔ', [255, 92, 92, 255]));
  }

  // 2. VỊT ĐEN HẠT NHÂN (Black duck with glowing nuclear eyes + radiation sign)
  {
    const s = createCardBase(THEMES.nuke, 'NUKE');
    drawPattern(
      s,
      8,
      13,
      [
        '....EE....EE....',
        '...E..KKKK..E...',
        '.....KDDDDK.....',
        '....KDKDDKDK....',
        '....KDEKKEKDK...',
        '....KDDDDDEEEK..',
        '.....KDDDDKKK...',
        '...KKDDDDDDKK...',
        '..KDDDEEEEDDDK..',
        '..KDDEDDDDEDDK..',
        '..KDDDEEEEDDDK..',
        '...KKDDDDDDKK...',
        '.....EE..EE.....',
        '....EEE..EEE....',
      ],
      P
    );
    saveSprite('card_vit_den', 'cards', 'cards/vit_den.png', finalizeCard(s, 'ĐEN', [110, 255, 96, 255]));
  }

  // 3. DẬP NGÒI (Wire cutter pliers + green spark)
  {
    const s = createCardBase(THEMES.defense, 'GỠ');
    drawPattern(
      s,
      8,
      13,
      [
        '.....F....F.....',
        '....KK....KK....',
        '...KSSK..KSSK...',
        '...KSSK..KSSK...',
        '....KSSKKSSK....',
        '.....KSSSKK.....',
        '......KWWK......',
        '.....KEKKKE.....',
        '....KEEKKKEE....',
        '...KEEeKKKeEK...',
        '...KEeK..KeEK...',
        '..KEeK....KeEK..',
        '..KKK......KKK..',
        '......CCCC......',
      ],
      P
    );
    saveSprite('card_dap_ngoi', 'cards', 'cards/dap_ngoi.png', finalizeCard(s, 'DẬP', [118, 255, 168, 255]));
  }

  // 4. CHỒNG GIÁP VỊT (Steel helmet & armor shielding a mini duck)
  {
    const s = createCardBase(THEMES.defense, 'GIÁP');
    drawPattern(
      s,
      8,
      13,
      [
        '....KKKKKKKK....',
        '...KSSSSSSSSK...',
        '..KSWWSSSSSSSK..',
        '..KSSSSSSSSSSK..',
        '..KGGKKKKKKGGK..',
        '..KGSKYYYYKSGK..',
        '..KGSKYKKYKSGK..',
        '..KGSKYYOOKSGK..',
        '...KSKYYYYKSK...',
        '...KSSKKKKSSK...',
        '....KSSWWSSK....',
        '.....KSSSSK.....',
        '......KGGK......',
        '.......KK.......',
      ],
      P
    );
    saveSprite('card_chong_giap_vit', 'cards', 'cards/chong_giap_vit.png', finalizeCard(s, 'GIÁP', [148, 255, 198, 255]));
  }

  // 5. NÍN! (Stop hand + neon purple X lightning)
  {
    const s = createCardBase(THEMES.counter, 'CHẶN');
    drawPattern(
      s,
      8,
      13,
      [
        'P....K.K.K.....P',
        '.P..KYKYKYK...P.',
        '..P.KYKYKYKK.P..',
        '....KYKYKYKYK...',
        '...KKYYYYYYYK...',
        '..KYYKYYYYYYK...',
        '..KYYKYYYYYYK...',
        '...KKYYYYYYYK...',
        '....KYYYYYYK....',
        '....KYYYYYYK....',
        '..P..KyyyyK..P..',
        '.P....KKKK....P.',
        'P....RRRRRR....P',
        '.....RWWWWK.....',
      ],
      P
    );
    saveSprite('card_nin', 'cards', 'cards/nin.png', finalizeCard(s, 'NÍN!', [255, 224, 96, 255]));
  }

  // 6. LƯỢN (Winged sandal gliding away)
  {
    const s = createCardBase(THEMES.control, 'NÉ');
    drawPattern(
      s,
      8,
      13,
      [
        '........KKKK....',
        '......KKWWWWK...',
        '....KKWWCCCCK...',
        '...KWWCCCCCCK...',
        '..KWWCCKKKKK....',
        '..KWWCCK........',
        '...KKKK..CCCC...',
        '.CC....KKKKKKKK.',
        '....KKKOOOOOOOO.',
        '..CCKOOYYYYYYOOK',
        '....KOOOOOOOOOOK',
        '..CC.KKKKKKKKKK.',
        '................',
        '....CC....CC....',
      ],
      P
    );
    saveSprite('card_luon', 'cards', 'cards/luon.png', finalizeCard(s, 'LƯỢN', [128, 232, 255, 255]));
  }

  // 7. DÍ ĐÒN x2 (Twin blazing arrows!)
  {
    const s = createCardBase(THEMES.attack, 'X2');
    drawPattern(
      s,
      8,
      13,
      [
        '........KK......',
        '........KRK.....',
        '.KKKKKKKRRRK....',
        '.KOOOOORRRRRK...',
        '.KYYYYYRRRRRK...',
        '.KKKKKKKRRRK....',
        '........KRK.....',
        '........KK..KK..',
        '............KRK.',
        '....KKKKKKKKRRRK',
        '....KOOOOOORRRRK',
        '....KYYYYYYRRRRK',
        '....KKKKKKKKRRRK',
        '............KK..',
      ],
      P
    );
    saveSprite('card_di_don', 'cards', 'cards/di_don.png', finalizeCard(s, 'DÍx2', [255, 196, 86, 255]));
  }

  // 8. SOI 3 LÁ (Golden third eye scanning 3 mini cards)
  {
    const s = createCardBase(THEMES.intel, 'SOI');
    drawPattern(
      s,
      8,
      13,
      [
        '....KKKKKKKK....',
        '..KKWWWWWWWWKK..',
        '.KWWWWWCCWWWWWK.',
        'KWWWWCCKKCCWWWWK',
        '.KWWWWWCCWWWWWK.',
        '..KKWWWWWWWWKK..',
        '....KKKKKKKK....',
        '.....Y..Y..Y....',
        '..KKKK.KKKK.KKKK',
        '..KWWK.KRRK.KCCK',
        '..KWWK.KRRK.KCCK',
        '..KWWK.KRRK.KCCK',
        '..KKKK.KKKK.KKKK',
        '................',
      ],
      P
    );
    saveSprite('card_soi_3_la', 'cards', 'cards/soi_3_la.png', finalizeCard(s, 'SOI3', [255, 232, 118, 255]));
  }

  // 9. XÀO TUNG (Swirling shuffled cards vortex)
  {
    const s = createCardBase(THEMES.intel, 'XÀO');
    drawPattern(
      s,
      8,
      13,
      [
        '....YYYY........',
        '..YYKKKK........',
        '.Y..KWWK...KKKK.',
        '....KWWK...KCCK.',
        '....KWWK..Y.KCCK',
        '....KKKK.Y..KKKK',
        '......YYY.......',
        '..KKKK..YY......',
        '..KRRK....Y.....',
        '..KRRK...KKKK...',
        '..KRRK...KYYK...',
        '..KKKK...KYYK...',
        '......YYYYKKK...',
        '................',
      ],
      P
    );
    saveSprite('card_xao_tung', 'cards', 'cards/xao_tung.png', finalizeCard(s, 'XÀO', [255, 224, 110, 255]));
  }

  // 10. XIN ĐỂU (Cheeky grabbing hand + card)
  {
    const s = createCardBase(THEMES.intel, 'XIN');
    drawPattern(
      s,
      8,
      13,
      [
        '........KKKKKK..',
        '........KYYYYK..',
        '........KYKKYK..',
        '........KYYYYK..',
        '..KKKK..KYYYYK..',
        '.KOOOOOKKKKKKK..',
        'KOOOKOOOK.......',
        'KOOOOOOOOK......',
        '.KOOOOOOOOK.....',
        '..KOOOOOOOK.....',
        '...KOOOOOK......',
        '....KKKKK.......',
        '..YYYY...YYYY...',
        '................',
      ],
      P
    );
    saveSprite('card_xin_deu', 'cards', 'cards/xin_deu.png', finalizeCard(s, 'XIN', [255, 218, 102, 255]));
  }

  // 11. CHẠY SẤP MẶT (Turbo super-skip running boots + dust clouds)
  {
    const s = createCardBase(THEMES.control, 'CHẠY');
    drawPattern(
      s,
      8,
      13,
      [
        '.......CCCC.....',
        '.....CC....CC...',
        '........KKKKK...',
        '.......KCCCCK...',
        '......KCCWWCK...',
        '..WW..KCCCCK....',
        '.WWWWKCCCCKKK...',
        '..WWKCCCCCCCKK..',
        '....KKKKKKKKKK..',
        '.WW....KKKKK....',
        'WWWW..KOOOOOK...',
        '.WW..KOOOOOOOK..',
        '.....KKKKKKKKK..',
        '................',
      ],
      P
    );
    saveSprite('card_chay_sap_mat', 'cards', 'cards/chay_sap_mat.png', finalizeCard(s, 'CHẠY', [132, 236, 255, 255]));
  }

  // 12. ĐẢO CHIỀU (Twin curved reverse arrows)
  {
    const s = createCardBase(THEMES.control, 'ĐẢO');
    drawPattern(
      s,
      8,
      13,
      [
        '......KK........',
        '.....KCK........',
        '....KCCKKKKKK...',
        '...KCCCCCCCCCK..',
        '....KCCKKKKKCK..',
        '.....KCK...KCK..',
        '......KK...KK...',
        '...KK......KK...',
        '..KCK.....KCK...',
        '..KCKKKKKKCCK...',
        '..KCCCCCCCCCK...',
        '...KKKKKKCCK....',
        '........KCK.....',
        '.........KK.....',
      ],
      P
    );
    saveSprite('card_dao_chieu', 'cards', 'cards/dao_chieu.png', finalizeCard(s, 'ĐẢO', [132, 236, 255, 255]));
  }

  // 13. MÓC ĐÁY (Steel fishing hook grabbing bottom card)
  {
    const s = createCardBase(THEMES.control, 'ĐÁY');
    drawPattern(
      s,
      8,
      13,
      [
        '.......KSK......',
        '.......KSK......',
        '.......KSK......',
        '.......KSK......',
        '.......KSK......',
        '....KK.KSK......',
        '...KSSKKSK......',
        '...KSK.KSK......',
        '...KSSKSSK......',
        '....KKKKKK......',
        '...KKKKKKKKKK...',
        '...KCCCCCCCCK...',
        '...KCCWWWWCCK...',
        '...KKKKKKKKKK...',
      ],
      P
    );
    saveSprite('card_moc_day', 'cards', 'cards/moc_day.png', finalizeCard(s, 'MÓC', [132, 236, 255, 255]));
  }

  // 14. CHỈ ĐÍCH DANH x2 (Red sniper crosshair + x2)
  {
    const s = createCardBase(THEMES.attack, 'CHỈ');
    drawPattern(
      s,
      8,
      13,
      [
        '.......RR.......',
        '....RRR..RRR....',
        '...R...RR...R...',
        '..R....RR....R..',
        '.R....RYYR....R.',
        '.R...RYRRYR...R.',
        'RRRRRYRRRRRRRRRR',
        '.R...RYRRYR...R.',
        '.R....RYYR....R.',
        '..R....RR....R..',
        '...R...RR...R...',
        '....RRR..RRR....',
        '.......RR.......',
        '....YYYYYYYY....',
      ],
      P
    );
    saveSprite('card_chi_dich_danh', 'cards', 'cards/chi_dich_danh.png', finalizeCard(s, 'CHỈ2', [255, 196, 86, 255]));
  }

  // 15. XẾP 3 LÁ (3 cards with glowing yellow reorder arrows)
  {
    const s = createCardBase(THEMES.intel, 'XẾP');
    drawPattern(
      s,
      8,
      13,
      [
        '....YYYYYYYY....',
        '...Y........Y...',
        '..YYY......YYY..',
        '................',
        '.KKKK.KKKK.KKKK.',
        '.KRRK.KYYK.KCCK.',
        '.KRRK.KYYK.KCCK.',
        '.KRRK.KYYK.KCCK.',
        '.KRRK.KYYK.KCCK.',
        '.KKKK.KKKK.KKKK.',
        '................',
        '..YYY......YYY..',
        '...Y........Y...',
        '....YYYYYYYY....',
      ],
      P
    );
    saveSprite('card_xep_3_la', 'cards', 'cards/xep_3_la.png', finalizeCard(s, 'XẾP3', [255, 232, 118, 255]));
  }

  // 16. ĐỔI ĐỈNH ĐÁY (Top & bottom cards swapping vertically)
  {
    const s = createCardBase(THEMES.control, 'TRÁO');
    drawPattern(
      s,
      8,
      13,
      [
        '...KKKKKKKKKK...',
        '...KYYYYYYYYK...',
        '...KKKKKKKKKK...',
        '....C......O....',
        '...CCC....OOO...',
        '....C......O....',
        '....C......O....',
        '....C......O....',
        '...CCC....OOO...',
        '....C......O....',
        '...KKKKKKKKKK...',
        '...KCCCCCCCCK...',
        '...KKKKKKKKKK...',
        '................',
      ],
      P
    );
    saveSprite('card_doi_dinh_day', 'cards', 'cards/doi_dinh_day.png', finalizeCard(s, 'ĐỈNH', [132, 236, 255, 255]));
  }

  // 17. ĐÓNG THUẾ (Red stamp + coin tax bill)
  {
    const s = createCardBase(THEMES.attack, 'THUẾ');
    drawPattern(
      s,
      8,
      13,
      [
        '...KKKKKKKKKK...',
        '..KWWWWWWWWWWK..',
        '..KWWYYYYYYWWK..',
        '..KWWYKKKKYWWK..',
        '..KWWYYKKYYWWK..',
        '..KWWYKKKKYWWK..',
        '..KWWYYYYYYWWK..',
        '..KWWWWWWWWWWK..',
        '..KWWWRRRRWWWK..',
        '..KWWRWWWWWRWK..',
        '..KWWWRRRRWWWK..',
        '..KWWWWWWWWWWK..',
        '...KKKKKKKKKK...',
        '................',
      ],
      P
    );
    saveSprite('card_dong_thue', 'cards', 'cards/dong_thue.png', finalizeCard(s, 'THUẾ', [255, 206, 98, 255]));
  }

  // 18. MÙ TẠM THỜI (Black blindfold mask with glowing ? marks)
  {
    const s = createCardBase(THEMES.attack, 'MÙ');
    drawPattern(
      s,
      8,
      13,
      [
        '......YYYY......',
        '.....Y....Y.....',
        '.........Y......',
        '.......YY.......',
        '.......Y........',
        '................',
        '.KKKKKKKKKKKKKK.',
        'KDDDDDDDDDDDDDDK',
        'KDDRRDDDDDDRRDDK',
        'KDDDRRDDDDDRRDDK',
        'KDDDDDDDDDDDDDDK',
        '.KKKKKK..KKKKKK.',
        '.......KK.......',
        '................',
      ],
      P
    );
    saveSprite('card_mu_tam_thoi', 'cards', 'cards/mu_tam_thoi.png', finalizeCard(s, 'MÙ', [255, 166, 98, 255]));
  }

  // === 5 STREET COMBO CARDS ===

  // 19. DÉP TỔ ONG (Iconic Vietnamese honeycomb white sandal!)
  {
    const s = createCardBase(THEMES.combo, 'ĐÔI');
    drawPattern(
      s,
      8,
      13,
      [
        '.....KKKKKK.....',
        '....KWWWWWWK....',
        '...KWWGWWGWWK...',
        '...KWWWWWWWWK...',
        '..KWWGWWGWWGWK..',
        '..KWWWWWWWWWWK..',
        '..KWWGWWGWWGWK..',
        '..KWWWWWWWWWWK..',
        '...KWWGWWGWWK...',
        '...KWWWWWWWWK...',
        '....KWWGGWWK....',
        '....KWWWWWWK....',
        '.....KKKKKK.....',
        '................',
      ],
      P
    );
    saveSprite('card_dep_to_ong', 'cards', 'cards/dep_to_ong.png', finalizeCard(s, 'DÉP', [255, 226, 240, 255]));
  }

  // 20. PHÁO ĐẬP (Street snap poppers sparkling!)
  {
    const s = createCardBase(THEMES.combo, 'ĐÔI');
    drawPattern(
      s,
      8,
      13,
      [
        '....F....F......',
        '..F..OOOO..F....',
        '....OYYYYO......',
        '...KRRRRRRK.....',
        '..KRRWWWWWRK....',
        '..KRRWYYWWRK....',
        '..KRRRRRRRRK....',
        '...KRRRRRRK.....',
        '....KWWWWK......',
        '.....KWWK.......',
        '....F.KK.F......',
        '..Y........Y....',
        '................',
        '................',
      ],
      P
    );
    saveSprite('card_phao_dap', 'cards', 'cards/phao_dap.png', finalizeCard(s, 'PHÁO', [255, 212, 148, 255]));
  }

  // 21. TRÀ ĐÁ (Iced tea cup with straw & ice cubes!)
  {
    const s = createCardBase(THEMES.combo, 'ĐÔI');
    drawPattern(
      s,
      8,
      13,
      [
        '..........KKK...',
        '.........KRRK...',
        '........KRRK....',
        '...KKKKKKKKKK...',
        '..KCCCCCCCCCCK..',
        '..KCWWCCWWCCCK..',
        '..KCWWCCWWCCCK..',
        '...KYYYYYYYYK...',
        '...KYyYYYYyYK...',
        '...KYYYYYYYYK...',
        '....KYyyyyYK....',
        '....KYYYYYYK....',
        '.....KKKKKK.....',
        '................',
      ],
      P
    );
    saveSprite('card_tra_da', 'cards', 'cards/tra_da.png', finalizeCard(s, 'TRÀ', [156, 242, 255, 255]));
  }

  // 22. CHẢO GANG (Heavy black cast-iron frying pan!)
  {
    const s = createCardBase(THEMES.combo, 'ĐÔI');
    drawPattern(
      s,
      8,
      13,
      [
        '....W....W......',
        '.....W....W.....',
        '................',
        '...KKKKKKKK.....',
        '..KDDDDDDDDK....',
        '.KDDSSDDDDDDK...',
        '.KDDSDDDDDDDK...',
        '.KDDDDDDDDDDKKKK',
        '.KDDDDDDDDDKNNNK',
        '..KDDDDDDDDKKKK.',
        '...KKKKKKKK.....',
        '................',
        '................',
        '................',
      ],
      P
    );
    saveSprite('card_chao_gang', 'cards', 'cards/chao_gang.png', finalizeCard(s, 'CHẢO', [224, 232, 242, 255]));
  }

  // 23. LOA KẸO KÉO (Portable karaoke speaker + sound waves!)
  {
    const s = createCardBase(THEMES.combo, 'ĐÔI');
    drawPattern(
      s,
      8,
      13,
      [
        '....KKKKKK......',
        '....K....K...C..',
        '..KKKKKKKKKK..C.',
        '..KDDDDDDDDK.C.C',
        '..KDYYYYYYDK..C.',
        '..KDDKKKKDDK.C..',
        '..KDKSSSSKDK....',
        '..KDKSDDSKDK.C..',
        '..KDKSSSSKDK..C.',
        '..KDDKKKKDDK.C..',
        '..KDDDDDDDDK....',
        '..KKKKKKKKKK....',
        '...KK....KK.....',
        '................',
      ],
      P
    );
    saveSprite('card_loa_keo_keo', 'cards', 'cards/loa_keo_keo.png', finalizeCard(s, 'LOA', [255, 204, 232, 255]));
  }

  // === CARD BACKS (32x48) ===
  {
    const s = new PixelSurface(32, 48);
    s.fillRect(1, 0, 30, 48, [10, 12, 16, 255]);
    s.fillRect(0, 1, 32, 46, [10, 12, 16, 255]);
    s.fillRect(2, 1, 28, 46, [238, 178, 44, 255]);
    s.fillRect(1, 2, 30, 44, [238, 178, 44, 255]);
    s.fillRect(3, 3, 26, 42, [22, 30, 26, 255]);
    // Diagonal retro checker weave
    for (let y = 5; y < 43; y += 2) {
      for (let x = 5 + ((y >> 1) & 1) * 2; x < 27; x += 4) {
        s.setPixel(x, y, [32, 44, 38, 255]);
      }
    }
    s.strokeRect(5, 5, 22, 38, [72, 98, 78, 255], 1);
    // Golden duck emblem in center
    drawPattern(
      s,
      10,
      17,
      [
        '...KKKK.....',
        '..KYYYYK....',
        '.KYKYYKYYK..',
        '.KYYYYYOOOK.',
        '..KYYYYKKK..',
        '.KYYYYYYK...',
        '.KYyyyyYK...',
        '..KKKKKK....',
      ],
      P
    );
    s.text('VN', 16, 34, [255, 212, 68, 255], { align: 'center', shadow: false });
    saveSprite('card_back', 'cards', 'cards/card_back.png', s);
  }

  // BLINDED CARD MASK (32x48)
  {
    const s = new PixelSurface(32, 48);
    s.fillRect(1, 0, 30, 48, [10, 8, 12, 255]);
    s.fillRect(0, 1, 32, 46, [10, 8, 12, 255]);
    s.fillRect(2, 1, 28, 46, [134, 48, 62, 255]);
    s.fillRect(1, 2, 30, 44, [134, 48, 62, 255]);
    s.fillRect(3, 3, 26, 42, [18, 12, 18, 255]);
    s.text('?', 16, 15, [255, 198, 62, 255], { scale: 2, align: 'center' });
    s.text('MÙ!', 16, 35, [255, 84, 96, 255], { align: 'center', shadow: false });
    saveSprite('card_blind', 'cards', 'cards/card_blind.png', s);
  }
}

function generateBackgrounds(): void {
  // 1. TABLE BACKGROUND (320x200) — Retro underground street stall felt & lantern glow (completely different from Cò Quay!)
  {
    const s = new PixelSurface(320, 200, [14, 16, 22, 255]);
    // Dark tiled brick/sidewalk border
    for (let y = 0; y < 200; y += 10) {
      const offset = ((y / 10) % 2) * 10;
      for (let x = -10; x < 320; x += 20) {
        s.fillRect(x + offset, y, 19, 9, [19, 22, 30, 255]);
        s.setPixel(x + offset + 1, y + 1, [27, 31, 42, 255]);
      }
    }
    // Warm overhead street-stall wooden table frame
    s.fillRect(16, 22, 288, 154, [52, 32, 20, 255]);
    s.strokeRect(16, 22, 288, 154, [92, 58, 34, 255], 2);
    // Emerald retro baize mat inside
    s.fillRect(22, 28, 276, 142, [18, 46, 38, 255]);
    s.strokeRect(22, 28, 276, 142, [34, 84, 68, 255], 1);
    // Warm radial lantern glow in center (pixel-stepped rings, zero blur)
    drawCircle(s, 160, 98, 72, [24, 62, 50, 255]);
    drawCircle(s, 160, 98, 52, [30, 74, 58, 255]);
    drawCircle(s, 160, 98, 34, [38, 86, 66, 255]);
    // Subtle corner neon yellow street tape accents
    for (let i = 0; i < 6; i++) {
      s.fillRect(24 + i * 6, 30, 3, 2, [218, 162, 38, 180]);
      s.fillRect(262 + i * 6, 30, 3, 2, [218, 162, 38, 180]);
      s.fillRect(24 + i * 6, 166, 3, 2, [218, 162, 38, 180]);
      s.fillRect(262 + i * 6, 166, 3, 2, [218, 162, 38, 180]);
    }
    saveSprite('bg_vitno_table', 'backgrounds', 'backgrounds/table.png', s);
  }

  // 2. LOBBY BACKGROUND (320x200) — Night street arcade sign vibe
  {
    const s = new PixelSurface(320, 200, [12, 10, 18, 255]);
    // Retro sunset/night street horizontal stripes
    for (let y = 0; y < 200; y += 4) {
      const t = y / 200;
      const r = Math.round(18 + t * 22);
      const g = Math.round(12 + t * 14);
      const b = Math.round(28 + (1 - t) * 18);
      s.fillRect(0, y, 320, 4, [r, g, b, 255]);
    }
    // Neon border frame
    s.strokeRect(8, 8, 304, 184, [255, 198, 48, 255], 2);
    s.strokeRect(12, 12, 296, 176, [255, 68, 88, 255], 1);
    // Perspective arcade floor grid at bottom
    for (let y = 148; y < 188; y += 8) {
      s.fillRect(14, y, 292, 1, [66, 42, 82, 255]);
    }
    for (let x = 20; x < 305; x += 24) {
      drawLine(s, x, 148, 160 + Math.round((x - 160) * 1.4), 188, [66, 42, 82, 255]);
    }
    saveSprite('bg_vitno_lobby', 'backgrounds', 'backgrounds/lobby.png', s);
  }

  // 3. VICTORY BACKGROUND (320x200) — Golden fireworks & street spotlight
  {
    const s = new PixelSurface(320, 200, [18, 14, 10, 255]);
    drawCircle(s, 160, 86, 98, [34, 26, 14, 255]);
    drawCircle(s, 160, 86, 68, [52, 38, 16, 255]);
    drawCircle(s, 160, 86, 42, [74, 54, 18, 255]);
    // Pixel confetti dots
    const confettiCols: RGBA[] = [
      [255, 214, 56, 255],
      [255, 76, 92, 255],
      [72, 255, 142, 255],
      [68, 222, 255, 255],
      [212, 98, 255, 255],
    ];
    for (let i = 0; i < 65; i++) {
      const cx = (i * 53 + 17) % 304 + 8;
      const cy = (i * 37 + 13) % 166 + 16;
      s.fillRect(cx, cy, 3, 2, confettiCols[i % confettiCols.length]);
    }
    s.strokeRect(6, 6, 308, 188, [255, 210, 60, 255], 2);
    saveSprite('bg_vitno_victory', 'backgrounds', 'backgrounds/victory.png', s);
  }
}

function generateMascots(): void {
  // 1. DUCK MASCOT IDLE (48x48 — Kamikaze Duck wearing red headband & holding spark fuse!)
  {
    const s = new PixelSurface(48, 48);
    drawPattern(
      s,
      0,
      0,
      [
        '................',
        '.....KKKKKK.....',
        '....KRRRRRRK....',
        '...KRRRRRRRRKKR.',
        '...KYYYYYYYYK.R.',
        '..KYYYYYYYYYYK..',
        '..KYKYYYYYYKYK..',
        '..KYYYYYYYYOOOK.',
        '..KYYYYYYYOOOOK.',
        '...KYYYYYYKKKK..',
        '..KYYYYYYYYK....',
        '.KYYYYyyyyYYK...',
        '.KYYYYyyyyYYK...',
        '..KYYYYYYYYK....',
        '....KK..KK......',
        '...OOO..OOO.....',
      ],
      P,
      3
    );
    saveSprite('duck_mascot_idle', 'mascots', 'mascots/duck_idle.png', s);
  }

  // 2. DUCK MASCOT BOOM (48x48 — Charred soot duck with dizzy spiral eyes!)
  {
    const s = new PixelSurface(48, 48);
    drawPattern(
      s,
      0,
      0,
      [
        '....G...G...G...',
        '...G.KKKKKK..G..',
        '....KDDDDDDK....',
        '...KDDDDDDDDK...',
        '..KDDWDDDDWDDK..',
        '..KDKWKDDKWKDK..',
        '..KDDWDDDDWDDK..',
        '..KDDDDDDDOOOK..',
        '...KDDDDDDKKK...',
        '..KDDDDDDDDDK...',
        '.KDDDGGGGDDDK...',
        '.KDDDGGGGDDDK...',
        '..KDDDDDDDDK....',
        '....KK..KK......',
        '...GGG..GGG.....',
        '................',
      ],
      P,
      3
    );
    saveSprite('duck_mascot_boom', 'mascots', 'mascots/duck_boom.png', s);
  }

  // 3. DUCK MASCOT SAFE (48x48 — Cool pixel-sunglasses duck!)
  {
    const s = new PixelSurface(48, 48);
    drawPattern(
      s,
      0,
      0,
      [
        '................',
        '.....KKKKKK.....',
        '....KYYYYYYK....',
        '...KYYYYYYYYK...',
        '..KKKKKKKKKKKK..',
        '..KKWWKKKKWWKK..',
        '..KKKKKKKKKKKK..',
        '..KYYYYYYYOOOK..',
        '..KYYYYYYOOOOOK.',
        '...KYYYYYYKKKK..',
        '..KYYYYYYYYK..E.',
        '.KYYYYyyyyYYKEE.',
        '.KYYYYyyyyYYK.E.',
        '..KYYYYYYYYK....',
        '....KK..KK......',
        '...OOO..OOO.....',
      ],
      P,
      3
    );
    saveSprite('duck_mascot_safe', 'mascots', 'mascots/duck_safe.png', s);
  }
}

function generateVfxAndBadges(): void {
  // 1. VFX BOOM 1 (56x56)
  {
    const s = new PixelSurface(56, 56);
    drawCircle(s, 28, 28, 24, [235, 42, 48, 255]);
    drawCircle(s, 28, 28, 18, [255, 134, 34, 255]);
    drawCircle(s, 28, 28, 12, [255, 224, 62, 255]);
    drawCircle(s, 28, 28, 6, [255, 252, 228, 255]);
    // Starburst spikes
    const spikes: Array<[number, number]> = [
      [28, 1], [54, 28], [28, 54], [1, 28],
      [7, 7], [48, 7], [48, 48], [7, 48],
    ];
    for (const [sx, sy] of spikes) {
      drawLine(s, 28, 28, sx, sy, [255, 232, 118, 255]);
      s.fillRect(sx - 1, sy - 1, 3, 3, [255, 96, 48, 255]);
    }
    saveSprite('vfx_boom_1', 'vfx', 'vfx/boom_1.png', s);
  }

  // 2. VFX BOOM 2 (56x56 — billowing smoke + embers)
  {
    const s = new PixelSurface(56, 56);
    drawCircle(s, 18, 22, 14, [66, 62, 70, 230]);
    drawCircle(s, 36, 20, 15, [86, 80, 90, 230]);
    drawCircle(s, 28, 34, 16, [54, 52, 60, 230]);
    drawCircle(s, 28, 26, 11, [255, 146, 44, 220]);
    drawCircle(s, 28, 26, 5, [255, 236, 126, 240]);
    saveSprite('vfx_boom_2', 'vfx', 'vfx/boom_2.png', s);
  }

  // 3. VFX DEFUSE SPARK (48x48 — bright green shield + spark)
  {
    const s = new PixelSurface(48, 48);
    drawCircle(s, 24, 24, 20, [24, 148, 82, 190]);
    drawCircle(s, 24, 24, 15, [52, 244, 134, 220]);
    drawCircle(s, 24, 24, 8, [220, 255, 232, 255]);
    drawLine(s, 14, 24, 22, 32, [10, 48, 26, 255]);
    drawLine(s, 14, 25, 22, 33, [10, 48, 26, 255]);
    drawLine(s, 22, 32, 36, 16, [10, 48, 26, 255]);
    drawLine(s, 22, 33, 36, 17, [10, 48, 26, 255]);
    saveSprite('vfx_defuse_spark', 'vfx', 'vfx/defuse_spark.png', s);
  }

  // 4. VFX NÍN! STAMP (96x40 — bold neon purple/red pixel stamp!)
  {
    const s = new PixelSurface(96, 40);
    s.fillRect(2, 2, 92, 36, [24, 8, 36, 245]);
    s.strokeRect(0, 0, 96, 40, [255, 224, 72, 255], 2);
    s.strokeRect(3, 3, 90, 34, [212, 74, 255, 255], 2);
    s.text('NÍN!', 48, 12, [255, 232, 86, 255], {
      scale: 2,
      align: 'center',
      shadow: [192, 32, 86, 255],
    });
    saveSprite('vfx_nin_stamp', 'vfx', 'vfx/nin_stamp.png', s);
  }

  // 5. VFX REVOLVER CYLINDER (40x40 — 6-chamber Russian Roulette drum for Bóp Cò Liều Mạng!)
  {
    const s = new PixelSurface(40, 40);
    drawCircle(s, 20, 20, 18, [22, 26, 32, 255]);
    drawCircle(s, 20, 20, 16, [118, 130, 146, 255]);
    drawCircle(s, 20, 20, 14, [76, 86, 100, 255]);
    drawCircle(s, 20, 20, 3, [22, 26, 32, 255]);
    // 6 chambers around the drum (1 green survival slot, 5 red boom slots!)
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3 - Math.PI / 2;
      const hx = Math.round(20 + Math.cos(ang) * 9.5);
      const hy = Math.round(20 + Math.sin(ang) * 9.5);
      drawCircle(s, hx, hy, 4, [16, 18, 22, 255]);
      drawCircle(s, hx, hy, 3, i === 0 ? [62, 255, 118, 255] : [242, 52, 66, 255]);
    }
    saveSprite('vfx_revolver_cylinder', 'vfx', 'vfx/revolver_cylinder.png', s);
  }

  // === STATUS BADGES (14x14) ===
  // Tax badge
  {
    const s = new PixelSurface(14, 14);
    s.fillRect(1, 1, 12, 12, [46, 16, 12, 255]);
    s.strokeRect(0, 0, 14, 14, [255, 186, 48, 255], 1);
    s.text('T', 7, 4, [255, 220, 74, 255], { align: 'center', shadow: false });
    saveSprite('badge_tax', 'badges', 'badges/tax.png', s);
  }
  // Blind badge
  {
    const s = new PixelSurface(14, 14);
    s.fillRect(1, 1, 12, 12, [34, 12, 42, 255]);
    s.strokeRect(0, 0, 14, 14, [232, 92, 255, 255], 1);
    s.text('?', 7, 4, [255, 210, 88, 255], { align: 'center', shadow: false });
    saveSprite('badge_blind', 'badges', 'badges/blind.png', s);
  }
  // Armor badge
  {
    const s = new PixelSurface(14, 14);
    s.fillRect(1, 1, 12, 12, [14, 42, 28, 255]);
    s.strokeRect(0, 0, 14, 14, [66, 244, 134, 255], 1);
    s.text('G', 7, 4, [132, 255, 178, 255], { align: 'center', shadow: false });
    saveSprite('badge_armor', 'badges', 'badges/armor.png', s);
  }
  // Dead/Exploded badge
  {
    const s = new PixelSurface(14, 14);
    s.fillRect(1, 1, 12, 12, [42, 10, 14, 255]);
    s.strokeRect(0, 0, 14, 14, [255, 58, 72, 255], 1);
    s.text('X', 7, 4, [255, 84, 96, 255], { align: 'center', shadow: false });
    saveSprite('badge_dead', 'badges', 'badges/dead.png', s);
  }
}

function main(): void {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  generateAllCards();
  generateBackgrounds();
  generateMascots();
  generateVfxAndBadges();

  const manifestPath = path.join(OUT_DIR, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  console.log(
    `[vitno-assets] Generated ${Object.keys(manifest).length} original pixel-art sprites in ${OUT_DIR}`
  );
}

main();
