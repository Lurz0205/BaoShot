import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type BaseMessageOptions,
} from 'discord.js';
import { pxText } from '../../bot/pixel-emojis';
import { getAlivePlayers, getBombDrawProbability } from './engine';
import {
  renderVitCardsPreviewPng,
  renderVitHandStripPng,
  renderVitNoBoard,
  type RenderedVitMedia,
} from './renderer';
import {
  VIT_CARD_CATALOG,
  type VitAudioMode,
  type VitCardId,
  type VitNoState,
  type VitPrivateIntel,
} from './types';

export const VIT_PREFIX = 'vn';

export function buildVitId(action: string, matchId: string, extra?: string): string {
  return extra ? `${VIT_PREFIX}:${action}:${matchId}:${extra}` : `${VIT_PREFIX}:${action}:${matchId}`;
}

export function parseVitId(
  customId: string
): { action: string; matchId: string; extra?: string } | null {
  const parts = customId.split(':');
  if (parts.length < 3 || parts[0] !== VIT_PREFIX) return null;
  return {
    action: parts[1],
    matchId: parts[2],
    extra: parts.length > 3 ? parts.slice(3).join(':') : undefined,
  };
}

export interface VitBoardPayload extends BaseMessageOptions {
  content: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[];
  attachments: [];
}

function formatAudioLabel(mode: VitAudioMode): string {
  if (mode === 'off') return 'Âm: Tắt';
  if (mode === 'sfx') return 'Âm: Chỉ SFX';
  return 'Âm: SFX + TTS';
}

function formatNewestFeed(feed: string[], maxLines = 2): string {
  const latest = feed.slice(-maxLines).reverse();
  if (latest.length === 0) return '> **▸ Bàn Vịt Nổ đã sẵn sàng.**';
  return latest.map((l, i) => (i === 0 ? `> **▸ ${l}**` : `-# ↳ ${l}`)).join('\n');
}

/**
 * Builds the single full-width Vịt Nổ board message (`embeds: []`, `attachments: []`).
 */
export function buildVitBoardPayload(
  state: VitNoState,
  opts?: {
    audioMode?: VitAudioMode;
    voiceChannelName?: string | null;
    forceStatic?: boolean;
    hasPendingIntel?: boolean;
  }
): { payload: VitBoardPayload; media: RenderedVitMedia } {
  const media = renderVitNoBoard(state, { forceStatic: opts?.forceStatic });
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });
  const audioMode: VitAudioMode = opts?.audioMode ?? 'off';
  const voiceTag = opts?.voiceChannelName
    ? `  ·  ${pxText('px_voice', '[THOẠI]')} ${opts.voiceChannelName} (${formatAudioLabel(audioMode)})`
    : '';

  const lines: string[] = [];

  if (state.phase === 'lobby') {
    const expStr = state.enableExpansion ? '**Bật** (23 lá)' : 'Tắt (13 lá cơ bản)';
    const lcStr = state.enableLastChance ? '**Bật** (hết Dập Ngòi được quay 1/6 thoát nổ)' : 'Tắt';
    const penStr = state.enablePenalty ? '**Bật**' : 'Tắt';
    const bombsCount = Math.max(1, Math.max(2, state.players.length) - 1);
    const seatList = state.players
      .map((p, idx) => `${idx + 1}. **${p.name}**${p.isBot ? ' *(Bot)*' : ''}`)
      .join('  ·  ');

    lines.push(
      `### ${pxText('px_fire', '[VỊT NỔ]')} PHÒNG CHỜ VỊT NỔ (${state.players.length}/${state.maxPlayers} người · ${bombsCount} bom Vịt)`
    );
    lines.push(
      `Gói Mở Rộng: ${expStr}  ·  Cứu Nguy 1/6: ${lcStr}  ·  Hình Phạt: ${penStr}${voiceTag}`
    );
    lines.push(seatList);
    lines.push(
      '-# **Ghi chú nhanh:** **Bài nền kem (`THƯỜNG`)** chỉ dùng ghép Đôi/Ba/Ngũ Sắc. **Bài nền tối** là bài Chức Năng. **Nín!** dùng để chặn hủy lá bài đối thủ vừa đánh trong 5 giây.'
    );
    lines.push(formatNewestFeed(state.feed, 1));
  } else if (state.phase === 'finished') {
    const winner = state.players[state.winnerSeat ?? 0] ?? state.players[0];
    lines.push(`### ${pxText('px_crown', '[VÔ ĐỊCH]')} ${winner.name.toUpperCase()} THẮNG BÀN VỊT NỔ!`);
    if (state.lastPenalty) {
      lines.push(
        `> ${pxText('px_wheel', '[HÌNH PHẠT]')} **${state.lastPenalty.victimName}** nhận phạt: **${state.lastPenalty.title}** — ${state.lastPenalty.detail}`
      );
    }
    lines.push(formatNewestFeed(state.feed, 2));
  } else {
    const active = state.players[state.currentTurn];
    const prob = getBombDrawProbability(state);
    const dangerText = prob.topIsFaceUpVitDen
      ? '**VỊT ĐEN LẬT NGỬA Ở ĐỈNH (100% NỔ!)**'
      : `Xấp còn **${prob.deckSize} lá** (**${prob.bombCount} bom**) · Tỷ lệ nổ ngay: **${prob.percent}%**`;
    const dirText = state.direction === 1 ? 'Chiều thuận' : 'Chiều ngược';
    const stackText = state.turnsRemaining > 1 ? ` · **GÁNH ${state.turnsRemaining} LƯỢT!**` : '';

    lines.push(
      `### ${pxText('px_fire', '[VỊT NỔ]')} LƯỢT CỦA ${active?.name.toUpperCase() ?? '?'}${stackText}`
    );
    lines.push(`${dangerText}  ·  ${dirText}${voiceTag}`);
    if (state.lastPenalty) {
      lines.push(
        `-# ${pxText('px_wheel', '[PHẠT]')} ${state.lastPenalty.victimName}: **${state.lastPenalty.title}**`
      );
    }
    lines.push(formatNewestFeed(state.feed, 2));
  }

  const components = buildVitBoardComponents(state, audioMode, Boolean(opts?.hasPendingIntel));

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

