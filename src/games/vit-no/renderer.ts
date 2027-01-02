import { truncatePixelText, type RGBA } from '../../render/pixel-font';
import {
  PixelSurface,
  encodeAnimatedGif,
  encodePersonalizedAnimatedGifs,
  loadSpriteLibrary,
  type GifFrameInput,
  type SpriteLibrary,
} from '../../render/surface';
import { getBombDrawProbability } from './engine';
import { loadVitNoSprites } from './sprites';
import {
  VIT_CARD_CATALOG,
  type VitCardCategory,
  type VitCardId,
  type VitNoPlayer,
  type VitNoState,
} from './types';

const NATIVE_W = 320;
const NATIVE_H = 200;
const OUTPUT_SCALE = 2; // 320x200 -> 640x400 nearest-neighbor crisp pixels!
const FRAME_MS = 50; // True 20 FPS across ALL Vịt Nổ animations!
const GIF_FPS = 20;
const GIF_PLAY_ONCE = -1;
const GIF_LOOP_FOREVER = 0;

const CARD_W = 58;
const CARD_H = 68;

const COL_GOLD: RGBA = [255, 212, 62, 255];
const COL_GREEN: RGBA = [68, 255, 132, 255];
const COL_CYAN: RGBA = [68, 224, 255, 255];
const COL_RED: RGBA = [255, 64, 78, 255];
const COL_PURPLE: RGBA = [212, 88, 255, 255];
const COL_ORANGE: RGBA = [255, 140, 42, 255];
const COL_CREAM: RGBA = [242, 232, 205, 255];
const COL_WHITE: RGBA = [242, 246, 252, 255];
const COL_MUTED: RGBA = [148, 162, 178, 255];
const COL_PANEL: RGBA = [11, 15, 22, 232];
const COL_BORDER: RGBA = [64, 78, 96, 255];

export interface RenderedVitMedia {
  buffer: Buffer;
  filename: string;
  isAnimated: boolean;
  width: number;
  height: number;
  durationMs: number;
  /** Exact ms offset from GIF frame 0 to the visual impact frame for SFX sync */
  sfxSyncOffsetMs: number;
  fps?: number;
  frameCount?: number;
}

interface BuiltVitAnimation {
  frames: GifFrameInput[];
  repeat: number;
  filenamePrefix: string;
  sfxSyncOffsetMs: number;
}

function drawPixelLine(
  surface: PixelSurface,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: RGBA,
  thickness = 1
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  const half = Math.floor(thickness / 2);
  for (let i = 0; i <= steps; i++) {
    const px = Math.round(x0 + (dx * i) / steps);
    const py = Math.round(y0 + (dy * i) / steps);
    if (thickness <= 1) {
      surface.setPixel(px, py, color);
    } else {
      surface.fillRect(px - half, py - half, thickness, thickness, color);
    }
  }
}

function drawPixelRing(
  surface: PixelSurface,
  cx: number,
  cy: number,
  radius: number,
  color: RGBA,
  dotSize = 1,
  segments = 28
): void {
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const px = Math.round(cx + Math.cos(a) * radius);
    const py = Math.round(cy + Math.sin(a) * radius);
    if (dotSize <= 1) {
      surface.setPixel(px, py, color);
    } else {
      surface.fillRect(px, py, dotSize, dotSize, color);
    }
  }
}

function drawPixelBolt(
  surface: PixelSurface,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: RGBA,
  jitterSeed: number,
  segments = 5
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / len;
  const ny = dx / len;
  let px = x0;
  let py = y0;
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const offset =
      i === segments
        ? 0
        : Math.sin(i * 2.7 + jitterSeed * 1.9) * 8;
    const nxP = Math.round(x0 + dx * t + nx * offset);
    const nyP = Math.round(y0 + dy * t + ny * offset);
    drawPixelLine(surface, px, py, nxP, nyP, color, 2);
    drawPixelLine(surface, px, py, nxP, nyP, COL_WHITE, 1);
    px = nxP;
    py = nyP;
  }
}

function drawPixelDisc(
  surface: PixelSurface,
  cx: number,
  cy: number,
  radius: number,
  color: RGBA
): void {
  const r2 = radius * radius;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy <= r2) {
        surface.setPixel(cx + dx, cy + dy, color);
      }
    }
  }
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function getSharedAvatar(avatarSprites: SpriteLibrary, spriteKey: string) {
  return avatarSprites[spriteKey] ?? avatarSprites.avatar_01;
}

function getSeatBoxPos(state: VitNoState, seat: number): { x: number; y: number; w: number; h: number } {
  const cardW = 96;
  const cardH = 29;
  const gap = 8;
  const isBottom = seat >= 3;
  const rowList = isBottom ? state.players.slice(3, 6) : state.players.slice(0, 3);
  const idx = isBottom ? seat - 3 : seat;
  const totalW = rowList.length * cardW + Math.max(0, rowList.length - 1) * gap;
  const startX = Math.floor((NATIVE_W - totalW) / 2);
  const rowY = isBottom ? 150 : 21;
  return {
    x: startX + idx * (cardW + gap),
    y: rowY,
    w: cardW,
    h: cardH,
  };
}

function getSeatCenter(state: VitNoState, seat: number): { cx: number; cy: number } {
  const b = getSeatBoxPos(state, Math.max(0, Math.min(state.players.length - 1, seat)));
  return { cx: Math.round(b.x + b.w / 2), cy: Math.round(b.y + b.h / 2) };
}

function getNextAliveSeatForVisual(state: VitNoState, fromSeat: number): number {
  const n = state.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (((fromSeat + step * state.direction) % n) + n) % n;
    if (state.players[idx]?.alive) return idx;
  }
  return (fromSeat + 1) % Math.max(1, n);
}

function drawTopBar(surface: PixelSurface, state: VitNoState, overrideDeckCount?: number): void {
  const prob = getBombDrawProbability(state);
  const deckSize = overrideDeckCount ?? prob.deckSize;
  const dangerCol: RGBA = prob.topIsFaceUpVitDen
    ? COL_GREEN
    : prob.percent >= 45
      ? COL_RED
      : prob.percent >= 22
        ? COL_GOLD
        : COL_GREEN;

  surface.fillRect(0, 0, NATIVE_W, 18, [8, 11, 16, 244]);
  surface.fillRect(0, 18, NATIVE_W, 1, state.ninWindow ? COL_PURPLE : COL_GOLD);

  const leftTag = state.enableExpansion ? 'VỊT NỔ+' : 'VỊT NỔ';
  surface.text(leftTag, 6, 5, COL_GOLD);

  const centerText = prob.topIsFaceUpVitDen
    ? 'VỊT ĐEN ĐỈNH! 100% NỔ'
    : `XẤP:${deckSize}  BOM:${prob.bombCount}  ${prob.percent}%`;
  surface.text(centerText, 160, 5, dangerCol, { align: 'center' });

  const dirTag =
    state.turnsRemaining > 1
      ? `X${state.turnsRemaining} LƯỢT`
      : state.direction === 1
        ? 'CHIỀU ->'
        : '<- NGƯỢC';
  surface.text(dirTag, NATIVE_W - 6, 5, state.turnsRemaining > 1 ? COL_RED : COL_CYAN, {
    align: 'right',
  });
}

function drawBottomBar(surface: PixelSurface, text: string, accent: RGBA = COL_GOLD): void {
  surface.fillRect(0, NATIVE_H - 18, NATIVE_W, 18, [8, 11, 16, 246]);
  surface.fillRect(0, NATIVE_H - 19, NATIVE_W, 1, accent);
  surface.text(truncatePixelText(text, NATIVE_W - 12, 1), NATIVE_W / 2, NATIVE_H - 12, COL_WHITE, {
    align: 'center',
  });
}

function drawPlayerMiniCard(
  surface: PixelSurface,
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  player: VitNoPlayer,
  x: number,
  y: number,
  w: number,
  h: number,
  isTurn: boolean,
  overrideCardCount?: number,
  highlightFlash?: RGBA
): void {
  const isDead = !player.alive;
  const borderCol: RGBA = highlightFlash
    ? highlightFlash
    : isDead
      ? [78, 32, 38, 255]
      : isTurn
        ? COL_GREEN
        : player.taxedBySeat !== undefined || player.blinded
          ? COL_GOLD
          : COL_BORDER;

  surface.drawPanel(x, y, w, h, {
    bg: isDead ? [18, 10, 12, 236] : highlightFlash ? [18, 42, 32, 240] : COL_PANEL,
    border: borderCol,
    accent: highlightFlash ?? (isTurn ? COL_GREEN : isDead ? COL_RED : COL_GOLD),
  });

  // Mini shared pixel avatar (20x20)
  const avX = x + 4;
  const avY = y + Math.floor((h - 20) / 2);
  surface.fillRect(avX, avY, 20, 20, [16, 22, 30, 255]);
  surface.strokeRect(avX, avY, 20, 20, isDead ? COL_RED : [52, 66, 82, 255], 1);
  const avatar = getSharedAvatar(sharedSprites, player.avatarSprite);
  if (avatar) {
    surface.blitScaled(avatar, avX + 1, avY + 1, 18, 18);
  }
  if (isDead && vitSprites.badge_dead) {
    surface.blit(vitSprites.badge_dead, avX + 3, avY + 3);
  }

  const textX = x + 28;
  const textMaxW = w - 32;
  surface.text(
    truncatePixelText(player.name, textMaxW, 1),
    textX,
    y + 4,
    isDead ? COL_MUTED : isTurn ? COL_GREEN : COL_WHITE
  );

  if (isDead) {
    surface.text('ĐÃ NỔ!', textX, y + 16, COL_RED);
  } else {
    const qty = overrideCardCount ?? player.hand.length;
    surface.text(`${qty} LÁ`, textX, y + 16, isTurn ? COL_GOLD : COL_CYAN);

    // Status badges (Đóng Thuế / Mù Tạm Thời) pinned cleanly to bottom-right
    let bx = x + w - 16;
    const by = y + h - 16;
    if (player.blinded && vitSprites.badge_blind) {
      surface.blit(vitSprites.badge_blind, bx, by);
      bx -= 15;
    }
    if (player.taxedBySeat !== undefined && vitSprites.badge_tax) {
      surface.blit(vitSprites.badge_tax, bx, by);
    }
  }
}

function drawAllPlayersStrip(
  surface: PixelSurface,
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState,
  opts?: {
    overrideCounts?: number[];
    flashSeat?: number;
    flashColor?: RGBA;
    secondaryFlashSeat?: number;
    secondaryFlashColor?: RGBA;
  }
): void {
  state.players.forEach((p) => {
    const pos = getSeatBoxPos(state, p.seat);
    const isTurn = state.phase === 'playing' && state.currentTurn === p.seat;
    let flash: RGBA | undefined;
    if (opts?.flashSeat === p.seat) {
      flash = opts.flashColor ?? COL_GREEN;
    } else if (opts?.secondaryFlashSeat === p.seat) {
      flash = opts.secondaryFlashColor ?? COL_RED;
    }
    drawPlayerMiniCard(
      surface,
      vitSprites,
      sharedSprites,
      p,
      pos.x,
      pos.y,
      pos.w,
      pos.h,
      isTurn,
      opts?.overrideCounts?.[p.seat],
      flash
    );
  });
}

function buildBaseTableFrame(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState,
  opts?: {
    hideCenterMascot?: boolean;
    hideDiscardTop?: boolean;
    hideDrawPile?: boolean;
    deckOffsetY?: number;
    bannerText?: string;
    bannerColor?: RGBA;
    tickerText?: string;
    tickerAccent?: RGBA;
    overrideCounts?: number[];
    overrideDeckCount?: number;
    flashSeat?: number;
    flashColor?: RGBA;
    secondaryFlashSeat?: number;
    secondaryFlashColor?: RGBA;
  }
): PixelSurface {
  const surface = new PixelSurface(NATIVE_W, NATIVE_H, [10, 14, 18, 255]);
  if (vitSprites.bg_vitno_table) {
    surface.blit(vitSprites.bg_vitno_table, 0, 0);
  }

  drawTopBar(surface, state, opts?.overrideDeckCount);
  drawAllPlayersStrip(surface, vitSprites, sharedSprites, state, {
    overrideCounts: opts?.overrideCounts,
    flashSeat: opts?.flashSeat,
    flashColor: opts?.flashColor,
    secondaryFlashSeat: opts?.secondaryFlashSeat,
    secondaryFlashColor: opts?.secondaryFlashColor,
  });

  const prob = getBombDrawProbability(state);
  const deckSize = opts?.overrideDeckCount ?? state.deck.length;
  const hasBottomRow = state.players.length > 3;
  const centerY = hasBottomRow ? 99 : 112;

  // --- LEFT CENTER: Draw Pile (native crisp 58x68 card!) ---
  const deckX = 36;
  const deckY = centerY - Math.floor(CARD_H / 2) + (opts?.deckOffsetY ?? 0);
  if (!opts?.hideDrawPile) {
    const layers = Math.min(3, Math.max(1, Math.ceil(deckSize / 12)));
    for (let l = layers; l >= 1; l--) {
      surface.fillRect(deckX - l * 2, deckY + l * 2, CARD_W, CARD_H, [16, 20, 26, 230]);
      surface.strokeRect(deckX - l * 2, deckY + l * 2, CARD_W, CARD_H, [86, 102, 114, 255], 1);
    }

    const topDeckSprite = prob.topIsFaceUpVitDen
      ? vitSprites.card_vit_den
      : vitSprites.card_back;
    if (deckSize > 0 && topDeckSprite) {
      surface.blit(topDeckSprite, deckX, deckY);
      if (prob.topIsFaceUpVitDen) {
        surface.strokeRect(deckX - 2, deckY - 2, CARD_W + 4, CARD_H + 4, COL_GREEN, 1);
      }
    } else {
      surface.strokeRect(deckX, deckY, CARD_W, CARD_H, COL_MUTED, 1);
    }
  }

  // Deck badge + Danger probability meter
  const labelBaseY = centerY - Math.floor(CARD_H / 2);
  surface.text(`RÚT (${deckSize})`, deckX + CARD_W / 2, labelBaseY - 9, COL_GOLD, {
    align: 'center',
  });
  const vitDenIdx = state.vitDenFaceUp ? state.deck.indexOf('vit_den') : -1;
  const deckLabel = prob.topIsFaceUpVitDen
    ? 'VỊT ĐEN #1!'
    : vitDenIdx > 0
      ? `${prob.percent}% | ĐEN #${vitDenIdx + 1}`
      : `${prob.percent}% NỔ`;
  surface.text(
    deckLabel,
    deckX + CARD_W / 2,
    labelBaseY + CARD_H + 3,
    prob.percent >= 45 || prob.topIsFaceUpVitDen ? COL_RED : vitDenIdx > 0 ? COL_GREEN : COL_WHITE,
    { align: 'center' }
  );

  // --- RIGHT CENTER: Discard Pile ---
  const discX = NATIVE_W - 36 - CARD_W;
  const discY = labelBaseY;
  surface.text('CHỒNG BỎ', discX + CARD_W / 2, discY - 9, COL_MUTED, { align: 'center' });
  const topDiscard = opts?.hideDiscardTop
    ? state.discardPile[state.discardPile.length - 2]
    : state.discardPile[state.discardPile.length - 1];
  if (topDiscard) {
    const spr = vitSprites[VIT_CARD_CATALOG[topDiscard].spriteKey];
    if (spr) surface.blit(spr, discX, discY);
    surface.text(
      truncatePixelText(VIT_CARD_CATALOG[topDiscard].shortName, 74, 1),
      discX + CARD_W / 2,
      discY + CARD_H + 3,
      COL_WHITE,
      { align: 'center' }
    );
  } else {
    surface.fillRect(discX, discY, CARD_W, CARD_H, [14, 24, 22, 180]);
    surface.strokeRect(discX, discY, CARD_W, CARD_H, [56, 82, 74, 255], 1);
    surface.text('TRỐNG', discX + CARD_W / 2, discY + 30, COL_MUTED, { align: 'center' });
  }

  // --- MIDDLE CENTER: Mascot / Status ---
  if (!opts?.hideCenterMascot) {
    const mascot = vitSprites.duck_mascot_idle;
    if (mascot) {
      surface.blitCentered(mascot, 160, centerY - 6, 1);
    }
    const activeP = state.players[state.currentTurn];
    if (state.ninWindow) {
      surface.fillRect(98, centerY + 21, 124, 15, [44, 12, 62, 244]);
      surface.strokeRect(98, centerY + 21, 124, 15, COL_PURPLE, 1);
      surface.text('CHẶN NÍN?', 160, centerY + 25, COL_GOLD, { align: 'center' });
    } else if (state.pendingLastChance) {
      surface.fillRect(102, centerY + 21, 116, 15, [62, 12, 18, 244]);
      surface.strokeRect(102, centerY + 21, 116, 15, COL_RED, 1);
      surface.text('QUAY 1/6 THOÁT NỔ!', 160, centerY + 25, COL_GOLD, { align: 'center' });
    } else if (activeP) {
      surface.fillRect(104, centerY + 21, 112, 15, [10, 18, 22, 236]);
      surface.strokeRect(104, centerY + 21, 112, 15, COL_GREEN, 1);
      surface.text(
        truncatePixelText(`LƯỢT: ${activeP.name}`, 106, 1),
        160,
        centerY + 25,
        COL_GREEN,
        { align: 'center' }
      );
    }
  }

  if (opts?.bannerText) {
    const bw = 204;
    const bx = Math.floor((NATIVE_W - bw) / 2);
    const by = hasBottomRow ? 53 : 55;
    surface.fillRect(bx, by, bw, 14, [10, 12, 18, 244]);
    surface.strokeRect(bx, by, bw, 14, opts.bannerColor ?? COL_GOLD, 1);
    surface.text(
      truncatePixelText(opts.bannerText, bw - 8, 1),
      160,
      by + 4,
      opts.bannerColor ?? COL_GOLD,
      { align: 'center' }
    );
  }

  const activeName = state.players[state.currentTurn]?.name ?? '';
  const defaultTicker =
    state.lastVisual.subtitle ?? `LƯỢT ${activeName} — BẤM XEM BÀI HOẶC RÚT BÀI`;
  drawBottomBar(surface, opts?.tickerText ?? defaultTicker, opts?.tickerAccent ?? COL_GOLD);

  return surface;
}

