import {
  AVATAR_CATALOG,
  ITEM_CATALOG,
  getAvatarMeta,
  type GameState,
  type PlayerSeat,
  type PrivateIntel,
} from '../game/types';
import { getNextAliveSeat, getReadyCount, getRemainingCounts } from '../game/engine';
import {
  RANK_TIERS,
  getRankTierById,
  getRankTierForPoints,
  type PlayerLedgerEntry,
  type RankTier,
} from '../game/economy';
import { truncatePixelText, type RGBA } from './pixel-font';
import {
  PixelSurface,
  encodeAnimatedGif,
  loadSpriteLibrary,
  type GifFrameInput,
  type SpriteLibrary,
} from './surface';

// Taller 16:10 pixel canvas (upscaled 2x nearest-neighbor -> 640x400 crisp output)
const NATIVE_W = 320;
const NATIVE_H = 200;
const OUTPUT_SCALE = 2;

// 20 FPS (50ms/frame) action & 16.7 FPS (60ms/frame) idle — ultra-fluid motion on Discord!
const FRAME_MS_ACTION = 50; // 20 fps
const FRAME_MS_IDLE = 60; // 16.67 fps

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
  /** Exact frame-accurate timestamp (ms from frame 0) where primary SFX hits (muzzle flash, item activation, injection) */
  sfxSyncOffsetMs?: number;
  /** Optional secondary SFX frame timestamp (e.g. shell_drop on reload tray, stolen item activation on Adrenaline) */
  secondarySfxOffsetMs?: number;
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

function blitFullBg(
  surface: PixelSurface,
  bg: SpriteLibrary[string] | undefined,
  tint?: RGBA
): void {
  if (!bg) return;
  // Backgrounds are 320x180; offset y=10 fills the entire visible playfield (y=20..179) cleanly!
  surface.blit(bg, 0, Math.floor((NATIVE_H - bg.height) / 2), tint);
}

function tierColorRgba(tier: RankTier): RGBA {
  return [tier.colorRgb[0], tier.colorRgb[1], tier.colorRgb[2], 255];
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
      ? { cx: 52, cy: 76, isLeftSide: true }
      : { cx: 268, cy: 76, isLeftSide: false };
  }
  // 4-corner multiplayer layout (200px tall canvas)
  const coords: Array<{ cx: number; cy: number; isLeftSide: boolean }> = [
    { cx: 24, cy: 50, isLeftSide: true },
    { cx: 296, cy: 50, isLeftSide: false },
    { cx: 24, cy: 128, isLeftSide: true },
    { cx: 296, cy: 128, isLeftSide: false },
  ];
  return coords[seat % 4];
}

interface ShotgunAim {
  pointLeft: boolean;
  angleRad: number;
  dirX: number;
  dirY: number;
  gunBaseX: number;
  gunBaseY: number;
  gunScale: number;
  muzzleX: number;
  muzzleY: number;
}

const MULTI_SHOTGUN_TILT_RAD = 0.48; // ~27.5 deg diagonal aim straight toward each corner panel

/**
 * Computes exact shotgun orientation, pivot, and muzzle coordinates toward `targetSeat`.
 * - 1v1 (2 players): classic horizontal left/right aim.
 * - Multiplayer (3-4 players): diagonal 4-corner aim matching Seat 0 (TL), Seat 1 (TR), Seat 2 (BL), Seat 3 (BR).
 */
function getShotgunAimForSeat(state: GameState, targetSeat: PlayerSeat): ShotgunAim {
  if (state.players.length <= 2) {
    const pointLeft = targetSeat === 0;
    const dirX = pointLeft ? -1 : 1;
    return {
      pointLeft,
      angleRad: 0,
      dirX,
      dirY: 0,
      gunBaseX: 160,
      gunBaseY: 88,
      gunScale: 1,
      muzzleX: pointLeft ? 104 : 216,
      muzzleY: 85,
    };
  }

  const slot = ((targetSeat % 4) + 4) % 4;
  const pointLeft = slot === 0 || slot === 2;
  const isTop = slot === 0 || slot === 1;
  // Right-facing sprite tilts negative for UP-RIGHT, positive for DOWN-RIGHT.
  // Left-facing sprite (*_left, upright) tilts positive for UP-LEFT, negative for DOWN-LEFT.
  const angleRad = pointLeft
    ? isTop
      ? MULTI_SHOTGUN_TILT_RAD
      : -MULTI_SHOTGUN_TILT_RAD
    : isTop
      ? -MULTI_SHOTGUN_TILT_RAD
      : MULTI_SHOTGUN_TILT_RAD;

  const cos = Math.cos(MULTI_SHOTGUN_TILT_RAD);
  const sin = Math.sin(MULTI_SHOTGUN_TILT_RAD);
  const dirX = pointLeft ? -cos : cos;
  const dirY = isTop ? -sin : sin;
  const gunBaseX = 160;
  const gunBaseY = 92;
  const gunScale = 0.88;
  const muzzleDist = 47;

  return {
    pointLeft,
    angleRad,
    dirX,
    dirY,
    gunBaseX,
    gunBaseY,
    gunScale,
    muzzleX: Math.round(gunBaseX + dirX * muzzleDist),
    muzzleY: Math.round(gunBaseY + dirY * muzzleDist),
  };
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
  const panelH = 151;
  const tier = getRankTierById(player.rankTierId || 1);
  const tierCol = tierColorRgba(tier);

  const borderCol: RGBA =
    opts?.hurtSeat === seat
      ? COL_DANGER_RED
      : isTurn
        ? COL_CRT_GREEN
        : COL_BORDER_STEEL;

  surface.drawPanel(panelX, panelY, panelW, panelH, {
    bg: COL_PANEL_DARK,
    border: borderCol,
    accent: isTurn ? COL_CRT_GREEN : tierCol,
  });

  const labelName = truncatePixelText(player.name, panelW - 10, 1);
  surface.text(labelName, panelX + panelW / 2, panelY + 5, isTurn ? COL_CRT_GREEN : COL_WHITE, {
    align: 'center',
  });

  // Pixel Art Rank Badge + Tier label strip right below name!
  const rankBadge = sprites[tier.spriteKey];
  const rankStripY = panelY + 14;
  if (rankBadge) {
    surface.blitScaled(rankBadge, panelX + 8, rankStripY, 12, 12);
    surface.text(
      truncatePixelText(tier.shortName, panelW - 26, 1),
      panelX + 23,
      rankStripY + 3,
      tierCol
    );
  } else {
    surface.text(tier.shortName, panelX + panelW / 2, rankStripY + 3, tierCol, { align: 'center' });
  }

  // Portrait frame (54x54)
  const portBoxX = panelX + Math.floor((panelW - 54) / 2);
  const portBoxY = panelY + 29;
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
  const hpY = panelY + 86;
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

  const statusY = panelY + 104;
  if (player.cuffed) {
    surface.text('BỊ CÒNG', panelX + panelW / 2, statusY, COL_AMBER, { align: 'center' });
  } else if (player.jammed) {
    surface.text('PHÁ SÓNG', panelX + panelW / 2, statusY, COL_DANGER_RED, { align: 'center' });
  } else if (isTurn) {
    surface.text('> LƯỢT BẮN <', panelX + panelW / 2, statusY, COL_CRT_GREEN, {
      align: 'center',
    });
  } else {
    surface.text('ĐỒ TRÊN BÀN', panelX + panelW / 2, statusY, COL_MUTED, { align: 'center' });
  }

  // 3x2 Tabletop Item Grid
  const gridStartX = panelX + 7;
  const gridStartY = panelY + 115;
  const cellW = 27;
  const cellH = 16;

  for (let slot = 0; slot < 6; slot++) {
    const col = slot % 3;
    const row = Math.floor(slot / 3);
    const cx = gridStartX + col * cellW;
    const cy = gridStartY + row * cellH;
    surface.fillRect(cx, cy, 24, 14, [16, 20, 27, 230]);
    surface.strokeRect(cx, cy, 24, 14, [44, 52, 64, 255], 1);

    const itemId = player.items[slot];
    if (itemId) {
      const sprite = sprites[ITEM_CATALOG[itemId].spriteKey];
      if (sprite) {
        const scale = Math.min(20 / sprite.width, 12 / sprite.height, 1);
        const w = Math.max(8, Math.round(sprite.width * scale));
        const h = Math.max(8, Math.round(sprite.height * scale));
        surface.blitScaled(
          sprite,
          cx + Math.floor((24 - w) / 2),
          cy + Math.floor((14 - h) / 2),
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
  const panelY = isTop ? 23 : 101;
  const panelW = 100;
  const panelH = 73;

  const isDead = player.hp <= 0;
  const isTurn = !isDead && state.phase === 'playing' && state.currentTurn === seat;
  const tier = getRankTierById(player.rankTierId || 1);
  const tierCol = tierColorRgba(tier);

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
    accent: isTurn ? COL_CRT_GREEN : opts?.hurtSeat === seat ? COL_DANGER_RED : tierCol,
  });

  // Mini portrait (32x32) on outer edge
  const portX = isLeft ? panelX + 4 : panelX + panelW - 36;
  const portY = panelY + 4;
  surface.fillRect(portX, portY, 32, 32, [15, 19, 26, 255]);
  surface.strokeRect(portX, portY, 32, 32, isDead ? COL_DANGER_RED : [52, 60, 72, 255], 1);

  const portrait = getFighterPortrait(
    sprites,
    state,
    seat,
    opts?.hurtSeat === seat,
    opts?.aimSeat === seat
  );
  if (portrait) {
    surface.blitCentered(portrait, portX + 16, portY + 16, 0.58);
  }

  // Pixel Rank Badge tucked cleanly on corner of portrait!
  const rankBadge = sprites[tier.spriteKey];
  if (rankBadge && !isDead) {
    surface.blitScaled(rankBadge, portX + 20, portY + 20, 12, 12);
  }

  // Name & HP on inner side
  const infoX = isLeft ? panelX + 40 : panelX + 5;
  const infoW = panelW - 45;
  const nameStr = truncatePixelText(player.name, infoW, 1);
  surface.text(nameStr, infoX, panelY + 5, isDead ? COL_MUTED : isTurn ? COL_CRT_GREEN : COL_WHITE);

  if (isDead) {
    surface.text('BỊ LOẠI', infoX, panelY + 18, COL_DANGER_RED);
  } else {
    // Compact HP pips
    const maxSlots = Math.max(1, player.maxHp);
    const step = Math.min(13, Math.floor(infoW / maxSlots));
    for (let i = 0; i < maxSlots; i++) {
      const icon = i < player.hp ? sprites.hud_charge_full : sprites.hud_charge_empty;
      if (icon) {
        surface.blitScaled(icon, infoX + i * step, panelY + 17, 11, 10);
      }
    }
    const tag = player.cuffed
      ? 'BỊ CÒNG'
      : player.jammed
        ? 'PHÁ SÓNG'
        : isTurn
          ? '> LƯỢT! <'
          : tier.shortName;
    surface.text(
      truncatePixelText(tag, infoW, 1),
      infoX,
      panelY + 31,
      isTurn ? COL_CRT_GREEN : player.cuffed ? COL_AMBER : tierCol
    );
  }

  // Bottom mini item icons strip (up to 6 items in 1 neat row)
  const itemRowY = panelY + 49;
  for (let slot = 0; slot < 6; slot++) {
    const cx = panelX + 4 + slot * 15;
    surface.fillRect(cx, itemRowY, 14, 18, [16, 20, 27, 230]);
    surface.strokeRect(cx, itemRowY, 14, 18, [40, 48, 60, 255], 1);
    const itemId = player.items[slot];
    if (itemId && !isDead) {
      const sprite = sprites[ITEM_CATALOG[itemId].spriteKey];
      if (sprite) {
        const scale = Math.min(12 / sprite.width, 14 / sprite.height, 1);
        const w = Math.max(6, Math.round(sprite.width * scale));
        const h = Math.max(6, Math.round(sprite.height * scale));
        surface.blitScaled(
          sprite,
          cx + Math.floor((14 - w) / 2),
          itemRowY + Math.floor((18 - h) / 2),
          w,
          h
        );
      }
    }
  }
}

function drawTopHeader(surface: PixelSurface, state: GameState): void {
  surface.fillRect(0, 0, NATIVE_W, 19, [7, 10, 14, 238]);
  surface.fillRect(0, 19, NATIVE_W, 1, COL_CRT_GREEN);

  const roundLabel =
    state.maxRounds === 1
      ? 'TRẬN 1 HIỆP'
      : `HIỆP ${state.round}/${state.maxRounds}`;
  surface.text(roundLabel, 6, 6, COL_AMBER);

  const rem = getRemainingCounts(state);
  // Keep Red/Blue counts hidden on HUD so players count shells visually during reload
  const rackText = `BĂNG ĐẠN: CÒN ${rem.total} VIÊN`;
  surface.text(rackText, 160, 6, COL_WHITE, { align: 'center' });

  const rightTag = state.isRanked
    ? `HẠNG +-${state.rankStake}Đ`
    : state.mode === 'multi'
      ? `${state.players.length} NGƯỜI`
      : 'ĐẤU THƯỜNG';
  surface.text(
    rightTag,
    NATIVE_W - 6,
    6,
    state.isRanked ? COL_AMBER : COL_CRT_CYAN,
    { align: 'right' }
  );
}

function shortTickerName(name: string, maxPx = 72): string {
  return truncatePixelText(name, maxPx, 1);
}

/**
 * Concise, guaranteed-fit status ticker for the GIF bottom bar.
 * Displays ONLY essential game-state info (turn, item used, reload, x2 warning).
 */
function buildConciseBoardStatus(state: GameState): string {
  const active = state.players[state.currentTurn] ?? state.players[0];
  const activeName = shortTickerName(active?.name ?? 'NGƯỜI CHƠI', 78);
  const vis = state.lastVisual;

  if (vis.kind === 'adrenaline_steal' && vis.stolenItem) {
    const actor = state.players[vis.actorSeat];
    const item = ITEM_CATALOG[vis.stolenItem];
    return `ADRENALINE: ${shortTickerName(actor?.name ?? '', 66)} LẤY ${item.shortName}`;
  }
  if (vis.kind === 'item_use' && vis.itemUsed) {
    const actor = state.players[vis.actorSeat];
    const item = ITEM_CATALOG[vis.itemUsed];
    return `${shortTickerName(actor?.name ?? '', 78)} DÙNG ${item.name}`;
  }
  if (vis.kind === 'fire_live') {
    const victim = state.players[vis.targetSeat ?? 1];
    const dmg = vis.damageDealt ?? 1;
    return `ĐẠN ĐỎ: ${shortTickerName(victim?.name ?? '', 78)} MẤT ${dmg} TIM${vis.sawed ? ' (X2)' : ''}`;
  }
  if (vis.kind === 'fire_blank') {
    if (vis.actorSeat === vis.targetSeat) {
      return `ĐẠN XANH: ${activeName} TỰ BẮN - GIỮ LƯỢT`;
    }
    return `ĐẠN XANH - ĐỔI LƯỢT SANG ${activeName}`;
  }
  if (state.barrelSawed) {
    return `NÒNG ĐÃ CƯA X2 - LƯỢT ${activeName}`;
  }
  return `LƯỢT ${activeName} - CHỌN BẮN HOẶC DÙNG ĐỒ`;
}

function drawBottomTicker(surface: PixelSurface, text: string, accent: RGBA = COL_CRT_GREEN): void {
  surface.fillRect(0, NATIVE_H - 21, NATIVE_W, 21, [7, 10, 14, 242]);
  surface.fillRect(0, NATIVE_H - 22, NATIVE_W, 1, accent);
  const clean = truncatePixelText(text, NATIVE_W - 14, 1);
  surface.text(clean, NATIVE_W / 2, NATIVE_H - 14, COL_WHITE, { align: 'center' });
}

function drawCenterAmmoStrip(
  surface: PixelSurface,
  sprites: SpriteLibrary,
  state: GameState
): void {
  const isMulti = state.players.length >= 3;
  const boxX = isMulti ? 108 : 104;
  const boxY = 139;
  const boxW = isMulti ? 104 : 112;
  const boxH = 33;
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
      surface.blitScaled(sprites.shell_unknown, sx, boxY + 6, 10, 22);
    } else {
      const spentType = state.spentShells[i - remCount];
      const spentSpr = spentType === 'live' ? sprites.shell_live : sprites.shell_blank;
      surface.blitScaled(spentSpr, sx + 1, boxY + 14, 8, 14);
      surface.fillRect(sx, boxY + 20, 10, 2, [12, 14, 18, 220]);
    }
  }
}

