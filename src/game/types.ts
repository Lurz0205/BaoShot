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
  | 'round_clear'
  | 'victory';

export type PendingTransitionKind = 'reload_rack' | 'next_round';

export interface PendingTransitionInfo {
  kind: PendingTransitionKind;
  nextRound: number;
  roundWinnerSeat?: PlayerSeat;
  roundWinnerName?: string;
  nextStarterSeat: PlayerSeat;
}

export interface LastActionVisual {
  kind: BoardAnimationKind;
  actorSeat: PlayerSeat;
  targetSeat?: PlayerSeat;
  shellResult?: ShellType;
  damageDealt?: number;
  itemUsed?: ItemId;
  sawed?: boolean;
  ejectedShell?: ShellType;
  healDelta?: number;
  roundWinnerName?: string;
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
  betAmount: number;
  potTotal: number;
  winnerGain: number;
  winnerBalance: number;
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
  betAmount: number; // 0 = free rank points, >0 = points wager per player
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
  /** Queued reload / round-clear cutscene waiting to run after current shot/item GIF completes */
  pendingTransition?: PendingTransitionInfo;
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

export interface ActionResult {
  ok: boolean;
  error?: string;
  state: GameState;
  privateIntel?: PrivateIntel;
  /** Indicates the bot Dealer should take a turn next */
  triggerDealerTurn?: boolean;
  /** Indicates a follow-up reload or next-round cutscene must play right after this GIF finishes! */
  hasPendingTransition?: boolean;
  /** Matching voice SFX to play in Discord Voice Channel */
  soundEffect?: 'live_shot' | 'blank_shot' | 'reload';
  /** Delay in ms after Discord embed edit so SFX hits right on the GIF impact frame */
  soundDelayMs?: number;
  /** Short randomized Vietnamese TTS commentary queued right after SFX */
  ttsNarration?: string;
}