function buildVitBoardComponents(
  state: VitNoState,
  audioMode: VitAudioMode,
  hasPendingIntel: boolean
): ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] {
  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];

  if (state.phase === 'lobby') {
    const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buildVitId('join', state.matchId))
        .setLabel('Tham Gia / Sẵn Sàng')
        .setStyle(ButtonStyle.Success)
        .setDisabled(state.players.length >= state.maxPlayers),
      new ButtonBuilder()
        .setCustomId(buildVitId('start', state.matchId))
        .setLabel(`Bắt Đầu (${state.players.length} người)`)
        .setStyle(ButtonStyle.Primary)
        .setDisabled(state.players.length < 2),
      new ButtonBuilder()
        .setCustomId(buildVitId('add_bot', state.matchId))
        .setLabel('+ Vịt Máy')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(state.players.length >= state.maxPlayers),
      new ButtonBuilder()
        .setCustomId(buildVitId('profile', state.matchId))
        .setLabel('Hồ Sơ')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(buildVitId('cancel', state.matchId))
        .setLabel('Hủy Bàn')
        .setStyle(ButtonStyle.Danger)
    );
    const row2 = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buildVitId('toggle_exp', state.matchId))
        .setLabel(state.enableExpansion ? 'Gói Mở Rộng: BẬT' : 'Gói Mở Rộng: TẮT')
        .setStyle(state.enableExpansion ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(buildVitId('toggle_lc', state.matchId))
        .setLabel(state.enableLastChance ? 'Cứu Nguy 1/6: BẬT' : 'Cứu Nguy 1/6: TẮT')
        .setStyle(state.enableLastChance ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(buildVitId('toggle_pen', state.matchId))
        .setLabel(state.enablePenalty ? 'Hình Phạt: BẬT' : 'Hình Phạt: TẮT')
        .setStyle(state.enablePenalty ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(buildVitId('cycle_audio', state.matchId))
        .setLabel(formatAudioLabel(audioMode))
        .setStyle(audioMode === 'off' ? ButtonStyle.Secondary : ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(buildVitId('leave', state.matchId))
        .setLabel('Rời Ghế')
        .setStyle(ButtonStyle.Secondary)
    );
    rows.push(row1, row2);
    return rows;
  }

  if (state.phase === 'finished') {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('rematch', state.matchId))
          .setLabel('Chơi Lại Ván Mới')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(buildVitId('close', state.matchId))
          .setLabel('Đóng Bàn')
          .setStyle(ButtonStyle.Secondary)
      )
    );
    return rows;
  }

  // Playing Phase — Priority Context Action Row if a special prompt is open!
  if (state.ninWindow) {
    const isBlocking = state.ninWindow.ninCount % 2 === 1;
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('nin', state.matchId))
          .setLabel(
            isBlocking
              ? `Nín Chồng! (Đánh tiếp · Lần ${state.ninWindow.ninCount + 1})`
              : `Chặn bằng lá NÍN! (Hủy lá này)`
          )
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(buildVitId('skip_nin', state.matchId))
          .setLabel('Không chặn (Chạy ngay)')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(buildVitId('hand', state.matchId))
          .setLabel('Xem Bài Của Tôi')
          .setStyle(ButtonStyle.Primary)
      )
    );
    return rows;
  }

  if (state.pendingLastChance) {
    const victim = state.players[state.pendingLastChance.seat];
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('last_chance', state.matchId))
          .setLabel(`Quay Liều 1/6 Thoát Nổ! (${victim?.name ?? ''})`)
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(buildVitId('hand', state.matchId))
          .setLabel('Xem Bài')
          .setStyle(ButtonStyle.Secondary)
      )
    );
    return rows;
  }

  if (state.pendingDefuse) {
    const actor = state.players[state.pendingDefuse.seat];
    const isVitDen = state.pendingDefuse.kind === 'vit_den_first';
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('open_defuse', state.matchId))
          .setLabel(
            isVitDen
              ? `Giấu Vịt Đen Lật Ngửa (${actor?.name ?? ''})`
              : `Giấu Vịt Nổ Bí Mật (${actor?.name ?? ''})`
          )
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(buildVitId('hand', state.matchId))
          .setLabel('Xem Bài')
          .setStyle(ButtonStyle.Secondary)
      )
    );
    return rows;
  }

  if (state.pendingFavor) {
    const victim = state.players[state.pendingFavor.fromSeat];
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('open_favor', state.matchId))
          .setLabel(`Nộp 1 Lá Xin Đểu (${victim?.name ?? ''})`)
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(buildVitId('hand', state.matchId))
          .setLabel('Xem Bài')
          .setStyle(ButtonStyle.Secondary)
      )
    );
    return rows;
  }

  if (state.pendingAlter) {
    const actor = state.players[state.pendingAlter.seat];
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('open_alter', state.matchId))
          .setLabel(`Xếp 3 Lá Đỉnh (${actor?.name ?? ''})`)
          .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
          .setCustomId(buildVitId('hand', state.matchId))
          .setLabel('Xem Bài')
          .setStyle(ButtonStyle.Secondary)
      )
    );
    return rows;
  }

  // Standard Playing Turn Row
  const active = state.players[state.currentTurn];
  const isBotTurn = Boolean(active?.isBot);
  rows.push(
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buildVitId('hand', state.matchId))
        .setLabel('Xem / Đánh Bài')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(buildVitId('draw', state.matchId))
        .setLabel(`Rút Bài (${state.deck.length} lá)`)
        .setStyle(ButtonStyle.Success)
        .setDisabled(isBotTurn),
      new ButtonBuilder()
        .setCustomId(buildVitId('combo', state.matchId))
        .setLabel('Ghép Combo')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(isBotTurn),
      new ButtonBuilder()
        .setCustomId(buildVitId('cycle_audio', state.matchId))
        .setLabel(formatAudioLabel(audioMode))
        .setStyle(audioMode === 'off' ? ButtonStyle.Secondary : ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(buildVitId('forfeit', state.matchId))
        .setLabel('Rút Lui')
        .setStyle(ButtonStyle.Secondary)
    )
  );

  if (hasPendingIntel) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('open_intel', state.matchId))
          .setLabel('Xem Kết Quả Soi Bài (Chỉ Mình Bạn)')
          .setStyle(ButtonStyle.Success)
      )
    );
  }

  return rows;
}

