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
import { VIT_CARD_CATALOG, type VitCardId, type VitNoPlayer, type VitNoState } from './types';

const NATIVE_W = 320;
const NATIVE_H = 200;
const OUTPUT_SCALE = 2; // 320x200 -> 640x400 nearest-neighbor crisp pixels!
const GIF_PLAY_ONCE = -1;
const GIF_LOOP_FOREVER = 0;

const COL_GOLD: RGBA = [255, 212, 62, 255];
const COL_GREEN: RGBA = [68, 255, 132, 255];
const COL_CYAN: RGBA = [68, 224, 255, 255];
const COL_RED: RGBA = [255, 64, 78, 255];
const COL_PURPLE: RGBA = [212, 88, 255, 255];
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
}

function getSharedAvatar(avatarSprites: SpriteLibrary, spriteKey: string) {
  return avatarSprites[spriteKey] ?? avatarSprites.avatar_01;
}

function drawTopBar(surface: PixelSurface, state: VitNoState): void {
  const prob = getBombDrawProbability(state);
  const dangerCol: RGBA = prob.topIsFaceUpVitDen
    ? COL_GREEN
    : prob.percent >= 45
      ? COL_RED
      : prob.percent >= 22
        ? COL_GOLD
        : COL_GREEN;

  surface.fillRect(0, 0, NATIVE_W, 19, [8, 11, 16, 242]);
  surface.fillRect(0, 19, NATIVE_W, 1, state.ninWindow ? COL_PURPLE : COL_GOLD);

  const leftTag = state.enableExpansion ? 'VỊT NỔ · MỞ RỘNG' : 'VỊT NỔ · CƠ BẢN';
  surface.text(leftTag, 6, 6, COL_GOLD);

  const centerText = prob.topIsFaceUpVitDen
    ? 'VỊT ĐEN ĐỈNH! 100% NỔ'
    : `XẤP:${prob.deckSize} · NỔ:${prob.percent}%`;
  surface.text(centerText, 166, 6, dangerCol, { align: 'center' });

  const dirTag =
    state.turnsRemaining > 1
      ? `X${state.turnsRemaining} LƯỢT`
      : state.direction === 1
        ? 'CHIỀU ->'
        : '<- NGƯỢC';
  surface.text(dirTag, NATIVE_W - 6, 6, state.turnsRemaining > 1 ? COL_RED : COL_CYAN, {
    align: 'right',
  });
}

