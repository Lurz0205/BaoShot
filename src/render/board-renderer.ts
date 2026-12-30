import {
  ITEM_CATALOG,
  type GameState,
  type PlayerSeat,
  type PrivateIntel,
} from '../game/types';
import { getReadyCount, getRemainingCounts } from '../game/engine';
import type { PlayerLedgerEntry } from '../game/economy';
import { truncatePixelText, type RGBA } from './pixel-font';
import {
  PixelSurface,
  encodeAnimatedGif,
  loadSpriteLibrary,
  type GifFrameInput,
  type SpriteLibrary,
} from './surface';

// Native retro 16:9 pixel canvas (upscaled 2x nearest-neighbor -> 640x360 crisp output)
const NATIVE_W = 320;
const NATIVE_H = 180;
const OUTPUT_SCALE = 2;

// 13.3 FPS (75ms/frame) & 12.5 FPS (80ms/frame) — strictly >= 12 FPS smooth motion!
const FRAME_MS_ACTION = 75; // 13.33 fps
const FRAME_MS_IDLE = 80; // 12.5 fps

// Play-once vs infinite loop repeat values for gifenc
const GIF_LOOP_FOREVER = 0;
const GIF_PLAY_ONCE = -1;

// Industrial CRT Phosphor Palette
const COL_CRT_GREEN: RGBA = [72, 255, 118, 255];
const COL_CRT_CYAN: RGBA = [72, 226, 255, 255];
const COL_DANGER_RED: RGBA = [255, 62, 82, 255];
const COL_AMBER: RGBA = [255, 194, 58, 255];
const COL_WHITE: RGBA = [238, 242, 248, 255];
const COL_MUTED: RGBA = [148, 160, 174, 255];
const COL_PANEL_DARK: RGBA = [9, 12, 17, 228];
const COL_BORDER_STEEL: RGBA = [68, 78, 92, 255];

export interface RenderedBoardMedia {
  buffer: Buffer;
  filename: string;
  isAnimated: boolean;
  loops: boolean;
  width: number;
  height: number;
  frameCount: number;
  fps: number;
  /** Total playback duration of one cycle in ms (used to lock controls until animation finishes) */
  durationMs: number;
}

function sumFrameDuration(frames: GifFrameInput[]): number {
  return frames.reduce((acc, f) => acc + f.delayMs, 0);
}

function getFighterPortrait(
  sprites: SpriteLibrary,
  state: GameState,
  seat: PlayerSeat,
  overrideHurt = false,
  overrideAim = false
) {
  const player = state.players[seat];
  if (!player || player.hp <= 0) {
    return sprites.skull_dead;
  }
  if (player.isBot) {
    if (overrideHurt) return sprites.dealer_hurt;
    if (overrideAim || state.currentTurn === seat) return sprites.dealer_aim;
    return sprites.dealer_idle;
  }
  return sprites[player.avatarSprite] ?? sprites.player_gas_mask;
}

/**
 * Returns the visual anchor center (cx, cy) of a seat's portrait so blood/muzzle VFX hit the exact target!
 */
function getSeatAnchor(
  state: GameState,
  seat: PlayerSeat
): { cx: number; cy: number; isLeftSide: boolean } {
  if (state.players.length <= 2) {
    return seat === 0
      ? { cx: 52, cy: 64, isLeftSide: true }
      : { cx: 268, cy: 64, isLeftSide: false };
  }
  // 4-corner multiplayer layout
  const coords: Array<{ cx: number; cy: number; isLeftSide: boolean }> = [
    { cx: 24, cy: 48, isLeftSide: true },
    { cx: 296, cy: 48, isLeftSide: false },
    { cx: 24, cy: 118, isLeftSide: true },
    { cx: 296, cy: 118, isLeftSide: false },
  ];
  return coords[seat % 4];
}

function drawFighterHud2P(
  surface: PixelSurface,
  sprites: SpriteLibrary,
  state: GameState,
  seat: PlayerSeat,
  opts?: { hurtSeat?: PlayerSeat; aimSeat?: PlayerSeat }
): void {
  const player = state.players[seat];
  const isLeft = seat === 0;
  const isTurn = state.phase === 'playing' && state.currentTurn === seat;
  const panelX = isLeft ? 5 : 221;
  const panelY = 23;
  const panelW = 94;
  const panelH = 132;

  const borderCol: RGBA =
    opts?.hurtSeat === seat
      ? COL_DANGER_RED
      : isTurn
        ? COL_CRT_GREEN
        : player.wiresCut
          ? COL_DANGER_RED
          : COL_BORDER_STEEL;

  surface.drawPanel(panelX, panelY, panelW, panelH, {
    bg: COL_PANEL_DARK,
    border: borderCol,
    accent: isTurn ? COL_CRT_GREEN : player.wiresCut ? COL_DANGER_RED : undefined,
  });

  const labelName = truncatePixelText(player.name, panelW - 10, 1);
  surface.text(labelName, panelX + panelW / 2, panelY + 5, isTurn ? COL_CRT_GREEN : COL_WHITE, {
    align: 'center',
  });

  // Portrait frame (54x54)
  const portBoxX = panelX + Math.floor((panelW - 54) / 2);
  const portBoxY = panelY + 15;
  surface.fillRect(portBoxX, portBoxY, 54, 54, [15, 19, 26, 255]);
  surface.strokeRect(
    portBoxX,
    portBoxY,
    54,
    54,
    opts?.hurtSeat === seat ? COL_DANGER_RED : [52, 60, 72, 255],
    1
  );

  const portrait = getFighterPortrait(
    sprites,
    state,
    seat,
    opts?.hurtSeat === seat,
    opts?.aimSeat === seat
  );
  if (portrait) {
    surface.blitCentered(portrait, portBoxX + 27, portBoxY + 27, 1);
  }

  if (player.cuffed && sprites.hud_badge_cuffed) {
    surface.blit(sprites.hud_badge_cuffed, portBoxX + 2, portBoxY + 2);
  }
  if (player.jammed && sprites.hud_crt_alert) {
    surface.blit(sprites.hud_crt_alert, portBoxX + 31, portBoxY + 2);
  }

  surface.fillRect(portBoxX + 34, portBoxY + 42, 19, 11, [8, 10, 14, 220]);
  surface.text(`W:${player.roundsWon}`, portBoxX + 43, portBoxY + 44, COL_AMBER, {
    align: 'center',
    shadow: false,
  });

  // Defibrillator HP charges
  const hpY = panelY + 72;
  const maxSlots = Math.max(1, player.maxHp);
  const slotStep = Math.min(16, Math.floor((panelW - 8) / maxSlots));
  const rowW = (maxSlots - 1) * slotStep + 14;
  const hpStartX = panelX + Math.floor((panelW - rowW) / 2);

  for (let i = 0; i < maxSlots; i++) {
    const icon = i < player.hp ? sprites.hud_charge_full : sprites.hud_charge_empty;
    if (icon) {
      surface.blit(icon, hpStartX + i * slotStep, hpY);
    }
  }

  const statusY = panelY + 89;
  if (player.wiresCut && player.hp > 0) {
    surface.text('CẮT DÂY!', panelX + panelW / 2, statusY, COL_DANGER_RED, { align: 'center' });
  } else if (player.cuffed) {
    surface.text('BỊ CÒNG', panelX + panelW / 2, statusY, COL_AMBER, { align: 'center' });
  } else if (player.jammed) {
    surface.text('PHÁ SÓNG', panelX + panelW / 2, statusY, COL_DANGER_RED, { align: 'center' });
  } else if (isTurn) {
    surface.text('> LƯỢT BẮN <', panelX + panelW / 2, statusY, COL_CRT_GREEN, {
      align: 'center',
    });
  } else {
    surface.text('TÚI ĐỒ', panelX + panelW / 2, statusY, COL_MUTED, { align: 'center' });
  }

  // 3x2 Tabletop Item Grid
  const gridStartX = panelX + 7;
  const gridStartY = panelY + 99;
  const cellW = 27;
  const cellH = 15;

  for (let slot = 0; slot < 6; slot++) {
    const col = slot % 3;
    const row = Math.floor(slot / 3);
    const cx = gridStartX + col * cellW;
    const cy = gridStartY + row * cellH;
    surface.fillRect(cx, cy, 24, 13, [16, 20, 27, 230]);
    surface.strokeRect(cx, cy, 24, 13, [44, 52, 64, 255], 1);

    const itemId = player.items[slot];
    if (itemId) {
      const sprite = sprites[ITEM_CATALOG[itemId].spriteKey];
      if (sprite) {
        const scale = Math.min(20 / sprite.width, 11 / sprite.height, 1);
        const w = Math.max(8, Math.round(sprite.width * scale));
        const h = Math.max(8, Math.round(sprite.height * scale));
        surface.blitScaled(
          sprite,
          cx + Math.floor((24 - w) / 2),
          cy + Math.floor((13 - h) / 2),
          w,
          h
        );
      }
    }
  }
}

