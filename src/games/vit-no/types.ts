export type VitCardCategory =
  | 'bomb'
  | 'nuke'
  | 'defense'
  | 'counter'
  | 'attack'
  | 'control'
  | 'intel'
  | 'combo';

export type VitCardId =
  // Base deck (13)
  | 'vit_no'
  | 'dap_ngoi'
  | 'luon'
  | 'di_don'
  | 'nin'
  | 'soi_3_la'
  | 'xao_tung'
  | 'xin_deu'
  | 'dep_to_ong'
  | 'phao_dap'
  | 'tra_da'
  | 'chao_gang'
  | 'loa_keo_keo'
  // Expansion deck (10)
  | 'vit_den'
  | 'chong_giap_vit'
  | 'chay_sap_mat'
  | 'dao_chieu'
  | 'moc_day'
  | 'chi_dich_danh'
  | 'xep_3_la'
  | 'doi_dinh_day'
  | 'dong_thue'
  | 'mu_tam_thoi';

export interface VitCardMeta {
  id: VitCardId;
  name: string;
  shortName: string;
  category: VitCardCategory;
  expansion: boolean;
  spriteKey: string;
  description: string;
  /** Whether this card can be played directly on your turn as a single action */
  playableDirectly: boolean;
  /** Whether playing this card requires selecting an alive opponent */
  requiresTarget?: boolean;
  /** Can be cancelled by Nín! */
  canBeNinned?: boolean;
}