/**
 * Deterministic suspenseful roulette seat schedule from Frame 22..105 that ALWAYS ends
 * with a dramatic near-miss on the seat before `winnerSeat`, then snaps onto `winnerSeat` at Frame 106!
 */
function buildVitRouletteTimeline(playerCount: number, winnerSeat: number): number[] {
  const n = Math.max(2, playerCount);
  const lockFrame = 106;
  const stepDurations = [
    2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
    3, 3, 3, 3, 3, 3,
    4, 4, 4, 5, 5, 6, 8, 11,
  ];
  const totalSteps = stepDurations.length;
  const startSeat = (((winnerSeat - totalSteps) % n) + n) % n;

  const timeline: number[] = new Array(144).fill(winnerSeat);
  for (let f = 0; f < 22; f++) timeline[f] = -1;
  let cursor = 22;
  for (let s = 0; s < totalSteps; s++) {
    const seat = (startSeat + s) % n;
    for (let k = 0; k < stepDurations[s] && cursor < lockFrame; k++) {
      timeline[cursor++] = seat;
    }
  }
  for (let f = lockFrame; f < 144; f++) timeline[f] = winnerSeat;
  return timeline;
}

/**
 * 20 FPS (144 frames × 50ms = 7.20s) CINEMATIC RETRO NEON DUCK-CASINO FIRST-TURN ROULETTE!
 * Act 1 (0..21):    Arcade velvet curtain reveal & 2..6 player seat showcase
 * Act 2 (22..65):   Turbo golden spotlight + spinning Vịt Nổ wheel + chasing neon bulbs
 * Act 3 (66..105):  Dramatic slowdown + heart-stopping near-miss hold
 * Act 4 (106..143): Impact flash, shake, pixel confetti explosion & glowing starter hero reveal!
 */
function buildFirstTurnRouletteAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const totalFrames = 144; // 144 × 50ms = 7,200ms @ 20 FPS
  const lockFrame = 106;
  const winnerSeat = state.currentTurn;
  const winner = state.players[winnerSeat] ?? state.players[0];
  const n = state.players.length;
  const timeline = buildVitRouletteTimeline(n, winnerSeat);

  // Pre-build static neon duck-casino stage backdrop once for blazing-fast GIF delta encoding!
  const staticBg = new PixelSurface(NATIVE_W, NATIVE_H, [12, 10, 18, 255]);
  if (vitSprites.bg_vitno_lobby) {
    staticBg.blit(vitSprites.bg_vitno_lobby, 0, 0, [130, 130, 145, 255]);
  }
  staticBg.fillRect(0, 0, NATIVE_W, NATIVE_H, [8, 10, 16, 155]);

  // Static top neon header bar
  staticBg.fillRect(0, 0, NATIVE_W, 18, [10, 12, 20, 248]);
  staticBg.text('VỊT NỔ · QUAY NGƯỜI ĐI TRƯỚC', 8, 5, COL_GOLD);
  const bombs = Math.max(1, n - 1);
  staticBg.text(`${n} NGƯỜI · ${bombs} BOM`, NATIVE_W - 8, 5, COL_CYAN, { align: 'right' });

  // Compute symmetrical seat positions around central roulette hub (160, 100) for 2..6 players!
  const hubCx = 160;
  const hubCy = n > 3 ? 100 : 102;
  const seatCards = state.players.map((p, idx) => {
    if (n <= 3) {
      const cardW = n === 2 ? 96 : 92;
      const cardH = 38;
      const gap = n === 2 ? 84 : 10;
      const totalW = n * cardW + (n - 1) * gap;
      const x = Math.floor((NATIVE_W - totalW) / 2) + idx * (cardW + gap);
      const y = 26;
      return { seat: idx, player: p, x, y, w: cardW, h: cardH, cx: x + cardW / 2, cy: y + cardH / 2 };
    }
    // 4..6 players: crisp top row (0..2) and bottom row (3..5) framing central spotlight!
    const isBottom = idx >= 3;
    const rowCount = isBottom ? n - 3 : 3;
    const col = isBottom ? idx - 3 : idx;
    const cardW = 94;
    const cardH = 32;
    const gap = 8;
    const totalW = rowCount * cardW + Math.max(0, rowCount - 1) * gap;
    const x = Math.floor((NATIVE_W - totalW) / 2) + col * (cardW + gap);
    const y = isBottom ? 144 : 24;
    return { seat: idx, player: p, x, y, w: cardW, h: cardH, cx: x + cardW / 2, cy: y + cardH / 2 };
  });

  const winnerCard = seatCards[winnerSeat] ?? seatCards[0];
  const targetWinnerAngle = Math.atan2(winnerCard.cy - hubCy, winnerCard.cx - hubCx);
  const totalSpins = Math.PI * 2 * 5;
  const startAngle = targetWinnerAngle - totalSpins;

  // Deterministic pixel confetti particles for Act 4 celebration
  const confettiPalette: RGBA[] = [COL_GOLD, COL_GREEN, COL_CYAN, COL_ORANGE, COL_PURPLE, COL_RED];
  const confetti = Array.from({ length: 24 }, (_, i) => ({
    angle: (i / 24) * Math.PI * 2 + (i % 3) * 0.12,
    speed: 1.6 + (i % 5) * 0.65,
    color: confettiPalette[i % confettiPalette.length],
    size: i % 3 === 0 ? 3 : 2,
  }));

  const frames: GifFrameInput[] = [];

  for (let f = 0; f < totalFrames; f++) {
    let s = staticBg.clone();

    const activeSeat = timeline[f];
    const isBoot = f < 22;
    const isLocked = f >= lockFrame;
    const isImpact = f >= lockFrame && f < lockFrame + 6;
    const isNearMiss = f >= 94 && f < lockFrame;

    // Animated casino marquee lights along top border
    const lineCol: RGBA = isLocked
      ? COL_GREEN
      : isNearMiss
        ? COL_RED
        : f % 6 < 3
          ? COL_GOLD
          : COL_ORANGE;
    s.fillRect(0, 18, NATIVE_W, 1, lineCol);
    for (let lx = 6; lx < NATIVE_W - 6; lx += 14) {
      const lit = (Math.floor(f / 2) + Math.floor(lx / 14)) % 3 === 0;
      const bulb: RGBA = isLocked
        ? (Math.floor(f / 3) + lx) % 2 === 0
          ? COL_GOLD
          : COL_GREEN
        : lit
          ? isNearMiss
            ? COL_RED
            : COL_GOLD
          : [44, 34, 52, 255];
      s.fillRect(lx, 20, 4, 2, bulb);
    }

    // Central spotlight wheel ring
    const ringR = isLocked ? 34 + Math.round(Math.sin((f - lockFrame) * 0.3) * 2) : 32;
    drawPixelRing(s, hubCx, hubCy, ringR, isLocked ? COL_GOLD : [96, 74, 48, 255], 1, 32);
    drawPixelRing(s, hubCx, hubCy, 22, isNearMiss ? COL_RED : [64, 52, 78, 255], 1, 24);

    // Pop-in easing for player seat medallions in Act 1
    const popT = isBoot ? easeOutCubic((f - 5) / 14) : 1;

    for (const c of seatCards) {
      const slideY = Math.round((1 - popT) * (c.cy < hubCy ? -38 : 38));
      const x = c.x;
      const y = c.y + slideY;
      const isHi = activeSeat === c.seat;
      const isWin = isLocked && c.seat === winnerSeat;
      const isDim = isLocked && c.seat !== winnerSeat;

      const borderCol: RGBA = isWin
        ? f % 6 < 3
          ? COL_GOLD
          : COL_GREEN
        : isHi
          ? isNearMiss
            ? COL_RED
            : COL_GOLD
          : isDim
            ? [42, 36, 48, 255]
            : COL_BORDER;

      const bgCol: RGBA = isWin
        ? [18, 44, 28, 248]
        : isHi
          ? [42, 30, 12, 244]
          : isDim
            ? [10, 10, 16, 228]
            : COL_PANEL;

      s.drawPanel(x, y, c.w, c.h, {
        bg: bgCol,
        border: borderCol,
        accent: isWin ? COL_GOLD : isHi ? COL_ORANGE : undefined,
      });

      if (isHi || isWin) {
        s.strokeRect(
          x - 2,
          y - 2,
          c.w + 4,
          c.h + 4,
          isWin ? COL_GREEN : isNearMiss ? COL_RED : COL_GOLD,
          1
        );
      }

      const avSize = c.h >= 36 ? 24 : 20;
      const avX = x + 5;
      const avY = y + Math.floor((c.h - avSize) / 2);
      s.fillRect(avX - 1, avY - 1, avSize + 2, avSize + 2, [8, 10, 14, 255]);
      const av = getSharedAvatar(sharedSprites, c.player.avatarSprite);
      if (av) s.blitScaled(av, avX, avY, avSize, avSize);
      s.strokeRect(avX - 1, avY - 1, avSize + 2, avSize + 2, borderCol, 1);

      const tx = avX + avSize + 5;
      const maxTw = c.w - avSize - 13;
      s.text(
        truncatePixelText(c.player.name.toUpperCase(), maxTw, 1),
        tx,
        y + (c.h >= 36 ? 7 : 5),
        isWin ? COL_GOLD : isDim ? COL_MUTED : COL_WHITE
      );
      const sub = isWin
        ? 'ĐI TRƯỚC!'
        : isHi
          ? isNearMiss
            ? 'SẮP TRÚNG!'
            : 'CHỌN...'
          : `GHẾ #${c.seat + 1}`;
      s.text(
        sub,
        tx,
        y + (c.h >= 36 ? 21 : 18),
        isWin ? COL_GREEN : isHi ? (isNearMiss ? COL_RED : COL_GOLD) : COL_MUTED
      );

      if (isDim) {
        s.fillRect(x, y, c.w, c.h, [6, 6, 10, 125]);
      }
    }

    // Golden neon spotlight beam from central wheel straight to active seat!
    if (activeSeat >= 0) {
      const targetC = seatCards[activeSeat];
      if (targetC) {
        const beamCol: RGBA = isLocked ? COL_GREEN : isNearMiss ? COL_RED : COL_GOLD;
        drawPixelLine(s, hubCx, hubCy, targetC.cx, targetC.cy, beamCol, isLocked ? 2 : 1);
      }
    }

    // Center spinning Vịt Nổ pointer emblem (Act 2..4)
    if (!isBoot) {
      let ptrAngle = targetWinnerAngle;
      if (!isLocked) {
        const spinT = Math.max(0, Math.min(1, (f - 22) / (lockFrame - 22)));
        ptrAngle = startAngle + totalSpins * easeOutCubic(spinT);
      }
      // Pointer tip arrow extending from hub along ptrAngle
      const tipX = Math.round(hubCx + Math.cos(ptrAngle) * 32);
      const tipY = Math.round(hubCy + Math.sin(ptrAngle) * 32);
      drawPixelLine(s, hubCx, hubCy, tipX, tipY, isLocked ? COL_GREEN : COL_GOLD, 3);
      drawPixelDisc(s, tipX, tipY, 3, isLocked ? COL_GOLD : COL_RED);

      const centerSpr = isLocked
        ? vitSprites.duck_mascot_safe ?? vitSprites.duck_mascot_idle
        : vitSprites.duck_mascot_idle;
      if (centerSpr) {
        const bob = isLocked ? Math.round(Math.sin((f - lockFrame) * 0.4) * 2) : 0;
        s.blitCentered(centerSpr, hubCx, hubCy + bob, 0.85);
      }
    } else if (vitSprites.card_vit_no) {
      const rot = (f / 22) * Math.PI * 2;
      s.blitCenteredRotated(vitSprites.card_vit_no, hubCx, hubCy, rot, 0.68);
    }

    // Act 4 Confetti explosion & expanding shockwave rings right on winner lock-on!
    if (isLocked) {
      const age = f - lockFrame;
      if (age < 20) {
        drawPixelRing(s, hubCx, hubCy, 14 + age * 4, COL_GOLD, 2, 24);
        drawPixelRing(s, winnerCard.cx, winnerCard.cy, 10 + age * 3, COL_GREEN, 1, 20);
      }
      for (const p of confetti) {
        const dist = age * p.speed;
        const px = Math.round(hubCx + Math.cos(p.angle) * dist);
        const py = Math.round(hubCy + Math.sin(p.angle) * dist + age * age * 0.035);
        if (px >= 0 && px < NATIVE_W && py >= 20 && py < NATIVE_H - 20) {
          s.fillRect(px, py, p.size, p.size, p.color);
        }
      }

      // Hero starter banner cleanly placed so it never covers winner medallion
      if (age >= 4) {
        const bw = 224;
        const bh = 26;
        const bx = Math.floor((NATIVE_W - bw) / 2);
        const by = n <= 3 ? 142 : 87;
        s.drawPanel(bx, by, bw, bh, {
          bg: [12, 28, 20, 248],
          border: f % 6 < 3 ? COL_GOLD : COL_GREEN,
          accent: COL_GOLD,
        });
        s.text('NGƯỜI ĐI LƯỢT ĐẦU TIÊN', 160, by + 4, COL_GOLD, { align: 'center' });
        s.text(
          truncatePixelText(winner.name.toUpperCase(), bw - 14, 1),
          160,
          by + 15,
          COL_GREEN,
          { align: 'center' }
        );
      }
    }

    // Suspense progress gauge during spin
    if (!isLocked) {
      const barW = 148;
      const barX = Math.floor((NATIVE_W - barW) / 2);
      const barY = n <= 3 ? 168 : 138;
      const pct = Math.max(0, Math.min(1, f / lockFrame));
      s.fillRect(barX, barY, barW, 4, [20, 18, 28, 240]);
      s.fillRect(barX, barY, Math.round(barW * pct), 4, isNearMiss ? COL_RED : COL_GOLD);
    }

    const tickerText = isBoot
      ? 'MỞ MÀN SÒNG VỊT NỔ — CHUẨN BỊ QUAY LƯỢT ĐẦU...'
      : !isLocked
        ? isNearMiss
          ? 'SẮP DỪNG RỒI! AI SẼ MỞ BÁT VÁN VỊT NỔ NÀY?'
          : 'ĐANG QUAY NGẪU NHIÊN NGƯỜI ĐI TRƯỚC...'
        : `${winner.name.toUpperCase()} ĐI TRƯỚC! CHUẨN BỊ CHIA BÀI...`;
    drawBottomBar(s, tickerText, isLocked ? COL_GREEN : isNearMiss ? COL_RED : COL_GOLD);

    // Act 1 Arcade red/gold velvet curtains sliding open left & right (Frames 0..16)
    if (f < 17) {
      const openPct = easeOutCubic(f / 16);
      const cw = Math.round((NATIVE_W / 2) * (1 - openPct));
      if (cw > 0) {
        s.fillRect(0, 0, cw, NATIVE_H, [68, 14, 24, 255]);
        s.fillRect(cw - 3, 0, 3, NATIVE_H, COL_GOLD);
        s.fillRect(NATIVE_W - cw, 0, cw, NATIVE_H, [68, 14, 24, 255]);
        s.fillRect(NATIVE_W - cw, 0, 3, NATIVE_H, COL_GOLD);
      }
    }

    // Impact golden flash & crisp 4-frame camera shake!
    if (isImpact) {
      const alpha = Math.max(0, 130 - (f - lockFrame) * 24);
      if (alpha > 0) s.fillRect(0, 0, NATIVE_W, NATIVE_H, [255, 236, 150, alpha]);
      if (f < lockFrame + 4) {
        const amp = 4 - (f - lockFrame);
        s = s.shifted(f % 2 === 0 ? -amp : amp, f % 2 === 0 ? amp : -amp);
      }
    }

    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_first_turn',
    sfxSyncOffsetMs: lockFrame * FRAME_MS,
  };
}

function drawCutInPanel(
  s: PixelSurface,
  sharedSprites: SpriteLibrary,
  actor: VitNoPlayer | undefined,
  subtitle: string,
  accent: RGBA,
  slideProgress: number,
  y = 48
): void {
  const pw = 188;
  const ph = 26;
  const targetX = 8;
  const x = Math.round(-pw + (targetX + pw) * easeOutCubic(slideProgress));
  s.fillRect(x, y, pw, ph, [10, 12, 22, 244]);
  s.fillRect(x, y, 4, ph, accent);
  s.strokeRect(x, y, pw, ph, accent, 1);

  const av = actor ? getSharedAvatar(sharedSprites, actor.avatarSprite) : undefined;
  s.fillRect(x + 6, y + 3, 20, 20, [14, 18, 28, 255]);
  if (av) s.blitScaled(av, x + 7, y + 4, 18, 18);
  s.strokeRect(x + 6, y + 3, 20, 20, accent, 1);

  const actorName = (actor?.name ?? 'NGƯỜI CHƠI').toUpperCase();
  s.text(truncatePixelText(actorName, pw - 34, 1), x + 30, y + 4, COL_GOLD);
  s.text(truncatePixelText(subtitle, pw - 34, 1), x + 30, y + 15, COL_WHITE);
}

function drawActionStamp(
  s: PixelSurface,
  text: string,
  cx: number,
  cy: number,
  accent: RGBA,
  bg: RGBA = [14, 10, 20, 246],
  scale = 1
): void {
  const charW = scale === 2 ? 12 : 6;
  const bw = Math.min(NATIVE_W - 12, Math.max(92, text.length * charW + 18));
  const bh = scale === 2 ? 22 : 14;
  const bx = Math.round(cx - bw / 2);
  const by = Math.round(cy - bh / 2);
  s.fillRect(bx, by, bw, bh, bg);
  s.strokeRect(bx, by, bw, bh, accent, 2);
  s.text(
    truncatePixelText(text, bw - 8, scale),
    cx,
    by + (scale === 2 ? 5 : 4),
    accent,
    { align: 'center', scale }
  );
}

function drawBannerOverlay(
  s: PixelSurface,
  hasBot: boolean,
  text: string,
  color: RGBA
): void {
  const bw = 228;
  const bx = Math.floor((NATIVE_W - bw) / 2);
  const by = hasBot ? 52 : 54;
  s.fillRect(bx, by, bw, 14, [10, 12, 18, 246]);
  s.strokeRect(bx, by, bw, 14, color, 1);
  s.text(truncatePixelText(text, bw - 8, 1), 160, by + 4, color, { align: 'center' });
}