/**
 * Compact 4-corner tactical HUD card for 3-4 player Multiplayer matches!
 */
function drawFighterHudMulti(
  surface: PixelSurface,
  sprites: SpriteLibrary,
  state: GameState,
  seat: PlayerSeat,
  opts?: { hurtSeat?: PlayerSeat; aimSeat?: PlayerSeat }
): void {
  const player = state.players[seat];
  if (!player) return;

  const isLeft = seat === 0 || seat === 2;
  const isTop = seat === 0 || seat === 1;
  const panelX = isLeft ? 4 : 216;
  const panelY = isTop ? 23 : 91;
  const panelW = 100;
  const panelH = 64;

  const isDead = player.hp <= 0;
  const isTurn = !isDead && state.phase === 'playing' && state.currentTurn === seat;

  const borderCol: RGBA =
    opts?.hurtSeat === seat
      ? COL_DANGER_RED
      : isDead
        ? [70, 32, 38, 255]
        : isTurn
          ? COL_CRT_GREEN
          : COL_BORDER_STEEL;

  surface.drawPanel(panelX, panelY, panelW, panelH, {
    bg: isDead ? [14, 9, 12, 232] : COL_PANEL_DARK,
    border: borderCol,
    accent: isTurn ? COL_CRT_GREEN : opts?.hurtSeat === seat ? COL_DANGER_RED : undefined,
  });

  // Mini portrait (30x30) on outer edge
  const portX = isLeft ? panelX + 4 : panelX + panelW - 34;
  const portY = panelY + 4;
  surface.fillRect(portX, portY, 30, 30, [15, 19, 26, 255]);
  surface.strokeRect(portX, portY, 30, 30, isDead ? COL_DANGER_RED : [52, 60, 72, 255], 1);

  const portrait = getFighterPortrait(
    sprites,
    state,
    seat,
    opts?.hurtSeat === seat,
    opts?.aimSeat === seat
  );
  if (portrait) {
    surface.blitCentered(portrait, portX + 15, portY + 15, 0.56);
  }

  // Name & HP on inner side
  const infoX = isLeft ? panelX + 38 : panelX + 5;
  const infoW = panelW - 43;
  const nameStr = truncatePixelText(player.name, infoW, 1);
  surface.text(nameStr, infoX, panelY + 5, isDead ? COL_MUTED : isTurn ? COL_CRT_GREEN : COL_WHITE);

  if (isDead) {
    surface.text('BỊ LOẠI', infoX, panelY + 17, COL_DANGER_RED);
  } else {
    // Compact HP pips (scaled down slightly if > 4)
    const maxSlots = Math.max(1, player.maxHp);
    const step = Math.min(13, Math.floor(infoW / maxSlots));
    for (let i = 0; i < maxSlots; i++) {
      const icon = i < player.hp ? sprites.hud_charge_full : sprites.hud_charge_empty;
      if (icon) {
        surface.blitScaled(icon, infoX + i * step, panelY + 16, 11, 10);
      }
    }
    const tag = player.cuffed
      ? 'BỊ CÒNG'
      : player.jammed
        ? 'PHÁ SÓNG'
        : isTurn
          ? '> LƯỢT! <'
          : `W:${player.roundsWon} · ĐỒ:${player.items.length}`;
    surface.text(
      truncatePixelText(tag, infoW, 1),
      infoX,
      panelY + 29,
      isTurn ? COL_CRT_GREEN : player.cuffed ? COL_AMBER : COL_MUTED
    );
  }

  // Bottom mini item icons strip (up to 6 items in 1 neat row)
  const itemRowY = panelY + 42;
  for (let slot = 0; slot < 6; slot++) {
    const cx = panelX + 4 + slot * 15;
    surface.fillRect(cx, itemRowY, 14, 17, [16, 20, 27, 230]);
    surface.strokeRect(cx, itemRowY, 14, 17, [40, 48, 60, 255], 1);
    const itemId = player.items[slot];
    if (itemId && !isDead) {
      const sprite = sprites[ITEM_CATALOG[itemId].spriteKey];
      if (sprite) {
        const scale = Math.min(12 / sprite.width, 13 / sprite.height, 1);
        const w = Math.max(6, Math.round(sprite.width * scale));
        const h = Math.max(6, Math.round(sprite.height * scale));
        surface.blitScaled(
          sprite,
          cx + Math.floor((14 - w) / 2),
          itemRowY + Math.floor((17 - h) / 2),
          w,
          h
        );
      }
    }
  }
}

function drawTopHeader(surface: PixelSurface, state: GameState, suddenDeath: boolean): void {
  surface.fillRect(0, 0, NATIVE_W, 19, [7, 10, 14, 238]);
  surface.fillRect(0, 19, NATIVE_W, 1, suddenDeath ? COL_DANGER_RED : COL_CRT_GREEN);

  const roundLabel =
    state.maxRounds === 1
      ? 'ĐẤU 1 HIỆP'
      : suddenDeath
        ? `H${state.round}/${state.maxRounds} SINH TỬ!`
        : `HIỆP ${state.round}/${state.maxRounds}`;
  surface.text(roundLabel, 6, 6, suddenDeath ? COL_DANGER_RED : COL_AMBER);

  const rem = getRemainingCounts(state);
  const rackText = `${state.rackLiveTotal} ĐỎ / ${state.rackBlankTotal} XANH (CÒN ${rem.total})`;
  surface.text(rackText, 162, 6, COL_WHITE, { align: 'center' });

  const rightTag =
    state.betAmount > 0
      ? `HŨ ${state.betAmount * state.players.length}`
      : state.mode === 'multi'
        ? `${state.players.length}P MULTI`
        : state.mode === 'dealer'
          ? 'CHỦ SÒNG'
          : '1V1 PVP';
  surface.text(
    rightTag,
    NATIVE_W - 6,
    6,
    state.betAmount > 0 ? COL_AMBER : COL_CRT_CYAN,
    { align: 'right' }
  );
}

function drawBottomTicker(surface: PixelSurface, text: string, accent: RGBA = COL_CRT_GREEN): void {
  surface.fillRect(0, 159, NATIVE_W, 21, [7, 10, 14, 242]);
  surface.fillRect(0, 158, NATIVE_W, 1, accent);
  const clean = truncatePixelText(text, NATIVE_W - 14, 1);
  surface.text(clean, NATIVE_W / 2, 166, COL_WHITE, { align: 'center' });
}

