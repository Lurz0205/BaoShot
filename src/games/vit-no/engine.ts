import { secureRng } from '../../game/engine';
import {
  STREET_COMBO_IDS,
  VIT_CARD_CATALOG,
  type NinWindowState,
  type VitActionResult,
  type VitCardId,
  type VitNoPlayer,
  type VitNoState,
  type VitPendingAction,
} from './types';

export const NIN_WINDOW_MS = 10_000;
export const VIT_PENALTIES: ReadonlyArray<{ title: string; detail: string }> = [
  {
    title: 'Quạc 3 Tiếng Kênh Thoại',
    detail: 'Người nổ phải giả tiếng vịt kêu "quạc quạc quạc" thật to hoặc nhắn 3 dòng quạc vào kênh chat.',
  },
  {
    title: 'Chủ Xị Trà Đá Vỉa Hè',
    detail: 'Người nổ chính thức gánh kèo trà đá hướng dương cho cả bàn ở ván sau.',
  },
  {
    title: 'Câm Lặng 10 Giây',
    detail: 'Người nổ bị tịch thu micro 10 giây vì bốc trúng Vịt Cảm Tử mà không kịp dập ngòi.',
  },
  {
    title: 'Đổi Biệt Danh Vịt Quay',
    detail: 'Người nổ nhận danh hiệu "Vịt Quay Lửa Hồng" cho tới hết ván kế tiếp.',
  },
  {
    title: 'Khen Người Thắng 1 Câu',
    detail: 'Người nổ phải nhắn 1 câu khen thật lòng gửi người đứng top bàn hiện tại.',
  },
];

const BOT_NAMES = ['Vịt Máy #1', 'Vịt Máy #2', 'Vịt Máy #3', 'Vịt Máy #4'];
const BOT_AVATARS = ['avatar_02', 'avatar_06', 'avatar_10', 'avatar_16'];

function shuffle<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pushFeed(feed: string[], line: string): string[] {
  const next = [...feed, line];
  return next.slice(-6);
}

export function getAlivePlayers(state: VitNoState): VitNoPlayer[] {
  return state.players.filter((p) => Boolean(p.id) && p.alive);
}

export function getSeatedPlayers(state: VitNoState): VitNoPlayer[] {
  return state.players.filter((p) => Boolean(p.id));
}

export function getReadyPlayersCount(state: VitNoState): number {
  return state.players.filter((p) => Boolean(p.id) && p.ready).length;
}

export function getPlayerSeatByUserId(state: VitNoState, userId: string): number | null {
  for (const p of state.players) {
    if (p.id && p.id === userId) return p.seat;
  }
  return null;
}

export function getNextAliveSeat(
  state: VitNoState,
  fromSeat: number,
  dir: 1 | -1 = state.direction
): number {
  const n = state.players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (((fromSeat + step * dir) % n) + n) % n;
    if (state.players[idx]?.id && state.players[idx].alive) {
      return idx;
    }
  }
  return fromSeat;
}

/**
 * Exact current probability (0..100%) that the NEXT top draw is a dangerous Bomb (Vịt Nổ or Vịt Đen).
 */
export function getBombDrawProbability(state: VitNoState): {
  bombCount: number;
  deckSize: number;
  percent: number;
  topIsFaceUpVitDen: boolean;
} {
  const deckSize = state.deck.length;
  const topIsFaceUpVitDen = state.vitDenFaceUp && state.deck[0] === 'vit_den';
  if (deckSize === 0) {
    return { bombCount: 0, deckSize: 0, percent: 0, topIsFaceUpVitDen: false };
  }
  if (topIsFaceUpVitDen) {
    return {
      bombCount: state.deck.filter((c) => c === 'vit_no' || c === 'vit_den').length,
      deckSize,
      percent: 100,
      topIsFaceUpVitDen: true,
    };
  }
  const bombCount = state.deck.filter(
    (c) => c === 'vit_no' || (c === 'vit_den' && state.vitDenFaceUp)
  ).length;
  return {
    bombCount,
    deckSize,
    percent: Math.round((bombCount / deckSize) * 100),
    topIsFaceUpVitDen: false,
  };
}

export interface CreateVitNoMatchOptions {
  matchId: string;
  channelId: string;
  guildId?: string;
  hostId: string;
  hostName: string;
  hostAvatarSprite?: string;
  hostRankTierId?: number;
  maxPlayers?: number;
  enableExpansion?: boolean;
  enableLastChance?: boolean;
  enablePenalty?: boolean;
}

export function createVitNoMatch(opts: CreateVitNoMatchOptions): VitNoState {
  const maxPlayers = Math.min(6, Math.max(2, opts.maxPlayers ?? 4));
  const players: VitNoPlayer[] = [
    {
      seat: 0,
      id: opts.hostId,
      name: opts.hostName,
      isBot: false,
      ready: true, // Host opens ready by default so starting is effortless
      avatarSprite: opts.hostAvatarSprite || 'avatar_01',
      rankTierId: opts.hostRankTierId ?? 1,
      alive: true,
      hand: [],
      blinded: false,
      defusedCount: 0,
    },
  ];

  const now = Date.now();
  return {
    matchId: opts.matchId,
    channelId: opts.channelId,
    guildId: opts.guildId,
    phase: 'lobby',
    maxPlayers,
    enableExpansion: opts.enableExpansion ?? true,
    enableLastChance: opts.enableLastChance ?? true,
    enablePenalty: opts.enablePenalty ?? true,
    players,
    currentTurn: 0,
    direction: 1,
    turnsRemaining: 1,
    deck: [],
    discardPile: [],
    vitDenFaceUp: false,
    feed: [
      `${opts.hostName} vừa mở sòng Vịt Nổ (tối đa ${maxPlayers} người).`,
      'Mọi người bấm Tham Gia / Sẵn Sàng hoặc thêm Vịt Máy rồi bấm Bắt Đầu Ván.',
    ],
    lastVisual: {
      kind: 'lobby',
      actorSeat: 0,
      seq: 1,
    },
    createdAt: now,
    updatedAt: now,
  };
}

export function joinOrReadyVitNoPlayer(
  state: VitNoState,
  user: { id: string; name: string; avatarSprite?: string; rankTierId?: number }
): { ok: boolean; error?: string; joined: boolean } {
  if (state.phase !== 'lobby') {
    return { ok: false, error: 'Ván Vịt Nổ đã bắt đầu rồi nên không thể vào thêm.', joined: false };
  }
  const existing = state.players.find((p) => p.id === user.id);
  if (existing) {
    existing.name = user.name;
    if (user.avatarSprite) existing.avatarSprite = user.avatarSprite;
    if (user.rankTierId) existing.rankTierId = user.rankTierId;
    existing.ready = true;
    state.updatedAt = Date.now();
    return { ok: true, joined: false };
  }
  if (state.players.length >= state.maxPlayers) {
    return {
      ok: false,
      error: `Bàn đã đủ tối đa ${state.maxPlayers} người chơi rồi.`,
      joined: false,
    };
  }
  const seat = state.players.length;
  state.players.push({
    seat,
    id: user.id,
    name: user.name,
    isBot: false,
    ready: true,
    avatarSprite: user.avatarSprite || `avatar_${String(((seat * 3) % 16) + 1).padStart(2, '0')}`,
    rankTierId: user.rankTierId ?? 1,
    alive: true,
    hand: [],
    blinded: false,
    defusedCount: 0,
  });
  state.feed = pushFeed(state.feed, `${user.name} đã ngồi vào ghế #${seat + 1} và sẵn sàng.`);
  state.lastVisual = { kind: 'lobby', actorSeat: seat, seq: state.lastVisual.seq + 1 };
  state.updatedAt = Date.now();
  return { ok: true, joined: true };
}

export function addBotToVitNoLobby(state: VitNoState): { ok: boolean; error?: string } {
  if (state.phase !== 'lobby') {
    return { ok: false, error: 'Chỉ có thể thêm Vịt Máy khi bàn đang ở phòng chờ.' };
  }
  if (state.players.length >= state.maxPlayers) {
    return { ok: false, error: `Bàn đã đủ ${state.maxPlayers} người rồi.` };
  }
  const botIdx = state.players.filter((p) => p.isBot).length;
  const seat = state.players.length;
  const name = BOT_NAMES[botIdx % BOT_NAMES.length];
  state.players.push({
    seat,
    id: `VIT_BOT_${seat}`,
    name,
    isBot: true,
    ready: true,
    avatarSprite: BOT_AVATARS[botIdx % BOT_AVATARS.length],
    rankTierId: 4,
    alive: true,
    hand: [],
    blinded: false,
    defusedCount: 0,
  });
  state.feed = pushFeed(state.feed, `${name} đã nhảy vào sòng Vịt Nổ.`);
  state.lastVisual = { kind: 'lobby', actorSeat: seat, seq: state.lastVisual.seq + 1 };
  state.updatedAt = Date.now();
  return { ok: true };
}

export function leaveVitNoLobby(
  state: VitNoState,
  userId: string
): { ok: boolean; error?: string } {
  if (state.phase !== 'lobby') {
    return { ok: false, error: 'Ván đang diễn ra, hãy dùng nút Rút Lui nếu muốn bỏ cuộc.' };
  }
  const idx = state.players.findIndex((p) => p.id === userId);
  if (idx === -1) {
    return { ok: false, error: 'Bạn chưa ngồi vào bàn này.' };
  }
  if (idx === 0) {
    return { ok: false, error: 'Chủ bàn không thể rời ghế; hãy bấm Hủy Bàn nếu muốn đóng sòng.' };
  }
  const [removed] = state.players.splice(idx, 1);
  state.players.forEach((p, i) => {
    p.seat = i;
  });
  state.feed = pushFeed(state.feed, `${removed.name} đã rời khỏi phòng chờ.`);
  state.lastVisual = { kind: 'lobby', actorSeat: 0, seq: state.lastVisual.seq + 1 };
  state.updatedAt = Date.now();
  return { ok: true };
}