function drawSeatFlashOverlay(
  s: PixelSurface,
  state: VitNoState,
  seat: number,
  color: RGBA
): void {
  const b = getSeatBoxPos(state, Math.max(0, Math.min(state.players.length - 1, seat)));
  s.strokeRect(b.x - 1, b.y - 1, b.w + 2, b.h + 2, color, 2);
}

function drawMiniPixelDuck(s: PixelSurface, cx: number, cy: number, flipLeft = false): void {
  // Crisp cute 12x10 pixel duck silhouette for comedic mini-scenes!
  const dir = flipLeft ? -1 : 1;
  s.fillRect(cx - 5, cy - 2, 10, 6, COL_GOLD);
  s.fillRect(cx + dir * 2 - 2, cy - 6, 6, 5, COL_GOLD);
  s.fillRect(cx + dir * 5 - 1, cy - 4, 3, 2, COL_ORANGE); // beak
  s.setPixel(cx + dir * 4, cy - 5, [10, 10, 14, 255]); // eye
  s.fillRect(cx - 3, cy + 4, 2, 2, COL_ORANGE);
  s.fillRect(cx + 1, cy + 4, 2, 2, COL_ORANGE);
}

function drawFlyingFeathers(
  s: PixelSurface,
  cx: number,
  cy: number,
  age: number,
  count: number,
  tint: RGBA
): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + i * 0.37;
    const speed = 2.6 + (i % 4) * 1.1;
    const fx = Math.round(cx + Math.cos(a) * age * speed);
    const fy = Math.round(cy + Math.sin(a) * age * speed * 0.72 + age * age * 0.045);
    if (fx >= 4 && fx < NATIVE_W - 6 && fy >= 20 && fy < NATIVE_H - 22) {
      const col = i % 3 === 0 ? COL_WHITE : i % 3 === 1 ? COL_GOLD : tint;
      s.fillRect(fx, fy, i % 2 === 0 ? 4 : 3, 2, col);
    }
  }
}

/**
 * 20 FPS (100 frames × 50ms = 5,000ms) CINEMATIC DEALING CARDS GIF!
 * 4 Acts: Deck spotlight slam -> 3 rapid waves of parabolic card flights with ticking hand counters
 * -> Glowing emerald DẬP NGÒI delivery glint -> Green starter lock spotlight!
 */
function buildDealAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const frames: GifFrameInput[] = [];
  const totalCardsDealt = state.players.reduce((acc, p) => acc + p.hand.length, 0);
  const fullDeckBeforeDeal = state.deck.length + totalCardsDealt;
  const hasBot = state.players.length > 3;
  const deckCx = 36 + Math.floor(CARD_W / 2);
  const deckCy = hasBot ? 99 : 112;
  const totalFrames = 100; // 100 × 50ms = 5,000ms @ 20fps
  const starter = state.players[state.currentTurn];
  const n = state.players.length;

  // Pre-build 4 checkpoint base frames to eliminate redundant redraws while keeping live counts!
  const baseIntro = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    overrideCounts: state.players.map(() => 0),
    overrideDeckCount: fullDeckBeforeDeal,
    tickerText: 'CHUẨN BỊ CHIA BÀI CHO CẢ SÒNG VỊT NỔ...',
    tickerAccent: COL_GOLD,
  });
  const baseFinal = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: false,
    tickerText: `CHIA XONG! MỖI NGƯỜI ${state.players[0]?.hand.length ?? 7} LÁ (CÓ 1 DẬP NGÒI) · LƯỢT: ${starter?.name ?? ''}`,
    tickerAccent: COL_GREEN,
    flashSeat: state.currentTurn,
    flashColor: COL_GREEN,
  });

  // Pre-cache 6 progressive count states during Act 2 (Frames 16..70)
  const stepBases: PixelSurface[] = [];
  for (let step = 0; step <= 5; step++) {
    const prog = step / 5;
    const overrideCounts = state.players.map((p) =>
      Math.min(p.hand.length, Math.max(0, Math.round(p.hand.length * prog)))
    );
    const dealtSoFar = overrideCounts.reduce((a, b) => a + b, 0);
    const curDeck = Math.max(state.deck.length, fullDeckBeforeDeal - dealtSoFar);
    stepBases.push(
      buildBaseTableFrame(vitSprites, sharedSprites, state, {
        hideCenterMascot: true,
        overrideCounts,
        overrideDeckCount: curDeck,
        tickerText: `ĐANG CHIA BÀI... (${dealtSoFar}/${totalCardsDealt} LÁ)`,
        tickerAccent: COL_GOLD,
      })
    );
  }

  for (let f = 0; f < totalFrames; f++) {
    let s: PixelSurface;
    if (f < 16) {
      // Act 1: Deck slams onto table & pulses gold with "CHIA BÀI!" title!
      s = baseIntro.clone();
      const slam = easeOutCubic(f / 10);
      drawPixelRing(s, deckCx, deckCy, Math.round(8 + f * 3.2), COL_GOLD, 2, 24);
      if (vitSprites.card_back) {
        const lift = Math.round((1 - slam) * -28);
        s.blitCentered(vitSprites.card_back, deckCx, deckCy + lift, 1 + (1 - slam) * 0.25);
      }
      drawActionStamp(s, 'BẮT ĐẦU CHIA BÀI!', 160, deckCy - 2, COL_GOLD, [12, 16, 26, 246]);
      if (f >= 9 && f <= 12) {
        s = s.shifted(f % 2 === 0 ? -2 : 2, 2);
      }
    } else if (f < 68) {
      // Act 2: Rapid smooth parabolic waves of cards flying from Draw Pile to EVERY seated player!
      const actF = f - 16; // 0..51
      const stepIdx = Math.min(5, Math.floor((actF / 51) * 5));
      s = stepBases[stepIdx].clone();
      drawBannerOverlay(s, hasBot, 'ĐANG CHIA BÀI CHO CẢ BÀN...', COL_GOLD);

      state.players.forEach((p, idx) => {
        const target = getSeatCenter(state, p.seat);
        // 3 waves staggered cleanly across seats
        const cycleLen = 14;
        const local = (actF + idx * 3) % cycleLen;
        const wave = local / (cycleLen - 1);
        const arcLift = Math.round(Math.sin(wave * Math.PI) * -24);
        const fx = Math.round(deckCx + (target.cx - deckCx) * wave);
        const fy = Math.round(deckCy + (target.cy - deckCy) * wave + arcLift);

        // Motion trail sparks
        for (let tr = 1; tr <= 2; tr++) {
          const wt = Math.max(0, wave - tr * 0.12);
          const tx = Math.round(deckCx + (target.cx - deckCx) * wt);
          const ty = Math.round(deckCy + (target.cy - deckCy) * wt + Math.sin(wt * Math.PI) * -24);
          s.fillRect(tx - 1, ty - 1, 3, 3, tr === 1 ? COL_GOLD : COL_CYAN);
        }
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, fx - 12, fy - 16, 24, 32);
          s.strokeRect(fx - 13, fy - 17, 26, 34, COL_GOLD, 1);
        }
        if (local >= cycleLen - 2) {
          drawSeatFlashOverlay(s, state, p.seat, COL_GOLD);
        }
      });

      // Center deal counter pulse
      const pct = Math.round((actF / 51) * 100);
      drawActionStamp(s, `CHIA BÀI ${pct}%`, 160, deckCy + 2, COL_CYAN);
    } else if (f < 84) {
      // Act 3: Special emerald DẬP NGÒI safety card flies to EVERY player!
      const actF = f - 68; // 0..15
      s = stepBases[5].clone();
      drawBannerOverlay(s, hasBot, 'PHÁT 1 LÁ DẬP NGÒI BẢO HỘ CHO MỖI NGƯỜI!', COL_GREEN);
      const t = easeOutCubic(actF / 13);
      state.players.forEach((p) => {
        const target = getSeatCenter(state, p.seat);
        const fx = Math.round(160 + (target.cx - 160) * t);
        const fy = Math.round(deckCy + (target.cy - deckCy) * t - Math.sin(t * Math.PI) * 18);
        drawPixelLine(s, 160, deckCy, fx, fy, COL_GREEN, 1);
        if (vitSprites.card_dap_ngoi) {
          s.blitScaled(vitSprites.card_dap_ngoi, fx - 12, fy - 15, 24, 30);
          s.strokeRect(fx - 13, fy - 16, 26, 32, COL_GREEN, 1);
        }
        if (actF >= 12) {
          drawSeatFlashOverlay(s, state, p.seat, COL_GREEN);
        }
      });
      if (actF < 5) {
        drawPixelRing(s, 160, deckCy, 10 + actF * 6, COL_GREEN, 2, 24);
      }
      drawActionStamp(s, '+1 DẬP NGÒI AN TOÀN!', 160, deckCy + 24, COL_GREEN);
    } else {
      // Act 4 (Frames 84..99): Final settled table + Starter Lock-on spotlight!
      const actF = f - 84;
      s = baseFinal.clone();
      const target = getSeatCenter(state, state.currentTurn);
      if (actF < 10) {
        drawPixelRing(s, target.cx, target.cy, 10 + actF * 4, COL_GREEN, 2, 22);
      }
      drawBannerOverlay(s, hasBot, `CHIA XONG! LƯỢT ĐẦU: ${(starter?.name ?? '').toUpperCase()}`, COL_GREEN);
      if (actF < 3) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [120, 255, 160, 75 - actF * 24]);
      }
    }

    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_deal',
    sfxSyncOffsetMs: 300,
  };
}

/**
 * Full-stage 20fps mini-scene choreographer for EVERY SINGLE playable card (14) and ALL 3 combos!
 * Runs for 52 full frames (2.60 seconds of crystal-clear comedic & surprising visual storytelling)!
 */