export const VIT_CARD_CATALOG: Record<VitCardId, VitCardMeta> = {
  vit_no: {
    id: 'vit_no',
    name: 'Vịt Nổ',
    shortName: 'Vịt Nổ',
    category: 'bomb',
    expansion: false,
    spriteKey: 'card_vit_no',
    description: 'Bốc trúng sẽ nổ ngay và bị loại, trừ khi có Dập Ngòi hoặc Chồng Giáp Vịt.',
    playableDirectly: false,
  },
  dap_ngoi: {
    id: 'dap_ngoi',
    name: 'Dập Ngòi',
    shortName: 'Dập Ngòi',
    category: 'defense',
    expansion: false,
    spriteKey: 'card_dap_ngoi',
    description: 'Cứu bạn khỏi Vịt Nổ và cho bí mật nhét lại Vịt Nổ vào bất kỳ vị trí nào trong xấp.',
    playableDirectly: false,
  },
  luon: {
    id: 'luon',
    name: 'Lượn',
    shortName: 'Lượn',
    category: 'control',
    expansion: false,
    spriteKey: 'card_luon',
    description: 'Kết thúc 1 lượt hiện tại mà không cần rút bài.',
    playableDirectly: true,
    canBeNinned: true,
  },
  di_don: {
    id: 'di_don',
    name: 'Dí Đòn x2',
    shortName: 'Dí Đòn x2',
    category: 'attack',
    expansion: false,
    spriteKey: 'card_di_don',
    description: 'Không cần rút bài và đẩy thêm 2 lượt liên tiếp cho người kế tiếp (cộng dồn được).',
    playableDirectly: true,
    canBeNinned: true,
  },
  nin: {
    id: 'nin',
    name: 'Nín!',
    shortName: 'Nín!',
    category: 'counter',
    expansion: false,
    spriteKey: 'card_nin',
    description: 'Chặn đứng lá bài hoặc combo vừa đánh trong cửa sổ 5 giây. Có thể chặn chồng nhau.',
    playableDirectly: false,
    canBeNinned: true,
  },
  soi_3_la: {
    id: 'soi_3_la',
    name: 'Soi 3 Lá',
    shortName: 'Soi 3 Lá',
    category: 'intel',
    expansion: false,
    spriteKey: 'card_soi_3_la',
    description: 'Xem bí mật 3 lá trên đỉnh xấp rút. Chỉ mình bạn thấy.',
    playableDirectly: true,
    canBeNinned: true,
  },
  xao_tung: {
    id: 'xao_tung',
    name: 'Xào Tung',
    shortName: 'Xào Tung',
    category: 'intel',
    expansion: false,
    spriteKey: 'card_xao_tung',
    description: 'Trộn ngẫu nhiên lại toàn bộ xấp bài rút ngay lập tức.',
    playableDirectly: true,
    canBeNinned: true,
  },
  xin_deu: {
    id: 'xin_deu',
    name: 'Xin Đểu',
    shortName: 'Xin Đểu',
    category: 'intel',
    expansion: false,
    spriteKey: 'card_xin_deu',
    description: 'Chọn 1 người chơi bất kỳ, buộc họ phải tự chọn 1 lá trên tay nộp cho bạn.',
    playableDirectly: true,
    requiresTarget: true,
    canBeNinned: true,
  },
  dep_to_ong: {
    id: 'dep_to_ong',
    name: 'Dép Tổ Ong',
    shortName: 'Dép Tổ Ong',
    category: 'combo',
    expansion: false,
    spriteKey: 'card_dep_to_ong',
    description: 'Lá vỉa hè ghép combo: Đôi cướp mù 1 lá, Ba gọi tên bắt nộp, 5 lá khác loại nhặt chồng bỏ.',
    playableDirectly: false,
  },
  phao_dap: {
    id: 'phao_dap',
    name: 'Pháo Đập',
    shortName: 'Pháo Đập',
    category: 'combo',
    expansion: false,
    spriteKey: 'card_phao_dap',
    description: 'Lá vỉa hè ghép combo: Đôi cướp mù 1 lá, Ba gọi tên bắt nộp, 5 lá khác loại nhặt chồng bỏ.',
    playableDirectly: false,
  },
  tra_da: {
    id: 'tra_da',
    name: 'Trà Đá',
    shortName: 'Trà Đá',
    category: 'combo',
    expansion: false,
    spriteKey: 'card_tra_da',
    description: 'Lá vỉa hè ghép combo: Đôi cướp mù 1 lá, Ba gọi tên bắt nộp, 5 lá khác loại nhặt chồng bỏ.',
    playableDirectly: false,
  },
  chao_gang: {
    id: 'chao_gang',
    name: 'Chảo Gang',
    shortName: 'Chảo Gang',
    category: 'combo',
    expansion: false,
    spriteKey: 'card_chao_gang',
    description: 'Lá vỉa hè ghép combo: Đôi cướp mù 1 lá, Ba gọi tên bắt nộp, 5 lá khác loại nhặt chồng bỏ.',
    playableDirectly: false,
  },
  loa_keo_keo: {
    id: 'loa_keo_keo',
    name: 'Loa Kẹo Kéo',
    shortName: 'Loa Kẹo Kéo',
    category: 'combo',
    expansion: false,
    spriteKey: 'card_loa_keo_keo',
    description: 'Lá vỉa hè ghép combo: Đôi cướp mù 1 lá, Ba gọi tên bắt nộp, 5 lá khác loại nhặt chồng bỏ.',
    playableDirectly: false,
  },

  // === GÓI MỞ RỘNG ===
  vit_den: {
    id: 'vit_den',
    name: 'Vịt Đen Hạt Nhân',
    shortName: 'Vịt Đen',
    category: 'nuke',
    expansion: true,
    spriteKey: 'card_vit_den',
    description: 'Lần 1 bốc trúng sẽ lật ngửa nhét lại xấp. Lần 2 bốc trúng nổ thẳng, không gỡ được.',
    playableDirectly: false,
  },
  chong_giap_vit: {
    id: 'chong_giap_vit',
    name: 'Chồng Giáp Vịt',
    shortName: 'Giáp Vịt',
    category: 'defense',
    expansion: true,
    spriteKey: 'card_chong_giap_vit',
    description: 'Giữ trên tay cho phép ôm bí mật 1 lá Vịt Nổ không nổ. Mất lá này là Vịt Nổ nổ ngay.',
    playableDirectly: false,
  },
  chay_sap_mat: {
    id: 'chay_sap_mat',
    name: 'Chạy Sấp Mặt',
    shortName: 'Chạy Sấp',
    category: 'control',
    expansion: true,
    spriteKey: 'card_chay_sap_mat',
    description: 'Bỏ sạch toàn bộ lượt đang bị cộng dồn mà không phải rút lá nào.',
    playableDirectly: true,
    canBeNinned: true,
  },
  dao_chieu: {
    id: 'dao_chieu',
    name: 'Đảo Chiều',
    shortName: 'Đảo Chiều',
    category: 'control',
    expansion: true,
    spriteKey: 'card_dao_chieu',
    description: 'Đảo ngược chiều đánh và bỏ 1 lượt rút. Ở bàn 2 người tác dụng như Lượn.',
    playableDirectly: true,
    canBeNinned: true,
  },
  moc_day: {
    id: 'moc_day',
    name: 'Móc Đáy',
    shortName: 'Móc Đáy',
    category: 'control',
    expansion: true,
    spriteKey: 'card_moc_day',
    description: 'Kết thúc 1 lượt bằng cách rút lá dưới đáy xấp thay vì trên đỉnh.',
    playableDirectly: true,
    canBeNinned: true,
  },
  chi_dich_danh: {
    id: 'chi_dich_danh',
    name: 'Chỉ Đích Danh x2',
    shortName: 'Chỉ Danh x2',
    category: 'attack',
    expansion: true,
    spriteKey: 'card_chi_dich_danh',
    description: 'Không cần rút bài và chỉ thẳng 1 đối thủ bất kỳ gánh thêm 2 lượt cộng dồn.',
    playableDirectly: true,
    requiresTarget: true,
    canBeNinned: true,
  },
  xep_3_la: {
    id: 'xep_3_la',
    name: 'Xếp 3 Lá',
    shortName: 'Xếp 3 Lá',
    category: 'intel',
    expansion: true,
    spriteKey: 'card_xep_3_la',
    description: 'Xem bí mật 3 lá trên đỉnh xấp và tự sắp xếp lại thứ tự theo ý mình.',
    playableDirectly: true,
    canBeNinned: true,
  },
  doi_dinh_day: {
    id: 'doi_dinh_day',
    name: 'Đổi Đỉnh Đáy',
    shortName: 'Đổi Đỉnh Đáy',
    category: 'control',
    expansion: true,
    spriteKey: 'card_doi_dinh_day',
    description: 'Hoán đổi bí mật lá trên đỉnh và lá dưới đáy xấp rút.',
    playableDirectly: true,
    canBeNinned: true,
  },
  dong_thue: {
    id: 'dong_thue',
    name: 'Đóng Thuế',
    shortName: 'Đóng Thuế',
    category: 'attack',
    expansion: true,
    spriteKey: 'card_dong_thue',
    description: 'Úp tem thuế lên 1 người. Lần rút bài an toàn kế tiếp họ rút được lá gì sẽ nộp thẳng cho bạn.',
    playableDirectly: true,
    requiresTarget: true,
    canBeNinned: true,
  },
  mu_tam_thoi: {
    id: 'mu_tam_thoi',
    name: 'Mù Tạm Thời',
    shortName: 'Mù Tạm Thời',
    category: 'attack',
    expansion: true,
    spriteKey: 'card_mu_tam_thoi',
    description: 'Bịt mắt 1 người chơi, che toàn bộ lá bài trên tay họ cho tới khi họ rút bài an toàn.',
    playableDirectly: true,
    requiresTarget: true,
    canBeNinned: true,
  },
};