/**
 * Builds the ephemeral Private Hand view (pixel card strip PNG + direct play select menu!).
 * When `player.blinded === true` (Mù Tạm Thời), conceals every card and lets player pick a blind slot!
 */
export function buildVitPrivateHandPayload(
  state: VitNoState,
  seat: number
): {
  content: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[];
  attachments: [];
} {
  const player = state.players[seat];
  const media = renderVitHandStripPng(player.hand, player.blinded, player.name);
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });
  const isMyTurn =
    state.phase === 'playing' &&
    state.currentTurn === seat &&
    !state.ninWindow &&
    !state.pendingDefuse &&
    !state.pendingLastChance &&
    !state.pendingFavor &&
    !state.pendingAlter;

  const components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];

  if (player.blinded) {
    if (isMyTurn && player.hand.length > 0) {
      const blindMenu = new StringSelectMenuBuilder()
        .setCustomId(buildVitId('play_blind', state.matchId))
        .setPlaceholder('Bạn đang bị Mù! Chọn bừa 1 vị trí lá để đánh mù...')
        .addOptions(
          player.hand.slice(0, 25).map((_, idx) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(`Đánh mù lá ở vị trí #${idx + 1}`)
              .setValue(String(idx))
              .setDescription('Không biết là lá gì — nếu không đánh lẻ được sẽ mất phí!')
          )
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(blindMenu));
    }
    return {
      content: [
        `### BÀI CỦA BẠN — ĐANG BỊ MÙ TẠM THỜI!`,
        `Bạn đang giữ **${player.hand.length} lá** nhưng bị bịt mắt nên không thấy tên bài. Hãy **Rút Bài** an toàn để hết mù hoặc đánh mù 1 lá bên dưới.`,
      ].join('\n'),
      embeds: [],
      files: [file],
      components,
      attachments: [],
    };
  }

  // Count unique cards for crisp summary + playable menu
  const counts = new Map<VitCardId, number>();
  for (const c of player.hand) counts.set(c, (counts.get(c) ?? 0) + 1);

  const playableIds = Array.from(counts.keys()).filter(
    (id) => VIT_CARD_CATALOG[id].playableDirectly
  );

  if (isMyTurn && playableIds.length > 0) {
    const playMenu = new StringSelectMenuBuilder()
      .setCustomId(buildVitId('play_card', state.matchId))
      .setPlaceholder('Chọn lá bài muốn đánh ngay...')
      .addOptions(
        playableIds.slice(0, 25).map((id) => {
          const meta = VIT_CARD_CATALOG[id];
          const qty = counts.get(id) ?? 1;
          return new StringSelectMenuOptionBuilder()
            .setLabel(`${meta.name}${qty > 1 ? ` (×${qty})` : ''}`)
            .setValue(id)
            .setDescription(meta.description.slice(0, 98));
        })
      );
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(playMenu));
  }

  // Separate Action/Defense cards vs Normal Combo cards clearly in text too!
  const actionList: string[] = [];
  const normalList: string[] = [];
  for (const [id, qty] of counts.entries()) {
    const meta = VIT_CARD_CATALOG[id];
    const entry = `**${meta.name}**${qty > 1 ? ` ×${qty}` : ''}`;
    if (meta.category === 'combo') {
      normalList.push(entry);
    } else {
      actionList.push(entry);
    }
  }

  const passiveNotes: string[] = [];
  if (player.hand.includes('chong_giap_vit')) {
    passiveNotes.push('Đang giữ **Chồng Giáp Vịt** (có thể ôm bí mật 1 lá Vịt Nổ không nổ).');
  }
  if (player.hand.includes('vit_no')) {
    passiveNotes.push('Đang ôm bí mật **Vịt Nổ** trên tay nhờ Chồng Giáp Vịt — giữ chặt Chồng Giáp Vịt!');
  }
  if (player.taxedBySeat !== undefined) {
    passiveNotes.push(
      `Đang bị **Đóng Thuế** bởi **${state.players[player.taxedBySeat]?.name ?? '?'}** (lá rút an toàn tới sẽ nộp thẳng).`
    );
  }

  return {
    content: [
      `### BÀI RIÊNG CỦA ${player.name.toUpperCase()} (${player.hand.length} lá — chỉ mình bạn thấy)`,
      actionList.length > 0 ? `• **Bài Chức Năng / Phòng Thủ (Nền Tối):** ${actionList.join(' · ')}` : null,
      normalList.length > 0
        ? `• **Bài Thường Ghép Combo (Nền Kem):** ${normalList.join(' · ')}`
        : null,
      ...passiveNotes.map((n) => `-# ${n}`),
      isMyTurn
        ? '-# Đang tới lượt bạn! Chọn bài Chức Năng ở menu dưới, bấm Ghép Combo cho Bài Thường, hoặc bấm Rút Bài.'
        : '-# Chỉ mình bạn thấy tin nhắn này ngay trong kênh chat.',
    ]
      .filter(Boolean)
      .join('\n'),
    embeds: [],
    files: [file],
    components,
    attachments: [],
  };
}

