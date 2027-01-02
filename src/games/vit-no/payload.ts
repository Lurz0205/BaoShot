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
    lockControls?: boolean;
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
    const expStr = state.enableExpansion ? '**Bật**' : 'Tắt';
    const lcStr = state.enableLastChance ? '**Bật**' : 'Tắt';
    const penStr = state.enablePenalty ? '**Bật**' : 'Tắt';
    const bombsCount = Math.max(1, Math.max(2, state.players.length) - 1);
    const seatList = state.players
      .map((p, idx) => `${idx + 1}. **${p.name}**${p.isBot ? ' *(Bot)*' : ''}`)
      .join('  ·  ');

    lines.push(
      `### ${pxText('px_fire', '[VỊT NỔ]')} PHÒNG CHỜ VỊT NỔ (${state.players.length}/${state.maxPlayers} · ${bombsCount} bom)`
    );
    lines.push(
      `Mở Rộng: ${expStr}  ·  Cứu 1/6: ${lcStr}  ·  Phạt: ${penStr}${voiceTag}`
    );
    lines.push(seatList);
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
  } else if (state.lastVisual.kind === 'first_turn' && !opts?.forceStatic) {
    const prob = getBombDrawProbability(state);
    lines.push(
      `### ${pxText('px_fire', '[VỊT NỔ]')} ĐANG QUAY NGẪU NHIÊN NGƯỜI ĐI LƯỢT ĐẦU TIÊN...`
    );
    lines.push(`Bàn **${state.players.length} người** · **${prob.bombCount} bom Vịt** trong xấp${voiceTag}`);
    lines.push(formatNewestFeed(state.feed, 1));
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

  const components = buildVitBoardComponents(
    state,
    audioMode,
    Boolean(opts?.hasPendingIntel),
    Boolean(opts?.lockControls)
  );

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
  hasPendingIntel: boolean,
  lockControls: boolean
): ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] {
  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];

  if (state.phase === 'lobby') {
    const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buildVitId('join', state.matchId))
        .setLabel('Tham Gia')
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
          .setLabel(isBlocking ? 'Nín Chồng!' : 'Chặn bằng lá NÍN!')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(buildVitId('skip_nin', state.matchId))
          .setLabel('Bỏ Qua')
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(buildVitId('hand', state.matchId))
          .setLabel('Xem Bài')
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
          .setStyle(ButtonStyle.Danger)
          .setDisabled(lockControls),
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
          .setStyle(ButtonStyle.Success)
          .setDisabled(lockControls),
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
          .setStyle(ButtonStyle.Danger)
          .setDisabled(lockControls),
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
          .setStyle(ButtonStyle.Primary)
          .setDisabled(lockControls),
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
  const disableTurnActions = isBotTurn || lockControls;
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
        .setDisabled(disableTurnActions),
      new ButtonBuilder()
        .setCustomId(buildVitId('combo', state.matchId))
        .setLabel('Ghép Combo')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(disableTurnActions),
      new ButtonBuilder()
        .setCustomId(buildVitId('cycle_audio', state.matchId))
        .setLabel(formatAudioLabel(audioMode))
        .setStyle(audioMode === 'off' ? ButtonStyle.Secondary : ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(buildVitId('forfeit', state.matchId))
        .setLabel('Rút Lui')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(lockControls)
    )
  );

  if (hasPendingIntel) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('open_intel', state.matchId))
          .setLabel('Xem Kết Quả Soi Bài')
          .setStyle(ButtonStyle.Success)
      )
    );
  }

  return rows;
}

export type VitPersonalUiMode =
  | { kind: 'main' }
  | { kind: 'target'; cardId: VitCardId }
  | { kind: 'combo_pick' }
  | { kind: 'combo_pair_target'; cardId: VitCardId }
  | { kind: 'combo_triple_target'; cardId: VitCardId }
  | { kind: 'combo_triple_call'; cardId: VitCardId; targetSeat: number }
  | { kind: 'combo_five_pick' };

/**
 * Lightweight public channel anchor shown WHILE a Vịt Nổ match is in progress.
 * Zero GIF spam in public chat — every player plays on their own single unified personal screen!
 */