function drawUniqueCardVfx(params: {
  s: PixelSurface;
  vitSprites: SpriteLibrary;
  sharedSprites: SpriteLibrary;
  state: VitNoState;
  cardId: VitCardId | undefined;
  cardQty: number;
  vfxFrame: number; // 0..51 (52 frames = 2,600ms @ 20fps!)
  vfxTotal: number;
  cy: number;
  deckCx: number;
  discCx: number;
  actorSeat: number;
  targetSeat: number;
  actorPos: { cx: number; cy: number };
  targetPos: { cx: number; cy: number };
}): { shakeX: number; shakeY: number } {
  const {
    s,
    vitSprites,
    sharedSprites,
    state,
    cardId,
    cardQty,
    vfxFrame,
    vfxTotal,
    cy,
    deckCx,
    discCx,
    actorSeat,
    targetSeat,
    actorPos,
    targetPos,
  } = params;
  const t = vfxFrame / Math.max(1, vfxTotal - 1); // 0..1
  let shakeX = 0;
  let shakeY = 0;

  const actor = state.players[actorSeat];
  const target = state.players[targetSeat];
  const actorAv = actor ? getSharedAvatar(sharedSprites, actor.avatarSprite) : undefined;
  const targetAv = target ? getSharedAvatar(sharedSprites, target.avatarSprite) : undefined;

  // === COMBO ĐÔI (×2): Twin cards clash -> Ninja dual slash onto victim -> Plucks mystery card home! ===
  if (cardQty === 2) {
    if (vfxFrame < 16) {
      // Phase A: Twin cards collide with golden spark ring
      const p = easeOutCubic(vfxFrame / 15);
      const sep = Math.round((1 - p) * 44);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, 160 - 12 - sep, cy - 16, 24, 32);
        s.blitScaled(vitSprites.card_back, 160 - 12 + sep, cy - 16, 24, 32);
      }
      if (vfxFrame >= 11) {
        drawPixelRing(s, 160, cy, 8 + (vfxFrame - 11) * 6, COL_GOLD, 2, 20);
      }
      drawActionStamp(s, 'COMBO ĐÔI! CƯỚP MÙ!', 160, cy + 36, COL_GOLD);
    } else if (vfxFrame < 32) {
      // Phase B: Twin cyan-gold ninja slashes zip straight into Victim's seat!
      const p = easeOutCubic((vfxFrame - 16) / 15);
      const sx = Math.round(160 + (targetPos.cx - 160) * p);
      const sy = Math.round(cy + (targetPos.cy - cy) * p);
      drawPixelLine(s, 160, cy - 6, sx, sy - 4, COL_CYAN, 2);
      drawPixelLine(s, 160, cy + 6, sx, sy + 4, COL_GOLD, 2);
      drawPixelRing(s, sx, sy, 8 + ((vfxFrame - 16) % 6) * 3, COL_GOLD, 2, 16);
      if (vfxFrame >= 24) {
        drawSeatFlashOverlay(s, state, targetSeat, COL_RED);
        drawPixelLine(s, targetPos.cx - 18, targetPos.cy - 10, targetPos.cx + 18, targetPos.cy + 10, COL_WHITE, 2);
        drawPixelLine(s, targetPos.cx + 18, targetPos.cy - 10, targetPos.cx - 18, targetPos.cy + 10, COL_GOLD, 2);
        if (vfxFrame <= 27) {
          shakeX = vfxFrame % 2 === 0 ? -3 : 3;
          shakeY = 2;
        }
      }
      drawActionStamp(s, `CHÔM BÀI ${(target?.name ?? '').toUpperCase()}!`, 160, cy + 36, COL_ORANGE);
    } else {
      // Phase C: Glowing mystery stolen card flies dramatically from Victim to Actor!
      const p = easeOutCubic((vfxFrame - 32) / 19);
      const fx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * p);
      const fy = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * p - Math.sin(p * Math.PI) * 28);
      drawPixelLine(s, targetPos.cx, targetPos.cy, fx, fy, COL_GOLD, 1);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, fx - 14, fy - 18, 28, 36);
        s.strokeRect(fx - 15, fy - 19, 30, 38, COL_GOLD, 2);
        s.text('?', fx, fy - 4, COL_GOLD, { align: 'center', scale: 2 });
      }
      if (vfxFrame >= 46) {
        drawSeatFlashOverlay(s, state, actorSeat, COL_GREEN);
        drawPixelRing(s, actorPos.cx, actorPos.cy, 8 + (vfxFrame - 46) * 4, COL_GOLD, 2, 18);
      }
      drawActionStamp(s, 'CƯỚP MÙ +1 LÁ!', 160, cy + 36, COL_GREEN);
    }
    return { shakeX, shakeY };
  }

  // === COMBO BA (×3): 3 matching cards fan royally -> Golden spotlight interrogates Victim -> Extracts card! ===
  if (cardQty === 3) {
    // Fan 3 golden cards behind center
    for (let i = -1; i <= 1; i++) {
      const spread = Math.min(1, vfxFrame / 14);
      const fx = Math.round(160 + i * 26 * spread);
      const fy = Math.round(cy - 8 + Math.abs(i) * 5);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, fx - 11, fy - 14, 22, 28);
        s.strokeRect(fx - 12, fy - 15, 24, 30, COL_GOLD, 1);
      }
    }
    if (vfxFrame < 26) {
      const p = easeOutCubic(vfxFrame / 20);
      const r = Math.max(8, Math.round(36 - p * 26));
      drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_GOLD, 3);
      drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_WHITE, 1);
      drawPixelRing(s, targetPos.cx, targetPos.cy, r, COL_ORANGE, 2, 20);
      drawSeatFlashOverlay(s, state, targetSeat, COL_GOLD);
      if (vfxFrame >= 18 && vfxFrame <= 22) {
        shakeX = vfxFrame % 2 === 0 ? -3 : 3;
      }
      drawActionStamp(s, 'COMBO BA! ĐÒI ĐÚNG TÊN LÁ!', 160, cy + 36, COL_GOLD);
    } else {
      const p = easeOutCubic((vfxFrame - 26) / 25);
      const fx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * p);
      const fy = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * p - Math.sin(p * Math.PI) * 26);
      drawPixelLine(s, targetPos.cx, targetPos.cy, fx, fy, COL_ORANGE, 2);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, fx - 14, fy - 18, 28, 36);
        s.strokeRect(fx - 15, fy - 19, 30, 38, COL_ORANGE, 2);
      }
      if (vfxFrame >= 45) drawSeatFlashOverlay(s, state, actorSeat, COL_GREEN);
      drawActionStamp(s, 'TRIỆU HỒI BÀI ĐỐI THỦ!', 160, cy + 36, COL_ORANGE);
    }
    return { shakeX, shakeY };
  }

  // === COMBO NGŨ SẮC (×5): 5 rainbow cards orbit pentagram -> Prismatic blast on Discard -> Treasure summon! ===
  if (cardQty >= 5) {
    const rainbow: RGBA[] = [COL_RED, COL_ORANGE, COL_GOLD, COL_GREEN, COL_CYAN];
    const radiusX = vfxFrame < 26 ? 48 : Math.max(12, 48 - (vfxFrame - 26) * 1.6);
    const radiusY = vfxFrame < 26 ? 30 : Math.max(8, 30 - (vfxFrame - 26));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + vfxFrame * 0.24;
      const rx = Math.round(160 + Math.cos(a) * radiusX);
      const ry = Math.round(cy + Math.sin(a) * radiusY);
      s.fillRect(rx - 6, ry - 8, 12, 16, rainbow[i]);
      s.strokeRect(rx - 6, ry - 8, 12, 16, COL_WHITE, 1);
      // Connect pentagram rays
      const nextA = (((i + 2) % 5) / 5) * Math.PI * 2 + vfxFrame * 0.24;
      drawPixelLine(
        s,
        rx,
        ry,
        Math.round(160 + Math.cos(nextA) * radiusX),
        Math.round(cy + Math.sin(nextA) * radiusY),
        rainbow[i],
        1
      );
    }
    if (vfxFrame >= 20) {
      drawPixelLine(s, 160, cy, discCx, cy, rainbow[vfxFrame % 5], 3);
      drawPixelRing(s, discCx, cy, 10 + ((vfxFrame - 20) % 8) * 3, COL_GOLD, 2, 20);
      const p = easeOutCubic((vfxFrame - 24) / 26);
      if (vfxFrame >= 24 && vitSprites.card_back) {
        const fx = Math.round(discCx + (actorPos.cx - discCx) * p);
        const fy = Math.round(cy + (actorPos.cy - cy) * p - Math.sin(p * Math.PI) * 28);
        s.blitScaled(vitSprites.card_back, fx - 14, fy - 18, 28, 36);
        s.strokeRect(fx - 15, fy - 19, 30, 38, rainbow[vfxFrame % 5], 2);
      }
      if (vfxFrame >= 22 && vfxFrame <= 25) {
        shakeX = vfxFrame % 2 === 0 ? -3 : 3;
      }
    }
    drawActionStamp(s, 'NGŨ SẮC TRIỆU HỒI TỪ CHỒNG BỎ!', 160, cy + 38, rainbow[vfxFrame % 5]);
    return { shakeX, shakeY };
  }

  // === BESPOKE 52-FRAME MINI-SCENE FOR EVERY SINGLE CARD ===
  switch (cardId) {
    case 'luon': {
      // Actor hops on turbo jet-duck -> revs exhaust puffs -> rockets across screen dodging Draw Pile -> BÁI BAI!
      if (vfxFrame < 16) {
        // Phase A: Revving jet engine on left side with shaking duck + exhaust puffs!
        const revShake = vfxFrame % 2 === 0 ? -2 : 2;
        const rx = 104 + revShake;
        drawMiniPixelDuck(s, rx, cy + 6);
        if (actorAv) s.blitScaled(actorAv, rx - 8, cy - 16, 16, 16);
        for (let k = 0; k < 4; k++) {
          const px = rx - 14 - ((vfxFrame * 3 + k * 9) % 24);
          const py = cy + 6 + (k % 2 === 0 ? -2 : 2);
          drawPixelDisc(s, px, py, 2 + (k % 2), k % 2 === 0 ? COL_CYAN : COL_WHITE);
        }
        drawActionStamp(s, 'NẠP GA... LƯỢN KHỎI RÚT!', 160, cy + 36, COL_CYAN);
      } else {
        // Phase B: Supersonic sonic boom rocket dash across entire board!
        const p = easeOutCubic((vfxFrame - 16) / 28);
        const jetX = Math.round(92 + p * 210);
        // High-speed cyan wind streaks
        for (let i = 0; i < 8; i++) {
          const ly = cy - 26 + i * 7;
          const lx = Math.max(8, jetX - 24 - (i % 3) * 24 - (vfxFrame % 5) * 4);
          s.fillRect(lx, ly, 34 + (i % 2) * 16, 2, i % 2 === 0 ? COL_CYAN : COL_WHITE);
        }
        if (jetX < NATIVE_W - 12) {
          drawMiniPixelDuck(s, jetX, cy + 4);
          if (actorAv) s.blitScaled(actorAv, jetX - 8, cy - 18, 16, 16);
        }
        if (vfxFrame >= 16 && vfxFrame <= 22) {
          drawPixelRing(s, 108, cy, 8 + (vfxFrame - 16) * 6, COL_CYAN, 2, 22);
        }
        drawActionStamp(s, 'BÁI BAI! LƯỢN AN TOÀN!', 160, cy + 36, COL_GREEN);
      }
      break;
    }

    case 'di_don': {
      // Phase A: Twin dynamite charge-up -> Phase B: Dual jagged bolts + X2 meteor slamming Victim -> Dizzy stars + "+2 LƯỢT!"
      if (vfxFrame < 16) {
        const pulse = 10 + (vfxFrame % 5) * 4;
        drawPixelRing(s, 160, cy, pulse, COL_ORANGE, 2, 20);
        drawPixelRing(s, 160, cy, Math.max(4, pulse - 6), COL_RED, 1, 16);
        drawActionStamp(s, 'NẠP ĐÒN X2...', 160, cy + 36, COL_ORANGE);
      } else if (vfxFrame < 34) {
        const p = easeOutCubic((vfxFrame - 16) / 14);
        const mx = Math.round(160 + (targetPos.cx - 160) * p);
        const my = Math.round(cy + (targetPos.cy - cy) * p);
        drawPixelBolt(s, 160, cy - 6, mx, my - 3, COL_ORANGE, vfxFrame, 5);
        drawPixelBolt(s, 160, cy + 6, mx, my + 3, COL_RED, vfxFrame + 3, 5);
        drawPixelDisc(s, mx, my, 6, COL_ORANGE);
        s.text('X2', mx, my - 3, COL_WHITE, { align: 'center', shadow: false });
        if (vfxFrame >= 28) {
          drawSeatFlashOverlay(s, state, targetSeat, COL_RED);
          drawPixelRing(s, targetPos.cx, targetPos.cy, 8 + (vfxFrame - 28) * 5, COL_RED, 2, 22);
          shakeX = vfxFrame % 2 === 0 ? -4 : 4;
          shakeY = vfxFrame % 2 === 0 ? 3 : -3;
        }
        drawActionStamp(s, `DÍ ĐÒN VÀO ${(target?.name ?? '').toUpperCase()}!`, 160, cy + 36, COL_RED);
      } else {
        // Phase C: Victim shakes with orbiting dizzy gold stars & giant +2 LƯỢT stamp!
        const age = vfxFrame - 34;
        drawSeatFlashOverlay(s, state, targetSeat, age % 4 < 2 ? COL_RED : COL_ORANGE);
        for (let st = 0; st < 4; st++) {
          const a = (st / 4) * Math.PI * 2 + age * 0.35;
          const sx = Math.round(targetPos.cx + Math.cos(a) * 18);
          const sy = Math.round(targetPos.cy - 10 + Math.sin(a) * 6);
          s.fillRect(sx - 1, sy - 1, 3, 3, st % 2 === 0 ? COL_GOLD : COL_WHITE);
        }
        drawActionStamp(s, `+2 LƯỢT CHO ${(target?.name ?? '').toUpperCase()}!`, 160, cy + 36, COL_GOLD, [54, 12, 14, 248]);
      }
      break;
    }

    case 'chi_dich_danh': {
      // Night-vision green sniper reticle sweeps opponents -> fakeout pause -> SNAPS crimson onto exact targetSeat -> laser blast!
      const aliveOpps = state.players.filter((p) => p.alive && p.seat !== actorSeat);
      const fakeSeat = aliveOpps.find((p) => p.seat !== targetSeat)?.seat ?? targetSeat;
      const fakePos = getSeatCenter(state, fakeSeat);

      if (vfxFrame < 26) {
        // Phase A: Green radar sweep across fakeout opponent -> snaps to real target!
        let rx = fakePos.cx;
        let ry = fakePos.cy;
        if (vfxFrame < 12) {
          const p = easeOutCubic(vfxFrame / 11);
          rx = Math.round(160 + (fakePos.cx - 160) * p);
          ry = Math.round(cy + (fakePos.cy - cy) * p);
        } else if (vfxFrame < 18) {
          // Fakeout lock pause!
          rx = fakePos.cx;
          ry = fakePos.cy;
        } else {
          // Whip-snap onto real target!
          const p = easeOutCubic((vfxFrame - 18) / 7);
          rx = Math.round(fakePos.cx + (targetPos.cx - fakePos.cx) * p);
          ry = Math.round(fakePos.cy + (targetPos.cy - fakePos.cy) * p);
        }
        drawPixelRing(s, rx, ry, 18, COL_GREEN, 2, 20);
        s.fillRect(rx - 22, ry, 44, 1, COL_GREEN);
        s.fillRect(rx, ry - 22, 1, 44, COL_GREEN);
        drawActionStamp(s, 'QUÉT MỤC TIÊU...', 160, cy + 36, COL_GREEN);
      } else if (vfxFrame < 38) {
        // Phase B: Crosshair tightens CRIMSON on exact target!
        const p = (vfxFrame - 26) / 11;
        const r = Math.max(8, Math.round(24 - p * 16));
        drawPixelRing(s, targetPos.cx, targetPos.cy, r, COL_RED, 2, 20);
        s.fillRect(targetPos.cx - r - 5, targetPos.cy, r * 2 + 10, 1, COL_GOLD);
        s.fillRect(targetPos.cx, targetPos.cy - r - 5, 1, r * 2 + 10, COL_GOLD);
        drawSeatFlashOverlay(s, state, targetSeat, COL_RED);
        drawActionStamp(s, `KHÓA CHẾT ${(target?.name ?? '').toUpperCase()}!`, 160, cy + 36, COL_RED);
      } else {
        // Phase C: Crimson sniper beam impact + recoil!
        const age = vfxFrame - 38;
        drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_RED, 4);
        drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_WHITE, 1);
        drawPixelRing(s, targetPos.cx, targetPos.cy, 8 + age * 4, COL_GOLD, 2, 22);
        drawSeatFlashOverlay(s, state, targetSeat, COL_RED);
        if (age < 5) {
          shakeX = age % 2 === 0 ? -4 : 4;
          shakeY = age % 2 === 0 ? -3 : 3;
        }
        drawActionStamp(s, 'CHỈ ĐÍCH DANH +2 LƯỢT!', 160, cy + 36, COL_GOLD, [58, 10, 14, 248]);
      }
      break;
    }

    case 'soi_3_la': {
      // Tactical spy radar lifts 3 mystery cards into center spotlight -> emerald laser scans #1 #2 #3 with glowing eyes -> tucks back!
      const lift =
        vfxFrame < 12
          ? easeOutCubic(vfxFrame / 11)
          : vfxFrame > 42
            ? easeOutCubic((51 - vfxFrame) / 9)
            : 1;
      const tags = ['#1', '#2', '#3'];
      for (let i = -1; i <= 1; i++) {
        const tx = Math.round(deckCx + (160 + i * 36 - deckCx) * lift);
        const ty = Math.round(cy + (cy - 12 - cy) * lift + Math.abs(i) * 4 * lift);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, tx - 14, ty - 18, 28, 36);
          s.strokeRect(tx - 15, ty - 19, 30, 38, i === -1 ? COL_RED : COL_GOLD, 1);
        }
        if (lift > 0.7) {
          s.text(tags[i + 1], tx, ty - 27, i === -1 ? COL_RED : COL_CYAN, { align: 'center' });
        }
      }
      if (vfxFrame >= 12 && vfxFrame <= 42) {
        // Sweeping emerald laser scanner bar across all 3 cards!
        const scanT = (vfxFrame - 12) / 30;
        const scanX = Math.round(108 + scanT * 104);
        s.fillRect(scanX - 1, cy - 34, 3, 44, COL_GREEN);
        s.fillRect(scanX, cy - 34, 1, 44, COL_WHITE);
        // Secret peeking eyes above spotlight
        const eyeBlink = vfxFrame % 12 < 10;
        if (eyeBlink) {
          s.fillRect(150, cy - 42, 6, 3, COL_GOLD);
          s.fillRect(164, cy - 42, 6, 3, COL_GOLD);
          s.fillRect(153, cy - 42, 2, 3, [10, 10, 14, 255]);
          s.fillRect(167, cy - 42, 2, 3, [10, 10, 14, 255]);
        }
        drawActionStamp(s, 'ĐANG SOI 3 LÁ ĐỈNH...', 160, cy + 36, COL_GREEN);
      } else if (vfxFrame > 42) {
        drawActionStamp(s, 'ĐÃ LỘ THIÊN CƠ (GỬI RIÊNG)!', 160, cy + 36, COL_GOLD);
      } else {
        drawActionStamp(s, 'KÍCH HOẠT KÍNH LÚP SOI BÀI!', 160, cy + 36, COL_GOLD);
      }
      break;
    }

    case 'xep_3_la': {
      // 3 cards levitate into spotlight -> holographic cyan/gold shell-game 3-way orbit swap -> slams back!
      const lift =
        vfxFrame < 10
          ? easeOutCubic(vfxFrame / 9)
          : vfxFrame > 42
            ? easeOutCubic((51 - vfxFrame) / 9)
            : 1;
      const spinPhase = vfxFrame >= 10 && vfxFrame <= 42 ? (vfxFrame - 10) / 32 : 0;
      for (let i = 0; i < 3; i++) {
        const angle = (i / 3) * Math.PI * 2 + spinPhase * Math.PI * 4;
        const cxCard = Math.round(deckCx + (160 - deckCx) * lift + Math.cos(angle) * 34 * lift);
        const cyCard = Math.round(cy - 6 * lift + Math.sin(angle) * 14 * lift);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, cxCard - 13, cyCard - 17, 26, 34);
          const border = i === 0 ? COL_GOLD : i === 1 ? COL_CYAN : COL_PURPLE;
          s.strokeRect(cxCard - 14, cyCard - 18, 28, 36, border, 2);
          s.text(`#${i + 1}`, cxCard, cyCard - 3, border, { align: 'center', shadow: false });
        }
      }
      if (vfxFrame >= 10 && vfxFrame <= 42) {
        drawPixelRing(s, 160, cy - 6, 36, vfxFrame % 4 < 2 ? COL_CYAN : COL_GOLD, 1, 24);
        drawActionStamp(s, 'ĐANG TRÁO ĐỔI 3 LÁ ĐỈNH!', 160, cy + 36, COL_CYAN);
      } else {
        drawActionStamp(s, 'XẾP LẠI TƯƠNG LAI XẤP BÀI!', 160, cy + 36, COL_GOLD);
      }
      break;
    }

    case 'xao_tung': {
      // Draw Pile flies center -> splits left/right -> casino waterfall riffle-shuffle & card tornado -> slams back with shockwave!
      if (vfxFrame < 12) {
        const p = easeOutCubic(vfxFrame / 11);
        const cxDeck = Math.round(deckCx + (160 - deckCx) * p);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, cxDeck - 20, cy - 26, 40, 52);
        }
        drawActionStamp(s, 'GOM XẤP BÀI RA GIỮA!', 160, cy + 36, COL_GOLD);
      } else if (vfxFrame < 38) {
        const age = vfxFrame - 12;
        const split = Math.round(Math.abs(Math.sin(age * 0.42)) * 34);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, 160 - 20 - split, cy - 26, 36, 48);
          s.blitScaled(vitSprites.card_back, 160 - 16 + split, cy - 22, 36, 48);
          // Alternating flying riffle cards bridging center!
          for (let c = 0; c < 4; c++) {
            const a = age * 0.55 + c * 1.57;
            const fx = Math.round(160 + Math.cos(a) * 28);
            const fy = Math.round(cy - 8 + Math.sin(a) * 18);
            s.blitScaled(vitSprites.card_back, fx - 9, fy - 12, 18, 24);
          }
        }
        drawActionStamp(s, 'XÀO TUNG SÒNG BÀI!', 160, cy + 36, COL_CYAN);
      } else {
        const p = easeOutCubic((vfxFrame - 38) / 12);
        const cxDeck = Math.round(160 + (deckCx - 160) * p);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, cxDeck - 20, cy - 26, 40, 52);
        }
        if (vfxFrame >= 46) {
          drawPixelRing(s, deckCx, cy, 10 + (vfxFrame - 46) * 5, COL_GOLD, 2, 22);
          if (vfxFrame <= 49) shakeY = vfxFrame % 2 === 0 ? 3 : -2;
        }
        drawActionStamp(s, 'ĐÃ XÁO TRỘN NGẪU NHIÊN!', 160, cy + 36, COL_GOLD);
      }
      break;
    }

    case 'xin_deu': {
      // Giant golden magnet launches from Actor -> locks on Victim -> magnetic ripples yank glowing card -> drags to Actor!
      if (vfxFrame < 18) {
        const p = easeOutCubic(vfxFrame / 17);
        const mx = Math.round(actorPos.cx + (targetPos.cx - actorPos.cx) * p);
        const my = Math.round(actorPos.cy + (targetPos.cy - actorPos.cy) * p - Math.sin(p * Math.PI) * 22);
        drawPixelLine(s, actorPos.cx, actorPos.cy, mx, my, COL_GOLD, 2);
        // Pixel U-magnet head!
        s.fillRect(mx - 6, my - 5, 12, 10, COL_RED);
        s.fillRect(mx - 3, my - 2, 6, 7, [10, 14, 22, 255]);
        s.fillRect(mx - 6, my + 2, 3, 4, COL_WHITE);
        s.fillRect(mx + 3, my + 2, 3, 4, COL_WHITE);
        drawActionStamp(s, `XIN ĐỂU ${(target?.name ?? '').toUpperCase()}!`, 160, cy + 36, COL_GOLD);
      } else {
        const p = easeOutCubic((vfxFrame - 18) / 32);
        // Magnetic suction waves!
        for (let w = 0; w < 4; w++) {
          const wp = ((vfxFrame - 18) * 0.06 + w * 0.25) % 1;
          const rx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * wp);
          const ry = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * wp);
          drawPixelRing(s, rx, ry, 5 + w * 2, COL_GOLD, 1, 12);
        }
        const cx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * p);
        const cyP = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * p - Math.sin(p * Math.PI) * 22);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, cx - 13, cyP - 17, 26, 34);
          s.strokeRect(cx - 14, cyP - 18, 28, 36, COL_GOLD, 2);
        }
        drawSeatFlashOverlay(s, state, targetSeat, COL_ORANGE);
        if (vfxFrame >= 44) drawSeatFlashOverlay(s, state, actorSeat, COL_GREEN);
        drawActionStamp(s, 'BẮT NỘP 1 LÁ LÊN TAY!', 160, cy + 36, COL_GOLD);
      }
      break;
    }

    case 'chay_sap_mat': {
      // Red turn-stack chains lock Actor -> Nitro jet ignites -> SMASHES chains into flying red shards & tire fire!
      if (vfxFrame < 18) {
        // Chains rattling tight around center avatar
        const rattle = vfxFrame % 2 === 0 ? -2 : 2;
        if (actorAv) s.blitScaled(actorAv, 160 - 14 + rattle, cy - 14, 28, 28);
        drawPixelLine(s, 118, cy - 22, 202, cy + 22, COL_RED, 3);
        drawPixelLine(s, 202, cy - 22, 118, cy + 22, COL_RED, 3);
        drawPixelRing(s, 160, cy, 22, COL_RED, 2, 16);
        drawActionStamp(s, 'BỊ KHÓA LƯỢT CỘNG DỒN!', 160, cy + 36, COL_RED);
      } else if (vfxFrame < 26) {
        // Explosive chain shatter!
        const age = vfxFrame - 18;
        drawPixelRing(s, 160, cy, 14 + age * 8, COL_ORANGE, 2, 24);
        drawFlyingFeathers(s, 160, cy, age * 1.4, 14, COL_RED);
        shakeX = age % 2 === 0 ? -4 : 4;
        shakeY = age % 2 === 0 ? 3 : -3;
        drawActionStamp(s, 'PHÁ XIỀNG CHẠY SẤP MẶT!', 160, cy + 36, COL_ORANGE);
      } else {
        // Blazing cyan-orange nitro streak across entire screen!
        const p = easeOutCubic((vfxFrame - 26) / 24);
        const jetX = Math.round(28 + p * 270);
        for (let i = 0; i < 8; i++) {
          const fy = cy - 22 + i * 6;
          const len = 42 + (i % 3) * 18;
          s.fillRect(Math.max(4, jetX - len), fy, len, 3, i % 2 === 0 ? COL_CYAN : COL_ORANGE);
          s.fillRect(Math.max(4, jetX - 10), fy, 12, 3, COL_WHITE);
        }
        drawMiniPixelDuck(s, Math.min(NATIVE_W - 14, jetX), cy);
        drawActionStamp(s, 'THOÁT SẠCH TOÀN BỘ LƯỢT!', 160, cy + 36, COL_GREEN);
      }
      break;
    }

    case 'dao_chieu': {
      // Neon direction arrow screeches to a halt with sparks -> 360° dual cyan-gold turntable spin -> flips direction with shockwave!
      if (vfxFrame < 14) {
        // Screeching brake sparks
        const jitter = vfxFrame % 2 === 0 ? -3 : 3;
        drawActionStamp(s, state.direction === 1 ? '<<< PHANH GẤP <<<' : '>>> PHANH GẤP >>>', 160 + jitter, cy, COL_ORANGE);
        for (let k = 0; k < 6; k++) {
          s.fillRect(140 + k * 8, cy + 12 + (vfxFrame % 3) * 2, 3, 2, COL_GOLD);
        }
      } else if (vfxFrame < 38) {
        const age = vfxFrame - 14;
        const baseAngle = age * 0.34;
        for (let arm = 0; arm < 2; arm++) {
          const a0 = baseAngle + arm * Math.PI;
          for (let k = 0; k < 12; k++) {
            const a = a0 + k * 0.14;
            const px = Math.round(160 + Math.cos(a) * 42);
            const py = Math.round(cy + Math.sin(a) * 28);
            s.fillRect(px - 1, py - 1, 3, 3, arm === 0 ? COL_CYAN : COL_GOLD);
          }
          const tipA = a0 + 12 * 0.14;
          drawPixelDisc(s, Math.round(160 + Math.cos(tipA) * 42), Math.round(cy + Math.sin(tipA) * 28), 4, COL_WHITE);
        }
        drawActionStamp(s, 'ĐẢO CHIỀU BÀN CHƠI!', 160, cy + 36, COL_CYAN);
      } else {
        const age = vfxFrame - 38;
        drawPixelRing(s, 160, cy, 12 + age * 5, COL_CYAN, 2, 24);
        const dirLabel = state.direction === 1 ? 'CHIỀU MỚI: >>>' : 'CHIỀU MỚI: <<<';
        drawActionStamp(s, dirLabel, 160, cy, COL_GOLD, [12, 24, 34, 248], 1);
        if (age < 4) shakeX = age % 2 === 0 ? -3 : 3;
      }
      break;
    }

    case 'moc_day': {
      // Draw Pile levitates on cyan antigravity beams -> Golden fishing hook latches onto BOTTOM card -> yanks cleanly to Actor!
      // Glowing antigravity rays under deck
      for (let b = -1; b <= 1; b++) {
        drawPixelLine(s, deckCx + b * 12, cy + 34, deckCx + b * 8, cy + 4, COL_CYAN, 1);
      }
      if (vfxFrame < 22) {
        const p = easeOutCubic(vfxFrame / 21);
        const hx = Math.round(actorPos.cx + (deckCx - actorPos.cx) * p);
        const hy = Math.round(actorPos.cy + (cy + 26 - actorPos.cy) * p);
        drawPixelLine(s, actorPos.cx, actorPos.cy, hx, hy, COL_GOLD, 2);
        drawPixelDisc(s, hx, hy, 4, COL_ORANGE);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, deckCx - 12, cy + 12, 24, 32);
          s.strokeRect(deckCx - 13, cy + 11, 26, 34, COL_GOLD, 1);
        }
        drawActionStamp(s, 'THẢ CÂU MÓC ĐÁY XẤP!', 160, cy + 38, COL_CYAN);
      } else {
        const p = easeOutCubic((vfxFrame - 22) / 28);
        const bx = Math.round(deckCx + (actorPos.cx - deckCx) * p);
        const by = Math.round(cy + 22 + (actorPos.cy - (cy + 22)) * p - Math.sin(p * Math.PI) * 18);
        drawPixelLine(s, actorPos.cx, actorPos.cy, bx, by, COL_GOLD, 2);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, bx - 13, by - 17, 26, 34);
          s.strokeRect(bx - 14, by - 18, 28, 36, COL_GOLD, 2);
        }
        if (vfxFrame >= 45) drawSeatFlashOverlay(s, state, actorSeat, COL_GREEN);
        drawActionStamp(s, 'MÓC TRÚNG LÁ ĐÁY!', 160, cy + 38, COL_GOLD);
      }
      break;
    }

    case 'doi_dinh_day': {
      // TOP (#1 CYAN) & BOTTOM (ĐÁY GOLD) rocket out in dramatic yin-yang orbit -> blinding star-flash swap -> slam opposite ends!
      const swapAngle = easeOutCubic(t) * Math.PI * 3;
      const orbitR = Math.sin(t * Math.PI) * 44;
      const topX = Math.round(deckCx + 40 * Math.sin(t * Math.PI) + Math.sin(swapAngle) * orbitR);
      const topY = Math.round(cy - Math.cos(swapAngle) * 28);
      const botX = Math.round(deckCx + 40 * Math.sin(t * Math.PI) - Math.sin(swapAngle) * orbitR);
      const botY = Math.round(cy + Math.cos(swapAngle) * 28);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, topX - 13, topY - 17, 26, 34);
        s.strokeRect(topX - 14, topY - 18, 28, 36, COL_CYAN, 2);
        s.text('#1', topX, topY - 3, COL_CYAN, { align: 'center', shadow: false });

        s.blitScaled(vitSprites.card_back, botX - 13, botY - 17, 26, 34);
        s.strokeRect(botX - 14, botY - 18, 28, 36, COL_GOLD, 2);
        s.text('ĐÁY', botX, botY - 3, COL_GOLD, { align: 'center', shadow: false });
      }
      if (vfxFrame >= 22 && vfxFrame <= 30) {
        const age = vfxFrame - 22;
        drawPixelRing(s, deckCx + 40, cy, 8 + age * 6, COL_WHITE, 2, 22);
        if (age < 3) shakeX = age % 2 === 0 ? -2 : 2;
      }
      drawActionStamp(s, 'TRÁO ĐỔI LÁ ĐỈNH & LÁ ĐÁY!', 160, cy + 38, vfxFrame % 6 < 3 ? COL_CYAN : COL_GOLD);
      break;
    }

    case 'dong_thue': {
      // Golden tax warrant unrolls -> giant red-gold rubber stamp descends & SLAMS onto Victim's seat -> bouncing gold coins + THUẾ! seal!
      if (vfxFrame < 18) {
        const w = Math.round(24 + easeOutCubic(vfxFrame / 17) * 116);
        s.fillRect(160 - Math.floor(w / 2), cy - 22, w, 40, [46, 34, 14, 245]);
        s.strokeRect(160 - Math.floor(w / 2), cy - 22, w, 40, COL_GOLD, 2);
        if (w > 90) {
          s.text('LỆNH ĐÓNG THUẾ!', 160, cy - 12, COL_GOLD, { align: 'center' });
          s.text(`MỤC TIÊU: ${(target?.name ?? '').toUpperCase()}`, 160, cy + 2, COL_WHITE, { align: 'center' });
        }
      } else if (vfxFrame < 32) {
        // Heavy golden seal rockets onto target seat and SLAMS!
        const p = easeOutCubic((vfxFrame - 18) / 11);
        const sx = Math.round(160 + (targetPos.cx - 160) * p);
        const sy = Math.round(cy - 18 + (targetPos.cy - (cy - 18)) * p - Math.sin(p * Math.PI) * 18);
        drawPixelDisc(s, sx, sy, 8, COL_GOLD);
        drawPixelRing(s, sx, sy, 10, COL_RED, 2, 16);
        s.text('$', sx, sy - 3, [20, 12, 4, 255], { align: 'center', shadow: false });
        if (vfxFrame >= 28) {
          drawSeatFlashOverlay(s, state, targetSeat, COL_GOLD);
          shakeX = vfxFrame % 2 === 0 ? -4 : 4;
          shakeY = 3;
        }
      } else {
        // Bouncing gold coins shower & stamped THUẾ! seal
        const age = vfxFrame - 32;
        drawSeatFlashOverlay(s, state, targetSeat, COL_GOLD);
        if (age < 12) drawPixelRing(s, targetPos.cx, targetPos.cy, 8 + age * 4, COL_GOLD, 2, 20);
        for (let c = 0; c < 10; c++) {
          const a = (c / 10) * Math.PI * 2 + age * 0.14;
          const dist = 6 + age * 2.8;
          const cx = Math.round(targetPos.cx + Math.cos(a) * dist);
          const cyP = Math.round(targetPos.cy + Math.sin(a) * dist * 0.7 + age * age * 0.04);
          if (cx >= 4 && cx < NATIVE_W - 6 && cyP >= 20 && cyP < NATIVE_H - 22) {
            drawPixelDisc(s, cx, cyP, 2, c % 2 === 0 ? COL_GOLD : COL_ORANGE);
          }
        }
        drawActionStamp(s, 'ĐÓNG DẤU THUẾ! LƯỢT TỚI NỘP BÀI!', 160, cy + 36, COL_GOLD, [46, 28, 8, 248]);
      }
      break;
    }

    case 'mu_tam_thoi': {
      // Actor lobs sizzling purple smoke grenade -> blinks 3..2..1 -> DETONATES into billowing purple fog + ? ? ? blind eyes!
      if (vfxFrame < 16) {
        const p = easeOutCubic(vfxFrame / 15);
        const bx = Math.round(actorPos.cx + (targetPos.cx - actorPos.cx) * p);
        const by = Math.round(actorPos.cy + (targetPos.cy - actorPos.cy) * p - Math.sin(p * Math.PI) * 32);
        drawPixelDisc(s, bx, by, 6, COL_PURPLE);
        s.fillRect(bx - 1, by - 8, 2, 4, vfxFrame % 2 === 0 ? COL_GOLD : COL_RED);
        drawActionStamp(s, 'NÉM BOM KHÓI MÙ!', 160, cy + 36, COL_PURPLE);
      } else if (vfxFrame < 26) {
        // Sizzling blinking grenade right on victim!
        const blink = vfxFrame % 3 === 0 ? COL_RED : COL_PURPLE;
        drawPixelDisc(s, targetPos.cx, targetPos.cy, 7, blink);
        drawPixelRing(s, targetPos.cx, targetPos.cy, 10 + (vfxFrame - 16) * 2, COL_GOLD, 1, 16);
        drawActionStamp(s, 'XÌ KHÓI... BÙM!', 160, cy + 36, COL_GOLD);
      } else {
        // Billowing dark purple smoke cloud engulfing Victim + bouncing ? ? ?
        const age = vfxFrame - 26;
        if (age < 5) {
          shakeX = age % 2 === 0 ? -3 : 3;
          shakeY = 2;
        }
        drawSeatFlashOverlay(s, state, targetSeat, COL_PURPLE);
        for (let k = 0; k < 9; k++) {
          const a = (k / 9) * Math.PI * 2 + age * 0.14;
          const dist = Math.min(26, 6 + age * 1.4);
          const cx = Math.round(targetPos.cx + Math.cos(a) * dist);
          const cyP = Math.round(targetPos.cy + Math.sin(a) * dist * 0.65);
          drawPixelDisc(s, cx, cyP, 6 + (k % 3) * 2, k % 2 === 0 ? [116, 32, 168, 220] : [76, 20, 118, 220]);
        }
        const qBob = Math.round(Math.sin(age * 0.45) * 3);
        s.text('? MÙ ?', targetPos.cx, targetPos.cy - 4 + qBob, COL_GOLD, { align: 'center' });
        drawActionStamp(s, `${(target?.name ?? '').toUpperCase()} BỊ MÙ TẠM THỜI!`, 160, cy + 36, COL_PURPLE);
      }
      break;
    }

    case 'vit_den': {
      // Radioactive green Geiger siren strobe + pulsing nuclear rings!
      drawPixelRing(s, 160, cy, 14 + (vfxFrame % 16) * 4, COL_GREEN, 2, 24);
      drawPixelRing(s, 160, cy, 14 + ((vfxFrame + 8) % 16) * 4, COL_GOLD, 1, 20);
      if (vfxFrame % 6 < 2) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [68, 255, 132, 40]);
      }
      drawActionStamp(s, 'CẢNH BÁO VỊT ĐEN HẠT NHÂN!', 160, cy + 36, COL_GREEN);
      break;
    }

    default: {
      // Crisp spotlight burst for blind-played street cards or defense cards
      const ringCol =
        cardId === 'chong_giap_vit' || cardId === 'dap_ngoi' ? COL_GREEN : COL_GOLD;
      drawPixelRing(s, 160, cy, 12 + (vfxFrame % 14) * 4, ringCol, 2, 20);
      if (actorAv) {
        s.blitScaled(actorAv, 160 - 12, cy - 12 + Math.round(Math.sin(vfxFrame * 0.35) * 3), 24, 24);
      }
      drawActionStamp(s, cardId ? VIT_CARD_CATALOG[cardId].name.toUpperCase() : 'TUNG BÀI!', 160, cy + 36, ringCol);
      break;
    }
  }

  return { shakeX, shakeY };
}