/**
 * Ephemeral target selector for targeted single cards (`Xin Đểu`, `Chỉ Đích Danh x2`, `Đóng Thuế`, `Mù Tạm Thời`).
 */
export function buildVitTargetSelectPayload(
  state: VitNoState,
  actorSeat: number,
  cardId: VitCardId
): {
  content: string;
  components: ActionRowBuilder<StringSelectMenuBuilder>[];
} {
  const meta = VIT_CARD_CATALOG[cardId];
  const aliveOpps = getAlivePlayers(state).filter(
    (p) => p.seat !== actorSeat && (cardId !== 'xin_deu' || p.hand.length > 0)
  );
  const menu = new StringSelectMenuBuilder()
    .setCustomId(buildVitId('play_target', state.matchId, cardId))
    .setPlaceholder(`Chọn đối thủ để tung ${meta.name}...`)
    .addOptions(
      aliveOpps.map((p) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(`${p.name} (${p.hand.length} lá)`)
          .setValue(String(p.seat))
          .setDescription(
            [
              p.taxedBySeat !== undefined ? 'Đang bị Đóng Thuế' : null,
              p.blinded ? 'Đang bị Mù' : null,
              'Bấm để chọn mục tiêu này',
            ]
              .filter(Boolean)
              .join(' · ')
          )
      )
    );
  return {
    content: `Chọn mục tiêu cho lá **${meta.name}**:`,
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
  };
}

