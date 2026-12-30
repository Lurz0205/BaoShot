import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
  type BaseMessageOptions,
} from 'discord.js';
import {
  AVATAR_CATALOG,
  ITEM_CATALOG,
  getAvatarMeta,
  type GameState,
  type ItemId,
  type PrivateIntel,
} from '../game/types';
import { getAliveOpponents, getReadyCount, getRemainingCounts } from '../game/engine';
import {
  RANK_STAKE_POINTS,
  getRankTierById,
  getRankTierForPoints,
  type PlayerLedgerEntry,
} from '../game/economy';
import {
  renderAvatarGalleryCard,
  renderGameBoard,
  renderLeaderboardCard,
  renderPrivateIntelCard,
  renderRankProfileCard,
  type RenderedBoardMedia,
} from '../render/board-renderer';
import {
  ITEM_PIXEL_EMOJI,
  pxComponent,
  pxText,
  rankPixelEmoji,
  type PixelEmojiName,
} from './pixel-emojis';

export const CUSTOM_ID_PREFIX = 'br';
export const PROFILE_ID_PREFIX = 'pf';
export const READY_NAME_INPUT_ID = 'player_name';

export function buildCustomId(action: string, matchId: string): string {
  return `${CUSTOM_ID_PREFIX}:${action}:${matchId}`;
}

export function parseCustomId(
  customId: string
): { action: string; matchId: string } | null {
  const parts = customId.split(':');
  if (parts.length !== 3 || parts[0] !== CUSTOM_ID_PREFIX) return null;
  return { action: parts[1], matchId: parts[2] };
}

export function buildProfileCustomId(
  action: 'select' | 'name' | 'save' | 'name_modal',
  targetMatchId = 'global'
): string {
  return `${PROFILE_ID_PREFIX}:${action}:${targetMatchId}`;
}

export function parseProfileCustomId(
  customId: string
): { action: 'select' | 'name' | 'save' | 'name_modal'; matchId: string } | null {
  const parts = customId.split(':');
  if (parts.length !== 3 || parts[0] !== PROFILE_ID_PREFIX) return null;
  const action = parts[1];
  if (action !== 'select' && action !== 'name' && action !== 'save' && action !== 'name_modal') {
    return null;
  }
  return { action, matchId: parts[2] };
}

/**
 * Discord Modal for setting/editing the player's custom display name.
 */
export function buildProfileNameModal(
  targetMatchId: string,
  defaultName: string,
  title = 'Đặt Tên Hiển Thị'
): ModalBuilder {
  const safeDefault = defaultName.trim().slice(0, 18);
  const nameInput = new TextInputBuilder()
    .setCustomId(READY_NAME_INPUT_ID)
    .setLabel('Tên bạn muốn hiện trên bàn chơi')
    .setPlaceholder('Ví dụ: Minh Khôi, Nam, Linh...')
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(18)
    .setRequired(true);

  if (safeDefault.length > 0) {
    nameInput.setValue(safeDefault);
  }

  return new ModalBuilder()
    .setCustomId(buildProfileCustomId('name_modal', targetMatchId))
    .setTitle(title.slice(0, 45))
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
}

/**
 * Discord Modal shown when a player clicks [Sẵn Sàng] in the legacy modal path.
 */
export function buildReadyNameModal(matchId: string, defaultName: string): ModalBuilder {
  const safeDefault = defaultName.trim().slice(0, 18);
  const nameInput = new TextInputBuilder()
    .setCustomId(READY_NAME_INPUT_ID)
    .setLabel('Tên bạn muốn hiện trên bàn chơi')
    .setPlaceholder('Ví dụ: Minh Khôi, Nam, Linh...')
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(18)
    .setRequired(true);

  if (safeDefault.length > 0) {
    nameInput.setValue(safeDefault);
  }

  return new ModalBuilder()
    .setCustomId(buildCustomId('ready_modal', matchId))
    .setTitle('Tạo Hồ Sơ & Sẵn Sàng')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
}

