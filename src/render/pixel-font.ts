/**
 * Crisp 5x7 bitmap pixel font with full Vietnamese diacritic compositing.
 * Zero anti-aliasing, zero external font dependencies (ideal for Render Free Tier).
 */

export type RGBA = readonly [number, number, number, number];

// 5-wide x 7-tall bitmaps for uppercase ASCII + digits + punctuation
// Each row is a 5-bit mask (MSB = leftmost pixel)
const GLYPHS: Record<string, readonly number[]> = {
  A: [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  B: [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
  C: [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
  D: [0b11100, 0b10010, 0b10001, 0b10001, 0b10001, 0b10010, 0b11100],
  Đ: [0b11100, 0b10010, 0b10001, 0b11101, 0b10001, 0b10010, 0b11100],
  E: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
  F: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
  G: [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01110],
  H: [0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  I: [0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  J: [0b00111, 0b00010, 0b00010, 0b00010, 0b10010, 0b10010, 0b01100],
  K: [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
  L: [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
  M: [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
  N: [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
  O: [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  P: [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
  Q: [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
  S: [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  T: [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  U: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  V: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  W: [0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b11011, 0b10001],
  X: [0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001],
  Y: [0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100],
  Z: [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
  '0': [0b01110, 0b10011, 0b10101, 0b10101, 0b11001, 0b10001, 0b01110],
  '1': [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  '2': [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
  '3': [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
  '4': [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  '5': [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  '6': [0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110],
  '7': [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  '8': [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  '9': [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110],
  ' ': [0, 0, 0, 0, 0, 0, 0],
  ':': [0b00000, 0b00100, 0b00100, 0b00000, 0b00100, 0b00100, 0b00000],
  '.': [0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b01100, 0b01100],
  ',': [0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b00100, 0b01000],
  '!': [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00000, 0b00100],
  '?': [0b01110, 0b10001, 0b00010, 0b00100, 0b00100, 0b00000, 0b00100],
  '-': [0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000],
  '+': [0b00000, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0b00000],
  '/': [0b00001, 0b00010, 0b00010, 0b00100, 0b01000, 0b01000, 0b10000],
  '(': [0b00010, 0b00100, 0b01000, 0b01000, 0b01000, 0b00100, 0b00010],
  ')': [0b01000, 0b00100, 0b00010, 0b00010, 0b00010, 0b00100, 0b01000],
  '[': [0b01110, 0b01000, 0b01000, 0b01000, 0b01000, 0b01000, 0b01110],
  ']': [0b01110, 0b00010, 0b00010, 0b00010, 0b00010, 0b00010, 0b01110],
  '#': [0b01010, 0b11111, 0b01010, 0b01010, 0b11111, 0b01010, 0b00000],
  '%': [0b11001, 0b11010, 0b00010, 0b00100, 0b01000, 0b01011, 0b10011],
  '>': [0b10000, 0b01000, 0b00100, 0b00010, 0b00100, 0b01000, 0b10000],
  '<': [0b00001, 0b00010, 0b00100, 0b01000, 0b00100, 0b00010, 0b00001],
  '|': [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  '_': [0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b11111],
  '~': [0b00000, 0b01001, 0b10110, 0b00000, 0b00000, 0b00000, 0b00000],
  '"': [0b01010, 0b01010, 0b00000, 0b00000, 0b00000, 0b00000, 0b00000],
  "'": [0b00100, 0b00100, 0b00000, 0b00000, 0b00000, 0b00000, 0b00000],
  '&': [0b01100, 0b10010, 0b10100, 0b01000, 0b10101, 0b10010, 0b01101],
};

// Combining marks (Unicode NFD)
const MARK_CIRCUMFLEX = '\u0302'; // Â, Ê, Ô
const MARK_BREVE = '\u0306';      // Ă
const MARK_HORN = '\u031B';       // Ơ, Ư
const MARK_GRAVE = '\u0300';      // huyền
const MARK_ACUTE = '\u0301';      // sắc
const MARK_TILDE = '\u0303';      // ngã
const MARK_HOOK = '\u0309';       // hỏi
const MARK_DOT_BELOW = '\u0323';  // nặng

interface ParsedChar {
  base: string;
  vowelMod?: 'circumflex' | 'breve' | 'horn';
  tone?: 'grave' | 'acute' | 'tilde' | 'hook' | 'dot';
}

function parseVietnameseText(input: string): ParsedChar[] {
  const upper = input.toUpperCase();
  const nfd = upper.normalize('NFD');
  const result: ParsedChar[] = [];

  for (let i = 0; i < nfd.length; i++) {
    const ch = nfd[i];
    const code = ch.charCodeAt(0);
    // Combining diacritical mark range
    if (code >= 0x0300 && code <= 0x036f) {
      const prev = result[result.length - 1];
      if (!prev) continue;
      if (ch === MARK_CIRCUMFLEX) prev.vowelMod = 'circumflex';
      else if (ch === MARK_BREVE) prev.vowelMod = 'breve';
      else if (ch === MARK_HORN) prev.vowelMod = 'horn';
      else if (ch === MARK_GRAVE) prev.tone = 'grave';
      else if (ch === MARK_ACUTE) prev.tone = 'acute';
      else if (ch === MARK_TILDE) prev.tone = 'tilde';
      else if (ch === MARK_HOOK) prev.tone = 'hook';
      else if (ch === MARK_DOT_BELOW) prev.tone = 'dot';
      continue;
    }

    // Skip emojis / astral surrogates cleanly so bitmap text stays crisp
    if (code >= 0xd800 && code <= 0xdfff) continue;
    if (ch === 'Đ') {
      result.push({ base: 'Đ' });
    } else if (GLYPHS[ch]) {
      result.push({ base: ch });
    } else if (ch === '—' || ch === '–') {
      result.push({ base: '-' });
    } else if (ch === '…') {
      result.push({ base: '.' }, { base: '.' }, { base: '.' });
    } else if (ch === ' ') {
      result.push({ base: ' ' });
    }
  }
  return result;
}

export function measurePixelText(text: string, scale = 1): number {
  const chars = parseVietnameseText(text);
  if (chars.length === 0) return 0;
  return (chars.length * 6 - 1) * scale;
}

export function truncatePixelText(text: string, maxWidthPx: number, scale = 1): string {
  if (measurePixelText(text, scale) <= maxWidthPx) return text;
  let trimmed = text;
  while (trimmed.length > 1 && measurePixelText(`${trimmed}...`, scale) > maxWidthPx) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed.trimEnd()}...`;
}

export interface DrawTextTarget {
  setPixel: (x: number, y: number, color: RGBA) => void;
}

function drawDot(target: DrawTextTarget, x: number, y: number, scale: number, color: RGBA): void {
  for (let dy = 0; dy < scale; dy++) {
    for (let dx = 0; dx < scale; dx++) {
      target.setPixel(x + dx, y + dy, color);
    }
  }
}

function renderChar(
  target: DrawTextTarget,
  ch: ParsedChar,
  ox: number,
  oy: number,
  scale: number,
  color: RGBA
): void {
  const bitmap = GLYPHS[ch.base] ?? GLYPHS[' '];
  for (let row = 0; row < 7; row++) {
    const bits = bitmap[row];
    for (let col = 0; col < 5; col++) {
      if ((bits >> (4 - col)) & 1) {
        drawDot(target, ox + col * scale, oy + row * scale, scale, color);
      }
    }
  }

  // Vowel modifier (circumflex, breve, horn)
  let topOffset = -2;
  if (ch.vowelMod === 'circumflex') {
    // ^ right above top row
    drawDot(target, ox + 2 * scale, oy - 2 * scale, scale, color);
    drawDot(target, ox + 1 * scale, oy - 1 * scale, scale, color);
    drawDot(target, ox + 3 * scale, oy - 1 * scale, scale, color);
    topOffset = -3;
  } else if (ch.vowelMod === 'breve') {
    // u-cup above top row
    drawDot(target, ox + 1 * scale, oy - 2 * scale, scale, color);
    drawDot(target, ox + 3 * scale, oy - 2 * scale, scale, color);
    drawDot(target, ox + 2 * scale, oy - 1 * scale, scale, color);
    topOffset = -3;
  } else if (ch.vowelMod === 'horn') {
    // crisp side horn on top-right of O / U without colliding into next letter
    drawDot(target, ox + 4 * scale, oy - 1 * scale, scale, color);
    drawDot(target, ox + 5 * scale, oy - 1 * scale, scale, color);
  }

  // Tone marks
  if (ch.tone === 'acute') {
    drawDot(target, ox + 3 * scale, oy + (topOffset - 1) * scale, scale, color);
    drawDot(target, ox + 2 * scale, oy + topOffset * scale, scale, color);
  } else if (ch.tone === 'grave') {
    drawDot(target, ox + 1 * scale, oy + (topOffset - 1) * scale, scale, color);
    drawDot(target, ox + 2 * scale, oy + topOffset * scale, scale, color);
  } else if (ch.tone === 'hook') {
    // distinct small question-hook shape
    drawDot(target, ox + 1 * scale, oy + (topOffset - 1) * scale, scale, color);
    drawDot(target, ox + 2 * scale, oy + (topOffset - 1) * scale, scale, color);
    drawDot(target, ox + 3 * scale, oy + (topOffset - 1) * scale, scale, color);
    drawDot(target, ox + 2 * scale, oy + topOffset * scale, scale, color);
  } else if (ch.tone === 'tilde') {
    // distinct 4-pixel wave ~
    drawDot(target, ox + 1 * scale, oy + topOffset * scale, scale, color);
    drawDot(target, ox + 2 * scale, oy + (topOffset - 1) * scale, scale, color);
    drawDot(target, ox + 3 * scale, oy + topOffset * scale, scale, color);
    drawDot(target, ox + 4 * scale, oy + (topOffset - 1) * scale, scale, color);
  } else if (ch.tone === 'dot') {
    drawDot(target, ox + 2 * scale, oy + 8 * scale, scale, color);
  }
}

export function drawPixelText(
  target: DrawTextTarget,
  text: string,
  x: number,
  y: number,
  color: RGBA,
  opts?: {
    scale?: number;
    align?: 'left' | 'center' | 'right';
    shadow?: RGBA | false;
  }
): void {
  const scale = opts?.scale ?? 1;
  const align = opts?.align ?? 'left';
  const shadow = opts?.shadow === false ? null : (opts?.shadow ?? ([8, 9, 12, 230] as const));

  const chars = parseVietnameseText(text);
  if (chars.length === 0) return;

  const totalW = (chars.length * 6 - 1) * scale;
  let startX = Math.round(x);
  if (align === 'center') startX = Math.round(x - totalW / 2);
  else if (align === 'right') startX = Math.round(x - totalW);

  const startY = Math.round(y);

  for (let i = 0; i < chars.length; i++) {
    const cx = startX + i * 6 * scale;
    if (shadow) {
      renderChar(target, chars[i], cx + scale, startY + scale, scale, shadow);
    }
    renderChar(target, chars[i], cx, startY, scale, color);
  }
}