export function buildVitPublicAnchorPayload(
  state: VitNoState,
  opts?: {
    audioMode?: VitAudioMode;
    voiceChannelName?: string | null;
  }
): VitBoardPayload {
  const audioMode: VitAudioMode = opts?.audioMode ?? 'off';
  const voiceTag = opts?.voiceChannelName
    ? `  ·  ${pxText('px_voice', '[THOẠI]')} ${opts.voiceChannelName} (${formatAudioLabel(audioMode)})`
    : '';
  const aliveCount = getAlivePlayers(state).length;
  const active = state.players[state.currentTurn];
  const prob = getBombDrawProbability(state);

  const lines = [
    `### ${pxText('px_fire', '[VỊT NỔ]')} SÒNG VỊT NỔ ĐANG DIỄN RA`,
    `Còn **${aliveCount}/${state.players.length}** người sống  ·  Xấp **${prob.deckSize} lá** (**${prob.bombCount} bom** · **${prob.percent}%** nổ)  ·  Lượt: **${active?.name ?? '?'}**${voiceTag}`,
    formatNewestFeed(state.feed, 1),
  ];

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(buildVitId('reopen', state.matchId))
      .setLabel('Mở Lại Bàn Chơi')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(buildVitId('cycle_audio', state.matchId))
      .setLabel(formatAudioLabel(audioMode))
      .setStyle(audioMode === 'off' ? ButtonStyle.Secondary : ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(buildVitId('close', state.matchId))
      .setLabel('Đóng Bàn')
      .setStyle(ButtonStyle.Danger)
  );

  return {
    content: lines.join('\n'),
    embeds: [],
    files: [],
    components: [row],
    attachments: [],
  };
}

function getAvailableComboOptions(
  state: VitNoState,
  seat: number
): StringSelectMenuOptionBuilder[] {
  const player = state.players[seat];
  if (!player || player.blinded) return [];

  const counts = new Map<VitCardId, number>();
  for (const c of player.hand) {
    if (c === 'vit_no' || c === 'vit_den') continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }

  const options: StringSelectMenuOptionBuilder[] = [];
  const aliveOppsWithCards = getAlivePlayers(state).filter(
    (p) => p.seat !== seat && p.hand.length > 0
  );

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

  return options.slice(0, 25);
}

/**
 * Builds the SINGLE unified ephemeral screen for ONE player:
 * Top = live 20fps Board (640×400), Bottom = that player's own Personal Hand (+ optional Soi 3 Lá strip),
 * and directly below it = ALL action buttons & inline select menus (zero separate hand or popup messages!).
 */