/**
 * Builds the ephemeral Profile Editor card with a full-width 640x400 4x4 avatar gallery PNG
 * (showing all 16 avatars clearly numbered #01..#16) + 16-option selector + Name/Save buttons.
 */
export function buildProfileEditorPayload(params: {
  playerName: string;
  selectedSpriteKey: string;
  isFirstSetup: boolean;
  targetMatchId?: string;
}): {
  content: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[];
  attachments: [];
} {
  const selected = getAvatarMeta(params.selectedSpriteKey);
  const targetMatchId = params.targetMatchId || 'global';
  const media = renderAvatarGalleryCard({
    selectedSpriteKey: selected.spriteKey,
    playerName: params.playerName,
    isFirstSetup: params.isFirstSetup,
  });
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });

  const selectMenu = new StringSelectMenuBuilder()
    .setCustomId(buildProfileCustomId('select', targetMatchId))
    .setPlaceholder('Chọn 1 trong 16 ảnh đại diện...')
    .addOptions(
      AVATAR_CATALOG.map((meta) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(`#${String(meta.id).padStart(2, '0')} ${meta.name}`)
          .setValue(meta.spriteKey)
          .setDescription(meta.shortDesc.slice(0, 98))
          .setDefault(meta.spriteKey === selected.spriteKey)
      )
    );

  const isFromLobby = targetMatchId !== 'global';
  const saveLabel = isFromLobby
    ? params.isFirstSetup
      ? 'Tạo Hồ Sơ & Sẵn Sàng'
      : 'Lưu & Sẵn Sàng'
    : 'Lưu Hồ Sơ';

  const btnRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    withPixelEmoji(
      new ButtonBuilder()
        .setCustomId(buildProfileCustomId('name', targetMatchId))
        .setLabel('Đổi Tên Hiển Thị')
        .setStyle(ButtonStyle.Primary),
      'px_target'
    ),
    withPixelEmoji(
      new ButtonBuilder()
        .setCustomId(buildProfileCustomId('save', targetMatchId))
        .setLabel(saveLabel)
        .setStyle(ButtonStyle.Success),
      'px_join'
    )
  );

  const header = params.isFirstSetup
    ? `### ${pxText('px_join', '[HỒ SƠ]')} TẠO HỒ SƠ & SẴN SÀNG`
    : `### ${pxText('px_join', '[HỒ SƠ]')} CHỈNH SỬA HỒ SƠ NGƯỜI CHƠI`;

  const note = isFromLobby
    ? '-# Chọn ảnh ở danh sách dưới, bấm **Đổi Tên Hiển Thị** nếu muốn đổi tên, rồi bấm nút xanh để lưu và vào bàn ngay.'
    : '-# Sau khi lưu, các lần vào bàn sau bạn chỉ cần bấm một nút **Sẵn Sàng** là chơi luôn.';

  return {
    content: [
      header,
      `Tên hiện tại: **${params.playerName}**  ·  Ảnh đại diện: **#${String(selected.id).padStart(2, '0')} ${selected.name}**`,
      note,
    ].join('\n'),
    embeds: [],
    files: [file],
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu),
      btnRow,
    ],
    attachments: [],
  };
}

function getSelectOptionDescription(id: ItemId): string {
  const full = ITEM_CATALOG[id].description;
  if (full.length <= 98) return full;
  if (id === 'burner_phone') {
    return 'Bạn biết màu một viên ngẫu nhiên phía sau trong băng đạn. Chỉ mình bạn thấy.';
  }
  if (id === 'expired_meds') {
    return '50% cơ hội hồi 2 tim, 50% mất 1 tim. Khi Khóa Máu không hồi được nữa.';
  }
  return full.slice(0, 95);
}

function withPixelEmoji(btn: ButtonBuilder, emoji: PixelEmojiName): ButtonBuilder {
  const resolved = pxComponent(emoji);
  if (resolved) btn.setEmoji(resolved);
  return btn;
}

function withOptionPixelEmoji(
  opt: StringSelectMenuOptionBuilder,
  emoji: PixelEmojiName
): StringSelectMenuOptionBuilder {
  const resolved = pxComponent(emoji);
  if (resolved) opt.setEmoji(resolved);
  return opt;
}

