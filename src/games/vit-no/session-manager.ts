import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
  type StringSelectMenuInteraction,
  type VoiceBasedChannel,
} from 'discord.js';
import type { EconomyStore } from '../../game/economy';
import { DEFAULT_AVATAR_SPRITE, isValidAvatarSprite } from '../../game/types';
import type { VoiceSfxManager } from '../../bot/voice-sfx';
import {
  NIN_WINDOW_MS,
  addBotToVitNoLobby,
  buildDealIntroResult,
  createVitNoMatch,
  decideVitNoBotAction,
  drawCardFromDeck,
  forfeitVitNoPlayer,
  getAlivePlayers,
  getPlayerSeatByUserId,
  joinOrReadyVitNoPlayer,
  leaveVitNoLobby,
  pickLeastValuableCardIndex,
  playActionCard,
  playBlindCardSlot,
  playCombo,
  playNinCounter,
  pullLastChanceTrigger,
  reinsertPendingBomb,
  resolveNinWindow,
  startVitNoMatch,
  submitAlterOrder,
  submitFavorCard,
} from './engine';
import {
  buildVitAlterPickerPayload,
  buildVitBoardPayload,
  buildVitComboMenuPayload,
  buildVitDefusePlacePayload,
  buildVitFavorPickerPayload,
  buildVitId,
  buildVitPrivateHandPayload,
  buildVitPrivateIntelPayload,
  buildVitRulesEmbed,
  buildVitTargetSelectPayload,
  parseVitId,
} from './payload';
import {
  VIT_CARD_CATALOG,
  type VitActionResult,
  type VitAudioMode,
  type VitCardId,
  type VitNoState,
  type VitPrivateIntel,
} from './types';

type RepliableVitInteraction =
  | ChatInputCommandInteraction
  | ButtonInteraction
  | StringSelectMenuInteraction;

interface SavedUserInteraction {
  interaction: RepliableVitInteraction;
  savedAt: number;
}

interface TrackedEphemeralMsg {
  interaction: RepliableVitInteraction;
  messageId: string;
}

interface VitSession {
  state: VitNoState;
  boardMessage?: Message;
  currentMediaIsGif: boolean;
  /** Strictly serializes all mutating actions so Bot/human NEVER interrupts an active GIF or TTS! */
  actionChain: Promise<void>;
  ninTimer?: NodeJS.Timeout;
  afkTimer?: NodeJS.Timeout;
  botTimer?: NodeJS.Timeout;
  busy: boolean;
  /** Counts Nín! clicks queued while GIF+TTS are playing so ninTimer never expires prematurely */
  queuedNinRequests: number;
  latestIntelByUser: Map<string, VitPrivateIntel>;
  /** Latest Discord interaction per user (valid ~15 min) for auto-sending private hands, Soi 3 Lá, steal notices & prompts */
  lastInteractionByUser: Map<string, SavedUserInteraction>;
  /** Tracks each user's latest ephemeral hand message so we collapse/replace it cleanly below the refreshed board */
  privateHandMsgByUser: Map<string, TrackedEphemeralMsg>;
}

const SESSION_IDLE_TTL_MS = 20 * 60 * 1000;
const INTERACTION_TOKEN_TTL_MS = 14 * 60 * 1000;
const AFK_PROMPT_MS = 90_000;
const GIF_SETTLE_BUFFER_MS = 280;
const MAX_AUDIO_LOCK_WAIT_MS = 9000;

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref();
  });
}

function computeClientGifLeadMs(media?: { isAnimated: boolean; buffer: Buffer }): number {
  if (!media?.isAnimated) return 0;
  return Math.min(550, Math.max(220, Math.round(media.buffer.length / 420)));
}

function getVoiceChannel(
  member: ChatInputCommandInteraction['member'] | ButtonInteraction['member'] | StringSelectMenuInteraction['member']
): VoiceBasedChannel | null {
  if (member instanceof GuildMember) {
    return member.voice.channel ?? null;
  }
  return null;
}

function getDisplayName(
  member: ChatInputCommandInteraction['member'] | ButtonInteraction['member'] | StringSelectMenuInteraction['member'],
  fallback: string
): string {
  if (member && 'displayName' in member && typeof member.displayName === 'string') {
    return member.displayName;
  }
  return fallback;
}

export class VitNoSessionManager {
  private readonly byChannel = new Map<string, VitSession>();
  private readonly byMatchId = new Map<string, VitSession>();
  private gcTimer?: NodeJS.Timeout;

  constructor(
    private readonly economy: EconomyStore,
    private readonly voice: VoiceSfxManager,
    private readonly openSharedProfile?: (
      interaction: ButtonInteraction,
      targetMatchId?: string
    ) => Promise<void>
  ) {}

  startGc(): void {
    if (this.gcTimer) return;
    this.gcTimer = setInterval(() => {
      const now = Date.now();
      for (const [channelId, session] of this.byChannel.entries()) {
        if (now - session.state.updatedAt > SESSION_IDLE_TTL_MS) {
          this.deleteSession(channelId);
        }
      }
    }, 60_000);
    this.gcTimer.unref();
  }

  stopGc(): void {
    if (this.gcTimer) {
      clearInterval(this.gcTimer);
      this.gcTimer = undefined;
    }
    for (const channelId of Array.from(this.byChannel.keys())) {
      this.deleteSession(channelId);
    }
  }

  hasSessionInChannel(channelId: string): boolean {
    return this.byChannel.has(channelId);
  }

  private clearSessionTimers(session: VitSession): void {
    if (session.ninTimer) {
      clearTimeout(session.ninTimer);
      session.ninTimer = undefined;
    }
    if (session.afkTimer) {
      clearTimeout(session.afkTimer);
      session.afkTimer = undefined;
    }
    if (session.botTimer) {
      clearTimeout(session.botTimer);
      session.botTimer = undefined;
    }
  }

  deleteSession(channelId: string): void {
    const session = this.byChannel.get(channelId);
    if (!session) return;
    this.clearSessionTimers(session);
    this.byChannel.delete(channelId);
    this.byMatchId.delete(session.state.matchId);
  }

  private getProfile(guildId: string | undefined, userId: string, fallbackName: string) {
    const saved = this.economy.getProfile(guildId, userId);
    const tier = this.economy.getPlayerTier(guildId, userId, fallbackName);
    if (saved?.isSetup) {
      return {
        name: saved.name,
        avatarSprite: isValidAvatarSprite(saved.avatarSprite)
          ? saved.avatarSprite
          : DEFAULT_AVATAR_SPRITE,
        rankTierId: tier.id,
      };
    }
    return {
      name: fallbackName.trim().slice(0, 18) || 'Người Chơi',
      avatarSprite: DEFAULT_AVATAR_SPRITE,
      rankTierId: tier.id,
    };
  }

  private getAudioMode(guildId?: string): VitAudioMode {
    return this.voice.getAudioMode(guildId);
  }

  /**
   * Queues a turn/action strictly behind any currently playing GIF or TTS narration so
   * neither Bot Vịt nor rapid button clicks EVER cut off animations or voice lines!
   */
  private enqueueAction(session: VitSession, task: () => Promise<void>): Promise<void> {
    const run = async () => {
      if (!this.byMatchId.has(session.state.matchId)) return;
      session.busy = true;
      try {
        await task();
      } catch (err) {
        console.warn('[vit-no] Queued action error:', err);
      } finally {
        session.busy = false;
      }
    };
    const next = session.actionChain.then(run, run);
    session.actionChain = next.catch(() => {});
    return next;
  }