/**
 * 20 FPS (110 frames × 50ms = 5,500ms) FULL 4-ACT STORYBOARD PLAY CARD & COMBO GIF!
 * Act 1 (0..25): Dramatic spotlight dim + Actor Avatar Cut-In + Card glides into center spotlight!
 * Act 2 (26..77): 2.6-second bespoke mini-scene unique to EVERY SINGLE card & combo!
 * Act 3 (78..97): Impact flash + Card lands cleanly onto Discard Pile!
 * Act 4 (98..109): Clean settled hold on the live board!
 */
function buildPlayCardAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const frames: GifFrameInput[] = [];
  const totalFrames = 110; // 110 × 50ms = 5,500ms @ 20 FPS
  const cardId = state.lastVisual.cardId ?? state.discardPile[state.discardPile.length - 1];
  const cardMeta = cardId ? VIT_CARD_CATALOG[cardId] : undefined;
  const cardSpr = cardMeta ? vitSprites[cardMeta.spriteKey] : vitSprites.card_back;
  const actorSeat = state.lastVisual.actorSeat ?? state.currentTurn;
  const actor = state.players[actorSeat] ?? state.players[state.currentTurn];
  const fromPos = getSeatCenter(state, actor?.seat ?? 0);
  const resolvedTargetSeat =
    state.lastVisual.targetSeat ?? getNextAliveSeatForVisual(state, actorSeat);
  const targetPos = getSeatCenter(state, resolvedTargetSeat);

  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const deckCx = 36 + Math.floor(CARD_W / 2);
  const discCx = NATIVE_W - 36 - Math.floor(CARD_W / 2);
  const qty = state.lastVisual.cardQty ?? 1;

  const actionLabel =
    qty >= 5
      ? 'COMBO NGŨ SẮC ×5!'
      : qty === 3
        ? 'COMBO BA ×3!'
        : qty === 2
          ? 'COMBO ĐÔI ×2!'
          : cardMeta
            ? cardMeta.name.toUpperCase()
            : 'TUNG BÀI!';

  const bannerTitle =
    qty >= 5
      ? `${actor?.name ?? ''} TUNG COMBO NGŨ SẮC!`
      : qty === 3
        ? `${actor?.name ?? ''} TUNG COMBO BA ×3!`
        : qty === 2
          ? `${actor?.name ?? ''} TUNG COMBO ĐÔI ×2!`
          : cardMeta
            ? `${actor?.name ?? ''} ĐÁNH: ${cardMeta.name.toUpperCase()}`
            : state.lastVisual.subtitle ?? 'VỪA ĐÁNH BÀI!';

  const auraCol: RGBA =
    cardMeta?.category === 'attack'
      ? COL_ORANGE
      : cardMeta?.category === 'control'
        ? COL_CYAN
        : state.ninWindow
          ? COL_PURPLE
          : COL_GOLD;

  // Pre-render ONLY 2 static base frames ONCE outside the 110-frame loop for 4× faster rendering & tiny GIF deltas!
  const baseActive = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    hideDiscardTop: true,
    hideDrawPile: cardId === 'xao_tung',
    bannerText: bannerTitle,
    bannerColor: state.ninWindow ? COL_PURPLE : COL_GOLD,
    tickerAccent: state.ninWindow ? COL_PURPLE : COL_GOLD,
    flashSeat: actor?.seat,
    flashColor: COL_GOLD,
  });
  const baseLanded = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: false,
    hideDiscardTop: false,
    bannerText: bannerTitle,
    bannerColor: state.ninWindow ? COL_PURPLE : COL_GOLD,
    tickerAccent: state.ninWindow ? COL_PURPLE : COL_GOLD,
    flashSeat: actor?.seat,
    flashColor: COL_GOLD,
  });

  for (let f = 0; f < totalFrames; f++) {
    const landed = f >= 94;
    let s = (landed ? baseLanded : baseActive).clone();

    // Subtle theatrical dim during Acts 1 & 2 so the card & bespoke mini-scene POP off the table!
    if (f >= 4 && f < 80) {
      const dimAlpha = f < 14 ? Math.round(((f - 4) / 10) * 95) : f > 72 ? Math.round(((80 - f) / 8) * 95) : 95;
      if (dimAlpha > 0) s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [4, 6, 12, dimAlpha]);
    }

    // Act 1 (Frames 0..25): Actor Cut-In + Card arcs dramatically into center spotlight!
    if (f < 26) {
      const slideT = Math.min(1, f / 10);
      drawCutInPanel(s, sharedSprites, actor, `TUNG: ${actionLabel}`, auraCol, slideT, hasBot ? 52 : 54);

      if (cardSpr) {
        const flyT = easeOutCubic(Math.min(1, f / 14));
        const cx = Math.round(fromPos.cx + (160 - fromPos.cx) * flyT);
        const y = Math.round(fromPos.cy + (cy + 4 - fromPos.cy) * flyT - Math.sin(flyT * Math.PI) * 18);
        const drawX = cx - Math.floor(CARD_W / 2);
        const drawY = y - Math.floor(CARD_H / 2);

        if (f >= 12) {
          const pulse = (f - 12) % 6 < 3 ? 3 : 2;
          s.strokeRect(drawX - 4, drawY - 4, CARD_W + 8, CARD_H + 8, auraCol, pulse);
          drawPixelRing(s, cx, y, 36 + (f - 12) * 2, auraCol, 1, 20);
        }
        if (qty > 1) {
          for (let st = Math.min(3, qty - 1); st >= 1; st--) {
            s.fillRect(drawX + st * 3, drawY + st * 2, CARD_W, CARD_H, [18, 22, 32, 235]);
            s.strokeRect(drawX + st * 3, drawY + st * 2, CARD_W, CARD_H, COL_GOLD, 1);
          }
        }
        s.blit(cardSpr, drawX, drawY);
        if (qty > 1) {
          drawQtyBadge(s, drawX, drawY, qty);
        }
      }
    } else if (f < 78) {
      // Act 2 (Frames 26..77, 2.60 seconds): Dedicated full-stage bespoke mini-scene!
      // Keep a compact translucent card watermark on the side so players ALWAYS recognize which card triggered!
      if (cardSpr && cardId !== 'xao_tung' && cardId !== 'soi_3_la' && cardId !== 'xep_3_la') {
        s.blitScaled(cardSpr, 10, cy - 22, 34, 40);
        s.strokeRect(9, cy - 23, 36, 42, auraCol, 1);
      }

      const { shakeX, shakeY } = drawUniqueCardVfx({
        s,
        vitSprites,
        sharedSprites,
        state,
        cardId,
        cardQty: qty,
        vfxFrame: f - 26,
        vfxTotal: 52,
        cy,
        deckCx,
        discCx,
        actorSeat,
        targetSeat: resolvedTargetSeat,
        actorPos: fromPos,
        targetPos,
      });
      if (shakeX !== 0 || shakeY !== 0) {
        s = s.shifted(shakeX, shakeY);
      }
    } else if (f < 94) {
      // Act 3 (Frames 78..93): Impact flash + Card smoothly arcs onto Discard Pile!
      const p = easeOutCubic((f - 78) / 15);
      const cx = Math.round(160 + (discCx - 160) * p);
      const y = Math.round(cy - Math.sin(p * Math.PI) * 18);
      if (cardSpr) {
        s.blit(cardSpr, cx - Math.floor(CARD_W / 2), y - Math.floor(CARD_H / 2));
        s.strokeRect(cx - Math.floor(CARD_W / 2) - 2, y - Math.floor(CARD_H / 2) - 2, CARD_W + 4, CARD_H + 4, auraCol, 1);
      }
      if (f < 82) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [255, 240, 180, 90 - (f - 78) * 22]);
      }
      if (f >= 90) {
        drawPixelRing(s, discCx, cy, 12 + (f - 90) * 6, auraCol, 2, 20);
      }
    }

    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_play',
    sfxSyncOffsetMs: 450,
  };
}

function renderLobbyGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const totalFrames = 20; // 20 × 50ms = 1,000ms @ 20 FPS
  const frames: GifFrameInput[] = [];
  for (let f = 0; f < totalFrames; f++) {
    const s = new PixelSurface(NATIVE_W, NATIVE_H, [12, 10, 18, 255]);
    if (vitSprites.bg_vitno_lobby) s.blit(vitSprites.bg_vitno_lobby, 0, 0);

    const bob = Math.round(Math.sin((f / totalFrames) * Math.PI * 2) * 3);
    s.text('SÒNG VỊT NỔ', 160, 16, COL_GOLD, { scale: 2, align: 'center' });
    const bombs = Math.max(1, Math.max(2, state.players.length) - 1);
    const modeSub = [
      state.enableExpansion ? 'MỞ RỘNG: BẬT' : 'CƠ BẢN',
      `BOM: ${bombs}`,
      state.enableLastChance ? 'CỨU 1/6: BẬT' : 'CỨU 1/6: TẮT',
    ].join(' · ');
    s.text(modeSub, 160, 36, COL_CYAN, { align: 'center' });

    if (vitSprites.duck_mascot_idle) {
      s.blitCentered(vitSprites.duck_mascot_idle, 54, 96 + bob, 1);
    }
    if (vitSprites.card_vit_no) {
      s.blitCentered(vitSprites.card_vit_no, 266, 96 - bob, 1);
    }

    // Player list box in center
    s.drawPanel(96, 50, 128, 96, {
      bg: [12, 14, 24, 236],
      border: COL_GOLD,
      accent: COL_RED,
    });
    s.text(`PHÒNG CHỜ (${state.players.length}/${state.maxPlayers})`, 160, 55, COL_GOLD, {
      align: 'center',
    });

    for (let i = 0; i < state.maxPlayers; i++) {
      const p = state.players[i];
      const ry = 69 + i * 12;
      if (p) {
        const av = getSharedAvatar(sharedSprites, p.avatarSprite);
        if (av) s.blitScaled(av, 102, ry - 1, 10, 10);
        s.text(
          truncatePixelText(`${i + 1}. ${p.name}`, 104, 1),
          115,
          ry + 1,
          p.isBot ? COL_CYAN : COL_GREEN
        );
      } else {
        s.text(`${i + 1}. [GHẾ TRỐNG]`, 115, ry + 1, COL_MUTED);
      }
    }

    drawBottomBar(
      s,
      state.players.length >= 2
        ? 'ĐỦ NGƯỜI RỒI! BẤM BẮT ĐẦU VÁN ĐỂ QUAY LƯỢT ĐẦU'
        : 'BẤM THAM GIA HOẶC THÊM VỊT MÁY ĐỂ BẮT ĐẦU',
      COL_GOLD
    );
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `vitno_lobby_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: 0,
    fps: GIF_FPS,
    frameCount: totalFrames,
  };
}

/**
 * 20 FPS (100 frames × 50ms = 5,000ms) SUSPENSEFUL SAFE DRAW GIF!
 * Card lifts from deck -> trembles in spotlight with red/gold heartbeat warning ("CÓ PHẢI VỊT NỔ?!")
 * -> Dramatic freeze -> Bursts bright EMERALD SAFE with happy dancing duck -> Glides into Drawer's seat!
 */
function buildDrawSafeAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const totalFrames = 100; // 100 × 50ms = 5,000ms @ 20 FPS
  const frames: GifFrameInput[] = [];
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const deckCx = 36 + Math.floor(CARD_W / 2);
  const drawer = state.players[state.lastVisual.actorSeat] ?? state.players[state.currentTurn];
  const seatCenter = getSeatCenter(state, drawer?.seat ?? 0);

  const baseSuspense = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: `${drawer?.name ?? ''} ĐANG BỐC BÀI...`,
    bannerColor: COL_GOLD,
    tickerText: 'HỒI HỘP! LÁ VỪA BỐC CÓ PHẢI VỊT NỔ KHÔNG?!',
    tickerAccent: COL_GOLD,
    flashSeat: drawer?.seat,
    flashColor: COL_GOLD,
  });
  const baseSafe = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: `${drawer?.name ?? ''} RÚT AN TOÀN! HÚ HỒN +1 LÁ`,
    bannerColor: COL_GREEN,
    tickerAccent: COL_GREEN,
    flashSeat: drawer?.seat,
    flashColor: COL_GREEN,
  });

  for (let f = 0; f < totalFrames; f++) {
    let s: PixelSurface;
    if (f < 22) {
      // Act 1: Mystery card glides smoothly from Draw Pile into center spotlight
      s = baseSuspense.clone();
      const p = easeOutCubic(f / 21);
      const cx = Math.round(deckCx + (160 - deckCx) * p);
      const y = Math.round(cy - Math.sin(p * Math.PI) * 20);
      if (vitSprites.card_back) {
        s.blitCentered(vitSprites.card_back, cx, y, 0.85 + p * 0.2);
        s.strokeRect(cx - 28, y - 34, 56, 68, COL_GOLD, 1);
      }
    } else if (f < 58) {
      // Act 2: Heart-pounding suspense! Card trembles + red/gold warning heartbeat pulses!
      const age = f - 22;
      s = baseSuspense.clone();
      s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [8, 4, 12, 92]);
      const jitter = age < 28 ? (age % 2 === 0 ? -2 : 2) : 0; // Dramatic freeze on frames 50..57!
      const beat = age % 10 < 4;
      const borderCol = beat ? COL_RED : COL_GOLD;
      if (vitSprites.card_back) {
        s.blitCentered(vitSprites.card_back, 160 + jitter, cy - 2, beat ? 1.08 : 1.02);
        s.strokeRect(160 - 32 + jitter, cy - 38, 64, 76, borderCol, 2);
      }
      drawPixelRing(s, 160, cy, 24 + (age % 10) * 4, borderCol, 2, 22);
      // Sweat drop pixels beside card
      s.fillRect(198, cy - 20 + (age % 8) * 2, 3, 5, COL_CYAN);
      s.fillRect(120, cy - 16 + ((age + 4) % 8) * 2, 3, 5, COL_CYAN);
      drawActionStamp(
        s,
        age >= 28 ? 'LẬT BÀI...' : 'CÓ PHẢI VỊT NỔ KHÔNG?!',
        160,
        cy + 40,
        borderCol
      );
    } else if (f < 78) {
      // Act 3: EMERALD SAFE REVEAL! Relief flash + dancing duck + card bursts green!
      const age = f - 58;
      s = baseSafe.clone();
      drawPixelRing(s, 160, cy, 10 + age * 6, COL_GREEN, 2, 24);
      if (vitSprites.duck_mascot_safe) {
        const bounce = Math.round(Math.sin(age * 0.55) * 4);
        s.blitCentered(vitSprites.duck_mascot_safe, 160, cy - 6 + bounce, 1.05);
      }
      drawActionStamp(s, 'AN TOÀN! HÚ HỒN!', 160, cy + 38, COL_GREEN, [10, 32, 18, 248]);
      if (age < 4) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [100, 255, 165, 105 - age * 25]);
      }
    } else {
      // Act 4: Safe card rockets cleanly into Drawer's seat + green ring celebration!
      const age = f - 78;
      s = baseSafe.clone();
      const p = easeOutCubic(Math.min(1, age / 14));
      if (age < 15 && vitSprites.card_back) {
        const fx = Math.round(160 + (seatCenter.cx - 160) * p);
        const fy = Math.round(cy + (seatCenter.cy - cy) * p - Math.sin(p * Math.PI) * 18);
        s.blitScaled(vitSprites.card_back, fx - 13, fy - 17, 26, 34);
        s.strokeRect(fx - 14, fy - 18, 28, 36, COL_GREEN, 2);
      } else {
        drawPixelRing(s, seatCenter.cx, seatCenter.cy, 10 + (age - 14) * 5, COL_GREEN, 2, 20);
      }
      if (vitSprites.duck_mascot_safe) {
        s.blitCentered(vitSprites.duck_mascot_safe, 160, cy + Math.round(Math.sin(age * 0.5) * 2), 1);
      }
    }
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_safe',
    sfxSyncOffsetMs: 250,
  };
}

/**
 * 20 FPS (120 frames × 50ms = 6,000ms) BLOCKBUSTER VỊT NỔ / VỊT ĐEN DETONATION GIF!
 * Act 1 (0..38): Bomb card zooms center -> crimson siren strobes -> sizzling fuse 3..2..1!
 * Act 2 (39..78): Multi-wave detonation (blinding white flash -> fireball -> shockwaves -> flying feathers -> heavy camera shake)!
 * Act 3 (79..119): Crispy smoking duck wobbles + giant BỊ LOẠI! stamp!
 */
function buildBoomAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const isNuke = state.lastVisual.kind === 'nuke_boom';
  const bombSprite = isNuke ? vitSprites.card_vit_den : vitSprites.card_vit_no;
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const totalFrames = 120; // 120 × 50ms = 6,000ms @ 20 FPS
  const boomFrame = 42; // 2.1s dramatic buildup -> BOOM!
  const frames: GifFrameInput[] = [];
  const victim = state.players[state.lastVisual.actorSeat ?? state.currentTurn];

  const baseFrame = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: isNuke ? 'VỊT ĐEN HẠT NHÂN PHÁT NỔ!' : 'VỊT NỔ PHÁT NỔ — BÙM!',
    bannerColor: isNuke ? COL_GREEN : COL_RED,
    tickerAccent: COL_RED,
    flashSeat: state.lastVisual.actorSeat,
    flashColor: COL_RED,
  });

  for (let f = 0; f < totalFrames; f++) {
    let s = baseFrame.clone();

    if (f < boomFrame && bombSprite) {
      // Act 1: Siren strobe + bomb swells + sizzling fuse countdown!
      s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [16, 4, 6, 95]);
      if (f % 8 < 3) {
        s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, isNuke ? [50, 255, 110, 34] : [255, 42, 54, 38]);
      }
      const jitterAmp = f > 28 ? 3 : f > 16 ? 2 : 0;
      const jitterX = jitterAmp ? (f % 2 === 0 ? -jitterAmp : jitterAmp) : 0;
      const jitterY = jitterAmp ? (f % 3 === 0 ? -1 : 1) : 0;
      const scale = 0.95 + (f / boomFrame) * 0.35;
      s.blitCentered(bombSprite, 160 + jitterX, cy - 4 + jitterY, scale);
      // Burning fuse sparks shooting off top!
      for (let sp = 0; sp < 5; sp++) {
        const sx = 160 + Math.round(Math.sin(f * 1.4 + sp * 2) * 14);
        const sy = cy - 36 - ((f * 2 + sp * 3) % 12);
        s.fillRect(sx, sy, 3, 3, sp % 2 === 0 ? COL_GOLD : isNuke ? COL_GREEN : COL_RED);
      }
      const countText = f < 14 ? 'BỐC TRÚNG BOM! 3...' : f < 28 ? 'NGÒI CHÁY HẾT... 2...' : 'KHÔNG KỊP CHẠY... 1...';
      drawActionStamp(s, countText, 160, cy + 40, isNuke ? COL_GREEN : COL_RED);
    } else if (f < 82) {
      // Act 2: Multi-wave massive pixel explosion + flying feathers + violent screen shake!
      const age = f - boomFrame; // 0..39
      const boomSpr = age < 16 ? vitSprites.vfx_boom_1 : vitSprites.vfx_boom_2;
      if (boomSpr) s.blitCentered(boomSpr, 160, cy, 1.0 + Math.min(0.65, age * 0.032));
      drawPixelRing(s, 160, cy, 10 + age * 6, isNuke ? COL_GREEN : COL_ORANGE, 2, 28);
      if (age >= 6) {
        drawPixelRing(s, 160, cy, 6 + (age - 6) * 5, isNuke ? COL_GOLD : COL_RED, 2, 24);
      }
      drawFlyingFeathers(s, 160, cy, age, 18, isNuke ? COL_GREEN : COL_ORANGE);

      if (age < 8) {
        const flashAlpha = Math.max(0, 175 - age * 22);
        s.fillRect(
          0,
          0,
          NATIVE_W,
          NATIVE_H,
          isNuke ? [140, 255, 130, flashAlpha] : [255, 232, 165, flashAlpha]
        );
      }
      if (age < 18) {
        const amp = Math.max(1, 7 - Math.floor(age / 3));
        s = s.shifted(age % 2 === 0 ? amp : -amp, age % 3 === 0 ? -amp : amp);
      }
      drawActionStamp(s, isNuke ? 'NỔ HẠT NHÂN!' : 'BÙM! NỔ BANH XÁC!', 160, cy + 42, COL_GOLD, [64, 10, 12, 248]);
    } else {
      // Act 3: Smoking crispy duck wobbles + giant BỊ LOẠI! stamp!
      const age = f - 82;
      s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [12, 6, 8, 80]);
      if (vitSprites.duck_mascot_boom) {
        const wobble = Math.round(Math.sin(age * 0.35) * 2);
        s.blitCentered(vitSprites.duck_mascot_boom, 160 + wobble, cy - 6, 1.05);
      }
      // Rising smoke puffs from crispy duck
      for (let sm = 0; sm < 4; sm++) {
        const sy = cy - 26 - ((age + sm * 9) % 24);
        const sx = 152 + Math.round(Math.sin((age + sm * 5) * 0.25) * 10);
        drawPixelDisc(s, sx, sy, 3 + (sm % 2), [110, 114, 124, 180]);
      }
      drawActionStamp(
        s,
        `${(victim?.name ?? '').toUpperCase()} BỊ LOẠI!`,
        160,
        cy + 36,
        COL_RED,
        [44, 10, 12, 248]
      );
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_boom',
    sfxSyncOffsetMs: boomFrame * FRAME_MS,
  };
}

/**
 * 20 FPS (110 frames × 50ms = 5,500ms) HEROIC DEFUSE GIF!
 * Sparking Vịt Nổ panic -> Superhero DẬP NGÒI dashes in -> Slow-mo snip + emerald flash -> Happy relieved duck!
 */
function buildDefuseAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const totalFrames = 110; // 110 × 50ms = 5,500ms @ 20 FPS
  const snipFrame = 54;
  const frames: GifFrameInput[] = [];

  const basePanic = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: 'NGUY HIỂM! BỐC TRÚNG VỊT NỔ!',
    bannerColor: COL_RED,
    tickerAccent: COL_RED,
    flashSeat: state.lastVisual.actorSeat,
    flashColor: COL_RED,
  });
  const baseSafe = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: 'DẬP NGÒI THÀNH CÔNG — THOÁT CHẾT!',
    bannerColor: COL_GREEN,
    tickerAccent: COL_GREEN,
    flashSeat: state.lastVisual.actorSeat,
    flashColor: COL_GREEN,
  });

  for (let f = 0; f < totalFrames; f++) {
    let s = (f < snipFrame ? basePanic : baseSafe).clone();

    if (f < 26) {
      // Act 1: Sparking Vịt Nổ swells in panic!
      s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [22, 6, 8, 86]);
      const jitter = f % 2 === 0 ? -2 : 2;
      if (vitSprites.card_vit_no) s.blitCentered(vitSprites.card_vit_no, 134 + jitter, cy - 2, 1.05);
      for (let sp = 0; sp < 4; sp++) {
        s.fillRect(146 + (f + sp * 3) % 10, cy - 30 - (sp * 3), 3, 3, sp % 2 === 0 ? COL_RED : COL_GOLD);
      }
      drawActionStamp(s, 'NGÒI ĐANG CHÁY! RÚT DẬP NGÒI!', 160, cy + 40, COL_RED);
    } else if (f < snipFrame) {
      // Act 2: Heroic DẬP NGÒI swoops in from right with cyan speed lines toward the fuse!
      const p = easeOutCubic((f - 26) / (snipFrame - 26 - 1));
      s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [8, 16, 22, 86]);
      if (vitSprites.card_vit_no) s.blitCentered(vitSprites.card_vit_no, 132, cy - 2, 1);
      const dx = Math.round(256 - p * 92);
      if (vitSprites.card_dap_ngoi) {
        s.blitCentered(vitSprites.card_dap_ngoi, dx, cy - 2, 1.05);
        s.strokeRect(dx - 31, cy - 38, 62, 72, COL_GREEN, 2);
      }
      drawPixelLine(s, dx + 34, cy - 12, Math.min(NATIVE_W - 6, dx + 74), cy - 12, COL_CYAN, 2);
      drawPixelLine(s, dx + 34, cy + 8, Math.min(NATIVE_W - 6, dx + 68), cy + 8, COL_GREEN, 2);
      drawActionStamp(s, 'CẮT NGÒI TỨC THÌ...', 160, cy + 40, COL_CYAN);
    } else if (f < 80) {
      // Act 3: SNIP IMPACT! Blinding emerald relief wave + sparks!
      const age = f - snipFrame;
      if (vitSprites.vfx_defuse_spark) {
        s.blitCentered(vitSprites.vfx_defuse_spark, 160, cy - 2, 0.9 + age * 0.04);
      }
      drawPixelRing(s, 160, cy, 10 + age * 6, COL_GREEN, 2, 26);
      drawPixelRing(s, 160, cy, 6 + age * 4, COL_CYAN, 1, 20);
      if (age < 5) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [120, 255, 175, 130 - age * 25]);
        s = s.shifted(age % 2 === 0 ? -3 : 3, 2);
      }
      drawActionStamp(s, 'TÁCH! ĐÃ DẬP TẮT NGÒI!', 160, cy + 40, COL_GREEN, [10, 36, 18, 248]);
    } else {
      // Act 4: Relieved dancing duck!
      const age = f - 80;
      if (vitSprites.duck_mascot_safe) {
        const bounce = Math.round(Math.sin(age * 0.45) * 4);
        s.blitCentered(vitSprites.duck_mascot_safe, 160, cy - 6 + bounce, 1.05);
      }
      drawActionStamp(s, 'GỠ VỊT THÀNH CÔNG!', 160, cy + 36, COL_GREEN);
    }
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_defuse',
    sfxSyncOffsetMs: snipFrame * FRAME_MS,
  };
}

/**
 * 20 FPS (100 frames × 50ms = 5,000ms) DRAMATIC NÍN! COUNTER SLAM GIF!
 * Violet lightning storm -> Giant NÍN! stamp drops from sky & SMASHES countered action into purple shards!
 */
function buildNinFlashAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const count = state.lastVisual.ninCount ?? 1;
  const totalFrames = 100; // 100 × 50ms = 5,000ms @ 20 FPS
  const slamFrame = 28;
  const frames: GifFrameInput[] = [];
  const actor = state.players[state.lastVisual.actorSeat ?? state.currentTurn];

  const baseFrame = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: count % 2 === 1 ? `NÍN! ×${count} — HỦY LÁ VỪA ĐÁNH!` : `NÍN CHỒNG ×${count} — LẬT KÈO!`,
    bannerColor: COL_PURPLE,
    tickerAccent: COL_PURPLE,
    flashSeat: state.lastVisual.actorSeat,
    flashColor: COL_PURPLE,
  });

  for (let f = 0; f < totalFrames; f++) {
    let s = baseFrame.clone();
    s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [18, 6, 28, 95]);

    if (f < slamFrame) {
      // Act 1: Purple lightning builds up + Actor cut-in shouts NÍN!
      drawCutInPanel(s, sharedSprites, actor, count % 2 === 1 ? 'THẢ NÍN CHẶN BÀI!' : 'NÍN CHỒNG LẬT KÈO!', COL_PURPLE, Math.min(1, f / 10), hasBot ? 52 : 54);
      drawPixelBolt(s, 40, cy - 38, 160, cy, COL_PURPLE, f, 5);
      drawPixelBolt(s, 280, cy - 38, 160, cy, COL_PURPLE, f + 4, 5);
      drawPixelRing(s, 160, cy, Math.max(10, 46 - f), COL_PURPLE, 2, 22);
    } else {
      // Act 2 & 3: GIANT NÍN! STAMP SLAMS FROM SKY WITH HEAVY SHAKE & PURPLE SHARDS!
      const age = f - slamFrame;
      const slamScale = age < 8 ? 1.8 - age * 0.1 : 1.04 + Math.sin(age * 0.35) * 0.03;
      if (age < 26) {
        drawPixelBolt(s, 60, cy - 42, 260, cy + 42, COL_PURPLE, f, 6);
        drawPixelRing(s, 160, cy, 12 + age * 5, COL_PURPLE, 2, 24);
        drawFlyingFeathers(s, 160, cy, age, 14, COL_PURPLE);
      }
      if (vitSprites.vfx_nin_stamp) {
        s.blitCentered(vitSprites.vfx_nin_stamp, 160, cy - 4, slamScale);
      }
      if (age < 7) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [212, 92, 255, 130 - age * 18]);
        const amp = 6 - age;
        s = s.shifted(age % 2 === 0 ? -amp : amp, age % 2 === 0 ? -3 : 3);
      }
      drawActionStamp(
        s,
        count % 2 === 1 ? `NÍN ×${count}! HỦY HIỆU ỨNG!` : `NÍN CHỒNG ×${count}! ĐÁNH TIẾP!`,
        160,
        cy + 40,
        COL_GOLD,
        [44, 10, 58, 248]
      );
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_nin',
    sfxSyncOffsetMs: slamFrame * FRAME_MS,
  };
}

/**
 * 20 FPS (120 frames × 50ms = 6,000ms) EDGE-OF-YOUR-SEAT 1/6 REVOLVER LAST CHANCE GIF!
 * Turbo spin -> Agonizing slow tick... tick... CLICK -> Blinding emerald miracle OR crimson explosion!
 */
function buildLastChanceAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const survived = state.lastVisual.kind === 'last_chance_win';
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const totalFrames = 120; // 120 × 50ms = 6,000ms @ 20 FPS
  const impactFrame = 72; // 3.6s intense spin & trigger pull -> outcome!
  const frames: GifFrameInput[] = [];

  const baseSpin = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: 'BÓP CÒ LIỀU MẠNG 1/6...',
    bannerColor: COL_GOLD,
    tickerAccent: COL_GOLD,
  });
  const baseDone = buildBaseTableFrame(vitSprites, sharedSprites, state, {
    hideCenterMascot: true,
    bannerText: survived ? 'THOÁT NỔ THẦN KỲ 1/6!' : 'TRƯỢT 1/6 — VỊT NỔ!',
    bannerColor: survived ? COL_GREEN : COL_RED,
    tickerAccent: survived ? COL_GREEN : COL_RED,
    flashSeat: state.lastVisual.actorSeat,
    flashColor: survived ? COL_GREEN : COL_RED,
  });

  for (let f = 0; f < totalFrames; f++) {
    let s = (f < impactFrame ? baseSpin : baseDone).clone();

    if (f < impactFrame && vitSprites.vfx_revolver_cylinder) {
      s.fillRect(0, 19, NATIVE_W, NATIVE_H - 38, [12, 8, 16, 98]);
      const spinT = easeOutCubic(Math.min(1, f / (impactFrame - 10)));
      const angle = spinT * Math.PI * 8 + (survived ? 0 : Math.PI / 3);
      const isTriggerPull = f >= impactFrame - 10;
      s.blitCenteredRotated(
        vitSprites.vfx_revolver_cylinder,
        160 + (isTriggerPull && f % 2 === 0 ? -1 : 0),
        cy - 4,
        angle,
        isTriggerPull ? 1.25 : 1.12
      );
      drawPixelRing(s, 160, cy - 4, 30, isTriggerPull ? COL_RED : COL_GOLD, 2, 22);
      // Top firing pin triangle
      s.fillRect(158, cy - 39, 4, 6, isTriggerPull ? COL_RED : COL_GOLD);
      const label =
        f < 42
          ? 'ĐANG QUAY Ổ SÚNG 6 VIÊN...'
          : f < impactFrame - 10
            ? 'TÁCH... TÁCH... SẮP DỪNG...'
            : 'BÓP CÒ!!!';
      drawActionStamp(s, label, 160, cy + 40, isTriggerPull ? COL_RED : COL_GOLD);
    } else if (survived) {
      const age = f - impactFrame;
      if (age < 22) {
        drawPixelRing(s, 160, cy, 12 + age * 5, COL_GREEN, 2, 24);
        drawFlyingFeathers(s, 160, cy, age, 16, COL_GOLD);
      }
      if (vitSprites.duck_mascot_safe) {
        s.blitCentered(vitSprites.duck_mascot_safe, 160, cy - 6 + Math.round(Math.sin(age * 0.45) * 4), 1.08);
      }
      if (age < 5) s.fillRect(0, 0, NATIVE_W, NATIVE_H, [90, 255, 155, 130 - age * 25]);
      drawActionStamp(s, 'CẠCH! THOÁT NỔ THẦN KỲ 1/6!', 160, cy + 38, COL_GREEN, [10, 36, 18, 248]);
    } else {
      const age = f - impactFrame;
      const boomSpr = age < 20 ? vitSprites.vfx_boom_1 : vitSprites.duck_mascot_boom;
      if (boomSpr) s.blitCentered(boomSpr, 160, cy - 4, age < 20 ? 1.05 + age * 0.035 : 1.05);
      if (age < 20) {
        drawPixelRing(s, 160, cy, 12 + age * 6, COL_RED, 2, 26);
        drawFlyingFeathers(s, 160, cy, age, 18, COL_ORANGE);
      }
      if (age < 9) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [255, 76, 72, 145 - age * 16]);
        const amp = Math.max(1, 6 - Math.floor(age / 2));
        s = s.shifted(age % 2 === 0 ? -amp : amp, 3);
      }
      drawActionStamp(s, 'ĐOÀNG! TRƯỢT 1/6 — BÙM!', 160, cy + 38, COL_RED, [56, 10, 12, 248]);
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_PLAY_ONCE,
    filenamePrefix: 'vitno_lc',
    sfxSyncOffsetMs: impactFrame * FRAME_MS,
  };
}

function buildVictoryAnimation(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): BuiltVitAnimation {
  const winner = state.players[state.winnerSeat ?? 0] ?? state.players[0];
  const totalFrames = 24; // 24 × 50ms = 1,200ms @ 20 FPS
  const frames: GifFrameInput[] = [];
  const colors: RGBA[] = [COL_GOLD, COL_GREEN, COL_CYAN, COL_ORANGE, COL_PURPLE];

  for (let f = 0; f < totalFrames; f++) {
    const s = new PixelSurface(NATIVE_W, NATIVE_H, [16, 12, 8, 255]);
    if (vitSprites.bg_vitno_victory) s.blit(vitSprites.bg_vitno_victory, 0, 0);

    // Falling celebratory pixel confetti loop
    for (let c = 0; c < 18; c++) {
      const cx = (c * 23 + f * 3) % NATIVE_W;
      const cyP = (c * 19 + f * 7) % (NATIVE_H - 24);
      s.fillRect(cx, cyP, 2, 2, colors[c % colors.length]);
    }

    const bob = Math.round(Math.sin((f / totalFrames) * Math.PI * 2) * 3);
    s.text('VÔ ĐỊCH VỊT NỔ!', 160, 18, COL_GOLD, { scale: 2, align: 'center' });

    const av = getSharedAvatar(sharedSprites, winner.avatarSprite);
    s.drawPanel(122, 46 + bob, 76, 76, { bg: [18, 22, 30, 240], border: COL_GOLD, accent: COL_GREEN });
    if (av) s.blitCentered(av, 160, 84 + bob, 1.15);

    if (vitSprites.duck_mascot_safe) {
      s.blitCentered(vitSprites.duck_mascot_safe, 64, 92 - bob, 1);
      s.blitCentered(vitSprites.duck_mascot_safe, 256, 92 + bob, 1);
    }

    s.text(truncatePixelText(winner.name.toUpperCase(), 260, 2), 160, 134, COL_GREEN, {
      scale: 2,
      align: 'center',
    });
    s.text(`ĐÃ DẬP NGÒI: ${winner.defusedCount} LẦN · SỐNG SÓT CUỐI CÙNG`, 160, 158, COL_WHITE, {
      align: 'center',
    });

    drawBottomBar(s, 'BẤM CHƠI LẠI ĐỂ MỞ VÁN MỚI HOẶC ĐÓNG BÀN', COL_GOLD);
    s.applyCrtScanlines(18);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    frames,
    repeat: GIF_LOOP_FOREVER,
    filenamePrefix: 'vitno_win',
    sfxSyncOffsetMs: 0,
  };
}

function buildAnimationForState(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState,
  forceStatic?: boolean
): BuiltVitAnimation | null {
  if (state.phase === 'finished') {
    return buildVictoryAnimation(vitSprites, sharedSprites, state);
  }
  if (forceStatic) return null;
  switch (state.lastVisual.kind) {
    case 'first_turn':
      return buildFirstTurnRouletteAnimation(vitSprites, sharedSprites, state);
    case 'deal':
      return buildDealAnimation(vitSprites, sharedSprites, state);
    case 'play_card':
      return buildPlayCardAnimation(vitSprites, sharedSprites, state);
    case 'draw_safe':
      return buildDrawSafeAnimation(vitSprites, sharedSprites, state);
    case 'boom':
    case 'nuke_boom':
      return buildBoomAnimation(vitSprites, sharedSprites, state);
    case 'defuse':
      return buildDefuseAnimation(vitSprites, sharedSprites, state);
    case 'nin_flash':
      return buildNinFlashAnimation(vitSprites, sharedSprites, state);
    case 'last_chance_win':
    case 'last_chance_boom':
      return buildLastChanceAnimation(vitSprites, sharedSprites, state);
    default:
      return null;
  }
}

/**
 * Main public entry point: renders the 640x400 full-width Vịt Nổ board (20fps GIF for animations, crisp PNG for static).
 */
export function renderVitNoBoard(
  state: VitNoState,
  opts?: { forceStatic?: boolean }
): RenderedVitMedia {
  const vitSprites = loadVitNoSprites();
  const sharedSprites = loadSpriteLibrary();

  if (state.phase === 'lobby') {
    return renderLobbyGif(vitSprites, sharedSprites, state);
  }

  const anim = buildAnimationForState(vitSprites, sharedSprites, state, opts?.forceStatic);
  if (anim) {
    return {
      buffer: encodeAnimatedGif(anim.frames, anim.repeat, OUTPUT_SCALE),
      filename: `${anim.filenamePrefix}_${state.matchId}_${state.lastVisual.seq}.gif`,
      isAnimated: true,
      width: NATIVE_W * OUTPUT_SCALE,
      height: NATIVE_H * OUTPUT_SCALE,
      durationMs: anim.frames.length * FRAME_MS,
      sfxSyncOffsetMs: anim.sfxSyncOffsetMs,
      fps: GIF_FPS,
      frameCount: anim.frames.length,
    };
  }

  const s = buildBaseTableFrame(vitSprites, sharedSprites, state);
  s.applyCrtScanlines(20);
  const upscaled = s.upscaleNearest(OUTPUT_SCALE);
  return {
    buffer: upscaled.toPngBuffer(),
    filename: `vitno_board_${state.matchId}_${state.lastVisual.seq}.png`,
    isAnimated: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 0,
    sfxSyncOffsetMs: 0,
    fps: 0,
    frameCount: 1,
  };
}

/**
 * Builds the seamless 320px-wide Personal Hand Dock (+ optional private Soi 3 Lá peek strip!)
 * fused directly onto the bottom of each player's unified Board+Hand image!
 * Fits 5 full-size native 58x68 pixel cards per row with ZERO shrinking or quality loss!
 */
function buildPersonalHandDockSurface(
  vitSprites: SpriteLibrary,
  state: VitNoState,
  viewerSeat: number,
  peekCards?: VitCardId[]
): PixelSurface {
  const player = state.players[viewerSeat];
  if (!player) {
    const empty = new PixelSurface(NATIVE_W, 30, [10, 13, 20, 255]);
    empty.fillRect(0, 0, NATIVE_W, 2, COL_GOLD);
    empty.text('ĐANG XEM BÀN VỊT NỔ', 160, 11, COL_MUTED, { align: 'center' });
    return empty;
  }

  if (!player.alive) {
    const dead = new PixelSurface(NATIVE_W, 34, [18, 10, 14, 255]);
    dead.fillRect(0, 0, NATIVE_W, 2, COL_RED);
    dead.text('BẠN ĐÃ NỔ! — ĐANG XEM DIỄN BIẾN BÀN CHƠI', 160, 13, COL_RED, { align: 'center' });
    dead.applyCrtScanlines(16);
    return dead;
  }

  // Group duplicate cards when NOT blinded
  const grouped: Array<{ cardId: VitCardId; qty: number }> = [];
  if (!player.blinded) {
    const map = new Map<VitCardId, number>();
    for (const cid of player.hand) {
      map.set(cid, (map.get(cid) ?? 0) + 1);
    }
    const entries = Array.from(map.entries()).sort((a, b) => {
      const catA = HAND_CATEGORY_SORT_ORDER[VIT_CARD_CATALOG[a[0]].category];
      const catB = HAND_CATEGORY_SORT_ORDER[VIT_CARD_CATALOG[b[0]].category];
      if (catA !== catB) return catA - catB;
      return VIT_CARD_CATALOG[a[0]].name.localeCompare(VIT_CARD_CATALOG[b[0]].name, 'vi');
    });
    for (const [cardId, qty] of entries) {
      grouped.push({ cardId, qty });
    }
  }

  const isMyTurn = state.phase === 'playing' && state.currentTurn === viewerSeat;
  const slotCount = player.blinded ? player.hand.length : grouped.length;
  const maxCols = 5; // 5 × 58px + 4 × 4px = 306px -> fits 5 FULL-SIZE native cards cleanly inside 320px!
  const rows = slotCount === 0 ? 0 : Math.ceil(slotCount / maxCols);
  const rowH = 82;
  const headerH = 19;
  const hasPeek = Boolean(peekCards && peekCards.length > 0 && !player.blinded);
  const peekH = hasPeek ? 92 : 0;
  const handBodyH = rows === 0 ? 24 : rows * rowH + 6;
  const totalH = headerH + peekH + handBodyH;

  const s = new PixelSurface(NATIVE_W, totalH, [10, 14, 22, 255]);
  const accentCol: RGBA = player.blinded ? COL_PURPLE : isMyTurn ? COL_GREEN : COL_GOLD;
  s.fillRect(0, 0, NATIVE_W, 2, accentCol);
  s.fillRect(0, 2, NATIVE_W, headerH - 2, [16, 20, 32, 255]);

  const leftTitle = player.blinded
    ? `BÀI BỊ MÙ (${player.hand.length} LÁ)`
    : `BÀI CỦA BẠN (${player.hand.length} LÁ)`;
  s.text(truncatePixelText(leftTitle, 210, 1), 7, 7, accentCol);
  const rightTag = player.blinded
    ? 'RÚT AN TOÀN ĐỂ HẾT'
    : isMyTurn
      ? 'LƯỢT BẠN!'
      : state.ninWindow && player.hand.includes('nin')
        ? 'CÓ LÁ NÍN!'
        : 'CHỜ LƯỢT';
  s.text(
    rightTag,
    NATIVE_W - 7,
    7,
    player.blinded
      ? COL_PURPLE
      : isMyTurn
        ? COL_GREEN
        : state.ninWindow && player.hand.includes('nin')
          ? COL_PURPLE
          : COL_MUTED,
    { align: 'right' }
  );

  let curY = headerH;

  // Optional embedded private Soi 3 Lá / Xếp 3 Lá preview strip directly inside the 1 unified screen!
  if (hasPeek && peekCards) {
    s.fillRect(4, curY + 2, NATIVE_W - 8, peekH - 4, [24, 20, 12, 245]);
    s.strokeRect(4, curY + 2, NATIVE_W - 8, peekH - 4, COL_GOLD, 1);
    s.text('3 LÁ ĐỈNH XẤP RÚT', 160, curY + 6, COL_GOLD, {
      align: 'center',
      shadow: false,
    });
    const gap = 12;
    const totalW = peekCards.length * CARD_W + (peekCards.length - 1) * gap;
    const startX = Math.floor((NATIVE_W - totalW) / 2);
    peekCards.forEach((cid, i) => {
      const cx = startX + i * (CARD_W + gap);
      const cy = curY + 19;
      s.text(i === 0 ? '#1 ĐỈNH' : `#${i + 1}`, cx + CARD_W / 2, cy - 1, i === 0 ? COL_RED : COL_CYAN, {
        align: 'center',
        shadow: false,
      });
      const spr = vitSprites[VIT_CARD_CATALOG[cid].spriteKey];
      if (spr) s.blit(spr, cx, cy + 7);
    });
    curY += peekH;
  }

  if (slotCount === 0) {
    s.text('KHÔNG CÒN LÁ BÀI NÀO TRÊN TAY — HÃY RÚT BÀI!', 160, curY + 8, COL_MUTED, {
      align: 'center',
    });
  } else {
    const gapX = 4;
    for (let r = 0; r < rows; r++) {
      const rowStart = r * maxCols;
      const rowCount = Math.min(maxCols, slotCount - rowStart);
      const rowW = rowCount * CARD_W + (rowCount - 1) * gapX;
      const startX = Math.floor((NATIVE_W - rowW) / 2);
      const cardY = curY + r * rowH + 12;

      for (let c = 0; c < rowCount; c++) {
        const idx = rowStart + c;
        const cardX = startX + c * (CARD_W + gapX);
        if (player.blinded) {
          s.text(`#${idx + 1} MÙ`, cardX + CARD_W / 2, cardY - 9, COL_PURPLE, {
            align: 'center',
            shadow: false,
          });
          if (vitSprites.card_blind) s.blit(vitSprites.card_blind, cardX, cardY);
        } else {
          const { cardId, qty } = grouped[idx];
          const meta = VIT_CARD_CATALOG[cardId];
          const badge = getCategoryBadge(meta.category);
          const headerLabel = qty > 1 ? `${badge.label} X${qty}` : badge.label;
          s.text(headerLabel, cardX + CARD_W / 2, cardY - 9, badge.color, {
            align: 'center',
            shadow: false,
          });
          if (qty > 1) {
            s.fillRect(cardX + 2, cardY + 2, CARD_W, CARD_H, [18, 24, 34, 235]);
            s.strokeRect(cardX + 2, cardY + 2, CARD_W, CARD_H, [96, 110, 128, 255], 1);
          }
          const spr = vitSprites[meta.spriteKey];
          if (spr) s.blit(spr, cardX, cardY);
          drawQtyBadge(s, cardX, cardY, qty);
        }
      }
    }
  }

  s.applyCrtScanlines(16);
  return s;
}