function formatRankBadge(tierId: number): string {
  const tier = getRankTierById(tierId);
  return `${pxText(rankPixelEmoji(tier.id), `[${tier.shortName}]`)}`;
}

/**
 * Formats the compact live feed strictly NEWEST-FIRST (top-to-bottom),
 * with the newest event BOLDED inside a clean blockquote and the previous line dimmed below.
 */
export function formatNewestFirstFeed(feed: string[], maxLines = 2): string {
  const latest = feed.slice(-maxLines).reverse();
  if (latest.length === 0) return '> **▸ Bàn chơi đã sẵn sàng bắt đầu.**';

  return latest
    .map((line, idx) => (idx === 0 ? `> **▸ ${line}**` : `-# ↳ ${line}`))
    .join('\n');
}

export interface BoardRenderOptions {
  lockControls?: boolean;
  voiceChannelName?: string | null;
  /** When true, renders the instant settled 640x400 static PNG so Discord never replays finished play-once GIFs */
  forceStatic?: boolean;
}

export interface BoardMessagePayload extends BaseMessageOptions {
  content: string;
  /** Empty embeds array -> Discord renders the 640x400 board attachment ~40% wider at full message width! */
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[];
  /** Always pass empty attachments array on edit/update so Discord clears old files cleanly */
  attachments: [];
}

/**
 * Builds the single live board message using a direct top-level attachment (`embeds: []`)
 * so Discord renders the 640x400 board GIF/PNG at full width instead of shrinking it in an Embed box.
 */