function drawCenterAmmoStrip(
  surface: PixelSurface,
  sprites: SpriteLibrary,
  state: GameState
): void {
  const isMulti = state.players.length >= 3;
  const boxX = isMulti ? 108 : 104;
  const boxY = 123;
  const boxW = isMulti ? 104 : 112;
  const boxH = 31;
  surface.drawPanel(boxX, boxY, boxW, boxH, {
    bg: [8, 11, 16, 220],
    border: [58, 68, 82, 255],
  });

  const remCount = state.chamber.length;
  const spentCount = state.spentShells.length;
  const totalSlots = Math.min(8, remCount + spentCount);
  const step = Math.min(12, Math.floor((boxW - 10) / Math.max(1, totalSlots)));
  const startX = boxX + Math.floor((boxW - (totalSlots - 1) * step - 10) / 2);

  for (let i = 0; i < totalSlots; i++) {
    const sx = startX + i * step;
    if (i < remCount) {
      surface.blitScaled(sprites.shell_unknown, sx, boxY + 5, 10, 22);
    } else {
      const spentType = state.spentShells[i - remCount];
      const spentSpr = spentType === 'live' ? sprites.shell_live : sprites.shell_blank;
      surface.blitScaled(spentSpr, sx + 1, boxY + 13, 8, 14);
      surface.fillRect(sx, boxY + 19, 10, 2, [12, 14, 18, 220]);
    }
  }
}

function buildBaseCombatFrame(
  sprites: SpriteLibrary,
  state: GameState,
  opts?: {
    hurtSeat?: PlayerSeat;
    aimSeat?: PlayerSeat;
    gunSpriteKey?: string;
    gunOffsetX?: number;
    gunOffsetY?: number;
    hideGun?: boolean;
    hideAmmoStrip?: boolean;
    bannerText?: string;
    bannerColor?: RGBA;
    tickerText?: string;
    tickerAccent?: RGBA;
  }
): PixelSurface {
  const suddenDeath =
    (state.round >= 3 || state.maxRounds === 1) &&
    state.players.some((p) => p.wiresCut);

  const surface = new PixelSurface(NATIVE_W, NATIVE_H);
  const bg = suddenDeath ? sprites.bg_table_sudden_death : sprites.bg_table_normal;
  if (bg) surface.blit(bg, 0, 0);

  drawTopHeader(surface, state, suddenDeath);

  if (state.players.length <= 2) {
    drawFighterHud2P(surface, sprites, state, 0, {
      hurtSeat: opts?.hurtSeat,
      aimSeat: opts?.aimSeat,
    });
    drawFighterHud2P(surface, sprites, state, 1, {
      hurtSeat: opts?.hurtSeat,
      aimSeat: opts?.aimSeat,
    });
  } else {
    for (let s = 0; s < state.players.length; s++) {
      drawFighterHudMulti(surface, sprites, state, s, {
        hurtSeat: opts?.hurtSeat,
        aimSeat: opts?.aimSeat,
      });
    }
  }

  if (!opts?.hideGun) {
    const defaultGunKey = (() => {
      const pointingLeft = state.currentTurn === 1 || state.currentTurn === 3;
      if (state.barrelSawed) {
        return pointingLeft ? 'shotgun_sawed_left' : 'shotgun_sawed';
      }
      return pointingLeft ? 'shotgun_idle_left' : 'shotgun_idle';
    })();

    const gunSprite = sprites[opts?.gunSpriteKey ?? defaultGunKey] ?? sprites.shotgun_idle;
    const gunCx = 160 + (opts?.gunOffsetX ?? 0);
    const gunCy = 78 + (opts?.gunOffsetY ?? 0);
    surface.blitCentered(gunSprite, gunCx, gunCy, state.players.length >= 3 ? 0.92 : 1);

    if (state.barrelSawed && sprites.hud_badge_double_dmg) {
      surface.blitCentered(sprites.hud_badge_double_dmg, 160, 42, 1);
      surface.text('X2 SÁT THƯƠNG!', 160, 54, COL_DANGER_RED, { align: 'center' });
    }
  }

  if (opts?.bannerText) {
    const bw = state.players.length >= 3 ? 104 : 116;
    const bx = Math.floor((NATIVE_W - bw) / 2);
    surface.fillRect(bx, 26, bw, 15, [8, 10, 14, 232]);
    surface.strokeRect(bx, 26, bw, 15, opts.bannerColor ?? COL_AMBER, 1);
    surface.text(truncatePixelText(opts.bannerText, bw - 6, 1), 160, 30, opts.bannerColor ?? COL_AMBER, {
      align: 'center',
    });
  }

  if (!opts?.hideAmmoStrip) {
    drawCenterAmmoStrip(surface, sprites, state);
  }

  const lastFeed =
    opts?.tickerText ??
    state.feed[state.feed.length - 1] ??
    'CHỌN MỤC TIÊU HOẶC DÙNG ĐỒ TRÊN BÀN.';
  drawBottomTicker(
    surface,
    lastFeed,
    opts?.tickerAccent ?? (suddenDeath ? COL_DANGER_RED : COL_CRT_GREEN)
  );

  return surface;
}

/**
 * 12.5 FPS Pre-Game Ready Lobby GIF (LOOPS FOREVER: repeat = 0)!
 * Supports both 2-player (Solo/PvP) and 3-4 player Multiplayer lobbies!
 */
function renderLobbyGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const frames: GifFrameInput[] = [];
  const totalFrames = 14;
  const readyCount = getReadyCount(state);
  const maxP = state.maxPlayers;
  const isMulti = state.mode === 'multi' && maxP >= 3;

  for (let f = 0; f < totalFrames; f++) {
    const surface = new PixelSurface(NATIVE_W, NATIVE_H);
    surface.blit(sprites.bg_lobby, 0, 0);

    const sweepY = Math.floor((f / totalFrames) * (NATIVE_H - 44)) + 24;
    surface.fillRect(0, sweepY, NATIVE_W, 3, [72, 255, 118, 22]);

    const pulse = f % 6 < 3;

    // Top bar
    surface.fillRect(0, 0, NATIVE_W, 22, [7, 10, 14, 238]);
    surface.fillRect(0, 22, NATIVE_W, 1, pulse ? COL_CRT_GREEN : COL_AMBER);
    const titleLeft =
      state.betAmount > 0
        ? `CÒ QUAY · CƯỢC ${state.betAmount}`
        : state.maxRounds === 1
          ? 'CÒ QUAY · ĐẤU 1 HIỆP'
          : 'CÒ QUAY SHOTGUN';
    surface.text(titleLeft, 8, 7, COL_CRT_GREEN);
    surface.text(
      `SẴN SÀNG: ${readyCount}/${maxP}`,
      NATIVE_W - 8,
      7,
      readyCount >= maxP ? COL_CRT_GREEN : COL_WHITE,
      { align: 'right' }
    );

    if (isMulti) {
      // 2x2 Multiplayer Lobby Grid
      const positions = [
        { x: 10, y: 28 },
        { x: 164, y: 28 },
        { x: 10, y: 92 },
        { x: 164, y: 92 },
      ];
      for (let i = 0; i < state.players.length; i++) {
        const p = state.players[i];
        const pos = positions[i];
        const cardW = 146;
        const cardH = 58;
        surface.drawPanel(pos.x, pos.y, cardW, cardH, {
          bg: [10, 14, 20, 232],
          border: p.ready ? COL_CRT_GREEN : p.id ? COL_AMBER : COL_BORDER_STEEL,
          accent: p.ready ? COL_CRT_GREEN : undefined,
        });
        const av = p.id
          ? sprites[p.avatarSprite] ?? sprites.player_gas_mask
          : sprites.cuffed_silhouette;
        surface.blitCentered(av, pos.x + 25, pos.y + 29, 0.78);
        surface.text(`GHẾ ${i + 1}`, pos.x + 52, pos.y + 8, COL_MUTED);
        surface.text(
          truncatePixelText(p.id ? p.name : 'GHẾ TRỐNG', 86, 1),
          pos.x + 52,
          pos.y + 21,
          p.id ? COL_WHITE : COL_MUTED
        );
        surface.fillRect(pos.x + 52, pos.y + 36, 84, 15, p.ready ? [16, 48, 26, 240] : [36, 24, 10, 230]);
        surface.strokeRect(pos.x + 52, pos.y + 36, 84, 15, p.ready ? COL_CRT_GREEN : COL_AMBER, 1);
        surface.text(
          p.ready ? 'ĐÃ SẴN SÀNG' : 'ĐANG CHỜ',
          pos.x + 94,
          pos.y + 40,
          p.ready ? COL_CRT_GREEN : COL_AMBER,
          { align: 'center' }
        );
      }
    } else {
      const p0 = state.players[0];
      const p1 = state.players[1];

      // Seat 1 Card (Left)
      surface.drawPanel(8, 32, 95, 114, {
        border: p0.ready ? COL_CRT_GREEN : COL_AMBER,
      });
      surface.text('NGƯỜI CHƠI 1', 55, 38, COL_MUTED, { align: 'center' });
      surface.blitCentered(sprites.player_gas_mask, 55, 74, 1);
      surface.text(truncatePixelText(p0.name, 84, 1), 55, 108, COL_WHITE, { align: 'center' });
      surface.fillRect(14, 122, 83, 16, p0.ready ? [16, 48, 26, 240] : [36, 24, 10, 230]);
      surface.strokeRect(14, 122, 83, 16, p0.ready ? COL_CRT_GREEN : COL_AMBER, 1);
      surface.text(
        p0.ready ? 'ĐÃ SẴN SÀNG' : 'CHƯA SẴN SÀNG',
        55,
        126,
        p0.ready ? COL_CRT_GREEN : COL_AMBER,
        { align: 'center' }
      );

      // Seat 2 Card (Right)
      surface.drawPanel(217, 32, 95, 114, {
        border: p1.ready ? COL_CRT_GREEN : pulse ? COL_AMBER : COL_BORDER_STEEL,
      });
      surface.text(p1.isBot ? 'CHỦ SÒNG AI' : 'NGƯỜI CHƠI 2', 264, 38, COL_MUTED, {
        align: 'center',
      });
      surface.blitCentered(
        p1.isBot
          ? sprites.dealer_idle
          : p1.id
            ? sprites.player_rebel
            : sprites.cuffed_silhouette,
        264,
        74,
        1
      );
      surface.text(
        truncatePixelText(p1.id ? p1.name : 'GHẾ TRỐNG', 84, 1),
        264,
        108,
        p1.id ? COL_WHITE : COL_MUTED,
        { align: 'center' }
      );
      surface.fillRect(223, 122, 83, 16, p1.ready ? [16, 48, 26, 240] : [36, 24, 10, 230]);
      surface.strokeRect(223, 122, 83, 16, p1.ready ? COL_CRT_GREEN : COL_AMBER, 1);
      surface.text(
        p1.ready ? 'ĐÃ SẴN SÀNG' : p1.id ? 'CHƯA SẴN SÀNG' : 'ĐANG CHỜ',
        264,
        126,
        p1.ready ? COL_CRT_GREEN : COL_AMBER,
        { align: 'center' }
      );

      const bobY = Math.round(Math.sin((f / totalFrames) * Math.PI * 2) * 2);
      surface.text('VS', 160, 42, COL_DANGER_RED, { scale: 2, align: 'center' });
      surface.blitCentered(sprites.shotgun_idle, 160, 82 + bobY, 1);

      surface.drawPanel(114, 108, 92, 24, {
        bg: [10, 14, 20, 235],
        border: readyCount === 2 ? COL_CRT_GREEN : COL_AMBER,
      });
      surface.text(`SẴN SÀNG ${readyCount}/2`, 160, 116, readyCount === 2 ? COL_CRT_GREEN : COL_AMBER, {
        align: 'center',
      });

      const subTag =
        state.betAmount > 0
          ? `HŨ CƯỢC: ${state.betAmount * 2}`
          : state.enablePenalty
            ? 'HÌNH PHẠT: BẬT'
            : `${state.maxRounds} HIỆP`;
      surface.text(subTag, 160, 138, state.betAmount > 0 ? COL_AMBER : COL_MUTED, {
        align: 'center',
      });
    }

    drawBottomTicker(
      surface,
      isMulti
        ? 'BẤM [SẴN SÀNG] - ĐỦ 2+ NGƯỜI LÀ KHAI HỎA!'
        : 'BẤM [NHẬP TÊN & SẴN SÀNG] - ĐỦ 2/2 TỰ KHAI HỎA!',
      pulse ? COL_CRT_GREEN : COL_AMBER
    );
    surface.applyCrtScanlines(28);
    frames.push({ surface, delayMs: FRAME_MS_IDLE });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `lobby_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    loops: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_IDLE),
    durationMs: sumFrameDuration(frames),
  };
}

/**
 * Shared 3-stage Shell Reload & Shuffle frame builder (used by both Reload Rack and Round Clear!).
 */
function appendShellShuffleFrames(
  frames: GifFrameInput[],
  sprites: SpriteLibrary,
  state: GameState,
  headerTitle = 'NẠP BĂNG ĐẠN MỚI'
): void {
  const totalShells = Math.max(2, state.rackLiveTotal + state.rackBlankTotal);
  const liveCount = state.rackLiveTotal;
  const blankCount = state.rackBlankTotal;

  const trayX = 64;
  const trayY = 30;
  const trayW = 192;
  const trayH = 116;

  const maxStep = 22;
  const step = Math.min(maxStep, Math.floor((trayW - 24) / totalShells));
  const rowW = (totalShells - 1) * step + 16;
  const baseShellX = trayX + Math.floor((trayW - rowW) / 2);
  const baseShellY = trayY + 52;

  // Stage 1: Drop & showcase every red/blue shell clearly (10 frames)
  for (let f = 0; f < 10; f++) {
    const s = buildBaseCombatFrame(sprites, state, {
      hideGun: true,
      hideAmmoStrip: true,
      tickerText: `NẠP BĂNG MỚI: ${liveCount} ĐẠN ĐỎ (THẬT) - ${blankCount} ĐẠN XANH (GIẢ)`,
      tickerAccent: COL_AMBER,
    });

    s.fillRect(0, 20, NATIVE_W, 138, [4, 6, 10, 125]);
    s.drawPanel(trayX, trayY, trayW, trayH, {
      bg: [10, 14, 20, 245],
      border: COL_AMBER,
      accent: COL_CRT_GREEN,
    });

    s.text(headerTitle, 160, trayY + 8, COL_AMBER, { align: 'center' });
    s.text(`ĐẠN ĐỎ: ${liveCount}`, 114, trayY + 22, COL_DANGER_RED, { align: 'center' });
    s.text('|', 160, trayY + 22, COL_MUTED, { align: 'center' });
    s.text(`ĐẠN XANH: ${blankCount}`, 206, trayY + 22, COL_CRT_CYAN, { align: 'center' });
    s.fillRect(trayX + 12, trayY + 34, trayW - 24, 1, [48, 58, 74, 255]);

    for (let i = 0; i < totalShells; i++) {
      const isLive = i < liveCount;
      const appearFrame = Math.floor((i / totalShells) * 5);
      if (f < appearFrame) continue;
      const dropProgress = Math.min(1, (f - appearFrame + 1) / 3);
      const dropOffsetY = Math.round((1 - dropProgress) * -20);
      const bounceY = dropProgress === 1 && f === appearFrame + 2 ? 2 : 0;
      const sx = baseShellX + i * step;
      const sy = baseShellY + dropOffsetY + bounceY;

      s.blit(isLive ? sprites.shell_live : sprites.shell_blank, sx, sy);
    }

    s.text('GHI NHỚ SỐ ĐẠN TRƯỚC KHI XÁO!', 160, trayY + 98, COL_WHITE, {
      align: 'center',
    });

    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Stage 2: Smooth physical shuffle + sweeping neon laser flipping shells to '?' (10 frames)
  for (let i = 0; i < 10; i++) {
    const progress = i / 9;
    const s = buildBaseCombatFrame(sprites, state, {
      hideGun: true,
      hideAmmoStrip: true,
      tickerText: 'ĐANG XÁO TRỘN NGẪU NHIÊN VÀO BUỒNG ĐẠN...',
      tickerAccent: COL_CRT_GREEN,
    });

    s.fillRect(0, 20, NATIVE_W, 138, [4, 6, 10, 125]);
    s.drawPanel(trayX, trayY, trayW, trayH, {
      bg: [10, 14, 20, 245],
      border: COL_CRT_GREEN,
      accent: COL_CRT_GREEN,
    });

    s.text('ĐANG XÁO NGẪU NHIÊN...', 160, trayY + 8, COL_CRT_GREEN, { align: 'center' });
    s.text(`${liveCount} ĐỎ  +  ${blankCount} XANH  ->  ???`, 160, trayY + 22, COL_WHITE, {
      align: 'center',
    });
    s.fillRect(trayX + 12, trayY + 34, trayW - 24, 1, [48, 58, 74, 255]);

    const scanX = trayX + 14 + Math.round(progress * (trayW - 28));

    for (let idx = 0; idx < totalShells; idx++) {
      const isLive = idx < liveCount;
      const angle = progress * Math.PI * 2.5 + idx * 1.1;
      const ampX = Math.round(Math.sin(progress * Math.PI) * 14);
      const ampY = Math.round(Math.sin(progress * Math.PI) * 8);
      const sx = baseShellX + idx * step + Math.round(Math.sin(angle) * ampX);
      const sy = baseShellY + Math.round(Math.cos(angle) * ampY);

      const flippedToUnknown = sx + 8 <= scanX || progress >= 0.78;
      const spr = flippedToUnknown
        ? sprites.shell_unknown
        : isLive
          ? sprites.shell_live
          : sprites.shell_blank;
      s.blit(spr, sx, sy);
    }

    if (progress < 0.85) {
      s.fillRect(scanX - 1, trayY + 38, 3, 54, [72, 255, 118, 170]);
      s.fillRect(scanX, trayY + 38, 1, 54, [220, 255, 230, 240]);
    }

    const barW = trayW - 40;
    const fillW = Math.round(barW * progress);
    s.fillRect(trayX + 20, trayY + 100, barW, 6, [22, 28, 36, 255]);
    s.fillRect(trayX + 20, trayY + 100, fillW, 6, COL_CRT_GREEN);
    s.strokeRect(trayX + 20, trayY + 100, barW, 6, COL_BORDER_STEEL, 1);

    s.applyCrtScanlines(26);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Stage 3: Pump-action shotgun kick + clean settled final frame (7 frames)
  const kickOffsets = [0, -7, -4, 4, 2, 0, 0];
  for (let k = 0; k < kickOffsets.length; k++) {
    const isFinal = k === kickOffsets.length - 1;
    const s = buildBaseCombatFrame(sprites, state, {
      gunOffsetX: kickOffsets[k],
      bannerText: isFinal ? undefined : 'KÉO NÒNG - LÊN ĐẠN!',
      bannerColor: COL_AMBER,
      tickerAccent: COL_CRT_GREEN,
    });
    if (k >= 1 && k <= 4 && sprites.vfx_reload_clink) {
      s.blitCentered(sprites.vfx_reload_clink, 160 + kickOffsets[k], 76, 1.15);
    }
    s.applyCrtScanlines(28);
    frames.push({
      surface: s,
      delayMs: FRAME_MS_ACTION,
    });
  }
}

/**
 * 13.3 FPS PLAY-ONCE SHELL RELOAD & SHUFFLE GIF (27 frames @ 75ms, repeat = -1)!
 */
function renderReloadGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const frames: GifFrameInput[] = [];
  appendShellShuffleFrames(frames, sprites, state, 'NẠP BĂNG ĐẠN MỚI');

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `reload_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_ACTION),
    durationMs: sumFrameDuration(frames),
  };
}