/**
 * Builds a lightweight pre-shot snapshot of GameState for Phase 1 aiming frames (Frames 0..35)
 * so the GIF NEVER spoils a fatal hit (skull/0 HP/BỊ LOẠI), damage, turn swap, or shell color before Frame 36!
 */
function buildPreShotState(
  state: GameState,
  targetSeat: PlayerSeat,
  restoredDamage: number
): GameState {
  const vis = state.lastVisual;
  const restoredPlayers = state.players.map((p) => {
    if (p.seat !== targetSeat || restoredDamage <= 0) return p;
    const preHp = Math.min(p.maxHp, p.hp + restoredDamage);
    return { ...p, hp: preHp };
  });

  const lastSpent =
    state.spentShells.length > 0
      ? state.spentShells[state.spentShells.length - 1]
      : undefined;

  return {
    ...state,
    currentTurn: vis.actorSeat,
    barrelSawed: vis.sawed ? true : state.barrelSawed,
    players: restoredPlayers,
    chamber: lastSpent ? [lastSpent, ...state.chamber] : state.chamber,
    spentShells: lastSpent ? state.spentShells.slice(0, -1) : state.spentShells,
  };
}

function buildBaseCombatFrame(
  sprites: SpriteLibrary,
  state: GameState,
  opts?: {
    hurtSeat?: PlayerSeat;
    aimSeat?: PlayerSeat;
    gunTargetSeat?: PlayerSeat;
    gunSpriteKey?: string;
    gunAngleRad?: number;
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
  const surface = new PixelSurface(NATIVE_W, NATIVE_H, [6, 9, 13, 255]);
  blitFullBg(surface, sprites.bg_table_normal);

  drawTopHeader(surface, state);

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
    const defaultTargetSeat =
      opts?.gunTargetSeat ??
      (state.players.length <= 2
        ? state.currentTurn === 0
          ? 1
          : 0
        : getNextAliveSeat(state, state.currentTurn));
    const aim = getShotgunAimForSeat(state, defaultTargetSeat);

    const defaultGunKey = (() => {
      if (state.barrelSawed) {
        return aim.pointLeft ? 'shotgun_sawed_left' : 'shotgun_sawed';
      }
      return aim.pointLeft ? 'shotgun_idle_left' : 'shotgun_idle';
    })();

    const gunSprite = sprites[opts?.gunSpriteKey ?? defaultGunKey] ?? sprites.shotgun_idle;
    const gunCx = aim.gunBaseX + (opts?.gunOffsetX ?? 0);
    const gunCy = aim.gunBaseY + (opts?.gunOffsetY ?? 0);
    const gunAngleRad = opts?.gunAngleRad ?? aim.angleRad;
    surface.blitCenteredRotated(gunSprite, gunCx, gunCy, gunAngleRad, aim.gunScale);

    if (state.barrelSawed && sprites.hud_badge_double_dmg) {
      surface.blitCentered(sprites.hud_badge_double_dmg, 160, 46, 1);
      surface.text('X2 SÁT THƯƠNG!', 160, 58, COL_DANGER_RED, { align: 'center' });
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

  const ticker = opts?.tickerText ?? buildConciseBoardStatus(state);
  drawBottomTicker(
    surface,
    ticker,
    opts?.tickerAccent ?? COL_CRT_GREEN
  );

  return surface;
}

/**
 * 14.3 FPS Pre-Game Ready Lobby GIF (LOOPS FOREVER: repeat = 0)!
 * Supports both 2-player (Solo/PvP) and 3-4 player Multiplayer lobbies!
 */
function renderLobbyGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const frames: GifFrameInput[] = [];
  const totalFrames = 20;
  const readyCount = getReadyCount(state);
  const maxP = state.maxPlayers;
  const isMulti = state.mode === 'multi' && maxP >= 3;

  for (let f = 0; f < totalFrames; f++) {
    const surface = new PixelSurface(NATIVE_W, NATIVE_H, [6, 9, 13, 255]);
    blitFullBg(surface, sprites.bg_lobby);

    const sweepY = Math.floor((f / totalFrames) * (NATIVE_H - 44)) + 24;
    surface.fillRect(0, sweepY, NATIVE_W, 3, [72, 255, 118, 22]);

    const pulse = f % 6 < 3;

    // Top bar
    surface.fillRect(0, 0, NATIVE_W, 22, [7, 10, 14, 238]);
    surface.fillRect(0, 22, NATIVE_W, 1, pulse ? COL_CRT_GREEN : COL_AMBER);
    const titleLeft = state.isRanked
      ? `CÒ QUAY - XẾP HẠNG (+-${state.rankStake} ĐIỂM)`
      : state.maxRounds === 1
        ? 'CÒ QUAY - TRẬN 1 HIỆP'
        : 'CÒ QUAY SHOTGUN';
    surface.text(titleLeft, 8, 7, state.isRanked ? COL_AMBER : COL_CRT_GREEN);
    surface.text(
      `SẴN SÀNG: ${readyCount}/${maxP}`,
      NATIVE_W - 8,
      7,
      readyCount >= maxP ? COL_CRT_GREEN : COL_WHITE,
      { align: 'right' }
    );

    if (isMulti) {
      // 2x2 Multiplayer Lobby Grid (spacious on 200px tall canvas)
      const positions = [
        { x: 10, y: 29 },
        { x: 164, y: 29 },
        { x: 10, y: 102 },
        { x: 164, y: 102 },
      ];
      for (let i = 0; i < state.players.length; i++) {
        const p = state.players[i];
        const pos = positions[i];
        const cardW = 146;
        const cardH = 67;
        const tier = getRankTierById(p.rankTierId || 1);
        const tierCol = tierColorRgba(tier);
        surface.drawPanel(pos.x, pos.y, cardW, cardH, {
          bg: [10, 14, 20, 232],
          border: p.ready ? COL_CRT_GREEN : p.id ? COL_AMBER : COL_BORDER_STEEL,
          accent: p.ready ? COL_CRT_GREEN : p.id ? tierCol : undefined,
        });
        const av = p.id
          ? sprites[p.avatarSprite] ?? sprites.player_gas_mask
          : sprites.cuffed_silhouette;
        surface.blitCentered(av, pos.x + 25, pos.y + 33, 0.8);
        if (p.id && sprites[tier.spriteKey]) {
          surface.blitScaled(sprites[tier.spriteKey], pos.x + 51, pos.y + 6, 12, 12);
          surface.text(
            `${tier.shortName} ${p.rankPoints}Đ`,
            pos.x + 66,
            pos.y + 9,
            tierCol
          );
        } else {
          surface.text(`GHẾ ${i + 1}`, pos.x + 52, pos.y + 9, COL_MUTED);
        }
        surface.text(
          truncatePixelText(p.id ? p.name : 'GHẾ TRỐNG', 86, 1),
          pos.x + 52,
          pos.y + 24,
          p.id ? COL_WHITE : COL_MUTED
        );
        surface.fillRect(pos.x + 52, pos.y + 42, 84, 16, p.ready ? [16, 48, 26, 240] : [36, 24, 10, 230]);
        surface.strokeRect(pos.x + 52, pos.y + 42, 84, 16, p.ready ? COL_CRT_GREEN : COL_AMBER, 1);
        surface.text(
          p.ready ? 'ĐÃ SẴN SÀNG' : 'ĐANG CHỜ',
          pos.x + 94,
          pos.y + 46,
          p.ready ? COL_CRT_GREEN : COL_AMBER,
          { align: 'center' }
        );
      }
    } else {
      const p0 = state.players[0];
      const p1 = state.players[1];
      const t0 = getRankTierById(p0.rankTierId || 1);
      const t1 = getRankTierById(p1.rankTierId || 1);

      // Seat 1 Card (Left)
      surface.drawPanel(8, 30, 96, 138, {
        border: p0.ready ? COL_CRT_GREEN : COL_AMBER,
        accent: tierColorRgba(t0),
      });
      surface.text('NGƯỜI CHƠI 1', 56, 36, COL_MUTED, { align: 'center' });
      if (sprites[t0.spriteKey]) {
        surface.blitScaled(sprites[t0.spriteKey], 14, 46, 14, 14);
        surface.text(t0.shortName, 31, 50, tierColorRgba(t0));
      }
      surface.blitCentered(sprites.player_gas_mask, 56, 92, 1);
      surface.text(truncatePixelText(p0.name, 86, 1), 56, 126, COL_WHITE, { align: 'center' });
      surface.fillRect(14, 142, 84, 17, p0.ready ? [16, 48, 26, 240] : [36, 24, 10, 230]);
      surface.strokeRect(14, 142, 84, 17, p0.ready ? COL_CRT_GREEN : COL_AMBER, 1);
      surface.text(
        p0.ready ? 'ĐÃ SẴN SÀNG' : 'CHƯA SẴN SÀNG',
        56,
        147,
        p0.ready ? COL_CRT_GREEN : COL_AMBER,
        { align: 'center' }
      );

      // Seat 2 Card (Right)
      surface.drawPanel(216, 30, 96, 138, {
        border: p1.ready ? COL_CRT_GREEN : pulse ? COL_AMBER : COL_BORDER_STEEL,
        accent: p1.id ? tierColorRgba(t1) : undefined,
      });
      surface.text(p1.isBot ? 'CHỦ SÒNG' : 'NGƯỜI CHƠI 2', 264, 36, COL_MUTED, {
        align: 'center',
      });
      if (p1.id && sprites[t1.spriteKey]) {
        surface.blitScaled(sprites[t1.spriteKey], 222, 46, 14, 14);
        surface.text(t1.shortName, 239, 50, tierColorRgba(t1));
      }
      surface.blitCentered(
        p1.isBot
          ? sprites.dealer_idle
          : p1.id
            ? sprites.player_rebel
            : sprites.cuffed_silhouette,
        264,
        92,
        1
      );
      surface.text(
        truncatePixelText(p1.id ? p1.name : 'GHẾ TRỐNG', 86, 1),
        264,
        126,
        p1.id ? COL_WHITE : COL_MUTED,
        { align: 'center' }
      );
      surface.fillRect(222, 142, 84, 17, p1.ready ? [16, 48, 26, 240] : [36, 24, 10, 230]);
      surface.strokeRect(222, 142, 84, 17, p1.ready ? COL_CRT_GREEN : COL_AMBER, 1);
      surface.text(
        p1.ready ? 'ĐÃ SẴN SÀNG' : p1.id ? 'CHƯA SẴN SÀNG' : 'ĐANG CHỜ',
        264,
        147,
        p1.ready ? COL_CRT_GREEN : COL_AMBER,
        { align: 'center' }
      );

      const bobY = Math.round(Math.sin((f / totalFrames) * Math.PI * 2) * 2);
      surface.text('VS', 160, 44, COL_DANGER_RED, { scale: 2, align: 'center' });
      surface.blitCentered(sprites.shotgun_idle, 160, 90 + bobY, 1);

      surface.drawPanel(114, 120, 92, 24, {
        bg: [10, 14, 20, 235],
        border: readyCount === 2 ? COL_CRT_GREEN : COL_AMBER,
      });
      surface.text(`SẴN SÀNG ${readyCount}/2`, 160, 128, readyCount === 2 ? COL_CRT_GREEN : COL_AMBER, {
        align: 'center',
      });

      const subTag = state.isRanked
        ? `XẾP HẠNG: +-${state.rankStake} ĐIỂM`
        : `${state.maxRounds} HIỆP - THƯỜNG`;
      surface.text(subTag, 160, 152, state.isRanked ? COL_AMBER : COL_MUTED, {
        align: 'center',
      });
    }

    drawBottomTicker(
      surface,
      isMulti
        ? 'BẤM [NHẬP TÊN & SẴN SÀNG] - ĐỦ 2 NGƯỜI LÀ CHƠI ĐƯỢC'
        : 'BẤM [NHẬP TÊN & SẴN SÀNG] - ĐỦ 2/2 SẼ TỰ BẮT ĐẦU',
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
 * Stage 0 (2.20s @ 20 FPS): Public Supply Crate Item Dealing Showcase!
 * Plays at the start of EVERY round and EVERY reload so ALL players can clearly see
 * every item dealt to every player on the table!
 */
function appendItemDealFrames(
  frames: GifFrameInput[],
  sprites: SpriteLibrary,
  state: GameState
): void {
  const dealtEntries = (state.lastVisual.dealtItems ?? []).filter((d) => d.items.length > 0);
  if (dealtEntries.length === 0) return;

  const isMulti = state.players.length >= 3;
  const crateX = 18;
  const crateY = 26;
  const crateW = 284;
  const crateH = 146;

  const dealBase = buildBaseCombatFrame(sprites, state, {
    hideGun: true,
    hideAmmoStrip: true,
    tickerText: 'PHÁT ĐỒ MỚI - MỌI NGƯỜI XEM ĐỒ TRÊN BÀN',
    tickerAccent: COL_CRT_GREEN,
  });
  dealBase.fillRect(0, 20, NATIVE_W, 158, [4, 6, 10, 148]);

  // 92 frames @ 50ms = 4.60s total:
  // - 0..11 (0.60s): Crate opens + scanner sweep (buffer for slower connections)
  // - 12..39 (1.40s): Staggered item drop-in so every player watches each item land
  // - 40..83 (2.20s): Steady reading hold with stepped progress bar (losslessly coalesced!)
  // - 84..91 (0.40s): Transition cue right before Shell Tray opens
  const totalFrames = 92;
  const holdStartF = 40;
  const cueStartF = 84;
  for (let f = 0; f < totalFrames; f++) {
    const isReadingHold = f >= holdStartF && f < cueStartF;
    // During the reading hold, quantize animations to every 4 frames (200ms) so 75% of hold frames
    // coalesce losslessly into zero extra GIF bytes while keeping the progress bar smooth!
    const pulse = isReadingHold ? true : f % 8 < 4;
    const s = dealBase.clone();

    s.drawPanel(crateX, crateY, crateW, crateH, {
      bg: [9, 13, 19, 248],
      border: isReadingHold ? COL_CRT_GREEN : pulse ? COL_CRT_GREEN : COL_AMBER,
      accent: COL_AMBER,
    });

    s.text('PHÁT ĐỒ CHO CÁC NGƯỜI CHƠI', 160, crateY + 6, COL_AMBER, { align: 'center' });
    s.fillRect(crateX + 12, crateY + 18, crateW - 24, 1, [48, 60, 74, 255]);

    if (!isMulti) {
      // 2-Player large side-by-side supply cards
      const colW = 128;
      const colH = 98;
      const colY = crateY + 22;
      const colXs = [crateX + 10, crateX + 146];

      for (let pIdx = 0; pIdx < Math.min(2, state.players.length); pIdx++) {
        const player = state.players[pIdx];
        const entry = dealtEntries.find((d) => d.seat === player.seat);
        const items = entry?.items ?? [];
        const cx = colXs[pIdx];
        const accentCol = pIdx === 0 ? COL_CRT_GREEN : COL_CRT_CYAN;

        s.drawPanel(cx, colY, colW, colH, {
          bg: [13, 18, 26, 240],
          border: items.length > 0 ? accentCol : COL_BORDER_STEEL,
          accent: accentCol,
        });

        s.text(truncatePixelText(player.name, colW - 10, 1), cx + colW / 2, colY + 5, accentCol, {
          align: 'center',
        });
        s.fillRect(cx + 8, colY + 16, colW - 16, 1, [38, 48, 60, 255]);

        if (items.length === 0) {
          s.text('TÚI ĐÃ ĐẦY!', cx + colW / 2, colY + 48, COL_MUTED, { align: 'center' });
        } else {
          const rowStep = Math.min(25, Math.floor(76 / items.length));
          const startY = colY + 20 + Math.floor((76 - items.length * rowStep) / 2);

          for (let i = 0; i < items.length; i++) {
            const appearF = 12 + i * 6 + pIdx * 3;
            if (f < appearF) continue;

            const dropT = Math.min(1, (f - appearF + 1) / 4);
            const dropY = Math.round((1 - dropT) * -14);
            const isFresh = f >= appearF && f <= appearF + 5;
            const meta = ITEM_CATALOG[items[i]];
            const spr = sprites[meta.spriteKey];
            const ry = startY + i * rowStep + dropY;

            s.fillRect(cx + 6, ry, colW - 12, 21, isFresh ? [26, 52, 36, 245] : [18, 24, 34, 235]);
            s.strokeRect(cx + 6, ry, colW - 12, 21, isFresh ? COL_CRT_GREEN : [52, 64, 80, 255], 1);

            if (spr) {
              const sc = Math.min(17 / spr.width, 17 / spr.height, 1);
              const iw = Math.max(10, Math.round(spr.width * sc));
              const ih = Math.max(10, Math.round(spr.height * sc));
              s.blitScaled(spr, cx + 10 + Math.floor((17 - iw) / 2), ry + Math.floor((21 - ih) / 2), iw, ih);
            }
            s.text(truncatePixelText(meta.name, colW - 40, 1), cx + 31, ry + 6, COL_WHITE);
          }
        }
      }
    } else {
      // 3-4 Player 2x2 supply grid
      const cardW = 132;
      const cardH = 47;
      const positions = [
        { x: crateX + 8, y: crateY + 21 },
        { x: crateX + 144, y: crateY + 21 },
        { x: crateX + 8, y: crateY + 72 },
        { x: crateX + 144, y: crateY + 72 },
      ];

      for (let pIdx = 0; pIdx < Math.min(4, state.players.length); pIdx++) {
        const player = state.players[pIdx];
        const pos = positions[pIdx];
        const entry = dealtEntries.find((d) => d.seat === player.seat);
        const items = entry?.items ?? [];

        s.drawPanel(pos.x, pos.y, cardW, cardH, {
          bg: [13, 18, 26, 240],
          border: player.hp > 0 ? COL_CRT_GREEN : [70, 34, 38, 255],
        });
        s.text(
          truncatePixelText(player.name, cardW - 10, 1),
          pos.x + cardW / 2,
          pos.y + 3,
          player.hp > 0 ? COL_CRT_GREEN : COL_MUTED,
          { align: 'center' }
        );

        if (items.length === 0) {
          s.text(player.hp <= 0 ? 'BỊ LOẠI' : 'TÚI ĐẦY', pos.x + cardW / 2, pos.y + 22, COL_MUTED, {
            align: 'center',
          });
        } else if (items.length <= 2) {
          const rowH = 14;
          const rowGap = 2;
          const blockH = items.length * rowH + (items.length - 1) * rowGap;
          const startY = pos.y + 13 + Math.floor((31 - blockH) / 2);
          for (let i = 0; i < items.length; i++) {
            const appearF = 12 + pIdx * 3 + i * 5;
            if (f < appearF) continue;
            const dropT = Math.min(1, (f - appearF + 1) / 3);
            const dropY = Math.round((1 - dropT) * -8);
            const isFresh = f >= appearF && f <= appearF + 4;
            const meta = ITEM_CATALOG[items[i]];
            const spr = sprites[meta.spriteKey];
            const rx = pos.x + 6;
            const ry = startY + i * (rowH + rowGap) + dropY;
            const rw = cardW - 12;

            s.fillRect(rx, ry, rw, rowH, isFresh ? [26, 54, 36, 245] : [18, 24, 34, 235]);
            s.strokeRect(rx, ry, rw, rowH, isFresh ? COL_CRT_GREEN : [52, 64, 80, 255], 1);
            if (spr) {
              const sc = Math.min(12 / spr.width, 12 / spr.height, 1);
              const iw = Math.max(8, Math.round(spr.width * sc));
              const ih = Math.max(8, Math.round(spr.height * sc));
              s.blitScaled(
                spr,
                rx + 3 + Math.floor((12 - iw) / 2),
                ry + Math.floor((rowH - ih) / 2),
                iw,
                ih
              );
            }
            s.text(truncatePixelText(meta.name, rw - 21, 1), rx + 18, ry + 3, COL_WHITE, {
              shadow: false,
            });
          }
        } else {
          const cols = 2;
          const cellW = 58;
          const cellH = 14;
          for (let i = 0; i < Math.min(4, items.length); i++) {
            const appearF = 12 + pIdx * 2 + i * 4;
            if (f < appearF) continue;
            const isFresh = f >= appearF && f <= appearF + 4;
            const meta = ITEM_CATALOG[items[i]];
            const spr = sprites[meta.spriteKey];
            const rx = pos.x + 6 + (i % cols) * (cellW + 4);
            const ry = pos.y + 14 + Math.floor(i / cols) * (cellH + 2);
            s.fillRect(rx, ry, cellW, cellH, isFresh ? [26, 54, 36, 245] : [18, 24, 34, 235]);
            s.strokeRect(rx, ry, cellW, cellH, isFresh ? COL_CRT_GREEN : [52, 64, 80, 255], 1);
            if (spr) {
              s.blitScaled(spr, rx + 2, ry + 1, 11, 11);
            }
            s.text(truncatePixelText(meta.shortName, cellW - 16, 1), rx + 15, ry + 3, COL_WHITE, {
              shadow: false,
            });
          }
        }
      }
    }

    // Bottom reading progress bar + clear footer status
    const barW = crateW - 44;
    const barX = crateX + 22;
    const barY = crateY + crateH - 22;
    s.fillRect(barX, barY, barW, 5, [18, 24, 34, 255]);
    s.strokeRect(barX, barY, barW, 5, COL_BORDER_STEEL, 1);
    if (f < holdStartF) {
      const p = f / Math.max(1, holdStartF - 1);
      s.fillRect(barX + 1, barY + 1, Math.round((barW - 2) * p), 3, COL_CRT_GREEN);
    } else if (f < cueStartF) {
      // Quantized in 4-frame steps for lossless coalescing during reading hold
      const qStep = Math.floor((f - holdStartF) / 4) * 4;
      const remP = 1 - qStep / Math.max(1, cueStartF - holdStartF);
      s.fillRect(barX + 1, barY + 1, Math.max(0, Math.round((barW - 2) * remP)), 3, COL_AMBER);
    }

    const footerMsg =
      f < holdStartF
        ? 'ĐANG PHÁT ĐỒ CHO TỪNG NGƯỜI CHƠI...'
        : f < cueStartF
          ? 'XEM KỸ ĐỒ MỚI TRÊN BÀN TRƯỚC KHI NẠP ĐẠN'
          : 'CHUẨN BỊ MỞ KHAY ĐẠN - NHỚ ĐẾM KỸ';
    s.text(
      footerMsg,
      160,
      crateY + crateH - 13,
      f >= cueStartF && pulse ? COL_AMBER : isReadingHold ? COL_CRT_GREEN : COL_WHITE,
      {
        align: 'center',
      }
    );

    // Subtle scanner sweep on opening frames
    if (f < 10) {
      const scanY = crateY + 20 + Math.round((f / 9) * (crateH - 42));
      s.fillRect(crateX + 4, scanY, crateW - 8, 2, [72, 255, 118, 120]);
    }

    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }
}

/**
 * Hardcore 20 FPS Multi-Stage Item Deal + Shell Reload & Shuffle builder!
 * - Stage 0 (4.60s): Public Item Dealing Showcase with generous steady reading hold!
 * - Stage 1 (3.80s): Slow warm-up + one-by-one Red/Blue shell drop + generous counting hold (ZERO numbers!)
 * - Stage 2 (1.70s): Extended orbital shuffle + neon laser flipping shells to '?' (ZERO numbers!)
 * - Stage 3 (1.00s): Heavy pump-action shotgun rack & ready settle!
 * Returns exact `rackStartMs` (reload.ogg) and `trayDropMs` (shell_drop.ogg).
 */
function appendShellShuffleFrames(
  frames: GifFrameInput[],
  sprites: SpriteLibrary,
  state: GameState,
  headerTitle = 'NẠP BĂNG ĐẠN MỚI'
): { rackStartMs: number; trayDropMs: number } {
  // Stage 0: Show every newly dealt item clearly to ALL players!
  appendItemDealFrames(frames, sprites, state);

  const stage1OffsetMs = sumFrameDuration(frames);

  const totalShells = Math.max(2, state.rackLiveTotal + state.rackBlankTotal);
  const liveCount = state.rackLiveTotal;

  const trayX = 48;
  const trayY = 34;
  const trayW = 224;
  const trayH = 124;

  const maxStep = 24;
  const step = Math.min(maxStep, Math.floor((trayW - 28) / totalShells));
  const rowW = (totalShells - 1) * step + 16;
  const baseShellX = trayX + Math.floor((trayW - rowW) / 2);
  const baseShellY = trayY + 52;

  // Stage 1: Warm-up (18f = 0.90s) + Slow one-by-one drop (28f = 1.40s) + Calm counting hold (30f = 1.50s) = 76 frames (3.80s)!
  const stage1Base = buildBaseCombatFrame(sprites, state, {
    hideGun: true,
    hideAmmoStrip: true,
    tickerText: 'KHAY ĐẠN MỞ - TỰ ĐẾM ĐẠN ĐỎ VÀ ĐẠN XANH',
    tickerAccent: COL_AMBER,
  });
  stage1Base.fillRect(0, 20, NATIVE_W, 158, [4, 6, 10, 140]);

  const warmUpFrames = 18; // 0.90s extra buffer for slow connections BEFORE shells drop!
  const trayDropMs = stage1OffsetMs + warmUpFrames * FRAME_MS_ACTION;
  const dropSpanFrames = 28; // 1.40s staggered one-by-one drop
  const holdFrames = 30; // 1.50s crystal-clear counting window
  const stage1Total = warmUpFrames + dropSpanFrames + holdFrames; // 76 frames = 3.80s

  for (let f = 0; f < stage1Total; f++) {
    const pulse = f % 8 < 4;
    const s = stage1Base.clone();
    s.drawPanel(trayX, trayY, trayW, trayH, {
      bg: [10, 14, 20, 248],
      border: pulse ? COL_AMBER : COL_CRT_GREEN,
      accent: COL_CRT_GREEN,
    });

    s.text(headerTitle, 160, trayY + 8, COL_AMBER, { align: 'center' });
    // No-spoiler subtitle so players count visually
    const subLine =
      f < warmUpFrames
        ? 'CHUẨN BỊ NHÌN KHAY VÀ ĐẾM ĐẠN'
        : f < warmUpFrames + dropSpanFrames
          ? 'ĐANG XẾP ĐẠN LÊN KHAY - ĐẾM KỸ NHÉ'
          : 'GHI NHỚ SỐ ĐẠN ĐỎ VÀ ĐẠN XANH';
    s.text(subLine, 160, trayY + 22, f < warmUpFrames ? COL_CRT_GREEN : COL_WHITE, {
      align: 'center',
    });
    s.fillRect(trayX + 12, trayY + 34, trayW - 24, 1, [48, 58, 74, 255]);

    // Draw empty slot sockets on the steel tray so players see exact positions immediately
    for (let i = 0; i < totalShells; i++) {
      const sx = baseShellX + i * step;
      s.fillRect(sx - 1, baseShellY + 2, 18, 28, [16, 21, 29, 220]);
      s.strokeRect(sx - 1, baseShellY + 2, 18, 28, [42, 52, 66, 255], 1);
    }

    if (f >= warmUpFrames) {
      const dropLocalF = f - warmUpFrames;
      for (let i = 0; i < totalShells; i++) {
        const isLive = i < liveCount;
        const appearFrame = Math.floor((i / totalShells) * (dropSpanFrames - 4));
        if (dropLocalF < appearFrame) continue;

        const dropProgress = Math.min(1, (dropLocalF - appearFrame + 1) / 4);
        const dropOffsetY = Math.round((1 - dropProgress) * -22);
        const bounceY = dropProgress === 1 && dropLocalF === appearFrame + 3 ? 2 : 0;
        const isLandingFlash = dropLocalF >= appearFrame + 2 && dropLocalF <= appearFrame + 5;
        const sx = baseShellX + i * step;
        const sy = baseShellY + dropOffsetY + bounceY;

        // Crisp colored socket glow beneath each shell (no text numbers!)
        s.strokeRect(
          sx - 1,
          baseShellY + 2,
          18,
          28,
          isLandingFlash
            ? COL_WHITE
            : isLive
              ? COL_DANGER_RED
              : COL_CRT_CYAN,
          1
        );
        s.blit(isLive ? sprites.shell_live : sprites.shell_blank, sx, sy);
      }
    }

    // Bottom countdown bar during the counting hold so players know when shuffle begins
    const barW = trayW - 44;
    const barX = trayX + 22;
    const barY = trayY + 94;
    s.fillRect(barX, barY, barW, 6, [18, 24, 34, 255]);
    s.strokeRect(barX, barY, barW, 6, COL_BORDER_STEEL, 1);
    if (f < warmUpFrames) {
      const p = f / Math.max(1, warmUpFrames - 1);
      s.fillRect(barX + 1, barY + 1, Math.round((barW - 2) * p), 4, COL_CRT_GREEN);
    } else if (f < warmUpFrames + dropSpanFrames) {
      s.fillRect(barX + 1, barY + 1, barW - 2, 4, COL_AMBER);
    } else {
      const remP = 1 - (f - warmUpFrames - dropSpanFrames) / Math.max(1, holdFrames - 1);
      s.fillRect(barX + 1, barY + 1, Math.max(0, Math.round((barW - 2) * remP)), 4, COL_DANGER_RED);
    }

    const hintText =
      f < warmUpFrames
        ? 'CHUẨN BỊ ĐẾM...'
        : f < warmUpFrames + dropSpanFrames
          ? 'ĐỎ = MẤT TIM   |   XANH = KHÔNG NỔ'
          : 'SẮP XÁO KÍN BĂNG ĐẠN...';
    s.text(hintText, 160, trayY + 106, pulse ? COL_AMBER : COL_WHITE, { align: 'center' });

    s.applyCrtScanlines(26);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Stage 2: Extended smooth orbital physical shuffle + neon laser flipping shells to '?' (34 frames = 1.70s @ 20 FPS!)
  const stage2Base = buildBaseCombatFrame(sprites, state, {
    hideGun: true,
    hideAmmoStrip: true,
    tickerText: 'ĐANG XÁO NGẪU NHIÊN BĂNG ĐẠN...',
    tickerAccent: COL_CRT_GREEN,
  });
  stage2Base.fillRect(0, 20, NATIVE_W, 158, [4, 6, 10, 140]);
  stage2Base.drawPanel(trayX, trayY, trayW, trayH, {
    bg: [10, 14, 20, 248],
    border: COL_CRT_GREEN,
    accent: COL_CRT_GREEN,
  });
  stage2Base.text('ĐANG XÁO NGẪU NHIÊN...', 160, trayY + 8, COL_CRT_GREEN, { align: 'center' });
  stage2Base.text('XÁO KÍN BĂNG ĐẠN  ->  ???', 160, trayY + 22, COL_WHITE, {
    align: 'center',
  });
  stage2Base.fillRect(trayX + 12, trayY + 34, trayW - 24, 1, [48, 58, 74, 255]);

  const shuffleFrames = 34;
  for (let i = 0; i < shuffleFrames; i++) {
    const progress = i / (shuffleFrames - 1);
    const s = stage2Base.clone();

    const scanX = trayX + 14 + Math.round(progress * (trayW - 28));

    for (let idx = 0; idx < totalShells; idx++) {
      const isLive = idx < liveCount;
      const angle = progress * Math.PI * 4.5 + idx * 1.15;
      const ampX = Math.round(Math.sin(progress * Math.PI) * 18);
      const ampY = Math.round(Math.sin(progress * Math.PI) * 10);
      const sx = baseShellX + idx * step + Math.round(Math.sin(angle) * ampX);
      const sy = baseShellY + Math.round(Math.cos(angle) * ampY);

      const flippedToUnknown = sx + 8 <= scanX || progress >= 0.72;
      const spr = flippedToUnknown
        ? sprites.shell_unknown
        : isLive
          ? sprites.shell_live
          : sprites.shell_blank;
      s.blit(spr, sx, sy);
    }

    if (progress < 0.88) {
      s.fillRect(scanX - 1, trayY + 38, 3, 56, [72, 255, 118, 175]);
      s.fillRect(scanX, trayY + 38, 1, 56, [220, 255, 230, 240]);
    }

    const barW = trayW - 44;
    const fillW = Math.round(barW * progress);
    s.fillRect(trayX + 22, trayY + 104, barW, 6, [22, 28, 36, 255]);
    s.fillRect(trayX + 22, trayY + 104, fillW, 6, COL_CRT_GREEN);
    s.strokeRect(trayX + 22, trayY + 104, barW, 6, COL_BORDER_STEEL, 1);

    s.applyCrtScanlines(26);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Stage 3: Heavy pump-action shotgun kick + clean settled final frame (20 frames = 1.00s @ 20 FPS!)
  const rackStartMs = sumFrameDuration(frames) + 2 * FRAME_MS_ACTION; // exact ms of kick start (k=2)
  const activeName = shortTickerName(state.players[state.currentTurn]?.name ?? '', 78);
  const kickOffsets = [0, -3, -7, -10, -8, -4, 2, 6, 8, 5, 2, -2, -1, 1, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < kickOffsets.length; k++) {
    const isFinal = k >= kickOffsets.length - 6;
    const s = buildBaseCombatFrame(sprites, state, {
      gunOffsetX: kickOffsets[k],
      bannerText: isFinal ? undefined : 'NẠP ĐẠN VÀO SÚNG',
      bannerColor: COL_AMBER,
      tickerText: isFinal
        ? `LƯỢT ${activeName} - CHỌN BẮN HOẶC DÙNG ĐỒ`
        : `ĐÃ XÁO XONG - LƯỢT CỦA ${activeName}`,
      tickerAccent: COL_CRT_GREEN,
    });
    if (k >= 2 && k <= 10 && sprites.vfx_reload_clink) {
      s.blitCentered(sprites.vfx_reload_clink, 160 + kickOffsets[k], 86, 1.15);
    }
    s.applyCrtScanlines(28);
    frames.push({
      surface: s,
      delayMs: FRAME_MS_ACTION,
    });
  }

  return { rackStartMs, trayDropMs };
}

/**
 * 20 FPS PLAY-ONCE ITEM DEAL + HARDCORE SHELL RELOAD & SHUFFLE GIF (repeat = -1)!
 */
function renderReloadGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const frames: GifFrameInput[] = [];
  const { rackStartMs } = appendShellShuffleFrames(
    frames,
    sprites,
    state,
    'NẠP BĂNG ĐẠN MỚI'
  );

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
    sfxSyncOffsetMs: rackStartMs,
  };
}

/**
 * 20 FPS PLAY-ONCE ROUND CLEAR + ITEM DEAL + NEW ROUND RELOAD & SHUFFLE GIF (~10s, repeat = -1)!
 */
function renderRoundClearGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const frames: GifFrameInput[] = [];
  const prevRound = Math.max(1, state.round - 1);
  const winnerName = state.lastVisual.roundWinnerName ?? state.players[0].name;

  // Intro 28 frames (1.40s @ 20 FPS): Dramatic Round Victory -> Next Round Banner!
  for (let f = 0; f < 28; f++) {
    const pulse = f % 8 < 4;
    const s = buildBaseCombatFrame(sprites, state, {
      hideGun: true,
      hideAmmoStrip: true,
      tickerText: `HẾT HIỆP ${prevRound} - CHUYỂN SANG HIỆP ${state.round}/${state.maxRounds}`,
      tickerAccent: COL_AMBER,
    });

    s.fillRect(0, 20, NATIVE_W, 158, [4, 6, 10, 155]);
    s.drawPanel(42, 48, 236, 98, {
      bg: [12, 16, 24, 248],
      border: pulse ? COL_AMBER : COL_CRT_GREEN,
      accent: COL_AMBER,
    });

    s.text(`HẾT HIỆP ${prevRound} - SANG HIỆP ${state.round}`, 160, 58, COL_AMBER, {
      align: 'center',
    });
    s.text(
      truncatePixelText(`${winnerName} THẮNG HIỆP ${prevRound}`, 216, 1),
      160,
      78,
      COL_CRT_GREEN,
      { align: 'center' }
    );
    s.text('HỒI ĐẦY TIM VÀ PHÁT ĐỒ MỚI', 160, 99, COL_WHITE, {
      align: 'center',
    });
    s.text('CHUẨN BỊ MỞ HÒM ĐỒ VÀ ĐẾM ĐẠN...', 160, 120, COL_CRT_CYAN, {
      align: 'center',
    });

    s.applyCrtScanlines(26);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Followed immediately by Public Item Deal + Hardcore Shell Reload & Shuffle!
  const { rackStartMs } = appendShellShuffleFrames(
    frames,
    sprites,
    state,
    `HIỆP ${state.round} - NẠP ĐẠN MỚI`
  );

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
    sfxSyncOffsetMs: rackStartMs,
  };
}

/**
 * 20 FPS PLAY-ONCE LIVE SHOT ANIMATION (106 frames @ 50ms = 5.30s, repeat = -1)!
 * - Frames 0..35 (1800ms): High-tension aiming & reticle lock!
 * - Frame 36 (EXACT 1800ms SYNC with live_shot.ogg!): Explosive white-hot muzzle ignition!
 * - Frames 37..48 (600ms): Peak fireball + decaying camera shake + blood impact!
 * - Frames 49..78 (1500ms): Slow-motion red shell ejection arc + floating damage + smoking barrel!
 * - Frames 79..105 (1350ms): Tense aftermath hold!
 */
function renderFireLiveGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const vis = state.lastVisual;
  const targetSeat = vis.targetSeat ?? 1;
  const anchor = getSeatAnchor(state, targetSeat);
  const aim = getShotgunAimForSeat(state, targetSeat);
  const pointLeft = aim.pointLeft;
  const dir = pointLeft ? -1 : 1;
  const dmg = vis.damageDealt ?? 1;
  const dmgBanner = vis.sawed ? `TRÚNG ĐỎ! -${dmg} TIM (X2)` : `TRÚNG ĐỎ! -${dmg} TIM`;

  const aimGun = vis.sawed
    ? pointLeft
      ? 'shotgun_sawed_left'
      : 'shotgun_sawed'
    : pointLeft
      ? 'shotgun_idle_left'
      : 'shotgun_idle';
  const blastGun = pointLeft ? 'shotgun_fire_live_left' : 'shotgun_fire_live';
  const coolGun = pointLeft ? 'shotgun_smoke_cool_left' : 'shotgun_smoke_cool';

  const muzzleX = aim.muzzleX;
  const muzzleY = aim.muzzleY;
  const victimCx = anchor.cx;
  const victimCy = anchor.cy;

  const frames: GifFrameInput[] = [];
  const preShotState = buildPreShotState(state, targetSeat, dmg);
  const shooterName = shortTickerName(state.players[vis.actorSeat]?.name ?? '', 74);
  const targetName = shortTickerName(state.players[targetSeat]?.name ?? '', 74);
  const aimTicker =
    vis.actorSeat === targetSeat
      ? `${shooterName} ĐANG TỰ CHĨA SÚNG VÀO MÌNH...`
      : `${shooterName} ĐANG NHẮM BẮN ${targetName}...`;

  // Phase 1: Frames 0..35 (36 frames * 50ms = 1800ms EXACT SFX SYNC!)
  // Uses preShotState so portrait NEVER shows skull, HP stays pre-shot, turn stays shooter, and shell color stays hidden!
  for (let f = 0; f < 36; f++) {
    const glideProgress = Math.min(1, f / 18);
    const glideDist = glideProgress * 10;
    const glideX = Math.round(glideDist * aim.dirX);
    const tremorY = f >= 24 ? (f % 2 === 0 ? -1 : 1) : f >= 16 && f % 4 === 0 ? 1 : 0;
    const glideY = Math.round(glideDist * aim.dirY) + tremorY;
    const banner = f < 16 ? 'ĐANG NHẮM...' : f < 28 ? 'CHUẨN BỊ BẮN...' : 'BÓP CÒ!';
    const bannerColor = f < 24 ? COL_AMBER : COL_DANGER_RED;
    const s = buildBaseCombatFrame(sprites, preShotState, {
      aimSeat: vis.actorSeat,
      gunTargetSeat: targetSeat,
      gunSpriteKey: aimGun,
      gunOffsetX: glideX,
      gunOffsetY: glideY,
      bannerText: banner,
      bannerColor,
      tickerText: aimTicker,
      tickerAccent: bannerColor,
    });
    if (f >= 10 && sprites.vfx_scan_reticle) {
      const lockT = Math.min(1, (f - 10) / 18);
      const retScale = 1.45 - lockT * 0.5 + (f >= 28 && f % 2 === 0 ? 0.06 : 0);
      s.blitCentered(sprites.vfx_scan_reticle, victimCx, victimCy, retScale);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 2: Frame 36 (1800ms EXACT SYNC with live_shot.ogg!) — Ignition spark
  {
    const s = buildBaseCombatFrame(sprites, state, {
      hurtSeat: targetSeat,
      gunTargetSeat: targetSeat,
      gunSpriteKey: blastGun,
      gunOffsetX: Math.round(7 * aim.dirX),
      gunOffsetY: Math.round(7 * aim.dirY),
      bannerText: 'ĐẠN ĐỎ!',
      bannerColor: COL_DANGER_RED,
      tickerAccent: COL_DANGER_RED,
    });
    s.blitCentered(sprites.vfx_muzzle_1, muzzleX, muzzleY, 1.15);
    s.fillRect(0, 0, NATIVE_W, NATIVE_H, [255, 245, 210, 95]);
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 3: Frames 37..48 (12 frames = 600ms) — Snappy 250ms Camera Recoil + Peak Fireball
  // Keeping camera shake & full-screen flash tight to frames 0..4 preserves maximum visual punch
  // while cutting GIF size ~60% so fire_live downloads as fast & consistently as fire_blank!
  const shakes: Array<[number, number, number]> = [
    [-7 * dir, -4, 68],
    [6 * dir, 4, 52],
    [-4 * dir, -2, 34],
    [3 * dir, 2, 0],
    [-2 * dir, -1, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < shakes.length; i++) {
    const [sx, sy, flashAlpha] = shakes[i];
    const recoil = -8 + (i / 11) * 7;
    let s = buildBaseCombatFrame(sprites, state, {
      hurtSeat: targetSeat,
      gunTargetSeat: targetSeat,
      gunSpriteKey: i < 8 ? blastGun : coolGun,
      gunOffsetX: Math.round(recoil * aim.dirX),
      gunOffsetY: Math.round(recoil * aim.dirY),
      bannerText: dmgBanner,
      bannerColor: COL_DANGER_RED,
      tickerAccent: COL_DANGER_RED,
    });
    if (i < 6) {
      s.blitCentered(sprites.vfx_muzzle_2, muzzleX, muzzleY, 1.2 - i * 0.1);
    }
    if (i >= 1) {
      s.blitCentered(sprites.vfx_blood_hit, victimCx, victimCy, 0.85 + Math.min(0.35, i * 0.06));
    }
    if (flashAlpha > 0) {
      s.fillRect(
        0,
        0,
        NATIVE_W,
        NATIVE_H,
        i === 0 ? [255, 225, 175, flashAlpha] : [255, 35, 55, flashAlpha]
      );
    }
    if (sx !== 0 || sy !== 0) {
      s = s.shifted(sx, sy);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 4: Frames 49..78 (30 frames = 1500ms) — Slow-motion Red Shell Arc + Floating Damage + Smoke
  for (let i = 0; i < 30; i++) {
    const recoil = (1 - Math.min(1, i / 12)) * -3;
    const s = buildBaseCombatFrame(sprites, state, {
      hurtSeat: i < 16 ? targetSeat : undefined,
      gunTargetSeat: targetSeat,
      gunSpriteKey: coolGun,
      gunOffsetX: Math.round(recoil * aim.dirX),
      gunOffsetY: Math.round(recoil * aim.dirY),
      bannerText: dmgBanner,
      bannerColor: COL_DANGER_RED,
      tickerAccent: COL_DANGER_RED,
    });
    if (i < 10) {
      s.blitCentered(sprites.vfx_blood_hit, victimCx, victimCy, Math.max(0.5, 1.05 - i * 0.06));
    }
    if (i < 22) {
      const st = i / 21;
      const arcX = Math.round(aim.gunBaseX - aim.dirX * (st * 34));
      const arcY = Math.round(aim.gunBaseY - 4 - Math.sin(st * Math.PI) * 32 + st * 26);
      s.blitCentered(i < 14 ? sprites.shell_live : sprites.shell_spent, arcX, arcY, 0.92);
    }
    if (i < 24) {
      const floatY = Math.max(24, Math.round(victimCy - 10 - (i / 23) * 26));
      s.text(`-${dmg} TIM!`, victimCx, floatY, COL_DANGER_RED, { align: 'center' });
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 5: Frames 79..105 (27 frames = 1350ms) — Clean settled aftermath hold (coalesced losslessly!)
  const settledFinal = buildBaseCombatFrame(sprites, state, {
    gunTargetSeat: targetSeat,
    bannerText: dmgBanner,
    bannerColor: COL_DANGER_RED,
  });
  settledFinal.applyCrtScanlines(28);
  for (let i = 0; i < 27; i++) {
    frames.push({ surface: settledFinal, delayMs: FRAME_MS_ACTION });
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
    sfxSyncOffsetMs: 36 * FRAME_MS_ACTION,
    secondarySfxOffsetMs: 62 * FRAME_MS_ACTION,
  };
}

/**
 * 20 FPS PLAY-ONCE BLANK SHOT ANIMATION (104 frames @ 50ms = 5.20s, repeat = -1)!
 * - Frames 0..35 (1800ms): IDENTICAL suspense aiming as Live Shot (maximum tension!)
 * - Frame 36 (EXACT 1800ms SYNC with blank_shot.ogg!): Dry click + drifting cyan smoke + blue shell!
 * - Frames 60..103 (2200ms): Bold outcome banner (GIỮ LƯỢT vs ĐỔI LƯỢT) + calm settle!
 */
function renderFireBlankGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const vis = state.lastVisual;
  const targetSeat = vis.targetSeat ?? 1;
  const keptTurn = vis.actorSeat === targetSeat;
  const anchor = getSeatAnchor(state, targetSeat);
  const aim = getShotgunAimForSeat(state, targetSeat);
  const pointLeft = aim.pointLeft;
  const banner = keptTurn ? 'ĐẠN XANH - GIỮ LƯỢT' : 'ĐẠN XANH - ĐỔI LƯỢT';
  const outcomeColor = keptTurn ? COL_CRT_GREEN : COL_CRT_CYAN;
  const blankGun = pointLeft ? 'shotgun_fire_blank_left' : 'shotgun_fire_blank';
  const aimGun = pointLeft ? 'shotgun_idle_left' : 'shotgun_idle';
  const puffX = aim.muzzleX;
  const puffY = aim.muzzleY;
  const victimCx = anchor.cx;
  const victimCy = anchor.cy;

  const frames: GifFrameInput[] = [];
  const preShotState = buildPreShotState(state, targetSeat, 0);
  const shooterName = shortTickerName(state.players[vis.actorSeat]?.name ?? '', 74);
  const targetName = shortTickerName(state.players[targetSeat]?.name ?? '', 74);
  const aimTicker =
    vis.actorSeat === targetSeat
      ? `${shooterName} ĐANG TỰ CHĨA SÚNG VÀO MÌNH...`
      : `${shooterName} ĐANG NHẮM BẮN ${targetName}...`;

  // Phase 1: Frames 0..35 (36 frames * 50ms = 1800ms IDENTICAL suspense aim -> EXACT SFX SYNC!)
  // Uses preShotState so blank vs live shots are 100% indistinguishable until Frame 36!
  for (let f = 0; f < 36; f++) {
    const glideProgress = Math.min(1, f / 18);
    const glideDist = glideProgress * 10;
    const glideX = Math.round(glideDist * aim.dirX);
    const tremorY = f >= 24 ? (f % 2 === 0 ? -1 : 1) : f >= 16 && f % 4 === 0 ? 1 : 0;
    const glideY = Math.round(glideDist * aim.dirY) + tremorY;
    const aimBanner = f < 16 ? 'ĐANG NHẮM...' : f < 28 ? 'CHUẨN BỊ BẮN...' : 'BÓP CÒ!';
    const aimColor = f < 24 ? COL_AMBER : COL_DANGER_RED;
    const s = buildBaseCombatFrame(sprites, preShotState, {
      aimSeat: vis.actorSeat,
      gunTargetSeat: targetSeat,
      gunSpriteKey: aimGun,
      gunOffsetX: glideX,
      gunOffsetY: glideY,
      bannerText: aimBanner,
      bannerColor: aimColor,
      tickerText: aimTicker,
      tickerAccent: aimColor,
    });
    if (f >= 10 && sprites.vfx_scan_reticle) {
      const lockT = Math.min(1, (f - 10) / 18);
      const retScale = 1.45 - lockT * 0.5 + (f >= 28 && f % 2 === 0 ? 0.06 : 0);
      s.blitCentered(sprites.vfx_scan_reticle, victimCx, victimCy, retScale);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 2: Frames 36..59 (24 frames = 1200ms) — Blank shot + cyan smoke puff + blue shell arc!
  for (let i = 0; i < 24; i++) {
    const kick = i < 3 ? 4 : Math.max(0, 6 - i * 0.5);
    const s = buildBaseCombatFrame(sprites, state, {
      gunTargetSeat: targetSeat,
      gunSpriteKey: blankGun,
      gunOffsetX: Math.round(kick * aim.dirX),
      gunOffsetY: Math.round(kick * aim.dirY),
      bannerText: i < 8 ? 'ĐẠN XANH!' : banner,
      bannerColor: i < 8 ? COL_CRT_CYAN : outcomeColor,
      tickerAccent: outcomeColor,
    });
    if (i < 16) {
      const pt = i / 15;
      s.blitCentered(
        sprites.vfx_blank_puff,
        Math.round(puffX + aim.dirX * pt * 14),
        Math.round(puffY + aim.dirY * pt * 10 - pt * 12),
        0.75 + pt * 0.48
      );
    }
    if (i >= 3 && i < 22) {
      const st = (i - 3) / 18;
      const arcX = Math.round(aim.gunBaseX - aim.dirX * (st * 28));
      const arcY = Math.round(aim.gunBaseY - 2 - Math.sin(st * Math.PI) * 24 + st * 22);
      s.blitCentered(sprites.shell_blank, arcX, arcY, 0.92);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 3: Frames 60..103 (44 frames = 2200ms) — Clear outcome hold (coalesced losslessly!)
  const settledBlank = buildBaseCombatFrame(sprites, state, {
    gunTargetSeat: targetSeat,
    bannerText: banner,
    bannerColor: outcomeColor,
    tickerAccent: outcomeColor,
  });
  settledBlank.applyCrtScanlines(28);
  for (let i = 0; i < 44; i++) {
    frames.push({ surface: settledBlank, delayMs: FRAME_MS_ACTION });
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
    sfxSyncOffsetMs: 36 * FRAME_MS_ACTION,
    secondarySfxOffsetMs: 47 * FRAME_MS_ACTION,
  };
}

/**
 * 20 FPS PLAY-ONCE ITEM USE SPOTLIGHT ANIMATION (102 frames @ 50ms = 5.10s, repeat = -1)!
 * - Phase 1 (0..27 = 1400ms): Item reveal & energy charge-up!
 * - Phase 2 (28..69 = 2100ms): Full activation VFX (beer ejects shell at Frame 28 = 1400ms exact SFX sync!)
 * - Phase 3 (70..101 = 1600ms): Clean settled board hold!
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

  const itemBase = buildBaseCombatFrame(sprites, state, {
    bannerText,
    bannerColor: accent,
    tickerAccent: accent,
  });
  itemBase.drawPanel(118, 50, 84, 72, {
    bg: [10, 14, 20, 246],
    border: accent,
    accent,
  });

  // Phase 1: Frames 0..27 (1400ms) — Smooth lift-in & power charge!
  for (let i = 0; i < 28; i++) {
    const t = i / 27;
    const s = itemBase.clone();
    const zoom = 0.8 + Math.min(1, t * 1.4) * 1.15;
    const bobY = Math.round(Math.sin(t * Math.PI * 2) * 3);
    if (i >= 14 && sprites[vfxKey]) {
      const vt = (i - 14) / 13;
      s.blitCentered(sprites[vfxKey], 160, 84, 0.7 + vt * 0.5);
    }
    if (itemSprite) {
      s.blitCentered(itemSprite, 160, 84 + bobY, zoom);
    }
    s.text('KÍCH HOẠT...', 160, 110, accent, { align: 'center', shadow: false });
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 2: Frames 28..69 (42 frames = 2100ms) — Peak activation + Beer shell ejection right at Frame 28 (1400ms)!
  for (let i = 0; i < 42; i++) {
    const t = i / 41;
    const pulse = 1.0 + Math.sin(t * Math.PI * 4) * 0.18;
    const s = itemBase.clone();
    if (sprites[vfxKey]) {
      s.blitCentered(sprites[vfxKey], 160, 84, pulse);
    }
    if (itemSprite) {
      const zoom = 1.95 + Math.sin(t * Math.PI * 3) * 0.14;
      s.blitCentered(itemSprite, 160, 84, zoom);
    }
    if (vis.itemUsed === 'beer' && vis.ejectedShell && i < 28) {
      const bt = i / 27;
      const ej = vis.ejectedShell === 'live' ? sprites.shell_live : sprites.shell_blank;
      const arcX = Math.round(188 + bt * 26);
      const arcY = Math.round(86 - Math.sin(bt * Math.PI) * 26 + bt * 18);
      s.blitCentered(ej, arcX, arcY, 1.05);
    }
    const label =
      vis.itemUsed === 'beer' && vis.ejectedShell
        ? vis.ejectedShell === 'live'
          ? 'BỎ ĐẠN ĐỎ'
          : 'BỎ ĐẠN XANH'
        : vis.itemUsed === 'expired_meds'
          ? (vis.healDelta ?? 0) < 0
            ? 'MẤT -1 TIM'
            : `HỒI +${vis.healDelta ?? 0} TIM`
          : item?.shortName ?? 'ĐÃ DÙNG';
    s.text(truncatePixelText(label, 76, 1), 160, 110, COL_WHITE, { align: 'center', shadow: false });
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Phase 3: Frames 70..101 (32 frames = 1600ms) — Clean settled board hold (coalesced losslessly!)
  const settledItemBase = buildBaseCombatFrame(sprites, state);
  settledItemBase.applyCrtScanlines(28);
  for (let i = 0; i < 32; i++) {
    frames.push({ surface: settledItemBase, delayMs: FRAME_MS_ACTION });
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
    sfxSyncOffsetMs: 28 * FRAME_MS_ACTION,
  };
}

/**
 * 20 FPS DEDICATED ADRENALINE STEAL ANIMATION (108 frames @ 50ms = 5.40s, PLAY-ONCE)!
 * - Stage 1 (0..25 = 1300ms): Syringe Overdrive injection + neon pulse!
 * - Stage 2 (26..57 = 1600ms): Crackling lightning tether rips the stolen item across the table!
 * - Stage 3 (58..85 = 1400ms): Stolen item slams into center spotlight and activates immediately!
 * - Stage 4 (86..107 = 1100ms): Clean settled board hold!
 */
function renderAdrenalineStealGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const vis = state.lastVisual;
  const stolenId = vis.stolenItem ?? vis.itemUsed ?? 'magnifying_glass';
  const stolenMeta = ITEM_CATALOG[stolenId];
  const stolenSprite = sprites[stolenMeta.spriteKey];
  const adrSprite = sprites.item_adrenaline;

  const actor = state.players[vis.actorSeat] ?? state.players[0];
  const victimSeat = vis.stolenFromSeat ?? vis.targetSeat ?? (vis.actorSeat === 0 ? 1 : 0);
  const victim = state.players[victimSeat] ?? state.players[1] ?? state.players[0];

  const actorAnchor = getSeatAnchor(state, vis.actorSeat);
  const victimAnchor = getSeatAnchor(state, victimSeat);

  const vfxKey = (() => {
    switch (stolenId) {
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

  const frames: GifFrameInput[] = [];

  // Stage 1 (0..25 = 1300ms): Syringe Injection Overdrive!
  const adrStage1Base = buildBaseCombatFrame(sprites, state, {
    hideGun: true,
    bannerText: 'DÙNG ADRENALINE',
    bannerColor: COL_CRT_GREEN,
    tickerText: `${shortTickerName(actor.name, 74)} DÙNG ADRENALINE`,
    tickerAccent: COL_CRT_GREEN,
  });
  // Bake constant dark-emerald overdrive tint into Stage 1 base so unchanged pixels compress cleanly!
  adrStage1Base.fillRect(0, 20, NATIVE_W, 158, [10, 68, 34, 48]);

  for (let f = 0; f < 26; f++) {
    const t = f / 25;
    // Snappy 4-frame injection jolt at peak plunge (frames 12..15) instead of 14 full-screen shifts!
    const shakeX = f >= 12 && f <= 15 ? (f % 2 === 0 ? -2 : 2) : 0;
    const shakeY = f >= 12 && f <= 15 ? (f % 2 === 0 ? 1 : -1) : 0;
    let s = adrStage1Base.clone();

    if (sprites.vfx_heal_shock) {
      s.blitCentered(sprites.vfx_heal_shock, 160, 86, 0.95 + t * 0.6);
    }
    if (adrSprite) {
      const plungeY = Math.round(66 + Math.min(1, t * 1.25) * 22);
      s.blitCentered(adrSprite, 160, plungeY, 1.7 + Math.sin(t * Math.PI) * 0.5);
    }
    if (shakeX !== 0 || shakeY !== 0) {
      s = s.shifted(shakeX, shakeY);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Stage 2 (26..57 = 1600ms): Jagged Electric Tether + Physical Item Flight across the table!
  const adrStage2Base = buildBaseCombatFrame(sprites, state, {
    hideGun: true,
    bannerText: `LẤY ${stolenMeta.shortName}`,
    bannerColor: COL_CRT_CYAN,
    tickerText: `${shortTickerName(actor.name, 62)} LẤY ${stolenMeta.shortName} CỦA ${shortTickerName(victim.name, 62)}`,
    tickerAccent: COL_CRT_CYAN,
  });

  for (let i = 0; i < 32; i++) {
    const t = i / 31;
    const s = adrStage2Base.clone();

    const ix = Math.round(victimAnchor.cx + (160 - victimAnchor.cx) * Math.min(1, t * 1.12));
    const iy = Math.round(
      victimAnchor.cy + 12 + (92 - (victimAnchor.cy + 12)) * t - Math.sin(t * Math.PI) * 16
    );

    const drawBolt = (x0: number, y0: number, x1: number, y1: number, seed: number) => {
      const nodes = 10;
      let px = x0;
      let py = y0;
      for (let seg = 1; seg <= nodes; seg++) {
        const u = seg / nodes;
        const jitter = seg === nodes ? 0 : Math.round(Math.sin(seg * 3.1 + seed) * 7);
        const nx = Math.round(x0 + (x1 - x0) * u);
        const ny = Math.round(y0 + (y1 - y0) * u + jitter);
        const steps = Math.max(Math.abs(nx - px), Math.abs(ny - py), 1);
        for (let k = 0; k <= steps; k++) {
          const sx = Math.round(px + ((nx - px) * k) / steps);
          const sy = Math.round(py + ((ny - py) * k) / steps);
          s.fillRect(sx - 1, sy - 1, 3, 3, [56, 255, 130, 145]);
          s.fillRect(sx, sy, 1, 1, [225, 255, 245, 255]);
        }
        px = nx;
        py = ny;
      }
    };

    drawBolt(actorAnchor.cx, actorAnchor.cy, ix, iy, i * 1.8);
    drawBolt(ix, iy, victimAnchor.cx, victimAnchor.cy, i * 2.1 + 1.4);

    if (sprites.vfx_glitch_shatter) {
      s.blitCentered(sprites.vfx_glitch_shatter, ix, iy, 1.05 + (i % 2) * 0.18);
    }
    if (stolenSprite) {
      s.blitCentered(stolenSprite, ix, iy, 1.3 + t * 0.72);
    }

    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Stage 3 (58..85 = 1400ms): Stolen Item Locks In & Activates Immediately!
  const adrStage3Base = buildBaseCombatFrame(sprites, state, {
    bannerText: `DÙNG NGAY: ${stolenMeta.shortName}`,
    bannerColor: COL_CRT_GREEN,
    tickerText: `ADRENALINE: ${shortTickerName(actor.name, 68)} LẤY ${stolenMeta.shortName}`,
    tickerAccent: COL_CRT_GREEN,
  });
  adrStage3Base.drawPanel(120, 50, 80, 68, {
    bg: [8, 16, 18, 246],
    border: COL_CRT_GREEN,
    accent: COL_CRT_CYAN,
  });

  for (let i = 0; i < 28; i++) {
    const t = i / 27;
    const pulse = 1 + Math.sin(t * Math.PI * 3) * 0.16;
    const s = adrStage3Base.clone();
    if (sprites[vfxKey]) {
      s.blitCentered(sprites[vfxKey], 160, 84, pulse);
    }
    if (stolenSprite) {
      s.blitCentered(stolenSprite, 160, 84, 2.0 + Math.sin(t * Math.PI * 2) * 0.15);
    }
    if (stolenId === 'beer' && vis.ejectedShell && i < 20) {
      const bt = i / 19;
      const ej = vis.ejectedShell === 'live' ? sprites.shell_live : sprites.shell_blank;
      const arcY = Math.round(85 - Math.sin(bt * Math.PI) * 18);
      s.blitCentered(ej, Math.round(196 + bt * 18), arcY, 1);
    }
    s.applyCrtScanlines(28);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  // Stage 4 (86..107 = 1100ms): Clean settled board hold (coalesced losslessly!)
  const activeName = shortTickerName(state.players[state.currentTurn]?.name ?? '', 78);
  const settledAdr = buildBaseCombatFrame(sprites, state, {
    tickerText: `LƯỢT ${activeName} - CHỌN BẮN HOẶC DÙNG ĐỒ`,
    tickerAccent: COL_CRT_GREEN,
  });
  settledAdr.applyCrtScanlines(28);
  for (let i = 0; i < 22; i++) {
    frames.push({ surface: settledAdr, delayMs: FRAME_MS_ACTION });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `adrenaline_${state.matchId}_${vis.seq}.gif`,
    isAnimated: true,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_ACTION),
    durationMs: sumFrameDuration(frames),
    sfxSyncOffsetMs: 12 * FRAME_MS_ACTION,
    secondarySfxOffsetMs: 58 * FRAME_MS_ACTION,
  };
}

/**
 * 12.5 FPS CALM BETWEEN-ROUNDS PAUSE & READY-UP GIF (LOOPS FOREVER: repeat = 0)!
 * Gives players time to breathe, check round scores, banter in voice, and press Ready for Next Round!
 */
function renderBetweenRoundsGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const frames: GifFrameInput[] = [];
  const totalFrames = 20;
  const readyCount = getReadyCount(state);
  const totalPlayers = state.players.length;
  const nextRound = state.round + 1;
  const winnerName = state.intermissionWinnerName ?? state.players[0].name;

  for (let f = 0; f < totalFrames; f++) {
    const surface = new PixelSurface(NATIVE_W, NATIVE_H, [6, 9, 13, 255]);
    blitFullBg(surface, sprites.bg_table_normal, [120, 130, 145, 255]);
    surface.fillRect(0, 0, NATIVE_W, NATIVE_H, [6, 9, 14, 155]);

    const pulse = f % 6 < 3;

    // Header
    surface.fillRect(0, 0, NATIVE_W, 22, [7, 10, 14, 244]);
    surface.fillRect(0, 22, NATIVE_W, 1, pulse ? COL_AMBER : COL_CRT_GREEN);
    surface.text(`NGHỈ GIỮA HIỆP - XONG HIỆP ${state.round}/${state.maxRounds}`, 8, 7, COL_AMBER);
    surface.text(`SẴN SÀNG: ${readyCount}/${totalPlayers}`, NATIVE_W - 8, 7, COL_CRT_GREEN, {
      align: 'right',
    });

    // Winner Banner Box
    surface.drawPanel(16, 30, 288, 52, {
      bg: [10, 15, 22, 244],
      border: pulse ? COL_AMBER : COL_CRT_GREEN,
      accent: COL_CRT_GREEN,
    });
    surface.text(`HẾT HIỆP ${state.round}`, 160, 38, COL_AMBER, { align: 'center' });
    surface.text(
      `${truncatePixelText(winnerName, 145, 1)} THẮNG HIỆP NÀY`,
      160,
      53,
      COL_CRT_GREEN,
      { align: 'center' }
    );
    surface.text(
      `HIỆP ${nextRound}: HỒI ĐẦY TIM + PHÁT ĐỒ MỚI`,
      160,
      68,
      COL_CRT_CYAN,
      { align: 'center' }
    );

    // Player Score & Ready Cards
    const cardCount = state.players.length;
    const gap = 8;
    const totalW = 288;
    const cardW = Math.floor((totalW - gap * (cardCount - 1)) / cardCount);
    const startX = 16;

    for (let i = 0; i < cardCount; i++) {
      const p = state.players[i];
      const cx = startX + i * (cardW + gap);
      const cy = 90;
      const cardH = 80;
      const tier = getRankTierById(p.rankTierId || 1);

      surface.drawPanel(cx, cy, cardW, cardH, {
        bg: [10, 14, 20, 236],
        border: p.ready ? COL_CRT_GREEN : COL_AMBER,
        accent: tierColorRgba(tier),
      });

      surface.text(truncatePixelText(p.name, cardW - 10, 1), cx + cardW / 2, cy + 7, COL_WHITE, {
        align: 'center',
      });
      if (sprites[tier.spriteKey]) {
        surface.blitScaled(sprites[tier.spriteKey], cx + Math.floor(cardW / 2) - 10, cy + 19, 20, 20);
      }
      surface.text(`THẮNG: ${p.roundsWon} HIỆP`, cx + cardW / 2, cy + 43, COL_AMBER, {
        align: 'center',
      });

      surface.fillRect(cx + 6, cy + 56, cardW - 12, 16, p.ready ? [16, 48, 26, 240] : [36, 24, 10, 230]);
      surface.strokeRect(cx + 6, cy + 56, cardW - 12, 16, p.ready ? COL_CRT_GREEN : COL_AMBER, 1);
      surface.text(
        p.ready ? 'ĐÃ SẴN SÀNG' : 'CHỜ BẤM...',
        cx + cardW / 2,
        cy + 61,
        p.ready ? COL_CRT_GREEN : COL_AMBER,
        { align: 'center' }
      );
    }

    drawBottomTicker(
      surface,
      `BẤM [SẴN SÀNG HIỆP ${nextRound}] ĐỂ BẮT ĐẦU HIỆP MỚI`,
      pulse ? COL_CRT_GREEN : COL_AMBER
    );
    surface.applyCrtScanlines(26);
    frames.push({ surface, delayMs: FRAME_MS_IDLE });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_LOOP_FOREVER, OUTPUT_SCALE),
    filename: `round_break_${state.matchId}_${state.lastVisual.seq}.gif`,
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
 * 12.5 FPS VICTORY & PENALTY / RANK DELTA ENDGAME GIF (LOOPS FOREVER: repeat = 0)!
 */
function renderVictoryGif(sprites: SpriteLibrary, state: GameState): RenderedBoardMedia {
  const winnerSeat = state.winnerSeat ?? 0;
  const loserSeat = state.loserSeat ?? (winnerSeat === 0 ? 1 : 0);
  const winner = state.players[winnerSeat] ?? state.players[0];
  const loser = state.players[loserSeat] ?? state.players[1] ?? state.players[0];

  const frames: GifFrameInput[] = [];
  const totalFrames = 20;

  const scoreLine =
    state.players.length > 2
      ? `SỐNG SÓT (${state.players.length}P)`
      : `TỶ SỐ ${state.players[0].roundsWon} - ${state.players[1].roundsWon}`;

  const winTier = getRankTierById(state.settlement?.winnerTierId ?? winner.rankTierId ?? 1);
  const loseTier = getRankTierById(loser.rankTierId ?? 1);

  for (let f = 0; f < totalFrames; f++) {
    const surface = new PixelSurface(NATIVE_W, NATIVE_H, [6, 9, 13, 255]);
    blitFullBg(surface, sprites.bg_execution_victory);

    const pulse = f % 6 < 3;
    const bob = Math.round(Math.sin((f / totalFrames) * Math.PI * 2) * 2);

    surface.fillRect(0, 0, NATIVE_W, 24, [7, 10, 14, 238]);
    surface.fillRect(0, 24, NATIVE_W, 1, pulse ? COL_AMBER : COL_CRT_GREEN);
    surface.text(
      state.isRanked ? 'KẾT THÚC TRẬN XẾP HẠNG' : 'KẾT THÚC TRẬN ĐẤU',
      NATIVE_W / 2,
      8,
      COL_AMBER,
      { align: 'center' }
    );

    // Winner panel
    surface.drawPanel(10, 32, 144, 88, { border: COL_CRT_GREEN, accent: tierColorRgba(winTier) });
    const winBadgeSpr = sprites[winTier.largeSpriteKey] ?? sprites.winner_skull;
    surface.blitCentered(winBadgeSpr, 38, 72 + bob, 0.85);
    surface.text('CHIẾN THẮNG', 106, 40, COL_CRT_GREEN, { align: 'center' });
    surface.text(truncatePixelText(winner.name, 84, 1), 106, 55, COL_WHITE, { align: 'center' });
    surface.text(scoreLine, 106, 70, COL_AMBER, { align: 'center' });
    if (state.settlement && state.settlement.isRanked && state.settlement.winnerGain > 0) {
      surface.text(
        `+${state.settlement.winnerGain} ĐIỂM (${state.settlement.winnerBalance}Đ)`,
        106,
        85,
        COL_CRT_GREEN,
        { align: 'center' }
      );
      surface.text(
        state.settlement.promoted ? `LÊN ${winTier.shortName}!` : winTier.shortName,
        106,
        101,
        state.settlement.promoted ? COL_AMBER : tierColorRgba(winTier),
        { align: 'center' }
      );
    } else {
      surface.text(winTier.shortName, 106, 88, tierColorRgba(winTier), { align: 'center' });
    }

    // Loser panel
    surface.drawPanel(166, 32, 144, 88, { border: COL_DANGER_RED, accent: COL_DANGER_RED });
    surface.blitCentered(sprites.skull_dead, 194, 72, 0.9);
    surface.text('THUA CUỘC', 258, 40, COL_DANGER_RED, { align: 'center' });
    surface.text(
      truncatePixelText(
        state.players.length > 2 ? `${state.players.length - 1} NGƯỜI THUA` : loser.name,
        84,
        1
      ),
      258,
      55,
      COL_MUTED,
      { align: 'center' }
    );
    surface.text(
      state.isRanked ? `TRỪ ${state.rankStake} ĐIỂM` : 'ĐẤU THƯỜNG',
      258,
      74,
      state.isRanked ? COL_DANGER_RED : COL_MUTED,
      { align: 'center' }
    );
    surface.text(loseTier.shortName, 258, 92, tierColorRgba(loseTier), { align: 'center' });

    if (state.penalty) {
      surface.drawPanel(12, 128, 296, 42, {
        bg: [22, 10, 14, 236],
        border: pulse ? COL_DANGER_RED : COL_AMBER,
        accent: COL_AMBER,
      });
      surface.blitCentered(sprites.hud_penalty_wheel, 32, 149 + (f % 2), 1);
      surface.text(`HÌNH PHẠT: ${state.penalty.title}`, 54, 136, COL_AMBER);
      surface.text(truncatePixelText(state.penalty.detail, 246, 1), 54, 151, COL_WHITE);
    }

    drawBottomTicker(
      surface,
      `CHÚC MỪNG ${winner.name}! BẤM [TÁI ĐẤU] ĐỂ CHƠI TIẾP.`,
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
  segments = 32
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

/**
 * Deterministic suspenseful roulette seat schedule from Frame 22..105 that ALWAYS ends
 * with a dramatic near-miss on the seat before `winnerSeat`, then snaps onto `winnerSeat` at Frame 106!
 */
function buildRouletteTimeline(playerCount: number, winnerSeat: number): number[] {
  const n = Math.max(2, playerCount);
  const lockFrame = 106;
  // Step durations ramping up from turbo spin (2f) to dramatic slow ticks (11f near-miss)
  const stepDurations = [
    2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
    3, 3, 3, 3, 3, 3,
    4, 4, 4, 5, 5, 6, 8, 11,
  ];
  // Total steps = 24, total duration = 84 frames -> starts at frame 22, lands at frame 106!
  const totalSteps = stepDurations.length;
  // Choose startSeat so that the last step BEFORE lockFrame (step index totalSteps - 1) is (winnerSeat - 1) mod n
  // and step index totalSteps (at lockFrame) is winnerSeat!
  const startSeat = (((winnerSeat - totalSteps) % n) + n) % n;

  const timeline: number[] = new Array(144).fill(winnerSeat);
  for (let f = 0; f < 22; f++) {
    timeline[f] = -1; // Curtain boot phase (no seat highlighted yet)
  }
  let cursor = 22;
  for (let s = 0; s < totalSteps; s++) {
    const seat = (startSeat + s) % n;
    const dur = stepDurations[s];
    for (let k = 0; k < dur && cursor < lockFrame; k++) {
      timeline[cursor++] = seat;
    }
  }
  for (let f = lockFrame; f < 144; f++) {
    timeline[f] = winnerSeat;
  }
  return timeline;
}

/**
 * 20 FPS (144 frames × 50ms = 7.20s) CINEMATIC UNDERGROUND CRT FIRST-TURN ROULETTE (PLAY-ONCE)!
 * Act 1 (0..21):   Blast-door curtain opening & player tactical dossier slide-in
 * Act 2 (22..65):  Turbo spinning shotgun barrel + racing neon spotlight reticle
 * Act 3 (66..105): Exponential slowdown + suspense near-miss hold
 * Act 4 (106..143): Phosphor impact flash, camera shake, laser lock-on, & glowing starter reveal!
 */
function renderFirstTurnRouletteGif(
  sprites: SpriteLibrary,
  state: GameState
): RenderedBoardMedia {
  const totalFrames = 144; // 144 × 50ms = 7,200ms @ 20 FPS
  const lockFrame = 106;
  const winnerSeat = state.currentTurn;
  const winner = state.players[winnerSeat] ?? state.players[0];
  const n = state.players.length;
  const timeline = buildRouletteTimeline(n, winnerSeat);

  // Pre-build static backdrop once so GIF transparent delta encoding stays super fast & compact!
  const staticBg = new PixelSurface(NATIVE_W, NATIVE_H, [6, 9, 13, 255]);
  blitFullBg(staticBg, sprites.bg_combat_arena, [96, 108, 122, 255]);
  staticBg.fillRect(0, 0, NATIVE_W, NATIVE_H, [5, 8, 12, 168]);

  // Subtle tactical grid lines on dark floor
  for (let gx = 20; gx < NATIVE_W; gx += 40) {
    staticBg.fillRect(gx, 22, 1, NATIVE_H - 44, [24, 36, 46, 70]);
  }
  for (let gy = 40; gy < NATIVE_H - 22; gy += 36) {
    staticBg.fillRect(0, gy, NATIVE_W, 1, [24, 36, 46, 70]);
  }

  // Static top CRT header chrome
  staticBg.fillRect(0, 0, NATIVE_W, 20, [7, 10, 15, 246]);
  staticBg.text('QUAY NGẪU NHIÊN LƯỢT ĐẦU', 8, 6, COL_AMBER);
  staticBg.text(
    state.isRanked ? `XẾP HẠNG · ${n} NGƯỜI` : `${n} NGƯỜI CHƠI`,
    NATIVE_W - 8,
    6,
    COL_CRT_CYAN,
    { align: 'right' }
  );

  // Compute crisp player card positions (symmetrical around central roulette hub at 160, 96)
  const cardW = n <= 2 ? 96 : 94;
  const cardH = n <= 2 ? 92 : 60;
  const seatCards = state.players.map((p, idx) => {
    if (n <= 2) {
      const x = idx === 0 ? 12 : NATIVE_W - 12 - cardW;
      const y = 50;
      return { seat: idx, player: p, x, y, w: cardW, h: cardH, cx: x + cardW / 2, cy: y + cardH / 2 };
    }
    // 3-4 players: 4 corners framing central roulette ring
    const isLeft = idx === 0 || idx === 2;
    const isTop = idx === 0 || idx === 1;
    const x = isLeft ? 10 : NATIVE_W - 10 - cardW;
    const y = isTop ? 27 : 109;
    return { seat: idx, player: p, x, y, w: cardW, h: cardH, cx: x + cardW / 2, cy: y + cardH / 2 };
  });

  const hubCx = 160;
  const hubCy = 96;
  const winnerCard = seatCards[winnerSeat] ?? seatCards[0];
  const targetWinnerAngle = Math.atan2(winnerCard.cy - hubCy, winnerCard.cx - hubCx);

  // Precompute deterministic angle trajectory so the spinning shotgun eases smoothly into targetWinnerAngle!
  const totalSpins = Math.PI * 2 * 5; // 5 full dramatic rotations before locking on winner
  const startAngle = targetWinnerAngle - totalSpins;

  const frames: GifFrameInput[] = [];

  for (let f = 0; f < totalFrames; f++) {
    let s = staticBg.clone();

    const activeSeat = timeline[f];
    const isBoot = f < 22;
    const isLocked = f >= lockFrame;
    const isImpact = f >= lockFrame && f < lockFrame + 6;
    const isNearMiss = f >= 94 && f < lockFrame;

    // Animated top header separator line + chasing CRT lamps
    const headerAccent: RGBA = isLocked
      ? COL_CRT_GREEN
      : isNearMiss
        ? COL_DANGER_RED
        : f % 6 < 3
          ? COL_AMBER
          : COL_CRT_CYAN;
    s.fillRect(0, 20, NATIVE_W, 1, headerAccent);
    for (let lx = 8; lx < NATIVE_W - 8; lx += 16) {
      const lit = ((Math.floor(f / 2) + Math.floor(lx / 16)) % 4) === 0;
      const lampCol: RGBA = isLocked
        ? COL_CRT_GREEN
        : lit
          ? isNearMiss
            ? COL_DANGER_RED
            : COL_AMBER
          : [34, 44, 54, 255];
      s.fillRect(lx, 22, 4, 2, lampCol);
    }

    // Center roulette radar ring
    const ringRadius = isLocked ? 36 + Math.round(Math.sin((f - lockFrame) * 0.28) * 2) : 34;
    drawPixelRing(s, hubCx, hubCy, ringRadius, isLocked ? COL_CRT_GREEN : [54, 72, 90, 255], 1, 36);
    drawPixelRing(s, hubCx, hubCy, 24, isNearMiss ? COL_DANGER_RED : [34, 48, 62, 255], 1, 24);

    // Crosshair ticks around center hub
    const tickCol: RGBA = isLocked ? COL_CRT_GREEN : COL_AMBER;
    s.fillRect(hubCx - 42, hubCy, 6, 1, tickCol);
    s.fillRect(hubCx + 37, hubCy, 6, 1, tickCol);
    s.fillRect(hubCx, hubCy - 42, 1, 6, tickCol);
    s.fillRect(hubCx, hubCy + 37, 1, 6, tickCol);

    // Compute eased slide-in for Act 1 (Frames 4..18)
    const slideT = isBoot ? Math.max(0, Math.min(1, (f - 4) / 14)) : 1;
    const easeOut = 1 - Math.pow(1 - slideT, 3);

    // Draw all player dossier cards
    for (const c of seatCards) {
      const isLeft = c.cx < hubCx;
      const slideOffset = Math.round((1 - easeOut) * (isLeft ? -110 : 110));
      const x = c.x + slideOffset;
      const y = c.y;

      const isHighlighted = activeSeat === c.seat;
      const isWinnerLocked = isLocked && c.seat === winnerSeat;
      const isLoserDimmed = isLocked && c.seat !== winnerSeat;

      const borderCol: RGBA = isWinnerLocked
        ? f % 6 < 3
          ? COL_CRT_GREEN
          : COL_AMBER
        : isHighlighted
          ? isNearMiss
            ? COL_DANGER_RED
            : COL_AMBER
          : isLoserDimmed
            ? [32, 38, 46, 255]
            : COL_BORDER_STEEL;

      const bgCol: RGBA = isWinnerLocked
        ? [14, 34, 22, 246]
        : isHighlighted
          ? [28, 24, 12, 242]
          : isLoserDimmed
            ? [8, 10, 14, 232]
            : [10, 14, 20, 236];

      s.drawPanel(x, y, c.w, c.h, {
        bg: bgCol,
        border: borderCol,
        accent: isWinnerLocked ? COL_AMBER : isHighlighted ? COL_CRT_GREEN : undefined,
      });

      if (isHighlighted || isWinnerLocked) {
        // Outer neon spotlight frame
        s.strokeRect(
          x - 2,
          y - 2,
          c.w + 4,
          c.h + 4,
          isWinnerLocked ? COL_CRT_GREEN : isNearMiss ? COL_DANGER_RED : COL_AMBER,
          1
        );
      }

      const portrait = getFighterPortrait(sprites, state, c.seat, false, isHighlighted);
      const tier = getRankTierById(c.player.rankTierId ?? 1);
      const tierBadge = sprites[tier.spriteKey];

      if (n <= 2) {
        const pSize = 42;
        const px = x + Math.floor((c.w - pSize) / 2);
        const py = y + 10;
        s.fillRect(px - 1, py - 1, pSize + 2, pSize + 2, [6, 9, 13, 255]);
        if (portrait) s.blitScaled(portrait, px, py, pSize, pSize);
        s.strokeRect(px - 1, py - 1, pSize + 2, pSize + 2, borderCol, 1);
        if (tierBadge) s.blitScaled(tierBadge, x + 5, y + 5, 11, 11);

        s.text(
          truncatePixelText(c.player.name.toUpperCase(), c.w - 10, 1),
          x + Math.floor(c.w / 2),
          y + 58,
          isWinnerLocked ? COL_AMBER : isLoserDimmed ? COL_MUTED : COL_WHITE,
          { align: 'center' }
        );
        const subLabel = isWinnerLocked
          ? 'ĐI TRƯỚC!'
          : isHighlighted
            ? 'ĐANG NHẮM...'
            : `GHẾ #${c.seat + 1}`;
        s.text(
          subLabel,
          x + Math.floor(c.w / 2),
          y + 73,
          isWinnerLocked ? COL_CRT_GREEN : isHighlighted ? COL_AMBER : COL_MUTED,
          { align: 'center' }
        );
      } else {
        const pSize = 30;
        const px = x + 6;
        const py = y + 15;
        s.fillRect(px - 1, py - 1, pSize + 2, pSize + 2, [6, 9, 13, 255]);
        if (portrait) s.blitScaled(portrait, px, py, pSize, pSize);
        s.strokeRect(px - 1, py - 1, pSize + 2, pSize + 2, borderCol, 1);

        s.text(
          truncatePixelText(c.player.name.toUpperCase(), c.w - 44, 1),
          x + 41,
          y + 15,
          isWinnerLocked ? COL_AMBER : isLoserDimmed ? COL_MUTED : COL_WHITE
        );
        if (tierBadge) s.blitScaled(tierBadge, x + 41, y + 29, 10, 10);
        const statusTag = isWinnerLocked
          ? 'ĐI TRƯỚC!'
          : isHighlighted
            ? 'NHẮM!'
            : `GHẾ #${c.seat + 1}`;
        s.text(
          statusTag,
          x + 54,
          y + 31,
          isWinnerLocked ? COL_CRT_GREEN : isHighlighted ? COL_AMBER : COL_MUTED
        );
      }

      if (isLoserDimmed) {
        s.fillRect(x, y, c.w, c.h, [4, 6, 10, 128]);
      }
    }

    // Laser pointer beam from center hub to active target seat
    if (activeSeat >= 0) {
      const targetC = seatCards[activeSeat];
      if (targetC) {
        const laserCol: RGBA = isLocked
          ? COL_CRT_GREEN
          : isNearMiss
            ? COL_DANGER_RED
            : [255, 194, 58, 190];
        drawPixelLine(s, hubCx, hubCy, targetC.cx, targetC.cy, laserCol, isLocked ? 2 : 1);
        if (sprites.vfx_scan_reticle) {
          const retScale = isLocked ? 0.95 : isNearMiss ? 0.85 : 0.72;
          s.blitCentered(sprites.vfx_scan_reticle, targetC.cx, targetC.cy, retScale);
        }
      }
    }

    // Center spinning Shotgun Barrel (Act 2..4)
    if (!isBoot && sprites.shotgun_right) {
      let gunAngle = targetWinnerAngle;
      if (!isLocked) {
        // Cubic ease-out spin from frame 22..106 so barrel decelerates right into winner!
        const spinT = Math.max(0, Math.min(1, (f - 22) / (lockFrame - 22)));
        const easedSpin = 1 - Math.pow(1 - spinT, 3);
        gunAngle = startAngle + totalSpins * easedSpin;
      } else if (f < lockFrame + 6) {
        // Tiny recoil kick on lock-on
        gunAngle = targetWinnerAngle + (f % 2 === 0 ? 0.08 : -0.05);
      }
      s.blitCenteredRotated(sprites.shotgun_right, hubCx, hubCy, gunAngle, 0.72);
    } else if (isBoot && sprites.vfx_scan_reticle) {
      const bootSpin = (f / 22) * Math.PI * 2;
      s.blitCenteredRotated(sprites.vfx_scan_reticle, hubCx, hubCy, bootSpin, 1.1);
    }

    // Expanding shockwave + crisp spark burst right when roulette locks onto winner!
    if (isLocked && f < lockFrame + 22) {
      const age = f - lockFrame;
      drawPixelRing(s, hubCx, hubCy, 14 + age * 4, COL_CRT_GREEN, 2, 28);
      drawPixelRing(s, winnerCard.cx, winnerCard.cy, 12 + age * 3, COL_AMBER, 1, 20);
      for (let sp = 0; sp < 10; sp++) {
        const a = (sp / 10) * Math.PI * 2 + age * 0.14;
        const dist = 10 + age * 2.4;
        const sx = Math.round(winnerCard.cx + Math.cos(a) * dist);
        const sy = Math.round(winnerCard.cy + Math.sin(a) * dist);
        s.fillRect(sx, sy, 2, 2, sp % 2 === 0 ? COL_AMBER : COL_CRT_GREEN);
      }
    }

    // Hero Starter Reveal Banner (Act 4, Frames 110..143)
    if (f >= lockFrame + 4) {
      const bannerW = 228;
      const bannerH = 26;
      const bx = Math.floor((NATIVE_W - bannerW) / 2);
      const by = n <= 2 ? 148 : 146;
      s.drawPanel(bx, by, bannerW, bannerH, {
        bg: [8, 22, 14, 248],
        border: f % 6 < 3 ? COL_CRT_GREEN : COL_AMBER,
        accent: COL_AMBER,
      });
      s.text('NGƯỜI ĐI LƯỢT ĐẦU TIÊN', 160, by + 4, COL_AMBER, { align: 'center' });
      s.text(
        truncatePixelText(winner.name.toUpperCase(), bannerW - 14, 1),
        160,
        by + 15,
        COL_CRT_GREEN,
        { align: 'center' }
      );
    }

    // Bottom suspense progress bar & ticker
    if (!isLocked) {
      const barW = 140;
      const barX = Math.floor((NATIVE_W - barW) / 2);
      const barY = 171;
      const pct = Math.max(0, Math.min(1, f / lockFrame));
      s.fillRect(barX, barY, barW, 4, [16, 22, 30, 240]);
      s.fillRect(barX, barY, Math.round(barW * pct), 4, isNearMiss ? COL_DANGER_RED : COL_AMBER);
    }

    const tickerText = isBoot
      ? 'KHỞI ĐỘNG BÀN QUAY CHỌN NGƯỜI KHAI HỎA...'
      : !isLocked
        ? isNearMiss
          ? 'SẮP DỪNG! AI SẼ LÀ NGƯỜI CẦM SÚNG ĐẦU TIÊN?'
          : 'ĐANG QUAY NGẪU NHIÊN NGƯỜI ĐI TRƯỚC...'
        : `${winner.name.toUpperCase()} ĐI TRƯỚC! CHUẨN BỊ NẠP ĐẠN HIỆP 1...`;
    drawBottomTicker(s, tickerText, isLocked ? COL_CRT_GREEN : isNearMiss ? COL_DANGER_RED : COL_AMBER);

    // Act 1 Blast-door steel shutter opening (Frames 0..15)
    if (f < 16) {
      const openPct = f / 15;
      const shutterH = Math.round((NATIVE_H / 2) * (1 - openPct * openPct));
      if (shutterH > 0) {
        s.fillRect(0, 0, NATIVE_W, shutterH, [12, 16, 22, 255]);
        s.fillRect(0, shutterH - 2, NATIVE_W, 2, COL_AMBER);
        s.fillRect(0, NATIVE_H - shutterH, NATIVE_W, shutterH, [12, 16, 22, 255]);
        s.fillRect(0, NATIVE_H - shutterH, NATIVE_W, 2, COL_AMBER);
      }
    }

    // Impact phosphor flash & 4-frame camera shake right on lock-on!
    if (isImpact) {
      const flashAlpha = Math.max(0, 125 - (f - lockFrame) * 24);
      if (flashAlpha > 0) {
        s.fillRect(0, 0, NATIVE_W, NATIVE_H, [180, 255, 200, flashAlpha]);
      }
      if (f < lockFrame + 4) {
        const amp = 4 - (f - lockFrame);
        s = s.shifted(f % 2 === 0 ? -amp : amp, f % 2 === 0 ? amp : -amp);
      }
    }

    s.applyCrtScanlines(24);
    frames.push({ surface: s, delayMs: FRAME_MS_ACTION });
  }

  return {
    buffer: encodeAnimatedGif(frames, GIF_PLAY_ONCE, OUTPUT_SCALE),
    filename: `first_turn_${state.matchId}_${state.lastVisual.seq}.gif`,
    isAnimated: true,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: frames.length,
    fps: Math.round(1000 / FRAME_MS_ACTION),
    durationMs: sumFrameDuration(frames),
    sfxSyncOffsetMs: lockFrame * FRAME_MS_ACTION,
  };
}

/**
 * Renders a crisp, instant (~12ms) static 640x400 PNG snapshot of the current settled combat board.
 * Swapping a finished play-once GIF to this PNG when unlocking controls permanently prevents Discord
 * from replaying the previous turn's GIF when a player clicks buttons!
 */
export function renderStaticBoardSnapshot(state: GameState): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();
  const activeName = shortTickerName(state.players[state.currentTurn]?.name ?? '', 78);
  const tickerText = state.barrelSawed
    ? `NÒNG ĐÃ CƯA X2 - LƯỢT ${activeName}`
    : `LƯỢT ${activeName} - CHỌN BẮN HOẶC DÙNG ĐỒ`;
  const surface = buildBaseCombatFrame(sprites, state, {
    tickerText,
    tickerAccent: state.barrelSawed ? COL_DANGER_RED : COL_CRT_GREEN,
  });
  surface.applyCrtScanlines(28);
  return {
    buffer: surface.upscaleNearest(OUTPUT_SCALE).toPngBuffer(),
    filename: `settled_${state.matchId}_${state.lastVisual.seq}.png`,
    isAnimated: false,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: 1,
    fps: 0,
    durationMs: 0,
  };
}

export function renderGameBoard(
  state: GameState,
  opts?: { forceStatic?: boolean }
): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();

  if (state.phase === 'lobby') {
    return renderLobbyGif(sprites, state);
  }
  if (state.phase === 'round_intermission') {
    return renderBetweenRoundsGif(sprites, state);
  }
  if (state.phase === 'finished') {
    return renderVictoryGif(sprites, state);
  }

  if (opts?.forceStatic) {
    return renderStaticBoardSnapshot(state);
  }

  switch (state.lastVisual.kind) {
    case 'first_turn':
      return renderFirstTurnRouletteGif(sprites, state);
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
    case 'adrenaline_steal':
      return renderAdrenalineStealGif(sprites, state);
    default:
      return renderStaticBoardSnapshot(state);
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
      ? 'ĐẠN ĐỎ (GÂY MẤT TIM)'
      : intel.shellType === 'blank'
        ? 'ĐẠN XANH (KHÔNG NỔ)'
        : intel.kind === 'inverter'
          ? 'ĐÃ ĐỔI MÀU VIÊN ĐẠN'
          : 'KHÔNG CÓ TÍN HIỆU';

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
      ? 'BẮN ĐỐI THỦ HOẶC DÙNG CƯA SẮT'
      : intel.shellType === 'blank'
        ? 'TỰ BẮN MÌNH ĐỂ GIỮ LƯỢT'
        : 'GHI NHỚ KỸ TRƯỚC KHI BẮN';
  surface.text(truncatePixelText(tip, 150, 1), 80, 64, COL_WHITE);

  surface.fillRect(4, h - 18, w - 8, 14, [15, 20, 28, 255]);
  surface.text('TIN NHẮN RIÊNG - CHỈ MÌNH BẠN THẤY', w / 2, h - 14, COL_MUTED, {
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
 * Renders a 640x400 Top-9 Ranked Leaderboard PNG card with Rank Tier Emblems.
 */
export function renderLeaderboardCard(
  entries: PlayerLedgerEntry[],
  serverName = 'SERVER'
): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();
  const surface = new PixelSurface(NATIVE_W, NATIVE_H, [7, 10, 14, 255]);
  blitFullBg(surface, sprites.bg_execution_victory, [110, 118, 130, 255]);
  surface.fillRect(0, 0, NATIVE_W, NATIVE_H, [6, 9, 13, 185]);

  // Header
  surface.fillRect(0, 0, NATIVE_W, 22, [8, 12, 18, 245]);
  surface.fillRect(0, 22, NATIVE_W, 1, COL_AMBER);
  surface.text('BẢNG XẾP HẠNG CÒ QUAY', 8, 7, COL_AMBER);
  surface.text(truncatePixelText(serverName, 104, 1), NATIVE_W - 8, 7, COL_CRT_CYAN, {
    align: 'right',
  });

  // Table frame
  surface.drawPanel(6, 27, NATIVE_W - 12, 147, {
    bg: [9, 13, 19, 238],
    border: COL_BORDER_STEEL,
    accent: COL_CRT_GREEN,
  });

  // Column labels
  surface.fillRect(8, 29, NATIVE_W - 16, 12, [16, 22, 32, 245]);
  surface.text('#', 13, 32, COL_MUTED);
  surface.text('NGƯỜI CHƠI', 32, 32, COL_MUTED);
  surface.text('BẬC HẠNG', 142, 32, COL_CRT_CYAN);
  surface.text('ĐIỂM', 230, 32, COL_AMBER, { align: 'right' });
  surface.text('T/B', 276, 32, COL_CRT_GREEN, { align: 'right' });
  surface.text('CHUỖI', 310, 32, COL_CRT_CYAN, { align: 'right' });

  const top = entries.slice(0, 9);
  if (top.length === 0) {
    surface.text('CHƯA CÓ AI ĐẤU XẾP HẠNG - HÃY MỞ BÀN ĐỂ LÊN BẢNG', 160, 96, COL_MUTED, {
      align: 'center',
    });
  } else {
    for (let i = 0; i < top.length; i++) {
      const e = top[i];
      const tier = getRankTierForPoints(e.points);
      const tierCol = tierColorRgba(tier);
      const ry = 44 + i * 14;
      if (i % 2 === 0) {
        surface.fillRect(8, ry - 1, NATIVE_W - 16, 13, [14, 19, 27, 175]);
      }
      const rankCol: RGBA =
        i === 0 ? COL_AMBER : i === 1 ? COL_CRT_CYAN : i === 2 ? COL_CRT_GREEN : COL_WHITE;
      surface.text(`#${i + 1}`, 12, ry + 3, rankCol);
      surface.text(truncatePixelText(e.name, 96, 1), 32, ry + 3, i === 0 ? COL_AMBER : COL_WHITE);

      const badge = sprites[tier.spriteKey];
      if (badge) {
        surface.blitScaled(badge, 140, ry, 12, 12);
      }
      surface.text(truncatePixelText(tier.shortName, 58, 1), 155, ry + 3, tierCol);
      surface.text(`${e.points}`, 230, ry + 3, COL_AMBER, { align: 'right' });
      surface.text(`${e.wins}/${e.losses}`, 276, ry + 3, COL_CRT_GREEN, { align: 'right' });
      surface.text(`X${e.winStreak}`, 310, ry + 3, COL_CRT_CYAN, { align: 'right' });
    }
  }

  drawBottomTicker(
    surface,
    'MỖI TRẬN ĐẶT 2 ĐIỂM - DÙNG /COQUAY RANK XEM 8 BẬC',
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

/**
 * Renders a 640x400 Pixel Art Player Rank Profile & Full 8-Tier Rank Ladder Showcase PNG!
 */
export function renderRankProfileCard(params: {
  playerName: string;
  entry?: PlayerLedgerEntry;
  serverRank: number;
  totalPlayers: number;
}): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();
  const points = params.entry?.points ?? 0;
  const wins = params.entry?.wins ?? 0;
  const losses = params.entry?.losses ?? 0;
  const bestStreak = params.entry?.bestStreak ?? 0;
  const tier = getRankTierForPoints(points);
  const tierCol = tierColorRgba(tier);
  const winRate = wins + losses > 0 ? Math.round((wins / (wins + losses)) * 100) : 0;

  const surface = new PixelSurface(NATIVE_W, NATIVE_H, [7, 10, 14, 255]);
  blitFullBg(surface, sprites.bg_lobby, [100, 110, 125, 255]);
  surface.fillRect(0, 0, NATIVE_W, NATIVE_H, [6, 9, 14, 185]);

  // Header
  surface.fillRect(0, 0, NATIVE_W, 22, [8, 12, 18, 245]);
  surface.fillRect(0, 22, NATIVE_W, 1, tierCol);
  surface.text('HỒ SƠ XẾP HẠNG CÒ QUAY', 8, 7, tierCol);
  surface.text(
    params.serverRank > 0 ? `HẠNG #${params.serverRank}/${params.totalPlayers}` : 'CHƯA XẾP HẠNG',
    NATIVE_W - 8,
    7,
    COL_AMBER,
    { align: 'right' }
  );

  // Top Player Showcase Panel (y=27..94)
  surface.drawPanel(8, 27, 304, 67, {
    bg: [10, 14, 21, 242],
    border: tierCol,
    accent: COL_AMBER,
  });

  // Big 48x48 Rank Emblem on Left
  surface.fillRect(15, 34, 54, 54, [7, 10, 15, 255]);
  surface.strokeRect(15, 34, 54, 54, tierCol, 1);
  const lgBadge = sprites[tier.largeSpriteKey] ?? sprites[tier.spriteKey];
  if (lgBadge) {
    surface.blitCentered(lgBadge, 42, 61, 1);
  }

  surface.text(truncatePixelText(params.playerName, 140, 1), 78, 34, COL_WHITE);
  surface.text(`BẬC: ${tier.shortName}`, 78, 46, tierCol);
  surface.text(`${points} ĐIỂM`, 304, 34, COL_AMBER, { align: 'right' });
  surface.text(`${wins}T/${losses}B (${winRate}%)`, 304, 46, COL_CRT_GREEN, { align: 'right' });
  surface.text(`CHUỖI: ${bestStreak}`, 304, 58, COL_CRT_CYAN, { align: 'right' });

  surface.text(truncatePixelText(tier.tagline, 145, 1), 78, 58, COL_MUTED);

  // Progress bar to next tier
  const barX = 78;
  const barY = 72;
  const barW = 224;
  const barH = 12;
  surface.fillRect(barX, barY, barW, barH, [16, 22, 32, 255]);
  surface.strokeRect(barX, barY, barW, barH, [60, 72, 88, 255], 1);

  if (tier.nextPoints !== null) {
    const span = Math.max(1, tier.nextPoints - tier.minPoints);
    const pct = Math.max(0, Math.min(1, (points - tier.minPoints) / span));
    const fillW = Math.round((barW - 2) * pct);
    if (fillW > 0) {
      surface.fillRect(barX + 1, barY + 1, fillW, barH - 2, tierCol);
    }
    const nextTier = getRankTierById(tier.id + 1);
    surface.text(
      `${points}/${tier.nextPoints} ĐIỂM -> ${nextTier.shortName}`,
      barX + barW / 2,
      barY + 3,
      COL_WHITE,
      { align: 'center' }
    );
  } else {
    surface.fillRect(barX + 1, barY + 1, barW - 2, barH - 2, COL_CRT_GREEN);
    surface.text('ĐẠT BẬC CAO NHẤT: CHỦ SÒNG', barX + barW / 2, barY + 3, [6, 12, 8, 255], {
      align: 'center',
      shadow: false,
    });
  }

  // Bottom 8-Tier Rank Ladder Grid (4x2, y=99..174)
  const cellW = 73;
  const cellH = 35;
  const gapX = 4;
  const gapY = 5;
  const gridX = 8;
  const gridY = 99;

  for (let i = 0; i < RANK_TIERS.length; i++) {
    const t = RANK_TIERS[i];
    const col = i % 4;
    const row = Math.floor(i / 4);
    const cx = gridX + col * (cellW + gapX);
    const cy = gridY + row * (cellH + gapY);
    const isCurrent = t.id === tier.id;
    const cRgba = tierColorRgba(t);

    surface.drawPanel(cx, cy, cellW, cellH, {
      bg: isCurrent ? [18, 32, 24, 246] : [10, 14, 20, 232],
      border: isCurrent ? COL_CRT_GREEN : [48, 56, 68, 255],
      accent: isCurrent ? COL_AMBER : cRgba,
    });

    surface.text(t.shortName, cx + Math.floor(cellW / 2), cy + 5, cRgba, { align: 'center' });
    const spr = sprites[t.spriteKey];
    if (spr) {
      surface.blitScaled(spr, cx + 6, cy + 16, 15, 15);
    }
    surface.text(`${t.minPoints}+ ĐIỂM`, cx + 24, cy + 20, isCurrent ? COL_CRT_GREEN : COL_MUTED);
  }

  drawBottomTicker(
    surface,
    'MỖI NGƯỜI ĐẶT 2 ĐIỂM - BÀN 4 NGƯỜI THẮNG CỘNG 6 ĐIỂM',
    tierCol
  );
  surface.applyCrtScanlines(26);

  return {
    buffer: surface.upscaleNearest(OUTPUT_SCALE).toPngBuffer(),
    filename: `rank_${Date.now()}.png`,
    isAnimated: false,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: 1,
    fps: 0,
    durationMs: 0,
  };
}

/**
 * Renders a crisp 640x400 4x4 Pixel Art Avatar Gallery Card showing all 16 selectable avatars
 * clearly numbered #01..#16 with their names and highlighting the currently selected avatar.
 */
export function renderAvatarGalleryCard(params: {
  selectedSpriteKey?: string;
  playerName?: string;
  isFirstSetup?: boolean;
}): RenderedBoardMedia {
  const sprites = loadSpriteLibrary();
  const selected = getAvatarMeta(params.selectedSpriteKey);
  const surface = new PixelSurface(NATIVE_W, NATIVE_H, [7, 10, 14, 255]);
  blitFullBg(surface, sprites.bg_lobby, [90, 100, 118, 255]);
  surface.fillRect(0, 0, NATIVE_W, NATIVE_H, [6, 9, 14, 200]);

  // Header (concise left & right labels with generous gap — zero overlap!)
  surface.fillRect(0, 0, NATIVE_W, 18, [8, 12, 18, 248]);
  surface.fillRect(0, 18, NATIVE_W, 1, COL_CRT_GREEN);
  const title = params.isFirstSetup ? 'TẠO HỒ SƠ MỚI' : '16 ẢNH ĐẠI DIỆN';
  surface.text(title, 8, 5, COL_CRT_GREEN);
  surface.text(
    `ĐÃ CHỌN: #${String(selected.id).padStart(2, '0')} ${selected.name.toUpperCase()}`,
    NATIVE_W - 8,
    5,
    COL_AMBER,
    { align: 'right' }
  );

  // 4x4 Avatar Grid (y=20..178 -> 4 rows of 38px + 2px gap, clear breathing room above footer line!)
  const cols = 4;
  const cellW = 74;
  const cellH = 38;
  const gapX = 4;
  const gapY = 2;
  const startX = 6;
  const startY = 20;

  for (let i = 0; i < AVATAR_CATALOG.length; i++) {
    const meta = AVATAR_CATALOG[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cx = startX + col * (cellW + gapX);
    const cy = startY + row * (cellH + gapY);
    const isSelected = meta.spriteKey === selected.spriteKey;

    surface.drawPanel(cx, cy, cellW, cellH, {
      bg: isSelected ? [18, 40, 26, 252] : [10, 14, 20, 240],
      border: isSelected ? COL_CRT_GREEN : [52, 62, 76, 255],
      accent: isSelected ? COL_AMBER : [36, 44, 56, 255],
    });

    // Portrait cleanly centered at top, with #01..#16 badge at top-left
    const spr = sprites[meta.spriteKey];
    const iconSize = 24;
    const ix = cx + Math.floor((cellW - iconSize) / 2);
    const iy = cy + 2;
    surface.fillRect(ix - 1, iy - 1, iconSize + 2, iconSize + 2, [6, 8, 12, 255]);
    if (spr) {
      surface.blitScaled(spr, ix, iy, iconSize, iconSize);
    }
    surface.strokeRect(
      ix - 1,
      iy - 1,
      iconSize + 2,
      iconSize + 2,
      isSelected ? COL_CRT_GREEN : [42, 50, 64, 255],
      1
    );

    const numLabel = `#${String(meta.id).padStart(2, '0')}`;
    surface.text(numLabel, cx + 4, cy + 4, isSelected ? COL_AMBER : COL_CRT_CYAN);

    // Full-width bottom name strip (70px wide -> fits full Vietnamese avatar names cleanly!)
    surface.text(
      truncatePixelText(meta.name.toUpperCase(), cellW - 6, 1),
      cx + Math.floor(cellW / 2),
      cy + 28,
      isSelected ? COL_AMBER : COL_WHITE,
      { align: 'center' }
    );
  }

  const footer = params.playerName
    ? `TÊN: ${truncatePixelText(params.playerName.toUpperCase(), 80, 1)} - CHỌN ẢNH Ở DANH SÁCH DƯỚI`
    : 'CHỌN MỘT MẪU TỪ #01 ĐẾN #16 Ở DANH SÁCH DƯỚI';
  drawBottomTicker(surface, footer, COL_CRT_GREEN);
  surface.applyCrtScanlines(22);

  return {
    buffer: surface.upscaleNearest(OUTPUT_SCALE).toPngBuffer(),
    filename: `avatars_${selected.id}_${Date.now()}.png`,
    isAnimated: false,
    loops: false,
    width: NATIVE_W * OUTPUT_SCALE,
    height: NATIVE_H * OUTPUT_SCALE,
    frameCount: 1,
    fps: 0,
    durationMs: 0,
  };
}