  /**
   * Waits until BOTH the full play-once GIF finishes on Discord clients AND all queued SFX + TTS
   * narration finish playing in Voice Channel!
   */
  private async waitForGifAndVoice(
    state: VitNoState,
    media?: { isAnimated: boolean; durationMs: number; buffer: Buffer },
    hasAudio?: boolean
  ): Promise<void> {
    const leadMs = computeClientGifLeadMs(media);
    const minGifWait =
      media?.isAnimated && media.durationMs > 0
        ? media.durationMs + leadMs + GIF_SETTLE_BUFFER_MS
        : hasAudio
          ? 450
          : 0;
    const maxAudioWait = Math.max(MAX_AUDIO_LOCK_WAIT_MS, minGifWait + 3500);
    await Promise.all([
      sleep(minGifWait),
      hasAudio ? this.voice.waitUntilQuiet(state.guildId, maxAudioWait) : Promise.resolve(),
    ]);
  }

  private rememberUserInteraction(
    session: VitSession,
    userId: string,
    interaction: RepliableVitInteraction
  ): void {
    session.lastInteractionByUser.set(userId, { interaction, savedAt: Date.now() });
  }

  private getFreshUserInteraction(
    session: VitSession,
    userId: string
  ): RepliableVitInteraction | undefined {
    const entry = session.lastInteractionByUser.get(userId);
    if (!entry) return undefined;
    if (Date.now() - entry.savedAt > INTERACTION_TOKEN_TTL_MS) {
      session.lastInteractionByUser.delete(userId);
      return undefined;
    }
    return entry.interaction;
  }

  private clearAfkTimer(session: VitSession): void {
    if (session.afkTimer) {
      clearTimeout(session.afkTimer);
      session.afkTimer = undefined;
    }
  }

  private refreshAfkTimer(session: VitSession): void {
    this.clearAfkTimer(session);
    const { state } = session;
    if (
      state.phase !== 'playing' ||
      (!state.pendingDefuse &&
        !state.pendingFavor &&
        !state.pendingAlter &&
        !state.pendingLastChance)
    ) {
      return;
    }
    session.afkTimer = setTimeout(() => {
      session.afkTimer = undefined;
      void this.enqueueAction(session, async () => {
        await this.onPromptAfkTimeout(session);
      });
    }, AFK_PROMPT_MS);
    session.afkTimer.unref();
  }

  private async collapseOldPrivateHand(session: VitSession, userId: string): Promise<void> {
    const prev = session.privateHandMsgByUser.get(userId);
    if (!prev) return;
    session.privateHandMsgByUser.delete(userId);
    try {
      await prev.interaction.webhook.deleteMessage(prev.messageId);
    } catch {
      await prev.interaction.webhook
        .editMessage(prev.messageId, {
          content: '-# *(Bộ bài cũ đã được cập nhật mới ngay dưới bàn chơi)*',
          embeds: [],
          files: [],
          components: [],
          attachments: [],
        })
        .catch(() => {});
    }
  }