/**
 * 13.3 FPS PLAY-ONCE ROUND CLEAR + NEW ROUND RELOAD & SHUFFLE GIF (35 frames @ 75ms, repeat = -1)!
 * Plays a dramatic "KẾT THÚC HIỆP -> SANG HIỆP MỚI + PHÁT ĐỒ" banner followed straight by
 * the full 3-stage red/blue shell reload & shuffle!
 */
function renderRoundClearGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const frames: GifFrameInput[] = [];
  const prevRound = Math.max(1, state.round - 1);
  const winnerName = state.lastVisual.roundWinnerName ?? state.players[0].name;

  // Intro 8 frames (600ms): Round Victory Banner -> Entering New Round!
  for (let f = 0; f < 8; f++) {
    const pulse = f % 4 < 2;
    const s = buildBaseCombatFrame(sprites, state, {
      hideGun: true,
      hideAmmoStrip: true,
      tickerText: `KẾT THÚC HIỆP ${prevRound}! CHUYỂN SANG HIỆP ${state.round}/${state.maxRounds}...`,
      tickerAccent: COL_AMBER,
    });

    s.fillRect(0, 20, NATIVE_W, 138, [4, 6, 10, 155]);
    s.drawPanel(46, 42, 228, 92, {
      bg: [12, 16, 24, 248],
      border: pulse ? COL_AMBER : COL_CRT_GREEN,
      accent: COL_AMBER,
    });

    s.text(`HẾT HIỆP ${prevRound} - SANG HIỆP ${state.round}!`, 160, 52, COL_AMBER, {
      align: 'center',
    });
    s.text(
      truncatePixelText(`${winnerName} ĂN HIỆP ${prevRound}!`, 212, 1),
      160,
      72,
      COL_CRT_GREEN,
      { align: 'center' }
    );
    s.text('HỒI FULL TIM + PHÁT ĐỒ MỚI!', 160, 92, COL_WHITE, {
      align: 'center',
    });
    s.text('CHUẨN BỊ XÁO BĂNG ĐẠN...', 160, 112, COL_CRT_CYAN, {
      align: 'center',
    });

    s.applyCrtScanlines(26);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Followed immediately by the full crystal-clear shell reload & shuffle!
  appendShellShuffleFrames(frames, sprites, state, `HIỆP ${state.round} - NẠP ĐẠN MỚI`);

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `round_${state.round}_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_ACTION),
    durationMs: sumFrameDuration(frames),
  };
}

/**
 * 13.3 FPS PLAY-ONCE LIVE SHOT ANIMATION (22 frames @ 75ms, repeat = -1)!
 * Frames 0-7 = 600ms aiming build-up -> Frame 8 (600ms) = EXACT SYNC with live_shot.ogg!
 * Final frame settles cleanly on the post-shot board!
 */
function renderFireLiveGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const vis = state.lastVisual;
  const targetSeat = vis.targetSeat ?? 1;
  const anchor = getSeatAnchor(state, targetSeat);
  const pointLeft = anchor.isLeftSide;
  const dir = pointLeft ? -1 : 1;
  const dmg = vis.damageDealt ?? 1;
  const dmgBanner = vis.sawed ? `ĐÙNG! -${dmg} TIM (X2!)` : `ĐÙNG! -${dmg} TIM`;

  const aimGun = vis.sawed
    ? pointLeft
      ? 'shotgun_sawed_left'
      : 'shotgun_sawed'
    : pointLeft
      ? 'shotgun_idle_left'
      : 'shotgun_idle';
  const blastGun = pointLeft ? 'shotgun_fire_live_left' : 'shotgun_fire_live';
  const coolGun = pointLeft ? 'shotgun_smoke_cool_left' : 'shotgun_smoke_cool';

  const muzzleX = pointLeft ? 104 : 216;
  const victimCx = anchor.cx;
  const victimCy = anchor.cy;

  const frames: GifFrameInput[] = [];

  // Phase 1: Frames 0..7 (600ms smooth aiming)
  for (let f = 0; f < 8; f++) {
    const glide = Math.round((f / 7) * 8) * dir;
    const tremorY = f >= 5 ? (f % 2 === 0 ? -1 : 1) : 0;
    const s = buildBaseCombatFrame(sprites, state, {
      aimSeat: vis.actorSeat,
      gunSpriteKey: aimGun,
      gunOffsetX: glide,
      gunOffsetY: tremorY,
      bannerText: f < 5 ? 'LÊN NÒNG...' : 'BÓP CÒ!',
      bannerColor: f < 5 ? COL_AMBER : COL_DANGER_RED,
    });
    if (f >= 4 && sprites.vfx_scan_reticle) {
      const retScale = 1.25 - (f - 4) * 0.1;
      s.blitCentered(sprites.vfx_scan_reticle, victimCx, victimCy, retScale);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 2: Frame 8 (600ms EXACT SFX SYNC!) — Ignition spark
  {
    const s = buildBaseCombatFrame(sprites, state, {
      hurtSeat: targetSeat,
      gunSpriteKey: blastGun,
      gunOffsetX: 6 * dir,
      bannerText: 'ĐÙNG!!!',
      bannerColor: COL_DANGER_RED,
      tickerAccent: COL_DANGER_RED,
    });
    s.blitCentered(sprites.vfx_muzzle_1, muzzleX, 75, 1.0);
    s.fillRect(0, 0, NATIVE_W, NATIVE_H, [255, 245, 210, 85]);
    s.applyCrtScanlines(24);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Frames 9..12: Peak Fireball + Decaying Camera Recoil Shake
  const shakes: Array<[number, number, number]> = [
    [-6 * dir, -3, 65],
    [5 * dir, 3, 45],
    [-3 * dir, -2, 28],
    [2 * dir, 1, 14],
  ];
  for (let i = 0; i < shakes.length; i++) {
    const [sx, sy, flashAlpha] = shakes[i];
    let s = buildBaseCombatFrame(sprites, state, {
      hurtSeat: targetSeat,
      gunSpriteKey: blastGun,
      gunOffsetX: (-6 + i * 2) * dir,
      bannerText: dmgBanner,
      bannerColor: COL_DANGER_RED,
      tickerAccent: COL_DANGER_RED,
    });
    if (i < 3) {
      s.blitCentered(sprites.vfx_muzzle_2, muzzleX, 75, 1.15 - i * 0.15);
    }
    if (i >= 1) {
      s.blitCentered(sprites.vfx_blood_hit, victimCx, victimCy, 0.9 + i * 0.08);
    }
    s.fillRect(
      0,
      0,
      NATIVE_W,
      NATIVE_H,
      i === 0 ? [255, 225, 175, flashAlpha] : [255, 35, 55, flashAlpha]
    );
    s = s.shifted(sx, sy);
    s.applyCrtScanlines(24);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Frames 13..18: Parabolic Red Shell Ejection + Floating Damage Text
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const s = buildBaseCombatFrame(sprites, state, {
      hurtSeat: i < 4 ? targetSeat : undefined,
      gunSpriteKey: coolGun,
      gunOffsetX: Math.round((1 - t) * -3 * dir),
      bannerText: dmgBanner,
      bannerColor: COL_DANGER_RED,
      tickerAccent: COL_DANGER_RED,
    });
    if (i < 3) {
      s.blitCentered(sprites.vfx_blood_hit, victimCx, victimCy, 1.0 - i * 0.15);
    }
    const arcX = Math.round(160 - dir * (i * 5));
    const arcY = Math.round(74 - Math.sin(t * Math.PI) * 28 + t * 24);
    s.blitCentered(i < 4 ? sprites.shell_live : sprites.shell_spent, arcX, arcY, 0.9);

    s.text(`-${dmg} TIM!`, victimCx, Math.max(24, Math.round(victimCy - 12 - i * 4)), COL_DANGER_RED, {
      align: 'center',
    });

    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Frames 19..21: Clean settled final state (stops here on play-once!)
  for (let i = 0; i < 3; i++) {
    const s = buildBaseCombatFrame(sprites, state, {
      bannerText: dmgBanner,
      bannerColor: COL_DANGER_RED,
    });
    s.applyCrtScanlines(28);
    frames.push({
      surface: s,
      delayMs: FRAME_MS_ACTION,
    });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `shot_live_${state.matchId}_${vis.seq}.gif`,
    isAnimated: true,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_ACTION),
    durationMs: sumFrameDuration(frames),
  };
}

/**
 * 13.3 FPS PLAY-ONCE BLANK SHOT ANIMATION (18 frames @ 75ms, repeat = -1)!
 */
function renderFireBlankGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const vis = state.lastVisual;
  const targetSeat = vis.targetSeat ?? 1;
  const anchor = getSeatAnchor(state, targetSeat);
  const pointLeft = anchor.isLeftSide;
  const dir = pointLeft ? -1 : 1;
  const banner = 'TẠCH! ĐẠN XANH - ĐỔI LƯỢT';
  const blankGun = pointLeft ? 'shotgun_fire_blank_left' : 'shotgun_fire_blank';
  const aimGun = pointLeft ? 'shotgun_idle_left' : 'shotgun_idle';
  const puffX = pointLeft ? 108 : 212;

  const frames: GifFrameInput[] = [];

  for (let f = 0; f < 8; f++) {
    const glide = Math.round((f / 7) * 7) * dir;
    const tremorY = f >= 5 ? (f % 2 === 0 ? -1 : 1) : 0;
    const s = buildBaseCombatFrame(sprites, state, {
      aimSeat: vis.actorSeat,
      gunSpriteKey: aimGun,
      gunOffsetX: glide,
      gunOffsetY: tremorY,
      bannerText: f < 5 ? 'NHẮM MỤC TIÊU...' : 'BÓP CÒ!',
      bannerColor: COL_AMBER,
    });
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const s = buildBaseCombatFrame(sprites, state, {
      gunSpriteKey: blankGun,
      gunOffsetX: Math.round((i === 0 ? 3 : 6 - i) * dir),
      bannerText: i < 2 ? 'CẠCH...!' : banner,
      bannerColor: COL_CRT_CYAN,
      tickerAccent: COL_CRT_CYAN,
    });
    s.blitCentered(
      sprites.vfx_blank_puff,
      puffX + Math.round(dir * i * 2),
      Math.round(74 - i * 3),
      0.75 + t * 0.4
    );
    if (i >= 1) {
      const st = (i - 1) / 4;
      const arcX = Math.round(160 - dir * (i * 4));
      const arcY = Math.round(76 - Math.sin(st * Math.PI) * 20 + st * 20);
      s.blitCentered(sprites.shell_blank, arcX, arcY, 0.9);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  for (let i = 0; i < 4; i++) {
    const s = buildBaseCombatFrame(sprites, state, {
      bannerText: banner,
      bannerColor: COL_CRT_CYAN,
    });
    s.applyCrtScanlines(28);
    frames.push({
      surface: s,
      delayMs: FRAME_MS_ACTION,
    });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `shot_blank_${state.matchId}_${vis.seq}.gif`,
    isAnimated: true,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_ACTION),
    durationMs: sumFrameDuration(frames),
  };
}

/**
 * 13.3 FPS PLAY-ONCE ITEM USE SPOTLIGHT ANIMATION (16 frames @ 75ms, repeat = -1)!
 */
function renderItemUseGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const vis = state.lastVisual;
  const item = vis.itemUsed ? ITEM_CATALOG[vis.itemUsed] : null;
  const itemSprite = item ? sprites[item.spriteKey] : null;

  const vfxKey = (() => {
    switch (vis.itemUsed) {
      case 'magnifying_glass':
      case 'burner_phone':
        return 'vfx_scan_reticle';
      case 'cigarettes':
      case 'expired_meds':
        return (vis.healDelta ?? 0) < 0 ? 'vfx_blood_hit' : 'vfx_heal_shock';
      case 'inverter':
      case 'jammer':
        return 'vfx_glitch_shatter';
      case 'beer':
        return 'vfx_reload_clink';
      default:
        return 'vfx_muzzle_1';
    }
  })();

  const bannerText = item ? `DÙNG: ${item.shortName}` : 'KÍCH HOẠT ĐỒ';
  const accent =
    vis.itemUsed === 'handsaw' || vis.itemUsed === 'jammer'
      ? COL_DANGER_RED
      : vis.itemUsed === 'cigarettes' || vis.itemUsed === 'magnifying_glass'
        ? COL_CRT_GREEN
        : COL_AMBER;

  const frames: GifFrameInput[] = [];

  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const pulse = 1 + Math.sin(t * Math.PI * 3) * 0.16;
    const s = buildBaseCombatFrame(sprites, state, {
      bannerText,
      bannerColor: accent,
      tickerAccent: accent,
    });

    s.drawPanel(124, 46, 72, 62, {
      bg: [10, 14, 20, 242],
      border: accent,
      accent,
    });
    if (sprites[vfxKey]) {
      s.blitCentered(sprites[vfxKey], 160, 77, pulse);
    }
    if (itemSprite) {
      const zoom = i < 3 ? 1.1 + i * 0.35 : 1.9 + Math.sin(t * Math.PI * 2) * 0.15;
      s.blitCentered(itemSprite, 160, 77, zoom);
    }
    if (vis.itemUsed === 'beer' && vis.ejectedShell) {
      const ej = vis.ejectedShell === 'live' ? sprites.shell_live : sprites.shell_blank;
      const arcY = Math.round(77 - Math.sin(t * Math.PI) * 14);
      s.blitCentered(ej, 204, arcY, 1);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  for (let i = 0; i < 4; i++) {
    const s = buildBaseCombatFrame(sprites, state);
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `item_${state.matchId}_${vis.seq}.gif`,
    isAnimated: true,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_ACTION),
    durationMs: sumFrameDuration(frames),
  };
}

/**
 * 12.5 FPS VICTORY & PENALTY / POT PAYOUT ENDGAME GIF (LOOPS FOREVER: repeat = 0)!
 */
function renderVictoryGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const winnerSeat = state.winnerSeat ?? 0;
  const loserSeat = state.loserSeat ?? (winnerSeat === 0 ? 1 : 0);
  const winner = state.players[winnerSeat] ?? state.players[0];
  const loser = state.players[loserSeat] ?? state.players[1] ?? state.players[0];

  const frames: GifFrameInput[] = [];
  const totalFrames = 14;

  const scoreLine =
    state.players.length > 2
      ? `SỐNG SÓT (${state.players.length}P)`
      : `TỶ SỐ ${state.players[0].roundsWon} - ${state.players[1].roundsWon}`;

  for (let f = 0; f < totalFrames; f++) {
    const surface = new PixelSurface(NATIVE_W, NATIVE_H);
    surface.blit(sprites.bg_execution_victory, 0, 0);

    const pulse = f % 6 < 3;
    const bob = Math.round(Math.sin((f / totalFrames) * Math.PI * 2) * 2);

    surface.fillRect(0, 0, NATIVE_W, 24, [7, 10, 14, 238]);
    surface.fillRect(0, 24, NATIVE_W, 1, pulse ? COL_AMBER : COL_CRT_GREEN);
    surface.text('TRẬN ĐẤU KẾT THÚC - KẺ SỐNG SÓT', NATIVE_W / 2, 8, COL_AMBER, {
      align: 'center',
    });

    surface.drawPanel(10, 34, 140, 76, { border: COL_CRT_GREEN, accent: COL_AMBER });
    surface.blitCentered(sprites.winner_skull, 36, 72 + bob, 1);
    surface.text('CHIẾN THẮNG', 102, 44, COL_CRT_GREEN, { align: 'center' });
    surface.text(truncatePixelText(winner.name, 82, 1), 102, 60, COL_WHITE, { align: 'center' });
    surface.text(scoreLine, 102, 76, COL_AMBER, { align: 'center' });
    if (state.settlement && state.settlement.winnerGain > 0) {
      surface.text(`+${state.settlement.winnerGain} ĐIỂM`, 102, 92, COL_CRT_GREEN, {
        align: 'center',
      });
    }

    surface.drawPanel(170, 34, 140, 76, { border: COL_DANGER_RED, accent: COL_DANGER_RED });
    surface.blitCentered(sprites.skull_dead, 196, 72, 1);
    surface.text('BẠI TRẬN', 260, 44, COL_DANGER_RED, { align: 'center' });
    surface.text(
      truncatePixelText(
        state.players.length > 2 ? `${state.players.length - 1} NGƯỜI THUA` : loser.name,
        82,
        1
      ),
      260,
      60,
      COL_MUTED,
      { align: 'center' }
    );
    surface.text(
      state.betAmount > 0 ? `MẤT -${state.betAmount} ĐIỂM` : 'HẾT ĐIỆN TÍCH',
      260,
      78,
      COL_DANGER_RED,
      { align: 'center' }
    );

    if (state.penalty) {
      surface.drawPanel(14, 116, 292, 38, {
        bg: [22, 10, 14, 236],
        border: pulse ? COL_DANGER_RED : COL_AMBER,
        accent: COL_AMBER,
      });
      surface.blitCentered(sprites.hud_penalty_wheel, 34, 135 + (f % 2), 1);
      surface.text(`HÌNH PHẠT: ${state.penalty.title}`, 56, 123, COL_AMBER);
      surface.text(truncatePixelText(state.penalty.detail, 240, 1), 56, 137, COL_WHITE);
    }

    drawBottomTicker(
      surface,
      `CHÚC MỪNG ${winner.name}! BẤM [TÁI ĐẤU] ĐỂ PHỤC THÙ NGAY.`,
      COL_AMBER
    );
    surface.applyCrtScanlines(28);
    frames.push({ surface, delayMs: FRAME_MS_IDLE });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `victory_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    loops: true,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_IDLE),
    durationMs: sumFrameDuration(frames),
  };
}

