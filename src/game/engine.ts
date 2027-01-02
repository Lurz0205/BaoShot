import crypto from 'node:crypto';
import {
  ALL_ITEM_IDS,
  DEFAULT_AVATAR_SPRITE,
  ITEM_CATALOG,
  type ActionResult,
  type GameMode,
  type GameState,
  type ItemId,
  type PlayerSeat,
  type PlayerState,
  type PrivateIntel,
  type ShellType,
  type SoundEffectKind,
} from './types';
import {
  BLANK_OPPONENT_QUIPS,
  BLANK_SELF_QUIPS,
  LIVE_HIT_OPPONENT_QUIPS,
  LIVE_HIT_SELF_QUIPS,
  PENALTY_POOL,
  pickRandom,
  pickTts,
  pushFeed,
} from './dialogue';

import { RANK_STAKE_POINTS } from './economy';

/** Cryptographically unbiased uniform RNG in [0, 1) used by default for all game randomness. */
export function secureRng(): number {
  return crypto.randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;
}

export interface CreateMatchOptions {
  matchId: string;
  channelId: string;
  guildId?: string;
  hostId: string;
  hostName: string;
  hostAvatarSprite?: string;
  hostRankTierId?: number;
  hostRankPoints?: number;
  mode: GameMode;
  invitedOpponent?: {
    id: string;
    name: string;
    avatarSprite?: string;
    rankTierId?: number;
    rankPoints?: number;
  };
  maxRounds?: 1 | 3;
  maxPlayers?: number; // 2..4 for multi
  isRanked?: boolean;
  enablePenalty?: boolean;
  rng?: () => number;
}

const MAX_ITEMS_PER_PLAYER = 6;
const SEAT_AVATARS = [
  DEFAULT_AVATAR_SPRITE,
  'avatar_02',
  'avatar_03',
  'avatar_04',
] as const;

export function getRoundConfig(
  round: number,
  maxRounds = 3,
  playerCount = 2
): {
  maxHp: number;
  itemsPerReload: number;
  minShells: number;
  maxShells: number;
} {
  // Strictly enforce 3..7 shells across ALL modes, rounds, and player counts!
  if (maxRounds === 1) {
    const isMulti3Plus = playerCount >= 3;
    return {
      maxHp: isMulti3Plus ? 3 : 4,
      itemsPerReload: 2,
      minShells: isMulti3Plus ? 5 : 4,
      maxShells: isMulti3Plus ? 7 : 6,
    };
  }

  const isMulti3Plus = playerCount >= 3;
  if (round <= 1) {
    return {
      maxHp: 3,
      itemsPerReload: 1,
      minShells: isMulti3Plus ? 4 : 3,
      maxShells: isMulti3Plus ? 6 : 5,
    };
  }
  if (round === 2) {
    return {
      maxHp: 4,
      itemsPerReload: 2,
      minShells: isMulti3Plus ? 5 : 4,
      maxShells: isMulti3Plus ? 7 : 6,
    };
  }
  return {
    maxHp: 5,
    itemsPerReload: 3,
    minShells: 5,
    maxShells: 7,
  };
}

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function generateRack(
  round: number,
  rng: () => number = secureRng,
  maxRounds = 3,
  playerCount = 2
): { chamber: ShellType[]; liveCount: number; blankCount: number } {
  const cfg = getRoundConfig(round, maxRounds, playerCount);
  const minS = Math.max(3, Math.min(7, cfg.minShells));
  const maxS = Math.max(minS, Math.min(7, cfg.maxShells));
  const total = minS + Math.floor(rng() * (maxS - minS + 1));

  // Guarantee at least 1 live ('đạn đỏ') AND at least 1 blank ('đạn xanh') in every rack!
  const minLive = Math.max(1, Math.floor(total * 0.35));
  const maxLive = Math.min(total - 1, Math.ceil(total * 0.65));
  const rawLive =
    minLive + Math.floor(rng() * Math.max(1, maxLive - minLive + 1));
  const liveCount = Math.max(1, Math.min(total - 1, rawLive));
  const blankCount = total - liveCount;

  const shells: ShellType[] = [
    ...Array<ShellType>(liveCount).fill('live'),
    ...Array<ShellType>(blankCount).fill('blank'),
  ];

  return {
    chamber: shuffle(shells, rng),
    liveCount,
    blankCount,
  };
}

function dealItemsToPlayer(
  player: PlayerState,
  count: number,
  rng: () => number
): ItemId[] {
  const added: ItemId[] = [];
  for (let i = 0; i < count; i++) {
    if (player.items.length >= MAX_ITEMS_PER_PLAYER) break;
    const picked = pickRandom(ALL_ITEM_IDS, rng);
    player.items.push(picked);
    added.push(picked);
  }
  return added;
}

export function getReadyCount(state: GameState): number {
  return state.players.filter((p) => Boolean(p.id) && p.ready).length;
}

export function getSeatedCount(state: GameState): number {
  return state.players.filter((p) => Boolean(p.id)).length;
}

export function getAliveSeats(state: GameState): PlayerSeat[] {
  return state.players
    .filter((p) => Boolean(p.id) && p.hp > 0)
    .map((p) => p.seat);
}

export function getPlayerSeatById(state: GameState, userId: string): PlayerSeat | null {
  for (const p of state.players) {
    if (p.id && p.id === userId) return p.seat;
  }
  return null;
}

/**
 * Returns the next alive player seat clockwise after `seat`.
 * In 2-player games this is always the opposite seat (0 <-> 1).
 */
export function getNextAliveSeat(state: GameState, fromSeat: PlayerSeat): PlayerSeat {
  const n = state.players.length;
  for (let offset = 1; offset <= n; offset++) {
    const idx = (fromSeat + offset) % n;
    if (state.players[idx].id && state.players[idx].hp > 0) {
      return idx;
    }
  }
  return fromSeat;
}

export function getOpponentSeat(seat: PlayerSeat, state?: GameState): PlayerSeat {
  if (state) {
    return getNextAliveSeat(state, seat);
  }
  return seat === 0 ? 1 : 0;
}

export function getAliveOpponents(state: GameState, actorSeat: PlayerSeat): PlayerState[] {
  return state.players.filter(
    (p) => Boolean(p.id) && p.seat !== actorSeat && p.hp > 0
  );
}

/**
 * Creates a new match in the pre-game Ready Lobby (Solo, 1v1 PvP, or 2-4 Player Multi).
 */