export function buildVitPersonalScreenPayload(
  state: VitNoState,
  viewerSeat: number,
  media: RenderedVitMedia,
  opts?: {
    audioMode?: VitAudioMode;
    voiceChannelName?: string | null;
    lockControls?: boolean;
    privateNotices?: string[];
    uiMode?: VitPersonalUiMode;
    hasPeekStrip?: boolean;
  }
): VitBoardPayload {
  const file = new AttachmentBuilder(media.buffer, { name: media.filename });
  const audioMode: VitAudioMode = opts?.audioMode ?? 'off';
  const lockControls = Boolean(opts?.lockControls);
  const uiMode: VitPersonalUiMode = opts?.uiMode ?? { kind: 'main' };
  const player = state.players[viewerSeat];
  const active = state.players[state.currentTurn];
  const voiceTag = opts?.voiceChannelName
    ? `  ·  ${pxText('px_voice', '[THOẠI]')} ${opts.voiceChannelName} (${formatAudioLabel(audioMode)})`
    : '';

  const prob = getBombDrawProbability(state);
  const dangerText = prob.topIsFaceUpVitDen
    ? '**VỊT ĐEN LẬT NGỬA Ở ĐỈNH (100% NỔ!)**'
    : `Xấp còn **${prob.deckSize} lá** (**${prob.bombCount} bom**) · Tỷ lệ nổ ngay: **${prob.percent}%**`;
  const dirText = state.direction === 1 ? 'Chiều thuận' : 'Chiều ngược';
  const stackText = state.turnsRemaining > 1 ? ` · **GÁNH ${state.turnsRemaining} LƯỢT!**` : '';
  const isMyTurn =
    state.phase === 'playing' &&
    Boolean(player?.alive) &&
    state.currentTurn === viewerSeat &&
    !state.ninWindow &&
    !state.pendingDefuse &&
    !state.pendingLastChance &&
    !state.pendingFavor &&
    !state.pendingAlter;

  const lines: string[] = [];

  if (state.phase === 'finished') {
    const winner = state.players[state.winnerSeat ?? 0] ?? state.players[0];
    lines.push(`### ${pxText('px_crown', '[VÔ ĐỊCH]')} ${winner.name.toUpperCase()} THẮNG BÀN VỊT NỔ!`);
    if (state.lastPenalty) {
      lines.push(
        `> ${pxText('px_wheel', '[HÌNH PHẠT]')} **${state.lastPenalty.victimName}** nhận phạt: **${state.lastPenalty.title}** — ${state.lastPenalty.detail}`
      );
    }
    lines.push(formatNewestFeed(state.feed, 2));
  } else if (state.lastVisual.kind === 'first_turn' && media.isAnimated) {
    lines.push(
      `### ${pxText('px_fire', '[VỊT NỔ]')} ĐANG QUAY NGẪU NHIÊN NGƯỜI ĐI LƯỢT ĐẦU TIÊN...`
    );
    lines.push(`Bàn **${state.players.length} người** · **${prob.bombCount} bom Vịt** trong xấp${voiceTag}`);
    lines.push(formatNewestFeed(state.feed, 1));
  } else {
    const turnHeadline = isMyTurn
      ? `TỚI LƯỢT BẠN (${player.name.toUpperCase()})!${stackText}`
      : `LƯỢT CỦA ${active?.name.toUpperCase() ?? '?'}${stackText}`;
    lines.push(`### ${pxText('px_fire', '[VỊT NỔ]')} ${turnHeadline}`);
    lines.push(`${dangerText}  ·  ${dirText}${voiceTag}`);
    lines.push(formatNewestFeed(state.feed, 2));
  }

  // Auto-expiring private notices (disappear automatically after 1–2 turns!)
  if (opts?.privateNotices && opts.privateNotices.length > 0) {
    for (const notice of opts.privateNotices.slice(-2)) {
      lines.push(`> ${notice}`);
    }
  }

  // Compact personal status hints (max 1 line)
  if (state.phase === 'playing' && player) {
    const hints: string[] = [];
    if (!player.alive) {
      hints.push('Bạn đã bị nổ — đang theo dõi trực tiếp phần còn lại của ván.');
    } else {
      if (player.blinded) {
        hints.push('Đang bị MÙ TẠM THỜI: rút bài an toàn để hết mù hoặc đánh mù 1 lá.');
      }
      if (player.hand.includes('vit_no')) {
        hints.push('Đang giữ bí mật Vịt Nổ nhờ Chồng Giáp Vịt.');
      }
      if (player.taxedBySeat !== undefined) {
        hints.push(`Đang bị Đóng Thuế bởi ${state.players[player.taxedBySeat]?.name ?? '?'}.`);
      }
    }
    if (hints.length > 0) {
      lines.push(`-# ${hints.join(' · ')}`);
    }
  }

  // === BUILD INLINE COMPONENTS FOR THIS SINGLE SCREEN ===
  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  const audioBtn = () =>
    new ButtonBuilder()
      .setCustomId(buildVitId('cycle_audio', state.matchId))
      .setLabel(formatAudioLabel(audioMode))
      .setStyle(audioMode === 'off' ? ButtonStyle.Secondary : ButtonStyle.Primary);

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
  } else if (state.ninWindow) {
    const isBlocking = state.ninWindow.ninCount % 2 === 1;
    const ninOwned = player?.alive ? player.hand.filter((c) => c === 'nin').length : 0;
    const ninLabel = isBlocking
      ? `Nín Chồng! (${ninOwned})`
      : `Chặn NÍN! (${ninOwned})`;
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('nin', state.matchId))
          .setLabel(ninLabel)
          .setStyle(ButtonStyle.Danger)
          .setDisabled(!player?.alive || ninOwned === 0),
        new ButtonBuilder()
          .setCustomId(buildVitId('skip_nin', state.matchId))
          .setLabel('Bỏ Qua')
          .setStyle(ButtonStyle.Success)
          .setDisabled(!player?.alive),
        audioBtn()
      )
    );
  } else if (state.pendingLastChance) {
    const victim = state.players[state.pendingLastChance.seat];
    if (state.pendingLastChance.seat === viewerSeat) {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(buildVitId('last_chance', state.matchId))
            .setLabel('BÓP CÒ LIỀU MẠNG 1/6!')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(lockControls),
          audioBtn()
        )
      );
    } else {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(buildVitId('noop', state.matchId))
            .setLabel(`Đang chờ ${victim?.name ?? '?'} bóp cò 1/6...`.slice(0, 80))
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true),
          audioBtn()
        )
      );
    }
  } else if (state.pendingDefuse) {
    const actor = state.players[state.pendingDefuse.seat];
    if (state.pendingDefuse.seat === viewerSeat && !lockControls) {
      const isVitDen = state.pendingDefuse.kind === 'vit_den_first';
      const bombName = isVitDen ? 'Vịt Đen Hạt Nhân (lật ngửa)' : 'Vịt Nổ';
      const totalAfter = state.deck.length + 1;
      lines.push(`> **Chọn bí mật vị trí nhét lại ${bombName} vào xấp rút (${totalAfter} lá):**`);
      const menu = new StringSelectMenuBuilder()
        .setCustomId(buildVitId('defuse_place', state.matchId))
        .setPlaceholder(`Chọn vị trí nhét lại ${bombName}...`)
        .addOptions(
          new StringSelectMenuOptionBuilder()
            .setLabel('Ngay trên đỉnh (#1)')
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
            .setLabel('Ngẫu nhiên')
            .setValue('random')
        );
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(audioBtn()));
    } else {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(buildVitId('noop', state.matchId))
            .setLabel(`Đang chờ ${actor?.name ?? '?'} giấu lá Vịt...`.slice(0, 80))
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true),
          audioBtn()
        )
      );
    }
  } else if (state.pendingFavor) {
    const victim = state.players[state.pendingFavor.fromSeat];
    const receiver = state.players[state.pendingFavor.toSeat];
    if (state.pendingFavor.fromSeat === viewerSeat && !lockControls && victim && victim.hand.length > 0) {
      lines.push(
        `> **${receiver?.name ?? 'Đối thủ'} vừa Xin Đểu bạn!** Chọn 1 lá bên dưới để nộp:`
      );
      const counts = new Map<VitCardId, number>();
      for (const cid of victim.hand) counts.set(cid, (counts.get(cid) ?? 0) + 1);
      const grouped = Array.from(counts.entries()).sort((a, b) => {
        const aNorm = VIT_CARD_CATALOG[a[0]].category === 'combo' ? 0 : 1;
        const bNorm = VIT_CARD_CATALOG[b[0]].category === 'combo' ? 0 : 1;
        if (aNorm !== bNorm) return aNorm - bNorm;
        return VIT_CARD_CATALOG[a[0]].name.localeCompare(VIT_CARD_CATALOG[b[0]].name, 'vi');
      });
      const menu = new StringSelectMenuBuilder()
        .setCustomId(buildVitId('favor_give', state.matchId))
        .setPlaceholder(`Chọn 1 lá trên tay để nộp cho ${receiver?.name ?? 'đối thủ'}...`)
        .addOptions(
          grouped.slice(0, 25).map(([cid, qty]) => {
            const meta = VIT_CARD_CATALOG[cid];
            return new StringSelectMenuOptionBuilder()
              .setLabel(`${meta.name}${qty > 1 ? ` (×${qty})` : ''}`)
              .setValue(cid)
              .setDescription(meta.description.slice(0, 98));
          })
        );
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(audioBtn()));
    } else {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(buildVitId('noop', state.matchId))
            .setLabel(`Đang chờ ${victim?.name ?? '?'} nộp 1 lá cho ${receiver?.name ?? '?'}...`.slice(0, 80))
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true),
          audioBtn()
        )
      );
    }
  } else if (state.pendingAlter) {
    const actor = state.players[state.pendingAlter.seat];
    if (state.pendingAlter.seat === viewerSeat && !lockControls) {
      const top = state.pendingAlter.topCards;
      lines.push('> **Xếp 3 Lá:** Chọn thứ tự mới từ ĐỈNH xuống (lá đầu sẽ bị rút kế tiếp!):');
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
                `Đỉnh: ${VIT_CARD_CATALOG[top[perm[0]]].name} · Thứ 2: ${VIT_CARD_CATALOG[top[perm[1]]].name}`.slice(0, 98)
              );
          })
        );
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(audioBtn()));
    } else {
      rows.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(buildVitId('noop', state.matchId))
            .setLabel(`Đang chờ ${actor?.name ?? '?'} xếp lại 3 lá đỉnh...`.slice(0, 80))
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(true),
          audioBtn()
        )
      );
    }
  } else if (!player?.alive) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('noop', state.matchId))
          .setLabel('Bạn đã nổ · Đang xem trực tiếp')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        audioBtn()
      )
    );
  } else if (isMyTurn && !lockControls && uiMode.kind !== 'main') {
    // Inline sub-pickers (Target / Combo / Pair / Triple / Triple Call / Five) inside the SAME 1 screen!
    const backRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(buildVitId('ui_back', state.matchId))
        .setLabel('← Quay Lại')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(buildVitId('draw', state.matchId))
        .setLabel(`Rút Bài (${state.deck.length} lá · ${prob.percent}%)`)
        .setStyle(ButtonStyle.Success),
      audioBtn()
    );

    if (uiMode.kind === 'target') {
      const meta = VIT_CARD_CATALOG[uiMode.cardId];
      const aliveOpps = getAlivePlayers(state).filter(
        (p) => p.seat !== viewerSeat && (uiMode.cardId !== 'xin_deu' || p.hand.length > 0)
      );
      if (aliveOpps.length > 0) {
        lines.push(`> **Chọn mục tiêu để tung ${meta.name}:**`);
        const menu = new StringSelectMenuBuilder()
          .setCustomId(buildVitId('play_target', state.matchId, uiMode.cardId))
          .setPlaceholder(`Chọn đối thủ để tung ${meta.name}...`)
          .addOptions(
            aliveOpps.map((p) => {
              const opt = new StringSelectMenuOptionBuilder()
                .setLabel(`${p.name} (${p.hand.length} lá)`)
                .setValue(String(p.seat));
              const flags = [
                p.taxedBySeat !== undefined ? 'Đang bị Đóng Thuế' : null,
                p.blinded ? 'Đang bị Mù' : null,
              ]
                .filter(Boolean)
                .join(' · ');
              if (flags) opt.setDescription(flags);
              return opt;
            })
          );
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      }
      rows.push(backRow);
    } else if (uiMode.kind === 'combo_pick') {
      const options = getAvailableComboOptions(state, viewerSeat);
      if (options.length > 0) {
        lines.push('> **Ghép Combo:** Đôi = cướp mù · Ba = gọi tên đòi lá · Ngũ Sắc = nhặt chồng bỏ.');
        const menu = new StringSelectMenuBuilder()
          .setCustomId(buildVitId('combo_pick', state.matchId))
          .setPlaceholder('Chọn Combo muốn tung...')
          .addOptions(options);
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      }
      rows.push(backRow);
    } else if (uiMode.kind === 'combo_pair_target') {
      const aliveOpps = getAlivePlayers(state).filter(
        (p) => p.seat !== viewerSeat && p.hand.length > 0
      );
      if (aliveOpps.length > 0) {
        lines.push(
          `> **Combo Đôi (2× ${VIT_CARD_CATALOG[uiMode.cardId].name}):** Chọn đối thủ để cướp mù 1 lá:`
        );
        const menu = new StringSelectMenuBuilder()
          .setCustomId(buildVitId('combo_pair_target', state.matchId, uiMode.cardId))
          .setPlaceholder('Chọn đối thủ để cướp mù 1 lá...')
          .addOptions(
            aliveOpps.map((p) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(`${p.name} (${p.hand.length} lá)`)
                .setValue(String(p.seat))
            )
          );
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      }
      rows.push(backRow);
    } else if (uiMode.kind === 'combo_triple_target') {
      const aliveOpps = getAlivePlayers(state).filter(
        (p) => p.seat !== viewerSeat && p.hand.length > 0
      );
      if (aliveOpps.length > 0) {
        lines.push(
          `> **Combo Ba (3× ${VIT_CARD_CATALOG[uiMode.cardId].name}):** Chọn đối thủ muốn đòi bài:`
        );
        const menu = new StringSelectMenuBuilder()
          .setCustomId(buildVitId('combo_triple_target', state.matchId, uiMode.cardId))
          .setPlaceholder('Chọn đối thủ để đòi bài...')
          .addOptions(
            aliveOpps.map((p) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(`${p.name} (${p.hand.length} lá)`)
                .setValue(String(p.seat))
            )
          );
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      }
      rows.push(backRow);
    } else if (uiMode.kind === 'combo_triple_call') {
      const callables = (Object.keys(VIT_CARD_CATALOG) as VitCardId[]).filter(
        (id) => id !== 'vit_no' && id !== 'vit_den' && (state.enableExpansion || !VIT_CARD_CATALOG[id].expansion)
      );
      const targetName = state.players[uiMode.targetSeat]?.name ?? 'đối thủ';
      lines.push(`> **Combo Ba:** Gọi tên lá bài bắt **${targetName}** phải nộp:`);
      const menu = new StringSelectMenuBuilder()
        .setCustomId(
          buildVitId('combo_triple_call', state.matchId, `${uiMode.cardId}|${uiMode.targetSeat}`)
        )
        .setPlaceholder('Gọi tên lá bài bắt họ nộp...')
        .addOptions(
          callables.slice(0, 25).map((cid) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(VIT_CARD_CATALOG[cid].name)
              .setValue(cid)
          )
        );
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      rows.push(backRow);
    } else if (uiMode.kind === 'combo_five_pick') {
      const salvageable = Array.from(
        new Set(state.discardPile.filter((c) => c !== 'vit_no' && c !== 'vit_den'))
      );
      if (salvageable.length > 0) {
        lines.push('> **Combo Ngũ Sắc:** Chọn 1 lá từ chồng bài bỏ để nhặt lên tay:');
        const menu = new StringSelectMenuBuilder()
          .setCustomId(buildVitId('combo_five_pick', state.matchId))
          .setPlaceholder('Chọn lá bài muốn nhặt từ chồng bỏ...')
          .addOptions(
            salvageable.slice(0, 25).map((cid) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(VIT_CARD_CATALOG[cid].name)
                .setValue(cid)
                .setDescription(VIT_CARD_CATALOG[cid].description.slice(0, 98))
            )
          );
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu));
      }
      rows.push(backRow);
    }
  } else if (isMyTurn && !lockControls) {
    // Active player's main turn controls: Row 1 = Action Buttons, Row 2 = Play Card SelectMenu!
    const comboOptions = getAvailableComboOptions(state, viewerSeat);
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('draw', state.matchId))
          .setLabel(`Rút Bài (${state.deck.length} lá · ${prob.percent}%)`)
          .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
          .setCustomId(buildVitId('combo', state.matchId))
          .setLabel('Ghép Combo')
          .setStyle(comboOptions.length > 0 ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(player.blinded || comboOptions.length === 0),
        audioBtn(),
        new ButtonBuilder()
          .setCustomId(buildVitId('forfeit', state.matchId))
          .setLabel('Rút Lui')
          .setStyle(ButtonStyle.Secondary)
      )
    );

    if (player.blinded && player.hand.length > 0) {
      const blindMenu = new StringSelectMenuBuilder()
        .setCustomId(buildVitId('play_blind', state.matchId))
        .setPlaceholder('Đang bị Mù! Chọn bừa 1 vị trí lá để đánh mù...')
        .addOptions(
          player.hand.slice(0, 25).map((_, idx) =>
            new StringSelectMenuOptionBuilder()
              .setLabel(`Đánh mù vị trí #${idx + 1}`)
              .setValue(String(idx))
              .setDescription('Đánh mù lá bài này')
          )
        );
      rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(blindMenu));
    } else {
      const counts = new Map<VitCardId, number>();
      for (const c of player.hand) counts.set(c, (counts.get(c) ?? 0) + 1);
      const playableIds = Array.from(counts.keys())
        .filter((id) => VIT_CARD_CATALOG[id].playableDirectly)
        .sort((a, b) => VIT_CARD_CATALOG[a].name.localeCompare(VIT_CARD_CATALOG[b].name, 'vi'));
      if (playableIds.length > 0) {
        const playMenu = new StringSelectMenuBuilder()
          .setCustomId(buildVitId('play_card', state.matchId))
          .setPlaceholder('Chọn Bài Chức Năng để đánh ngay...')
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
        rows.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(playMenu));
      }
    }
  } else {
    // Waiting for opponent / bot OR playing animation
    const waitLabel = lockControls
      ? 'Đang chạy hoạt ảnh...'
      : `Đang chờ lượt ${active?.name ?? '...'}...`;
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildVitId('noop', state.matchId))
          .setLabel(waitLabel.slice(0, 80))
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
        audioBtn(),
        new ButtonBuilder()
          .setCustomId(buildVitId('forfeit', state.matchId))
          .setLabel('Rút Lui')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(lockControls)
      )
    );
  }

  return {
    content: lines.join('\n'),
    embeds: [],
    files: [file],
    components: rows,
    attachments: [],
  };
}