export const BASE_CARD_IDS: VitCardId[] = (Object.values(VIT_CARD_CATALOG) as VitCardMeta[])
  .filter((c) => !c.expansion)
  .map((c) => c.id);

export const EXPANSION_CARD_IDS: VitCardId[] = (Object.values(VIT_CARD_CATALOG) as VitCardMeta[])
  .filter((c) => c.expansion)
  .map((c) => c.id);

export const STREET_COMBO_IDS: VitCardId[] = [
  'dep_to_ong',
  'phao_dap',
  'tra_da',
  'chao_gang',
  'loa_keo_keo',
];

export type VitAudioMode = 'off' | 'sfx' | 'sfx_tts';

export type VitNoPhase = 'lobby' | 'playing' | 'finished';

export interface VitNoPlayer {
  seat: number;
  id: string;
  name: string;
  isBot: boolean;
  ready: boolean;
  avatarSprite: string;
  rankTierId: number;
  alive: boolean;
  hand: VitCardId[];
  /** Seat index of the player collecting tax on this player's next safe draw */
  taxedBySeat?: number;
  /** True while afflicted by Mù Tạm Thời (hand masked on ephemeral until safe draw) */
  blinded: boolean;
  /** Number of bombs defused in this match */
  defusedCount: number;
  /** Elimination order (1 = first out) */
  eliminatedOrder?: number;
}