export function createMatch(opts: CreateMatchOptions): GameState {
  const maxRounds: 1 | 3 = opts.maxRounds ?? (opts.mode === 'multi' ? 1 : 3);
  const maxPlayers =
    opts.mode === 'multi'
      ? Math.min(4, Math.max(2, opts.maxPlayers ?? 4))
      : 2;
  const isRanked = opts.isRanked ?? true;
  const rankStake = isRanked ? RANK_STAKE_POINTS : 0;
  const cfg = getRoundConfig(1, maxRounds, maxPlayers);

  const players: PlayerState[] = [];

  // Seat 0: Host
  players.push({
    seat: 0,
    id: opts.hostId,
    name: opts.hostName,
    isBot: false,
    ready: false,
    avatarSprite: opts.hostAvatarSprite || SEAT_AVATARS[0],
    rankTierId: opts.hostRankTierId ?? 1,
    rankPoints: opts.hostRankPoints ?? 0,
    hp: cfg.maxHp,
    maxHp: cfg.maxHp,
    items: [],
    cuffed: false,
    jammed: false,
    roundsWon: 0,
  });

  if (opts.mode === 'dealer') {
    players.push({
      seat: 1,
      id: 'DEALER_BOT',
      name: 'Chủ Sòng',
      isBot: true,
      ready: true, // Bot Dealer is already ready (1/2)
      avatarSprite: 'dealer_idle',
      rankTierId: 8, // Chủ Sòng always holds Rank 8 badge!
      rankPoints: 100,
      hp: cfg.maxHp,
      maxHp: cfg.maxHp,
      items: [],
      cuffed: false,
      jammed: false,
      roundsWon: 0,
    });
  } else if (opts.mode === 'pvp') {
    players.push({
      seat: 1,
      id: opts.invitedOpponent?.id ?? '',
      name: opts.invitedOpponent?.name ?? 'Chờ đối thủ',
      isBot: false,
      ready: false,
      avatarSprite: opts.invitedOpponent?.avatarSprite || SEAT_AVATARS[1],
      rankTierId: opts.invitedOpponent?.rankTierId ?? 1,
      rankPoints: opts.invitedOpponent?.rankPoints ?? 0,
      hp: cfg.maxHp,
      maxHp: cfg.maxHp,
      items: [],
      cuffed: false,
      jammed: false,
      roundsWon: 0,
    });
  } else {
    // Multiplayer 2..4 seats
    for (let s = 1; s < maxPlayers; s++) {
      players.push({
        seat: s,
        id: '',
        name: `Ghế trống #${s + 1}`,
        isBot: false,
        ready: false,
        avatarSprite: SEAT_AVATARS[s % SEAT_AVATARS.length],
        rankTierId: 1,
        rankPoints: 0,
        hp: cfg.maxHp,
        maxHp: cfg.maxHp,
        items: [],
        cuffed: false,
        jammed: false,
        roundsWon: 0,
      });
    }
  }

  const modeTag =
    opts.mode === 'dealer'
      ? 'Chơi đơn với Chủ Sòng'
      : opts.mode === 'pvp'
        ? 'Đấu 1v1'
        : `Đấu nhiều người (tối đa ${maxPlayers} người)`;
  const roundTag = maxRounds === 1 ? 'Đấu 1 hiệp' : 'Đấu 3 hiệp';
  const rankTag = isRanked ? `, đấu Rank cược ${rankStake} điểm` : ', đấu thường không tính điểm';

  const now = Date.now();
  const state: GameState = {
    matchId: opts.matchId,
    channelId: opts.channelId,
    guildId: opts.guildId,
    mode: opts.mode,
    phase: 'lobby',
    round: 1,
    maxRounds,
    maxPlayers,
    isRanked,
    rankStake,
    enablePenalty: opts.enablePenalty ?? true,
    players,
    currentTurn: 0,
    chamber: [],
    rackLiveTotal: 0,
    rackBlankTotal: 0,
    spentShells: [],
    barrelSawed: false,
    pendingAdrenaline: false,
    feed: [
      `Đã mở bàn ${modeTag} (${roundTag}${rankTag}).`,
      opts.mode === 'dealer'
        ? `Chủ Sòng đã sẵn sàng. ${opts.hostName} hãy bấm Sẵn Sàng để bắt đầu.`
        : `Mỗi người hãy bấm Sẵn Sàng. Khi đủ người, bàn sẽ tự động bắt đầu.`,
    ],
    lastVisual: {
      kind: 'idle',
      actorSeat: 0,
      seq: 1,
    },
    createdAt: now,
    updatedAt: now,
  };

  return state;
}

export function startRoundRack(
  state: GameState,
  rng: () => number = secureRng,
  isNewRound = false
): Array<{ seat: PlayerSeat; items: ItemId[] }> {
  const cfg = getRoundConfig(state.round, state.maxRounds, state.players.length);
  if (isNewRound) {
    for (const p of state.players) {
      p.hp = cfg.maxHp;
      p.maxHp = cfg.maxHp;
      p.items = [];
      p.cuffed = false;
      p.jammed = false;
    }
  } else {
    // Expire any unused Cigarettes whenever the rack resets/reloads
    for (const p of state.players) {
      if (p.items.length > 0) {
        p.items = p.items.filter((id) => id !== 'cigarettes');
      }
    }
  }

  const rack = generateRack(state.round, rng, state.maxRounds, state.players.length);
  state.chamber = rack.chamber;
  state.rackLiveTotal = rack.liveCount;
  state.rackBlankTotal = rack.blankCount;
  state.spentShells = [];
  state.barrelSawed = false;
  state.pendingAdrenaline = false;

  const dealtItems: Array<{ seat: PlayerSeat; items: ItemId[] }> = [];
  if (cfg.itemsPerReload > 0) {
    for (const p of state.players) {
      if (p.id && p.hp > 0) {
        const added = dealItemsToPlayer(p, cfg.itemsPerReload, rng);
        dealtItems.push({ seat: p.seat, items: added });
      }
    }
  }
  return dealtItems;
}

function finalizeMatchStart(
  state: GameState,
  rng: () => number
): ActionResult {
  // Trim any empty seats in multiplayer if started early (e.g. 3/4 players ready)
  // while preserving each player's chosen custom avatarSprite!
  if (state.mode === 'multi') {
    const activePlayers = state.players.filter((p) => Boolean(p.id) && p.ready);
    activePlayers.forEach((p, idx) => {
      p.seat = idx;
      if (!p.avatarSprite) {
        p.avatarSprite = SEAT_AVATARS[idx % SEAT_AVATARS.length];
      }
    });
    state.players = activePlayers;
    state.maxPlayers = activePlayers.length;
  }

  state.phase = 'playing';
  state.round = 1;
  // Truly randomize who goes first across ALL modes (including Solo vs Chủ Sòng!)
  state.currentTurn = Math.floor(rng() * state.players.length);
  const dealtItems = startRoundRack(state, rng, true);

  const starter = state.players[state.currentTurn].name;
  const roster = state.players.map((p) => p.name).join(' vs ');
  const roundLabel =
    state.maxRounds === 1 ? 'Trận 1 hiệp' : `Hiệp 1/${state.maxRounds}`;
  const totalShells = state.chamber.length;

  state.feed = [
    `${roster} đều đã sẵn sàng. Đang quay ngẫu nhiên người đi trước...`,
    `${roundLabel}: Bàn chuẩn bị phát đồ và nạp ${totalShells} viên đạn. Người đi trước: ${starter}.`,
  ];
  state.lastVisual = {
    kind: 'first_turn',
    actorSeat: state.currentTurn,
    dealtItems,
    seq: state.lastVisual.seq + 1,
  };
  state.pendingTransition = {
    kind: 'start_match_reload',
    nextRound: 1,
    nextStarterSeat: state.currentTurn,
  };
  state.updatedAt = Date.now();

  return {
    ok: true,
    state,
    hasPendingTransition: true,
    ttsNarration: 'Đang quay ngẫu nhiên người đi lượt đầu tiên.',
  };
}