/**
 * Builds the ephemeral Private Hand view (pixel card strip PNG + direct play select menu!).
 * Kept for backwards compatibility / fallback.
 */
export function buildVitPrivateHandPayload(
  state: VitNoState,
  seat: number,
  opts?: { privateNotice?: string }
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
              .setLabel(`Đánh mù vị trí #${idx + 1}`)
              .setValue(String(idx))
              .setDescription('Đánh mù lá bài này')
          )
        );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(blindMenu));
    }
    return {
      content: [
        opts?.privateNotice ? `> ${opts.privateNotice}` : null,
        `### BÀI CỦA BẠN — ĐANG BỊ MÙ TẠM THỜI!`,
        `Bạn đang giữ **${player.hand.length} lá** nhưng bị bịt mắt nên không thấy tên bài. Hãy **Rút Bài** an toàn để hết mù hoặc đánh mù 1 lá bên dưới.`,
      ]
        .filter(Boolean)
        .join('\n'),
      embeds: [],
      files: [file],
      components,
      attachments: [],
    };
  }

  const counts = new Map<VitCardId, number>();
  for (const c of player.hand) counts.set(c, (counts.get(c) ?? 0) + 1);

  const playableIds = Array.from(counts.keys())
    .filter((id) => VIT_CARD_CATALOG[id].playableDirectly)
    .sort((a, b) => VIT_CARD_CATALOG[a].name.localeCompare(VIT_CARD_CATALOG[b].name, 'vi'));

  if (isMyTurn && playableIds.length > 0) {
    const playMenu = new StringSelectMenuBuilder()
      .setCustomId(buildVitId('play_card', state.matchId))
      .setPlaceholder('Chọn Bài Chức Năng để đánh ngay...')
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

  const actionList: string[] = [];
  const normalList: string[] = [];
  const sortedEntries = Array.from(counts.entries()).sort((a, b) =>
    VIT_CARD_CATALOG[a[0]].name.localeCompare(VIT_CARD_CATALOG[b[0]].name, 'vi')
  );
  for (const [id, qty] of sortedEntries) {
    const meta = VIT_CARD_CATALOG[id];
    const entry = `**${meta.name}**${qty > 1 ? ` ×${qty}` : ''}`;
    if (meta.category === 'combo') normalList.push(entry);
    else actionList.push(entry);
  }

  return {
    content: [
      opts?.privateNotice ? `> ${opts.privateNotice}` : null,
      `### BÀI CỦA ${player.name.toUpperCase()} (${player.hand.length} lá)`,
      actionList.length > 0 ? `**Chức Năng:** ${actionList.join(' · ')}` : null,
      normalList.length > 0 ? `**Bài Thường:** ${normalList.join(' · ')}` : null,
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
 * Ephemeral private intel card payload (kept for fallback compatibility).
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
    content: [`### ${intel.title}`, intel.summary].join('\n'),
    embeds: [],
    files,
    attachments: [],
  };
}

export function buildVitRulesEmbed(): EmbedBuilder {
  const all = Object.values(VIT_CARD_CATALOG) as Array<(typeof VIT_CARD_CATALOG)[VitCardId]>;
  const normalNames = all
    .filter((c) => c.category === 'combo')
    .map((c) => c.name)
    .join(', ');
  const baseActionLines = all
    .filter((c) => !c.expansion && c.category !== 'combo')
    .map((c) => `• **${c.name}** — ${c.description}`);
  const expActionLines = all
    .filter((c) => c.expansion)
    .map((c) => `• **${c.name}** — ${c.description}`);

  return new EmbedBuilder()
    .setColor(0xffd43e)
    .setTitle('LUẬT CHƠI VỊT NỔ — BAOSHOT')
    .setDescription(
      [
        'Chơi 2–6 người. Đến lượt có thể đánh bài rồi **Rút 1 Lá** để kết thúc lượt. Bốc trúng **Vịt Nổ** mà hết **Dập Ngòi** là thua — sống cuối cùng thắng!',
        '',
        `**Bài Thường (nền kem — chỉ dùng trong mục Ghép Combo):** ${normalNames}`,
        '-# Trong mục **Ghép Combo**: Đôi = cướp mù 1 lá · Ba = gọi tên đòi lá · 5 lá khác loại = nhặt chồng bỏ.',
        '',
        '**Bài Chức Năng & Bom (Cơ Bản):**',
        ...baseActionLines,
        '',
        '**Gói Mở Rộng (bật/tắt ở sảnh):**',
        ...expActionLines,
      ].join('\n')
    );
}