export function buildBoardPayloadWithMeta(
  state: GameState,
  opts?: BoardRenderOptions
): { payload: BoardMessagePayload; media: RenderedBoardMedia } {
  const media = renderGameBoard(state, { forceStatic: opts?.forceStatic });
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });
  const isHealthLocked =
    (state.round >= 3 || state.maxRounds === 1) &&
    state.players.some((p) => p.wiresCut);

  const activePlayer = state.players[state.currentTurn] ?? state.players[0];
  const rem = getRemainingCounts(state);
  const voiceTag = opts?.voiceChannelName
    ? `  ·  ${pxText('px_voice', '[THOẠI]')} ${opts.voiceChannelName}`
    : '';
  const rankModeTag = state.isRanked
    ? `${pxText('px_rank_4', '[XẾP HẠNG]')} **Đấu Xếp Hạng (±${state.rankStake} điểm)**`
    : `${pxText('px_target', '[THƯỜNG]')} Đấu Thường`;

  const lines: string[] = [];

  if (state.phase === 'lobby') {
    const readyCount = getReadyCount(state);
    const okPx = pxText('px_hp_on', '[Sẵn sàng]');
    const waitPx = pxText('px_hp_off', '[Chờ]');
    const penaltyStr = state.enablePenalty ? `${pxText('px_wheel', '[Phạt]')} Bật` : 'Tắt';
    const roundStr = state.maxRounds === 1 ? '1 hiệp' : '3 hiệp';
    const modeTitle =
      state.mode === 'dealer'
        ? 'ĐẤU VỚI CHỦ SÒNG'
        : state.mode === 'multi'
          ? `BÀN ${state.maxPlayers} NGƯỜI`
          : 'ĐẤU TAY ĐÔI';

    lines.push(
      `### ${pxText('px_join', '[PHÒNG CHỜ]')} CÒ QUAY — ${modeTitle} (${readyCount}/${state.maxPlayers} người sẵn sàng)`
    );
    lines.push(`${roundStr}  ·  ${rankModeTag}  ·  Hình phạt: ${penaltyStr}${voiceTag}`);

    const seatSummary = state.players
      .map((p, idx) => {
        if (!p.id) return `${waitPx} Ghế ${idx + 1}: _Đang trống_`;
        const badge = formatRankBadge(p.rankTierId || 1);
        const status = p.ready ? okPx : waitPx;
        return p.isBot
          ? `${status} ${badge} **${p.name}**`
          : `${status} ${badge} **${p.name}** (<@${p.id}>)`;
      })
      .join('  ·  ');
    lines.push(seatSummary);
    lines.push(
      `-# ${pxText('px_alert', '[MẸO]')} Đã có hồ sơ thì bấm **Sẵn Sàng** để vào ngay; chưa có sẽ mở bảng tạo hồ sơ (tên + 16 ảnh). Sửa bằng **Hồ Sơ** hoặc \`/coquay hoso\`. Nhớ bật **Tự động phát ảnh GIF** trong **Cài đặt Discord → Trợ năng**.`
    );
  } else if (state.phase === 'round_intermission') {
    const readyCount = getReadyCount(state);
    const total = state.players.length;
    const nextRound = state.round + 1;
    const okPx = pxText('px_hp_on', '[Sẵn sàng]');
    const waitPx = pxText('px_hp_off', '[Chờ]');
    const scoreLine = state.players
      .map(
        (p) =>
          `${p.ready ? okPx : waitPx} ${formatRankBadge(p.rankTierId || 1)} **${p.name}** (${p.roundsWon} thắng)`
      )
      .join('  ·  ');

    lines.push(
      `### ${pxText('px_crown', '[HẾT HIỆP]')} NGHỈ GIỮA HIỆP — SANG HIỆP ${nextRound}/${state.maxRounds} (${readyCount}/${total} người sẵn sàng)`
    );
    lines.push(`${scoreLine}${voiceTag}`);
    lines.push(formatNewestFirstFeed(state.feed, 1));
  } else if (state.phase === 'finished') {
    const winner = state.players[state.winnerSeat ?? 0] ?? state.players[0];
    const loser = state.players[state.loserSeat ?? 1] ?? state.players[1] ?? state.players[0];
    const scoreLine =
      state.players.length > 2
        ? state.players.map((p) => `${p.name} (${p.roundsWon} thắng)`).join(' · ')
        : `${state.players[0].roundsWon} - ${state.players[1].roundsWon}`;

    lines.push(
      `### ${pxText('px_crown', '[KẾT THÚC]')} ${winner.name.toUpperCase()} THẮNG CHUNG CUỘC! (${scoreLine})`
    );

    if (state.settlement) {
      if (state.settlement.isRanked && state.settlement.winnerGain > 0) {
        const wTier = getRankTierById(state.settlement.winnerTierId);
        const promoText = state.settlement.promoted
          ? `  ${pxText('px_alert', '[LÊN HẠNG]')} **Lên bậc ${wTier.name}!**`
          : '';
        lines.push(
          `${formatRankBadge(wTier.id)} **${winner.name}** nhận **+${state.settlement.winnerGain} điểm** → **${wTier.name} (${state.settlement.winnerBalance} điểm)**${promoText}  ·  ${pxText('px_skull', '[THUA]')} ${loser.name}`
        );
      } else {
        lines.push(
          `${pxText('px_skull', '[THUA]')} ${loser.name}  ·  -# Trận đấu thường không tính điểm (hãy bật \`rank: True\` để đấu tính ±${RANK_STAKE_POINTS} điểm).`
        );
      }
    }

    if (state.penalty) {
      lines.push(
        `> ${pxText('px_wheel', '[HÌNH PHẠT]')} **${state.penalty.title}** — ${state.penalty.detail}`
      );
    }

    lines.push(
      '-# Bạn có thể dùng `/coquay rank` để xem 8 bậc hạng, `/coquay bxh` để xem bảng xếp hạng, hoặc bấm **Tái Đấu** để chơi thêm ván mới.'
    );
  } else {
    // Playing phase: hide ALL outcome details (feed, next turn, shell count, status flags)
    // while a play-once animation GIF is playing (`lockControls === true`) so nothing leaks before the GIF plays out!
    const titlePrefix =
      state.maxRounds === 1
        ? `TRẬN 1 HIỆP${isHealthLocked ? ' · KHÓA MÁU' : ''}`
        : `HIỆP ${state.round}/${state.maxRounds}${isHealthLocked ? ' · KHÓA MÁU' : ''}`;

    if (opts?.lockControls) {
      const vis = state.lastVisual;
      const actor = state.players[vis.actorSeat] ?? activePlayer;
      if (vis.kind === 'fire_live' || vis.kind === 'fire_blank') {
        lines.push(
          `### ${pxText('px_fire', '[ĐANG ĐẤU]')} ${titlePrefix} — ${actor.name.toUpperCase()} ĐANG BÓP CÒ`
        );
        lines.push(`-# Theo dõi kết quả trên bàn chơi...${voiceTag}`);
      } else if (vis.kind === 'reload' || vis.kind === 'round_clear') {
        lines.push(
          `### ${pxText('px_fire', '[ĐANG ĐẤU]')} ${titlePrefix} — ĐANG PHÁT ĐỒ & NẠP ĐẠN`
        );
        lines.push(`-# Nhìn kỹ khay đạn để tự đếm số đạn đỏ và đạn xanh...${voiceTag}`);
      } else if (vis.kind === 'item_use' || vis.kind === 'adrenaline_steal') {
        lines.push(
          `### ${pxText('px_fire', '[ĐANG ĐẤU]')} ${titlePrefix} — ${actor.name.toUpperCase()} ĐANG DÙNG ĐỒ`
        );
        lines.push(`-# Theo dõi diễn biến trên bàn chơi...${voiceTag}`);
      } else {
        lines.push(
          `### ${pxText('px_fire', '[ĐANG ĐẤU]')} ${titlePrefix} — ĐANG XỬ LÝ LƯỢT CHƠI`
        );
        lines.push(`-# Theo dõi trên bàn chơi...${voiceTag}`);
      }
    } else {
      const ammoLine = [
        `${pxText('px_shell_unk', '[BĂNG ĐẠN]')} **Còn ${rem.total} viên**`,
        state.barrelSawed ? `${pxText('px_x2', '[X2]')} **NÒNG ĐÃ CƯA (2 TIM)**` : null,
      ]
        .filter(Boolean)
        .join(' · ');

      const statusNotes = state.players
        .filter((p) => p.hp > 0 && (p.cuffed || p.jammed))
        .map((p) => {
          const flags = [
            p.cuffed ? `${pxText('px_cuffed', '[CÒNG]')} ${p.name}` : null,
            p.jammed ? `${pxText('px_jam', '[PHÁ SÓNG]')} ${p.name}` : null,
          ].filter(Boolean);
          return flags.join(' ');
        })
        .join(' · ');

      lines.push(
        `### ${pxText('px_fire', '[ĐANG ĐẤU]')} ${titlePrefix} — LƯỢT CỦA ${activePlayer.name.toUpperCase()}`
      );
      lines.push(
        `${ammoLine}  ·  ${rankModeTag}${statusNotes ? `  ·  ${statusNotes}` : ''}${voiceTag}`
      );
      lines.push(formatNewestFirstFeed(state.feed, 2));
    }
  }

  const components = buildBoardComponents(state, opts);

  return {
    media,
    payload: {
      content: lines.join('\n'),
      embeds: [],
      files: [file],
      components,
      attachments: [],
    },
  };
}