/**
 * Player submits their display name via Modal and marks themselves Ready in the pre-game lobby.
 * Auto-starts when all seats (maxPlayers/maxPlayers) are Ready!
 */
export function setPlayerNameAndReady(
  state: GameState,
  userId: string,
  rawName: string,
  rng: () => number = secureRng,
  rankInfo?: { tierId: number; points: number },
  avatarSprite?: string
): ActionResult {
  if (state.phase !== 'lobby') {
    return {
      ok: false,
      error: 'Trận đấu đã bắt đầu hoặc đã kết thúc nên không thể đăng ký thêm. Bạn hãy chờ ván sau hoặc mở bàn mới.',
      state,
    };
  }

  const cleanName = rawName.trim().replace(/\s+/g, ' ').slice(0, 18);
  if (!cleanName) {
    return {
      ok: false,
      error: 'Tên hiển thị đang bị trống. Bạn hãy bấm lại nút Sẵn Sàng và nhập ít nhất một ký tự.',
      state,
    };
  }

  let seat = getPlayerSeatById(state, userId);

  if (seat === null) {
    if (state.mode === 'dealer') {
      return {
        ok: false,
        error: `Đây là bàn chơi đơn của ${state.players[0].name} với Chủ Sòng nên bạn không thể vào. Hãy dùng lệnh /coquay để tự mở bàn mới.`,
        state,
      };
    }

    const emptySeat = state.players.find((p) => !p.id);
    if (!emptySeat) {
      return {
        ok: false,
        error: 'Bàn này đã đủ người chơi rồi. Bạn hãy chờ ván sau hoặc dùng lệnh /coquay để mở bàn mới.',
        state,
      };
    }
    emptySeat.id = userId;
    seat = emptySeat.seat;
  }

  state.players[seat].name = cleanName;
  state.players[seat].ready = true;
  if (avatarSprite) {
    state.players[seat].avatarSprite = avatarSprite;
  }
  if (rankInfo) {
    state.players[seat].rankTierId = rankInfo.tierId;
    state.players[seat].rankPoints = rankInfo.points;
  }
  state.lastVisual = {
    kind: 'idle',
    actorSeat: seat,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();

  const readyCount = getReadyCount(state);
  if (readyCount < state.maxPlayers) {
    state.feed = pushFeed(
      state.feed,
      `${cleanName} đã sẵn sàng (${readyCount}/${state.maxPlayers}).`
    );
    return {
      ok: true,
      state,
      ttsNarration: pickTts('lobbyReadyOne', { name: cleanName }, rng),
    };
  }

  return finalizeMatchStart(state, rng);
}

/**
 * Allows the host of a Multiplayer lobby (e.g. 2/4 or 3/4 ready) to start immediately without waiting for seat 4.
 */
export function startMultiMatchNow(
  state: GameState,
  userId: string,
  rng: () => number = secureRng
): ActionResult {
  if (state.phase !== 'lobby' || state.mode !== 'multi') {
    return {
      ok: false,
      error: 'Nút bắt đầu sớm chỉ dùng được khi đang ở phòng chờ của bàn nhiều người.',
      state,
    };
  }
  if (state.players[0].id !== userId) {
    return {
      ok: false,
      error: `Chỉ chủ bàn là ${state.players[0].name} mới có thể bấm bắt đầu sớm. Bạn hãy nhắc chủ bàn bấm nút này.`,
      state,
    };
  }
  const readyCount = getReadyCount(state);
  if (readyCount < 2) {
    return {
      ok: false,
      error: 'Cần có ít nhất 2 người đã bấm sẵn sàng thì mới bắt đầu được. Hãy chờ thêm người vào bàn.',
      state,
    };
  }
  return finalizeMatchStart(state, rng);
}

export function togglePlayerUnready(
  state: GameState,
  userId: string
): ActionResult {
  if (state.phase !== 'lobby') {
    return {
      ok: false,
      error: 'Trận đấu đã bắt đầu nên không thể bỏ sẵn sàng nữa.',
      state,
    };
  }
  const seat = getPlayerSeatById(state, userId);
  if (seat === null) {
    return {
      ok: false,
      error: 'Bạn chưa ngồi vào bàn này nên không có trạng thái sẵn sàng để hủy.',
      state,
    };
  }
  state.players[seat].ready = false;
  const count = getReadyCount(state);
  state.feed = pushFeed(
    state.feed,
    `${state.players[seat].name} vừa hủy sẵn sàng (${count}/${state.maxPlayers}).`
  );
  state.lastVisual = {
    kind: 'idle',
    actorSeat: seat,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();
  return { ok: true, state };
}

/** Convenience wrapper used by rematch/tests */
export function joinPvpLobby(
  state: GameState,
  userId: string,
  userName: string,
  rng: () => number = secureRng
): ActionResult {
  return setPlayerNameAndReady(state, userId, userName, rng);
}

function advanceTurn(
  state: GameState,
  rng: () => number
): { cuffedVictimName?: string } {
  const actor = state.players[state.currentTurn];
  if (actor.jammed) {
    actor.jammed = false;
  }

  let candidate = getNextAliveSeat(state, state.currentTurn);
  const nextPlayer = state.players[candidate];

  // If the next alive player is cuffed, skip them once!
  if (nextPlayer.seat !== state.currentTurn && nextPlayer.cuffed) {
    nextPlayer.cuffed = false;
    const afterSkipped = getNextAliveSeat(state, candidate);
    state.currentTurn = afterSkipped;
    state.feed = pushFeed(
      state.feed,
      `${nextPlayer.name} đang bị còng tay nên mất lượt này. ${state.players[afterSkipped].name} được đi tiếp.`
    );
    return { cuffedVictimName: nextPlayer.name };
  }

  state.currentTurn = candidate;
  void rng;
  return {};
}

function checkPostActionOutcome(
  state: GameState,
  lastVictimSeat: PlayerSeat | undefined,
  rng: () => number
): {
  eventType: 'none' | 'finish_match' | 'round_break' | 'reload_rack';
  eliminatedSeat?: PlayerSeat;
  eliminatedName?: string;
  aliveLeft?: number;
} {
  const aliveSeats = getAliveSeats(state);

  // Check if round/match ended (<= 1 survivor left!)
  if (aliveSeats.length <= 1) {
    const roundWinnerSeat = aliveSeats[0] ?? state.currentTurn;
    const roundWinner = state.players[roundWinnerSeat];
    const loserSeat =
      lastVictimSeat !== undefined && lastVictimSeat !== roundWinnerSeat
        ? lastVictimSeat
        : state.players.find((p) => p.seat !== roundWinnerSeat)?.seat ?? 0;

    roundWinner.roundsWon += 1;

    const winsNeeded = Math.ceil(state.maxRounds / 2);
    if (roundWinner.roundsWon >= winsNeeded || state.round >= state.maxRounds) {
      // Queue finish_match so the LETHAL SHOT GIF plays in full FIRST,
      // then transitions cleanly into the Victory / Endgame menu!
      state.pendingTransition = {
        kind: 'finish_match',
        nextRound: state.round,
        roundWinnerSeat,
        roundWinnerName: roundWinner.name,
        loserSeat,
        nextStarterSeat: roundWinnerSeat,
      };
      state.feed = pushFeed(
        state.feed,
        `${roundWinner.name} đã thắng trận đấu. Bàn đang tổng kết kết quả.`
      );
      return { eventType: 'finish_match' };
    }

    // Match continues -> Queue a calm Round Break intermission screen AFTER the lethal shot GIF!
    // Players will pause, see the round score, and press [Sẵn sàng Hiệp tiếp] when ready!
    state.pendingTransition = {
      kind: 'round_break',
      nextRound: state.round + 1,
      roundWinnerSeat,
      roundWinnerName: roundWinner.name,
      loserSeat,
      nextStarterSeat: loserSeat,
    };
    state.feed = pushFeed(
      state.feed,
      `Hiệp ${state.round} kết thúc. ${roundWinner.name} là người thắng hiệp này.`
    );
    return { eventType: 'round_break' };
  }

  // In Multiplayer (3-4 players), announce if the victim just got eliminated while >= 2 remain alive
  let eliminatedSeat: PlayerSeat | undefined;
  let eliminatedName: string | undefined;
  if (
    lastVictimSeat !== undefined &&
    state.players[lastVictimSeat].hp <= 0 &&
    state.players.length > 2
  ) {
    eliminatedSeat = lastVictimSeat;
    eliminatedName = state.players[lastVictimSeat].name;
    state.feed = pushFeed(
      state.feed,
      `${eliminatedName} đã hết tim và bị loại. Trên bàn còn lại ${aliveSeats.length} người.`
    );
  }

  // Check if chamber is now empty -> Queue Reload Shuffle cutscene!
  if (state.chamber.length === 0) {
    state.pendingTransition = {
      kind: 'reload_rack',
      nextRound: state.round,
      nextStarterSeat: state.currentTurn, // updated after advanceTurn
    };
    return {
      eventType: 'reload_rack',
      eliminatedSeat,
      eliminatedName,
      aliveLeft: aliveSeats.length,
    };
  }

  void rng;
  return {
    eventType: 'none',
    eliminatedSeat,
    eliminatedName,
    aliveLeft: aliveSeats.length,
  };
}

/**
 * Executes a queued transition AFTER the triggering shot/item GIF + audio finish playing:
 * - `finish_match` -> opens Victory / Endgame screen (after the lethal shot GIF finishes!)
 * - `round_break` -> pauses on Between-Rounds Ready-Up screen (so players aren't rushed into next round!)
 * - `reload_rack` -> plays the 27-frame Reload Shuffle GIF + deals new items!
 */
export function applyPendingTransition(
  state: GameState,
  rng: () => number = secureRng
): ActionResult {
  const pending = state.pendingTransition;
  if (!pending || state.phase !== 'playing') {
    return { ok: false, error: 'Không có chuyển cảnh nào đang chờ.', state };
  }

  state.pendingTransition = undefined;

  if (pending.kind === 'finish_match') {
    const winSeat = pending.roundWinnerSeat ?? 0;
    const loseSeat = pending.loserSeat ?? getOpponentSeat(winSeat, state);
    const roundWinner = state.players[winSeat];
    const roundLoser = state.players[loseSeat];

    state.phase = 'finished';
    state.winnerSeat = winSeat;
    state.loserSeat = loseSeat;
    if (state.enablePenalty) {
      state.penalty = pickRandom(PENALTY_POOL, rng);
    }

    const scoreSummary = state.players
      .map((p) => `${p.name} ${p.roundsWon}`)
      .join(' - ');
    state.feed = pushFeed(
      state.feed,
      `Trận đấu kết thúc. ${roundWinner.name} giành chiến thắng chung cuộc (${scoreSummary}).`
    );
    state.lastVisual = {
      kind: 'victory',
      actorSeat: winSeat,
      targetSeat: loseSeat,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();

    const penText = state.penalty
      ? ` Hình phạt dành cho ${roundLoser?.name ?? 'người thua'} là: ${state.penalty.title}.`
      : '';
    const tts = `${pickTts('victory', { winner: roundWinner.name }, rng)}${penText}`;

    return {
      ok: true,
      state,
      triggerDealerTurn: false,
      soundEffect: 'victory',
      soundDelayMs: 2600,
      voiceCue: {
        matchSentenceKey: `win:${winSeat}`,
        clipId: pickRandom(['endgame_win_1', 'endgame_win_2'], rng),
        fallbackText: tts,
      },
      ttsNarration: tts,
    };
  }

  if (pending.kind === 'round_break') {
    const winSeat = pending.roundWinnerSeat ?? 0;
    const roundWinner = pending.roundWinnerName ?? state.players[winSeat].name;

    state.phase = 'round_intermission';
    state.intermissionWinnerName = roundWinner;
    state.intermissionNextStarterSeat = pending.nextStarterSeat;

    // Reset ready flags: Bots are auto-ready, humans click [Sẵn sàng Hiệp tiếp] at their own pace!
    for (const p of state.players) {
      p.ready = p.isBot;
    }

    state.feed = pushFeed(
      state.feed,
      `${roundWinner} đã thắng hiệp ${state.round}. Mọi người hãy bấm Sẵn Sàng Hiệp ${pending.nextRound} để chơi tiếp.`
    );
    state.lastVisual = {
      kind: 'round_break',
      actorSeat: winSeat,
      roundWinnerName: roundWinner,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();

    return {
      ok: true,
      state,
      triggerDealerTurn: false,
      voiceCue: {
        matchSentenceKey: `roundwin:${winSeat}`,
        clipId: pickRandom(['round_break_1', 'round_break_2'], rng),
      },
      ttsNarration: `${roundWinner} vừa thắng hiệp ${state.round}. Mọi người bấm sẵn sàng để sang hiệp ${pending.nextRound} nhé.`,
    };
  }

  if (pending.kind === 'start_match_reload') {
    const starter = state.players[state.currentTurn].name;
    const totalShells = state.chamber.length;
    const roundLabel =
      state.maxRounds === 1 ? 'Trận 1 hiệp' : `Hiệp 1/${state.maxRounds}`;
    state.feed = pushFeed(
      state.feed,
      `${roundLabel}: Bàn vừa phát đồ và nạp ${totalShells} viên vào băng đạn. Lượt đầu thuộc về ${starter}.`
    );
    state.lastVisual = {
      kind: 'reload',
      actorSeat: state.currentTurn,
      dealtItems: state.lastVisual.dealtItems,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      triggerDealerTurn:
        state.phase === 'playing' && state.players[state.currentTurn].isBot,
      soundEffect: 'reload',
      soundDelayMs: 250,
      voiceCue: {
        clipId: pickRandom(['match_start_1', 'match_start_2'], rng),
      },
      ttsNarration: pickTts(
        'matchStart',
        {
          total: totalShells,
          starter,
        },
        rng
      ),
    };
  }

  // Reload new rack within the same round
  const hadCigarettes = state.players.some((p) => p.items.includes('cigarettes'));
  const dealtItems = startRoundRack(state, rng, false);
  const nextName = state.players[state.currentTurn].name;
  const totalShells = state.chamber.length;
  const cigNote = hadCigarettes ? ' Thuốc Lá chưa dùng đã tự mất đi.' : '';
  state.feed = pushFeed(
    state.feed,
    `Băng đạn đã hết.${cigNote} Bàn phát thêm đồ và nạp ${totalShells} viên mới. Tới lượt ${nextName}.`
  );
  state.lastVisual = {
    kind: 'reload',
    actorSeat: state.currentTurn,
    dealtItems,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();

  return {
    ok: true,
    state,
    triggerDealerTurn:
      state.phase === 'playing' && state.players[state.currentTurn].isBot,
    soundEffect: 'reload',
    soundDelayMs: 250,
    voiceCue: {
      clipId: pickRandom(['reload_1', 'reload_2', 'reload_3'], rng),
    },
    ttsNarration: pickTts(
      'reloadRack',
      {
        total: totalShells,
        next: nextName,
      },
      rng
    ),
  };
}

/**
 * Called during `round_intermission` when a seated player clicks [Sẵn sàng Hiệp tiếp].
 * Once all players are ready, starts the next round with the full Round Clear + Reload Shuffle GIF!
 */
export function setPlayerReadyForNextRound(
  state: GameState,
  userId: string,
  rng: () => number = secureRng
): ActionResult {
  if (state.phase !== 'round_intermission') {
    return {
      ok: false,
      error: 'Hiện tại bàn không ở màn hình nghỉ giữa hiệp nên không cần bấm nút này.',
      state,
    };
  }
  const seat = getPlayerSeatById(state, userId);
  if (seat === null) {
    return {
      ok: false,
      error: 'Bạn không ngồi trong bàn này nên không thể bấm sẵn sàng thay người khác.',
      state,
    };
  }

  state.players[seat].ready = true;
  const readyCount = getReadyCount(state);
  const total = state.players.length;

  if (readyCount < total) {
    state.feed = pushFeed(
      state.feed,
      `${state.players[seat].name} đã sẵn sàng cho hiệp ${state.round + 1} (${readyCount}/${total}).`
    );
    state.lastVisual = {
      kind: 'round_break',
      actorSeat: seat,
      roundWinnerName: state.intermissionWinnerName,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return { ok: true, state };
  }

  // Everyone is ready -> launch the Next Round with dramatic Round Clear + Reload Shuffle GIF!
  const prevWinner = state.intermissionWinnerName ?? state.players[0].name;
  const nextStarter = state.intermissionNextStarterSeat ?? 0;

  state.phase = 'playing';
  state.round += 1;
  state.currentTurn = nextStarter;
  state.intermissionWinnerName = undefined;
  state.intermissionNextStarterSeat = undefined;
  const dealtItems = startRoundRack(state, rng, true);

  const starterName = state.players[state.currentTurn].name;
  const totalShells = state.chamber.length;
  state.feed = pushFeed(
    state.feed,
    `Bắt đầu hiệp ${state.round}/${state.maxRounds}. Mọi người hồi đầy tim, nhận đồ mới và nạp ${totalShells} viên đạn. Lượt đầu của ${starterName}.`
  );
  state.lastVisual = {
    kind: 'round_clear',
    actorSeat: state.currentTurn,
    roundWinnerName: prevWinner,
    dealtItems,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();

  return {
    ok: true,
    state,
    triggerDealerTurn:
      state.phase === 'playing' && state.players[state.currentTurn].isBot,
    soundEffect: 'reload',
    soundDelayMs: 450,
    voiceCue: {
      clipId: pickRandom(['next_round_1', 'next_round_2'], rng),
    },
    ttsNarration: pickTts(
      'nextRound',
      {
        winner: prevWinner,
        round: state.round,
        total: totalShells,
        next: starterName,
      },
      rng
    ),
  };
}

/**
 * Fires the shotgun. BOTH blank and live shells ALWAYS pass turn to the next alive player
 * (unless the next player is Handcuffed).
 * `target` can be `'self'`, `'opponent'` (next alive opponent), or an explicit `PlayerSeat` index.
 */
export function shootShotgun(
  state: GameState,
  actorUserId: string,
  target: 'self' | 'opponent' | PlayerSeat,
  rng: () => number = secureRng
): ActionResult {
  if (state.phase !== 'playing') {
    return {
      ok: false,
      error: 'Trận đấu chưa bắt đầu hoặc đã kết thúc nên không thể bắn lúc này.',
      state,
    };
  }
  if (state.pendingTransition) {
    return {
      ok: false,
      error: 'Bàn đang chuyển lượt và nạp băng đạn mới. Bạn hãy đợi vài giây rồi thao tác tiếp.',
      state,
    };
  }

  const actorSeat = getPlayerSeatById(state, actorUserId);
  if (actorSeat === null) {
    return {
      ok: false,
      error: 'Bạn không ngồi trong bàn này nên không thể bắn. Hãy dùng lệnh /coquay để mở bàn mới.',
      state,
    };
  }
  if (actorSeat !== state.currentTurn) {
    return {
      ok: false,
      error: `Chưa tới lượt của bạn. Hãy chờ ${state.players[state.currentTurn].name} bắn xong rồi bấm lại.`,
      state,
    };
  }
  if (state.chamber.length === 0) {
    startRoundRack(state, rng, false);
  }

  state.pendingAdrenaline = false;
  let targetSeat: PlayerSeat;
  if (target === 'self') {
    targetSeat = actorSeat;
  } else if (target === 'opponent') {
    targetSeat = getNextAliveSeat(state, actorSeat);
  } else {
    if (
      target < 0 ||
      target >= state.players.length ||
      !state.players[target].id ||
      state.players[target].hp <= 0
    ) {
      return {
        ok: false,
        error: 'Người chơi bạn chọn đã hết tim hoặc không còn trên bàn. Hãy chọn mục tiêu khác.',
        state,
      };
    }
    targetSeat = target;
  }

  const isSelf = targetSeat === actorSeat;
  const actor = state.players[actorSeat];
  const victim = state.players[targetSeat];

  const shell = state.chamber.shift()!;
  state.spentShells.push(shell);

  const wasSawed = state.barrelSawed;
  const damage = shell === 'live' ? (wasSawed ? 2 : 1) : 0;
  state.barrelSawed = false;

  let ttsNarration = '';
  if (shell === 'live') {
    victim.hp = Math.max(0, victim.hp - damage);
    const quip = isSelf
      ? pickRandom(LIVE_HIT_SELF_QUIPS, rng)
      : pickRandom(LIVE_HIT_OPPONENT_QUIPS, rng);
    const sawNote = wasSawed ? ' với nòng đã cưa' : '';
    const mainLine = isSelf
      ? `${actor.name} tự bắn mình bằng đạn đỏ${sawNote}. ${actor.name} mất ${damage} tim và còn ${actor.hp} tim.`
      : `${actor.name} bắn ${victim.name} bằng đạn đỏ${sawNote}. ${victim.name} mất ${damage} tim và còn ${victim.hp} tim.`;
    state.feed = pushFeed(state.feed, `${mainLine} ${quip}`);
    if (isSelf) {
      ttsNarration = pickTts('liveHitSelf', { actor: actor.name, dmg: damage }, rng);
    } else if (wasSawed) {
      ttsNarration = pickTts(
        'liveHitOpponentX2',
        { actor: actor.name, victim: victim.name, dmg: damage },
        rng
      );
    } else {
      ttsNarration = pickTts(
        'liveHitOpponent',
        { actor: actor.name, victim: victim.name, dmg: damage },
        rng
      );
    }
  } else {
    if (isSelf) {
      const quip = pickRandom(BLANK_SELF_QUIPS, rng);
      state.feed = pushFeed(
        state.feed,
        `${actor.name} tự bắn mình nhưng là đạn xanh, nên không mất tim và được đi tiếp. ${quip}`
      );
      ttsNarration = pickTts('blankSelf', { actor: actor.name }, rng);
    } else {
      const quip = pickRandom(BLANK_OPPONENT_QUIPS, rng);
      state.feed = pushFeed(
        state.feed,
        `${actor.name} bắn ${victim.name} nhưng là đạn xanh, nên ${victim.name} không mất tim và đổi lượt. ${quip}`
      );
      ttsNarration = pickTts(
        'blankOpponent',
        { actor: actor.name, victim: victim.name },
        rng
      );
    }
  }

  state.lastVisual = {
    kind: shell === 'live' ? 'fire_live' : 'fire_blank',
    actorSeat,
    targetSeat,
    shellResult: shell,
    damageDealt: damage,
    sawed: wasSawed,
    seq: state.lastVisual.seq + 1,
  };

  const post = checkPostActionOutcome(state, targetSeat, rng);
  const queuedTransition = ((s: GameState) => s.pendingTransition)(state);

  // Pick BOTH a natural pre-warmed player-name sentence AND a 0ms generic fallback clip!
  const blankSelfKeepTurn = shell === 'blank' && isSelf;
  let shotClipId: string;
  let namedKey: string;
  if (shell === 'live') {
    if (isSelf) {
      shotClipId = pickRandom(['live_self_1', 'live_self_2'], rng);
      namedKey = `self_live:${actorSeat}`;
    } else if (wasSawed) {
      shotClipId = pickRandom(['live_x2_1', 'live_x2_2', 'live_x2_3'], rng);
      namedKey = `x2:${targetSeat}`;
    } else {
      shotClipId = pickRandom(['live_hit_1', 'live_hit_2', 'live_hit_3', 'live_hit_4'], rng);
      namedKey = `hit:${targetSeat}`;
    }
  } else if (blankSelfKeepTurn) {
    shotClipId = pickRandom(['blank_self_keep_1', 'blank_self_keep_2'], rng);
    namedKey = `blank_keep:${actorSeat}`;
  } else {
    shotClipId = pickRandom(['blank_1', 'blank_2', 'blank_3', 'blank_4'], rng);
    namedKey = `blank_act:${actorSeat}`;
  }

  let voiceCue = {
    matchSentenceKey: namedKey,
    clipId: shotClipId,
  } as { clipId?: string; matchSentenceKey?: string; fallbackText?: string };

  if (post.eventType === 'finish_match') {
    // Dedicated death voice plays on the lethal shot GIF; end-game victory voice plays on finish_match transition!
    voiceCue = {
      matchSentenceKey: `death:${targetSeat}`,
      clipId: isSelf ? 'death_self_1' : pickRandom(['death_1', 'death_2'], rng),
    };
    ttsNarration = isSelf
      ? pickTts('deathSelfShot', { actor: actor.name }, rng)
      : pickTts('deathShot', { victim: victim.name }, rng);
    ttsNarration = `${ttsNarration} Phát bắn này đã khép lại trận đấu.`;
  } else if (post.eventType === 'round_break') {
    const rw = queuedTransition?.roundWinnerName ?? actor.name;
    voiceCue = {
      matchSentenceKey: `death:${targetSeat}`,
      clipId: isSelf ? 'death_self_1' : pickRandom(['death_1', 'death_2'], rng),
    };
    ttsNarration = isSelf
      ? `${pickTts('deathSelfShot', { actor: actor.name }, rng)} ${rw} đã thắng hiệp ${state.round}.`
      : `${pickTts('deathShot', { victim: victim.name }, rng)} ${rw} đã thắng hiệp ${state.round}.`;
  } else if (blankSelfKeepTurn) {
    // Classic Buckshot Roulette rule: Blank shot on SELF -> KEEPS TURN!
    if (actor.jammed) {
      actor.jammed = false;
    }
    state.currentTurn = actorSeat;
    if (queuedTransition) {
      queuedTransition.nextStarterSeat = actorSeat;
    }
  } else {
    if (post.eliminatedSeat !== undefined && post.eliminatedName && post.aliveLeft) {
      voiceCue = {
        matchSentenceKey: `elim:${post.eliminatedSeat}`,
        clipId: isSelf ? 'death_self_1' : pickRandom(['death_1', 'death_2'], rng),
      };
      ttsNarration = `${ttsNarration} ${pickTts(
        'eliminated',
        { victim: post.eliminatedName, alive: post.aliveLeft },
        rng
      )}`;
    }
    const turnRes = advanceTurn(state, rng);
    if (queuedTransition) {
      queuedTransition.nextStarterSeat = state.currentTurn;
    } else if (turnRes.cuffedVictimName) {
      if (shell === 'blank') {
        voiceCue = {
          clipId: pickRandom(['cuffed_skip_1', 'cuffed_skip_2'], rng),
        };
      }
      ttsNarration = `${ttsNarration} ${pickTts(
        'cuffedSkip',
        {
          victim: turnRes.cuffedVictimName,
          actor: state.players[state.currentTurn].name,
        },
        rng
      )}`;
    } else {
      ttsNarration = `${ttsNarration} ${pickTts(
        'turnNext',
        { next: state.players[state.currentTurn].name },
        rng
      )}`;
    }
  }

  state.updatedAt = Date.now();
  const hasPendingTransition = Boolean(queuedTransition);
  const triggerDealerTurn =
    !hasPendingTransition &&
    state.phase === 'playing' &&
    state.players[state.currentTurn].isBot;

  return {
    ok: true,
    state,
    triggerDealerTurn,
    hasPendingTransition,
    soundEffect: shell === 'live' ? 'live_shot' : 'blank_shot',
    // Synced precisely with the 20fps GIF suspense aim phase (36 frames * 50ms = 1800ms) so SFX hits right on muzzle blast / dry click!
    soundDelayMs: 1800,
    secondarySoundEffect: 'shell_drop',
    secondarySoundDelayMs: shell === 'live' ? 3100 : 2350,
    voiceCue,
    ttsNarration,
  };
}

export function useItem(
  state: GameState,
  actorUserId: string,
  itemId: ItemId,
  opts?: {
    stealItemId?: ItemId;
    stealFromSeat?: PlayerSeat;
    targetSeat?: PlayerSeat;
    fromAdrenaline?: boolean;
    rng?: () => number;
  }
): ActionResult {
  const rng = opts?.rng ?? secureRng;

  if (state.phase !== 'playing') {
    return {
      ok: false,
      error: 'Trận đấu chưa diễn ra hoặc đã kết thúc nên bạn không thể dùng đồ lúc này.',
      state,
    };
  }
  if (state.pendingTransition) {
    return {
      ok: false,
      error: 'Bàn đang nạp băng đạn mới. Bạn hãy chờ vài giây rồi chọn đồ sau.',
      state,
    };
  }

  const actorSeat = getPlayerSeatById(state, actorUserId);
  if (actorSeat === null) {
    return {
      ok: false,
      error: 'Bạn không ngồi trong bàn này nên không thể dùng đồ.',
      state,
    };
  }
  if (actorSeat !== state.currentTurn) {
    return {
      ok: false,
      error: `Chưa tới lượt của bạn. Hãy chờ ${state.players[state.currentTurn].name} bắn xong rồi bấm lại.`,
      state,
    };
  }

  const actor = state.players[actorSeat];
  const oppSeat =
    opts?.targetSeat !== undefined &&
    opts.targetSeat !== actorSeat &&
    state.players[opts.targetSeat]?.hp > 0
      ? opts.targetSeat
      : getNextAliveSeat(state, actorSeat);
  const opponent = state.players[oppSeat];

  if (actor.jammed && !opts?.fromAdrenaline) {
    return {
      ok: false,
      error: 'Bạn đang bị Phá Sóng nên không dùng được đồ trong lượt này. Hãy chọn bắn đối thủ hoặc tự bắn mình.',
      state,
    };
  }

  if (!opts?.fromAdrenaline) {
    const idx = actor.items.indexOf(itemId);
    if (idx === -1) {
      return {
        ok: false,
        error: `Bạn không còn món ${ITEM_CATALOG[itemId].name} nào trên bàn. Hãy chọn món đồ khác hoặc bắn luôn.`,
        state,
      };
    }

    if (itemId === 'handsaw' && state.barrelSawed) {
      return {
        ok: false,
        error: 'Nòng súng đã được cưa sẵn cho phát bắn này rồi nên không thể dùng thêm Cưa Sắt. Hãy chọn món khác hoặc bắn.',
        state,
      };
    }
    if (itemId === 'handcuffs' && opponent.cuffed) {
      return {
        ok: false,
        error: `${opponent.name} đang bị còng tay sẵn rồi nên không thể còng thêm. Hãy giữ Còng Tay cho lượt sau.`,
        state,
      };
    }
    if (itemId === 'jammer' && opponent.jammed) {
      return {
        ok: false,
        error: `${opponent.name} đang bị Phá Sóng rồi nên không cần dùng thêm. Hãy chọn hành động khác.`,
        state,
      };
    }
    if (itemId === 'adrenaline') {
      const aliveOpps = getAliveOpponents(state, actorSeat);
      const hasStealable = aliveOpps.some((op) =>
        op.items.some((i) => i !== 'adrenaline')
      );
      if (!hasStealable) {
        return {
          ok: false,
          error: 'Hiện không có đối thủ nào có đồ lấy được bằng Adrenaline (không lấy được Adrenaline khác). Hãy giữ lại cho lượt sau.',
          state,
        };
      }
      if (!opts?.stealItemId) {
        state.pendingAdrenaline = true;
        state.updatedAt = Date.now();
        return { ok: true, state };
      }
    }

    actor.items.splice(idx, 1);
  }

  let privateIntel: PrivateIntel | undefined;
  let ejectedShell: ShellType | undefined;
  let healDelta: number | undefined;
  let soundEffect: SoundEffectKind | undefined;
  let soundDelayMs: number | undefined;
  let secondarySoundEffect: SoundEffectKind | undefined;
  let secondarySoundDelayMs: number | undefined;
  let ttsNarration = '';
  let possibleDeathSeat: PlayerSeat | undefined;

  switch (itemId) {
    case 'magnifying_glass': {
      const nextShell = state.chamber[0];
      const label = nextShell === 'live' ? 'Đạn đỏ' : 'Đạn xanh';
      soundEffect = 'item_magnifying_glass';
      soundDelayMs = 1400;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dùng Kính Lúp để xem màu viên đạn đang nằm trong nòng.`
      );
      ttsNarration = pickTts('itemMag', { actor: actor.name }, rng);
      privateIntel = {
        recipientId: actor.id,
        kind: 'magnifying_glass',
        title: 'Kết quả xem bằng Kính Lúp',
        summary: `Viên đạn đang nằm trong nòng là ${label}. Chỉ mình bạn thấy thông tin này.`,
        shellType: nextShell,
        shellPosition: 1,
        totalRemaining: state.chamber.length,
      };
      break;
    }

    case 'handsaw': {
      state.barrelSawed = true;
      soundEffect = 'item_handsaw';
      soundDelayMs = 1400;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dùng Cưa Sắt cắt ngắn nòng súng. Phát bắn kế tiếp nếu là đạn đỏ sẽ gây mất 2 tim.`
      );
      ttsNarration = pickTts('itemSaw', { actor: actor.name }, rng);
      break;
    }

    case 'beer': {
      const ejected = state.chamber.shift();
      soundEffect = 'item_beer';
      soundDelayMs = 1400;
      if (ejected) {
        ejectedShell = ejected;
        state.spentShells.push(ejected);
        const shellLabel = ejected === 'live' ? 'đạn đỏ' : 'đạn xanh';
        state.feed = pushFeed(
          state.feed,
          `${actor.name} uống Bia và bỏ ra một viên ${shellLabel} mà không mất lượt.`
        );
        ttsNarration = pickTts(
          'itemBeer',
          {
            actor: actor.name,
            shell: shellLabel,
          },
          rng
        );
      }
      break;
    }

    case 'cigarettes': {
      soundEffect = 'item_cigarettes';
      soundDelayMs = 1400;
      if (actor.hp < actor.maxHp) {
        actor.hp += 1;
        healDelta = 1;
        state.feed = pushFeed(
          state.feed,
          `${actor.name} dùng Thuốc Lá, hồi lại 1 tim và hiện có ${actor.hp}/${actor.maxHp} tim.`
        );
        ttsNarration = pickTts('itemCigHeal', { actor: actor.name }, rng);
      } else {
        healDelta = 0;
        state.feed = pushFeed(
          state.feed,
          `${actor.name} dùng Thuốc Lá nhưng tim đang đầy (${actor.hp}/${actor.maxHp} tim) nên bị phí.`
        );
        ttsNarration = pickTts('itemCigFull', { actor: actor.name }, rng);
      }
      break;
    }

    case 'handcuffs': {
      opponent.cuffed = true;
      soundEffect = 'item_handcuffs';
      soundDelayMs = 1400;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dùng Còng Tay lên ${opponent.name}. ${opponent.name} sẽ bị mất lượt kế tiếp.`
      );
      ttsNarration = pickTts(
        'itemCuffs',
        { actor: actor.name, victim: opponent.name },
        rng
      );
      break;
    }

    case 'burner_phone': {
      soundEffect = 'item_burner_phone';
      soundDelayMs = 1400;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} nghe Điện Thoại để biết màu một viên đạn phía sau trong băng.`
      );
      ttsNarration = pickTts('itemPhone', { actor: actor.name }, rng);
      const targetIdx =
        state.chamber.length <= 1
          ? 0
          : 1 + Math.floor(rng() * (state.chamber.length - 1));
      const shellType = state.chamber[targetIdx];
      const pos = targetIdx + 1;
      const label = shellType === 'live' ? 'đạn đỏ' : 'đạn xanh';
      privateIntel = {
        recipientId: actor.id,
        kind: 'burner_phone',
        title: 'Tin báo từ Điện Thoại',
        summary:
          pos === 1
            ? `Trong băng chỉ còn 1 viên duy nhất và đó là ${label}. Chỉ mình bạn thấy tin này.`
            : `Viên đạn thứ ${pos} tính từ nòng súng là ${label}. Chỉ mình bạn thấy tin này.`,
        shellType,
        shellPosition: pos,
        totalRemaining: state.chamber.length,
      };
      break;
    }

    case 'inverter': {
      soundEffect = 'item_inverter';
      soundDelayMs = 1400;
      if (state.chamber.length > 0) {
        state.chamber[0] = state.chamber[0] === 'live' ? 'blank' : 'live';
      }
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dùng Đảo Đạn. Viên đạn trong nòng vừa đổi màu.`
      );
      ttsNarration = pickTts('itemInverter', { actor: actor.name }, rng);
      privateIntel = {
        recipientId: actor.id,
        kind: 'inverter',
        title: 'Đã dùng Đảo Đạn',
        summary: 'Viên đạn trong nòng vừa đổi màu, đỏ thành xanh hoặc xanh thành đỏ. Bạn nhớ tính kỹ trước khi bắn.',
        totalRemaining: state.chamber.length,
      };
      break;
    }

    case 'expired_meds': {
      soundEffect = 'item_expired_meds';
      soundDelayMs = 1400;
      const lucky = rng() < 0.5;
      if (lucky) {
        const before = actor.hp;
        actor.hp = Math.min(actor.maxHp, actor.hp + 2);
        healDelta = actor.hp - before;
        const healText = `${actor.name} dùng Thuốc Hết Hạn và gặp may, hồi ${healDelta} tim và hiện có ${actor.hp}/${actor.maxHp} tim.`;
        state.feed = pushFeed(state.feed, healText);
        ttsNarration = pickTts(
          'itemMedsHeal',
          { actor: actor.name, heal: healDelta },
          rng
        );
      } else {
        actor.hp = Math.max(0, actor.hp - 1);
        healDelta = -1;
        possibleDeathSeat = actorSeat;
        state.feed = pushFeed(
          state.feed,
          `${actor.name} dùng Thuốc Hết Hạn nhưng bị phản tác dụng. ${actor.name} mất 1 tim và còn ${actor.hp} tim.`
        );
        ttsNarration = pickTts('itemMedsPoison', { actor: actor.name }, rng);
      }
      break;
    }

    case 'jammer': {
      opponent.jammed = true;
      soundEffect = 'item_jammer';
      soundDelayMs = 1400;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dùng Phá Sóng lên ${opponent.name}. ${opponent.name} không dùng được đồ trong lượt kế tiếp.`
      );
      ttsNarration = pickTts(
        'itemJammer',
        { actor: actor.name, victim: opponent.name },
        rng
      );
      break;
    }

    case 'adrenaline': {
      const targetId = opts?.stealItemId!;
      const victimPlayer =
        opts?.stealFromSeat !== undefined &&
        state.players[opts.stealFromSeat]?.hp > 0
          ? state.players[opts.stealFromSeat]
          : getAliveOpponents(state, actorSeat).find((op) =>
              op.items.includes(targetId)
            ) ?? opponent;

      const oppIdx = victimPlayer.items.indexOf(targetId);
      if (oppIdx === -1 || targetId === 'adrenaline') {
        actor.items.push('adrenaline');
        state.pendingAdrenaline = false;
        return {
          ok: false,
          error: 'Món đồ bạn chọn không còn trên bàn đối thủ hoặc là Adrenaline nên không lấy được. Bạn hãy chọn món khác.',
          state,
        };
      }
      victimPlayer.items.splice(oppIdx, 1);
      state.pendingAdrenaline = false;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dùng Adrenaline để lấy ${ITEM_CATALOG[targetId].name} của ${victimPlayer.name} và dùng ngay.`
      );
      const stolenRes = useItem(state, actorUserId, targetId, {
        fromAdrenaline: true,
        targetSeat: victimPlayer.seat,
        rng,
      });
      if (stolenRes.ok) {
        // Override visual with dedicated Adrenaline Steal GIF flying the item from victim -> actor!
        state.lastVisual = {
          kind: 'adrenaline_steal',
          actorSeat,
          targetSeat: victimPlayer.seat,
          itemUsed: targetId,
          stolenItem: targetId,
          stolenFromSeat: victimPlayer.seat,
          ejectedShell: state.lastVisual.ejectedShell,
          healDelta: state.lastVisual.healDelta,
          seq: state.lastVisual.seq + 1,
        };
        const prefixTts = pickTts(
          'itemAdrenaline',
          {
            actor: actor.name,
            victim: victimPlayer.name,
            item: ITEM_CATALOG[targetId].name,
          },
          rng
        );
        stolenRes.ttsNarration = stolenRes.ttsNarration
          ? `${prefixTts} ${stolenRes.ttsNarration}`
          : prefixTts;
        stolenRes.voiceCue = {
          matchSentenceKey: `steal:${actorSeat}`,
          clipId: 'item_adrenaline',
        };
        // Primary SFX plays on syringe injection (Frame 12 = 600ms); stolen item SFX plays on Stage 3 lock-in (Frame 58 = 2900ms)!
        stolenRes.secondarySoundEffect = stolenRes.soundEffect;
        stolenRes.secondarySoundDelayMs = 2900;
        stolenRes.soundEffect = 'item_adrenaline';
        stolenRes.soundDelayMs = 600;
      }
      return stolenRes;
    }
  }

  state.lastVisual = {
    kind: 'item_use',
    actorSeat,
    targetSeat: oppSeat,
    itemUsed: itemId,
    ejectedShell,
    healDelta,
    seq: state.lastVisual.seq + 1,
  };

  const post = checkPostActionOutcome(state, possibleDeathSeat, rng);
  const queuedItemTransition = ((s: GameState) => s.pendingTransition)(state);
  if (post.eventType === 'none' && possibleDeathSeat === actorSeat && actor.hp <= 0) {
    // Actor died from expired meds in 3-4 player mode -> pass turn to next alive player
    advanceTurn(state, rng);
  }

  const itemClipId =
    itemId === 'expired_meds'
      ? healDelta && healDelta < 0
        ? 'item_expired_meds_poison'
        : 'item_expired_meds_heal'
      : `item_${itemId}`;

  const itemVoiceCue =
    itemId === 'handcuffs'
      ? { matchSentenceKey: `cuff:${opponent.seat}`, clipId: itemClipId }
      : { clipId: itemClipId };

  state.updatedAt = Date.now();
  const hasPendingTransition = Boolean(queuedItemTransition);
  const triggerDealerTurn =
    !hasPendingTransition &&
    state.phase === 'playing' &&
    state.players[state.currentTurn].isBot;

  return {
    ok: true,
    state,
    privateIntel,
    triggerDealerTurn,
    hasPendingTransition,
    soundEffect,
    soundDelayMs,
    secondarySoundEffect,
    secondarySoundDelayMs,
    voiceCue: itemVoiceCue,
    ttsNarration,
  };
}

export function getRemainingCounts(state: GameState): {
  total: number;
  live: number;
  blank: number;
} {
  let live = 0;
  let blank = 0;
  for (const s of state.chamber) {
    if (s === 'live') live++;
    else blank++;
  }
  return { total: state.chamber.length, live, blank };
}
