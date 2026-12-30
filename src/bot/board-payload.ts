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
import { ITEM_CATALOG, type GameState, type ItemId, type PrivateIntel } from '../game/types';
import { getAliveOpponents, getReadyCount, getRemainingCounts } from '../game/engine';
import {
  RANK_STAKE_POINTS,
  getRankTierById,
  getRankTierForPoints,
  type PlayerLedgerEntry,
} from '../game/economy';
import {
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

/**
 * Discord Modal shown when a player clicks [Nhập Tên & Sẵn Sàng] in the pre-game lobby.
 */
export function buildReadyNameModal(matchId: string, defaultName: string): ModalBuilder {
  const safeDefault = defaultName.trim().slice(0, 18);
  const nameInput = new TextInputBuilder()
    .setCustomId(READY_NAME_INPUT_ID)
    .setLabel('Tên hiển thị trên bàn Cò Quay')
    .setPlaceholder('VD: Sát Thủ Shotgun, Vua Lật Kèo...')
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(18)
    .setRequired(true);

  if (safeDefault.length > 0) {
    nameInput.setValue(safeDefault);
  }

  return new ModalBuilder()
    .setCustomId(buildCustomId('ready_modal', matchId))
    .setTitle('Ký Tên & Sẵn Sàng Vào Bàn')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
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

function formatHpBar(hp: number, maxHp: number, wiresCut: boolean): string {
  if (hp <= 0) return `${pxText('px_skull', '[LOẠI]')} **BỊ LOẠI**`;
  const on = pxText('px_hp_on', '[+]');
  const off = pxText('px_hp_off', '[-]');
  const pips = `${on.repeat(Math.max(0, hp))}${off.repeat(Math.max(0, maxHp - hp))}`;
  const warn = wiresCut && hp > 0 ? ` ${pxText('px_alert', '[!]')} **CẮT DÂY**` : '';
  return `${pips}${warn}`;
}

function formatCompactItems(items: ItemId[]): string {
  if (items.length === 0) return '_Trống_';
  const counts = new Map<ItemId, number>();
  for (const id of items) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([id, n]) => {
      const icon = pxText(ITEM_PIXEL_EMOJI[id], '');
      const prefix = icon ? `${icon} ` : '';
      return `${prefix}${ITEM_CATALOG[id].shortName}${n > 1 ? ` ×${n}` : ''}`;
    })
    .join(' · ');
}

function formatRankBadge(tierId: number): string {
  const tier = getRankTierById(tierId);
  return `${pxText(rankPixelEmoji(tier.id), `[${tier.shortName}]`)}`;
}

/**
 * Formats the 1-3 line compact live feed strictly NEWEST-FIRST (top-to-bottom),
 * with the newest event BOLDED and older lines subtly dimmed via Discord subtext.
 */
export function formatNewestFirstFeed(feed: string[]): string {
  const latestThree = feed.slice(-3).reverse();
  if (latestThree.length === 0) return '**▸ Bắt đầu ván đấu.**';

  return latestThree
    .map((line, idx) => (idx === 0 ? `**▸ ${line}**` : `-# ↳ ${line}`))
    .join('\n');
}

export interface BoardRenderOptions {
  lockControls?: boolean;
  voiceChannelName?: string | null;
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
 * so Discord renders the 640x400 pixel art GIF/PNG significantly wider (~550-640px)
 * instead of shrinking it inside an Embed box!
 */
export function buildBoardPayloadWithMeta(
  state: GameState,
  opts?: BoardRenderOptions
): { payload: BoardMessagePayload; media: RenderedBoardMedia } {
  const media = renderGameBoard(state);
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });
  const isSuddenDeath =
    (state.round >= 3 || state.maxRounds === 1) &&
    state.players.some((p) => p.wiresCut);

  const activePlayer = state.players[state.currentTurn] ?? state.players[0];
  const rem = getRemainingCounts(state);
  const voiceTag = opts?.voiceChannelName
    ? `  ·  ${pxText('px_voice', '[VOICE]')} **${opts.voiceChannelName}**`
    : '';
  const rankModeTag = state.isRanked
    ? `  ·  ${pxText('px_rank_4', '[RANK]')} **Đấu Rank (±${state.rankStake} RP)**`
    : `  ·  ${pxText('px_target', '[THƯỜNG]')} Đấu Thường`;

  const lines: string[] = [];

  if (state.phase === 'lobby') {
    const readyCount = getReadyCount(state);
    const okPx = pxText('px_hp_on', '[OK]');
    const waitPx = pxText('px_hp_off', '[...]');
    const penaltyStr = state.enablePenalty
      ? `${pxText('px_wheel', '[PHẠT]')} Bật`
      : 'Tắt';
    const roundStr = state.maxRounds === 1 ? 'Đấu 1 Hiệp' : '3 Hiệp (BO3)';
    const modeTitle =
      state.mode === 'dealer'
        ? 'SOLO CHỦ SÒNG'
        : state.mode === 'multi'
          ? `MULTIPLAYER (${state.maxPlayers}P)`
          : 'ĐẤU 1V1';

    lines.push(
      `${pxText('px_join', '[PHÒNG CHỜ]')} **CÒ QUAY SHOTGUN — ${modeTitle} (${readyCount}/${state.maxPlayers} SẴN SÀNG)**`
    );
    lines.push(
      `**Thể thức:** ${roundStr}${rankModeTag}  ·  **Hình phạt:** ${penaltyStr}${voiceTag}`
    );

    const seatSummary = state.players
      .map((p, idx) => {
        if (!p.id) {
          return `${waitPx} **Ghế ${idx + 1}:** _Trống_`;
        }
        const badge = formatRankBadge(p.rankTierId || 1);
        const tier = getRankTierById(p.rankTierId || 1);
        const status = p.ready ? okPx : waitPx;
        const who = p.isBot ? `**${p.name}** (${tier.name})` : `**${p.name}** (<@${p.id}> · ${tier.name} ${p.rankPoints}RP)`;
        return `${status} ${badge} ${who}`;
      })
      .join('\n');
    lines.push(seatSummary);
    lines.push(
      `${pxText('px_alert', '[MẸO GIF]')} **Tự phát GIF:** Vào **Cài đặt Discord → Trợ năng → Bật "Tự động phát ảnh GIF khi mở Discord"**`
    );
    lines.push(formatNewestFirstFeed(state.feed));
  } else if (state.phase === 'round_intermission') {
    const readyCount = getReadyCount(state);
    const total = state.players.length;
    const nextRound = state.round + 1;
    const okPx = pxText('px_hp_on', '[OK]');
    const waitPx = pxText('px_hp_off', '[...]');
    const scoreLine = state.players
      .map((p) => {
        const st = p.ready ? okPx : waitPx;
        return `${st} ${formatRankBadge(p.rankTierId || 1)} **${p.name}** (${p.roundsWon}W)`;
      })
      .join('   ·   ');

    lines.push(
      `${pxText('px_crown', '[NGHỈ GIỮA HIỆP]')} **HẾT HIỆP ${state.round}/${state.maxRounds} — CHUẨN BỊ SANG HIỆP ${nextRound} (${readyCount}/${total} SẴN SÀNG)**${rankModeTag}${voiceTag}`
    );
    lines.push(scoreLine);
    lines.push(formatNewestFirstFeed(state.feed));
    lines.push(
      `-# Bấm **[Sẵn Sàng Hiệp ${nextRound}]** bên dưới khi mọi người đã sẵn sàng xáo băng đạn mới!`
    );
  } else if (state.phase === 'finished') {
    const winner = state.players[state.winnerSeat ?? 0] ?? state.players[0];
    const loser = state.players[state.loserSeat ?? 1] ?? state.players[1] ?? state.players[0];
    const scoreLine =
      state.players.length > 2
        ? state.players.map((p) => `${p.name} (${p.roundsWon}W)`).join(' · ')
        : `${state.players[0].roundsWon} - ${state.players[1].roundsWon}`;

    lines.push(
      `${pxText('px_crown', '[KẾT THÚC]')} **${winner.name.toUpperCase()} THẮNG CHUNG CUỘC!** (${scoreLine})  ·  ${pxText('px_skull', '[THUA]')} ${loser.name}`
    );

    if (state.settlement) {
      if (state.settlement.isRanked && state.settlement.winnerGain > 0) {
        const wTier = getRankTierById(state.settlement.winnerTierId);
        const promoText = state.settlement.promoted
          ? `  ${pxText('px_alert', '[LÊN HẠNG!]')} **THĂNG HẠNG ${wTier.name.toUpperCase()}!**`
          : '';
        lines.push(
          `${formatRankBadge(wTier.id)} **${winner.name}** nhận **+${state.settlement.winnerGain} RP** → **${wTier.name} (${state.settlement.winnerBalance} RP)**${promoText}`
        );
        if (state.settlement.demotedLoserNames.length > 0) {
          lines.push(
            `-# Rớt hạng: ${state.settlement.demotedLoserNames.join(', ')} (-${state.settlement.stakePerPlayer} RP)`
          );
        }
      } else {
        lines.push(
          `-# Trận Đấu Thường — không thay đổi điểm Rank. Bật \`rank: True\` để leo hạng (±${RANK_STAKE_POINTS} RP)!`
        );
      }
    }

    if (state.penalty) {
      lines.push(
        `${pxText('px_wheel', '[HÌNH PHẠT]')} **${state.penalty.title}** — ${state.penalty.detail}`
      );
    }

    lines.push(formatNewestFirstFeed(state.feed));
    lines.push(
      '-# Dùng `/coquay rank` xem huy hiệu 8 bậc hạng · `/coquay bxh` xem Top Cao Thủ · Bấm **Tái Đấu** để mở kèo mới!'
    );
  } else {
    // Playing phase
    const ammoLine = [
      `${pxText('px_shell_live', '[ĐỎ]')} **${state.rackLiveTotal}**`,
      `${pxText('px_shell_blank', '[XANH]')} **${state.rackBlankTotal}**`,
      `${pxText('px_shell_unk', '[CÒN]')} **${rem.total}**`,
      state.barrelSawed ? `${pxText('px_x2', '[X2]')} **NÒNG CƯA X2**` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    const titlePrefix =
      state.maxRounds === 1
        ? `ĐẤU 1 HIỆP${isSuddenDeath ? ' [SINH TỬ]' : ''}`
        : `HIỆP ${state.round}/${state.maxRounds}${isSuddenDeath ? ' [SINH TỬ]' : ''}`;

    lines.push(
      `${pxText('px_fire', '[CHIẾN]')} **${titlePrefix} — LƯỢT ${activePlayer.name.toUpperCase()}**  ·  ${ammoLine}${rankModeTag}${voiceTag}`
    );

    for (const p of state.players) {
      const turnArrow = state.currentTurn === p.seat && p.hp > 0 ? '▸ ' : '';
      const badge = formatRankBadge(p.rankTierId || 1);
      const statusTags = [
        p.cuffed && p.hp > 0 ? `${pxText('px_cuffed', '[CÒNG]')}` : null,
        p.jammed && p.hp > 0 ? `${pxText('px_jam', '[EMP]')}` : null,
      ]
        .filter(Boolean)
        .join(' ');
      const itemsPart = p.hp > 0 ? `  |  ${formatCompactItems(p.items)}` : '';
      lines.push(
        `${turnArrow}${badge} **${p.name}** (${p.roundsWon}W): ${formatHpBar(p.hp, p.maxHp, p.wiresCut)}${statusTags ? ` ${statusTags}` : ''}${itemsPart}`
      );
    }

    lines.push(formatNewestFirstFeed(state.feed));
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

    const lobbyButtons: ButtonBuilder[] = [
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('ready_modal', state.matchId))
          .setLabel('Nhập Tên & Sẵn Sàng')
          .setStyle(ButtonStyle.Success),
        'px_join'
      ),
    ];

    if (state.mode === 'multi') {
      lobbyButtons.push(
        withPixelEmoji(
          new ButtonBuilder()
            .setCustomId(buildCustomId('start_now', state.matchId))
            .setLabel(`Bắt Đầu Ngay (${readyCount}P)`)
            .setStyle(ButtonStyle.Primary)
            .setDisabled(readyCount < 2),
          'px_fire'
        )
      );
    }

    lobbyButtons.push(
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('unready', state.matchId))
          .setLabel('Bỏ Sẵn Sàng')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(!anyHumanReady),
        'px_reload'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('voice_toggle', state.matchId))
          .setLabel(voiceActive ? 'Tắt Voice' : 'Voice + TTS')
          .setStyle(voiceActive ? ButtonStyle.Success : ButtonStyle.Secondary),
        'px_voice'
      ),
      withPixelEmoji(
        new ButtonBuilder()
          .setCustomId(buildCustomId('cancel', state.matchId))
          .setLabel('Hủy Bàn')
          .setStyle(ButtonStyle.Secondary),
        'px_close'
      )
    );

    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...lobbyButtons));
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
          .setLabel(voiceActive ? 'Tắt Voice' : 'Voice + TTS')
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
          .setLabel(voiceActive ? 'Tắt Voice' : 'Voice + TTS')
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
    // Multiplayer 3-4 players: Row 1 = shoot each alive opponent + shoot self; Row 2 = utility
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
          .setLabel(voiceActive ? 'Tắt Voice' : 'Voice + TTS')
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
          .setLabel('Bỏ Cuộc')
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
              .setLabel(`Cướp [${op.name.slice(0, 10)}]: ${meta.name}`)
              .setValue(val)
              .setDescription(meta.description.slice(0, 95)),
            ITEM_PIXEL_EMOJI[id]
          )
        );
      }
    }

    if (stealOptions.length > 0) {
      const stealMenu = new StringSelectMenuBuilder()
        .setCustomId(buildCustomId('steal_item', state.matchId))
        .setPlaceholder('Chọn món đồ muốn CƯỚP và dùng ngay...')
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
      .setPlaceholder(`Dùng vật phẩm (${activePlayer.items.length} món trên bàn)...`)
      .addOptions(
        uniqueItems.map((id) => {
          const meta = ITEM_CATALOG[id];
          const qty = counts.get(id) ?? 1;
          return withOptionPixelEmoji(
            new StringSelectMenuOptionBuilder()
              .setLabel(`${meta.name}${qty > 1 ? ` (×${qty})` : ''}`)
              .setValue(id)
              .setDescription(meta.description.slice(0, 95)),
            ITEM_PIXEL_EMOJI[id]
          );
        })
      );
    rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(itemMenu));
  }

  return rows;
}