export type VitPendingAction =
  | { kind: 'card'; cardId: VitCardId; actorSeat: number; targetSeat?: number }
  | { kind: 'combo_pair'; cardId: VitCardId; actorSeat: number; targetSeat: number }
  | {
      kind: 'combo_triple';
      cardId: VitCardId;
      actorSeat: number;
      targetSeat: number;
      requestedCard: VitCardId;
    }
  | {
      kind: 'combo_five';
      cardsPlayed: VitCardId[];
      actorSeat: number;
      wantedDiscardCard: VitCardId;
    };

export interface NinWindowState {
  action: VitPendingAction;
  label: string;
  actorSeat: number;
  ninCount: number;
  lastNinSeat?: number;
  openedAt: number;
  expiresAt: number;
}

export type VitAnimKind =
  | 'lobby'
  | 'deal'
  | 'idle'
  | 'draw_safe'
  | 'play_card'
  | 'nin_flash'
  | 'boom'
  | 'nuke_boom'
  | 'defuse'
  | 'last_chance_win'
  | 'last_chance_boom'
  | 'victory';

export interface VitLastVisual {
  kind: VitAnimKind;
  actorSeat: number;
  targetSeat?: number;
  cardId?: VitCardId;
  ninCount?: number;
  subtitle?: string;
  seq: number;
}

export interface VitPrivateIntel {
  recipientId: string;
  kind: 'peek_3' | 'alter_3' | 'defuse_place' | 'vit_den_place' | 'favor_give' | 'stolen_card';
  title: string;
  summary: string;
  cards?: VitCardId[];
}

export interface VitPenaltyInfo {
  victimId: string;
  victimName: string;
  title: string;
  detail: string;
  voiceMuted?: boolean;
}

export interface VitNoState {
  matchId: string;
  channelId: string;
  guildId?: string;
  messageId?: string;
  phase: VitNoPhase;
  maxPlayers: number; // 2..6
  /** Toggle: Gói mở rộng (10 lá mới: Vịt Đen, Chồng Giáp Vịt, Đóng Thuế, Mù, ...) */
  enableExpansion: boolean;
  /** Toggle: Bóp Cò Liều Mạng (1/6 thoát nổ khi hết Dập Ngòi) */
  enableLastChance: boolean;
  /** Toggle: Hình phạt vui / Timeout mềm khi nổ */
  enablePenalty: boolean;
  players: VitNoPlayer[];
  currentTurn: number;
  direction: 1 | -1;
  turnsRemaining: number;
  /** Index 0 = TOP of draw pile; last element = BOTTOM */
  deck: VitCardId[];
  /** Last element = TOP of discard pile */
  discardPile: VitCardId[];
  /** True once Vịt Đen Hạt Nhân was drawn once and reinserted FACE-UP */
  vitDenFaceUp: boolean;
  /** Live 5-second Nín! counter window */
  ninWindow?: NinWindowState;
  /** Waiting for player to secretly reinsert Vịt Nổ (after Dập Ngòi) or Vịt Đen (1st draw) */
  pendingDefuse?: {
    seat: number;
    kind: 'vit_no' | 'vit_den_first';
    defuseAlreadySpent: boolean;
  };
  /** Waiting for player to spin 1/6 Bóp Cò Liều Mạng */
  pendingLastChance?: {
    seat: number;
  };
  /** Waiting for Xin Đểu victim to pick 1 card to surrender */
  pendingFavor?: {
    fromSeat: number;
    toSeat: number;
  };
  /** Waiting for Xếp 3 Lá player to pick new top-3 order */
  pendingAlter?: {
    seat: number;
    topCards: VitCardId[];
  };
  feed: string[];
  lastVisual: VitLastVisual;
  winnerSeat?: number;
  lastPenalty?: VitPenaltyInfo;
  createdAt: number;
  updatedAt: number;
}

export interface VitActionResult {
  ok: boolean;
  error?: string;
  state: VitNoState;
  privateIntel?: VitPrivateIntel;
  /** Public-only narration text (NEVER reveals private hands/peek/insert positions!) */
  publicVoiceText?: string;
  /** Optional SFX kind from shared voice bank */
  sfx?:
    | 'deal'
    | 'draw_safe'
    | 'play_card'
    | 'nin'
    | 'boom'
    | 'defuse'
    | 'last_chance_win'
    | 'last_chance_boom'
    | 'victory';
  /** Trigger opening or resetting the 5s Nín! window timer */
  scheduleNinTimer?: boolean;
  /** Trigger penalty application on victim who just exploded */
  explodedSeat?: number;
}