/**
 * Renders personalized unified [Board + Player's Own Hand Dock] media for ALL human viewers!
 * - Animated turns: Renders & encodes the 100-144 frame 20fps board animation EXACTLY ONCE,
 *   then splices each viewer's personal hand dock onto Frame 0 (~6ms per extra viewer!).
 * - Static turns: Renders the static top board ONCE, stacks each viewer's dock, encodes lossless 24-bit RGB PNG!
 */
export function renderVitNoPersonalBoards(
  state: VitNoState,
  viewerSeats: number[],
  opts?: { forceStatic?: boolean; peekBySeat?: Map<number, VitCardId[]> }
): Map<number, RenderedVitMedia> {
  const outMap = new Map<number, RenderedVitMedia>();
  if (viewerSeats.length === 0) return outMap;

  const vitSprites = loadVitNoSprites();
  const sharedSprites = loadSpriteLibrary();
  const anim = buildAnimationForState(vitSprites, sharedSprites, state, opts?.forceStatic);

  // Build each human viewer's personal hand dock surface once
  const viewers = viewerSeats.map((seat) => ({
    key: seat,
    footer: buildPersonalHandDockSurface(vitSprites, state, seat, opts?.peekBySeat?.get(seat)),
  }));

  if (anim) {
    const buffers = encodePersonalizedAnimatedGifs(anim.frames, viewers, anim.repeat, OUTPUT_SCALE);
    const durationMs = anim.frames.length * FRAME_MS;
    for (const v of viewers) {
      const buf = buffers.get(v.key);
      if (!buf) continue;
      outMap.set(v.key, {
        buffer: buf,
        filename: `${anim.filenamePrefix}_p${v.key}_${state.matchId}_${state.lastVisual.seq}.gif`,
        isAnimated: true,
        width: NATIVE_W * OUTPUT_SCALE,
        height: (NATIVE_H + v.footer.height) * OUTPUT_SCALE,
        durationMs,
        sfxSyncOffsetMs: anim.sfxSyncOffsetMs,
        fps: GIF_FPS,
        frameCount: anim.frames.length,
      });
    }
    return outMap;
  }

  // Static unified Board + Personal Hand PNG (builds top board ONCE, stacks each viewer's hand dock)
  const topSurface = buildBaseTableFrame(vitSprites, sharedSprites, state);
  topSurface.applyCrtScanlines(20);
  const topBytes = topSurface.data;

  for (const v of viewers) {
    const totalH = NATIVE_H + v.footer.height;
    const combined = new PixelSurface(NATIVE_W, totalH);
    combined.data.set(topBytes, 0);
    combined.data.set(v.footer.data, topBytes.length);
    const upscaled = combined.upscaleNearest(OUTPUT_SCALE);
    outMap.set(v.key, {
      buffer: upscaled.toPngBuffer(),
      filename: `vitno_view_p${v.key}_${state.matchId}_${state.lastVisual.seq}.png`,
      isAnimated: false,
      width: upscaled.width,
      height: upscaled.height,
      durationMs: 0,
      sfxSyncOffsetMs: 0,
      fps: 0,
      frameCount: 1,
    });
  }
  return outMap;
}