/**
 * Ephemeral secret depth picker for reinserting `Vịt Nổ` (after Dập Ngòi) or `Vịt Đen Hạt Nhân` (1st draw).
 */
export function buildVitDefusePlacePayload(state: VitNoState): {
  content: string;
  components: ActionRowBuilder<StringSelectMenuBuilder>[];
} {
  const isVitDen = state.pendingDefuse?.kind === 'vit_den_first';
  const bombName = isVitDen ? 'Vịt Đen Hạt Nhân (lật ngửa)' : 'Vịt Nổ';
  const totalAfter = state.deck.length + 1;
  const menu = new StringSelectMenuBuilder()
    .setCustomId(buildVitId('defuse_place', state.matchId))
    .setPlaceholder(`Chọn vị trí nhét lại ${bombName} (xấp sẽ có ${totalAfter} lá)...`)
    .addOptions(
      new StringSelectMenuOptionBuilder()
        .setLabel('Ngay trên đỉnh (Vị trí #1 — người kế rút trúng luôn!)')
        .setValue('top'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Vị trí thứ 2 từ trên xuống')
        .setValue('pos2'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Vị trí thứ 3 từ trên xuống')
        .setValue('pos3'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Vị trí thứ 4 từ trên xuống')
        .setValue('pos4'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Giữa xấp bài rút')
        .setValue('mid'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Dưới đáy xấp bài rút')
        .setValue('bottom'),
      new StringSelectMenuOptionBuilder()
        .setLabel('Nhét ngẫu nhiên hoàn toàn')
        .setValue('random')
    );

  return {
    content: `Chọn bí mật vị trí nhét lại **${bombName}** vào xấp rút (chỉ mình bạn biết!):`,
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
  };
}

/**
 * Ephemeral card picker for `Xin Đểu` victim.
 */
export function buildVitFavorPickerPayload(state: VitNoState, fromSeat: number): {
  content: string;
  components: ActionRowBuilder<StringSelectMenuBuilder>[];
} {
  const victim = state.players[fromSeat];
  const receiver = state.players[state.pendingFavor?.toSeat ?? 0];
  const menu = new StringSelectMenuBuilder()
    .setCustomId(buildVitId('favor_give', state.matchId))
    .setPlaceholder(`Chọn 1 lá trên tay để nộp cho ${receiver?.name ?? 'đối thủ'}...`)
    .addOptions(
      victim.hand.slice(0, 25).map((cid, idx) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(`#${idx + 1}: ${VIT_CARD_CATALOG[cid].name}`)
          .setValue(String(idx))
          .setDescription(VIT_CARD_CATALOG[cid].description.slice(0, 98))
      )
    );
  return {
    content: `**${receiver?.name}** vừa tung **Xin Đểu** vào bạn! Hãy chọn 1 lá bài để nộp:`,
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
  };
}

/**
 * Ephemeral permutation picker for `Xếp 3 Lá` with crisp pixel preview of the 3 top cards!
 */
export function buildVitAlterPickerPayload(state: VitNoState): {
  content: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  components: ActionRowBuilder<StringSelectMenuBuilder>[];
  attachments: [];
} {
  const top = state.pendingAlter?.topCards ?? [];
  const media = renderVitCardsPreviewPng(top, 'XẾP 3 LÁ ĐỈNH (TỪ TRÊN XUỐNG)');
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });

  const perms: number[][] =
    top.length === 2
      ? [
          [0, 1],
          [1, 0],
        ]
      : [
          [0, 1, 2],
          [0, 2, 1],
          [1, 0, 2],
          [1, 2, 0],
          [2, 0, 1],
          [2, 1, 0],
        ];

  const menu = new StringSelectMenuBuilder()
    .setCustomId(buildVitId('alter_order', state.matchId))
    .setPlaceholder('Chọn thứ tự mới từ ĐỈNH xuống...')
    .addOptions(
      perms.map((perm) => {
        const label = perm.map((idx) => VIT_CARD_CATALOG[top[idx]].shortName).join(' → ');
        return new StringSelectMenuOptionBuilder()
          .setLabel(label.slice(0, 98))
          .setValue(perm.join(','))
          .setDescription(
            `Đỉnh: ${VIT_CARD_CATALOG[top[perm[0]]].name} · Thứ 2: ${VIT_CARD_CATALOG[top[perm[1]]].name}`
          );
      })
    );

  return {
    content:
      '**Xếp 3 Lá:** Chọn thứ tự mới từ trên xuống dưới (lá đầu tiên sẽ là lá bị rút kế tiếp!):',
    embeds: [],
    files: [file],
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
    attachments: [],
  };
}

/**
 * Ephemeral Combo builder (Đôi = cướp mù 1 lá; Ba = gọi tên bắt nộp; Ngũ Sắc = nhặt chồng bỏ).
 */
export function buildVitComboMenuPayload(
  state: VitNoState,
  seat: number
): {
  content: string;
  components: ActionRowBuilder<StringSelectMenuBuilder>[];
} {
  const player = state.players[seat];
  const counts = new Map<VitCardId, number>();
  for (const c of player.hand) {
    if (c === 'vit_no' || c === 'vit_den') continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }

  const options: StringSelectMenuOptionBuilder[] = [];
  const aliveOppsWithCards = getAlivePlayers(state).filter(
    (p) => p.seat !== seat && p.hand.length > 0
  );

  // Pair combos (any 2 identical cards -> blind steal!)
  if (aliveOppsWithCards.length > 0) {
    for (const [cid, qty] of counts.entries()) {
      if (qty >= 2) {
        options.push(
          new StringSelectMenuOptionBuilder()
            .setLabel(`Combo ĐÔI: 2× ${VIT_CARD_CATALOG[cid].name}`)
            .setValue(`pair:${cid}`)
            .setDescription('Cướp mù 1 lá ngẫu nhiên từ tay 1 đối thủ bạn chọn.')
        );
      }
      if (qty >= 3) {
        options.push(
          new StringSelectMenuOptionBuilder()
            .setLabel(`Combo BA: 3× ${VIT_CARD_CATALOG[cid].name}`)
            .setValue(`triple:${cid}`)
            .setDescription('Chọn đối thủ và gọi đích danh 1 lá bài bắt họ nộp ngay!')
        );
      }
    }
  }

  // Five distinct cards -> pick 1 card from discard pile
  const distinct = Array.from(counts.keys());
  const salvageableDiscard = Array.from(
    new Set(state.discardPile.filter((c) => c !== 'vit_no' && c !== 'vit_den'))
  );
  if (distinct.length >= 5 && salvageableDiscard.length > 0) {
    options.push(
      new StringSelectMenuOptionBuilder()
        .setLabel('Combo NGŨ SẮC (5 lá khác loại)')
        .setValue('five:auto')
        .setDescription('Bỏ 5 lá khác loại để nhặt 1 lá tùy chọn từ chồng bài bỏ!')
    );
  }

  if (options.length === 0) {
    return {
      content:
        'Bạn chưa đủ điều kiện ghép Combo nào (cần 2 lá giống nhau để cướp mù, 3 lá giống nhau để gọi tên, hoặc 5 lá khác loại khi chồng bỏ có bài).',
      components: [],
    };
  }

  const menu = new StringSelectMenuBuilder()
    .setCustomId(buildVitId('combo_pick', state.matchId))
    .setPlaceholder('Chọn kiểu Combo muốn tung...')
    .addOptions(options.slice(0, 25));

  return {
    content: '**Ghép Combo Vịt Nổ:** Chọn bộ bài bạn muốn kích hoạt:',
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],
  };
}

/**
 * Ephemeral private intel card payload (Soi 3 Lá, stolen card, Chồng Giáp Vịt save).
 */
export function buildVitPrivateIntelPayload(intel: VitPrivateIntel): {
  content: string;
  embeds: EmbedBuilder[];
  files: AttachmentBuilder[];
  attachments: [];
} {
  const files: AttachmentBuilder[] = [];
  if (intel.cards && intel.cards.length > 0) {
    const media = renderVitCardsPreviewPng(intel.cards, intel.title.toUpperCase());
    files.push(new AttachmentBuilder(media.buffer, { name: media.filename }));
  }
  return {
    content: [`### ${intel.title}`, intel.summary, '-# Tin nhắn riêng — chỉ mình bạn thấy.'].join('\n'),
    embeds: [],
    files,
    attachments: [],
  };
}

export function buildVitRulesEmbed(): EmbedBuilder {
  const baseLines = (Object.values(VIT_CARD_CATALOG) as Array<
    (typeof VIT_CARD_CATALOG)[VitCardId]
  >)
    .filter((c) => !c.expansion)
    .map((c) => `• **${c.name}** — ${c.description}`);

  const expLines = (Object.values(VIT_CARD_CATALOG) as Array<
    (typeof VIT_CARD_CATALOG)[VitCardId]
  >)
    .filter((c) => c.expansion)
    .map((c) => `• **${c.name}** — ${c.description}`);

  return new EmbedBuilder()
    .setColor(0xffd43e)
    .setTitle('HƯỚNG DẪN CHƠI VỊT NỔ — SÒNG BAOSHOT')
    .setDescription(
      [
        'Chơi 2–6 người (hoặc thêm Vịt Máy). Đến lượt bạn có thể đánh bao nhiêu lá tùy thích, rồi **Rút 1 Lá** để kết thúc lượt. Ai bốc trúng **Vịt Nổ** mà không đỡ được sẽ nổ và bị loại — người sống sót cuối cùng vô địch!',
        '',
        '**1. Combo & Gia vị đặc biệt:**',
        '• **Cửa sổ 5 giây Nín!:** Khi ai đánh lá hành động hoặc Combo, cả bàn có 5 giây bấm nút **NÍN!** để chặn đứng (chặn chồng được: lẻ = chặn, chẵn = tiếp tục).',
        '• **Combo Đôi / Ba / Ngũ Sắc:** 2 lá giống nhau = cướp mù 1 lá; 3 lá giống nhau = gọi tên lá bắt đối thủ nộp; 5 lá khác loại = nhặt 1 lá tùy chọn từ chồng bài bỏ.',
        '• **Bóp Cò Liều Mạng (tùy chọn ở sảnh):** Hết Dập Ngòi khi dính Vịt Nổ được bấm quay ổ súng 6 viên — tỷ lệ **1/6 thoát nổ thần kỳ**, trượt là nổ + nhận hình phạt!',
        '',
        '**2. Bộ bài Cơ Bản (13 lá):**',
        ...baseLines,
        '',
        '**3. Gói Mở Rộng (10 lá — bật/tắt ở sảnh):**',
        ...expLines,
      ].join('\n')
    );
}
