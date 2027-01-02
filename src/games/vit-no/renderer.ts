import { truncatePixelText, type RGBA } from '../../render/pixel-font';
import {
  PixelSurface,
  encodeAnimatedGif,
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
      surface.text('CHẶN BÀI? (10 GIÂY)', 160, centerY + 25, COL_GOLD, { align: 'center' });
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
function renderFirstTurnRouletteGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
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
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_first_turn_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: lockFrame * FRAME_MS,
    fps: GIF_FPS,
    frameCount: totalFrames,
  };
}

/**
 * 20 FPS (36 frames × 50ms = 1,800ms) SILKY DEALING CARDS GIF!
 * Cards arc smoothly from the Draw Pile to EVERY seated player with speed dots & ticking hand counts!
 */
function renderDealGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const frames: GifFrameInput[] = [];
  const totalCardsDealt = state.players.reduce((acc, p) => acc + p.hand.length, 0);
  const fullDeckBeforeDeal = state.deck.length + totalCardsDealt;
  const hasBot = state.players.length > 3;
  const deckCx = 36 + Math.floor(CARD_W / 2);
  const deckCy = hasBot ? 99 : 112;
  const totalFrames = 36; // 36 × 50ms = 1,800ms @ 20fps
  const starter = state.players[state.currentTurn];

  for (let f = 0; f < totalFrames; f++) {
    const isFinal = f >= 27;
    const progress = Math.min(1, f / 26);
    const overrideCounts = state.players.map((p) =>
      isFinal ? p.hand.length : Math.min(p.hand.length, Math.round(p.hand.length * progress))
    );
    const dealtSoFar = overrideCounts.reduce((a, b) => a + b, 0);
    const curDeck = Math.max(state.deck.length, fullDeckBeforeDeal - dealtSoFar);

    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: !isFinal,
      overrideCounts,
      overrideDeckCount: curDeck,
      bannerText: isFinal ? `CHIA XONG! LƯỢT: ${starter?.name ?? ''}` : 'ĐANG CHIA BÀI CHO CẢ BÀN...',
      bannerColor: isFinal ? COL_GREEN : COL_GOLD,
      tickerText: isFinal
        ? `MỖI NGƯỜI ${state.players[0]?.hand.length ?? 7} LÁ (CÓ 1 DẬP NGÒI) · LƯỢT ĐẦU: ${starter?.name ?? ''}`
        : `ĐANG CHIA BÀI... (${dealtSoFar}/${totalCardsDealt} LÁ)`,
      tickerAccent: isFinal ? COL_GREEN : COL_GOLD,
      flashSeat: isFinal ? state.currentTurn : Math.floor(f / 3) % state.players.length,
      flashColor: isFinal ? COL_GREEN : COL_GOLD,
    });

    // Silky parabolic card flights radiating from deck to EVERY player seat at 20fps!
    if (!isFinal && vitSprites.card_back) {
      state.players.forEach((p, idx) => {
        const target = getSeatCenter(state, p.seat);
        const wave = ((f + idx * 3) % 9) / 8;
        const arcLift = Math.round(Math.sin(wave * Math.PI) * -18);
        const fx = Math.round(deckCx + (target.cx - deckCx) * wave);
        const fy = Math.round(deckCy + (target.cy - deckCy) * wave + arcLift);
        // Subtle trail spark behind each flying card
        const tx = Math.round(deckCx + (target.cx - deckCx) * Math.max(0, wave - 0.14));
        const ty = Math.round(deckCy + (target.cy - deckCy) * Math.max(0, wave - 0.14) + arcLift * 0.7);
        s.fillRect(tx - 1, ty - 1, 3, 3, COL_GOLD);
        s.blitScaled(vitSprites.card_back, fx - 12, fy - 16, 24, 32);
      });
    } else if (f >= 27 && f < 33) {
      const target = getSeatCenter(state, state.currentTurn);
      drawPixelRing(s, target.cx, target.cy, 12 + (f - 27) * 4, COL_GREEN, 1, 20);
    }

    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_deal_${state.matchId}_${state.lastVisual.seq}.gif`,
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
 * Renders the unique bespoke 20fps signature VFX for EVERY single playable card & combo in Vịt Nổ!
 * Returns optional camera shake offset `[dx, dy]` for high-impact cards.
 */
function drawUniqueCardVfx(params: {
  s: PixelSurface;
  vitSprites: SpriteLibrary;
  state: VitNoState;
  cardId: VitCardId | undefined;
  cardQty: number;
  vfxFrame: number; // 0..14 (15 frames = 750ms showcase @ 20fps!)
  vfxTotal: number;
  cy: number;
  deckCx: number;
  discCx: number;
  actorPos: { cx: number; cy: number };
  targetPos: { cx: number; cy: number };
}): { shakeX: number; shakeY: number } {
  const {
    s,
    vitSprites,
    cardId,
    cardQty,
    vfxFrame,
    vfxTotal,
    cy,
    deckCx,
    discCx,
    actorPos,
    targetPos,
  } = params;
  const t = vfxFrame / Math.max(1, vfxTotal - 1); // 0..1
  let shakeX = 0;
  let shakeY = 0;

  // === 1) COMBO ĐÔI (×2): Twin cards clash -> snatch claw streaks to victim -> stolen card flies home! ===
  if (cardQty === 2) {
    if (vfxFrame < 7) {
      const p = easeOutCubic(vfxFrame / 6);
      const bx = Math.round(160 + (targetPos.cx - 160) * p);
      const by = Math.round(cy + (targetPos.cy - cy) * p);
      drawPixelLine(s, 160, cy - 4, bx, by - 2, COL_CYAN, 2);
      drawPixelLine(s, 160, cy + 4, bx, by + 2, COL_GOLD, 2);
      drawPixelRing(s, bx, by, 6 + vfxFrame, COL_GOLD, 1, 14);
    } else {
      const p = easeOutCubic((vfxFrame - 7) / 7);
      const fx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * p);
      const fy = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * p - Math.sin(p * Math.PI) * 18);
      drawPixelLine(s, targetPos.cx, targetPos.cy, fx, fy, COL_GOLD, 1);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, fx - 12, fy - 16, 24, 32);
        s.strokeRect(fx - 13, fy - 17, 26, 34, COL_GOLD, 1);
      }
    }
    return { shakeX, shakeY };
  }

  // === 2) COMBO BA (×3): Royal gold sniper beam locks onto target + ĐÒI BÀI stamp + card summon! ===
  if (cardQty === 3) {
    drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_GOLD, 3);
    drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_WHITE, 1);
    const ringR = Math.max(8, Math.round(24 - t * 14));
    drawPixelRing(s, targetPos.cx, targetPos.cy, ringR, COL_ORANGE, 2, 20);
    if (vfxFrame >= 5) {
      const p = easeOutCubic((vfxFrame - 5) / 9);
      const fx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * p);
      const fy = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * p - Math.sin(p * Math.PI) * 20);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, fx - 12, fy - 16, 24, 32);
        s.strokeRect(fx - 13, fy - 17, 26, 34, COL_ORANGE, 1);
      }
    }
    s.fillRect(126, cy + 36, 68, 12, [38, 22, 8, 244]);
    s.strokeRect(126, cy + 36, 68, 12, COL_GOLD, 1);
    s.text('COMBO X3!', 160, cy + 39, COL_GOLD, { align: 'center', shadow: false });
    return { shakeX, shakeY };
  }

  // === 3) COMBO NGŨ SẮC (×5): 5 rainbow mini-cards orbit pentagram -> prismatic beam pulls from Discard! ===
  if (cardQty >= 5) {
    const rainbow: RGBA[] = [COL_RED, COL_ORANGE, COL_GOLD, COL_GREEN, COL_CYAN];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + vfxFrame * 0.45;
      const rx = Math.round(160 + Math.cos(a) * 42);
      const ry = Math.round(cy + Math.sin(a) * 28);
      s.fillRect(rx - 5, ry - 7, 10, 14, rainbow[i]);
      s.strokeRect(rx - 5, ry - 7, 10, 14, COL_WHITE, 1);
    }
    drawPixelLine(s, discCx, cy, actorPos.cx, actorPos.cy, rainbow[vfxFrame % 5], 2);
    if (vfxFrame >= 5 && vitSprites.card_back) {
      const p = easeOutCubic((vfxFrame - 5) / 9);
      const fx = Math.round(discCx + (actorPos.cx - discCx) * p);
      const fy = Math.round(cy + (actorPos.cy - cy) * p - Math.sin(p * Math.PI) * 22);
      s.blitScaled(vitSprites.card_back, fx - 12, fy - 16, 24, 32);
      s.strokeRect(fx - 13, fy - 17, 26, 34, rainbow[(vfxFrame + 2) % 5], 1);
    }
    return { shakeX, shakeY };
  }

  // === 4) INDIVIDUAL BESPOKE VFX FOR EVERY SINGLE CARD ===
  switch (cardId) {
    case 'luon': {
      // Electric cyan sonic wind-dash streaks + speed afterimages!
      for (let i = 0; i < 6; i++) {
        const ly = cy - 28 + i * 11;
        const lx = Math.round(((vfxFrame * 28 + i * 44) % 240) + 20);
        const len = 26 + (i % 3) * 14;
        s.fillRect(lx, ly, len, 2, i % 2 === 0 ? COL_CYAN : COL_WHITE);
      }
      drawPixelRing(s, 160, cy, 16 + vfxFrame * 3, COL_CYAN, 1, 24);
      break;
    }

    case 'di_don': {
      // Dual blazing orange-red lightning bolts slamming into the next alive player + shake!
      drawPixelBolt(s, 160, cy - 6, targetPos.cx, targetPos.cy - 3, COL_ORANGE, vfxFrame, 5);
      drawPixelBolt(s, 160, cy + 6, targetPos.cx, targetPos.cy + 3, COL_RED, vfxFrame + 3, 5);
      drawPixelRing(s, targetPos.cx, targetPos.cy, 8 + (vfxFrame % 6) * 4, COL_RED, 2, 18);
      if (vfxFrame >= 3 && vfxFrame <= 6) {
        shakeX = vfxFrame % 2 === 0 ? -3 : 3;
        shakeY = vfxFrame % 2 === 0 ? 2 : -2;
      }
      s.fillRect(targetPos.cx - 14, targetPos.cy - 18, 28, 12, [48, 10, 12, 244]);
      s.strokeRect(targetPos.cx - 14, targetPos.cy - 18, 28, 12, COL_ORANGE, 1);
      s.text('+2!', targetPos.cx, targetPos.cy - 15, COL_GOLD, { align: 'center', shadow: false });
      break;
    }

    case 'chi_dich_danh': {
      // Crimson sniper laser + shrinking crosshair reticle locked squarely onto victim!
      drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_RED, 2);
      drawPixelLine(s, 160, cy, targetPos.cx, targetPos.cy, COL_GOLD, 1);
      const r = Math.max(7, Math.round(28 - t * 20));
      drawPixelRing(s, targetPos.cx, targetPos.cy, r, COL_RED, 2, 20);
      s.fillRect(targetPos.cx - r - 4, targetPos.cy, r * 2 + 8, 1, COL_GOLD);
      s.fillRect(targetPos.cx, targetPos.cy - r - 4, 1, r * 2 + 8, COL_GOLD);
      if (vfxFrame >= 7 && vfxFrame <= 10) {
        shakeX = vfxFrame % 2 === 0 ? -2 : 2;
        shakeY = vfxFrame % 2 === 0 ? -2 : 2;
      }
      break;
    }

    case 'soi_3_la': {
      // Golden radar beam scanning Draw Pile + 3 glowing mystery card backs fanning out & peeking!
      drawPixelLine(s, 160, cy, deckCx, cy - 12, COL_GOLD, 1);
      drawPixelLine(s, 160, cy, deckCx, cy + 12, COL_GOLD, 1);
      const spread = Math.sin(t * Math.PI); // 0 -> 1 -> 0 fan out & tuck back!
      for (let i = -1; i <= 1; i++) {
        const fx = Math.round(deckCx + i * 24 * spread);
        const fy = Math.round(cy - 18 * spread + Math.abs(i) * 4);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, fx - 11, fy - 15, 22, 30);
          s.strokeRect(fx - 12, fy - 16, 24, 32, COL_GOLD, 1);
        }
      }
      drawPixelRing(s, deckCx, cy - Math.round(14 * spread), 10 + (vfxFrame % 4) * 3, COL_CYAN, 1, 16);
      break;
    }

    case 'xep_3_la': {
      // 3 glowing mystery cards lift above Draw Pile & perform a 3-way circular swap orbit!
      const lift = Math.sin(t * Math.PI);
      for (let i = 0; i < 3; i++) {
        const angle = (i / 3) * Math.PI * 2 + t * Math.PI * 2.5;
        const ox = Math.round(deckCx + Math.cos(angle) * 22 * lift);
        const oy = Math.round(cy - 10 * lift + Math.sin(angle) * 12 * lift);
        if (vitSprites.card_back) {
          s.blitScaled(vitSprites.card_back, ox - 11, oy - 15, 22, 30);
          s.strokeRect(ox - 12, oy - 16, 24, 32, i === 0 ? COL_GOLD : COL_CYAN, 1);
        }
      }
      break;
    }

    case 'xao_tung': {
      // Draw Pile splits into 2 halves and riffle-shuffles 3× with flying card slivers & dust!
      const wave = Math.abs(Math.sin(t * Math.PI * 3));
      const split = Math.round(wave * 20);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, deckCx - 20 - split, cy - 26, 36, 48);
        s.blitScaled(vitSprites.card_back, deckCx - 16 + split, cy - 22, 36, 48);
      }
      for (let sp = 0; sp < 6; sp++) {
        const sx = deckCx + Math.round(Math.sin(vfxFrame * 1.3 + sp) * 26);
        const sy = cy + Math.round(Math.cos(vfxFrame * 1.7 + sp * 2) * 22);
        s.fillRect(sx, sy, 3, 2, sp % 2 === 0 ? COL_GOLD : COL_CYAN);
      }
      break;
    }

    case 'xin_deu': {
      // Golden magnet wave pulls a glowing card silhouette straight from victim to actor!
      for (let w = 0; w < 3; w++) {
        const p = (t + w * 0.25) % 1;
        const rx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * p);
        const ry = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * p);
        drawPixelRing(s, rx, ry, 5 + w * 2, COL_GOLD, 1, 12);
      }
      const pull = easeOutCubic(t);
      const cx = Math.round(targetPos.cx + (actorPos.cx - targetPos.cx) * pull);
      const cyP = Math.round(targetPos.cy + (actorPos.cy - targetPos.cy) * pull - Math.sin(pull * Math.PI) * 16);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, cx - 11, cyP - 15, 22, 30);
        s.strokeRect(cx - 12, cyP - 16, 24, 32, COL_GOLD, 1);
      }
      break;
    }

    case 'chay_sap_mat': {
      // Blazing turbo nitro flames rocketing across the table shattering turn-stack chains!
      const jetX = Math.round(30 + t * 260);
      for (let i = 0; i < 7; i++) {
        const fy = cy - 24 + i * 8;
        const trailLen = 36 + (i % 3) * 18;
        s.fillRect(jetX - trailLen, fy, trailLen, 3, i % 2 === 0 ? COL_CYAN : COL_ORANGE);
        s.fillRect(jetX - 8, fy, 10, 3, COL_WHITE);
      }
      drawPixelRing(s, jetX, cy, 12, COL_GOLD, 2, 16);
      break;
    }

    case 'dao_chieu': {
      // Dual neon curved orbital boomerang arrows spinning 360° around center!
      const baseAngle = t * Math.PI * 2.5;
      for (let arm = 0; arm < 2; arm++) {
        const a0 = baseAngle + arm * Math.PI;
        for (let k = 0; k < 10; k++) {
          const a = a0 + k * 0.16;
          const px = Math.round(160 + Math.cos(a) * 38);
          const py = Math.round(cy + Math.sin(a) * 28);
          s.fillRect(px - 1, py - 1, 3, 3, arm === 0 ? COL_CYAN : COL_GOLD);
        }
        const tipA = a0 + 10 * 0.16;
        drawPixelDisc(s, Math.round(160 + Math.cos(tipA) * 38), Math.round(cy + Math.sin(tipA) * 28), 3, COL_WHITE);
      }
      drawPixelRing(s, 160, cy, 14 + vfxFrame * 2, COL_CYAN, 1, 20);
      break;
    }

    case 'moc_day': {
      // Golden hook reaches underneath the levitating Draw Pile & yanks out the bottom card!
      const clawT = easeOutCubic(t);
      const bx = Math.round(deckCx + (actorPos.cx - deckCx) * Math.max(0, (t - 0.35) / 0.65));
      const by = Math.round(cy + 24 + (actorPos.cy - (cy + 24)) * Math.max(0, (t - 0.35) / 0.65));
      drawPixelLine(s, actorPos.cx, actorPos.cy, deckCx, cy + 26, COL_GOLD, 2);
      drawPixelDisc(s, deckCx, cy + 26, 3, COL_ORANGE);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, bx - 12, by - 16, 24, 32);
        s.strokeRect(bx - 13, by - 17, 26, 34, clawT > 0.35 ? COL_GOLD : COL_CYAN, 1);
      }
      break;
    }

    case 'doi_dinh_day': {
      // Top card (cyan) and bottom card (gold) arc in opposing curves & swap places with mid-air spark!
      const swapAngle = t * Math.PI;
      const topX = Math.round(deckCx + Math.sin(swapAngle) * 34);
      const topY = Math.round(cy - Math.cos(swapAngle) * 26);
      const botX = Math.round(deckCx - Math.sin(swapAngle) * 34);
      const botY = Math.round(cy + Math.cos(swapAngle) * 26);
      if (vitSprites.card_back) {
        s.blitScaled(vitSprites.card_back, topX - 11, topY - 15, 22, 30);
        s.strokeRect(topX - 12, topY - 16, 24, 32, COL_CYAN, 1);
        s.blitScaled(vitSprites.card_back, botX - 11, botY - 15, 22, 30);
        s.strokeRect(botX - 12, botY - 16, 24, 32, COL_GOLD, 1);
      }
      if (vfxFrame >= 6 && vfxFrame <= 9) {
        drawPixelRing(s, deckCx, cy, 8 + (vfxFrame - 6) * 5, COL_WHITE, 1, 16);
      }
      break;
    }

    case 'dong_thue': {
      // Spinning golden tax seal rockets onto targetSeat and bursts into gold coins!
      const p = easeOutCubic(Math.min(1, vfxFrame / 8));
      const sx = Math.round(160 + (targetPos.cx - 160) * p);
      const sy = Math.round(cy + (targetPos.cy - cy) * p - Math.sin(p * Math.PI) * 18);
      drawPixelDisc(s, sx, sy, 6, COL_GOLD);
      drawPixelRing(s, sx, sy, 8, COL_ORANGE, 1, 14);
      if (vfxFrame >= 8) {
        const age = vfxFrame - 8;
        drawPixelRing(s, targetPos.cx, targetPos.cy, 8 + age * 4, COL_GOLD, 2, 18);
        for (let c = 0; c < 8; c++) {
          const a = (c / 8) * Math.PI * 2 + age * 0.25;
          const cx = Math.round(targetPos.cx + Math.cos(a) * (6 + age * 3));
          const cyP = Math.round(targetPos.cy + Math.sin(a) * (6 + age * 3));
          s.fillRect(cx, cyP, 3, 3, c % 2 === 0 ? COL_GOLD : COL_ORANGE);
        }
      }
      break;
    }

    case 'mu_tam_thoi': {
      // Purple smoke bomb arcs onto targetSeat & erupts into billowing dark-purple fog + '?' sigils!
      if (vfxFrame < 7) {
        const p = easeOutCubic(vfxFrame / 6);
        const bx = Math.round(160 + (targetPos.cx - 160) * p);
        const by = Math.round(cy + (targetPos.cy - cy) * p - Math.sin(p * Math.PI) * 24);
        drawPixelDisc(s, bx, by, 5, COL_PURPLE);
        s.fillRect(bx - 1, by - 7, 2, 3, COL_GOLD);
      } else {
        const age = vfxFrame - 7;
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2 + age * 0.2;
          const cx = Math.round(targetPos.cx + Math.cos(a) * (6 + age * 2.5));
          const cyP = Math.round(targetPos.cy + Math.sin(a) * (4 + age * 1.8));
          drawPixelDisc(s, cx, cyP, 5 + (k % 2) * 2, [120, 36, 168, 200]);
        }
        s.text('? MÙ ?', targetPos.cx, targetPos.cy - 4, COL_GOLD, { align: 'center' });
      }
      break;
    }

    case 'vit_den': {
      // Radioactive green Geiger warning strobe!
      drawPixelRing(s, 160, cy, 18 + vfxFrame * 3, COL_GREEN, 2, 24);
      if (vfxFrame % 3 === 0) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [68, 255, 132, 35]);
      }
      break;
    }

    default: {
      // Clean shimmering burst for blind-wasted street cards or passive cards
      const ringCol =
        cardId === 'chong_giap_vit' || cardId === 'dap_ngoi' ? COL_GREEN : COL_MUTED;
      drawPixelRing(s, 160, cy, 16 + vfxFrame * 2, ringCol, 1, 18);
      break;
    }
  }

  return { shakeX, shakeY };
}

/**
 * 20 FPS (30 frames × 50ms = 1,500ms) BESPOKE PLAY CARD & COMBO GIF!
 * Every single playable card and combo (×2 / ×3 / ×5) has its own unmistakable signature VFX choreography!
 */
function renderPlayCardGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const frames: GifFrameInput[] = [];
  const totalFrames = 30; // 30 × 50ms = 1,500ms @ 20 FPS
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

  const isTargetedCard = Boolean(
    qty === 2 ||
      qty === 3 ||
      cardId === 'di_don' ||
      cardId === 'chi_dich_danh' ||
      cardId === 'xin_deu' ||
      cardId === 'dong_thue' ||
      cardId === 'mu_tam_thoi'
  );

  for (let f = 0; f < totalFrames; f++) {
    const landed = f >= 25;
    const inVfx = f >= 8 && f < 23;
    const deckLift =
      cardId === 'moc_day' && inVfx
        ? Math.round(-14 * Math.sin(((f - 8) / 14) * Math.PI))
        : 0;

    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: !landed,
      hideDiscardTop: !landed,
      hideDrawPile: cardId === 'xao_tung' && inVfx,
      deckOffsetY: deckLift,
      bannerText:
        qty >= 5
          ? `${actor?.name ?? ''} TUNG COMBO NGŨ SẮC!`
          : qty === 3
            ? `${actor?.name ?? ''} TUNG COMBO BA ×3!`
            : qty === 2
              ? `${actor?.name ?? ''} TUNG COMBO ĐÔI ×2!`
              : cardMeta
                ? `${actor?.name ?? ''} ĐÁNH: ${cardMeta.name.toUpperCase()}`
                : state.lastVisual.subtitle ?? 'VỪA ĐÁNH BÀI!',
      bannerColor: state.ninWindow ? COL_PURPLE : COL_GOLD,
      tickerAccent: state.ninWindow ? COL_PURPLE : COL_GOLD,
      flashSeat: actor?.seat,
      flashColor: COL_GOLD,
      secondaryFlashSeat: isTargetedCard && inVfx ? resolvedTargetSeat : undefined,
      secondaryFlashColor: cardId === 'mu_tam_thoi' ? COL_PURPLE : COL_RED,
    });

    if (!landed && cardSpr) {
      let cx = 160;
      let y = cy;
      if (f < 8) {
        const t = easeOutCubic((f + 1) / 8);
        cx = Math.round(fromPos.cx + (160 - fromPos.cx) * t);
        y = Math.round(fromPos.cy + (cy - fromPos.cy) * t - Math.sin(t * Math.PI) * 14);
      } else if (f < 21) {
        // Spotlight hold right in the middle with vibrant aura!
        cx = 160;
        y = cy + Math.round(Math.sin((f - 8) * 0.7) * 2);
        const auraCol =
          cardMeta?.category === 'attack'
            ? COL_ORANGE
            : cardMeta?.category === 'control'
              ? COL_CYAN
              : state.ninWindow
                ? COL_PURPLE
                : COL_GOLD;
        s.strokeRect(
          cx - Math.floor(CARD_W / 2) - 3,
          y - Math.floor(CARD_H / 2) - 3,
          CARD_W + 6,
          CARD_H + 6,
          auraCol,
          2
        );
      } else {
        const t = easeOutCubic((f - 20) / 5);
        cx = Math.round(160 + (discCx - 160) * t);
        y = Math.round(cy - Math.sin(t * Math.PI) * 10);
      }

      const drawX = cx - Math.floor(CARD_W / 2);
      const drawY = y - Math.floor(CARD_H / 2);
      if (qty > 1) {
        const stackLayers = Math.min(3, qty - 1);
        for (let st = stackLayers; st >= 1; st--) {
          s.fillRect(drawX + st * 3, drawY + st * 2, CARD_W, CARD_H, [18, 22, 32, 235]);
          s.strokeRect(drawX + st * 3, drawY + st * 2, CARD_W, CARD_H, COL_GOLD, 1);
        }
      }
      s.blit(cardSpr, drawX, drawY);
      if (qty > 1) {
        const badgeText = `X${qty}`;
        const bw = 20;
        const bh = 12;
        const bx = drawX + CARD_W - bw + 2;
        const by = drawY - 3;
        s.fillRect(bx, by, bw, bh, [16, 10, 24, 248]);
        s.strokeRect(bx, by, bw, bh, COL_GOLD, 1);
        s.text(badgeText, bx + Math.floor(bw / 2), by + 3, COL_GOLD, {
          align: 'center',
          shadow: false,
        });
      }
    }

    // Overlay the bespoke 20fps card/combo VFX!
    if (inVfx) {
      const { shakeX, shakeY } = drawUniqueCardVfx({
        s,
        vitSprites,
        state,
        cardId,
        cardQty: qty,
        vfxFrame: f - 8,
        vfxTotal: 15,
        cy,
        deckCx,
        discCx,
        actorPos: fromPos,
        targetPos,
      });
      if (shakeX !== 0 || shakeY !== 0) {
        s = s.shifted(shakeX, shakeY);
      }
    }

    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_play_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: 350,
    fps: GIF_FPS,
    frameCount: totalFrames,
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

function renderDrawSafeGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const totalFrames = 24; // 24 × 50ms = 1,200ms @ 20 FPS
  const frames: GifFrameInput[] = [];
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const deckCx = 36 + Math.floor(CARD_W / 2);
  const drawer = state.players[state.lastVisual.actorSeat] ?? state.players[state.currentTurn];
  const seatCenter = getSeatCenter(state, drawer?.seat ?? 0);

  for (let f = 0; f < totalFrames; f++) {
    const reached = f >= 12;
    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: reached ? `${drawer?.name ?? ''} RÚT AN TOÀN! +1 LÁ` : `${drawer?.name ?? ''} ĐANG RÚT BÀI...`,
      bannerColor: reached ? COL_GREEN : COL_GOLD,
      tickerAccent: COL_GREEN,
      flashSeat: reached ? drawer?.seat : undefined,
      flashColor: COL_GREEN,
    });
    if (!reached && vitSprites.card_back) {
      const t = easeOutCubic((f + 1) / 12);
      const lift = Math.round(Math.sin(t * Math.PI) * -18);
      const fx = Math.round(deckCx + (seatCenter.cx - deckCx) * t);
      const fy = Math.round(cy + (seatCenter.cy - cy) * t + lift);
      s.blitScaled(vitSprites.card_back, fx - 18, fy - 24, 36, 48);
      s.strokeRect(fx - 19, fy - 25, 38, 50, COL_CYAN, 1);
    } else {
      const age = f - 12;
      if (age < 8) {
        drawPixelRing(s, seatCenter.cx, seatCenter.cy, 10 + age * 4, COL_GREEN, 1, 18);
      }
      if (vitSprites.duck_mascot_safe) {
        const bounce = Math.round(Math.sin(age * 0.65) * 3);
        s.blitCentered(vitSprites.duck_mascot_safe, 160, cy + bounce, 1);
      }
    }
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_safe_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: 100,
    fps: GIF_FPS,
    frameCount: totalFrames,
  };
}

function renderBoomGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const isNuke = state.lastVisual.kind === 'nuke_boom';
  const bombSprite = isNuke ? vitSprites.card_vit_den : vitSprites.card_vit_no;
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const totalFrames = 36; // 36 × 50ms = 1,800ms @ 20 FPS
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < totalFrames; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: isNuke ? 'VỊT ĐEN HẠT NHÂN NỔ!' : 'VỊT NỔ PHÁT NỔ!',
      bannerColor: isNuke ? COL_GREEN : COL_RED,
      tickerAccent: COL_RED,
      flashSeat: state.lastVisual.actorSeat,
      flashColor: COL_RED,
    });

    if (f < 10 && bombSprite) {
      // Rapid fuse-spark tension jitter before detonation!
      const jitter = f >= 5 ? (f % 2 === 0 ? -2 : 2) : 0;
      const scale = 1 + f * 0.025;
      s.blitCentered(bombSprite, 160 + jitter, cy, scale);
      if (f % 2 === 1) {
        s.strokeRect(160 - 30, cy - 36, 60, 72, isNuke ? COL_GREEN : COL_RED, 2);
      }
      drawPixelRing(s, 160, cy, 24 - f * 2, isNuke ? COL_GREEN : COL_GOLD, 1, 20);
    } else if (f < 24) {
      const age = f - 10;
      const boomSpr = age < 7 ? vitSprites.vfx_boom_1 : vitSprites.vfx_boom_2;
      if (boomSpr) s.blitCentered(boomSpr, 160, cy, 1.0 + age * 0.055);
      drawPixelRing(s, 160, cy, 12 + age * 7, isNuke ? COL_GREEN : COL_ORANGE, 2, 28);
      for (let d = 0; d < 10; d++) {
        const a = (d / 10) * Math.PI * 2 + age * 0.15;
        const dist = 10 + age * 5.2;
        const px = Math.round(160 + Math.cos(a) * dist);
        const py = Math.round(cy + Math.sin(a) * dist);
        s.fillRect(px, py, 3, 3, isNuke ? COL_GREEN : d % 2 === 0 ? COL_GOLD : COL_RED);
      }
      if (age < 4) {
        s.fillRect(
          0,
          0,
          NATIVE_W,
          NATIVE_H,
          isNuke ? [120, 255, 110, 120 - age * 25] : [255, 220, 140, 130 - age * 28]
        );
      }
      if (age < 9) {
        const amp = Math.max(1, 5 - Math.floor(age / 2));
        s = s.shifted(age % 2 === 0 ? amp : -amp, age % 2 === 0 ? -3 : 3);
      }
    } else if (vitSprites.duck_mascot_boom) {
      const wobble = Math.round(Math.sin((f - 24) * 0.5) * 2);
      s.blitCentered(vitSprites.duck_mascot_boom, 160 + wobble, cy, 1);
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_boom_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: 500, // Exact frame 10 impact!
    fps: GIF_FPS,
    frameCount: totalFrames,
  };
}

function renderDefuseGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const totalFrames = 30; // 30 × 50ms = 1,500ms @ 20 FPS
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < totalFrames; f++) {
    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: f < 12 ? 'DẬP NGÒI CỨU NGUY!' : 'GỠ VỊT NỔ THÀNH CÔNG!',
      bannerColor: COL_GREEN,
      tickerAccent: COL_GREEN,
      flashSeat: state.lastVisual.actorSeat,
      flashColor: COL_GREEN,
    });
    if (f < 12) {
      const p = easeOutCubic(f / 11);
      if (vitSprites.card_vit_no) s.blitCentered(vitSprites.card_vit_no, 134, cy, 1);
      if (vitSprites.card_dap_ngoi) {
        s.blitCentered(vitSprites.card_dap_ngoi, Math.round(202 - p * 46), cy, 1);
      }
      // Sparking fuse warning
      s.fillRect(148 + (f % 3), cy - 26 + (f % 2), 3, 3, f % 2 === 0 ? COL_RED : COL_GOLD);
    } else if (f < 21) {
      const age = f - 12;
      if (vitSprites.vfx_defuse_spark) {
        s.blitCentered(vitSprites.vfx_defuse_spark, 160, cy, 0.95 + age * 0.08);
      }
      drawPixelRing(s, 160, cy, 10 + age * 5, COL_GREEN, 2, 22);
      if (age < 2) s.fillRect(0, 0, NATIVE_W, NATIVE_H, [120, 255, 170, 85]);
    } else if (vitSprites.duck_mascot_safe) {
      const bounce = Math.round(Math.sin((f - 21) * 0.7) * 3);
      s.blitCentered(vitSprites.duck_mascot_safe, 160, cy + bounce, 1);
    }
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_defuse_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: 600, // Exact frame 12 snip impact!
    fps: GIF_FPS,
    frameCount: totalFrames,
  };
}

function renderNinFlashGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const count = state.lastVisual.ninCount ?? 1;
  const totalFrames = 24; // 24 × 50ms = 1,200ms @ 20 FPS
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < totalFrames; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: count % 2 === 1 ? `NÍN! ×${count} — HỦY LÁ VỪA ĐÁNH!` : `NÍN CHỒNG ×${count} — ĐÁNH TIẾP!`,
      bannerColor: COL_PURPLE,
      tickerAccent: COL_PURPLE,
      flashSeat: state.lastVisual.actorSeat,
      flashColor: COL_PURPLE,
    });

    const slamScale = f < 5 ? 1.45 - f * 0.1 : 1 + Math.sin(f * 0.45) * 0.03;
    if (f < 8) {
      drawPixelBolt(s, 70, cy - 35, 250, cy + 35, COL_PURPLE, f, 6);
      drawPixelRing(s, 160, cy, 14 + f * 6, COL_PURPLE, 2, 24);
    }
    if (vitSprites.vfx_nin_stamp) {
      s.blitCentered(vitSprites.vfx_nin_stamp, 160, cy, slamScale);
    }
    if (f < 4) {
      s.fillRect(0, 0, NATIVE_W, NATIVE_H, [204, 82, 255, 95 - f * 20]);
      const amp = 4 - f;
      s = s.shifted(f % 2 === 0 ? -amp : amp, f % 2 === 0 ? -2 : 2);
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_nin_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: 0,
    fps: GIF_FPS,
    frameCount: totalFrames,
  };
}

function renderLastChanceGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const survived = state.lastVisual.kind === 'last_chance_win';
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const totalFrames = 40; // 40 × 50ms = 2,000ms @ 20 FPS
  const impactFrame = 24;
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < totalFrames; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText:
        f < impactFrame
          ? 'QUAY CỨU NGUY 1/6...'
          : survived
            ? 'THOÁT NỔ THẦN KỲ 1/6!'
            : 'TRƯỢT 1/6 — VỊT NỔ!',
      bannerColor: f < impactFrame ? COL_GOLD : survived ? COL_GREEN : COL_RED,
      tickerAccent: f < impactFrame ? COL_GOLD : survived ? COL_GREEN : COL_RED,
      flashSeat: f >= impactFrame ? state.lastVisual.actorSeat : undefined,
      flashColor: survived ? COL_GREEN : COL_RED,
    });

    if (f < impactFrame && vitSprites.vfx_revolver_cylinder) {
      const spinT = easeOutCubic(f / (impactFrame - 1));
      const angle = spinT * Math.PI * 5 + (survived ? 0 : Math.PI / 3);
      s.blitCenteredRotated(vitSprites.vfx_revolver_cylinder, 160, cy, angle, 1.15);
      drawPixelRing(s, 160, cy, 28, f >= 18 ? COL_RED : COL_GOLD, 1, 20);
    } else if (survived) {
      const age = f - impactFrame;
      if (age < 10) drawPixelRing(s, 160, cy, 12 + age * 5, COL_GREEN, 2, 24);
      if (vitSprites.duck_mascot_safe) {
        s.blitCentered(vitSprites.duck_mascot_safe, 160, cy + Math.round(Math.sin(age * 0.6) * 3), 1);
      }
      if (age < 3) s.fillRect(0, 0, NATIVE_W, NATIVE_H, [80, 255, 140, 95 - age * 28]);
    } else {
      const age = f - impactFrame;
      const boomSpr = age < 8 ? vitSprites.vfx_boom_1 : vitSprites.duck_mascot_boom;
      if (boomSpr) s.blitCentered(boomSpr, 160, cy, age < 8 ? 1.1 + age * 0.06 : 1);
      if (age < 8) drawPixelRing(s, 160, cy, 12 + age * 6, COL_RED, 2, 24);
      if (age < 5) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [255, 68, 72, 110 - age * 20]);
        const amp = 5 - age;
        s = s.shifted(age % 2 === 0 ? -amp : amp, 3);
      }
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: FRAME_MS });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_lc_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: totalFrames * FRAME_MS,
    sfxSyncOffsetMs: impactFrame * FRAME_MS,
    fps: GIF_FPS,
    frameCount: totalFrames,
  };
}

function renderVictoryGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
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
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `vitno_win_${state.matchId}_${state.lastVisual.seq}.gif`,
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
 * Main entry point: renders the 640x400 full-width Vịt Nổ board (20fps GIF for animations, crisp PNG for static).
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
  if (state.phase === 'finished') {
    return renderVictoryGif(vitSprites, sharedSprites, state);
  }

  if (!opts?.forceStatic) {
    switch (state.lastVisual.kind) {
      case 'first_turn':
        return renderFirstTurnRouletteGif(vitSprites, sharedSprites, state);
      case 'deal':
        return renderDealGif(vitSprites, sharedSprites, state);
      case 'play_card':
        return renderPlayCardGif(vitSprites, sharedSprites, state);
      case 'draw_safe':
        return renderDrawSafeGif(vitSprites, sharedSprites, state);
      case 'boom':
      case 'nuke_boom':
        return renderBoomGif(vitSprites, sharedSprites, state);
      case 'defuse':
        return renderDefuseGif(vitSprites, sharedSprites, state);
      case 'nin_flash':
        return renderNinFlashGif(vitSprites, sharedSprites, state);
      case 'last_chance_win':
      case 'last_chance_boom':
        return renderLastChanceGif(vitSprites, sharedSprites, state);
      default:
        break;
    }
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

/**
 * Renders the player's private ephemeral hand as a COMPACT max-4-per-row crisp 2x pixel grid
 * with duplicate cards grouped into a single stacked sprite + crisp `X2`/`X3` quantity badge!
 */
export function renderVitHandStripPng(
  hand: VitCardId[],
  blinded: boolean,
  playerName: string
): RenderedVitMedia {
  const vitSprites = loadVitNoSprites();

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
  return {
    buffer: out.toPngBuffer(),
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
 */
export function renderVitCardsPreviewPng(cards: VitCardId[], heading: string): RenderedVitMedia {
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
  return {
    buffer: out.toPngBuffer(),
    filename: `vitno_peek_${Date.now()}.png`,
    isAnimated: false,
    width: out.width,
    height: out.height,
    durationMs: 0,
    sfxSyncOffsetMs: 0,
  };
}
