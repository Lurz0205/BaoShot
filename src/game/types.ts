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
    description: 'Bạn được xem viên đạn đang nằm trong nòng là đỏ hay xanh. Chỉ mình bạn thấy.',
    spriteKey: 'item_magnifying_glass',
    isPrivateIntel: true,
  },
  handsaw: {
    id: 'handsaw',
    name: 'Cưa Sắt',
    shortName: 'Cưa Sắt',
    emoji: '🪚',
    description: 'Bạn cưa ngắn nòng súng. Nếu phát bắn kế tiếp là đạn đỏ, người trúng đạn mất 2 tim.',
    spriteKey: 'item_handsaw',
  },
  beer: {
    id: 'beer',
    name: 'Bia',
    shortName: 'Bia',
    emoji: '🍺',
    description: 'Bạn bỏ viên đạn đang trong nòng ra ngoài mà không mất lượt. Cả bàn đều thấy viên đó màu gì.',
    spriteKey: 'item_beer',
  },
  cigarettes: {
    id: 'cigarettes',
    name: 'Thuốc Lá',
    shortName: 'Thuốc Lá',
    emoji: '🚬',
    description: 'Bạn hồi lại 1 tim. Không dùng được khi đã bị Khóa Máu.',
    spriteKey: 'item_cigarettes',
  },
  handcuffs: {
    id: 'handcuffs',
    name: 'Còng Tay',
    shortName: 'Còng Tay',
    emoji: '⛓️',
    description: 'Đối thủ kế tiếp bị mất một lượt.',
    spriteKey: 'item_handcuffs',
  },
  burner_phone: {
    id: 'burner_phone',
    name: 'Điện Thoại',
    shortName: 'Điện Thoại',
    emoji: '📱',
    description:
      'Bạn được biết màu của một viên ngẫu nhiên nằm phía sau trong băng. Nếu chỉ còn 1 viên thì biết viên đó. Chỉ mình bạn thấy.',
    spriteKey: 'item_burner_phone',
    isPrivateIntel: true,
  },
  inverter: {
    id: 'inverter',
    name: 'Đảo Đạn',
    shortName: 'Đảo Đạn',
    emoji: '🔀',
    description: 'Viên đạn trong nòng đổi màu, đỏ thành xanh hoặc xanh thành đỏ.',
    spriteKey: 'item_inverter',
  },
  adrenaline: {
    id: 'adrenaline',
    name: 'Adrenaline',
    shortName: 'Adrenaline',
    emoji: '💉',
    description: 'Bạn lấy 1 món của đối thủ và dùng ngay. Không lấy được Adrenaline khác.',
    spriteKey: 'item_adrenaline',
    requiresTargetItem: true,
  },
  expired_meds: {
    id: 'expired_meds',
    name: 'Thuốc Hết Hạn',
    shortName: 'Thuốc Hết Hạn',
    emoji: '💊',
    description:
      'Có 50% cơ hội hồi 2 tim và 50% cơ hội mất 1 tim. Khi đã bị Khóa Máu, món này không hồi được nữa nhưng vẫn có thể làm bạn mất tim.',
    spriteKey: 'item_expired_meds',
  },
  jammer: {
    id: 'jammer',
    name: 'Phá Sóng',
    shortName: 'Phá Sóng',
    emoji: '📡',
    description: 'Đối thủ không dùng được đồ trong lượt kế tiếp của họ.',
    spriteKey: 'item_jammer',
  },
};

export const ALL_ITEM_IDS: ItemId[] = Object.keys(ITEM_CATALOG) as ItemId[];

export interface AvatarMeta {
  id: number;
  spriteKey: string;
  name: string;
  shortDesc: string;
}