  /**
   * Sends a fresh ephemeral Private Hand (grouped cards + direct play box) positioned RIGHT BELOW
   * the latest Board message so the player never has to click "Xem / Đánh Bài" every turn!
   */
  private async refreshPrivateHandBelowBoard(
    session: VitSession,
    userId: string,
    privateNotice?: string
  ): Promise<boolean> {
    const { state } = session;
    if (state.phase !== 'playing') return false;
    const seat = getPlayerSeatByUserId(state, userId);
    if (seat === null) return false;
    const player = state.players[seat];
    if (!player || !player.alive || player.isBot) return false;

    const saved = this.getFreshUserInteraction(session, userId);
    if (!saved) return false;

    await this.collapseOldPrivateHand(session, userId);

    const payload = buildVitPrivateHandPayload(state, seat, { privateNotice });
    try {
      const sent = await saved.followUp({
        ...payload,
        flags: MessageFlags.Ephemeral,
      });
      if (sent && 'id' in sent && typeof sent.id === 'string') {
        session.privateHandMsgByUser.set(userId, { interaction: saved, messageId: sent.id });
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Auto-delivers a standalone private card preview (e.g. Soi 3 Lá) ephemerally without requiring a button click.
   */
  private async deliverPrivateIntelAuto(
    session: VitSession,
    intel: VitPrivateIntel
  ): Promise<boolean> {
    const recipient = session.state.players.find((p) => p.id === intel.recipientId);
    if (!recipient || recipient.isBot) return true;

    const saved = this.getFreshUserInteraction(session, intel.recipientId);
    if (!saved) {
      session.latestIntelByUser.set(intel.recipientId, intel);
      return false;
    }
    try {
      await saved.followUp({
        ...buildVitPrivateIntelPayload(intel),
        flags: MessageFlags.Ephemeral,
      });
      session.latestIntelByUser.delete(intel.recipientId);
      return true;
    } catch {
      session.latestIntelByUser.set(intel.recipientId, intel);
      return false;
    }
  }

  /**
   * Auto-pushes interactive private prompts (Giấu Vịt, Nộp 1 Lá Xin Đểu, Xếp 3 Lá) directly below the board!
   */
  private async deliverPendingPromptAuto(session: VitSession): Promise<void> {
    const { state } = session;
    if (state.pendingDefuse) {
      const actor = state.players[state.pendingDefuse.seat];
      if (actor && !actor.isBot) {
        const saved = this.getFreshUserInteraction(session, actor.id);
        if (saved) {
          await saved
            .followUp({ ...buildVitDefusePlacePayload(state), flags: MessageFlags.Ephemeral })
            .catch(() => {});
        }
      }
      return;
    }
    if (state.pendingFavor) {
      const victim = state.players[state.pendingFavor.fromSeat];
      if (victim && !victim.isBot) {
        const saved = this.getFreshUserInteraction(session, victim.id);
        if (saved) {
          await saved
            .followUp({
              ...buildVitFavorPickerPayload(state, state.pendingFavor.fromSeat),
              flags: MessageFlags.Ephemeral,
            })
            .catch(() => {});
        }
      }
      return;
    }
    if (state.pendingAlter) {
      const actor = state.players[state.pendingAlter.seat];
      if (actor && !actor.isBot) {
        const saved = this.getFreshUserInteraction(session, actor.id);
        if (saved) {
          await saved
            .followUp({ ...buildVitAlterPickerPayload(state), flags: MessageFlags.Ephemeral })
            .catch(() => {});
        }
      }
    }
  }

  /**
   * Updates the single board message with ZERO GIF replay:
   * Whenever the new frame OR the currently displayed message is an animated GIF,
   * sends a brand-new message and immediately deletes the old one so Discord NEVER
   * replays the previous GIF before playing the new one!
   */
  private async syncBoardMessage(
    session: VitSession,
    opts?: { forceStatic?: boolean; lockControls?: boolean }
  ): Promise<ReturnType<typeof buildVitBoardPayload>['media'] | undefined> {
    if (!session.boardMessage) return undefined;
    const guildId = session.state.guildId;
    const { payload, media } = buildVitBoardPayload(session.state, {
      audioMode: this.getAudioMode(guildId),
      voiceChannelName: this.voice.getConnectedChannelName(guildId),
      forceStatic: opts?.forceStatic,
      hasPendingIntel: session.latestIntelByUser.size > 0,
      lockControls: opts?.lockControls,
    });

    const oldMsg = session.boardMessage;
    const mustReplace = media.isAnimated || session.currentMediaIsGif;

    if (mustReplace) {
      const ch = oldMsg.channel;
      if (ch && ch.isSendable()) {
        try {
          const newMsg = await ch.send({
            content: payload.content,
            embeds: payload.embeds,
            files: payload.files,
            components: payload.components,
          });
          session.boardMessage = newMsg;
          session.state.messageId = newMsg.id;
          session.currentMediaIsGif = media.isAnimated;
          void oldMsg.delete().catch(() => {});
          return media;
        } catch (err) {
          console.warn('[vit-no] channel.send replace fallback to edit:', err);
        }
      }
    }

    try {
      await oldMsg.edit(payload);
      session.currentMediaIsGif = media.isAnimated;
    } catch (err) {
      console.warn('[vit-no] Failed editing board message:', err);
    }
    return media;
  }

  /**
   * Opens a fresh Vịt Nổ lobby in the caller's channel (called from `/vitno choi` OR `/play` Hub!).
   */
  async openLobby(
    interaction: ChatInputCommandInteraction | ButtonInteraction,
    opts?: {
      maxPlayers?: number;
      enableExpansion?: boolean;
      enableLastChance?: boolean;
      enablePenalty?: boolean;
    }
  ): Promise<void> {
    const channelId = interaction.channelId;
    if (this.byChannel.has(channelId)) {
      const replyOpts = {
        content:
          'Kênh này đang có sẵn một bàn **Vịt Nổ** đang mở. Hãy chơi tiếp hoặc dùng `/vitno dong` để đóng bàn cũ trước.',
        flags: MessageFlags.Ephemeral,
      } as const;
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(replyOpts);
      } else {
        await interaction.reply(replyOpts);
      }
      return;
    }

    const guildId = interaction.guildId ?? undefined;
    const fallbackName = getDisplayName(interaction.member, interaction.user.username);
    const profile = this.getProfile(guildId, interaction.user.id, fallbackName);

    // Auto-join voice if host is already inside a voice channel (default to 'sfx_tts' with full voice!)
    const voiceCh = getVoiceChannel(interaction.member);
    if (voiceCh && !this.voice.isConnected(guildId)) {
      const joined = await this.voice.joinChannel(voiceCh);
      if (joined.ok) {
        this.voice.setAudioMode(guildId, 'sfx_tts');
      }
    }

    const matchId = crypto.randomBytes(4).toString('hex');
    const state = createVitNoMatch({
      matchId,
      channelId,
      guildId,
      hostId: interaction.user.id,
      hostName: profile.name,
      hostAvatarSprite: profile.avatarSprite,
      hostRankTierId: profile.rankTierId,
      maxPlayers: opts?.maxPlayers ?? 4,
      enableExpansion: opts?.enableExpansion ?? false,
      enableLastChance: opts?.enableLastChance ?? true,
      enablePenalty: opts?.enablePenalty ?? true,
    });

    const { payload, media } = buildVitBoardPayload(state, {
      audioMode: this.getAudioMode(guildId),
      voiceChannelName: this.voice.getConnectedChannelName(guildId),
    });

    const session: VitSession = {
      state,
      currentMediaIsGif: media.isAnimated,
      actionChain: Promise.resolve(),
      busy: false,
      queuedNinRequests: 0,
      latestIntelByUser: new Map(),
      lastInteractionByUser: new Map(),
      privateHandMsgByUser: new Map(),
    };
    this.rememberUserInteraction(session, interaction.user.id, interaction);

    let msg: Message;
    if (interaction.isChatInputCommand()) {
      await interaction.deferReply();
      msg = await interaction.editReply(payload);
    } else {
      await interaction.deferReply();
      msg = await interaction.editReply(payload);
    }

    state.messageId = msg.id;
    session.boardMessage = msg;
    this.byChannel.set(channelId, session);
    this.byMatchId.set(matchId, session);
  }

  async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const sub = interaction.options.getSubcommand();
    if (sub === 'luat') {
      await interaction.reply({
        embeds: [buildVitRulesEmbed()],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'dong') {
      const existing = this.byChannel.get(interaction.channelId);
      if (!existing) {
        await interaction.reply({
          content: 'Không có bàn **Vịt Nổ** nào đang mở trong kênh này.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      this.deleteSession(interaction.channelId);
      await interaction.reply({
        content: 'Đã đóng bàn **Vịt Nổ** trong kênh này và dọn sạch bộ nhớ/bộ đếm giờ.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'voice') {
      const modeOpt = interaction.options.getString('che_do') as VitAudioMode | null;
      await this.handleAudioModeChange(interaction, modeOpt ?? undefined);
      return;
    }

    // sub === 'choi'
    const maxPlayers = interaction.options.getInteger('so_nguoi') ?? 4;
    const enableExpansion = interaction.options.getBoolean('goi_mo_rong') ?? false;
    const enableLastChance = interaction.options.getBoolean('bop_co') ?? true;
    const enablePenalty = interaction.options.getBoolean('hinh_phat') ?? true;

    await this.openLobby(interaction, {
      maxPlayers,
      enableExpansion,
      enableLastChance,
      enablePenalty,
    });
  }

  private async handleAudioModeChange(
    interaction: ChatInputCommandInteraction | ButtonInteraction,
    explicitMode?: VitAudioMode
  ): Promise<void> {
    const guildId = interaction.guildId ?? undefined;
    if (!guildId) {
      await interaction.reply({
        content: 'Tính năng âm thanh kênh thoại chỉ dùng được trong máy chủ Discord.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const current = this.getAudioMode(guildId);
    const nextMode: VitAudioMode =
      explicitMode ??
      (current === 'off' ? 'sfx' : current === 'sfx' ? 'sfx_tts' : 'off');

    if (nextMode === 'off') {
      this.voice.setAudioMode(guildId, 'off');
      if (interaction.isChatInputCommand()) {
        await interaction.reply({
          content: 'Đã **Tắt** âm thanh & thoát kênh thoại.',
          flags: MessageFlags.Ephemeral,
        });
      }
      return;
    }

    if (!this.voice.isConnected(guildId)) {
      const vc = getVoiceChannel(interaction.member);
      if (!vc) {
        await interaction.reply({
          content: 'Hãy vào một kênh thoại trước rồi bật chế độ **Chỉ SFX** hoặc **SFX + TTS**.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const joined = await this.voice.joinChannel(vc);
      if (!joined.ok) {
        await interaction.reply({
          content: joined.error ?? 'Bot không thể vào kênh thoại.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    this.voice.setAudioMode(guildId, nextMode);
    if (interaction.isChatInputCommand()) {
      const label = nextMode === 'sfx' ? 'Chỉ SFX (không đọc TTS)' : 'SFX + Giọng Đọc TTS';
      await interaction.reply({
        content: `Đã chuyển âm thanh sang chế độ **${label}**.`,
        flags: MessageFlags.Ephemeral,
      });
    }
  }

  /**
   * Handles all `vn:*` Button and SelectMenu interactions cleanly!
   */
  async handleComponentInteraction(
    interaction: ButtonInteraction | StringSelectMenuInteraction
  ): Promise<boolean> {
    const parsed = parseVitId(interaction.customId);
    if (!parsed) return false;

    const session = this.byMatchId.get(parsed.matchId);
    if (!session) {
      await interaction.reply({
        content: 'Bàn **Vịt Nổ** này đã kết thúc hoặc hết hạn. Hãy dùng `/vitno choi` hoặc `/play` để mở bàn mới.',
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }

    const { state } = session;
    const guildId = state.guildId;
    const userId = interaction.user.id;
    const fallbackName = getDisplayName(interaction.member, interaction.user.username);
    // Keep a fresh interaction token (~15 min TTL) for auto-delivering private hands, Soi 3 Lá & notices!
    this.rememberUserInteraction(session, userId, interaction);

    if (interaction.isButton()) {
      switch (parsed.action) {
        case 'join': {
          const prof = this.getProfile(guildId, userId, fallbackName);
          const res = joinOrReadyVitNoPlayer(state, {
            id: userId,
            name: prof.name,
            avatarSprite: prof.avatarSprite,
            rankTierId: prof.rankTierId,
          });
          if (!res.ok) {
            await interaction.reply({ content: res.error!, flags: MessageFlags.Ephemeral });
            return true;
          }
          await interaction.deferUpdate();
          await this.syncBoardMessage(session);
          return true;
        }

        case 'add_bot': {
          const res = addBotToVitNoLobby(state);
          if (!res.ok) {
            await interaction.reply({ content: res.error!, flags: MessageFlags.Ephemeral });
            return true;
          }
          await interaction.deferUpdate();
          await this.syncBoardMessage(session);
          return true;
        }

        case 'leave': {
          const res = leaveVitNoLobby(state, userId);
          if (!res.ok) {
            await interaction.reply({ content: res.error!, flags: MessageFlags.Ephemeral });
            return true;
          }
          await interaction.deferUpdate();
          await this.syncBoardMessage(session);
          return true;
        }

        case 'profile': {
          if (this.openSharedProfile) {
            await this.openSharedProfile(interaction, 'global');
          } else {
            await interaction.reply({
              content: 'Hãy dùng lệnh `/coquay hoso` để đặt tên hiển thị và chọn 1 trong 16 ảnh đại diện.',
              flags: MessageFlags.Ephemeral,
            });
          }
          return true;
        }

        case 'toggle_exp': {
          if (state.phase !== 'lobby' || state.players[0]?.id !== userId) {
            await interaction.reply({
              content: 'Chỉ chủ bàn mới đổi được cài đặt phòng chờ.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          state.enableExpansion = !state.enableExpansion;
          state.lastVisual.seq += 1;
          await interaction.deferUpdate();
          await this.syncBoardMessage(session);
          return true;
        }

        case 'toggle_lc': {
          if (state.phase !== 'lobby' || state.players[0]?.id !== userId) {
            await interaction.reply({
              content: 'Chỉ chủ bàn mới đổi được cài đặt phòng chờ.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          state.enableLastChance = !state.enableLastChance;
          state.lastVisual.seq += 1;
          await interaction.deferUpdate();
          await this.syncBoardMessage(session);
          return true;
        }

        case 'toggle_pen': {
          if (state.phase !== 'lobby' || state.players[0]?.id !== userId) {
            await interaction.reply({
              content: 'Chỉ chủ bàn mới đổi được cài đặt phòng chờ.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          state.enablePenalty = !state.enablePenalty;
          state.lastVisual.seq += 1;
          await interaction.deferUpdate();
          await this.syncBoardMessage(session);
          return true;
        }

        case 'cycle_audio': {
          const current = this.getAudioMode(guildId);
          const nextMode: VitAudioMode =
            current === 'off' ? 'sfx' : current === 'sfx' ? 'sfx_tts' : 'off';
          if (nextMode !== 'off' && !this.voice.isConnected(guildId)) {
            const vc = getVoiceChannel(interaction.member);
            if (!vc) {
              await interaction.reply({
                content: 'Bạn hãy vào một kênh thoại trước rồi bấm bật âm thanh nhé.',
                flags: MessageFlags.Ephemeral,
              });
              return true;
            }
            const joined = await this.voice.joinChannel(vc);
            if (!joined.ok) {
              await interaction.reply({
                content: joined.error ?? 'Bot không thể vào kênh thoại.',
                flags: MessageFlags.Ephemeral,
              });
              return true;
            }
          }
          this.voice.setAudioMode(guildId, nextMode);
          await interaction.deferUpdate();
          await this.syncBoardMessage(session, {
            forceStatic: state.phase === 'playing',
            lockControls: session.busy,
          });
          return true;
        }

        case 'cancel':
        case 'close': {
          this.deleteSession(state.channelId);
          await interaction.update({
            content: 'Bàn **Vịt Nổ** đã được đóng sạch sẽ.',
            embeds: [],
            files: [],
            components: [],
            attachments: [],
          });
          return true;
        }

        case 'start': {
          if (state.phase !== 'lobby' || state.players.length < 2) {
            await interaction.reply({
              content: 'Cần tối thiểu 2 người chơi (hoặc thêm 1 Vịt Máy) để bắt đầu ván Vịt Nổ.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = startVitNoMatch(state);
            if (res.ok) await this.processActionResult(session, res, { refreshAllHumanHands: true });
          });
          return true;
        }

        case 'rematch': {
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            this.clearSessionTimers(session);
            session.queuedNinRequests = 0;
            state.phase = 'lobby';
            const res = startVitNoMatch(state);
            if (res.ok) await this.processActionResult(session, res, { refreshAllHumanHands: true });
          });
          return true;
        }

        case 'hand': {
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null || !state.players[seat].alive) {
            await interaction.reply({
              content: 'Bạn không ngồi trong bàn này hoặc đã nổ mất rồi.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          await this.collapseOldPrivateHand(session, userId);
          const handPayload = buildVitPrivateHandPayload(state, seat);
          await interaction.reply({ ...handPayload, flags: MessageFlags.Ephemeral });
          const replyMsg = await interaction.fetchReply().catch(() => null);
          if (replyMsg) {
            session.privateHandMsgByUser.set(userId, { interaction, messageId: replyMsg.id });
          }

          const pendingIntel = session.latestIntelByUser.get(userId);
          if (pendingIntel) {
            session.latestIntelByUser.delete(userId);
            await interaction
              .followUp({
                ...buildVitPrivateIntelPayload(pendingIntel),
                flags: MessageFlags.Ephemeral,
              })
              .catch(() => {});
          }
          return true;
        }

        case 'combo': {
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null || seat !== state.currentTurn) {
            await interaction.reply({
              content: 'Chỉ người đang tới lượt mới được ghép Combo.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          if (state.players[seat].blinded) {
            await interaction.reply({
              content: 'Bạn đang bị **Mù Tạm Thời** nên không nhìn thấy bài để ghép Combo!',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          const comboPayload = buildVitComboMenuPayload(state, seat);
          await interaction.reply({ ...comboPayload, flags: MessageFlags.Ephemeral });
          return true;
        }

        case 'draw': {
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null || seat !== state.currentTurn || state.phase !== 'playing') {
            await interaction.reply({ content: 'Chưa tới lượt bạn rút bài.', flags: MessageFlags.Ephemeral });
            return true;
          }
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = drawCardFromDeck(state, userId, false);
            if (!res.ok) return;
            await this.processActionResult(session, res, { refreshHandUserIds: [userId] });
          });
          return true;
        }

        case 'nin': {
          // Validate synchronously so invalid clicks get immediate error,
          // while valid clicks work EVEN DURING active GIF + TTS and execute cleanly right after playback!
          if (state.phase !== 'playing' || !state.ninWindow) {
            await interaction.reply({
              content: 'Hiện không có lá bài nào đang trong cửa sổ chờ Nín!.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null || !state.players[seat].alive) {
            await interaction.reply({
              content: 'Chỉ người chơi còn sống trên bàn mới được thả Nín!.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          if (!state.players[seat].hand.includes('nin')) {
            await interaction.reply({
              content: 'Bạn không có lá **Nín!** nào trên tay để chặn.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }

          if (session.ninTimer) {
            clearTimeout(session.ninTimer);
            session.ninTimer = undefined;
          }
          session.queuedNinRequests += 1;

          if (session.busy) {
            await interaction.reply({
              content:
                'Đã nhận lệnh **NÍN!** — hệ thống sẽ chặn ngay sau khi hoạt ảnh & giọng đọc hiện tại chạy xong!',
              flags: MessageFlags.Ephemeral,
            });
          } else {
            await interaction.deferUpdate();
          }

          void this.enqueueAction(session, async () => {
            session.queuedNinRequests = Math.max(0, session.queuedNinRequests - 1);
            const res = playNinCounter(state, userId);
            if (res.ok) {
              await this.processActionResult(session, res, { refreshHandUserIds: [userId] });
            }
          });
          return true;
        }

        case 'skip_nin': {
          if (!state.ninWindow) {
            await interaction.reply({
              content: 'Lá bài vừa rồi đã chạy xong rồi.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          if (session.ninTimer) {
            clearTimeout(session.ninTimer);
            session.ninTimer = undefined;
          }
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            await this.onNinWindowExpired(session);
          });
          return true;
        }

        case 'open_intel': {
          const pendingIntel = session.latestIntelByUser.get(userId);
          if (!pendingIntel) {
            await interaction.reply({
              content: 'Bạn không có kết quả soi bài bí mật nào chưa xem.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          session.latestIntelByUser.delete(userId);
          await interaction.reply({
            ...buildVitPrivateIntelPayload(pendingIntel),
            flags: MessageFlags.Ephemeral,
          });
          if (!session.busy) {
            await this.syncBoardMessage(session, { forceStatic: true });
          }
          return true;
        }

        case 'last_chance': {
          if (!state.pendingLastChance || state.players[state.pendingLastChance.seat]?.id !== userId) {
            await interaction.reply({
              content: 'Hiện không phải lượt quay Cứu Nguy 1/6 của bạn.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          this.clearAfkTimer(session);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = pullLastChanceTrigger(state, userId);
            if (res.ok) await this.processActionResult(session, res, { refreshHandUserIds: [userId] });
          });
          return true;
        }

        case 'open_defuse': {
          if (!state.pendingDefuse || state.players[state.pendingDefuse.seat]?.id !== userId) {
            await interaction.reply({
              content: 'Chỉ người vừa gỡ Vịt mới được chọn vị trí giấu lại.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          this.refreshAfkTimer(session);
          await interaction.reply({
            ...buildVitDefusePlacePayload(state),
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }

        case 'open_favor': {
          if (!state.pendingFavor || state.players[state.pendingFavor.fromSeat]?.id !== userId) {
            await interaction.reply({
              content: 'Chỉ người bị Xin Đểu mới cần nộp 1 lá bài.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          this.refreshAfkTimer(session);
          await interaction.reply({
            ...buildVitFavorPickerPayload(state, state.pendingFavor.fromSeat),
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }

        case 'open_alter': {
          if (!state.pendingAlter || state.players[state.pendingAlter.seat]?.id !== userId) {
            await interaction.reply({
              content: 'Chỉ người vừa đánh Xếp 3 Lá mới được sắp xếp.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          this.refreshAfkTimer(session);
          await interaction.reply({
            ...buildVitAlterPickerPayload(state),
            flags: MessageFlags.Ephemeral,
          });
          return true;
        }

        case 'forfeit': {
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = forfeitVitNoPlayer(state, userId);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }
      }
    }

    // === SELECT MENU INTERACTIONS ===
    if (interaction.isStringSelectMenu()) {
      const value = interaction.values[0];
      const seat = getPlayerSeatByUserId(state, userId);

      switch (parsed.action) {
        case 'play_card': {
          const cardId = value as VitCardId;
          const meta = VIT_CARD_CATALOG[cardId];
          if (seat === null || seat !== state.currentTurn) {
            await interaction.update({
              content: 'Hiện đã qua lượt của bạn rồi.',
              components: [],
            });
            return true;
          }

          if (meta.requiresTarget) {
            const aliveOpps = getAlivePlayers(state).filter(
              (p) => p.seat !== seat && (cardId !== 'xin_deu' || p.hand.length > 0)
            );
            if (aliveOpps.length === 0) {
              await interaction.update({
                content: 'Không có đối thủ hợp lệ cho lá bài này.',
                components: [],
              });
              return true;
            }
            if (aliveOpps.length > 1) {
              await interaction.update({
                ...buildVitTargetSelectPayload(state, seat, cardId),
                files: [],
                attachments: [],
              });
              return true;
            }
            session.privateHandMsgByUser.delete(userId);
            await interaction.update({
              content: session.busy
                ? `Đã nhận lệnh đánh **${meta.name}** lên **${aliveOpps[0].name}** — sẽ tự chạy ngay sau khi hoạt ảnh/giọng đọc hiện tại xong!`
                : `Đã đánh **${meta.name}** lên **${aliveOpps[0].name}**!`,
              components: [],
              files: [],
              attachments: [],
            });
            void this.enqueueAction(session, async () => {
              const res = playActionCard(state, userId, cardId, aliveOpps[0].seat);
              if (res.ok) await this.processActionResult(session, res);
            });
            return true;
          }

          session.privateHandMsgByUser.delete(userId);
          await interaction.update({
            content: session.busy
              ? `Đã nhận lệnh đánh **${meta.name}** — sẽ tự chạy ngay sau khi hoạt ảnh/giọng đọc hiện tại xong!`
              : `Đã đánh **${meta.name}**!`,
            components: [],
            files: [],
            attachments: [],
          });
          void this.enqueueAction(session, async () => {
            const res = playActionCard(state, userId, cardId);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'play_target': {
          const cardId = parsed.extra as VitCardId;
          const targetSeat = Number(value);
          session.privateHandMsgByUser.delete(userId);
          await interaction.update({
            content: `Đã đánh **${VIT_CARD_CATALOG[cardId].name}** lên **${state.players[targetSeat]?.name}**!`,
            components: [],
          });
          void this.enqueueAction(session, async () => {
            const res = playActionCard(state, userId, cardId, targetSeat);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'play_blind': {
          const slotIdx = Number(value);
          session.privateHandMsgByUser.delete(userId);
          await interaction.update({
            content: `Bạn đã đánh mù lá ở vị trí **#${slotIdx + 1}**! Xem kết quả trên bàn chính.`,
            components: [],
            files: [],
            attachments: [],
          });
          void this.enqueueAction(session, async () => {
            const res = playBlindCardSlot(state, userId, slotIdx);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'defuse_place': {
          this.clearAfkTimer(session);
          const pos = value as 'top' | 'pos2' | 'pos3' | 'pos4' | 'mid' | 'bottom' | 'random';
          await interaction.update({
            content: 'Đã giấu bí mật lá Vịt trở lại xấp bài rút! Không ai biết vị trí bạn vừa chọn.',
            components: [],
          });
          void this.enqueueAction(session, async () => {
            const res = reinsertPendingBomb(state, userId, pos);
            if (res.ok) await this.processActionResult(session, res, { refreshHandUserIds: [userId] });
          });
          return true;
        }

        case 'favor_give': {
          this.clearAfkTimer(session);
          const chosenMeta = VIT_CARD_CATALOG[value as VitCardId];
          await interaction.update({
            content: chosenMeta
              ? `Bạn đã chọn nộp lá **${chosenMeta.name}**!`
              : 'Bạn đã nộp 1 lá bài xong!',
            components: [],
          });
          void this.enqueueAction(session, async () => {
            const pending = state.pendingFavor;
            if (!pending) return;
            const victim = state.players[pending.fromSeat];
            let handIdx = victim ? victim.hand.indexOf(value as VitCardId) : -1;
            if (handIdx === -1) {
              const parsedIdx = Number(value);
              handIdx = Number.isFinite(parsedIdx) ? parsedIdx : 0;
            }
            const res = submitFavorCard(state, userId, handIdx);
            if (res.ok) await this.processActionResult(session, res, { refreshHandUserIds: [userId] });
          });
          return true;
        }

        case 'alter_order': {
          this.clearAfkTimer(session);
          const order = value.split(',').map((s) => Number(s));
          await interaction.update({
            content: 'Đã lưu thứ tự mới cho 3 lá trên đỉnh xấp rút!',
            components: [],
            files: [],
            attachments: [],
          });
          void this.enqueueAction(session, async () => {
            const res = submitAlterOrder(state, userId, order);
            if (res.ok) await this.processActionResult(session, res, { refreshHandUserIds: [userId] });
          });
          return true;
        }

        case 'combo_pick': {
          if (seat === null || seat !== state.currentTurn) {
            await interaction.update({ content: 'Chưa tới lượt bạn.', components: [] });
            return true;
          }
          const [kind, rawCard] = value.split(':');
          const aliveOpps = getAlivePlayers(state).filter(
            (p) => p.seat !== seat && p.hand.length > 0
          );

          if (kind === 'pair') {
            const targetMenu = new StringSelectMenuBuilder()
              .setCustomId(buildVitId('combo_pair_target', state.matchId, rawCard))
              .setPlaceholder('Chọn đối thủ để cướp mù 1 lá...')
              .addOptions(
                aliveOpps.map((p) =>
                  new StringSelectMenuOptionBuilder()
                    .setLabel(`${p.name} (${p.hand.length} lá)`)
                    .setValue(String(p.seat))
                )
              );
            await interaction.update({
              content: `**Combo Đôi (${VIT_CARD_CATALOG[rawCard as VitCardId].name}):** Chọn đối thủ để cướp mù 1 lá:`,
              components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(targetMenu)],
            });
            return true;
          }

          if (kind === 'triple') {
            const targetMenu = new StringSelectMenuBuilder()
              .setCustomId(buildVitId('combo_triple_target', state.matchId, rawCard))
              .setPlaceholder('Bước 1/2: Chọn đối thủ để đòi bài...')
              .addOptions(
                aliveOpps.map((p) =>
                  new StringSelectMenuOptionBuilder()
                    .setLabel(`${p.name} (${p.hand.length} lá)`)
                    .setValue(String(p.seat))
                )
              );
            await interaction.update({
              content: `**Combo Ba (${VIT_CARD_CATALOG[rawCard as VitCardId].name}):** Chọn đối thủ muốn gọi tên lá bài:`,
              components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(targetMenu)],
            });
            return true;
          }

          if (kind === 'five') {
            const salvageable = Array.from(
              new Set(state.discardPile.filter((c) => c !== 'vit_no' && c !== 'vit_den'))
            );
            const pickMenu = new StringSelectMenuBuilder()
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
            await interaction.update({
              content: '**Combo Ngũ Sắc (5 lá khác loại):** Chọn 1 lá từ chồng bài bỏ để lấy lên tay:',
              components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(pickMenu)],
            });
            return true;
          }
          return true;
        }

        case 'combo_pair_target': {
          const cardId = parsed.extra as VitCardId;
          const targetSeat = Number(value);
          await interaction.update({
            content: `Đã tung **Combo Đôi** vào **${state.players[targetSeat]?.name}**!`,
            components: [],
          });
          void this.enqueueAction(session, async () => {
            const res = playCombo(state, userId, { kind: 'pair', cardId, targetSeat });
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'combo_triple_target': {
          const cardId = parsed.extra as VitCardId;
          const targetSeat = Number(value);
          const callables = (Object.keys(VIT_CARD_CATALOG) as VitCardId[]).filter(
            (id) => id !== 'vit_no' && id !== 'vit_den' && (state.enableExpansion || !VIT_CARD_CATALOG[id].expansion)
          );
          const callMenu = new StringSelectMenuBuilder()
            .setCustomId(buildVitId('combo_triple_call', state.matchId, `${cardId}|${targetSeat}`))
            .setPlaceholder('Bước 2/2: Gọi tên lá bài bắt họ nộp...')
            .addOptions(
              callables.slice(0, 25).map((cid) =>
                new StringSelectMenuOptionBuilder()
                  .setLabel(VIT_CARD_CATALOG[cid].name)
                  .setValue(cid)
              )
            );
          await interaction.update({
            content: `Gọi tên lá bài muốn lấy từ **${state.players[targetSeat]?.name}**:`,
            components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(callMenu)],
          });
          return true;
        }

        case 'combo_triple_call': {
          const [cardId, targetStr] = (parsed.extra ?? '').split('|');
          const targetSeat = Number(targetStr);
          const requestedCard = value as VitCardId;
          await interaction.update({
            content: `Đã tung **Combo Ba** đòi lá **${VIT_CARD_CATALOG[requestedCard].name}** của **${state.players[targetSeat]?.name}**!`,
            components: [],
          });
          void this.enqueueAction(session, async () => {
            const res = playCombo(state, userId, {
              kind: 'triple',
              cardId: cardId as VitCardId,
              targetSeat,
              requestedCard,
            });
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'combo_five_pick': {
          if (seat === null) return true;
          const wantedDiscardCard = value as VitCardId;
          const distinct = Array.from(
            new Set(state.players[seat].hand.filter((c) => c !== 'vit_no' && c !== 'vit_den'))
          );
          const chosen5 = distinct.slice(0, 5);
          await interaction.update({
            content: `Đã tung **Ngũ Sắc** nhặt lá **${VIT_CARD_CATALOG[wantedDiscardCard].name}**!`,
            components: [],
          });
          void this.enqueueAction(session, async () => {
            const res = playCombo(state, userId, {
              kind: 'five',
              cards: chosen5,
              wantedDiscardCard,
            });
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }
      }
    }

    return true;
  }

  /**
   * Central post-action orchestrator: syncs board GIF/PNG, plays public-only SFX/TTS,
   * awaits full GIF+TTS playback, manages 10s Nín! timer, auto-delivers Soi 3 Lá / private steal/tax notices
   * & refreshed Private Hands directly below the board, manages 90s AFK safety timer, and runs Bot Vịt turns!
   */
  private async processActionResult(
    session: VitSession,
    res: VitActionResult,
    opts?: { refreshHandUserIds?: string[]; refreshAllHumanHands?: boolean }
  ): Promise<void> {
    const { state } = session;
    const audioMode = this.getAudioMode(state.guildId);
    const hasTts = Boolean(res.publicVoiceText && audioMode === 'sfx_tts');
    const hasAudio = Boolean(
      audioMode !== 'off' &&
        this.voice.isConnected(state.guildId) &&
        (res.sfx || hasTts)
    );

    // 1) Pre-fetch TTS while uploading GIF so voice plays with ZERO gap right after SFX!
    if (hasTts && res.publicVoiceText) {
      this.voice.prefetchTts(state.guildId, res.publicVoiceText);
    }

    // 2) Send fresh board message FIRST (locking controls during active GIF/TTS, except finished or Nín! window!)
    const shouldLockDuringPlayback =
      state.phase === 'playing' && !state.ninWindow && (hasAudio || state.lastVisual.kind !== 'idle');
    const media = await this.syncBoardMessage(session, {
      lockControls: shouldLockDuringPlayback,
    });

    // 3) Fire public-only Voice SFX + TTS synced precisely to GIF client load + impact frame!
    let firedAudio = false;
    if (res.sfx || res.publicVoiceText) {
      const clientLeadMs = computeClientGifLeadMs(media);
      const syncDelayMs =
        res.sfx === 'victory'
          ? clientLeadMs + 100
          : (media?.sfxSyncOffsetMs ?? 0) + clientLeadMs;
      firedAudio = this.voice.playVitNoCue(state.guildId, {
        sfx: res.sfx,
        delayMs: syncDelayMs,
        publicVoiceText: res.publicVoiceText,
      });
    }

    // 4) Apply optional soft 10s Voice Mute punishment if victim exploded & enablePenalty is ON
    if (res.explodedSeat !== undefined && state.enablePenalty && state.guildId && session.boardMessage?.guild) {
      const victim = state.players[res.explodedSeat];
      if (victim && !victim.isBot) {
        void this.trySoftVoiceMute(session.boardMessage.guild, victim.id);
      }
    }

    // 5) If match finished -> settle shared leaderboard points & clear ALL timers!
    if (state.phase === 'finished') {
      this.clearSessionTimers(session);
      const winner = state.players[state.winnerSeat ?? 0];
      if (winner && !winner.isBot) {
        const humanLosers = state.players
          .filter((p) => p.seat !== winner.seat && !p.isBot)
          .map((p) => ({ id: p.id, name: p.name, isBot: false }));
        this.economy.settleRankedMatch({
          guildId: state.guildId,
          mode: state.players.length > 2 ? 'multi' : 'pvp',
          isRanked: humanLosers.length > 0, // Award points when defeating human opponents!
          winner: { id: winner.id, name: winner.name, isBot: false },
          losers: humanLosers,
        });
      }
      return;
    }

    // 6) CRITICAL PACING: Always wait until BOTH the full GIF animation AND full SFX + TTS finish
    //    before unlocking buttons, starting the 10s Nín! countdown, or letting Bot Vịt act!
    await this.waitForGifAndVoice(state, media, firedAudio);
    if (!this.byMatchId.has(state.matchId) || state.phase !== 'playing') return;

    // 6.5) Stage 1 -> Stage 2 intro transition: right after the 7.2s First-Turn Roulette GIF finishes,
    //      immediately launch the 20fps Deal Cards GIF + deal SFX + starter TTS, then hand out Private Hands!
    if (res.followUpDeal) {
      const dealRes = buildDealIntroResult(state);
      await this.processActionResult(session, dealRes, opts);
      return;
    }

    // 7) Schedule 10s Nín! window AFTER the play_card GIF + SFX finish cleanly!
    //    (If someone ALREADY pressed Nín! during the animation, skip the timer so the queued Nín! runs next!)
    if (res.scheduleNinTimer && state.ninWindow) {
      if (session.queuedNinRequests > 0) {
        return;
      }
      if (session.ninTimer) clearTimeout(session.ninTimer);
      state.ninWindow.expiresAt = Date.now() + NIN_WINDOW_MS;
      const otherAliveHumans = state.players.filter(
        (p) => p.alive && !p.isBot && p.seat !== state.ninWindow!.actorSeat
      );
      const waitMs = otherAliveHumans.length === 0 ? 350 : NIN_WINDOW_MS;
      session.ninTimer = setTimeout(() => {
        session.ninTimer = undefined;
        void this.enqueueAction(session, async () => {
          await this.onNinWindowExpired(session);
        });
      }, waitMs);
      session.ninTimer.unref();
      return;
    }

    // 8) Unlock controls cleanly onto a crisp static PNG if waiting for a human turn or human prompt!
    const active = state.players[state.currentTurn];
    const waitingForHumanPrompt = Boolean(
      (state.pendingDefuse && !state.players[state.pendingDefuse.seat]?.isBot) ||
        (state.pendingFavor && !state.players[state.pendingFavor.fromSeat]?.isBot) ||
        (state.pendingAlter && !state.players[state.pendingAlter.seat]?.isBot) ||
        (state.pendingLastChance && !state.players[state.pendingLastChance.seat]?.isBot)
    );
    const waitingForHumanTurn = Boolean(
      !state.pendingDefuse &&
        !state.pendingFavor &&
        !state.pendingAlter &&
        !state.pendingLastChance &&
        active &&
        !active.isBot &&
        active.alive
    );
    if (shouldLockDuringPlayback && (waitingForHumanPrompt || waitingForHumanTurn)) {
      await this.syncBoardMessage(session, { forceStatic: true, lockControls: false });
    }

    // 9) Auto-deliver ALL private ephemeral notifications & refreshed hands RIGHT BELOW the fresh board!
    const allIntels: VitPrivateIntel[] = [];
    const seenIntel = new Set<string>();
    const pushIntel = (intel?: VitPrivateIntel) => {
      if (!intel) return;
      const key = `${intel.recipientId}:${intel.kind}`;
      if (seenIntel.has(key)) return;
      seenIntel.add(key);
      allIntels.push(intel);
    };
    for (const item of res.privateIntels ?? []) pushIntel(item);
    pushIntel(res.privateIntel);

    const integratedNoticeByUser = new Map<string, string>();
    const handRefreshUsers = new Set<string>(opts?.refreshHandUserIds ?? []);
    if (opts?.refreshAllHumanHands) {
      for (const p of state.players) {
        if (p.alive && !p.isBot) handRefreshUsers.add(p.id);
      }
    }
    if (waitingForHumanTurn && active) {
      handRefreshUsers.add(active.id);
    }

    for (const intel of allIntels) {
      if (intel.kind === 'peek_3') {
        // Auto-send crisp 3-card pixel preview image directly to the player (NO button click needed!)
        await this.deliverPrivateIntelAuto(session, intel);
      } else if (
        intel.kind === 'draw_card' ||
        intel.kind === 'stolen_card' ||
        intel.kind === 'lost_card' ||
        intel.kind === 'tax_collected' ||
        intel.kind === 'tax_paid'
      ) {
        // Integrate draw/steal/tax alerts directly into the player's auto-refreshed Private Hand!
        const prevNotice = integratedNoticeByUser.get(intel.recipientId);
        const line = `**[${intel.title}]** ${intel.summary}`;
        integratedNoticeByUser.set(
          intel.recipientId,
          prevNotice ? `${prevNotice}\n> ${line}` : line
        );
        handRefreshUsers.add(intel.recipientId);
      }
    }

    // Refresh private hand(s) right underneath the fresh board message!
    for (const uid of handRefreshUsers) {
      await this.refreshPrivateHandBelowBoard(session, uid, integratedNoticeByUser.get(uid));
    }

    // Auto-push interactive prompts (Giấu Vịt / Nộp 1 Lá Xin Đểu / Xếp 3 Lá) at the very bottom so they're immediately clickable!
    if (waitingForHumanPrompt) {
      await this.deliverPendingPromptAuto(session);
    }

    // 10) If a pending interactive prompt belongs to a Bot Vịt, resolve it cleanly right after GIF+TTS!
    if (state.pendingDefuse && state.players[state.pendingDefuse.seat]?.isBot) {
      const bot = state.players[state.pendingDefuse.seat];
      await sleep(350);
      const r = reinsertPendingBomb(state, bot.id, 'random');
      if (r.ok) await this.processActionResult(session, r);
      return;
    }
    if (state.pendingLastChance && state.players[state.pendingLastChance.seat]?.isBot) {
      const bot = state.players[state.pendingLastChance.seat];
      await sleep(350);
      const r = pullLastChanceTrigger(state, bot.id);
      if (r.ok) await this.processActionResult(session, r);
      return;
    }
    if (state.pendingFavor && state.players[state.pendingFavor.fromSeat]?.isBot) {
      const bot = state.players[state.pendingFavor.fromSeat];
      await sleep(350);
      const giveIdx = pickLeastValuableCardIndex(bot.hand);
      const r = submitFavorCard(state, bot.id, giveIdx);
      if (r.ok) await this.processActionResult(session, r);
      return;
    }
    if (state.pendingAlter && state.players[state.pendingAlter.seat]?.isBot) {
      const bot = state.players[state.pendingAlter.seat];
      await sleep(350);
      const order = state.pendingAlter.topCards.map((_, i) => i);
      const r = submitAlterOrder(state, bot.id, order);
      if (r.ok) await this.processActionResult(session, r);
      return;
    }

    // 11) Schedule 90s AFK safety timer for human interactive prompts so nobody can stall the table
    this.clearAfkTimer(session);
    if (
      state.pendingDefuse ||
      state.pendingFavor ||
      state.pendingAlter ||
      state.pendingLastChance
    ) {
      this.refreshAfkTimer(session);
      return;
    }

    // 12) Schedule Bot Vịt turn after a brief natural breath (GIF + TTS already 100% done!)
    this.scheduleBotTurnIfNeeded(session, 450);
  }

  private async onNinWindowExpired(session: VitSession): Promise<void> {
    const { state } = session;
    if (!this.byMatchId.has(state.matchId) || !state.ninWindow) return;

    const actorId = state.players[state.ninWindow.actorSeat]?.id;
    const resolved = resolveNinWindow(state);
    if (!resolved.ok) return;

    await this.processActionResult(session, resolved, {
      refreshHandUserIds: actorId ? [actorId] : undefined,
    });
  }

  private async onPromptAfkTimeout(session: VitSession): Promise<void> {
    const { state } = session;
    if (!this.byMatchId.has(state.matchId) || state.phase !== 'playing') return;

    if (state.pendingDefuse) {
      const p = state.players[state.pendingDefuse.seat];
      state.feed.push(`Quá 90 giây chưa giấu Vịt — hệ thống tự nhét ngẫu nhiên giúp ${p.name}.`);
      const res = reinsertPendingBomb(state, p.id, 'random');
      if (res.ok) await this.processActionResult(session, res, { refreshHandUserIds: [p.id] });
      return;
    }
    if (state.pendingLastChance) {
      const p = state.players[state.pendingLastChance.seat];
      state.feed.push(`Quá 90 giây chưa bấm Cứu Nguy — hệ thống tự quay giúp ${p.name}.`);
      const res = pullLastChanceTrigger(state, p.id);
      if (res.ok) await this.processActionResult(session, res);
      return;
    }
    if (state.pendingFavor) {
      const p = state.players[state.pendingFavor.fromSeat];
      state.feed.push(`Quá 90 giây chưa chọn lá Xin Đểu — hệ thống tự nộp giúp ${p.name} 1 lá thường.`);
      const safeIdx = pickLeastValuableCardIndex(p.hand);
      const res = submitFavorCard(state, p.id, safeIdx);
      if (res.ok) await this.processActionResult(session, res, { refreshHandUserIds: [p.id] });
      return;
    }
    if (state.pendingAlter) {
      const p = state.players[state.pendingAlter.seat];
      state.feed.push(`Quá 90 giây chưa Xếp 3 Lá — hệ thống giữ nguyên thứ tự đỉnh giúp ${p.name}.`);
      const order = state.pendingAlter.topCards.map((_, i) => i);
      const res = submitAlterOrder(state, p.id, order);
      if (res.ok) await this.processActionResult(session, res, { refreshHandUserIds: [p.id] });
    }
  }

  private scheduleBotTurnIfNeeded(session: VitSession, delayMs = 450): void {
    const { state } = session;
    if (state.phase !== 'playing') return;
    if (
      state.ninWindow ||
      state.pendingDefuse ||
      state.pendingFavor ||
      state.pendingAlter ||
      state.pendingLastChance
    ) {
      return;
    }
    const active = state.players[state.currentTurn];
    if (!active || !active.isBot || !active.alive) return;

    if (session.botTimer) clearTimeout(session.botTimer);
    session.botTimer = setTimeout(() => {
      session.botTimer = undefined;
      void this.enqueueAction(session, async () => {
        await this.runBotTurn(session);
      });
    }, delayMs);
    session.botTimer.unref();
  }

  private async runBotTurn(session: VitSession): Promise<void> {
    const { state } = session;
    if (!this.byMatchId.has(state.matchId) || state.phase !== 'playing') return;
    const bot = state.players[state.currentTurn];
    if (!bot || !bot.isBot || !bot.alive) return;

    // Handle pending defuse for bot immediately
    if (state.pendingDefuse && state.pendingDefuse.seat === bot.seat) {
      const res = reinsertPendingBomb(state, bot.id, 'random');
      if (res.ok) await this.processActionResult(session, res);
      return;
    }

    const decision = decideVitNoBotAction(state, bot.seat);
    let res: VitActionResult;
    if (decision.type === 'card') {
      res = playActionCard(state, bot.id, decision.cardId, decision.targetSeat);
    } else if (decision.type === 'pair') {
      res = playCombo(state, bot.id, {
        kind: 'pair',
        cardId: decision.cardId,
        targetSeat: decision.targetSeat,
      });
    } else {
      res = drawCardFromDeck(state, bot.id, false);
    }

    if (!res.ok) {
      res = drawCardFromDeck(state, bot.id, false);
    }

    // Wait for Bot's action GIF + TTS (and any bot-owned follow-up prompts) to finish cleanly!
    await this.processActionResult(session, res);
  }

  private async trySoftVoiceMute(
    guild: NonNullable<Message['guild']>,
    userId: string
  ): Promise<void> {
    try {
      const me = guild.members.me;
      if (!me?.permissions.has(PermissionFlagsBits.MuteMembers)) return;
      const member = await guild.members.fetch(userId).catch(() => null);
      if (!member?.voice.channel || member.voice.serverMute) return;
      await member.voice.setMute(true, 'Phạt nổ Vịt Nổ (10 giây)');
      const unmuteTimer = setTimeout(() => {
        void member.voice.setMute(false, 'Hết 10 giây phạt Vịt Nổ').catch(() => {});
      }, 10_000);
      unmuteTimer.unref();
    } catch {
      // Gracefully skip if bot lacks role hierarchy or permissions
    }
  }
}