function drawBottomBar(surface: PixelSurface, text: string, accent: RGBA = COL_GOLD): void {
  surface.fillRect(0, NATIVE_H - 19, NATIVE_W, 19, [8, 11, 16, 244]);
  surface.fillRect(0, NATIVE_H - 20, NATIVE_W, 1, accent);
  surface.text(truncatePixelText(text, NATIVE_W - 12, 1), NATIVE_W / 2, NATIVE_H - 13, COL_WHITE, {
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
  isTurn: boolean
): void {
  const isDead = !player.alive;
  const borderCol: RGBA = isDead
    ? [78, 32, 38, 255]
    : isTurn
      ? COL_GREEN
      : player.taxedBySeat !== undefined || player.blinded
        ? COL_GOLD
        : COL_BORDER;

  surface.drawPanel(x, y, w, h, {
    bg: isDead ? [18, 10, 12, 236] : COL_PANEL,
    border: borderCol,
    accent: isTurn ? COL_GREEN : isDead ? COL_RED : COL_GOLD,
  });

  // Mini shared pixel avatar (22x22)
  const avX = x + 4;
  const avY = y + Math.floor((h - 22) / 2);
  surface.fillRect(avX, avY, 22, 22, [16, 22, 30, 255]);
  surface.strokeRect(avX, avY, 22, 22, isDead ? COL_RED : [52, 66, 82, 255], 1);
  const avatar = getSharedAvatar(sharedSprites, player.avatarSprite);
  if (avatar) {
    surface.blitScaled(avatar, avX + 1, avY + 1, 20, 20);
  }
  if (isDead && vitSprites.badge_dead) {
    surface.blit(vitSprites.badge_dead, avX + 4, avY + 4);
  }

  const textX = x + 30;
  const textMaxW = w - 34;
  surface.text(
    truncatePixelText(player.name, textMaxW, 1),
    textX,
    y + 4,
    isDead ? COL_MUTED : isTurn ? COL_GREEN : COL_WHITE
  );

  if (isDead) {
    surface.text('ĐÃ NỔ!', textX, y + 17, COL_RED);
  } else {
    const cardsTxt = `${player.hand.length} LÁ`;
    surface.text(cardsTxt, textX, y + 17, isTurn ? COL_GOLD : COL_CYAN);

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
  state: VitNoState
): void {
  const players = state.players;
  const topRow = players.slice(0, 3);
  const botRow = players.slice(3, 6);

  const cardW = 96;
  const cardH = 31;
  const gap = 8;

  const drawRow = (list: VitNoPlayer[], rowY: number) => {
    if (list.length === 0) return;
    const totalW = list.length * cardW + (list.length - 1) * gap;
    const startX = Math.floor((NATIVE_W - totalW) / 2);
    list.forEach((p, idx) => {
      const isTurn = state.phase === 'playing' && state.currentTurn === p.seat;
      drawPlayerMiniCard(
        surface,
        vitSprites,
        sharedSprites,
        p,
        startX + idx * (cardW + gap),
        rowY,
        cardW,
        cardH,
        isTurn
      );
    });
  };

  drawRow(topRow, 22);
  drawRow(botRow, 147);
}

function buildBaseTableFrame(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState,
  opts?: {
    hideCenterMascot?: boolean;
    bannerText?: string;
    bannerColor?: RGBA;
    tickerText?: string;
    tickerAccent?: RGBA;
  }
): PixelSurface {
  const surface = new PixelSurface(NATIVE_W, NATIVE_H, [10, 14, 18, 255]);
  if (vitSprites.bg_vitno_table) {
    surface.blit(vitSprites.bg_vitno_table, 0, 0);
  }

  drawTopBar(surface, state);
  drawAllPlayersStrip(surface, vitSprites, sharedSprites, state);

  const prob = getBombDrawProbability(state);
  const hasBottomRow = state.players.length > 3;
  const centerY = hasBottomRow ? 100 : 114;

  // --- LEFT CENTER: Draw Pile (stacked crisp 32x48 cards) ---
  const deckX = 68;
  const deckY = centerY - 24;
  // Stack thickness shadow
  const layers = Math.min(4, Math.max(1, Math.ceil(state.deck.length / 8)));
  for (let l = layers; l >= 1; l--) {
    surface.fillRect(deckX - l * 2, deckY + l * 2, 32, 48, [16, 20, 26, 230]);
    surface.strokeRect(deckX - l * 2, deckY + l * 2, 32, 48, [86, 102, 114, 255], 1);
  }

  const topDeckSprite = prob.topIsFaceUpVitDen
    ? vitSprites.card_vit_den
    : vitSprites.card_back;
  if (state.deck.length > 0 && topDeckSprite) {
    surface.blit(topDeckSprite, deckX, deckY);
    if (prob.topIsFaceUpVitDen) {
      surface.strokeRect(deckX - 2, deckY - 2, 36, 52, COL_GREEN, 1);
    }
  } else {
    surface.strokeRect(deckX, deckY, 32, 48, COL_MUTED, 1);
  }

  // Deck badge + Danger probability meter
  surface.text(`RÚT (${state.deck.length})`, deckX + 16, deckY - 10, COL_GOLD, {
    align: 'center',
  });
  const meterW = 44;
  const meterX = deckX + 16 - Math.floor(meterW / 2);
  const meterY = deckY + 52;
  surface.fillRect(meterX, meterY, meterW, 6, [12, 16, 22, 240]);
  surface.strokeRect(meterX, meterY, meterW, 6, COL_BORDER, 1);
  const fillW = Math.round(((meterW - 2) * Math.min(100, prob.percent)) / 100);
  if (fillW > 0) {
    const barCol: RGBA = prob.percent >= 45 ? COL_RED : prob.percent >= 22 ? COL_GOLD : COL_GREEN;
    surface.fillRect(meterX + 1, meterY + 1, fillW, 4, barCol);
  }
  const vitDenIdx = state.vitDenFaceUp ? state.deck.indexOf('vit_den') : -1;
  const deckLabel = prob.topIsFaceUpVitDen
    ? 'VỊT ĐEN #1!'
    : vitDenIdx > 0
      ? `${prob.percent}% | ĐEN #${vitDenIdx + 1}`
      : `${prob.percent}% NỔ`;
  surface.text(
    deckLabel,
    deckX + 16,
    meterY + 8,
    prob.percent >= 45 || prob.topIsFaceUpVitDen ? COL_RED : vitDenIdx > 0 ? COL_GREEN : COL_WHITE,
    { align: 'center' }
  );

  // --- RIGHT CENTER: Discard Pile (top card sprite 32x48) ---
  const discX = 220;
  const discY = centerY - 24;
  surface.text('CHỒNG BỎ', discX + 16, discY - 10, COL_MUTED, { align: 'center' });
  const topDiscard = state.discardPile[state.discardPile.length - 1];
  if (topDiscard) {
    const spr = vitSprites[VIT_CARD_CATALOG[topDiscard].spriteKey];
    if (spr) {
      surface.blit(spr, discX, discY);
    }
    surface.text(
      truncatePixelText(VIT_CARD_CATALOG[topDiscard].shortName, 58, 1),
      discX + 16,
      discY + 52,
      COL_WHITE,
      { align: 'center' }
    );
  } else {
    surface.fillRect(discX, discY, 32, 48, [14, 24, 22, 180]);
    surface.strokeRect(discX, discY, 32, 48, [56, 82, 74, 255], 1);
    surface.text('TRỐNG', discX + 16, discY + 21, COL_MUTED, { align: 'center' });
  }

  // --- MIDDLE CENTER: Mascot / Active Card / Status ---
  if (!opts?.hideCenterMascot) {
    const mascot = vitSprites.duck_mascot_idle;
    if (mascot) {
      surface.blitCentered(mascot, 160, centerY - 2, 1);
    }
    const activeP = state.players[state.currentTurn];
    if (state.ninWindow) {
      surface.fillRect(114, centerY + 24, 92, 14, [38, 12, 54, 240]);
      surface.strokeRect(114, centerY + 24, 92, 14, COL_PURPLE, 1);
      surface.text('CHỜ 5S NÍN!', 160, centerY + 28, COL_GOLD, { align: 'center' });
    } else if (state.pendingLastChance) {
      surface.fillRect(110, centerY + 24, 100, 14, [56, 12, 18, 242]);
      surface.strokeRect(110, centerY + 24, 100, 14, COL_RED, 1);
      surface.text('BÓP CÒ 1/6!', 160, centerY + 28, COL_GOLD, { align: 'center' });
    } else if (activeP) {
      surface.fillRect(112, centerY + 24, 96, 14, [10, 18, 22, 230]);
      surface.strokeRect(112, centerY + 24, 96, 14, COL_GREEN, 1);
      surface.text(
        truncatePixelText(`LƯỢT: ${activeP.name}`, 90, 1),
        160,
        centerY + 28,
        COL_GREEN,
        { align: 'center' }
      );
    }
  }

  if (opts?.bannerText) {
    const bw = 154;
    const bx = Math.floor((NATIVE_W - bw) / 2);
    const by = hasBottomRow ? 56 : 60;
    surface.fillRect(bx, by, bw, 14, [10, 12, 18, 240]);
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
    s.text('SÒNG VỊT NỔ', 160, 18, COL_GOLD, { scale: 2, align: 'center' });
    const modeSub = [
      state.enableExpansion ? 'GÓI MỞ RỘNG: BẬT' : 'CHỈ BẢN CƠ BẢN',
      state.enableLastChance ? 'BÓP CÒ 1/6: BẬT' : 'BÓP CÒ: TẮT',
    ].join(' · ');
    s.text(modeSub, 160, 38, COL_CYAN, { align: 'center' });

    if (vitSprites.duck_mascot_idle) {
      s.blitCentered(vitSprites.duck_mascot_idle, 64, 86 + bob, 1);
    }
    if (vitSprites.card_vit_no) {
      s.blitCentered(vitSprites.card_vit_no, 256, 86 - bob, 1);
    }

    // Player list box in center
    s.drawPanel(96, 52, 128, 92, {
      bg: [12, 14, 24, 232],
      border: COL_GOLD,
      accent: COL_RED,
    });
    s.text(`PHÒNG CHỜ (${state.players.length}/${state.maxPlayers})`, 160, 57, COL_GOLD, {
      align: 'center',
    });

    for (let i = 0; i < state.maxPlayers; i++) {
      const p = state.players[i];
      const ry = 70 + i * 12;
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
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: 120 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `vitno_lobby_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1200,
  };
}

function renderDrawSafeGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const frames: GifFrameInput[] = [];
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 100 : 114;

  for (let f = 0; f < 10; f++) {
    const t = f / 9;
    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: f < 5 ? 'ĐANG RÚT BÀI...' : 'AN TOÀN! KHÔNG NỔ!',
      bannerColor: f < 5 ? COL_GOLD : COL_GREEN,
      tickerAccent: COL_GREEN,
    });
    if (f < 5 && vitSprites.card_back) {
      const cx = Math.round(84 + (t / 0.5) * 76);
      s.blitCentered(vitSprites.card_back, cx, cy, 1);
    } else if (vitSprites.duck_mascot_safe) {
      const bounce = f % 2 === 0 ? -2 : 0;
      s.blitCentered(vitSprites.duck_mascot_safe, 160, cy + bounce, 1);
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: 85 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_safe_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 850,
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
  const cy = hasBot ? 100 : 114;
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 14; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: isNuke ? 'VỊT ĐEN HẠT NHÂN NỔ!' : 'VỊT NỔ PHÁT NỔ!',
      bannerColor: isNuke ? COL_GREEN : COL_RED,
      tickerAccent: COL_RED,
    });
    if (f < 4 && bombSprite) {
      const scale = 1 + f * 0.14;
      s.blitCentered(bombSprite, 160, cy, scale);
    } else if (f < 9) {
      const boomSpr = f < 7 ? vitSprites.vfx_boom_1 : vitSprites.vfx_boom_2;
      if (boomSpr) s.blitCentered(boomSpr, 160, cy, 1.05 + (f - 4) * 0.1);
      if (f === 4 || f === 5) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, isNuke ? [120, 255, 110, 95] : [255, 220, 140, 105]);
      }
      const dx = (f % 2 === 0 ? 1 : -1) * Math.max(1, 9 - f);
      const dy = (f % 2 === 0 ? -1 : 1) * 3;
      s = s.shifted(dx, dy);
    } else {
      if (vitSprites.duck_mascot_boom) {
        s.blitCentered(vitSprites.duck_mascot_boom, 160, cy, 1);
      }
    }
    s.applyCrtScanlines(24);
    frames.push({ surface: s, delayMs: 85 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_boom_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1190,
  };
}

function renderDefuseGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 100 : 114;
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 12; f++) {
    const s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: f < 5 ? 'DẬP NGÒI CỨU NGUY!' : 'GỠ VỊT NỔ THÀNH CÔNG!',
      bannerColor: COL_GREEN,
      tickerAccent: COL_GREEN,
    });
    if (f < 5) {
      if (vitSprites.card_vit_no) s.blitCentered(vitSprites.card_vit_no, 142, cy, 1);
      if (vitSprites.card_dap_ngoi) s.blitCentered(vitSprites.card_dap_ngoi, 178 - f * 4, cy, 1);
    } else if (f < 9) {
      if (vitSprites.vfx_defuse_spark) {
        s.blitCentered(vitSprites.vfx_defuse_spark, 160, cy, 1 + (f - 5) * 0.12);
      }
      if (f === 5) s.fillRect(0, 0, NATIVE_W, NATIVE_H, [120, 255, 170, 75]);
    } else {
      if (vitSprites.duck_mascot_safe) {
        s.blitCentered(vitSprites.duck_mascot_safe, 160, cy, 1);
      }
    }
    s.applyCrtScanlines(22);
    frames.push({ surface: s, delayMs: 85 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_defuse_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1020,
  };
}

function renderNinFlashGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 100 : 114;
  const count = state.lastVisual.ninCount ?? 1;
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 10; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText: count % 2 === 1 ? `NÍN! ×${count} — ĐANG CHẶN!` : `NÍN CHỒNG ×${count} — TIẾP TỤC!`,
      bannerColor: COL_PURPLE,
      tickerAccent: COL_PURPLE,
    });
    if (vitSprites.vfx_nin_stamp) {
      const stampScale = f < 3 ? 1.45 - f * 0.15 : 1.0 + (f % 2 === 0 ? 0.05 : 0);
      s.blitCentered(vitSprites.vfx_nin_stamp, 160, cy, stampScale);
    }
    if (f < 2) {
      s.fillRect(0, 0, NATIVE_W, NATIVE_H, [204, 82, 255, 80]);
      s = s.shifted(f === 0 ? -4 : 4, f === 0 ? -2 : 2);
    }
    s.applyCrtScanlines(24);
    frames.push({ surface: s, delayMs: 80 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_nin_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 800,
  };
}

function renderLastChanceGif(
  vitSprites: SpriteLibrary,
  sharedSprites: SpriteLibrary,
  state: VitNoState
): RenderedVitMedia {
  const survived = state.lastVisual.kind === 'last_chance_win';
  const hasBot = state.players.length > 3;
  const cy = hasBot ? 100 : 114;
  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 16; f++) {
    let s = buildBaseTableFrame(vitSprites, sharedSprites, state, {
      hideCenterMascot: true,
      bannerText:
        f < 10
          ? 'BÓP CÒ LIỀU MẠNG (1/6)...'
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
    s.applyCrtScanlines(24);
    frames.push({ surface: s, delayMs: 80 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `vitno_lc_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1280,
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
    s.applyCrtScanlines(20);
    frames.push({ surface: s, delayMs: 120 });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `vitno_win_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 1200,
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
  s.applyCrtScanlines(22);
  const upscaled = s.upscaleNearest(OUTPUT_SCALE);
  return {
    buffer: upscaled.toPngBuffer(),
    filename: `vitno_board_${state.matchId}_${state.lastVisual.seq}.png`,
    isAnimated: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    durationMs: 0,
  };
}

/**
 * Renders the player's private ephemeral hand as crisp 2x pixel cards (64x96 each, neat rows of up to 6).
 * Respects `blinded` (Mù Tạm Thời) by showing `card_blind` for every slot!
 */
export function renderVitHandStripPng(
  hand: VitCardId[],
  blinded: boolean,
  playerName: string
): RenderedVitMedia {
  const vitSprites = loadVitNoSprites();
  const cols = Math.min(6, Math.max(1, hand.length));
  const rows = Math.max(1, Math.ceil(hand.length / 6));
  const cellW = 36;
  const cellH = 60;
  const padX = 10;
  const headerH = 22;
  const natW = Math.max(236, padX * 2 + cols * cellW);
  const natH = headerH + rows * cellH + 10;

  const s = new PixelSurface(natW, natH, [12, 16, 22, 255]);
  s.strokeRect(0, 0, natW, natH, blinded ? COL_PURPLE : COL_GOLD, 1);
  s.fillRect(1, 1, natW - 2, 18, [18, 22, 32, 255]);
  const title = blinded
    ? `BÀI BỊ MÙ! (${hand.length} LÁ) — CHỈ ĐÁNH MÙ HOẶC RÚT`
    : `BÀI TRÊN TAY ${playerName.toUpperCase()} (${hand.length} LÁ)`;
  s.text(truncatePixelText(title, natW - 12, 1), natW / 2, 6, blinded ? COL_PURPLE : COL_GOLD, {
    align: 'center',
  });

  if (hand.length === 0) {
    s.text('KHÔNG CÒN LÁ BÀI NÀO!', natW / 2, headerH + 24, COL_MUTED, { align: 'center' });
  } else {
    hand.forEach((cardId, idx) => {
      const col = idx % 6;
      const row = Math.floor(idx / 6);
      const cx = padX + col * cellW + 2;
      const cy = headerH + row * cellH + 9;
      s.text(`#${idx + 1}`, cx + 16, cy - 8, COL_MUTED, { align: 'center', shadow: false });
      const spr = blinded
        ? vitSprites.card_blind
        : vitSprites[VIT_CARD_CATALOG[cardId].spriteKey];
      if (spr) s.blit(spr, cx, cy);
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
  };
}

/**
 * Renders 1..3 cards clearly for private `Soi 3 Lá`, `Xếp 3 Lá`, or stolen-card reveal!
 */
export function renderVitCardsPreviewPng(cards: VitCardId[], heading: string): RenderedVitMedia {
  const vitSprites = loadVitNoSprites();
  const count = Math.max(1, cards.length);
  const natW = Math.max(180, 24 + count * 48);
  const natH = 92;
  const s = new PixelSurface(natW, natH, [12, 16, 22, 255]);
  s.strokeRect(0, 0, natW, natH, COL_GOLD, 1);
  s.fillRect(1, 1, natW - 2, 18, [20, 26, 36, 255]);
  s.text(truncatePixelText(heading, natW - 12, 1), natW / 2, 6, COL_GOLD, { align: 'center' });

  const totalW = count * 44 - 12;
  const startX = Math.floor((natW - totalW) / 2);
  cards.forEach((cid, i) => {
    const x = startX + i * 44;
    const tag = i === 0 ? '#1 ĐỈNH' : `#${i + 1}`;
    s.text(tag, x + 16, 23, i === 0 ? COL_RED : COL_CYAN, { align: 'center' });
    const spr = vitSprites[VIT_CARD_CATALOG[cid].spriteKey];
    if (spr) s.blit(spr, x, 33);
  });

  const out = s.upscaleNearest(2);
  return {
    buffer: out.toPngBuffer(),
    filename: `vitno_peek_${Date.now()}.png`,
    isAnimated: false,
    width: out.width,
    height: out.height,
    durationMs: 0,
  };
}