export function buildSingleBoardPayload(
  state: GameState,
  opts?: BoardRenderOptions
): BoardMessagePayload {
  return buildBoardPayloadWithMeta(state, opts).payload;
}

export function buildBoardComponents(
  state: GameState,
  opts?: BoardRenderOptions
): ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] {
  const lockControls = opts?.lockControls ?? false;
  const voiceActive = Boolean(opts?.voiceChannelName);
  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];

  if (state.phase === 'lobby') {
    const readyCount = getReadyCount(state);
    const anyHumanReady = state.players.some((p) => Boolean(p.id) && !p.isBot && p.ready);

    const readyBtn = withPixelEmoji(
      new ButtonBuilder()
        .setCustomId(buildCustomId('ready_modal', state.matchId))
        .setLabel('Sẵn Sàng')
        .setStyle(ButtonStyle.Success),
      'px_join'
    );
    const profileBtn = withPixelEmoji(
      new ButtonBuilder()
        .setCustomId(buildCustomId('profile_open', state.matchId))
        .setLabel('Hồ Sơ')
        .setStyle(ButtonStyle.Primary),
      'px_target'
    );
    const unreadyBtn = withPixelEmoji(
      new ButtonBuilder()
        .setCustomId(buildCustomId('unready', state.matchId))
        .setLabel('Bỏ Sẵn Sàng')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!anyHumanReady),
      'px_reload'
    );
    const voiceBtn = withPixelEmoji(
      new ButtonBuilder()
        .setCustomId(buildCustomId('voice_toggle', state.matchId))
        .setLabel(voiceActive ? 'Tắt Giọng Đọc' : 'Bật Giọng Đọc')
        .setStyle(voiceActive ? ButtonStyle.Success : ButtonStyle.Secondary),
      'px_voice'
    );
    const cancelBtn = withPixelEmoji(
      new ButtonBuilder()
        .setCustomId(buildCustomId('cancel', state.matchId))
        .setLabel('Hủy Bàn')
        .setStyle(ButtonStyle.Secondary),
      'px_close'
    );

    if (state.mode === 'multi') {
      const startNowBtn = withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('start_now', state.matchId))
          .setLabel(`Bắt Đầu Ngay (${readyCount} người)`)
          .setStyle(ButtonStyle.Primary)
          .setDisabled(readyCount < 2),
        'px_fire'
      );
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          readyBtn,
          startNowBtn,
          profileBtn,
          unreadyBtn,
          voiceBtn
        )
      );
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(cancelBtn));
    } else {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          readyBtn,
          profileBtn,
          unreadyBtn,
          voiceBtn,
          cancelBtn
        )
      );
    }
    return rows;
  }

  // Between-Rounds Ready-Up Intermission!
  if (state.phase === 'round_intermission') {
    const readyCount = getReadyCount(state);
    const total = state.players.length;
    const nextRound = state.round + 1;
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('round_ready', state.matchId))
          .setLabel(`Sẵn Sàng Hiệp ${nextRound} (${readyCount}/${total})`)
          .setStyle(ButtonStyle.Success)
          .setDisabled(lockControls),
        'px_join'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('voice_toggle', state.matchId))
          .setLabel(voiceActive ? 'Tắt Giọng Đọc' : 'Bật Giọng Đọc')
          .setStyle(voiceActive ? ButtonStyle.Success : ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_voice'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('forfeit', state.matchId))
          .setLabel('Xin Thua')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_skull'
      )
    );
    rows.push(row);
    return rows;
  }

  if (state.phase === 'finished') {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('rematch', state.matchId))
          .setLabel('Tái Đấu')
          .setStyle(ButtonStyle.Success)
          .setDisabled(lockControls),
        'px_reload'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('close', state.matchId))
          .setLabel('Đóng Bàn')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_close'
      )
    );
    rows.push(row);
    return rows;
  }

  // Playing phase
  const activePlayer = state.players[state.currentTurn] ?? state.players[0];
  const aliveOpponents = getAliveOpponents(state, state.currentTurn);
  const disabled = lockControls || activePlayer.isBot || Boolean(state.pendingTransition);

  if (state.players.length <= 2) {
    const opponent = aliveOpponents[0] ?? state.players[state.currentTurn === 0 ? 1 : 0];
    const combatRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('shoot_opp', state.matchId))
          .setLabel(`Bắn ${opponent.name.slice(0, 14)}`)
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled),
        'px_fire'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('shoot_self', state.matchId))
          .setLabel('Tự Bắn Mình')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled),
        'px_target'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('voice_toggle', state.matchId))
          .setLabel(voiceActive ? 'Tắt Giọng Đọc' : 'Bật Giọng Đọc')
          .setStyle(voiceActive ? ButtonStyle.Success : ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_voice'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('bag_info', state.matchId))
          .setLabel('Xem Đồ')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_mag'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('forfeit', state.matchId))
          .setLabel('Xin Thua')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_skull'
      )
    );
    rows.push(combatRow);
  } else {
    // Multi-player 3-4 players: Row 1 = shoot each alive opponent + shoot self; Row 2 = utility
    const shootButtons: ButtonBuilder[] = aliveOpponents.map((op) =>
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId(`shoot_seat_${op.seat}`, state.matchId))
          .setLabel(`Bắn ${op.name.slice(0, 13)}`)
          .setStyle(ButtonStyle.Danger)
          .setDisabled(disabled),
        'px_fire'
      )
    );
    shootButtons.push(
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('shoot_self', state.matchId))
          .setLabel('Tự Bắn Mình')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(disabled),
        'px_target'
      )
    );
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...shootButtons.slice(0, 5)));

    const utilRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('voice_toggle', state.matchId))
          .setLabel(voiceActive ? 'Tắt Giọng Đọc' : 'Bật Giọng Đọc')
          .setStyle(voiceActive ? ButtonStyle.Success : ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_voice'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('bag_info', state.matchId))
          .setLabel('Xem Đồ')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_mag'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('forfeit', state.matchId))
          .setLabel('Xin Thua')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(lockControls),
        'px_skull'
      )
    );
    rows.push(utilRow);
  }

  // Adrenaline Steal Menu OR Active Player's Item Select Menu
  if (!disabled && state.pendingAdrenaline) {
    const stealOptions: StringSelectMenuOptionBuilder[] = [];
    const seen = new Set<string>();
    for (const op of aliveOpponents) {
      for (const id of op.items) {
        if (id === 'adrenaline') continue;
        const val = `${op.seat}:${id}`;
        if (seen.has(val)) continue;
        seen.add(val);
        const meta = ITEM_CATALOG[id];
        stealOptions.push(
          withOptionPixelEmoji(
            new StringSelectMenuOptionBuilder()
              .setLabel(`Lấy từ ${op.name.slice(0, 10)}: ${meta.name}`)
              .setValue(val)
              .setDescription(getSelectOptionDescription(id)),
            ITEM_PIXEL_EMOJI[id]
          )
        );
      }
    }

    if (stealOptions.length > 0) {
      const stealMenu = new StringSelectMenuBuilder()
        .setCustomId(buildCustomId('steal_item', state.matchId))
        .setPlaceholder('Chọn món đồ của đối thủ để lấy và dùng ngay...')
        .addOptions(stealOptions.slice(0, 25));
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(stealMenu));
    }

    const cancelRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('cancel_adrenaline', state.matchId))
          .setLabel('Hủy Adrenaline')
          .setStyle(ButtonStyle.Secondary),
        'px_close'
      )
    );
    rows.push(cancelRow);
    return rows;
  }

  if (!disabled && !activePlayer.jammed && activePlayer.items.length > 0) {
    const uniqueItems = Array.from(new Set(activePlayer.items));
    const counts = new Map<ItemId, number>();
    for (const id of activePlayer.items) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }

    const itemMenu = new StringSelectMenuBuilder()
      .setCustomId(buildCustomId('use_item', state.matchId))
      .setPlaceholder(`Chọn đồ để dùng (đang có ${activePlayer.items.length} món)...`)
      .addOptions(
        uniqueItems.map((id) => {
          const meta = ITEM_CATALOG[id];
          const qty = counts.get(id) ?? 1;
          return withOptionPixelEmoji(
            new StringSelectMenuOptionBuilder()
              .setLabel(`${meta.name}${qty > 1 ? ` (×${qty})` : ''}`)
              .setValue(id)
              .setDescription(getSelectOptionDescription(id)),
            ITEM_PIXEL_EMOJI[id]
          );
        })
      );
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(itemMenu));
  }

  return rows;
}

