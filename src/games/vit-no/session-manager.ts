import crypto from 'node:crypto';
import {
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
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
  buildVitBoardPayload,
  buildVitPersonalScreenPayload,
  buildVitPublicAnchorPayload,
  buildVitRulesEmbed,
  parseVitId,
  type VitPersonalUiMode,
} from './payload';
import { renderVitNoPersonalBoards, type RenderedVitMedia } from './renderer';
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

interface TrackedPersonalScreen {
  interaction: RepliableVitInteraction;
  messageId: string;
  isGif: boolean;
}

interface ExpiringNotice {
  text: string;
  expiresAtTurn: number;
}

interface ExpiringPeek {
  cards: VitCardId[];
  expiresAtTurn: number;
}

interface VitSession {
  state: VitNoState;
  /** Public channel message: Lobby -> Lightweight Anchor during play -> Victory announcement on finish */
  boardMessage?: Message;
  currentPublicMediaIsGif: boolean;
  /** Strictly serializes all mutating actions so Bot/human NEVER interrupts an active GIF or TTS! */
  actionChain: Promise<void>;
  ninTimer?: NodeJS.Timeout;
  afkTimer?: NodeJS.Timeout;
  botTimer?: NodeJS.Timeout;
  busy: boolean;
  /** Counts Nín! clicks queued while GIF+TTS are playing so ninTimer never expires prematurely */
  queuedNinRequests: number;
  /** Incremented each resolved action/draw; drives automatic 1-2 turn expiration of private notices & peek strips */
  turnCounter: number;
  /** Latest Discord interaction per user (~15 min TTL) used to update/deliver their single personal screen */
  lastInteractionByUser: Map<string, SavedUserInteraction>;
  /** Each human player's SINGLE unified ephemeral screen (Board + Personal Hand + Controls) */
  personalScreenByUser: Map<string, TrackedPersonalScreen>;
  /** Active inline sub-menu mode inside a player's single personal screen (Target / Combo pickers) */
  personalUiModeByUser: Map<string, VitPersonalUiMode>;
  /** Short-lived private alerts (draw, steal, tax, Soi 3 Lá) shown inside the personal screen, auto-cleared after 1-2 turns */
  personalNoticesByUser: Map<string, ExpiringNotice[]>;
  /** Embedded 3-card pixel peek strip (Soi 3 Lá) shown directly inside that player's image for 2 turns */
  personalPeekBySeat: Map<number, ExpiringPeek>;
}

const SESSION_IDLE_TTL_MS = 20 * 60 * 1000;
const INTERACTION_TOKEN_TTL_MS = 14 * 60 * 1000;
const AFK_PROMPT_MS = 90_000;
const GIF_SETTLE_BUFFER_MS = 280;
const MAX_AUDIO_LOCK_WAIT_MS = 9500;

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
  member:
    | ChatInputCommandInteraction['member']
    | ButtonInteraction['member']
    | StringSelectMenuInteraction['member']
): VoiceBasedChannel | null {
  if (member instanceof GuildMember) {
    return member.voice.channel ?? null;
  }
  return null;
}

