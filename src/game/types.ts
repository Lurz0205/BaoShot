export type ShellType = 'live' | 'blank';

export type ItemId =
  | 'magnifying_glass'
  | 'handsaw'
  | 'beer'
  | 'cigarettes'
  | 'handcuffs'
  | 'burner_phone'
  | 'inverter'
  | 'adrenaline'
  | 'expired_meds'
  | 'jammer';

export interface ItemMeta {
  id: ItemId;
  name: string;
  shortName: string;
  emoji: string;
  description: string;
  spriteKey: string;
  /** Whether item returns private ephemeral intel */
  isPrivateIntel?: boolean;
  /** Whether item requires selecting an opponent item to steal */
  requiresTargetItem?: boolean;
}

export const ITEM_CATALOG: Record<ItemId, ItemMeta> = {
  magnifying_glass: {
    id: 'magnifying_glass',
    name: 'Kính Lúp',
    shortName: 'Kính Lúp',
    emoji: '🔍',
    description: 'Soi kín viên đạn đang nằm trong nòng súng (chỉ mình bạn thấy).',
    spriteKey: 'item_magnifying_glass',
    isPrivateIntel: true,
  },
  handsaw: {
    id: 'handsaw',
    name: 'Cưa Sắt',
    shortName: 'Cưa Nòng',
    emoji: '🪚',
    description: 'Cưa ngắn nòng shotgun — phát bắn tới nếu nổ sẽ gây x2 sát thương.',
    spriteKey: 'item_handsaw',
  },
  beer: {
    id: 'beer',
    name: 'Lon Bia Hơi',
    shortName: 'Bia Hơi',
    emoji: '🍺',
    description: 'Nốc 1 ngụm, kéo cò xả bỏ viên đạn hiện tại ra khỏi nòng.',
    spriteKey: 'item_beer',
  },
  cigarettes: {
    id: 'cigarettes',
    name: 'Bao Thuốc Lá',
    shortName: 'Thuốc Lá',
    emoji: '🚬',
    description: 'Rít một hơi bình tĩnh, hồi +1 điện tích (tắt tác dụng khi Cắt Dây).',
    spriteKey: 'item_cigarettes',
  },
  handcuffs: {
    id: 'handcuffs',
    name: 'Còng Tay',
    shortName: 'Còng Tay',
    emoji: '⛓️',
    description: 'Xích đối thủ kế tiếp vào ghế, khiến họ mất trắng 1 lượt.',
    spriteKey: 'item_handcuffs',
  },
  burner_phone: {
    id: 'burner_phone',
    name: 'Điện Thoại Cùi',
    shortName: 'ĐT Cùi',
    emoji: '📱',
    description: 'Giọng lạ báo mật vị trí 1 viên đạn phía sau trong băng (chỉ bạn thấy).',
    spriteKey: 'item_burner_phone',
    isPrivateIntel: true,
  },
  inverter: {
    id: 'inverter',
    name: 'Bộ Đảo Cực',
    shortName: 'Đảo Cực',
    emoji: '🔀',
    description: 'Đảo ngược kín viên đạn trong nòng (Đạn Đỏ ↔ Đạn Xanh).',
    spriteKey: 'item_inverter',
  },
  adrenaline: {
    id: 'adrenaline',
    name: 'Ống Adrenaline',
    shortName: 'Adrenaline',
    emoji: '💉',
    description: 'Chích liều kích thích, cướp ngay 1 món đồ của đối thủ dùng liền!',
    spriteKey: 'item_adrenaline',
    requiresTargetItem: true,
  },
  expired_meds: {
    id: 'expired_meds',
    name: 'Thuốc Hết Hạn',
    shortName: 'Thuốc Quá Đát',
    emoji: '💊',
    description: 'Chơi hệ tâm linh: 50% hồi +2 tim, 50% ngộ độc mất -1 tim.',
    spriteKey: 'item_expired_meds',
  },
  jammer: {
    id: 'jammer',
    name: 'Máy Phá Sóng',
    shortName: 'Phá Sóng',
    emoji: '📡',
    description: 'Khóa toàn bộ túi đồ đối thủ ở lượt tới, ép bắn tay không.',
    spriteKey: 'item_jammer',
  },
};

export const ALL_ITEM_IDS: ItemId[] = Object.keys(ITEM_CATALOG) as ItemId[];

export type GameMode = 'dealer' | 'pvp' | 'multi';

export type GamePhase =
  | 'lobby'
  | 'playing'
  | 'round_intermission'
  | 'finished';

export type PlayerSeat = number;

export interface PlayerState {
  seat: PlayerSeat;
  id: string;
  name: string;
  isBot: boolean;
  ready: boolean;
  avatarSprite: string;
  /** 1..8 pixel art rank tier ID */
  rankTierId: number;
  /** Current Ranked Points (RP) */
  rankPoints: number;
  hp: number;
  maxHp: number;
  items: ItemId[];
  cuffed: boolean;
  jammed: boolean;
  /** True when in Sudden Death wire-cut threshold (cannot heal) */
  wiresCut: boolean;
  roundsWon: number;
}