export const AVATAR_CATALOG: readonly AvatarMeta[] = [
  { id: 1, spriteKey: 'avatar_01', name: 'Mặt Nạ Khí', shortDesc: 'Mũ trùm xanh rêu, kính lọc phát sáng' },
  { id: 2, spriteKey: 'avatar_02', name: 'Khăn Đỏ', shortDesc: 'Bịt mặt khăn đỏ, mắt vàng sắc lạnh' },
  { id: 3, spriteKey: 'avatar_03', name: 'Kính Quét', shortDesc: 'Áo tối màu, kính quét xanh sáng' },
  { id: 4, spriteKey: 'avatar_04', name: 'Cao Bồi', shortDesc: 'Mũ rộng vành nâu, áo choàng viền vàng' },
  { id: 5, spriteKey: 'avatar_05', name: 'Tóc Đinh', shortDesc: 'Tóc hồng dựng cao, áo da đính gai' },
  { id: 6, spriteKey: 'avatar_06', name: 'Bác Sĩ Quạ', shortDesc: 'Mũ đen chóp cao, mặt nạ mỏ dài' },
  { id: 7, spriteKey: 'avatar_07', name: 'Bóng Đêm', shortDesc: 'Khăn trùm đen, băng trán thép, mắt đỏ' },
  { id: 8, spriteKey: 'avatar_08', name: 'Bảo Hộ', shortDesc: 'Đồ vàng toàn thân, kính chắn tròn' },
  { id: 9, spriteKey: 'avatar_09', name: 'Thám Tử', shortDesc: 'Mũ phớt xám, kính sáng, cổ áo dựng' },
  { id: 10, spriteKey: 'avatar_10', name: 'Thợ Hàn', shortDesc: 'Mũ sắt nặng, khe kính cam rực' },
  { id: 11, spriteKey: 'avatar_11', name: 'Mặt Nạ Quỷ', shortDesc: 'Mũ sừng cong, mặt nạ đỏ viền vàng' },
  { id: 12, spriteKey: 'avatar_12', name: 'Y Tá', shortDesc: 'Mũ trắng chữ thập đỏ, khẩu trang xanh' },
  { id: 13, spriteKey: 'avatar_13', name: 'Cựu Binh', shortDesc: 'Mũ nồi đỏ, bịt mắt đen, áo chiến thuật' },
  { id: 14, spriteKey: 'avatar_14', name: 'Áo Trùm', shortDesc: 'Áo trùm tím đậm, tai nghe phát sáng' },
  { id: 15, spriteKey: 'avatar_15', name: 'Phi Công', shortDesc: 'Mũ da bay, kính đồng, khăn trắng' },
  { id: 16, spriteKey: 'avatar_16', name: 'Chú Hề', shortDesc: 'Mũ tím vàng hai sừng, mặt nạ chia đôi' },
] as const;

export const DEFAULT_AVATAR_SPRITE = 'avatar_01';

export function getAvatarMeta(spriteKey?: string): AvatarMeta {
  return AVATAR_CATALOG.find((a) => a.spriteKey === spriteKey) ?? AVATAR_CATALOG[0];
}

export function isValidAvatarSprite(spriteKey?: string): boolean {
  return AVATAR_CATALOG.some((a) => a.spriteKey === spriteKey);
}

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

export type SoundEffectKind =
  | 'live_shot'
  | 'blank_shot'
  | 'reload'
  | 'shell_drop'
  | 'item_magnifying_glass'
  | 'item_handsaw'
  | 'item_beer'
  | 'item_cigarettes'
  | 'item_handcuffs'
  | 'item_burner_phone'
  | 'item_inverter'
  | 'item_adrenaline'
  | 'item_expired_meds'
  | 'item_jammer';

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
  soundEffect?: SoundEffectKind;
  /** Delay in ms after Discord edit so SFX hits right on the GIF impact frame */
  soundDelayMs?: number;
  /** Optional secondary SFX (e.g. shell_drop during reload/beer, or stolen item SFX after Adrenaline injection) */
  secondarySoundEffect?: SoundEffectKind;
  /** Delay in ms for secondary SFX */
  secondarySoundDelayMs?: number;
  /** Zero-lag natural Vietnamese voice cue */
  voiceCue?: VoiceNarrationCue;
  /** Human-readable narration text (kept for tests & fallback) */
  ttsNarration?: string;
}