function getDisplayName(
  member:
    | ChatInputCommandInteraction['member']
    | ButtonInteraction['member']
    | StringSelectMenuInteraction['member'],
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

  private addPersonalNotice(
    session: VitSession,
    userId: string,
    text: string,
    ttlTurns = 1
  ): void {
    const list = session.personalNoticesByUser.get(userId) ?? [];
    list.push({ text, expiresAtTurn: session.turnCounter + ttlTurns });
    // Keep only the 2 most recent notices so the screen never grows tall
    session.personalNoticesByUser.set(userId, list.slice(-2));
  }

  private pruneExpiredNoticesAndPeeks(session: VitSession): void {
    for (const [uid, notices] of session.personalNoticesByUser.entries()) {
      const kept = notices.filter((n) => n.expiresAtTurn > session.turnCounter);
      if (kept.length === 0) session.personalNoticesByUser.delete(uid);
      else session.personalNoticesByUser.set(uid, kept);
    }
    for (const [seat, peek] of session.personalPeekBySeat.entries()) {
      if (peek.expiresAtTurn <= session.turnCounter) {
        session.personalPeekBySeat.delete(seat);
      }
    }
  }

  private getActiveNoticesForUser(session: VitSession, userId: string): string[] {
    const list = session.personalNoticesByUser.get(userId);
    if (!list || list.length === 0) return [];
    return list.filter((n) => n.expiresAtTurn > session.turnCounter).map((n) => n.text);
  }

  private buildPeekBySeatMap(session: VitSession): Map<number, VitCardId[]> {
    const map = new Map<number, VitCardId[]>();
    for (const [seat, peek] of session.personalPeekBySeat.entries()) {
      if (peek.expiresAtTurn > session.turnCounter && peek.cards.length > 0) {
        map.set(seat, peek.cards);
      }
    }
    // Always show the 3 top cards directly inside the player's screen during Xếp 3 Lá!
    const pendingAlter = session.state.pendingAlter;
    if (pendingAlter && pendingAlter.topCards.length > 0) {
      map.set(pendingAlter.seat, pendingAlter.topCards);
    }
    return map;
  }

  private deletePersonalScreenBackground(screen?: TrackedPersonalScreen): void {
    if (!screen) return;
    void screen.interaction.webhook.deleteMessage(screen.messageId).catch(() => {});
  }

  /**
   * Renders ONCE (shared-tail personalized GIF or unified static PNGs) and pushes/updates
   * the SINGLE unified personal screen for ALL human players in parallel!
   * Returns a representative RenderedVitMedia for timing & voice sync.
   */
  private async syncAllPersonalScreens(
    session: VitSession,
    opts?: {
      forceStatic?: boolean;
      lockControls?: boolean;
      onlyUserIds?: string[];
    }
  ): Promise<RenderedVitMedia | undefined> {
    const { state } = session;
    const guildId = state.guildId;
    const audioMode = this.getAudioMode(guildId);
    const voiceChannelName = this.voice.getConnectedChannelName(guildId);

    const humanPlayers = state.players.filter(
      (p) => !p.isBot && (!opts?.onlyUserIds || opts.onlyUserIds.includes(p.id))
    );
    if (humanPlayers.length === 0) return undefined;

    const peekBySeat = this.buildPeekBySeatMap(session);
    const seats = humanPlayers.map((p) => p.seat);
    const mediaBySeat = renderVitNoPersonalBoards(state, seats, {
      forceStatic: opts?.forceStatic,
      peekBySeat,
    });

    let sampleMedia: RenderedVitMedia | undefined;
    for (const m of mediaBySeat.values()) {
      sampleMedia = m;
      break;
    }

    await Promise.all(
      humanPlayers.map(async (player) => {
        const media = mediaBySeat.get(player.seat);
        if (!media) return;
        const saved = this.getFreshUserInteraction(session, player.id);
        if (!saved) return;

        const payload = buildVitPersonalScreenPayload(state, player.seat, media, {
          audioMode,
          voiceChannelName,
          lockControls: opts?.lockControls,
          privateNotices: this.getActiveNoticesForUser(session, player.id),
          uiMode: session.personalUiModeByUser.get(player.id) ?? { kind: 'main' },
          hasPeekStrip: peekBySeat.has(player.seat),
        });

        const existing = session.personalScreenByUser.get(player.id);
        const canEditInPlace = Boolean(!media.isAnimated && existing && !existing.isGif);

        if (canEditInPlace && existing) {
          try {
            await existing.interaction.webhook.editMessage(existing.messageId, payload);
            existing.isGif = false;
            return;
          } catch {
            // Message dismissed or expired -> fall through to send fresh ephemeral screen
          }
        }

        // Sending a fresh GIF OR transitioning cleanly off a GIF -> send new first, delete old in background (ZERO GIF replay!)
        try {
          const sent = await saved.followUp({
            ...payload,
            flags: MessageFlags.Ephemeral,
          });
          if (sent && 'id' in sent && typeof sent.id === 'string') {
            const old = session.personalScreenByUser.get(player.id);
            session.personalScreenByUser.set(player.id, {
              interaction: saved,
              messageId: sent.id,
              isGif: media.isAnimated,
            });
            if (old && old.messageId !== sent.id) {
              this.deletePersonalScreenBackground(old);
            }
          }
        } catch (err) {
          console.warn(`[vit-no] Failed delivering personal screen to ${player.name}:`, err);
        }
      })
    );

    return sampleMedia;
  }

  /**
   * Instant (<50ms) in-place UI mode update (e.g. clicking Ghép Combo / Quay Lại / Target picker)
   * on the caller's SAME single personal screen — preserves the existing image with ZERO upload!
   */
  private async updatePersonalControlsInstant(
    session: VitSession,
    userId: string,
    interaction: ButtonInteraction | StringSelectMenuInteraction
  ): Promise<void> {
    const { state } = session;
    const seat = getPlayerSeatByUserId(state, userId);
    if (seat === null) {
      await interaction.deferUpdate().catch(() => {});
      return;
    }

    const guildId = state.guildId;
    const peekBySeat = this.buildPeekBySeatMap(session);
    const dummyMedia: RenderedVitMedia = {
      buffer: Buffer.alloc(0),
      filename: 'keep.png',
      isAnimated: false,
      durationMs: 0,
      sfxSyncOffsetMs: 0,
      width: 640,
      height: 596,
    };
    const payload = buildVitPersonalScreenPayload(state, seat, dummyMedia, {
      audioMode: this.getAudioMode(guildId),
      voiceChannelName: this.voice.getConnectedChannelName(guildId),
      lockControls: session.busy,
      privateNotices: this.getActiveNoticesForUser(session, userId),
      uiMode: session.personalUiModeByUser.get(userId) ?? { kind: 'main' },
      hasPeekStrip: peekBySeat.has(seat),
    });

    const existing = session.personalScreenByUser.get(userId);
    if (existing?.isGif) {
      // If somehow sitting on a GIF, swap cleanly to a fresh static PNG screen
      await interaction.deferUpdate().catch(() => {});
      await this.syncAllPersonalScreens(session, {
        forceStatic: true,
        lockControls: session.busy,
        onlyUserIds: [userId],
      });
      return;
    }

    // Omit `files` & `attachments` so Discord keeps the existing rendered Board+Hand image untouched!
    await interaction.update({
      content: payload.content,
      components: payload.components,
    });
    if (interaction.message?.id) {
      session.personalScreenByUser.set(userId, {
        interaction,
        messageId: interaction.message.id,
        isGif: false,
      });
    }
  }

  /**
   * Keeps the 1 public channel message cleanly in sync:
   * - Lobby: full lobby visual + join/settings buttons
   * - Playing: lightweight 1-card anchor (ZERO GIF spam in channel!) with "Mở / Hiện Bàn Chơi Của Bạn"
   * - Finished: public Victory GIF + Rematch / Close buttons
   */
  private async syncPublicBoardMessage(
    session: VitSession,
    opts?: { forceStatic?: boolean; lockControls?: boolean }
  ): Promise<RenderedVitMedia | undefined> {
    if (!session.boardMessage) return undefined;
    const { state } = session;
    const guildId = state.guildId;
    const audioMode = this.getAudioMode(guildId);
    const voiceChannelName = this.voice.getConnectedChannelName(guildId);

    if (state.phase === 'playing') {
      const anchor = buildVitPublicAnchorPayload(state, { audioMode, voiceChannelName });
      try {
        await session.boardMessage.edit(anchor);
        session.currentPublicMediaIsGif = false;
      } catch (err) {
        console.warn('[vit-no] Failed updating public anchor:', err);
      }
      return undefined;
    }

    const { payload, media } = buildVitBoardPayload(state, {
      audioMode,
      voiceChannelName,
      forceStatic: opts?.forceStatic,
      lockControls: opts?.lockControls,
    });

    const oldMsg = session.boardMessage;
    const mustReplace = media.isAnimated || session.currentPublicMediaIsGif;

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
          session.currentPublicMediaIsGif = media.isAnimated;
          void oldMsg.delete().catch(() => {});
          return media;
        } catch (err) {
          console.warn('[vit-no] Public channel replace fallback to edit:', err);
        }
      }
    }

    try {
      await oldMsg.edit(payload);
      session.currentPublicMediaIsGif = media.isAnimated;
    } catch (err) {
      console.warn('[vit-no] Failed editing public board message:', err);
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
      currentPublicMediaIsGif: media.isAnimated,
      actionChain: Promise.resolve(),
      busy: false,
      queuedNinRequests: 0,
      turnCounter: 0,
      lastInteractionByUser: new Map(),
      personalScreenByUser: new Map(),
      personalUiModeByUser: new Map(),
      personalNoticesByUser: new Map(),
      personalPeekBySeat: new Map(),
    };
    this.rememberUserInteraction(session, interaction.user.id, interaction);

    await interaction.deferReply();
    const msg = await interaction.editReply(payload);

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
        content: 'Đã đóng bàn **Vịt Nổ**.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'voice') {
      const modeOpt = interaction.options.getString('che_do') as VitAudioMode | null;
      await this.handleAudioModeChange(interaction, modeOpt ?? undefined);
      return;
    }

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
   * Handles ALL `vn:*` Button and SelectMenu interactions cleanly!
   * During gameplay, EVERY sub-menu and action operates inside the player's SINGLE unified personal screen!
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
          await this.syncPublicBoardMessage(session);
          return true;
        }

        case 'add_bot': {
          const res = addBotToVitNoLobby(state);
          if (!res.ok) {
            await interaction.reply({ content: res.error!, flags: MessageFlags.Ephemeral });
            return true;
          }
          await interaction.deferUpdate();
          await this.syncPublicBoardMessage(session);
          return true;
        }

        case 'leave': {
          const res = leaveVitNoLobby(state, userId);
          if (!res.ok) {
            await interaction.reply({ content: res.error!, flags: MessageFlags.Ephemeral });
            return true;
          }
          await interaction.deferUpdate();
          await this.syncPublicBoardMessage(session);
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
          await this.syncPublicBoardMessage(session);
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
          await this.syncPublicBoardMessage(session);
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
          await this.syncPublicBoardMessage(session);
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

          if (state.phase === 'playing') {
            // Update caller's personal screen (or public anchor) cleanly without interrupting any GIF
            const isFromPublicAnchor = interaction.message?.id === session.boardMessage?.id;
            if (isFromPublicAnchor) {
              await interaction.deferUpdate();
              await this.syncPublicBoardMessage(session);
            } else {
              await this.updatePersonalControlsInstant(session, userId, interaction);
              void this.syncPublicBoardMessage(session);
            }
          } else {
            await interaction.deferUpdate();
            await this.syncPublicBoardMessage(session);
          }
          return true;
        }

        case 'cancel':
        case 'close': {
          const pubMsg = session.boardMessage;
          const isFromPublic = interaction.message?.id === pubMsg?.id;
          this.deleteSession(state.channelId);
          if (isFromPublic) {
            await interaction.update({
              content: 'Đã đóng bàn **Vịt Nổ**.',
              embeds: [],
              files: [],
              components: [],
              attachments: [],
            });
          } else {
            await interaction.update({
              content: 'Đã đóng bàn **Vịt Nổ**.',
              embeds: [],
              files: [],
              components: [],
              attachments: [],
            });
            if (pubMsg) {
              await pubMsg
                .edit({
                  content: 'Đã đóng bàn **Vịt Nổ**.',
                  embeds: [],
                  files: [],
                  components: [],
                  attachments: [],
                })
                .catch(() => {});
            }
          }
          return true;
        }

        case 'start': {
          if (state.phase !== 'lobby' || state.players.length < 2) {
            await interaction.reply({
              content: 'Cần ít nhất 2 người chơi để bắt đầu.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            this.resetPersonalState(session);
            const res = startVitNoMatch(state);
            if (res.ok) {
              await this.syncPublicBoardMessage(session);
              await this.processActionResult(session, res, { isIntroStage: true });
            }
          });
          return true;
        }

        case 'rematch': {
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            this.clearSessionTimers(session);
            session.queuedNinRequests = 0;
            this.resetPersonalState(session);
            state.phase = 'lobby';
            const res = startVitNoMatch(state);
            if (res.ok) {
              await this.syncPublicBoardMessage(session);
              await this.processActionResult(session, res, { isIntroStage: true });
            }
          });
          return true;
        }

        case 'reopen':
        case 'hand': {
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null) {
            await interaction.reply({
              content: 'Bạn không ngồi trong bàn Vịt Nổ này.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          session.personalUiModeByUser.delete(userId);
          const peekBySeat = this.buildPeekBySeatMap(session);
          const mediaMap = renderVitNoPersonalBoards(state, [seat], {
            forceStatic: true,
            peekBySeat,
          });
          const media = mediaMap.get(seat);
          if (!media) {
            await interaction.reply({
              content: 'Không thể dựng bàn chơi lúc này, hãy thử lại.',
              flags: MessageFlags.Ephemeral,
            });
            return true;
          }
          const payload = buildVitPersonalScreenPayload(state, seat, media, {
            audioMode: this.getAudioMode(guildId),
            voiceChannelName: this.voice.getConnectedChannelName(guildId),
            lockControls: session.busy,
            privateNotices: this.getActiveNoticesForUser(session, userId),
            uiMode: { kind: 'main' },
            hasPeekStrip: peekBySeat.has(seat),
          });
          const old = session.personalScreenByUser.get(userId);
          await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
          const replyMsg = await interaction.fetchReply().catch(() => null);
          if (replyMsg) {
            session.personalScreenByUser.set(userId, {
              interaction,
              messageId: replyMsg.id,
              isGif: false,
            });
            if (old && old.messageId !== replyMsg.id) {
              this.deletePersonalScreenBackground(old);
            }
          }
          return true;
        }

        case 'ui_back': {
          session.personalUiModeByUser.delete(userId);
          await this.updatePersonalControlsInstant(session, userId, interaction);
          return true;
        }

        case 'combo': {
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null || seat !== state.currentTurn || state.phase !== 'playing') {
            await interaction.deferUpdate();
            return true;
          }
          if (state.players[seat].blinded) {
            this.addPersonalNotice(
              session,
              userId,
              'Bạn đang bị **Mù Tạm Thời** nên không thể ghép Combo lúc này.',
              1
            );
            await this.updatePersonalControlsInstant(session, userId, interaction);
            return true;
          }
          session.personalUiModeByUser.set(userId, { kind: 'combo_pick' });
          await this.updatePersonalControlsInstant(session, userId, interaction);
          return true;
        }

        case 'draw': {
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null || seat !== state.currentTurn || state.phase !== 'playing') {
            await interaction.deferUpdate();
            return true;
          }
          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = drawCardFromDeck(state, userId, false);
            if (!res.ok) return;
            await this.processActionResult(session, res);
          });
          return true;
        }

        case 'nin': {
          if (state.phase !== 'playing' || !state.ninWindow) {
            await interaction.deferUpdate();
            return true;
          }
          const seat = getPlayerSeatByUserId(state, userId);
          if (seat === null || !state.players[seat].alive || !state.players[seat].hand.includes('nin')) {
            await interaction.deferUpdate();
            return true;
          }

          if (session.ninTimer) {
            clearTimeout(session.ninTimer);
            session.ninTimer = undefined;
          }
          session.queuedNinRequests += 1;

          if (session.busy) {
            this.addPersonalNotice(session, userId, 'Đã chọn **NÍN!**', 1);
          }
          await interaction.deferUpdate();

          void this.enqueueAction(session, async () => {
            session.queuedNinRequests = Math.max(0, session.queuedNinRequests - 1);
            const res = playNinCounter(state, userId);
            if (res.ok) {
              await this.processActionResult(session, res);
            }
          });
          return true;
        }

        case 'skip_nin': {
          if (!state.ninWindow) {
            await interaction.deferUpdate();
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

        case 'last_chance': {
          if (!state.pendingLastChance || state.players[state.pendingLastChance.seat]?.id !== userId) {
            await interaction.deferUpdate();
            return true;
          }
          this.clearAfkTimer(session);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = pullLastChanceTrigger(state, userId);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'forfeit': {
          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = forfeitVitNoPlayer(state, userId);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }
      }
    }

    // === INLINE SELECT MENU INTERACTIONS (ALL INSIDE THE 1 PERSONAL SCREEN — ZERO POPUP MESSAGES!) ===
    if (interaction.isStringSelectMenu()) {
      const value = interaction.values[0];
      const seat = getPlayerSeatByUserId(state, userId);

      switch (parsed.action) {
        case 'play_card': {
          const cardId = value as VitCardId;
          const meta = VIT_CARD_CATALOG[cardId];
          if (seat === null || seat !== state.currentTurn || state.phase !== 'playing') {
            await interaction.deferUpdate();
            return true;
          }

          if (meta.requiresTarget) {
            const aliveOpps = getAlivePlayers(state).filter(
              (p) => p.seat !== seat && (cardId !== 'xin_deu' || p.hand.length > 0)
            );
            if (aliveOpps.length === 0) {
              this.addPersonalNotice(session, userId, 'Không có đối thủ hợp lệ cho lá bài này.', 1);
              await this.updatePersonalControlsInstant(session, userId, interaction);
              return true;
            }
            if (aliveOpps.length > 1) {
              session.personalUiModeByUser.set(userId, { kind: 'target', cardId });
              await this.updatePersonalControlsInstant(session, userId, interaction);
              return true;
            }
            session.personalUiModeByUser.delete(userId);
            await interaction.deferUpdate();
            void this.enqueueAction(session, async () => {
              const res = playActionCard(state, userId, cardId, aliveOpps[0].seat);
              if (res.ok) await this.processActionResult(session, res);
            });
            return true;
          }

          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = playActionCard(state, userId, cardId);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'play_target': {
          const cardId = parsed.extra as VitCardId;
          const targetSeat = Number(value);
          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = playActionCard(state, userId, cardId, targetSeat);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'play_blind': {
          const slotIdx = Number(value);
          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = playBlindCardSlot(state, userId, slotIdx);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'defuse_place': {
          this.clearAfkTimer(session);
          const pos = value as 'top' | 'pos2' | 'pos3' | 'pos4' | 'mid' | 'bottom' | 'random';
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = reinsertPendingBomb(state, userId, pos);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'favor_give': {
          this.clearAfkTimer(session);
          await interaction.deferUpdate();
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
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'alter_order': {
          this.clearAfkTimer(session);
          const order = value.split(',').map((s) => Number(s));
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = submitAlterOrder(state, userId, order);
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'combo_pick': {
          if (seat === null || seat !== state.currentTurn) {
            await interaction.deferUpdate();
            return true;
          }
          const [kind, rawCard] = value.split(':');
          if (kind === 'pair') {
            session.personalUiModeByUser.set(userId, {
              kind: 'combo_pair_target',
              cardId: rawCard as VitCardId,
            });
            await this.updatePersonalControlsInstant(session, userId, interaction);
            return true;
          }
          if (kind === 'triple') {
            session.personalUiModeByUser.set(userId, {
              kind: 'combo_triple_target',
              cardId: rawCard as VitCardId,
            });
            await this.updatePersonalControlsInstant(session, userId, interaction);
            return true;
          }
          if (kind === 'five') {
            session.personalUiModeByUser.set(userId, { kind: 'combo_five_pick' });
            await this.updatePersonalControlsInstant(session, userId, interaction);
            return true;
          }
          await interaction.deferUpdate();
          return true;
        }

        case 'combo_pair_target': {
          const cardId = parsed.extra as VitCardId;
          const targetSeat = Number(value);
          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
          void this.enqueueAction(session, async () => {
            const res = playCombo(state, userId, { kind: 'pair', cardId, targetSeat });
            if (res.ok) await this.processActionResult(session, res);
          });
          return true;
        }

        case 'combo_triple_target': {
          const cardId = parsed.extra as VitCardId;
          const targetSeat = Number(value);
          session.personalUiModeByUser.set(userId, {
            kind: 'combo_triple_call',
            cardId,
            targetSeat,
          });
          await this.updatePersonalControlsInstant(session, userId, interaction);
          return true;
        }

        case 'combo_triple_call': {
          const [cardId, targetStr] = (parsed.extra ?? '').split('|');
          const targetSeat = Number(targetStr);
          const requestedCard = value as VitCardId;
          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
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
          if (seat === null) {
            await interaction.deferUpdate();
            return true;
          }
          const wantedDiscardCard = value as VitCardId;
          const distinct = Array.from(
            new Set(state.players[seat].hand.filter((c) => c !== 'vit_no' && c !== 'vit_den'))
          );
          const chosen5 = distinct.slice(0, 5);
          session.personalUiModeByUser.delete(userId);
          await interaction.deferUpdate();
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

  private resetPersonalState(session: VitSession): void {
    session.turnCounter = 0;
    session.personalUiModeByUser.clear();
    session.personalNoticesByUser.clear();
    session.personalPeekBySeat.clear();
  }

  private ingestPrivateIntels(session: VitSession, res: VitActionResult): void {
    const allIntels: VitPrivateIntel[] = [];
    const seen = new Set<string>();
    const pushIntel = (intel?: VitPrivateIntel) => {
      if (!intel) return;
      const key = `${intel.recipientId}:${intel.kind}`;
      if (seen.has(key)) return;
      seen.add(key);
      allIntels.push(intel);
    };
    for (const item of res.privateIntels ?? []) pushIntel(item);
    pushIntel(res.privateIntel);

    for (const intel of allIntels) {
      const seat = getPlayerSeatByUserId(session.state, intel.recipientId);
      if (seat === null || session.state.players[seat]?.isBot) continue;

      if (intel.kind === 'peek_3' && intel.cards && intel.cards.length > 0) {
        // Embed the 3 peeked cards visually inside THAT player's unified Board+Hand image for 2 turns!
        session.personalPeekBySeat.set(seat, {
          cards: intel.cards,
          expiresAtTurn: session.turnCounter + 2,
        });
        this.addPersonalNotice(session, intel.recipientId, `**[${intel.title}]** ${intel.summary}`, 2);
      } else {
        // Draw / steal / lost / tax / armor notices auto-expire cleanly after 1 turn!
        this.addPersonalNotice(session, intel.recipientId, `**[${intel.title}]** ${intel.summary}`, 1);
      }
    }
  }

  /**
   * Central post-action orchestrator for the SINGLE Unified Personal Screen architecture:
   * 1) Advances turnCounter & auto-expires stale 1–2 turn private notices/peek strips
   * 2) Records new private intels (Soi 3 Lá strip + draw/steal/tax alerts) directly onto each player's 1 screen
   * 3) Encodes ONCE (shared-tail personalized 20fps GIF) and delivers simultaneously to ALL human players
   * 4) Syncs Voice SFX + TTS and waits until full GIF + Voice complete before unlocking onto crisp static PNGs!
   */
  private async processActionResult(
    session: VitSession,
    res: VitActionResult,
    opts?: { isIntroStage?: boolean }
  ): Promise<void> {
    const { state } = session;
    const audioMode = this.getAudioMode(state.guildId);
    const hasTts = Boolean(res.publicVoiceText && audioMode === 'sfx_tts');
    const hasAudio = Boolean(
      audioMode !== 'off' &&
        this.voice.isConnected(state.guildId) &&
        (res.sfx || hasTts)
    );

    // Clear stale inline sub-menus whenever game state transitions
    session.personalUiModeByUser.clear();

    // Advance turn counter & auto-expire old private notices/peek strips (1–2 turns)
    if (!opts?.isIntroStage) {
      session.turnCounter += 1;
      this.pruneExpiredNoticesAndPeeks(session);
    }
    this.ingestPrivateIntels(session, res);

    // 1) Pre-fetch TTS while uploading personalized GIFs so voice plays with ZERO gap!
    if (hasTts && res.publicVoiceText) {
      this.voice.prefetchTts(state.guildId, res.publicVoiceText);
    }

    // 2) Deliver synchronized personalized 20fps GIF to ALL human players in parallel!
    const shouldLockDuringPlayback =
      state.phase === 'playing' && !state.ninWindow && (hasAudio || state.lastVisual.kind !== 'idle');
    const media = await this.syncAllPersonalScreens(session, {
      lockControls: shouldLockDuringPlayback,
    });

    // Quietly keep the lightweight public anchor line up-to-date (no attachment!)
    if (state.phase === 'playing') {
      void this.syncPublicBoardMessage(session);
    }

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

    // 4) Optional soft 10s Voice Mute punishment on explosion
    if (res.explodedSeat !== undefined && state.enablePenalty && state.guildId && session.boardMessage?.guild) {
      const victim = state.players[res.explodedSeat];
      if (victim && !victim.isBot) {
        void this.trySoftVoiceMute(session.boardMessage.guild, victim.id);
      }
    }

    // 5) Finished -> settle shared leaderboard, show public Victory GIF, clear ALL timers!
    if (state.phase === 'finished') {
      this.clearSessionTimers(session);
      void this.syncPublicBoardMessage(session);
      const winner = state.players[state.winnerSeat ?? 0];
      if (winner && !winner.isBot) {
        const humanLosers = state.players
          .filter((p) => p.seat !== winner.seat && !p.isBot)
          .map((p) => ({ id: p.id, name: p.name, isBot: false }));
        this.economy.settleRankedMatch({
          guildId: state.guildId,
          mode: state.players.length > 2 ? 'multi' : 'pvp',
          isRanked: humanLosers.length > 0,
          winner: { id: winner.id, name: winner.name, isBot: false },
          losers: humanLosers,
        });
      }
      return;
    }

    // 6) Wait until BOTH full 20fps GIF AND full SFX + TTS finish cleanly!
    await this.waitForGifAndVoice(state, media, firedAudio);
    if (!this.byMatchId.has(state.matchId) || state.phase !== 'playing') return;

    // 6.5) Stage 1 (7.2s Roulette) -> Stage 2 (5.0s Deal Cards) seamless handoff
    if (res.followUpDeal) {
      const dealRes = buildDealIntroResult(state);
      await this.processActionResult(session, dealRes, { isIntroStage: true });
      return;
    }

    // 7) Schedule 10s Nín! window AFTER the play_card GIF + SFX finish cleanly!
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

    // 8) Unlock controls cleanly onto crisp static unified Board+Hand PNGs when waiting for human input!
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
      await this.syncAllPersonalScreens(session, {
        forceStatic: true,
        lockControls: false,
      });
    }

    // 9) Bot Vịt pending prompts resolve cleanly right after GIF+TTS!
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

    // 10) 90s AFK safety timer for human interactive prompts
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

    // 11) Schedule Bot Vịt turn after a brief breath
    this.scheduleBotTurnIfNeeded(session, 450);
  }

  private async onNinWindowExpired(session: VitSession): Promise<void> {
    const { state } = session;
    if (!this.byMatchId.has(state.matchId) || !state.ninWindow) return;

    const resolved = resolveNinWindow(state);
    if (!resolved.ok) return;

    await this.processActionResult(session, resolved);
  }

  private async onPromptAfkTimeout(session: VitSession): Promise<void> {
    const { state } = session;
    if (!this.byMatchId.has(state.matchId) || state.phase !== 'playing') return;

    if (state.pendingDefuse) {
      const p = state.players[state.pendingDefuse.seat];
      state.feed.push(`Hết giờ chờ — tự động nhét ngẫu nhiên giúp ${p.name}.`);
      const res = reinsertPendingBomb(state, p.id, 'random');
      if (res.ok) await this.processActionResult(session, res);
      return;
    }
    if (state.pendingLastChance) {
      const p = state.players[state.pendingLastChance.seat];
      state.feed.push(`Hết giờ chờ — tự động quay 1/6 giúp ${p.name}.`);
      const res = pullLastChanceTrigger(state, p.id);
      if (res.ok) await this.processActionResult(session, res);
      return;
    }
    if (state.pendingFavor) {
      const p = state.players[state.pendingFavor.fromSeat];
      state.feed.push(`Hết giờ chờ — tự động nộp 1 lá giúp ${p.name}.`);
      const safeIdx = pickLeastValuableCardIndex(p.hand);
      const res = submitFavorCard(state, p.id, safeIdx);
      if (res.ok) await this.processActionResult(session, res);
      return;
    }
    if (state.pendingAlter) {
      const p = state.players[state.pendingAlter.seat];
      state.feed.push(`Hết giờ chờ — giữ nguyên thứ tự 3 lá đỉnh giúp ${p.name}.`);
      const order = state.pendingAlter.topCards.map((_, i) => i);
      const res = submitAlterOrder(state, p.id, order);
      if (res.ok) await this.processActionResult(session, res);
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