/**
 * Builds private ephemeral reply payload with crisp pixel art intel card (zero default emojis).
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
        : pxText('px_inv', '[ĐẢO CỰC]');

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(intel.title)
    .setDescription(
      [
        `${shellBadge} **${intel.summary}**`,
        '-# Tin nhắn ẩn — chỉ mình bạn thấy, không lộ lên bàn chung.',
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
 * Builds the /coquay bxh enlarged pixel-art Leaderboard attachment (`embeds: []`).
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
      ? `Hạng server: **#${params.callerRank.rank}/${params.callerRank.totalPlayers}**  ·  ${badge} **${callerTier.name}** (**${params.callerPoints} RP** · ${params.callerRank.entry?.wins ?? 0}W/${params.callerRank.entry?.losses ?? 0}L)`
      : `Hạng hiện tại: ${badge} **${callerTier.name}** (**${params.callerPoints} RP**) — Mở bàn Rank (\`±${RANK_STAKE_POINTS} RP\`) để leo bảng ngay!`;

  return {
    content: [
      `${pxText('px_crown', '[BXH]')} **BẢNG XẾP HẠNG CÒ QUAY SHOTGUN — ${params.serverName.toUpperCase()}**`,
      rankSummary,
      `-# Mỗi trận Rank cố định cược **±${RANK_STAKE_POINTS} RP** · Dùng \`/coquay rank\` để xem hệ thống 8 bậc hạng Pixel Art!`,
    ].join('\n'),
    embeds: [],
    files: [file],
    attachments: [],
  };
}

/**
 * Builds the /coquay rank enlarged pixel-art Rank Profile + 8-Tier Ladder Showcase (`embeds: []`).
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
      : 'Chưa xếp hạng';

  return {
    content: [
      `${badge} **HỒ SƠ RANK CÒ QUAY — ${params.entry.name.toUpperCase()}**`,
      `Bậc: **${tier.name}** (**${params.entry.points} RP**)  ·  **${params.entry.wins}W / ${params.entry.losses}L**  ·  ${rankTag}`,
      `-# Luật Rank: Cố định **±${RANK_STAKE_POINTS} RP/trận** (Solo/PvP: thắng +2, thua -2; Multi 3P: +4; Multi 4P: +6 · tối thiểu 0 RP).`,
    ].join('\n'),
    embeds: [],
    files: [file],
    attachments: [],
  };
}
