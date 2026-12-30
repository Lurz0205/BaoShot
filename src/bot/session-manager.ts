import crypto from 'node:crypto';
import {
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type VoiceBasedChannel,
} from 'discord.js';
import {
  applyPendingTransition,
  createMatch,
  getAliveSeats,
  getOpponentSeat,
  getPlayerSeatById,
  setPlayerNameAndReady,
  shootShotgun,
  startMultiMatchNow,
  togglePlayerUnready,
  useItem,
} from '../game/engine';
import {
  createDealerMemory,
  decideDealerMove,
  type DealerMemory,
} from '../game/dealer-ai';
import { EconomyStore } from '../game/economy';
import {
  ITEM_CATALOG,
  type ActionResult,
  type GameState,
  type ItemId,
  type PrivateIntel,
} from '../game/types';
import { pushFeed } from '../game/dialogue';
import {
  READY_NAME_INPUT_ID,
  buildBoardComponents,
  buildBoardPayloadWithMeta,
  buildLeaderboardPayload,
  buildPrivateIntelPayload,
  buildReadyNameModal,
  parseCustomId,
} from './board-payload';
import { ITEM_PIXEL_EMOJI, pxText } from './pixel-emojis';
import { VoiceSfxManager } from './voice-sfx';

interface ActiveSession {
  state: GameState;
  dealerMemory: DealerMemory;
  boardMessage?: Message;
  busy: boolean;
  /** Per-user latest ephemeral intel message (deleted cleanly before sending fresh intel at bottom!) */
  lastPrivateMsg: Map<
    string,
    { interaction: ButtonInteraction | StringSelectMenuInteraction; messageId: string }
  >;
}

const SESSION_IDLE_TTL_MS = 20 * 60 * 1000;
const GIF_BUFFER_MS = 400;
const MAX_AUDIO_LOCK_WAIT_MS = 5200;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getMemberVoiceChannel(
  member:
    | ChatInputCommandInteraction['member']
    | ButtonInteraction['member']
    | ModalSubmitInteraction['member']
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
    | StringSelectMenuInteraction['member']
    | ModalSubmitInteraction['member'],
  fallback: string
): string {
  if (member && 'displayName' in member && typeof member.displayName === 'string') {
    return member.displayName;
  }
  return fallback;
}

export class GameSessionManager {
  private readonly sessionsByChannel = new Map<string, ActiveSession>();
  private readonly sessionsByMatchId = new Map<string, ActiveSession>();
  readonly voice = new VoiceSfxManager();
  readonly economy = new EconomyStore();
  private cleanupTimer?: NodeJS.Timeout;