/**
 * Builds private ephemeral reply payload with crisp intel card.
 */
export function buildPrivateIntelPayload(intel: PrivateIntel): {
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  attachments: [];
} {
  const media = renderPrivateIntelCard(intel);
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });

  const color =
    intel.shellType === 'live'
      ? 0xff2a4b
      : intel.shellType === 'blank'
        ? 0x38bdf8
        : 0x39ff14;

  const shellBadge =
    intel.shellType === 'live'
      ? pxText('px_shell_live', '[ĐẠN ĐỎ]')
      : intel.shellType === 'blank'
        ? pxText('px_shell_blank', '[ĐẠN XANH]')
        : pxText('px_inv', '[ĐẢO ĐẠN]');

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(intel.title)
    .setDescription(
      [
        `${shellBadge} **${intel.summary}**`,
        '-# Đây là tin nhắn riêng nên chỉ mình bạn nhìn thấy, người khác trên bàn sẽ không biết.',
      ].join('\n')
    )
    .setImage(`attachment://${media.filename}`);

  return {
    embeds: [embed],
    files: [file],
    attachments: [],
  };
}

/**
 * Builds the /coquay bxh Leaderboard attachment (`embeds: []`).
 */
export function buildLeaderboardPayload(params: {
  entries: PlayerLedgerEntry[];
  serverName: string;
  callerRank: { rank: number; totalPlayers: number; entry?: PlayerLedgerEntry };
  callerPoints: number;
}): {
  content: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  attachments: [];
} {
  const media = renderLeaderboardCard(params.entries, params.serverName);
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });
  const callerTier = getRankTierForPoints(params.callerPoints);
  const badge = formatRankBadge(callerTier.id);

  const rankSummary =
    params.callerRank.rank > 0
      ? `Vị trí của bạn: **#${params.callerRank.rank}/${params.callerRank.totalPlayers}**  ·  ${badge} **${callerTier.name}** (**${params.callerPoints} điểm** · ${params.callerRank.entry?.wins ?? 0} thắng / ${params.callerRank.entry?.losses ?? 0} thua)`
      : `Bậc hiện tại của bạn là ${badge} **${callerTier.name}** (**${params.callerPoints} điểm**). Bạn hãy chơi một trận xếp hạng (±${RANK_STAKE_POINTS} điểm) để lên bảng.`;

  return {
    content: [
      `${pxText('px_crown', '[BXH]')} **BẢNG XẾP HẠNG CÒ QUAY SHOTGUN — ${params.serverName.toUpperCase()}**`,
      rankSummary,
      `-# Mỗi trận xếp hạng đều đặt **${RANK_STAKE_POINTS} điểm** mỗi người. Bạn có thể dùng \`/coquay rank\` để xem 8 bậc hạng.`,
    ].join('\n'),
    embeds: [],
    files: [file],
    attachments: [],
  };
}