export function renderGameBoard(state: GameState): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();

  if (state.phase === 'lobby') {
    return renderLobbyGif(sprites, state);
  }
  if (state.phase === 'finished') {
    return renderVictoryGif(sprites, state);
  }

  switch (state.lastVisual.kind) {
    case 'fire_live':
      return renderFireLiveGif(sprites, state);
    case 'fire_blank':
      return renderFireBlankGif(sprites, state);
    case 'reload':
      return renderReloadGif(sprites, state);
    case 'round_clear':
      return renderRoundClearGif(sprites, state);
    case 'item_use':
      return renderItemUseGif(sprites, state);
    default: {
      const surface = buildBaseCombatFrame(sprites, state);
      surface.applyCrtScanlines(28);
      return {
        buffer: surface.upscaleNearest(OUTPUT_SCALE).toPngBuffer(),
        filename: `board_${state.matchId}_${state.lastVisual.seq}.png`,
        isAnimated: false,
        loops: false,
        width: NATIVE_W * OUTPUT_SCALE,
        height: NATIVE_H * OUTPUT_SCALE,
        frameCount: 1,
        fps: 0,
        durationMs: 0,
      };
    }
  }
}

export function renderPrivateIntelCard(intel: PrivateIntel): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();
  const w = 240;
  const h = 110;
  const surface = new PixelSurface(w, h, [8, 11, 16, 255]);

  const accent: RGBA =
    intel.shellType === 'live'
      ? COL_DANGER_RED
      : intel.shellType === 'blank'
        ? COL_CRT_CYAN
        : COL_CRT_GREEN;

  surface.drawPanel(3, 3, w - 6, h - 6, {
    bg: [12, 16, 23, 255],
    border: accent,
    accent,
  });

  surface.fillRect(4, 4, w - 8, 16, [18, 24, 34, 255]);
  surface.text(intel.title, w / 2, 9, accent, { align: 'center' });

  surface.drawPanel(12, 26, 58, 58, {
    bg: [8, 11, 15, 255],
    border: [55, 66, 80, 255],
  });
  surface.blitCentered(sprites.vfx_scan_reticle, 41, 55, 1);

  if (intel.shellType === 'live') {
    surface.blitCentered(sprites.shell_live, 41, 55, 1.3);
  } else if (intel.shellType === 'blank') {
    surface.blitCentered(sprites.shell_blank, 41, 55, 1.3);
  } else if (intel.kind === 'burner_phone') {
    surface.blitCentered(sprites.item_burner_phone, 41, 55, 1.7);
  } else {
    surface.blitCentered(sprites.item_inverter, 41, 55, 1.7);
  }

  const headline =
    intel.shellType === 'live'
      ? 'ĐẠN ĐỎ (THẬT!)'
      : intel.shellType === 'blank'
        ? 'ĐẠN XANH (GIẢ!)'
        : intel.kind === 'inverter'
          ? 'ĐÃ ĐẢO CỰC ĐẠN!'
          : 'TÍN HIỆU NHIỄU...';

  surface.text(headline, 80, 32, accent, { scale: 1 });

  if (intel.shellPosition) {
    surface.text(
      `VỊ TRÍ: VIÊN THỨ #${intel.shellPosition} / ${intel.totalRemaining}`,
      80,
      48,
      COL_AMBER
    );
  } else {
    surface.text(`CÒN LẠI: ${intel.totalRemaining} VIÊN`, 80, 48, COL_AMBER);
  }

  const tip =
    intel.shellType === 'live'
      ? 'NHẮM ĐỐI THỦ HOẶC CƯA NÒNG!'
      : intel.shellType === 'blank'
        ? 'AN TOÀN - DÙNG ĐẢO CỰC/BIA!'
        : 'NHỚ KỸ TRƯỚC KHI BÓP CÒ!';
  surface.text(truncatePixelText(tip, 150, 1), 80, 64, COL_WHITE);

  surface.fillRect(4, h - 18, w - 8, 14, [15, 20, 28, 255]);
  surface.text('TIN NHẮN ẨN - CHỈ MÌNH BẠN THẤY', w / 2, h - 14, COL_MUTED, {
    align: 'center',
  });

  surface.applyCrtScanlines(28);

  return {
    buffer: surface.upscaleNearest(2).toPngBuffer(),
    filename: `intel_${intel.kind}_${Date.now()}.png`,
    isAnimated: false,
    loops: false,
    width: w * 2,
    height: h * 2,
    frameCount: 1,
    fps: 0,
    durationMs: 0,
  };
}