  startGc(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [channelId, session] of this.sessionsByChannel.entries()) {
        if (now - session.state.updatedAt > SESSION_IDLE_TTL_MS) {
          this.deleteSession(channelId);
        }
      }
    }, 60_000);
    this.cleanupTimer.unref();
  }

  stopGc(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = undefined;
    }
    this.voice.leaveAll();
  }

  getActiveSessionCount(): number {
    return this.sessionsByChannel.size;
  }

  private hasOtherSessionsInGuild(guildId: string, excludeChannelId: string): boolean {
    for (const [chId, sess] of this.sessionsByChannel.entries()) {
      if (chId !== excludeChannelId && sess.state.guildId === guildId) {
        return true;
      }
    }
    return false;
  }

  private deleteSession(channelId: string): void {
    const existing = this.sessionsByChannel.get(channelId);
    if (!existing) return;
    this.sessionsByChannel.delete(channelId);
    this.sessionsByMatchId.delete(existing.state.matchId);
    if (
      existing.state.guildId &&
      !this.hasOtherSessionsInGuild(existing.state.guildId, channelId)
    ) {
      this.voice.leaveGuild(existing.state.guildId);
    }
  }

  private buildPayloadWithMeta(state: GameState, lockControls = false) {
    return buildBoardPayloadWithMeta(state, {
      lockControls,
      voiceChannelName: this.voice.getConnectedChannelName(state.guildId),
    });
  }

  private triggerSyncedAudio(
    state: GameState,
    res: Pick<ActionResult, 'soundEffect' | 'soundDelayMs' | 'ttsNarration'>
  ): void {
    if (!state.guildId) return;
    this.voice.scheduleSyncedAudio(state.guildId, {
      sfx: res.soundEffect,
      delayMs: res.soundDelayMs ?? 0,
      tts: res.ttsNarration,
    });
  }

  /**
   * Waits until BOTH the play-once GIF finishes its full cycle AND any queued voice SFX/TTS finishes!
   */
  private async waitForGifAndVoice(
    state: GameState,
    gifDurationMs: number
  ): Promise<void> {
    const minWait = gifDurationMs > 0 ? gifDurationMs + GIF_BUFFER_MS : 600;
    await Promise.all([
      sleep(minWait),
      this.voice.waitUntilQuiet(state.guildId, MAX_AUDIO_LOCK_WAIT_MS),
    ]);
  }

  /**
   * Settles points / bet pot once when a match transitions to `finished`.
   */
  private settleIfFinished(state: GameState): void {
    if (state.phase !== 'finished' || state.settlement) return;
    const winnerSeat = state.winnerSeat ?? 0;
    const winner = state.players[winnerSeat];
    if (!winner) return;
    const losers = state.players.filter((p) => p.seat !== winnerSeat && Boolean(p.id));
    const settled = this.economy.settleMatch({
      guildId: state.guildId,
      mode: state.mode,
      betAmount: state.betAmount,
      winner: { id: winner.id, name: winner.name, isBot: winner.isBot },
      losers: losers.map((l) => ({ id: l.id, name: l.name, isBot: l.isBot })),
    });
    state.settlement = {
      betAmount: settled.betAmount,
      potTotal: settled.potTotal,
      winnerGain: settled.winnerGain,
      winnerBalance: settled.winnerBalance,
    };
  }

  /**
   * Unlocks board controls WITHOUT touching the attachment/image so play-once GIFs
   * stay frozen cleanly on their settled final frame and never restart!
   */
  private async unlockControlsInPlace(session: ActiveSession): Promise<void> {
    const { state, boardMessage } = session;
    if (!boardMessage) return;
    const voiceChannelName = this.voice.getConnectedChannelName(state.guildId);
    const unlockedComponents = buildBoardComponents(state, {
      lockControls: false,
      voiceChannelName,
    });
    await boardMessage.edit({ components: unlockedComponents }).catch(() => {});
  }

  /**
   * Runs the full locked presentation lifecycle after any action (Match Start, Shoot, Item):
   * 1) Wait for current GIF + Voice SFX/TTS to finish.
   * 2) If a Reload Rack or Next Round cutscene is queued, play it (with reload.ogg + TTS) and wait for it too!
   * 3) Then either hand off to Solo Dealer AI or unlock buttons cleanly for the next human player!
   */
  private async completeActionLifecycle(
    session: ActiveSession,
    res: ActionResult,
    gifDurationMs: number
  ): Promise<void> {
    const { state, boardMessage } = session;

    // 1) Wait for the first GIF + TTS to finish BEFORE allowing any interaction or next transition!
    await this.waitForGifAndVoice(state, gifDurationMs);

    // 2) Play queued Reload Rack (27f) or Round Clear + Reload (35f) cutscene!
    if (res.hasPendingTransition && state.pendingTransition && boardMessage) {
      const transRes = applyPendingTransition(state);
      if (transRes.ok) {
        this.voice.prefetchTts(state.guildId, transRes.ttsNarration);
        const { payload, media } = this.buildPayloadWithMeta(state, true);
        try {
          await boardMessage.edit(payload);
        } catch (err) {
          console.error('[board-edit] Failed rendering reload/round transition:', err);
          return;
        }
        this.triggerSyncedAudio(state, transRes);
        await this.waitForGifAndVoice(state, media.durationMs);
      }
    }

    // 3) Hand off to Dealer AI or cleanly unlock controls for the next human turn!
    if (state.phase === 'playing' && state.players[state.currentTurn]?.isBot) {
      await this.runDealerTurnLoop(session);
    } else {
      await this.unlockControlsInPlace(session);
    }
  }

  async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    if (interaction.commandName !== 'coquay') return;
    const sub = interaction.options.getSubcommand();

    if (sub === 'luat') {
      await interaction.reply({
        embeds: [this.buildRulesEmbed()],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (sub === 'dong') {
      await this.handleCloseCommand(interaction);
      return;
    }

    if (sub === 'voice') {
      await this.handleVoiceSlashCommand(interaction);
      return;
    }

    if (sub === 'bxh') {
      await this.handleLeaderboardCommand(interaction);
      return;
    }

    if (sub === 'diemdanh') {
      await this.handleDailyCommand(interaction);
      return;
    }

    // solo, pvp, or multi -> ALL start in Pre-Game Ready Lobby!
    const channelId = interaction.channelId;
    const existing = this.sessionsByChannel.get(channelId);
    if (existing && existing.state.phase !== 'finished') {
      await interaction.reply({
        content:
          'Kênh này đang có một bàn Cò Quay Shotgun hoạt động rồi! Hãy chơi tiếp trên bàn đó hoặc dùng `/coquay dong` để dọn bàn.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (existing) {
      this.deleteSession(channelId);
    }

    const enablePenalty = interaction.options.getBoolean('hinh_phat') ?? true;
    const betAmount = Math.max(0, interaction.options.getInteger('cuoc') ?? 0);
    const defaultRounds: 1 | 3 = sub === 'multi' ? 1 : 3;
    const rawRounds = interaction.options.getInteger('so_hiep');
    const maxRounds: 1 | 3 = rawRounds === 1 ? 1 : rawRounds === 3 ? 3 : defaultRounds;
    const maxPlayers =
      sub === 'multi'
        ? Math.min(4, Math.max(2, interaction.options.getInteger('so_nguoi') ?? 4))
        : 2;

    const hostName = getDisplayName(interaction.member, interaction.user.username);
    const guildId = interaction.guildId ?? undefined;

    // Validate host's point balance if betting > 0
    const hostBalance = this.economy.getBalance(guildId, interaction.user.id, hostName);
    if (betAmount > 0 && hostBalance < betAmount) {
      await interaction.reply({
        content: `Bạn không đủ điểm để mở kèo cược **${betAmount.toLocaleString('vi-VN')} điểm** (Hiện có: **${hostBalance.toLocaleString('vi-VN')} điểm**). Dùng \`/coquay diemdanh\` để nhận thêm điểm!`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let invitedOpponent: { id: string; name: string } | undefined;
    if (sub === 'pvp') {
      const oppUser = interaction.options.getUser('doi_thu');
      if (oppUser) {
        if (oppUser.bot) {
          await interaction.reply({
            content: 'Không thách đấu bot khác được! Dùng `/coquay solo` để đấu với Chủ Sòng.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (oppUser.id === interaction.user.id) {
          await interaction.reply({
            content: 'Muốn solo thì dùng `/coquay solo`, đừng tự thách đấu PvP với chính mình!',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        invitedOpponent = { id: oppUser.id, name: oppUser.username };
      }
    }

    await interaction.deferReply();

    // Auto-join host's voice channel if they are currently in voice
    const hostVoice = getMemberVoiceChannel(interaction.member);
    if (hostVoice && guildId) {
      await this.voice.joinChannel(hostVoice);
    }

    const matchId = crypto.randomBytes(4).toString('hex');
    const mode = sub === 'solo' ? 'dealer' : sub === 'multi' ? 'multi' : 'pvp';
    const state = createMatch({
      matchId,
      channelId,
      guildId,
      hostId: interaction.user.id,
      hostName,
      mode,
      invitedOpponent,
      maxRounds,
      maxPlayers,
      betAmount,
      enablePenalty,
    });

    const { payload } = this.buildPayloadWithMeta(state, false);
    const replyMsg = await interaction.editReply(payload);
    state.messageId = replyMsg.id;

    if (guildId && this.voice.isConnected(guildId)) {
      const betSpeak =
        betAmount > 0 ? ` Mức cược ${betAmount} điểm một người.` : '';
      const lobbyIntro =
        mode === 'dealer'
          ? `Bàn Cò Quay solo đã mở!${betSpeak} ${hostName}, hãy nhập tên và bấm sẵn sàng để đối đầu Chủ Sòng.`
          : mode === 'multi'
            ? `Bàn Cò Quay Multiplayer tối đa ${maxPlayers} người đã mở!${betSpeak} Mọi người bấm nhập tên và sẵn sàng ngay nào!`
            : `Bàn Cò Quay 1 đấu 1 đã mở!${betSpeak} Cả hai người hãy nhập tên và bấm sẵn sàng.`;
      this.voice.speakVietnamese(guildId, lobbyIntro);
    }

    const session: ActiveSession = {
      state,
      dealerMemory: createDealerMemory(),
      boardMessage: replyMsg,
      busy: false,
      lastPrivateMsg: new Map(),
    };
    this.sessionsByChannel.set(channelId, session);
    this.sessionsByMatchId.set(matchId, session);
  }

  private async handleLeaderboardCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    await interaction.deferReply();
    const guildId = interaction.guildId ?? undefined;
    const callerName = getDisplayName(interaction.member, interaction.user.username);
    const callerBalance = this.economy.getBalance(guildId, interaction.user.id, callerName);
    const entries = this.economy.getTopLeaderboard(guildId, 10);
    const callerRank = this.economy.getPlayerRank(guildId, interaction.user.id);
    const serverName = interaction.guild?.name ?? 'CÒ QUAY';

    const payload = buildLeaderboardPayload({
      entries,
      serverName,
      callerRank,
      callerBalance,
    });
    await interaction.editReply(payload);
  }

  private async handleDailyCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    const guildId = interaction.guildId ?? undefined;
    const name = getDisplayName(interaction.member, interaction.user.username);
    const res = this.economy.claimDaily(guildId, interaction.user.id, name);

    if (res.ok) {
      const msg = res.isBailout
        ? `${pxText('px_crown', '[CỨU TRỢ]')} Cháy túi rồi à? Chủ Sòng tài trợ khẩn cấp **+${res.added.toLocaleString('vi-VN')} điểm**! Số dư hiện tại: **${res.balance.toLocaleString('vi-VN')} điểm**.`
        : `${pxText('px_crown', '[ĐIỂM DANH]')} Điểm danh thành công! Nhận ngay **+${res.added.toLocaleString('vi-VN')} điểm**. Số dư hiện tại: **${res.balance.toLocaleString('vi-VN')} điểm**.`;
      await interaction.reply({ content: msg, flags: MessageFlags.Ephemeral });
      return;
    }

    const hrs = Math.ceil((res.remainingMs ?? 0) / (60 * 60 * 1000));
    await interaction.reply({
      content: `Bạn đã điểm danh hôm nay rồi (còn khoảng **${hrs} giờ** nữa). Số dư hiện tại: **${res.balance.toLocaleString('vi-VN')} điểm**.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  private async handleVoiceSlashCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({
        content: 'Tính năng Voice SFX & Thuyết minh chỉ dùng được trong server Discord.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const activeSession = this.sessionsByChannel.get(interaction.channelId);
    if (
      activeSession &&
      activeSession.state.phase === 'playing' &&
      getPlayerSeatById(activeSession.state, interaction.user.id) === null
    ) {
      await interaction.reply({
        content: 'Bàn này đang có người chơi khác thi đấu — bạn không thể đổi Voice của họ!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (this.voice.isConnected(interaction.guildId)) {
      this.voice.leaveGuild(interaction.guildId);
      if (activeSession?.boardMessage) {
        await this.unlockControlsInPlace(activeSession);
      }
      await interaction.reply({
        content: `${pxText('px_voice', '[VOICE]')} Bot đã rời kênh Voice.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const vc = getMemberVoiceChannel(interaction.member);
    if (!vc) {
      await interaction.reply({
        content: 'Bạn hãy vào một kênh Voice trước rồi bấm lại để bot phát tiếng súng + thuyết minh!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const joined = await this.voice.joinChannel(vc);
    if (!joined.ok) {
      await interaction.editReply(joined.error ?? 'Không thể kết nối Voice.');
      return;
    }

    this.voice.scheduleSyncedAudio(interaction.guildId, {
      sfx: 'reload',
      delayMs: 100,
      tts: 'Đã kết nối âm thanh và bình luận viên Cò Quay Shotgun!',
    });
    if (activeSession?.boardMessage) {
      await this.unlockControlsInPlace(activeSession);
    }
    await interaction.editReply(
      `${pxText('px_voice', '[VOICE]')} Đã vào kênh **${vc.name}** — tiếng súng đồng bộ GIF và bình luận tiếng Việt đã bật!`
    );
  }

  private async handleCloseCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const session = this.sessionsByChannel.get(interaction.channelId);
    if (!session) {
      await interaction.reply({
        content: 'Không có bàn Cò Quay Shotgun nào đang mở trong kênh này.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const isParticipant = getPlayerSeatById(session.state, interaction.user.id) !== null;
    const isAdmin = Boolean(
      interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)
    );
    if (!isParticipant && !isAdmin && session.state.phase !== 'finished') {
      await interaction.reply({
        content: 'Chỉ người đang chơi trong bàn hoặc quản trị kênh mới có quyền dẹp bàn!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (session.boardMessage) {
      try {
        await session.boardMessage.edit({
          components: [],
          content: '_Bàn Cò Quay Shotgun đã đóng._',
        });
      } catch {
        // Ignore if message was already deleted
      }
    }

    this.deleteSession(interaction.channelId);
    await interaction.reply({
      content: 'Đã dọn sạch bàn Cò Quay Shotgun trong kênh này.',
      flags: MessageFlags.Ephemeral,
    });
  }

  /**
   * Strict participant guard: blocks outsiders from touching ANY control on an active/finished table.
   */
  private isAuthorizedOnBoard(
    state: GameState,
    userId: string,
    action: string
  ): { allowed: boolean; reason?: string } {
    if (state.phase === 'lobby') {
      const seat = getPlayerSeatById(state, userId);

      if (action === 'cancel' || action === 'start_now') {
        if (state.players[0].id !== userId) {
          return {
            allowed: false,
            reason:
              action === 'cancel'
                ? 'Chỉ chủ bàn mới hủy phòng chờ được.'
                : 'Chỉ chủ bàn mới bấm Bắt Đầu Ngay được.',
          };
        }
        return { allowed: true };
      }

      if (action === 'ready_modal') {
        if (seat !== null) return { allowed: true };
        if (state.mode === 'dealer') {
          return {
            allowed: false,
            reason: `Bàn solo này là của ${state.players[0].name} đấu với Chủ Sòng!`,
          };
        }
        const hasOpenSeat = state.players.some((p) => !p.id);
        if (!hasOpenSeat) {
          return {
            allowed: false,
            reason: 'Bàn đã đủ người ngồi rồi!',
          };
        }
        return { allowed: true };
      }

      if (action === 'unready') {
        if (seat === null) {
          return { allowed: false, reason: 'Bạn chưa ngồi trong bàn này.' };
        }
        return { allowed: true };
      }

      if (seat === null) {
        return {
          allowed: false,
          reason: 'Bấm [Nhập Tên & Sẵn Sàng] để tham gia bàn này trước!',
        };
      }
      return { allowed: true };
    }

    // Playing or Finished phase: STRICTLY only seated players!
    const seat = getPlayerSeatById(state, userId);
    if (seat === null) {
      return {
        allowed: false,
        reason:
          'Bàn này đang có người chơi khác thi đấu — bạn không thể thao tác vào bàn của họ!',
      };
    }
    return { allowed: true };
  }

  async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    const parsed = parseCustomId(interaction.customId);
    if (!parsed || parsed.action !== 'ready_modal') return;

    const session = this.sessionsByMatchId.get(parsed.matchId);
    if (!session) {
      await interaction.reply({
        content: 'Bàn này đã hết hạn hoặc bị đóng. Dùng `/coquay` để mở bàn mới!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const { state } = session;
    const userId = interaction.user.id;
    const auth = this.isAuthorizedOnBoard(state, userId, 'ready_modal');
    if (!auth.allowed) {
      await interaction.reply({
        content: auth.reason ?? 'Bạn không thể đăng ký vào bàn này!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (session.busy) {
      await interaction.reply({
        content: 'Bàn đang xử lý, đợi 1 giây rồi bấm lại nhé!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const rawName = interaction.fields.getTextInputValue(READY_NAME_INPUT_ID);

    // Check bet balance before accepting Ready!
    if (state.betAmount > 0) {
      const bal = this.economy.getBalance(state.guildId, userId, rawName);
      if (bal < state.betAmount) {
        await interaction.reply({
          content: `Bàn này cược **${state.betAmount.toLocaleString('vi-VN')} điểm**, bạn mới có **${bal.toLocaleString('vi-VN')} điểm**. Dùng \`/coquay diemdanh\` để nhận thêm điểm!`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    session.busy = true;
    try {
      const res = setPlayerNameAndReady(state, userId, rawName);
      if (!res.ok) {
        await interaction.reply({
          content: res.error ?? 'Không thể xác nhận sẵn sàng.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      // ACK Discord IMMEDIATELY (<50ms) BEFORE joining voice or rendering GIFs!
      if (interaction.isFromMessage()) {
        await interaction.deferUpdate();
      } else {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }

      if (state.guildId && !this.voice.isConnected(state.guildId)) {
        const vc = getMemberVoiceChannel(interaction.member);
        if (vc) {
          await this.voice.joinChannel(vc).catch(() => false);
        }
      }

      const matchJustStarted = state.phase === 'playing';
      this.voice.prefetchTts(state.guildId, res.ttsNarration);

      // If match just started -> lock controls while the 27f Reload Shuffle GIF + TTS play!
      const { payload, media } = this.buildPayloadWithMeta(state, matchJustStarted);
      if (interaction.isFromMessage()) {
        await interaction.editReply(payload);
      } else {
        if (session.boardMessage) {
          await session.boardMessage.edit(payload);
        }
        await interaction.deleteReply().catch(() => {});
      }

      this.triggerSyncedAudio(state, res);

      if (matchJustStarted) {
        await this.completeActionLifecycle(session, res, media.durationMs);
      }
    } finally {
      session.busy = false;
    }
  }

  async handleComponentInteraction(
    interaction: ButtonInteraction | StringSelectMenuInteraction
  ): Promise<void> {
    const parsed = parseCustomId(interaction.customId);
    if (!parsed) return;

    const session = this.sessionsByMatchId.get(parsed.matchId);
    if (!session) {
      await interaction.reply({
        content: 'Bàn này đã hết hạn hoặc bị đóng. Dùng `/coquay` để mở bàn mới!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const { state } = session;
    const userId = interaction.user.id;

    // 0) STRICT PARTICIPANT LOCK
    const auth = this.isAuthorizedOnBoard(state, userId, parsed.action);
    if (!auth.allowed) {
      await interaction.reply({
        content: auth.reason ?? 'Bạn không phải người chơi trong bàn này!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (session.busy && parsed.action !== 'bag_info') {
      await interaction.reply({
        content: 'Đợi hoạt ảnh GIF và giọng bình luận chạy xong lượt này đã nào!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const displayName = getDisplayName(interaction.member, interaction.user.username);

    // 1) Pre-Game Ready Modal
    if (parsed.action === 'ready_modal' && interaction.isButton()) {
      const seat = getPlayerSeatById(state, userId);
      const existingName = seat !== null ? state.players[seat].name : '';
      const prefill =
        existingName &&
        existingName !== 'Chờ đối thủ' &&
        !existingName.startsWith('Ghế trống')
          ? existingName
          : displayName;
      await interaction.showModal(buildReadyNameModal(state.matchId, prefill));
      return;
    }

    // 2) Start Multi Match Early (when >= 2 players are ready)
    if (parsed.action === 'start_now' && interaction.isButton()) {
      session.busy = true;
      try {
        const res = startMultiMatchNow(state, userId);
        if (!res.ok) {
          await interaction.reply({
            content: res.error ?? 'Chưa thể bắt đầu.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.deferUpdate();
        this.voice.prefetchTts(state.guildId, res.ttsNarration);
        const { payload, media } = this.buildPayloadWithMeta(state, true);
        await interaction.editReply(payload);
        this.triggerSyncedAudio(state, res);
        await this.completeActionLifecycle(session, res, media.durationMs);
      } finally {
        session.busy = false;
      }
      return;
    }

    // 3) Pre-Game Unready toggle
    if (parsed.action === 'unready' && interaction.isButton()) {
      session.busy = true;
      try {
        const res = togglePlayerUnready(state, userId);
        if (!res.ok) {
          await interaction.reply({
            content: res.error ?? 'Không thể bỏ sẵn sàng.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.deferUpdate();
        await interaction.editReply(this.buildPayloadWithMeta(state, false).payload);
      } finally {
        session.busy = false;
      }
      return;
    }

    // 4) Ephemeral bag inspector
    if (parsed.action === 'bag_info') {
      await this.sendBagInfoEphemeral(interaction, state);
      return;
    }

    // 5) Voice SFX + TTS Toggle
    if (parsed.action === 'voice_toggle' && interaction.isButton()) {
      await this.handleVoiceButton(session, interaction);
      return;
    }

    // 6) Cancel Lobby
    if (parsed.action === 'cancel') {
      this.deleteSession(state.channelId);
      await interaction.update({
        content: '_Chủ bàn đã dẹp súng, hủy phòng chờ._',
        embeds: [],
        files: [],
        attachments: [],
        components: [],
      });
      return;
    }

    // 7) Close Finished Table
    if (parsed.action === 'close') {
      this.deleteSession(state.channelId);
      await interaction.update({ components: [] });
      return;
    }

    // 8) Rematch -> returns to Pre-Game Ready Lobby on the EXACT same board message
    if (parsed.action === 'rematch') {
      session.busy = true;
      try {
        const oldP0 = state.players[0];
        const oldP1 = state.players[1];
        const nextState = createMatch({
          matchId: state.matchId,
          channelId: state.channelId,
          guildId: state.guildId,
          hostId: oldP0.id,
          hostName: oldP0.name,
          mode: state.mode,
          invitedOpponent:
            state.mode === 'pvp' && oldP1 && !oldP1.isBot
              ? { id: oldP1.id, name: oldP1.name }
              : undefined,
          maxRounds: state.maxRounds === 1 ? 1 : 3,
          maxPlayers: state.maxPlayers,
          betAmount: state.betAmount,
          enablePenalty: state.enablePenalty,
        });
        nextState.messageId = state.messageId;
        nextState.lastVisual.seq = state.lastVisual.seq + 1;

        await interaction.deferUpdate();
        session.state = nextState;
        session.dealerMemory = createDealerMemory();
        await interaction.editReply(this.buildPayloadWithMeta(session.state, false).payload);
        if (session.state.guildId && this.voice.isConnected(session.state.guildId)) {
          this.voice.speakVietnamese(
            session.state.guildId,
            'Mở kèo tái đấu! Mọi người bấm nhập tên và sẵn sàng để nạp đạn ván mới.'
          );
        }
      } finally {
        session.busy = false;
      }
      return;
    }

    // 9) Forfeit
    if (parsed.action === 'forfeit') {
      session.busy = true;
      try {
        const seat = getPlayerSeatById(state, userId)!;
        const quitter = state.players[seat];
        quitter.hp = 0;

        const alive = getAliveSeats(state);
        if (alive.length <= 1) {
          const winSeat = alive[0] ?? getOpponentSeat(seat, state);
          state.phase = 'finished';
          state.winnerSeat = winSeat;
          state.loserSeat = seat;
          state.feed = pushFeed(
            state.feed,
            `[XIN THUA] ${quitter.name} giơ cờ trắng — ${state.players[winSeat].name} thắng áp đảo!`
          );
          state.lastVisual = {
            kind: 'victory',
            actorSeat: winSeat,
            targetSeat: seat,
            seq: state.lastVisual.seq + 1,
          };
          await interaction.deferUpdate();
          this.settleIfFinished(state);
          const tts = `${quitter.name} đã xin thua! ${state.players[winSeat].name} giành chiến thắng chung cuộc.`;
          this.voice.prefetchTts(state.guildId, tts);
          await interaction.editReply(this.buildPayloadWithMeta(state, false).payload);
          this.triggerSyncedAudio(state, { ttsNarration: tts });
        } else {
          await interaction.deferUpdate();
          // Multi with >= 2 others still alive
          state.feed = pushFeed(
            state.feed,
            `[BỎ CUỘC] ${quitter.name} rút lui! Còn ${alive.length} người tiếp tục chiến đấu.`
          );
          if (state.currentTurn === seat) {
            state.currentTurn = getOpponentSeat(seat, state);
          }
          state.lastVisual = {
            kind: 'idle',
            actorSeat: state.currentTurn,
            seq: state.lastVisual.seq + 1,
          };
          await interaction.editReply(this.buildPayloadWithMeta(state, false).payload);
        }
      } finally {
        session.busy = false;
      }
      return;
    }

    // 10) Cancel Adrenaline sub-menu
    if (parsed.action === 'cancel_adrenaline') {
      if (getPlayerSeatById(state, userId) !== state.currentTurn) {
        await interaction.reply({ content: 'Chưa tới lượt bạn!', flags: MessageFlags.Ephemeral });
        return;
      }
      state.pendingAdrenaline = false;
      await interaction.update({
        components: buildBoardComponents(state, {
          lockControls: false,
          voiceChannelName: this.voice.getConnectedChannelName(state.guildId),
        }),
      });
      return;
    }

    // 11) Shoot Self / Shoot Opponent / Shoot Specific Seat (Multi)
    if (
      parsed.action === 'shoot_opp' ||
      parsed.action === 'shoot_self' ||
      parsed.action.startsWith('shoot_seat_')
    ) {
      session.busy = true;
      try {
        let target: 'self' | 'opponent' | number = 'opponent';
        if (parsed.action === 'shoot_self') {
          target = 'self';
        } else if (parsed.action.startsWith('shoot_seat_')) {
          target = Number(parsed.action.replace('shoot_seat_', ''));
        }

        const res = shootShotgun(state, userId, target);
        if (!res.ok) {
          await interaction.reply({
            content: res.error ?? 'Không thể bắn.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        session.dealerMemory.knownCurrentShell = null;
        if (state.spentShells.length === 0) {
          session.dealerMemory.knownPositions.clear();
        }

        await interaction.deferUpdate();
        this.settleIfFinished(state);
        this.voice.prefetchTts(state.guildId, res.ttsNarration);

        // Lock controls while the play-once shot GIF + gunshot SFX + TTS play!
        const shouldLock = state.phase === 'playing';
        const { payload, media } = this.buildPayloadWithMeta(state, shouldLock);
        await interaction.editReply(payload);

        // Fire synced SFX right on muzzle flash frame (~600ms) + randomized TTS!
        this.triggerSyncedAudio(state, res);

        if (shouldLock) {
          await this.completeActionLifecycle(session, res, media.durationMs);
        }
      } finally {
        session.busy = false;
      }
      return;
    }

    // 12) Use Item or Steal Item via Adrenaline
    if (
      (parsed.action === 'use_item' || parsed.action === 'steal_item') &&
      interaction.isStringSelectMenu()
    ) {
      session.busy = true;
      try {
        let res: ActionResult;
        let usedItemId: ItemId;

        if (parsed.action === 'steal_item') {
          const rawVal = interaction.values[0];
          const [seatStr, itemStr] = rawVal.includes(':')
            ? rawVal.split(':')
            : [undefined, rawVal];
          usedItemId = itemStr as ItemId;
          res = useItem(state, userId, 'adrenaline', {
            stealItemId: usedItemId,
            stealFromSeat: seatStr !== undefined ? Number(seatStr) : undefined,
          });
        } else {
          usedItemId = interaction.values[0] as ItemId;
          res = useItem(state, userId, usedItemId);
        }

        if (!res.ok) {
          await interaction.reply({
            content: res.error ?? 'Không thể dùng món này.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        // If Adrenaline just opened the steal menu, update components immediately without animation lock
        if (state.pendingAdrenaline) {
          await interaction.update({
            components: buildBoardComponents(state, {
              lockControls: false,
              voiceChannelName: this.voice.getConnectedChannelName(state.guildId),
            }),
          });
          return;
        }

        if (usedItemId === 'beer' || usedItemId === 'inverter') {
          session.dealerMemory.knownCurrentShell = null;
        }

        await interaction.deferUpdate();
        this.settleIfFinished(state);
        this.voice.prefetchTts(state.guildId, res.ttsNarration);

        const shouldLock = state.phase === 'playing';
        const { payload, media } = this.buildPayloadWithMeta(state, shouldLock);
        await interaction.editReply(payload);

        this.triggerSyncedAudio(state, res);

        // Deliver private ephemeral intel card right away so the player can read it while animation plays!
        if (res.privateIntel) {
          await this.deliverPrivateIntel(session, interaction, res.privateIntel);
        }

        if (shouldLock) {
          await this.completeActionLifecycle(session, res, media.durationMs);
        }
      } finally {
        session.busy = false;
      }
    }
  }

  private async handleVoiceButton(
    session: ActiveSession,
    interaction: ButtonInteraction
  ): Promise<void> {
    const { state } = session;
    if (!state.guildId) {
      await interaction.reply({
        content: 'Voice SFX & TTS chỉ hoạt động trong server Discord.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (this.voice.isConnected(state.guildId)) {
      this.voice.leaveGuild(state.guildId);
      await interaction.update({
        components: buildBoardComponents(state, {
          lockControls: false,
          voiceChannelName: null,
        }),
      });
      return;
    }

    const vc = getMemberVoiceChannel(interaction.member);
    if (!vc) {
      await interaction.reply({
        content: 'Hãy vào một kênh Voice trước rồi bấm lại nút Voice + TTS!',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    session.busy = true;
    try {
      await interaction.deferUpdate();
      const joined = await this.voice.joinChannel(vc);
      if (!joined.ok) {
        await interaction.followUp({
          content: joined.error ?? 'Không vào được kênh Voice.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.editReply({
        components: buildBoardComponents(state, {
          lockControls: false,
          voiceChannelName: vc.name,
        }),
      });
      this.voice.scheduleSyncedAudio(state.guildId, {
        sfx: 'reload',
        delayMs: 120,
        tts: 'Đã bật tiếng súng đồng bộ và thuyết minh tiếng Việt!',
      });
    } finally {
      session.busy = false;
    }
  }

  private async deliverPrivateIntel(
    session: ActiveSession,
    interaction: ButtonInteraction | StringSelectMenuInteraction,
    intel: PrivateIntel
  ): Promise<void> {
    const payload = buildPrivateIntelPayload(intel);
    const prev = session.lastPrivateMsg.get(intel.recipientId);

    if (prev) {
      session.lastPrivateMsg.delete(intel.recipientId);
      await prev.interaction.webhook.deleteMessage(prev.messageId).catch(() => {});
    }

    const msg = await interaction.followUp({
      ...payload,
      flags: MessageFlags.Ephemeral,
    });
    session.lastPrivateMsg.set(intel.recipientId, {
      interaction,
      messageId: msg.id,
    });
  }

  private async runDealerTurnLoop(session: ActiveSession): Promise<void> {
    const { state, boardMessage } = session;
    if (!boardMessage) return;

    let safetyCounter = 0;
    while (
      state.phase === 'playing' &&
      state.players[state.currentTurn]?.isBot &&
      safetyCounter < 12
    ) {
      safetyCounter++;
      await sleep(750);

      if (state.phase !== 'playing' || !state.players[state.currentTurn]?.isBot) {
        break;
      }

      const move = decideDealerMove(state, session.dealerMemory);
      let res: ActionResult;

      if (move.type === 'item') {
        const itemRes = useItem(state, 'DEALER_BOT', move.itemId, {
          stealItemId: move.stealItemId,
        });
        if (!itemRes.ok) {
          res = shootShotgun(state, 'DEALER_BOT', 'opponent');
        } else {
          res = itemRes;
          if (res.privateIntel?.kind === 'magnifying_glass' && res.privateIntel.shellType) {
            session.dealerMemory.knownCurrentShell = res.privateIntel.shellType;
          } else if (
            res.privateIntel?.kind === 'burner_phone' &&
            res.privateIntel.shellType &&
            res.privateIntel.shellPosition
          ) {
            const targetLen = state.chamber.length - (res.privateIntel.shellPosition - 1);
            session.dealerMemory.knownPositions.set(targetLen, res.privateIntel.shellType);
          } else if (move.itemId === 'inverter' && session.dealerMemory.knownCurrentShell) {
            session.dealerMemory.knownCurrentShell =
              session.dealerMemory.knownCurrentShell === 'live' ? 'blank' : 'live';
          } else if (move.itemId === 'beer') {
            session.dealerMemory.knownCurrentShell = null;
          }
        }
      } else {
        res = shootShotgun(state, 'DEALER_BOT', move.target);
        session.dealerMemory.knownCurrentShell = null;
        if (state.spentShells.length === 0) {
          session.dealerMemory.knownPositions.clear();
        }
      }

      this.settleIfFinished(state);
      this.voice.prefetchTts(state.guildId, res.ttsNarration);

      const stillLocked = state.phase === 'playing';
      const { payload, media } = this.buildPayloadWithMeta(state, stillLocked);
      try {
        await boardMessage.edit(payload);
      } catch (err) {
        console.error('[board-edit] Failed updating dealer turn:', err);
        break;
      }

      this.triggerSyncedAudio(state, res);

      // Wait for Dealer's GIF + Voice to finish completely!
      await this.waitForGifAndVoice(state, media.durationMs);

      // Play Reload / Next-Round cutscene if Dealer's action emptied rack or ended round!
      if (res.hasPendingTransition && state.pendingTransition) {
        const transRes = applyPendingTransition(state);
        if (transRes.ok) {
          this.voice.prefetchTts(state.guildId, transRes.ttsNarration);
          const transRender = this.buildPayloadWithMeta(state, true);
          try {
            await boardMessage.edit(transRender.payload);
          } catch (err) {
            console.error('[board-edit] Failed rendering dealer transition:', err);
            break;
          }
          this.triggerSyncedAudio(state, transRes);
          await this.waitForGifAndVoice(state, transRender.media.durationMs);
        }
      }
    }

    // Unlock buttons cleanly for the human player once Dealer finishes!
    if (state.phase === 'playing' && !state.players[state.currentTurn]?.isBot) {
      await this.unlockControlsInPlace(session);
    }
  }

  private async sendBagInfoEphemeral(
    interaction: ButtonInteraction | StringSelectMenuInteraction,
    state: GameState
  ): Promise<void> {
    const seat = getPlayerSeatById(state, interaction.user.id);
    const itemsList =
      seat !== null && state.players[seat].items.length > 0
        ? state.players[seat].items
            .map(
              (id) =>
                `${pxText(ITEM_PIXEL_EMOJI[id], '•')} **${ITEM_CATALOG[id].name}** — ${ITEM_CATALOG[id].description}`
            )
            .join('\n')
        : '_Bạn chưa có món đồ nào trên bàn._';

    const embed = new EmbedBuilder()
      .setColor(0x39ff14)
      .setTitle('TÚI ĐỒ CỦA BẠN & LUẬT NHANH')
      .setDescription(
        [
          '**Vật phẩm hiện có:**',
          itemsList,
          '',
          '**Nhắc nhanh:**',
          `${pxText('px_shell_live', '[ĐỎ]')} **Đạn Đỏ** = nổ thật (-1 tim, hoặc -2 tim nếu đã cưa nòng) và **đổi lượt**.`,
          `${pxText('px_shell_blank', '[XANH]')} **Đạn Xanh** = đạn giả (không mất máu) và **cũng đổi lượt**!`,
          `${pxText('px_cuff', '[CÒNG]')} **Còng Tay** = cách duy nhất khóa đối thủ mất lượt kế tiếp.`,
          `${pxText('px_alert', '[SINH TỬ]')} **Cắt Dây**: Khi xuống ngưỡng sinh tử, không thể hồi máu nữa.`,
        ].join('\n')
      );

    await interaction.reply({
      embeds: [embed],
      flags: MessageFlags.Ephemeral,
    });
  }

  private buildRulesEmbed(): EmbedBuilder {
    const catalogLines = Object.values(ITEM_CATALOG).map(
      (item) =>
        `${pxText(ITEM_PIXEL_EMOJI[item.id], '•')} **${item.name}** — ${item.description}`
    );

    return new EmbedBuilder()
      .setColor(0x39ff14)
      .setTitle('LUẬT CHƠI CÒ QUAY SHOTGUN')
      .setDescription(
        [
          'Đấu trí sinh tồn trên **1 bàn chơi trực tiếp duy nhất** — Hỗ trợ **Solo**, **1v1 PvP**, **Multiplayer 2–4 người**, **Đấu 1 Hiệp / 3 Hiệp**, **Cược Điểm & Bảng Xếp Hạng**!',
          '',
          `${pxText('px_alert', '[MẸO GIF]')} **Để GIF tự chạy mượt không cần rê chuột:** Vào **Cài đặt Discord → Trợ năng (Accessibility) → Bật "Tự động phát ảnh GIF khi mở Discord"**.`,
          '',
          '**1. Chế độ chơi & Lệnh nhanh:**',
          `${pxText('px_join', '[CHƠI]')} \`/coquay solo\`, \`/coquay pvp\`, \`/coquay multi\` (hỗ trợ \`so_hiep: 1 hoặc 3\`, \`cuoc: số điểm\`).`,
          `${pxText('px_crown', '[BXH]')} \`/coquay bxh\` xem Top cao thủ · \`/coquay diemdanh\` nhận +500 điểm mỗi ngày.`,
          `${pxText('px_shell_live', '[ĐỎ]')} **Đạn Đỏ & Đạn Xanh:** Mọi phát bắn đều **đổi lượt** (chỉ **Còng Tay** mới khóa lượt đối thủ).`,
          `${pxText('px_voice', '[VOICE]')} **Voice SFX + Thuyết Minh:** Vào kênh Voice để nghe tiếng súng đồng bộ GIF và bình luận tiếng Việt!`,
          '',
          '**2. Kho 10 vật phẩm:**',
          ...catalogLines,
        ].join('\n')
      );
  }
}