/**
 * Builds the /coquay rank Profile + 8-Tier Ladder Showcase (`embeds: []`).
 */
export function buildRankProfilePayload(params: {
  entry: PlayerLedgerEntry;
  serverRank: { rank: number; totalPlayers: number };
}): {
  content: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  attachments: [];
} {
  const media = renderRankProfileCard({
    playerName: params.entry.name,
    entry: params.entry,
    serverRank: params.serverRank.rank,
    totalPlayers: params.serverRank.totalPlayers,
  });
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });
  const tier = getRankTierForPoints(params.entry.points);
  const badge = formatRankBadge(tier.id);
  const rankTag =
    params.serverRank.rank > 0
      ? `Hạng #${params.serverRank.rank}/${params.serverRank.totalPlayers}`
      : 'Chưa vào bảng xếp hạng';

  return {
    content: [
      `${badge} **HỒ SƠ XẾP HẠNG — ${params.entry.name.toUpperCase()}**`,
      `Bậc hiện tại: **${tier.name}** (**${params.entry.points} điểm**)  ·  **${params.entry.wins} thắng / ${params.entry.losses} thua**  ·  ${rankTag}`,
      `-# Cách tính điểm: mỗi người đặt ${RANK_STAKE_POINTS} điểm mỗi trận. Bàn 2 người thắng cộng 2, thua trừ 2; bàn 3 người thắng cộng 4; bàn 4 người thắng cộng 6 (điểm không giảm xuống dưới 0).`,
    ].join('\n'),
    embeds: [],
    files: [file],
    attachments: [],
  };
}
