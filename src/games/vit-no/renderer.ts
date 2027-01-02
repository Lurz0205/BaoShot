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
  }
): void {
  state.players.forEach((p) => {
    const pos = getSeatBoxPos(state, p.seat);
    const isTurn = state.phase === 'playing' && state.currentTurn === p.seat;
    const flash = opts?.flashSeat === p.seat ? (opts.flashColor ?? COL_GREEN) : undefined;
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
    bannerText?: string;
    bannerColor?: RGBA;
    tickerText?: string;
    tickerAccent?: RGBA;
    overrideCounts?: number[];
    overrideDeckCount?: number;
    flashSeat?: number;
    flashColor?: RGBA;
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
  });

  const prob = getBombDrawProbability(state);
  const deckSize = opts?.overrideDeckCount ?? state.deck.length;
  const hasBottomRow = state.players.length > 3;
  const centerY = hasBottomRow ? 99 : 112;

  // --- LEFT CENTER: Draw Pile (native crisp 52x68 card!) ---
  const deckX = 36;
  const deckY = centerY - Math.floor(CARD_H / 2);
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

  // Deck badge + Danger probability meter
  surface.text(`RÚT (${deckSize})`, deckX + CARD_W / 2, deckY - 9, COL_GOLD, {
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
    deckY + CARD_H + 3,
    prob.percent >= 45 || prob.topIsFaceUpVitDen ? COL_RED : vitDenIdx > 0 ? COL_GREEN : COL_WHITE,
    { align: 'center' }
  );

  // --- RIGHT CENTER: Discard Pile (native crisp 52x68 card!) ---
  const discX = NATIVE_W - 36 - CARD_W;
  const discY = deckY;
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
    const bw = 186;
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
 * Crisp animated DEALING CARDS GIF when a new match starts!
 * Cards visibly fly out from the Draw Pile to EVERY seated player while their hand counters tick up!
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
  const totalFrames = 14;
  const starter = state.players[state.currentTurn];

  for (let f = 0; f < totalFrames; f++) {
    const isFinal = f >= 11;
    const progress = Math.min(1, f / 10);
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
        ? `MỖI NGƯỜI CÓ ${state.players[0]?.hand.length ?? 7} LÁ (GỒM 1 DẬP NGÒI) · LƯỢT ĐẦU: ${starter?.name ?? ''}`
        : `ĐANG CHIA BÀI... (${dealtSoFar}/${totalCardsDealt} LÁ)`,
      tickerAccent: isFinal ? COL_GREEN : COL_GOLD,
      flashSeat: isFinal ? state.currentTurn : f % state.players.length,
      flashColor: isFinal ? COL_GREEN : COL_GOLD,
    });

    // Draw crisp flying mini-cards radiating from deck to EVERY player seat!
    if (!isFinal && vitSprites.card_back) {
      state.players.forEach((p, idx) => {
        const target = getSeatCenter(state, p.seat);
        const wave = ((f + idx * 2) % 5) / 4; // 0..1 flight progress
        const fx = Math.round(deckCx + (target.cx - deckCx) * wave);
        const fy = Math.round(deckCy + (target.cy - deckCy) * wave);
        s.blitScaled(vitSprites.card_back, fx - 12, fy - 16, 24, 32);
      });
    }

    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: isFinal ? 180 : 95 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_deal_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1585,
    sfxSyncOffsetMs: 0,
  };
}

/**
 * Crisp animated PLAY CARD GIF: the exact played card flies from the actor's seat into the center spotlight,
 * displays clearly at full 52x68 crisp pixels, then drops onto the Discard Pile!
 */
function renderPlayCardGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const frames: GifFrameInput[] = [];
  const cardId = state.lastVisual.cardId ?? state.discardPile[state.discardPile.length - 1];
  const cardMeta = cardId ? VIT_CARD_CATALOG[cardId] : undefined;
  const cardSpr = cardMeta ? vitSprites[cardMeta.spriteKey] : vitSprites.card_back;
  const actor = state.players[state.lastVisual.actorSeat] ?? state.players[state.currentTurn];
  const fromPos = getSeatCenter(state, actor?.seat ?? 0);
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const discCx = NATIVE_W - 36 - Math.floor(CARD_W / 2);

  for (let f = 0; f < 11; f++) {
    const landed = f >= 9;
    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: !landed,
      hideDiscardTop: !landed,
      bannerText: cardMeta
        ? `${actor?.name ?? ''} ĐÁNH: ${cardMeta.name.toUpperCase()}`
        : state.lastVisual.subtitle ?? 'VỪA ĐÁNH BÀI!',
      bannerColor: state.ninWindow ? COL_PURPLE : COL_GOLD,
      tickerAccent: state.ninWindow ? COL_PURPLE : COL_GOLD,
      flashSeat: actor?.seat,
      flashColor: COL_GOLD,
    });

    if (!landed && cardSpr) {
      let cx = 160;
      let y = cy;
      if (f < 3) {
        const t = (f + 1) / 3;
        cx = Math.round(fromPos.cx + (160 - fromPos.cx) * t);
        y = Math.round(fromPos.cy + (cy - fromPos.cy) * t);
      } else if (f < 7) {
        // Spotlight hold right in the middle with bright golden aura!
        cx = 160;
        y = cy + (f % 2 === 0 ? -1 : 1);
        s.strokeRect(
          cx - Math.floor(CARD_W / 2) - 3,
          y - Math.floor(CARD_H / 2) - 3,
          CARD_W + 6,
          CARD_H + 6,
          state.ninWindow ? COL_PURPLE : COL_GOLD,
          2
        );
      } else {
        const t = (f - 6) / 3;
        cx = Math.round(160 + (discCx - 160) * t);
        y = cy;
      }
      const drawX = cx - Math.floor(CARD_W / 2);
      const drawY = y - Math.floor(CARD_H / 2);
      const qty = state.lastVisual.cardQty ?? 1;
      if (qty > 1) {
        // Subtle stacked card offset behind primary card for combos (x2/x3/x5)
        s.fillRect(drawX + 3, drawY + 3, CARD_W, CARD_H, [18, 22, 30, 230]);
        s.strokeRect(drawX + 3, drawY + 3, CARD_W, CARD_H, COL_GOLD, 1);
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

    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: f >= 3 && f < 7 ? 130 : 85 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_play_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1115,
    sfxSyncOffsetMs: 180,
  };
}

function renderLobbyGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const frames: GifFrameInput[] = [];
  for (let f = 0; f < 10; f++) {
    const s = new PixelSurface(NATIVE_W, NATIVE_H, [12, 10, 18, 255]);
    if (vitSprites.bg_vitno_lobby) s.blit(vitSprites.bg_vitno_lobby, 0, 0);

    const bob = Math.round(Math.sin((f / 10) * Math.PI * 2) * 3);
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
        ? 'ĐỦ NGƯỜI RỒI! BẤM BẮT ĐẦU VÁN ĐỂ CHIA BÀI'
        : 'BẤM THAM GIA HOẶC THÊM VỊT MÁY ĐỂ BẮT ĐẦU',
      COL_GOLD
    );
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: 120 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `vitno_lobby_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1200,
    sfxSyncOffsetMs: 0,
  };
}

function renderDrawSafeGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const frames: GifFrameInput[] = [];
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const deckCx = 36 + Math.floor(CARD_W / 2);
  const drawer = state.players[state.lastVisual.actorSeat] ?? state.players[state.currentTurn];
  const seatCenter = getSeatCenter(state, drawer?.seat ?? 0);

  for (let f = 0; f < 10; f++) {
    const reached = f >= 5;
    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: reached ? `${drawer?.name ?? ''} RÚT AN TOÀN! +1 LÁ` : `${drawer?.name ?? ''} ĐANG RÚT BÀI...`,
      bannerColor: reached ? COL_GREEN : COL_GOLD,
      tickerAccent: COL_GREEN,
      flashSeat: reached ? drawer?.seat : undefined,
      flashColor: COL_GREEN,
    });
    if (!reached && vitSprites.card_back) {
      const t = (f + 1) / 5;
      const fx = Math.round(deckCx + (seatCenter.cx - deckCx) * t);
      const fy = Math.round(cy + (seatCenter.cy - cy) * t);
      s.blitScaled(vitSprites.card_back, fx - 18, fy - 24, 36, 48);
    } else if (vitSprites.duck_mascot_safe) {
      const bounce = f % 2 === 0 ? -2 : 0;
      s.blitCentered(vitSprites.duck_mascot_safe, 160, cy + bounce, 1);
    }
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: 90 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_safe_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 900,
    sfxSyncOffsetMs: 80,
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
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 14; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: isNuke ? 'VỊT ĐEN HẠT NHÂN NỔ!' : 'VỊT NỔ PHÁT NỔ!',
      bannerColor: isNuke ? COL_GREEN : COL_RED,
      tickerAccent: COL_RED,
      flashSeat: state.lastVisual.actorSeat,
      flashColor: COL_RED,
    });
    if (f < 4 && bombSprite) {
      s.blitCentered(bombSprite, 160, cy, 1);
      if (f % 2 === 1) {
        s.strokeRect(160 - 28, cy - 36, 56, 72, isNuke ? COL_GREEN : COL_RED, 2);
      }
    } else if (f < 9) {
      const boomSpr = f < 7 ? vitSprites.vfx_boom_1 : vitSprites.vfx_boom_2;
      if (boomSpr) s.blitCentered(boomSpr, 160, cy, 1.05 + (f - 4) * 0.1);
      if (f === 4 || f === 5) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, isNuke ? [120, 255, 110, 95] : [255, 220, 140, 105]);
      }
      const dx = (f % 2 === 0 ? 1 : -1) * Math.max(1, 9 - f);
      const dy = (f % 2 === 0 ? -1 : 1) * 3;
      s = s.shifted(dx, dy);
    } else if (vitSprites.duck_mascot_boom) {
      s.blitCentered(vitSprites.duck_mascot_boom, 160, cy, 1);
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: 85 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_boom_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1190,
    sfxSyncOffsetMs: 340,
  };
}

function renderDefuseGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 99 : 112;
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 12; f++) {
    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: f < 5 ? 'DẬP NGÒI CỨU NGUY!' : 'GỠ VỊT NỔ THÀNH CÔNG!',
      bannerColor: COL_GREEN,
      tickerAccent: COL_GREEN,
      flashSeat: state.lastVisual.actorSeat,
      flashColor: COL_GREEN,
    });
    if (f < 5) {
      if (vitSprites.card_vit_no) s.blitCentered(vitSprites.card_vit_no, 136, cy, 1);
      if (vitSprites.card_dap_ngoi) s.blitCentered(vitSprites.card_dap_ngoi, 186 - f * 5, cy, 1);
    } else if (f < 9) {
      if (vitSprites.vfx_defuse_spark) {
        s.blitCentered(vitSprites.vfx_defuse_spark, 160, cy, 1 + (f - 5) * 0.12);
      }
      if (f === 5) s.fillRect(0, 0, NATIVE_W, NATIVE_H, [120, 255, 170, 75]);
    } else if (vitSprites.duck_mascot_safe) {
      s.blitCentered(vitSprites.duck_mascot_safe, 160, cy, 1);
    }
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: 85 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_defuse_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1020,
    sfxSyncOffsetMs: 425,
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
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 10; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: count % 2 === 1 ? `NÍN! ×${count} — HỦY LÁ VỪA ĐÁNH!` : `NÍN CHỒNG ×${count} — ĐÁNH TIẾP!`,
      bannerColor: COL_PURPLE,
      tickerAccent: COL_PURPLE,
    });
    if (vitSprites.vfx_nin_stamp) {
      s.blitCentered(vitSprites.vfx_nin_stamp, 160, cy, 1);
    }
    if (f < 2) {
      s.fillRect(0, 0, NATIVE_W, NATIVE_H, [204, 82, 255, 80]);
      s = s.shifted(f === 0 ? -4 : 4, f === 0 ? -2 : 2);
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: 85 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_nin_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 850,
    sfxSyncOffsetMs: 0,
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
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 16; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText:
        f < 10
          ? 'QUAY CỨU NGUY 1/6...'
          : survived
            ? 'THOÁT NỔ THẦN KỲ 1/6!'
            : 'TRƯỢT 1/6 — VỊT NỔ!',
      bannerColor: f < 10 ? COL_GOLD : survived ? COL_GREEN : COL_RED,
      tickerAccent: survived ? COL_GREEN : COL_RED,
    });

    if (f < 10 && vitSprites.vfx_revolver_cylinder) {
      const angle = (f / 9) * Math.PI * 3 + (survived ? 0 : Math.PI / 3);
      s.blitCenteredRotated(vitSprites.vfx_revolver_cylinder, 160, cy, angle, 1.15);
    } else if (survived) {
      if (vitSprites.duck_mascot_safe) s.blitCentered(vitSprites.duck_mascot_safe, 160, cy, 1);
      if (f === 10) s.fillRect(0, 0, NATIVE_W, NATIVE_H, [80, 255, 140, 80]);
    } else {
      const boomSpr = f < 13 ? vitSprites.vfx_boom_1 : vitSprites.duck_mascot_boom;
      if (boomSpr) s.blitCentered(boomSpr, 160, cy, f < 13 ? 1.2 : 1);
      if (f === 10 || f === 11) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [255, 68, 72, 95]);
        s = s.shifted(f === 10 ? -5 : 5, 3);
      }
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: 80 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_lc_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1280,
    sfxSyncOffsetMs: 800,
  };
}

function renderVictoryGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const winner = state.players[state.winnerSeat ?? 0] ?? state.players[0];
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 10; f++) {
    const s = new PixelSurface(NATIVE_W, NATIVE_H, [16, 12, 8, 255]);
    if (vitSprites.bg_vitno_victory) s.blit(vitSprites.bg_vitno_victory, 0, 0);

    const bob = Math.round(Math.sin((f / 10) * Math.PI * 2) * 3);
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
    frames.push({ surface: s, delayMs: 120 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `vitno_win_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1200,
    sfxSyncOffsetMs: 0,
  };
}

/**
 * Main entry point: renders the 640x400 full-width Vịt Nổ board (GIF for animations, crisp PNG for static).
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