function getCategoryBadge(cat: VitCardCategory): { label: string; color: RGBA } {
  switch (cat) {
    case 'combo':
      return { label: 'THƯỜNG', color: COL_CREAM };
    case 'defense':
      return { label: 'PHÒNG', color: COL_GREEN };
    case 'attack':
      return { label: 'CÔNG', color: COL_ORANGE };
    case 'control':
      return { label: 'LƯỢT', color: COL_CYAN };
    case 'intel':
      return { label: 'MẸO', color: COL_GOLD };
    case 'counter':
      return { label: 'CHẶN!', color: COL_PURPLE };
    case 'bomb':
    case 'nuke':
      return { label: 'BOM!', color: COL_RED };
  }
}

const HAND_CATEGORY_SORT_ORDER: Record<VitCardCategory, number> = {
  bomb: 0,
  nuke: 0,
  defense: 1,
  counter: 2,
  attack: 3,
  control: 4,
  intel: 5,
  combo: 6,
};

function drawQtyBadge(surface: PixelSurface, cardX: number, cardY: number, qty: number): void {
  if (qty <= 1) return;
  const label = `X${qty}`;
  const bw = qty >= 10 ? 25 : 20;
  const bh = 12;
  const bx = cardX + CARD_W - bw + 2;
  const by = cardY - 2;
  surface.fillRect(bx, by, bw, bh, [14, 12, 22, 248]);
  surface.strokeRect(bx, by, bw, bh, COL_GOLD, 1);
  surface.text(label, bx + Math.floor(bw / 2), by + 3, COL_GOLD, {
    align: 'center',
    shadow: false,
  });
}

// Bounded LRU cache for crisp Private Hand & Peek PNGs (0ms repeat renders, tiny Render-Free RAM footprint!)
interface CachedPngEntry {
  buffer: Buffer;
  width: number;
  height: number;
}
const MAX_PNG_CACHE = 64;
const handPngCache = new Map<string, CachedPngEntry>();
const peekPngCache = new Map<string, CachedPngEntry>();

function getLruPng(cache: Map<string, CachedPngEntry>, key: string): CachedPngEntry | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function setLruPng(cache: Map<string, CachedPngEntry>, key: string, value: CachedPngEntry): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  if (cache.size > MAX_PNG_CACHE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
}

/**
 * Renders the player's private ephemeral hand as a COMPACT max-4-per-row crisp 2x pixel grid
 * with duplicate cards grouped into a single stacked sprite + crisp `X2`/`X3` quantity badge!
 * Backed by a bounded LRU cache + lossless 24-bit RGB fast PNG encoding (zero graphic loss!).
 */
export function renderVitHandStripPng(
  hand: VitCardId[],
  blinded: boolean,
  playerName: string
): RenderedVitMedia {
  // Group duplicate cards cleanly when NOT blinded (blinded must preserve slot indices #1..#N)
  const grouped: Array<{ cardId: VitCardId; qty: number }> = [];
  if (!blinded) {
    const map = new Map<VitCardId, number>();
    for (const cid of hand) {
      map.set(cid, (map.get(cid) ?? 0) + 1);
    }
    const entries = Array.from(map.entries()).sort((a, b) => {
      const catA = HAND_CATEGORY_SORT_ORDER[VIT_CARD_CATALOG[a[0]].category];
      const catB = HAND_CATEGORY_SORT_ORDER[VIT_CARD_CATALOG[b[0]].category];
      if (catA !== catB) return catA - catB;
      return VIT_CARD_CATALOG[a[0]].name.localeCompare(VIT_CARD_CATALOG[b[0]].name, 'vi');
    });
    for (const [cardId, qty] of entries) {
      grouped.push({ cardId, qty });
    }
  }

  const cacheKey = blinded
    ? `B|${hand.length}`
    : `H|${playerName.toUpperCase()}|${grouped.map((g) => `${g.cardId}:${g.qty}`).join(',')}`;
  const cached = getLruPng(handPngCache, cacheKey);
  if (cached) {
    return {
      buffer: cached.buffer,
      filename: `vitno_hand_${Date.now()}.png`,
      isAnimated: false,
      width: cached.width,
      height: cached.height,
      durationMs: 0,
      sfxSyncOffsetMs: 0,
    };
  }

  const vitSprites = loadVitNoSprites();
  const slotCount = blinded ? hand.length : grouped.length;
  const maxCols = 4;
  const cols = Math.min(maxCols, Math.max(1, slotCount));
  const rows = Math.max(1, Math.ceil(slotCount / maxCols));
  const cellW = 70;
  const cellH = 88;
  const padX = 10;
  const headerH = 24;
  const natW = Math.max(296, padX * 2 + cols * cellW);
  const natH = headerH + rows * cellH + 10;

  const s = new PixelSurface(natW, natH, [12, 16, 22, 255]);
  s.strokeRect(0, 0, natW, natH, blinded ? COL_PURPLE : COL_GOLD, 1);
  s.fillRect(1, 1, natW - 2, 20, [18, 22, 34, 255]);
  const title = blinded
    ? `BÀI BỊ MÙ! (${hand.length} LÁ) — RÚT AN TOÀN ĐỂ HẾT`
    : `BÀI CỦA ${playerName.toUpperCase()} (${hand.length} LÁ · ${grouped.length} LOẠI)`;
  s.text(truncatePixelText(title, natW - 12, 1), natW / 2, 7, blinded ? COL_PURPLE : COL_GOLD, {
    align: 'center',
  });

  if (slotCount === 0) {
    s.text('KHÔNG CÒN LÁ BÀI NÀO!', natW / 2, headerH + 34, COL_MUTED, { align: 'center' });
  } else if (blinded) {
    hand.forEach((_, idx) => {
      const col = idx % maxCols;
      const row = Math.floor(idx / maxCols);
      const cellX = padX + col * cellW;
      const cardX = cellX + Math.floor((cellW - CARD_W) / 2);
      const cardY = headerH + row * cellH + 11;

      s.text(`#${idx + 1} MÙ`, cardX + CARD_W / 2, cardY - 9, COL_PURPLE, {
        align: 'center',
        shadow: false,
      });
      if (vitSprites.card_blind) s.blit(vitSprites.card_blind, cardX, cardY);
    });
  } else {
    grouped.forEach(({ cardId, qty }, idx) => {
      const col = idx % maxCols;
      const row = Math.floor(idx / maxCols);
      const cellX = padX + col * cellW;
      const cardX = cellX + Math.floor((cellW - CARD_W) / 2);
      const cardY = headerH + row * cellH + 11;

      const meta = VIT_CARD_CATALOG[cardId];
      const badge = getCategoryBadge(meta.category);
      const headerLabel = qty > 1 ? `${badge.label} X${qty}` : badge.label;
      s.text(headerLabel, cardX + CARD_W / 2, cardY - 9, badge.color, {
        align: 'center',
        shadow: false,
      });

      if (qty > 1) {
        // Subtle stacked card edge behind duplicate group
        s.fillRect(cardX + 3, cardY + 3, CARD_W, CARD_H, [18, 24, 34, 235]);
        s.strokeRect(cardX + 3, cardY + 3, CARD_W, CARD_H, [96, 110, 128, 255], 1);
      }

      const spr = vitSprites[meta.spriteKey];
      if (spr) s.blit(spr, cardX, cardY);
      drawQtyBadge(s, cardX, cardY, qty);
    });
  }

  const out = s.upscaleNearest(2);
  const buffer = out.toPngBuffer();
  setLruPng(handPngCache, cacheKey, { buffer, width: out.width, height: out.height });

  return {
    buffer,
    filename: `vitno_hand_${Date.now()}.png`,
    isAnimated: false,
    width: out.width,
    height: out.height,
    durationMs: 0,
    sfxSyncOffsetMs: 0,
  };
}

/**
 * Renders 1..3 crisp 52x68 cards upscaled 2x (104x136 each) for private `Soi 3 Lá`, `Xếp 3 Lá`, or stolen-card reveal!
 * Cached via bounded LRU cache for instant zero-latency repeated views.
 */
export function renderVitCardsPreviewPng(cards: VitCardId[], heading: string): RenderedVitMedia {
  const cacheKey = `${heading}|${cards.join(',')}`;
  const cached = getLruPng(peekPngCache, cacheKey);
  if (cached) {
    return {
      buffer: cached.buffer,
      filename: `vitno_peek_${Date.now()}.png`,
      isAnimated: false,
      width: cached.width,
      height: cached.height,
      durationMs: 0,
      sfxSyncOffsetMs: 0,
    };
  }

  const vitSprites = loadVitNoSprites();
  const count = Math.max(1, cards.length);
  const cellW = 68;
  const natW = Math.max(230, 20 + count * cellW);
  const natH = 116;
  const s = new PixelSurface(natW, natH, [12, 16, 22, 255]);
  s.strokeRect(0, 0, natW, natH, COL_GOLD, 1);
  s.fillRect(1, 1, natW - 2, 20, [20, 26, 36, 255]);
  s.text(truncatePixelText(heading, natW - 12, 1), natW / 2, 7, COL_GOLD, { align: 'center' });

  const totalW = count * cellW;
  const startX = Math.floor((natW - totalW) / 2);
  cards.forEach((cid, i) => {
    const x = startX + i * cellW + Math.floor((cellW - CARD_W) / 2);
    const tag = i === 0 ? '#1 ĐỈNH' : `#${i + 1}`;
    s.text(tag, x + CARD_W / 2, 25, i === 0 ? COL_RED : COL_CYAN, { align: 'center', shadow: false });
    const spr = vitSprites[VIT_CARD_CATALOG[cid].spriteKey];
    if (spr) s.blit(spr, x, 35);
  });

  const out = s.upscaleNearest(2);
  const buffer = out.toPngBuffer();
  setLruPng(peekPngCache, cacheKey, { buffer, width: out.width, height: out.height });

  return {
    buffer,
    filename: `vitno_peek_${Date.now()}.png`,
    isAnimated: false,
    width: out.width,
    height: out.height,
    durationMs: 0,
    sfxSyncOffsetMs: 0,
  };
}