/**
 * Renders a razor-sharp 640x360 Industrial CRT Pixel Art Top-10 Leaderboard PNG card!
 */
export function renderLeaderboardCard(
  entries: PlayerLedgerEntry[],
  serverName = 'SERVER'
): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();
  const surface = new PixelSurface(NATIVE_W, NATIVE_H, [7, 10, 14, 255]);
  if (sprites.bg_execution_victory) {
    surface.blit(sprites.bg_execution_victory, 0, 0, [110, 118, 130, 255]);
  }
  surface.fillRect(0, 0, NATIVE_W, NATIVE_H, [6, 9, 13, 185]);

  // Header
  surface.fillRect(0, 0, NATIVE_W, 22, [8, 12, 18, 245]);
  surface.fillRect(0, 22, NATIVE_W, 1, COL_AMBER);
  surface.text('BẢNG XẾP HẠNG CÒ QUAY SHOTGUN', 8, 7, COL_AMBER);
  surface.text(truncatePixelText(serverName, 92, 1), NATIVE_W - 8, 7, COL_CRT_CYAN, {
    align: 'right',
  });

  // Table frame
  surface.drawPanel(8, 27, NATIVE_W - 16, 128, {
    bg: [9, 13, 19, 236],
    border: COL_BORDER_STEEL,
    accent: COL_CRT_GREEN,
  });

  // Column labels
  surface.fillRect(10, 29, NATIVE_W - 20, 12, [16, 22, 32, 245]);
  surface.text('#', 16, 32, COL_MUTED);
  surface.text('CAO THỦ', 36, 32, COL_MUTED);
  surface.text('ĐIỂM', 194, 32, COL_AMBER, { align: 'right' });
  surface.text('THẮNG/THUA', 262, 32, COL_CRT_GREEN, { align: 'right' });
  surface.text('CHUỖI', 306, 32, COL_CRT_CYAN, { align: 'right' });

  const top = entries.slice(0, 8);
  if (top.length === 0) {
    surface.text('CHƯA CÓ AI LÊN BẢNG - DÙNG /COQUAY ĐỂ MỞ BÀN!', 160, 84, COL_MUTED, {
      align: 'center',
    });
  } else {
    for (let i = 0; i < top.length; i++) {
      const e = top[i];
      const ry = 44 + i * 13;
      if (i % 2 === 0) {
        surface.fillRect(10, ry - 1, NATIVE_W - 20, 12, [14, 19, 27, 170]);
      }
      const rankCol: RGBA =
        i === 0 ? COL_AMBER : i === 1 ? COL_CRT_CYAN : i === 2 ? COL_CRT_GREEN : COL_WHITE;
      surface.text(`#${i + 1}`, 15, ry + 2, rankCol);
      surface.text(truncatePixelText(e.name, 108, 1), 36, ry + 2, i === 0 ? COL_AMBER : COL_WHITE);
      surface.text(String(e.points), 194, ry + 2, COL_AMBER, { align: 'right' });
      surface.text(`${e.wins}W/${e.losses}L`, 262, ry + 2, COL_CRT_GREEN, { align: 'right' });
      surface.text(`X${e.winStreak}`, 306, ry + 2, COL_CRT_CYAN, {
        align: 'right',
      });
    }
  }

  drawBottomTicker(
    surface,
    'DÙNG /COQUAY DIEMDANH NHẬN +500 ĐIỂM MỖI NGÀY!',
    COL_AMBER
  );
  surface.applyCrtScanlines(26);

  return {
    buffer: surface.upscaleNearest(OUTPUT_SCALE).toPngBuffer(),
    filename: `bxh_${Date.now()}.png`,
    isAnimated: false,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: 1,
    fps: 0,
    durationMs: 0,
  };
}