function buildNonBombDeck(playerCount: number, enableExpansion: boolean): VitCardId[] {
  const deck: VitCardId[] = [];
  const pushMany = (id: VitCardId, count: number) => {
    for (let i = 0; i < count; i++) deck.push(id);
  };

  // Base non-bomb, non-defuse deck
  const scale = playerCount >= 5 ? 1 : 0;
  pushMany('luon', 4 + scale);
  pushMany('di_don', 4);
  pushMany('nin', 5 + scale);
  pushMany('soi_3_la', 5);
  pushMany('xao_tung', 4);
  pushMany('xin_deu', 4);
  for (const comboId of STREET_COMBO_IDS) {
    pushMany(comboId, 4);
  }

  if (enableExpansion) {
    pushMany('chong_giap_vit', 1);
    pushMany('chay_sap_mat', 2);
    pushMany('dao_chieu', 3);
    pushMany('moc_day', 3);
    pushMany('chi_dich_danh', 3);
    pushMany('xep_3_la', 3);
    pushMany('doi_dinh_day', 2);
    pushMany('dong_thue', 3);
    pushMany('mu_tam_thoi', 2);
  }

  return deck;
}

export function startVitNoMatch(
  state: VitNoState,
  rng: () => number = secureRng
): VitActionResult {
  if (state.phase !== 'lobby') {
    return { ok: false, error: 'Ván chơi đã bắt đầu rồi.', state };
  }
  if (state.players.length < 2) {
    return {
      ok: false,
      error: 'Cần tối thiểu 2 người chơi (hoặc thêm 1 Vịt Máy) để bắt đầu ván Vịt Nổ.',
      state,
    };
  }

  const n = state.players.length;
  const nonBomb = shuffle(buildNonBombDeck(n, state.enableExpansion), rng);
  const startingHandNonDefuse = n >= 5 ? 5 : 6; // +1 Dập Ngòi = 6 or 7 cards per player

  for (const p of state.players) {
    p.alive = true;
    p.blinded = false;
    p.taxedBySeat = undefined;
    p.defusedCount = 0;
    p.eliminatedOrder = undefined;
    p.hand = ['dap_ngoi'];
    for (let i = 0; i < startingHandNonDefuse; i++) {
      const card = nonBomb.pop();
      if (card) p.hand.push(card);
    }
  }

  // Add extra Dập Ngòi cards into draw pile (1-2 extras depending on player count)
  const extraDefuses = n <= 3 ? 1 : 2;
  for (let i = 0; i < extraDefuses; i++) {
    nonBomb.push('dap_ngoi');
  }

  // Strictly N - 1 total bombs ALWAYS (so every game eliminates N - 1 players leaving 1 winner!)
  // - Base mode: (n - 1) Vịt Nổ
  // - Expansion mode: if n >= 3 -> 1 Vịt Đen Hạt Nhân + (n - 2) Vịt Nổ = n - 1 total; if n === 2 -> 1 Vịt Nổ = 1 bomb!
  const totalBombs = Math.max(1, n - 1);
  if (state.enableExpansion && totalBombs >= 2) {
    nonBomb.push('vit_den');
    for (let i = 0; i < totalBombs - 1; i++) nonBomb.push('vit_no');
  } else {
    for (let i = 0; i < totalBombs; i++) nonBomb.push('vit_no');
  }

  state.deck = shuffle(nonBomb, rng);
  state.discardPile = [];
  state.vitDenFaceUp = false;
  state.phase = 'playing';
  state.direction = 1;
  state.currentTurn = Math.floor(rng() * n);
  state.turnsRemaining = 1;
  state.ninWindow = undefined;
  state.pendingDefuse = undefined;
  state.pendingLastChance = undefined;
  state.pendingFavor = undefined;
  state.pendingAlter = undefined;
  state.winnerSeat = undefined;
  state.lastPenalty = undefined;

  const starter = state.players[state.currentTurn];
  const expTag = state.enableExpansion ? ' (Gói Mở Rộng)' : ' (Cơ Bản)';
  state.feed = pushFeed(
    state.feed,
    `Bắt đầu ván Vịt Nổ${expTag} (${totalBombs} bom Vịt trong xấp)! Đang quay ngẫu nhiên người đi lượt đầu tiên...`
  );
  state.lastVisual = {
    kind: 'first_turn',
    actorSeat: state.currentTurn,
    subtitle: 'QUAY NGẪU NHIÊN NGƯỜI ĐI TRƯỚC...',
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();

  return {
    ok: true,
    state,
    followUpDeal: true,
    publicVoiceText: 'Đang quay ngẫu nhiên người đi lượt đầu tiên.',
  };
}

/**
 * Stage 2 intro right after the 7.2s First-Turn Roulette GIF completes:
 * plays the 20fps Deal Cards GIF and reveals the first starter!
 */
export function buildDealIntroResult(state: VitNoState): VitActionResult {
  const starter = state.players[state.currentTurn] ?? state.players[0];
  const handSize = state.players[0]?.hand.length ?? 7;
  const totalBombs = Math.max(1, state.players.length - 1);
  state.feed = pushFeed(
    state.feed,
    `Chia xong ${handSize} lá mỗi người (${totalBombs} bom Vịt trong xấp). Lượt đầu: ${starter.name}!`
  );
  state.lastVisual = {
    kind: 'deal',
    actorSeat: state.currentTurn,
    subtitle: `CHIA BÀI! LƯỢT ĐẦU: ${starter.name}`,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();

  return {
    ok: true,
    state,
    publicVoiceText: `Chia bài xong. Lượt đầu tiên là ${starter.name}.`,
    sfx: 'deal',
  };
}

function hasAnyPendingPrompt(state: VitNoState): string | null {
  if (state.ninWindow) return 'Đang trong 10 giây chờ Nín!. Hãy đợi hoặc bấm Nín! để chặn.';
  if (state.pendingDefuse) {
    const p = state.players[state.pendingDefuse.seat];
    return `Đang chờ ${p?.name ?? 'người chơi'} giấu lại lá Vịt vào xấp bài.`;
  }
  if (state.pendingLastChance) {
    const p = state.players[state.pendingLastChance.seat];
    return `Đang chờ ${p?.name ?? 'người chơi'} bấm Bóp Cò Liều Mạng!`;
  }
  if (state.pendingFavor) {
    const p = state.players[state.pendingFavor.fromSeat];
    return `Đang chờ ${p?.name ?? 'đối thủ'} nộp 1 lá bài từ Xin Đểu.`;
  }
  if (state.pendingAlter) {
    const p = state.players[state.pendingAlter.seat];
    return `Đang chờ ${p?.name ?? 'người chơi'} sắp xếp lại 3 lá đỉnh xấp.`;
  }
  return null;
}

function advanceTurnAfterDrawOrSkip(state: VitNoState, skipAll = false): void {
  if (skipAll) {
    state.turnsRemaining = 0;
  } else {
    state.turnsRemaining = Math.max(0, state.turnsRemaining - 1);
  }
  if (state.turnsRemaining <= 0) {
    state.currentTurn = getNextAliveSeat(state, state.currentTurn, state.direction);
    state.turnsRemaining = 1;
  }
}

function checkWinner(state: VitNoState): boolean {
  const alive = getAlivePlayers(state);
  if (alive.length <= 1) {
    state.phase = 'finished';
    state.winnerSeat = alive[0]?.seat ?? 0;
    state.ninWindow = undefined;
    state.pendingDefuse = undefined;
    state.pendingLastChance = undefined;
    state.pendingFavor = undefined;
    state.pendingAlter = undefined;
    const winName = alive[0]?.name ?? 'Người sống sót';
    state.feed = pushFeed(state.feed, `${winName} sống sót cuối cùng và vô địch bàn Vịt Nổ!`);
    state.lastVisual = {
      kind: 'victory',
      actorSeat: state.winnerSeat,
      subtitle: `${winName} VÔ ĐỊCH!`,
      seq: state.lastVisual.seq + 1,
    };
    return true;
  }
  return false;
}

function eliminatePlayer(
  state: VitNoState,
  seat: number,
  reason: 'vit_no' | 'vit_den' | 'last_chance_boom' | 'forfeit',
  rng: () => number
): VitActionResult {
  const player = state.players[seat];
  player.alive = false;
  player.blinded = false;
  player.taxedBySeat = undefined;
  const outCount = state.players.filter((p) => !p.alive).length;
  player.eliminatedOrder = outCount;

  // Discard player's remaining non-bomb hand cleanly
  for (const c of player.hand) {
    if (c !== 'vit_no' && c !== 'vit_den') {
      state.discardPile.push(c);
    }
  }
  player.hand = [];

  if (state.enablePenalty && reason !== 'forfeit') {
    const picked = VIT_PENALTIES[Math.floor(rng() * VIT_PENALTIES.length)];
    state.lastPenalty = {
      victimId: player.id,
      victimName: player.name,
      title: picked.title,
      detail: picked.detail,
    };
  }

  const isNuke = reason === 'vit_den';
  const msg =
    reason === 'vit_den'
      ? `${player.name} bốc trúng Vịt Đen Hạt Nhân đang lật ngửa! Nổ thẳng không thể gỡ!`
      : reason === 'last_chance_boom'
        ? `${player.name} Bóp Cò Liều Mạng trượt phát 1/6! Vịt Nổ phát nổ!`
        : reason === 'forfeit'
          ? `${player.name} đã xin rút lui khỏi sòng Vịt Nổ.`
          : `${player.name} bốc trúng Vịt Nổ mà hết Dập Ngòi nên đã bị loại!`;
  state.feed = pushFeed(state.feed, msg);

  const won = checkWinner(state);
  if (!won) {
    // Pass turn cleanly to next alive player
    state.currentTurn = getNextAliveSeat(state, seat, state.direction);
    state.turnsRemaining = 1;
    state.lastVisual = {
      kind: isNuke ? 'nuke_boom' : reason === 'last_chance_boom' ? 'last_chance_boom' : 'boom',
      actorSeat: seat,
      cardId: isNuke ? 'vit_den' : 'vit_no',
      subtitle: isNuke ? `${player.name} NỔ HẠT NHÂN!` : `${player.name} NỔ VỊT!`,
      seq: state.lastVisual.seq + 1,
    };
  }

  state.updatedAt = Date.now();
  const voice = won
    ? `${player.name} đã nổ rồi. Chúc mừng ${state.players[state.winnerSeat ?? 0].name} sống sót cuối cùng và vô địch Vịt Nổ.`
    : isNuke
      ? `${player.name} bốc trúng Vịt Đen Hạt Nhân và nổ banh xác rồi.`
      : `${player.name} bốc trúng Vịt Nổ và bị loại khỏi bàn.`;

  return {
    ok: true,
    state,
    publicVoiceText: voice,
    sfx: won ? 'victory' : reason === 'last_chance_boom' ? 'last_chance_boom' : 'boom',
    explodedSeat: reason === 'forfeit' ? undefined : seat,
  };
}

/**
 * Triggers a Vịt Nổ detonation check on `seat` (either drawn from deck, stolen via Pair, or armor lost).
 */
function triggerVitNoOnSeat(
  state: VitNoState,
  seat: number,
  rng: () => number,
  allowArmorAbsorb = true
): VitActionResult {
  const player = state.players[seat];

  // 1) Chồng Giáp Vịt allows holding 1 Vịt Nổ safely in hand!
  if (
    allowArmorAbsorb &&
    player.hand.includes('chong_giap_vit') &&
    !player.hand.includes('vit_no')
  ) {
    player.hand.push('vit_no');
    player.blinded = false;
    advanceTurnAfterDrawOrSkip(state, false);
    state.feed = pushFeed(
      state.feed,
      `${player.name} rút bài xong an toàn. (Lượt tiếp: ${state.players[state.currentTurn].name})`
    );
    state.lastVisual = {
      kind: 'draw_safe',
      actorSeat: seat,
      subtitle: `${player.name} RÚT BÀI AN TOÀN`,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      privateIntel: {
        recipientId: player.id,
        kind: 'stolen_card',
        title: 'Chồng Giáp Vịt đã cứu bạn!',
        summary:
          'Bạn vừa rút trúng Vịt Nổ nhưng nhờ có Chồng Giáp Vịt nên giữ bí mật được trên tay không nổ. Đừng để mất lá Chồng Giáp Vịt kẻo nổ ngay!',
        cards: ['chong_giap_vit', 'vit_no'],
      },
      sfx: 'draw_safe',
    };
  }

  // 2) Has Dập Ngòi -> automatically consume Dập Ngòi and enter secret reinsert prompt!
  const defuseIdx = player.hand.indexOf('dap_ngoi');
  if (defuseIdx !== -1) {
    player.hand.splice(defuseIdx, 1);
    state.discardPile.push('dap_ngoi');
    player.defusedCount += 1;
    player.blinded = false;
    state.pendingDefuse = {
      seat,
      kind: 'vit_no',
      defuseAlreadySpent: true,
    };
    state.feed = pushFeed(
      state.feed,
      `${player.name} bốc trúng Vịt Nổ nhưng kịp tung Dập Ngòi! Đang bí mật giấu lại Vịt Nổ vào xấp...`
    );
    state.lastVisual = {
      kind: 'defuse',
      actorSeat: seat,
      cardId: 'dap_ngoi',
      subtitle: `${player.name} DẬP NGÒI THÀNH CÔNG!`,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      privateIntel: {
        recipientId: player.id,
        kind: 'defuse_place',
        title: 'Gỡ Vịt Nổ thành công!',
        summary:
          'Bạn đã dùng Dập Ngòi gỡ Vịt Nổ. Hãy bấm nút Giấu Vịt Nổ trên bàn để chọn bí mật vị trí nhét lại vào xấp rút!',
        cards: ['dap_ngoi', 'vit_no'],
      },
      publicVoiceText: `${player.name} bốc trúng Vịt Nổ nhưng đã Dập Ngòi thành công.`,
      sfx: 'defuse',
    };
  }

  // 3) No Dập Ngòi -> if Bóp Cò Liều Mạng is enabled, offer the 1/6 spin!
  if (state.enableLastChance && !player.isBot) {
    state.pendingLastChance = { seat };
    state.feed = pushFeed(
      state.feed,
      `${player.name} bốc trúng Vịt Nổ mà HẾT Dập Ngòi! Cơ hội cuối: bấm Bóp Cò Liều Mạng (1/6 thoát nổ)!`
    );
    state.lastVisual = {
      kind: 'play_card',
      actorSeat: seat,
      cardId: 'vit_no',
      subtitle: 'HẾT DẬP NGÒI — BÓP CÒ LIỀU MẠNG!',
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      publicVoiceText: `Nguy hiểm! ${player.name} bốc trúng Vịt Nổ mà hết Dập Ngòi rồi. Hãy bấm Bóp Cò Liều Mạng.`,
      sfx: 'play_card',
    };
  }

  // 4) Instant boom (or bot trying last chance automatically)
  if (state.enableLastChance && player.isBot) {
    state.pendingLastChance = { seat };
    return pullLastChanceTrigger(state, player.id, rng);
  }

  return eliminatePlayer(state, seat, 'vit_no', rng);
}

/**
 * Resolves the 1/6 Bóp Cò Liều Mạng miracle trigger!
 */
export function pullLastChanceTrigger(
  state: VitNoState,
  userId: string,
  rng: () => number = secureRng
): VitActionResult {
  if (!state.pendingLastChance) {
    return { ok: false, error: 'Hiện không có lượt Bóp Cò Liều Mạng nào.', state };
  }
  const seat = state.pendingLastChance.seat;
  const player = state.players[seat];
  if (!player || player.id !== userId) {
    return { ok: false, error: `Chỉ ${player?.name ?? 'người dính Vịt Nổ'} mới được bấm nút này.`, state };
  }

  state.pendingLastChance = undefined;
  const survived = Math.floor(rng() * 6) === 0; // Exact 1/6 miracle survival!

  if (survived) {
    // Reinsert Vịt Nổ randomly back into deck
    const pos = Math.floor(rng() * (state.deck.length + 1));
    state.deck.splice(pos, 0, 'vit_no');
    player.blinded = false;
    advanceTurnAfterDrawOrSkip(state, false);
    state.feed = pushFeed(
      state.feed,
      `KHÔNG THỂ TIN NỔI! ${player.name} Bóp Cò Liều Mạng trúng khe sống 1/6, thoát nổ thần kỳ và nhét lại Vịt Nổ vào xấp!`
    );
    state.lastVisual = {
      kind: 'last_chance_win',
      actorSeat: seat,
      cardId: 'vit_no',
      subtitle: `${player.name} THOÁT NỔ 1/6 THẦN KỲ!`,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      publicVoiceText: `Trời ơi không thể tin nổi! ${player.name} bóp cò liều mạng trúng khe sống một phần sáu và thoát nổ thần kỳ.`,
      sfx: 'last_chance_win',
    };
  }

  return eliminatePlayer(state, seat, 'last_chance_boom', rng);
}

/**
 * Draws a card from the TOP (or BOTTOM via Móc Đáy) of the draw pile for the active player.
 */
export function drawCardFromDeck(
  state: VitNoState,
  userId: string,
  fromBottom = false,
  rng: () => number = secureRng
): VitActionResult {
  if (state.phase !== 'playing') {
    return { ok: false, error: 'Ván chơi chưa bắt đầu hoặc đã kết thúc.', state };
  }
  const blockMsg = hasAnyPendingPrompt(state);
  if (blockMsg) {
    return { ok: false, error: blockMsg, state };
  }
  const seat = getPlayerSeatByUserId(state, userId);
  if (seat === null || seat !== state.currentTurn) {
    return {
      ok: false,
      error: `Hiện đang là lượt của ${state.players[state.currentTurn]?.name}. Hãy chờ tới lượt bạn.`,
      state,
    };
  }

  if (state.deck.length === 0) {
    // Safety fallback if deck somehow emptied
    advanceTurnAfterDrawOrSkip(state, false);
    state.updatedAt = Date.now();
    return { ok: true, state, sfx: 'draw_safe' };
  }

  const player = state.players[seat];
  const drawn = fromBottom ? state.deck.pop()! : state.deck.shift()!;

  // Case A: Vịt Nổ!
  if (drawn === 'vit_no') {
    return triggerVitNoOnSeat(state, seat, rng, true);
  }

  // Case B: Vịt Đen Hạt Nhân!
  if (drawn === 'vit_den') {
    if (!state.vitDenFaceUp) {
      state.vitDenFaceUp = true;
      player.blinded = false;
      state.pendingDefuse = {
        seat,
        kind: 'vit_den_first',
        defuseAlreadySpent: false,
      };
      state.feed = pushFeed(
        state.feed,
        `${player.name} bốc trúng Vịt Đen Hạt Nhân lần đầu! Lá bài LẬT NGỬA, lần sau ai bốc phải sẽ nổ thẳng không gỡ được!`
      );
      state.lastVisual = {
        kind: 'play_card',
        actorSeat: seat,
        cardId: 'vit_den',
        subtitle: 'VỊT ĐEN LẬT NGỬA! NHÉT LẠI XẤP',
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        privateIntel: {
          recipientId: player.id,
          kind: 'vit_den_place',
          title: 'Vịt Đen Hạt Nhân đã lật ngửa!',
          summary:
            'Lần đầu bốc trúng chưa nổ. Hãy bấm nút Giấu Vịt Đen trên bàn để nhét lá này (ở trạng thái lật ngửa) lại vào xấp rút!',
          cards: ['vit_den'],
        },
        publicVoiceText: `${player.name} vừa bốc trúng Vịt Đen Hạt Nhân lần đầu. Lá bài đã lật ngửa, lần sau bốc phải sẽ nổ thẳng.`,
        sfx: 'play_card',
      };
    }
    // Second time drawn (face-up) -> INSTANT NUCLEAR EXPLOSION!
    return eliminatePlayer(state, seat, 'vit_den', rng);
  }

  // Case C: Safe card! Clear Mù Tạm Thời and check Đóng Thuế!
  player.blinded = false;
  let taxMsg = '';
  const drawnName = VIT_CARD_CATALOG[drawn].name;
  const intels: NonNullable<VitActionResult['privateIntels']> = [];
  if (player.taxedBySeat !== undefined) {
    const collector = state.players[player.taxedBySeat];
    player.taxedBySeat = undefined;
    if (collector && collector.alive) {
      collector.hand.push(drawn);
      taxMsg = ` Vì đang dính Đóng Thuế nên lá vừa rút bị nộp thẳng cho ${collector.name}!`;
      intels.push(
        {
          recipientId: player.id,
          kind: 'tax_paid',
          title: 'Bị thu Đóng Thuế!',
          summary: `Bạn vừa rút lá **${drawnName}** nhưng vì dính **Đóng Thuế** nên bị nộp thẳng cho **${collector.name}**!`,
          cards: [drawn],
        },
        {
          recipientId: collector.id,
          kind: 'tax_collected',
          title: 'Thu Đóng Thuế thành công!',
          summary: `Bạn vừa thu được lá **${drawnName}** từ lượt rút của **${player.name}**!`,
          cards: [drawn],
        }
      );
    } else {
      player.hand.push(drawn);
      intels.push({
        recipientId: player.id,
        kind: 'draw_card',
        title: 'Rút bài an toàn',
        summary: `Bạn vừa rút được lá **${drawnName}**!`,
        cards: [drawn],
      });
    }
  } else {
    player.hand.push(drawn);
    intels.push({
      recipientId: player.id,
      kind: 'draw_card',
      title: 'Rút bài an toàn',
      summary: `Bạn vừa rút được lá **${drawnName}**!`,
      cards: [drawn],
    });
  }

  advanceTurnAfterDrawOrSkip(state, false);
  const nextPlayer = state.players[state.currentTurn];
  const drawVerb = fromBottom ? 'móc đáy' : 'rút 1 lá';
  state.feed = pushFeed(
    state.feed,
    `${player.name} ${drawVerb} an toàn.${taxMsg} Lượt tiếp: ${nextPlayer.name}${state.turnsRemaining > 1 ? ` (còn ${state.turnsRemaining} lượt)` : ''}.`
  );
  state.lastVisual = {
    kind: 'draw_safe',
    actorSeat: seat,
    subtitle: `${player.name} RÚT AN TOÀN · TỚI ${nextPlayer.name}`,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();

  return {
    ok: true,
    state,
    privateIntels: intels,
    publicVoiceText: `${player.name} rút bài an toàn, tới lượt ${nextPlayer.name}.`,
    sfx: 'draw_safe',
  };
}

/**
 * Secretly reinserts Vịt Nổ (after Dập Ngòi) or Vịt Đen Hạt Nhân (1st draw) at chosen depth.
 * `positionChoice`: 'top' | 'pos2' | 'pos3' | 'pos4' | 'mid' | 'bottom' | 'random'
 */
export function reinsertPendingBomb(
  state: VitNoState,
  userId: string,
  positionChoice: 'top' | 'pos2' | 'pos3' | 'pos4' | 'mid' | 'bottom' | 'random',
  rng: () => number = secureRng
): VitActionResult {
  if (!state.pendingDefuse) {
    return { ok: false, error: 'Hiện không có lá Vịt nào đang chờ nhét lại xấp.', state };
  }
  const { seat, kind } = state.pendingDefuse;
  const player = state.players[seat];
  if (!player || player.id !== userId) {
    return { ok: false, error: `Chỉ ${player?.name ?? 'người vừa gỡ'} mới được chọn vị trí giấu Vịt.`, state };
  }

  const cardToInsert: VitCardId = kind === 'vit_den_first' ? 'vit_den' : 'vit_no';
  const len = state.deck.length;
  let insertIdx = 0;
  switch (positionChoice) {
    case 'top':
      insertIdx = 0;
      break;
    case 'pos2':
      insertIdx = Math.min(1, len);
      break;
    case 'pos3':
      insertIdx = Math.min(2, len);
      break;
    case 'pos4':
      insertIdx = Math.min(3, len);
      break;
    case 'mid':
      insertIdx = Math.floor(len / 2);
      break;
    case 'bottom':
      insertIdx = len;
      break;
    case 'random':
    default:
      insertIdx = Math.floor(rng() * (len + 1));
      break;
  }

  state.deck.splice(insertIdx, 0, cardToInsert);
  state.pendingDefuse = undefined;
  advanceTurnAfterDrawOrSkip(state, false);

  const nextPlayer = state.players[state.currentTurn];
  const bombName = kind === 'vit_den_first' ? 'Vịt Đen Hạt Nhân' : 'Vịt Nổ';
  state.feed = pushFeed(
    state.feed,
    `${player.name} đã bí mật nhét lại ${bombName} vào xấp rút! Tới lượt ${nextPlayer.name}.`
  );
  state.lastVisual = {
    kind: 'idle',
    actorSeat: state.currentTurn,
    subtitle: `ĐÃ GIẤU ${bombName.toUpperCase()} · TỚI ${nextPlayer.name}`,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();

  // NEVER announce insertIdx publicly!
  return {
    ok: true,
    state,
    sfx: 'play_card',
  };
}

/**
 * Plays a single playable action card (opening the 5s Nín! counter window).
 */
export function playActionCard(
  state: VitNoState,
  userId: string,
  cardId: VitCardId,
  targetSeat?: number
): VitActionResult {
  if (state.phase !== 'playing') {
    return { ok: false, error: 'Ván chơi chưa bắt đầu hoặc đã kết thúc.', state };
  }
  const blockMsg = hasAnyPendingPrompt(state);
  if (blockMsg) return { ok: false, error: blockMsg, state };

  const seat = getPlayerSeatByUserId(state, userId);
  if (seat === null || seat !== state.currentTurn) {
    return {
      ok: false,
      error: `Hiện đang là lượt của ${state.players[state.currentTurn]?.name}.`,
      state,
    };
  }

  const meta = VIT_CARD_CATALOG[cardId];
  if (!meta.playableDirectly) {
    return {
      ok: false,
      error: `Lá ${meta.name} không đánh lẻ trực tiếp được. Hãy dùng đúng lúc hoặc ghép combo.`,
      state,
    };
  }

  const actor = state.players[seat];
  const idx = actor.hand.indexOf(cardId);
  if (idx === -1) {
    return { ok: false, error: `Bạn không có lá ${meta.name} trên tay.`, state };
  }

  let resolvedTarget = targetSeat;
  if (meta.requiresTarget) {
    const aliveOpps = state.players.filter((p) => p.id && p.alive && p.seat !== seat);
    if (resolvedTarget === undefined) {
      if (aliveOpps.length === 1) {
        resolvedTarget = aliveOpps[0].seat;
      } else {
        return { ok: false, error: `Hãy chọn 1 đối thủ mục tiêu cho lá ${meta.name}.`, state };
      }
    }
    const target = state.players[resolvedTarget];
    if (!target || !target.alive || target.seat === seat) {
      return { ok: false, error: 'Mục tiêu không hợp lệ hoặc đã bị loại.', state };
    }
    if (cardId === 'xin_deu' && target.hand.length === 0) {
      return { ok: false, error: `${target.name} hiện không còn lá bài nào trên tay để Xin Đểu.`, state };
    }
  }

  // Spend the card into discard pile
  actor.hand.splice(idx, 1);
  state.discardPile.push(cardId);

  const targetName =
    resolvedTarget !== undefined ? state.players[resolvedTarget]?.name : undefined;
  const label = targetName
    ? `${actor.name} đánh ${meta.name} lên ${targetName}`
    : `${actor.name} đánh ${meta.name}`;

  return openNinWindow(
    state,
    { kind: 'card', cardId, actorSeat: seat, targetSeat: resolvedTarget },
    label,
    cardId
  );
}

/**
 * Plays a blinded random slot index when afflicted by Mù Tạm Thời!
 */
export function playBlindCardSlot(
  state: VitNoState,
  userId: string,
  slotIndex: number,
  rng: () => number = secureRng
): VitActionResult {
  if (state.phase !== 'playing') {
    return { ok: false, error: 'Ván chơi chưa bắt đầu.', state };
  }
  const blockMsg = hasAnyPendingPrompt(state);
  if (blockMsg) return { ok: false, error: blockMsg, state };

  const seat = getPlayerSeatByUserId(state, userId);
  if (seat === null || seat !== state.currentTurn) {
    return { ok: false, error: 'Chưa tới lượt của bạn.', state };
  }
  const actor = state.players[seat];
  if (slotIndex < 0 || slotIndex >= actor.hand.length) {
    return { ok: false, error: 'Vị trí lá bài không hợp lệ.', state };
  }

  const cardId = actor.hand[slotIndex];
  const meta = VIT_CARD_CATALOG[cardId];

  // If blind-played card is not playable directly -> wasted straight into discard pile!
  if (!meta.playableDirectly) {
    actor.hand.splice(slotIndex, 1);
    if (cardId === 'vit_no') {
      // Blind-playing a held Vịt Nổ triggers detonation!
      return triggerVitNoOnSeat(state, seat, rng, false);
    }
    state.discardPile.push(cardId);
    // If they just blind-discarded Chồng Giáp Vịt while holding Vịt Nổ -> BOOM!
    if (cardId === 'chong_giap_vit' && actor.hand.includes('vit_no')) {
      const vitIdx = actor.hand.indexOf('vit_no');
      actor.hand.splice(vitIdx, 1);
      state.feed = pushFeed(
        state.feed,
        `${actor.name} đánh mù trúng ngay Chồng Giáp Vịt! Vịt Nổ trên tay lập tức kích nổ!`
      );
      return triggerVitNoOnSeat(state, seat, rng, false);
    }
    state.feed = pushFeed(
      state.feed,
      `${actor.name} đang bị Mù Tạm Thời, đánh bừa lá ${meta.name} nhưng lá này không có tác dụng đánh lẻ nên bị bỏ phí!`
    );
    state.lastVisual = {
      kind: 'play_card',
      actorSeat: seat,
      cardId,
      subtitle: `${actor.name} ĐÁNH MÙ PHÍ ${meta.shortName.toUpperCase()}`,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      publicVoiceText: `${actor.name} đánh mù trúng lá ${meta.name} nên bị bỏ phí.`,
      sfx: 'play_card',
    };
  }

  // Pick random alive opponent if targeted
  let targetSeat: number | undefined;
  if (meta.requiresTarget) {
    const aliveOpps = state.players.filter((p) => p.id && p.alive && p.seat !== seat);
    const validOpps =
      cardId === 'xin_deu' ? aliveOpps.filter((p) => p.hand.length > 0) : aliveOpps;
    if (validOpps.length === 0) {
      actor.hand.splice(slotIndex, 1);
      state.discardPile.push(cardId);
      state.feed = pushFeed(state.feed, `${actor.name} đánh mù ${meta.name} nhưng không có mục tiêu hợp lệ nên bị phí!`);
      state.updatedAt = Date.now();
      return { ok: true, state, sfx: 'play_card' };
    }
    targetSeat = validOpps[Math.floor(rng() * validOpps.length)].seat;
  }

  return playActionCard(state, userId, cardId, targetSeat);
}

/**
 * Plays a Combo:
 * - Pair (2 identical cards): blind steal 1 random card from target
 * - Triple (3 identical cards): name any card & steal it from target if they have it
 * - Five distinct cards: pick any non-bomb card from discardPile
 */
export function playCombo(
  state: VitNoState,
  userId: string,
  combo:
    | { kind: 'pair'; cardId: VitCardId; targetSeat: number }
    | { kind: 'triple'; cardId: VitCardId; targetSeat: number; requestedCard: VitCardId }
    | { kind: 'five'; cards: VitCardId[]; wantedDiscardCard: VitCardId }
): VitActionResult {
  if (state.phase !== 'playing') {
    return { ok: false, error: 'Ván chơi chưa bắt đầu hoặc đã kết thúc.', state };
  }
  const blockMsg = hasAnyPendingPrompt(state);
  if (blockMsg) return { ok: false, error: blockMsg, state };

  const seat = getPlayerSeatByUserId(state, userId);
  if (seat === null || seat !== state.currentTurn) {
    return { ok: false, error: 'Hiện chưa tới lượt của bạn.', state };
  }
  const actor = state.players[seat];

  if (combo.kind === 'pair') {
    const count = actor.hand.filter((c) => c === combo.cardId).length;
    if (count < 2) {
      return { ok: false, error: `Bạn cần ít nhất 2 lá ${VIT_CARD_CATALOG[combo.cardId].name} để đánh Combo Đôi.`, state };
    }
    const target = state.players[combo.targetSeat];
    if (!target || !target.alive || target.seat === seat || target.hand.length === 0) {
      return { ok: false, error: 'Đối thủ không hợp lệ hoặc không còn bài để cướp.', state };
    }
    for (let i = 0; i < 2; i++) {
      actor.hand.splice(actor.hand.indexOf(combo.cardId), 1);
      state.discardPile.push(combo.cardId);
    }
    const label = `${actor.name} tung ĐÔI ${VIT_CARD_CATALOG[combo.cardId].name} cướp mù 1 lá của ${target.name}`;
    return openNinWindow(
      state,
      { kind: 'combo_pair', cardId: combo.cardId, actorSeat: seat, targetSeat: combo.targetSeat },
      label,
      combo.cardId,
      2
    );
  }

  if (combo.kind === 'triple') {
    const count = actor.hand.filter((c) => c === combo.cardId).length;
    if (count < 3) {
      return { ok: false, error: `Bạn cần 3 lá ${VIT_CARD_CATALOG[combo.cardId].name} để đánh Combo Ba.`, state };
    }
    const target = state.players[combo.targetSeat];
    if (!target || !target.alive || target.seat === seat) {
      return { ok: false, error: 'Đối thủ mục tiêu không hợp lệ.', state };
    }
    for (let i = 0; i < 3; i++) {
      actor.hand.splice(actor.hand.indexOf(combo.cardId), 1);
      state.discardPile.push(combo.cardId);
    }
    const wantedName = VIT_CARD_CATALOG[combo.requestedCard].name;
    const label = `${actor.name} tung BA ${VIT_CARD_CATALOG[combo.cardId].name} đòi lá ${wantedName} của ${target.name}`;
    return openNinWindow(
      state,
      {
        kind: 'combo_triple',
        cardId: combo.cardId,
        actorSeat: seat,
        targetSeat: combo.targetSeat,
        requestedCard: combo.requestedCard,
      },
      label,
      combo.cardId,
      3
    );
  }

  // Five distinct cards!
  const unique = Array.from(new Set(combo.cards)).filter((c) => c !== 'vit_no' && c !== 'vit_den');
  if (unique.length !== 5) {
    return { ok: false, error: 'Combo Ngũ Sắc cần đúng 5 lá khác loại nhau.', state };
  }
  for (const c of unique) {
    if (!actor.hand.includes(c)) {
      return { ok: false, error: `Bạn không có đủ lá ${VIT_CARD_CATALOG[c].name} trên tay.`, state };
    }
  }
  if (!state.discardPile.includes(combo.wantedDiscardCard)) {
    return { ok: false, error: 'Lá bạn muốn nhặt không có trong chồng bài bỏ.', state };
  }
  for (const c of unique) {
    actor.hand.splice(actor.hand.indexOf(c), 1);
    state.discardPile.push(c);
  }
  const wantedName = VIT_CARD_CATALOG[combo.wantedDiscardCard].name;
  const label = `${actor.name} tung NGŨ SẮC (5 lá khác loại) nhặt ${wantedName} từ chồng bỏ`;
  return openNinWindow(
    state,
    {
      kind: 'combo_five',
      cardsPlayed: unique,
      actorSeat: seat,
      wantedDiscardCard: combo.wantedDiscardCard,
    },
    label,
    combo.wantedDiscardCard,
    5
  );
}

function openNinWindow(
  state: VitNoState,
  action: VitPendingAction,
  label: string,
  visualCard: VitCardId,
  cardQty = 1
): VitActionResult {
  const now = Date.now();
  const win: NinWindowState = {
    action,
    label,
    actorSeat: action.actorSeat,
    ninCount: 0,
    openedAt: now,
    expiresAt: now + NIN_WINDOW_MS,
  };
  state.ninWindow = win;
  state.feed = pushFeed(
    state.feed,
    `${label}! Ai có lá NÍN! bấm nút bên dưới (có 10 giây sau khi xong hoạt ảnh) để HỦY lá vừa đánh.`
  );
  const targetSeat = 'targetSeat' in action ? action.targetSeat : undefined;
  state.lastVisual = {
    kind: 'play_card',
    actorSeat: action.actorSeat,
    targetSeat,
    cardId: visualCard,
    cardQty: cardQty > 1 ? cardQty : undefined,
    subtitle: `${label.toUpperCase()}`,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = now;

  return {
    ok: true,
    state,
    sfx: 'play_card',
    scheduleNinTimer: true,
  };
}

/**
 * Any alive player holding a `Nín!` card can smash the Nín! button during the 10-second counter window!
 * Odd ninCount = CANCELLED; Even ninCount = SUPER-NÍN (ACTION PROCEEDS)!
 */
export function playNinCounter(state: VitNoState, userId: string): VitActionResult {
  if (state.phase !== 'playing' || !state.ninWindow) {
    return { ok: false, error: 'Hiện không có lá bài nào đang trong cửa sổ chờ Nín!.', state };
  }
  const seat = getPlayerSeatByUserId(state, userId);
  if (seat === null || !state.players[seat].alive) {
    return { ok: false, error: 'Chỉ người chơi còn sống trên bàn mới được thả Nín!.', state };
  }
  const player = state.players[seat];
  const ninIdx = player.hand.indexOf('nin');
  if (ninIdx === -1) {
    return { ok: false, error: 'Bạn không có lá Nín! nào trên tay để chặn.', state };
  }

  player.hand.splice(ninIdx, 1);
  state.discardPile.push('nin');

  const now = Date.now();
  state.ninWindow.ninCount += 1;
  state.ninWindow.lastNinSeat = seat;
  state.ninWindow.expiresAt = now + NIN_WINDOW_MS;

  const isBlocking = state.ninWindow.ninCount % 2 === 1;
  const tag = isBlocking ? 'CHẶN ĐỨNG!' : 'CHẶN CHỒNG (TIẾP TỤC)!';
  state.feed = pushFeed(
    state.feed,
    `${player.name} thả NÍN! (Lần ${state.ninWindow.ninCount} — ${tag}) Gia hạn thêm 10 giây!`
  );
  state.lastVisual = {
    kind: 'nin_flash',
    actorSeat: seat,
    cardId: 'nin',
    ninCount: state.ninWindow.ninCount,
    subtitle: `${player.name} THẢ NÍN! ×${state.ninWindow.ninCount}`,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = now;

  return {
    ok: true,
    state,
    publicVoiceText: `${player.name} chặn bài bằng lá Nín!`,
    sfx: 'nin',
    scheduleNinTimer: true,
  };
}

/**
 * Resolves the active 5s Nín! window once the timer expires (or immediately if no one else has Nín!).
 */
export function resolveNinWindow(
  state: VitNoState,
  rng: () => number = secureRng
): VitActionResult {
  const win = state.ninWindow;
  if (!win) {
    return { ok: false, error: 'Không có cửa sổ Nín! nào đang mở.', state };
  }
  state.ninWindow = undefined;

  // Odd number of Nín! -> ACTION CANCELLED!
  if (win.ninCount % 2 === 1) {
    state.feed = pushFeed(
      state.feed,
      `Hết giờ! ${win.label} đã bị NÍN! chặn đứng hoàn toàn.`
    );
    state.lastVisual = {
      kind: 'idle',
      actorSeat: state.currentTurn,
      subtitle: 'ĐÃ BỊ NÍN! CHẶN ĐỨNG',
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      sfx: 'nin',
    };
  }

  // Even number of Nín! (0, 2, 4...) -> EXECUTE THE PENDING ACTION!
  const act = win.action;
  const actor = state.players[act.actorSeat];

  if (act.kind === 'combo_pair') {
    const target = state.players[act.targetSeat];
    if (!target || !target.alive || target.hand.length === 0) {
      state.feed = pushFeed(state.feed, `${target?.name ?? 'Đối thủ'} không còn bài để cướp.`);
      state.updatedAt = Date.now();
      return { ok: true, state };
    }
    const stealIdx = Math.floor(rng() * target.hand.length);
    const stolen = target.hand.splice(stealIdx, 1)[0];

    // Special interaction: stealing a hidden Vịt Nổ out of someone's Chồng Giáp Vịt hand!
    if (stolen === 'vit_no') {
      state.feed = pushFeed(
        state.feed,
        `QUÁ ĐEN! ${actor.name} cướp mù đúng lá Vịt Nổ giấu trên tay ${target.name}!`
      );
      return triggerVitNoOnSeat(state, actor.seat, rng, true);
    }

    actor.hand.push(stolen);

    // Special interaction: stealing Chồng Giáp Vịt from someone currently holding a Vịt Nổ -> victim explodes!
    if (stolen === 'chong_giap_vit' && target.hand.includes('vit_no')) {
      target.hand.splice(target.hand.indexOf('vit_no'), 1);
      state.feed = pushFeed(
        state.feed,
        `${actor.name} cướp trúng Chồng Giáp Vịt của ${target.name}! Vịt Nổ trên tay ${target.name} lập tức kích nổ!`
      );
      return triggerVitNoOnSeat(state, target.seat, rng, false);
    }

    state.feed = pushFeed(
      state.feed,
      `${actor.name} cướp mù thành công 1 lá bí mật từ tay ${target.name}!`
    );
    state.lastVisual = {
      kind: 'idle',
      actorSeat: actor.seat,
      targetSeat: target.seat,
      subtitle: `${actor.name} CƯỚP 1 LÁ CỦA ${target.name}`,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    const thiefIntel = {
      recipientId: actor.id,
      kind: 'stolen_card' as const,
      title: 'Cướp thành công (Combo Đôi)',
      summary: `Bạn vừa cướp mù được lá **${VIT_CARD_CATALOG[stolen].name}** từ tay **${target.name}**!`,
      cards: [stolen],
    };
    const victimIntel = {
      recipientId: target.id,
      kind: 'lost_card' as const,
      title: 'Bị cướp bài (Combo Đôi)!',
      summary: `**${actor.name}** vừa tung Combo Đôi cướp mất lá **${VIT_CARD_CATALOG[stolen].name}** trên tay bạn!`,
      cards: [stolen],
    };
    return {
      ok: true,
      state,
      privateIntel: thiefIntel,
      privateIntels: [thiefIntel, victimIntel],
      publicVoiceText: `${actor.name} cướp thành công một lá từ ${target.name}.`,
      sfx: 'play_card',
    };
  }

  if (act.kind === 'combo_triple') {
    const target = state.players[act.targetSeat];
    const reqMeta = VIT_CARD_CATALOG[act.requestedCard];
    const foundIdx = target?.alive ? target.hand.indexOf(act.requestedCard) : -1;
    if (foundIdx === -1) {
      state.feed = pushFeed(
        state.feed,
        `${actor.name} gọi tên ${reqMeta.name} nhưng ${target?.name} không có! Mất trắng Combo Ba.`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        subtitle: `GỌI HỤT ${reqMeta.shortName.toUpperCase()}!`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${target?.name} không có lá ${reqMeta.name}. ${actor.name} gọi hụt rồi.`,
        sfx: 'play_card',
      };
    }

    target.hand.splice(foundIdx, 1);
    actor.hand.push(act.requestedCard);
    if (act.requestedCard === 'chong_giap_vit' && target.hand.includes('vit_no')) {
      target.hand.splice(target.hand.indexOf('vit_no'), 1);
      state.feed = pushFeed(
        state.feed,
        `${actor.name} gọi đúng Chồng Giáp Vịt của ${target.name}! Vịt Nổ trên tay ${target.name} lập tức kích nổ!`
      );
      return triggerVitNoOnSeat(state, target.seat, rng, false);
    }

    state.feed = pushFeed(
      state.feed,
      `${actor.name} gọi trúng phóc! ${target.name} buộc phải nộp lá ${reqMeta.name}!`
    );
    state.lastVisual = {
      kind: 'idle',
      actorSeat: actor.seat,
      targetSeat: target.seat,
      cardId: act.requestedCard,
      subtitle: `${target.name} NỘP ${reqMeta.shortName.toUpperCase()}!`,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      privateIntels: [
        {
          recipientId: actor.id,
          kind: 'stolen_card',
          title: 'Gọi trúng Combo Ba!',
          summary: `Bạn vừa lấy được lá **${reqMeta.name}** từ tay **${target.name}**!`,
          cards: [act.requestedCard],
        },
        {
          recipientId: target.id,
          kind: 'lost_card',
          title: 'Bị lấy bài (Combo Ba)!',
          summary: `**${actor.name}** gọi trúng phóc và vừa lấy mất lá **${reqMeta.name}** của bạn!`,
          cards: [act.requestedCard],
        },
      ],
      publicVoiceText: `Trúng phóc! ${target.name} phải nộp lá ${reqMeta.name} cho ${actor.name}.`,
      sfx: 'play_card',
    };
  }

  if (act.kind === 'combo_five') {
    const pickIdx = state.discardPile.lastIndexOf(act.wantedDiscardCard);
    const meta = VIT_CARD_CATALOG[act.wantedDiscardCard];
    if (pickIdx !== -1) {
      state.discardPile.splice(pickIdx, 1);
      actor.hand.push(act.wantedDiscardCard);
    }
    state.feed = pushFeed(
      state.feed,
      `${actor.name} kích hoạt Ngũ Sắc và nhặt lá ${meta.name} từ chồng bài bỏ lên tay!`
    );
    state.lastVisual = {
      kind: 'idle',
      actorSeat: actor.seat,
      cardId: act.wantedDiscardCard,
      subtitle: `${actor.name} NHẶT ${meta.shortName.toUpperCase()}`,
      seq: state.lastVisual.seq + 1,
    };
    state.updatedAt = Date.now();
    return {
      ok: true,
      state,
      publicVoiceText: `${actor.name} nhặt thành công lá ${meta.name} từ chồng bài bỏ.`,
      sfx: 'play_card',
    };
  }

  // Single Action Card resolution!
  const cardId = act.cardId;
  switch (cardId) {
    case 'luon': {
      advanceTurnAfterDrawOrSkip(state, false);
      const next = state.players[state.currentTurn];
      state.feed = pushFeed(
        state.feed,
        `${actor.name} đánh Lượn — bỏ qua 1 lượt rút. Tới lượt ${next.name}.`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        cardId: 'luon',
        subtitle: `${actor.name} LƯỢN · TỚI ${next.name}`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} đánh Lượn, tới lượt ${next.name}.`,
      };
    }

    case 'chay_sap_mat': {
      advanceTurnAfterDrawOrSkip(state, true);
      const next = state.players[state.currentTurn];
      state.feed = pushFeed(
        state.feed,
        `${actor.name} Chạy Sấp Mặt — né sạch mọi lượt cộng dồn! Tới lượt ${next.name}.`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        cardId: 'chay_sap_mat',
        subtitle: `${actor.name} CHẠY SẤP MẶT!`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} Chạy Sấp Mặt né sạch lượt cộng dồn, tới lượt ${next.name}.`,
      };
    }

    case 'dao_chieu': {
      const aliveCount = getAlivePlayers(state).length;
      if (aliveCount > 2) {
        state.direction = state.direction === 1 ? -1 : 1;
      }
      advanceTurnAfterDrawOrSkip(state, false);
      const next = state.players[state.currentTurn];
      const dirLabel = aliveCount > 2 ? 'đảo ngược chiều đánh và bỏ 1 lượt rút' : 'lượn bỏ 1 lượt rút';
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dùng Đảo Chiều (${dirLabel}). Tới lượt ${next.name}.`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        cardId: 'dao_chieu',
        subtitle: `ĐẢO CHIỀU · TỚI ${next.name}`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} Đảo Chiều, tới lượt ${next.name}.`,
      };
    }

    case 'di_don': {
      const stacked = state.turnsRemaining >= 2 ? state.turnsRemaining + 2 : 2;
      state.currentTurn = getNextAliveSeat(state, actor.seat, state.direction);
      state.turnsRemaining = stacked;
      const victim = state.players[state.currentTurn];
      state.feed = pushFeed(
        state.feed,
        `${actor.name} Dí Đòn x2! ${victim.name} phải gánh ${stacked} lượt liên tiếp!`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        targetSeat: victim.seat,
        cardId: 'di_don',
        subtitle: `${victim.name} GÁNH ${stacked} LƯỢT!`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} Dí Đòn, ${victim.name} phải gánh ${stacked} lượt liên tiếp.`,
      };
    }

    case 'chi_dich_danh': {
      const targetSeat = act.targetSeat ?? getNextAliveSeat(state, actor.seat, state.direction);
      const stacked = state.turnsRemaining >= 2 ? state.turnsRemaining + 2 : 2;
      state.currentTurn = targetSeat;
      state.turnsRemaining = stacked;
      const victim = state.players[targetSeat];
      state.feed = pushFeed(
        state.feed,
        `${actor.name} Chỉ Đích Danh x2 thẳng mặt ${victim.name}! Gánh ${stacked} lượt liên tiếp!`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        targetSeat,
        cardId: 'chi_dich_danh',
        subtitle: `CHỈ DANH ${victim.name} ×${stacked}!`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} Chỉ Đích Danh ${victim.name} gánh ${stacked} lượt.`,
      };
    }

    case 'moc_day': {
      return drawCardFromDeck(state, actor.id, true, rng);
    }

    case 'xao_tung': {
      state.deck = shuffle(state.deck, rng);
      state.feed = pushFeed(state.feed, `${actor.name} đã Xào Tung cả xấp bài rút! Vẫn là lượt của ${actor.name}.`);
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        cardId: 'xao_tung',
        subtitle: `${actor.name} XÀO TUNG XẤP RÚT!`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} đã Xào Tung xấp bài rút.`,
      };
    }

    case 'doi_dinh_day': {
      if (state.deck.length >= 2) {
        const top = state.deck[0];
        state.deck[0] = state.deck[state.deck.length - 1];
        state.deck[state.deck.length - 1] = top;
      }
      state.feed = pushFeed(state.feed, `${actor.name} đã Đổi Đỉnh Đáy xấp rút! Vẫn là lượt của ${actor.name}.`);
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        cardId: 'doi_dinh_day',
        subtitle: 'ĐÃ ĐỔI LÁ ĐỈNH VÀ LÁ ĐÁY!',
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} đã đổi lá đỉnh và lá đáy.`,
      };
    }

    case 'soi_3_la': {
      const top3 = state.deck.slice(0, 3);
      state.feed = pushFeed(state.feed, `${actor.name} đã Soi 3 Lá trên đỉnh xấp rút.`);
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        cardId: 'soi_3_la',
        subtitle: `${actor.name} ĐÃ SOI 3 LÁ ĐỈNH`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        privateIntel: {
          recipientId: actor.id,
          kind: 'peek_3',
          title: 'Kết quả Soi 3 Lá (Từ trên xuống)',
          summary:
            top3.length > 0
              ? top3
                  .map((c, i) => `**#${i + 1}:** ${VIT_CARD_CATALOG[c].name}`)
                  .join('  →  ')
              : 'Xấp rút đã cạn!',
          cards: top3,
        },
        publicVoiceText: `${actor.name} đã soi ba lá trên đỉnh.`,
      };
    }

    case 'xep_3_la': {
      const top3 = state.deck.slice(0, 3);
      if (top3.length <= 1 || actor.isBot) {
        if (actor.isBot && top3.length >= 2) {
          const safe = top3.filter((c) => c !== 'vit_no' && c !== 'vit_den');
          const bombs = top3.filter((c) => c === 'vit_no' || c === 'vit_den');
          const reordered = [...safe, ...bombs];
          for (let i = 0; i < reordered.length; i++) state.deck[i] = reordered[i];
        }
        state.feed = pushFeed(state.feed, `${actor.name} đã xem và Xếp 3 Lá trên đỉnh xấp.`);
        state.lastVisual = {
          kind: 'idle',
          actorSeat: actor.seat,
          cardId: 'xep_3_la',
          subtitle: `${actor.name} ĐÃ XẾP 3 LÁ ĐỈNH`,
          seq: state.lastVisual.seq + 1,
        };
        state.updatedAt = Date.now();
        return {
          ok: true,
          state,
          publicVoiceText: `${actor.name} đã sắp xếp lại ba lá đỉnh.`,
        };
      }

      state.pendingAlter = {
        seat: actor.seat,
        topCards: [...top3],
      };
      state.feed = pushFeed(state.feed, `${actor.name} đang bí mật Xếp 3 Lá trên đỉnh xấp...`);
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        cardId: 'xep_3_la',
        subtitle: `${actor.name} ĐANG XẾP 3 LÁ ĐỈNH...`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        privateIntel: {
          recipientId: actor.id,
          kind: 'alter_3',
          title: 'Xếp 3 Lá — Chọn thứ tự mới',
          summary:
            top3.map((c, i) => `**#${i + 1}:** ${VIT_CARD_CATALOG[c].name}`).join('  →  ') +
            '\nBấm nút **Xếp 3 Lá** trên bàn để chọn thứ tự mới (hoặc giữ nguyên).',
          cards: top3,
        },
        publicVoiceText: `${actor.name} đang xếp lại ba lá đỉnh.`,
      };
    }

    case 'xin_deu': {
      const targetSeat = act.targetSeat ?? getNextAliveSeat(state, actor.seat, state.direction);
      const target = state.players[targetSeat];
      if (!target || !target.alive || target.hand.length === 0) {
        state.feed = pushFeed(state.feed, `${target?.name ?? 'Đối thủ'} không còn bài để Xin Đểu.`);
        state.updatedAt = Date.now();
        return { ok: true, state };
      }

      if (target.isBot) {
        const giveIdx = pickLeastValuableCardIndex(target.hand);
        return submitFavorCard(state, target.id, giveIdx, rng, true);
      }

      state.pendingFavor = {
        fromSeat: targetSeat,
        toSeat: actor.seat,
      };
      state.feed = pushFeed(
        state.feed,
        `${actor.name} Xin Đểu ${target.name}! Đang chờ ${target.name} bấm nút Nộp 1 Lá...`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        targetSeat,
        cardId: 'xin_deu',
        subtitle: `CHỜ ${target.name} NỘP 1 LÁ`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} Xin Đểu ${target.name} một lá bài.`,
      };
    }

    case 'dong_thue': {
      const targetSeat = act.targetSeat ?? getNextAliveSeat(state, actor.seat, state.direction);
      const target = state.players[targetSeat];
      target.taxedBySeat = actor.seat;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} dán tem Đóng Thuế lên ${target.name}! Lần rút an toàn tới ${target.name} phải nộp thẳng lá bài đó cho ${actor.name}.`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        targetSeat,
        cardId: 'dong_thue',
        subtitle: `${target.name} BỊ ĐÓNG THUẾ!`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} gài Đóng Thuế lên ${target.name}.`,
      };
    }

    case 'mu_tam_thoi': {
      const targetSeat = act.targetSeat ?? getNextAliveSeat(state, actor.seat, state.direction);
      const target = state.players[targetSeat];
      target.blinded = true;
      state.feed = pushFeed(
        state.feed,
        `${actor.name} bịt mắt ${target.name} bằng Mù Tạm Thời! Toàn bộ bài trên tay bị che cho tới khi rút bài an toàn.`
      );
      state.lastVisual = {
        kind: 'idle',
        actorSeat: actor.seat,
        targetSeat,
        cardId: 'mu_tam_thoi',
        subtitle: `${target.name} BỊ MÙ TẠM THỜI!`,
        seq: state.lastVisual.seq + 1,
      };
      state.updatedAt = Date.now();
      return {
        ok: true,
        state,
        publicVoiceText: `${actor.name} bịt mắt ${target.name} bằng Mù Tạm Thời.`,
      };
    }

    default:
      state.updatedAt = Date.now();
      return { ok: true, state };
  }
}

export function pickLeastValuableCardIndex(hand: VitCardId[]): number {
  const priority: VitCardId[] = [
    'dep_to_ong',
    'phao_dap',
    'tra_da',
    'chao_gang',
    'loa_keo_keo',
    'xao_tung',
    'doi_dinh_day',
    'soi_3_la',
    'xin_deu',
    'mu_tam_thoi',
    'dong_thue',
    'luon',
    'dao_chieu',
    'moc_day',
    'di_don',
    'chi_dich_danh',
    'xep_3_la',
    'chay_sap_mat',
    'nin',
    'dap_ngoi',
    'chong_giap_vit',
  ];
  for (const id of priority) {
    const idx = hand.indexOf(id);
    if (idx !== -1) return idx;
  }
  return 0;
}

/**
 * Target submits 1 card from their hand to complete `Xin Đểu`.
 */
export function submitFavorCard(
  state: VitNoState,
  userId: string,
  handIndex: number,
  rng: () => number = secureRng,
  allowDirect = false
): VitActionResult {
  if (!allowDirect && !state.pendingFavor) {
    return { ok: false, error: 'Hiện không có yêu cầu Xin Đểu nào.', state };
  }
  const fromSeat = state.pendingFavor ? state.pendingFavor.fromSeat : getPlayerSeatByUserId(state, userId)!;
  const toSeat = state.pendingFavor ? state.pendingFavor.toSeat : state.currentTurn;
  const victim = state.players[fromSeat];
  const receiver = state.players[toSeat];

  if (!victim || (!allowDirect && victim.id !== userId)) {
    return { ok: false, error: `Chỉ ${victim?.name ?? 'người bị Xin Đểu'} mới được nộp lá bài.`, state };
  }

  state.pendingFavor = undefined;
  const safeIdx = Math.max(0, Math.min(victim.hand.length - 1, handIndex));
  const given = victim.hand.splice(safeIdx, 1)[0];

  if (!given) {
    state.updatedAt = Date.now();
    return { ok: true, state };
  }

  if (given === 'vit_no') {
    state.feed = pushFeed(
      state.feed,
      `CÚ LỪA THẾ KỶ! ${victim.name} đẩy luôn lá Vịt Nổ trên tay sang cho ${receiver.name}!`
    );
    return triggerVitNoOnSeat(state, receiver.seat, rng, true);
  }

  receiver.hand.push(given);

  // If victim gave away Chồng Giáp Vịt while holding Vịt Nổ -> victim explodes!
  if (given === 'chong_giap_vit' && victim.hand.includes('vit_no')) {
    victim.hand.splice(victim.hand.indexOf('vit_no'), 1);
    state.feed = pushFeed(
      state.feed,
      `${victim.name} lỡ nộp mất Chồng Giáp Vịt! Vịt Nổ trên tay lập tức kích nổ!`
    );
    return triggerVitNoOnSeat(state, victim.seat, rng, false);
  }

  state.feed = pushFeed(
    state.feed,
    `${victim.name} đã nộp 1 lá bí mật cho ${receiver.name}. Vẫn là lượt của ${receiver.name}.`
  );
  state.lastVisual = {
    kind: 'idle',
    actorSeat: receiver.seat,
    subtitle: `${victim.name} ĐÃ NỘP BÀI`,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();
  const receiverIntel = {
    recipientId: receiver.id,
    kind: 'stolen_card' as const,
    title: 'Đã nhận bài từ Xin Đểu',
    summary: `**${victim.name}** vừa nộp cho bạn lá **${VIT_CARD_CATALOG[given].name}**!`,
    cards: [given],
  };
  const victimIntel = {
    recipientId: victim.id,
    kind: 'lost_card' as const,
    title: 'Đã nộp bài Xin Đểu',
    summary: `Bạn đã nộp lá **${VIT_CARD_CATALOG[given].name}** cho **${receiver.name}**.`,
    cards: [given],
  };
  return {
    ok: true,
    state,
    privateIntel: receiverIntel,
    privateIntels: [receiverIntel, victimIntel],
    publicVoiceText: `${victim.name} đã nộp một lá cho ${receiver.name}.`,
    sfx: 'play_card',
  };
}

/**
 * Applies the player's chosen order for `Xếp 3 Lá` (e.g. permutation `[2, 0, 1]`).
 */
export function submitAlterOrder(
  state: VitNoState,
  userId: string,
  order: number[]
): VitActionResult {
  if (!state.pendingAlter) {
    return { ok: false, error: 'Hiện không có lượt Xếp 3 Lá nào đang chờ.', state };
  }
  const { seat, topCards } = state.pendingAlter;
  const player = state.players[seat];
  if (!player || player.id !== userId) {
    return { ok: false, error: `Chỉ ${player?.name} mới được sắp xếp 3 lá đỉnh.`, state };
  }

  const count = Math.min(topCards.length, state.deck.length);
  if (order.length === count) {
    const rearranged = order.map((idx) => topCards[idx]);
    for (let i = 0; i < count; i++) {
      state.deck[i] = rearranged[i];
    }
  }
  state.pendingAlter = undefined;
  state.feed = pushFeed(
    state.feed,
    `${player.name} đã sắp xếp xong ${count} lá trên đỉnh xấp! Vẫn là lượt của ${player.name}.`
  );
  state.lastVisual = {
    kind: 'idle',
    actorSeat: seat,
    cardId: 'xep_3_la',
    subtitle: `${player.name} ĐÃ XẾP XONG 3 LÁ`,
    seq: state.lastVisual.seq + 1,
  };
  state.updatedAt = Date.now();
  return {
    ok: true,
    state,
    publicVoiceText: `${player.name} đã sắp xếp xong các lá trên đỉnh xấp rút.`,
    sfx: 'play_card',
  };
}

export function forfeitVitNoPlayer(
  state: VitNoState,
  userId: string,
  rng: () => number = secureRng
): VitActionResult {
  if (state.phase !== 'playing') {
    return { ok: false, error: 'Ván chơi không đang diễn ra.', state };
  }
  const seat = getPlayerSeatByUserId(state, userId);
  if (seat === null || !state.players[seat].alive) {
    return { ok: false, error: 'Bạn không còn đang chơi trong bàn này.', state };
  }
  return eliminatePlayer(state, seat, 'forfeit', rng);
}

/**
 * Smart Bot Vịt AI decision for playing Vịt Nổ when a bot holds the turn!
 */
export function decideVitNoBotAction(
  state: VitNoState,
  botSeat: number,
  rng: () => number = secureRng
):
  | { type: 'draw' }
  | { type: 'card'; cardId: VitCardId; targetSeat?: number }
  | { type: 'pair'; cardId: VitCardId; targetSeat: number } {
  const bot = state.players[botSeat];
  const prob = getBombDrawProbability(state);
  const aliveOpps = state.players.filter((p) => p.id && p.alive && p.seat !== botSeat);
  const bestTarget =
    aliveOpps.sort((a, b) => b.hand.length - a.hand.length)[0]?.seat ??
    getNextAliveSeat(state, botSeat);

  // If top is visibly Vịt Đen face-up OR high bomb chance (> 28%) -> dodge!
  if (prob.topIsFaceUpVitDen || prob.percent >= 28 || state.turnsRemaining >= 2) {
    if (state.turnsRemaining >= 2 && bot.hand.includes('chay_sap_mat')) {
      return { type: 'card', cardId: 'chay_sap_mat' };
    }
    if (bot.hand.includes('di_don')) {
      return { type: 'card', cardId: 'di_don' };
    }
    if (bot.hand.includes('chi_dich_danh')) {
      return { type: 'card', cardId: 'chi_dich_danh', targetSeat: bestTarget };
    }
    if (bot.hand.includes('luon')) {
      return { type: 'card', cardId: 'luon' };
    }
    if (bot.hand.includes('dao_chieu')) {
      return { type: 'card', cardId: 'dao_chieu' };
    }
    if (bot.hand.includes('moc_day') && prob.topIsFaceUpVitDen) {
      return { type: 'card', cardId: 'moc_day' };
    }
    if (bot.hand.includes('doi_dinh_day') && prob.topIsFaceUpVitDen) {
      return { type: 'card', cardId: 'doi_dinh_day' };
    }
    if (bot.hand.includes('xao_tung') && prob.topIsFaceUpVitDen) {
      return { type: 'card', cardId: 'xao_tung' };
    }
  }

  // Occasionally play tactical/harassment cards (35% chance)
  if (rng() < 0.35) {
    if (bot.hand.includes('dong_thue') && aliveOpps.length > 0) {
      return { type: 'card', cardId: 'dong_thue', targetSeat: bestTarget };
    }
    if (bot.hand.includes('mu_tam_thoi') && aliveOpps.length > 0) {
      return { type: 'card', cardId: 'mu_tam_thoi', targetSeat: bestTarget };
    }
    if (bot.hand.includes('xin_deu') && state.players[bestTarget]?.hand.length > 0) {
      return { type: 'card', cardId: 'xin_deu', targetSeat: bestTarget };
    }
    // Check for any street pair
    for (const c of STREET_COMBO_IDS) {
      if (bot.hand.filter((x) => x === c).length >= 2 && state.players[bestTarget]?.hand.length > 0) {
        return { type: 'pair', cardId: c, targetSeat: bestTarget };
      }
    }
    if (bot.hand.includes('xep_3_la')) {
      return { type: 'card', cardId: 'xep_3_la' };
    }
  }

  return { type: 'draw' };
}