export type BoardAnimationKind =
  | 'idle'
  | 'reload'
  | 'fire_live'
  | 'fire_blank'
  | 'item_use'
  | 'adrenaline_steal'
  | 'round_break'
  | 'round_clear'
  | 'victory';

export type PendingTransitionKind = 'reload_rack' | 'round_break' | 'finish_match';

export interface PendingTransitionInfo {
  kind: PendingTransitionKind;
  nextRound: number;
  roundWinnerSeat?: PlayerSeat;
  roundWinnerName?: string;
  loserSeat?: PlayerSeat;
  nextStarterSeat: PlayerSeat;
}

export interface LastActionVisual {
  kind: BoardAnimationKind;
  actorSeat: PlayerSeat;
  targetSeat?: PlayerSeat;
  shellResult?: ShellType;
  damageDealt?: number;
  itemUsed?: ItemId;
  stolenItem?: ItemId;
  stolenFromSeat?: PlayerSeat;
  sawed?: boolean;
  ejectedShell?: ShellType;
  healDelta?: number;
  roundWinnerName?: string;
  /** Newly dealt items per seat during reload / round start so everyone watches items dealt on screen! */
  dealtItems?: Array<{ seat: PlayerSeat; items: ItemId[] }>;
  /** Counter incremented on every action so Discord attachment filename is always fresh */
  seq: number;
}

export interface PrivateIntel {
  recipientId: string;
  kind: 'magnifying_glass' | 'burner_phone' | 'inverter';
  title: string;
  summary: string;
  shellType?: ShellType;
  shellPosition?: number; // 1-indexed from current chamber
  totalRemaining: number;
}

export interface PenaltyCard {
  id: string;
  title: string;
  detail: string;
}

export interface SettlementSummary {
  isRanked: boolean;
  stakePerPlayer: number;
  potTotal: number;
  winnerGain: number;
  winnerBalance: number;
  winnerTierId: number;
  winnerTierName: string;
  promoted: boolean;
  demotedLoserNames: string[];
}

export interface GameState {
  matchId: string;
  channelId: string;
  guildId?: string;
  messageId?: string;
  mode: GameMode;
  phase: GamePhase;
  round: number; // 1..maxRounds
  maxRounds: number; // 1 or 3
  maxPlayers: number; // 2 for dealer/pvp, 2..4 for multi
  /** True = Ranked match (fixed 2 RP per player); False = Casual */
  isRanked: boolean;
  /** Fixed 2 RP when isRanked=true, 0 otherwise */
  rankStake: number;
  enablePenalty: boolean;
  players: PlayerState[];
  currentTurn: PlayerSeat;
  /** Chamber stack: index 0 is the next shell to be fired */
  chamber: ShellType[];
  /** Counts shown publicly when the current rack was loaded */
  rackLiveTotal: number;
  rackBlankTotal: number;
  /** Revealed shells already spent/ejected in this rack */
  spentShells: ShellType[];
  /** Is barrel currently sawed off for x2 damage? */
  barrelSawed: boolean;
  /** Pending adrenaline steal selection by current player */
  pendingAdrenaline: boolean;
  /** Queued reload / round-break / finish-match transition waiting to run after lethal shot/item GIF completes */
  pendingTransition?: PendingTransitionInfo;
  /** Stored winner name during round_intermission pause screen */
  intermissionWinnerName?: string;
  /** Stored next-round starter seat during round_intermission pause screen */
  intermissionNextStarterSeat?: PlayerSeat;
  /** Compact 1-3 line Vietnamese live event feed (never spams channel) */
  feed: string[];
  lastVisual: LastActionVisual;
  winnerSeat?: PlayerSeat;
  loserSeat?: PlayerSeat;
  penalty?: PenaltyCard;
  settlement?: SettlementSummary;
  createdAt: number;
  updatedAt: number;
}

/**
 * Structured audio cue for zero-lag natural Vietnamese Voice Bank playback.
 * Never splices a separate name audio clip onto a verb clip — plays either
 * a pre-baked natural studio clip (0ms) or a pre-rendered complete natural sentence.
 */
export interface VoiceNarrationCue {
  /** Pre-baked studio static clip ID (from assets/audio/tts/*.ogg) — 0ms latency! */
  clipId?: string;
  /** Optional per-match pre-warmed complete natural sentence key (e.g. "turn:0", "win:1", "roundwin:0", "elim:2") */
  matchSentenceKey?: string;
  /** Fallback natural Vietnamese sentence if neither clip nor match sentence exists */
  fallbackText?: string;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  state: GameState;
  privateIntel?: PrivateIntel;
  /** Indicates the bot Dealer should take a turn next */
  triggerDealerTurn?: boolean;
  /** Indicates a follow-up reload, round-break, or finish-match transition must run right after this GIF finishes! */
  hasPendingTransition?: boolean;
  /** Matching voice SFX to play in Discord Voice Channel */
  soundEffect?: 'live_shot' | 'blank_shot' | 'reload';
  /** Delay in ms after Discord edit so SFX hits right on the GIF impact frame */
  soundDelayMs?: number;
  /** Zero-lag natural Vietnamese voice cue */
  voiceCue?: VoiceNarrationCue;
  /** Human-readable narration text (kept for tests & fallback) */
  ttsNarration?: string;
}
