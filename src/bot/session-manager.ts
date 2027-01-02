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
  setPlayerReadyForNextRound,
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
import {
  EconomyStore,
  RANK_STAKE_POINTS,
  RANK_TIERS,
  getRankTierById,
} from '../game/economy';
import {
  DEFAULT_AVATAR_SPRITE,
  ITEM_CATALOG,
  isValidAvatarSprite,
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
  buildProfileEditorPayload,
  buildProfileNameModal,
  buildRankProfilePayload,
  parseCustomId,
  parseProfileCustomId,
} from './board-payload';
import { ITEM_PIXEL_EMOJI, pxText, rankPixelEmoji } from './pixel-emojis';
import { VoiceSfxManager } from './voice-sfx';
import type { RenderedBoardMedia } from '../render/board-renderer';

interface ProfileDraft {
  name: string;
  avatarSprite: string;
  isFirstSetup: boolean;
}

interface ActiveSession {
  state: GameState;
  dealerMemory: DealerMemory;
  boardMessage?: Message;
  /** Tracks whether the currently displayed boardMessage holds an animated GIF (true) or static PNG (false) */
  currentMediaIsGif: boolean;
  /** Per-user latest ephemeral intel message (deleted cleanly before sending fresh intel at bottom!) */
  lastPrivateMsg: Map<
    string,
    { interaction: ButtonInteraction | StringSelectMenuInteraction; messageId: string }
  >;
  busy: boolean;
}

const SESSION_IDLE_TTL_MS = 20 * 60 * 1000;
const GIF_BUFFER_MS = 250;
const MAX_AUDIO_LOCK_WAIT_MS = 8500;

/**
 * Estimates Discord client GIF startup latency (Gateway MESSAGE_CREATE + CDN fetch + first-frame decode)
 * relative to near-instant (~50ms) Discord Voice UDP playback, so SFX/TTS lands tightly on the visual frame.
 */
function computeClientGifLeadMs(
  media?: Pick<RenderedBoardMedia, 'isAnimated' | 'buffer'>
): number {
  if (!media || !media.isAnimated) return 0;
  const kb = media.buffer.length / 1024;
  return Math.min(850, Math.round(420 + kb * 0.55));
}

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
  private readonly profileDrafts = new Map<string, ProfileDraft>();
  readonly voice = new VoiceSfxManager();
  readonly economy = new EconomyStore();
  private cleanupTimer?: NodeJS.Timeout;

  private draftKey(guildId: string | undefined, userId: string): string {
    return `${guildId || 'global'}:${userId}`;
  }

  private getOrInitProfileDraft(
    guildId: string | undefined,
    userId: string,
    fallbackName: string
  ): ProfileDraft {
    const key = this.draftKey(guildId, userId);
    const saved = this.economy.getProfile(guildId, userId);
    const existing = this.profileDrafts.get(key);
    if (existing) return existing;
    const draft: ProfileDraft = {
      name: (saved?.name || fallbackName).trim().slice(0, 18) || 'Người Chơi',
      avatarSprite: saved?.avatarSprite || DEFAULT_AVATAR_SPRITE,
      isFirstSetup: !saved?.isSetup,
    };
    this.profileDrafts.set(key, draft);
    return draft;
  }

  private getPlayerProfileOrFallback(
    guildId: string | undefined,
    userId: string,
    fallbackName: string
  ): { name: string; avatarSprite: string; hasSavedProfile: boolean } {
    const saved = this.economy.getProfile(guildId, userId);
    if (saved?.isSetup) {
      return {
        name: saved.name,
        avatarSprite: isValidAvatarSprite(saved.avatarSprite)
          ? saved.avatarSprite
          : DEFAULT_AVATAR_SPRITE,
        hasSavedProfile: true,
      };
    }
    return {
      name: fallbackName.trim().slice(0, 18) || 'Người Chơi',
      avatarSprite: DEFAULT_AVATAR_SPRITE,
      hasSavedProfile: false,
    };
  }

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

  private deleteSession(channelId: string, keepVoice = false): void {
    const existing = this.sessionsByChannel.get(channelId);
    if (!existing) return;
    this.sessionsByChannel.delete(channelId);
    this.sessionsByMatchId.delete(existing.state.matchId);
    this.voice.clearMatchVoices(existing.state.matchId);
    if (
      !keepVoice &&
      existing.state.guildId &&
      !this.hasOtherSessionsInGuild(existing.state.guildId, channelId)
    ) {
      this.voice.leaveGuild(existing.state.guildId);
    }
  }

  private getPlayerRankSnapshot(
    guildId: string | undefined,
    userId: string,
    name: string
  ): { rankTierId: number; rankPoints: number } {
    const pts = this.economy.getPlayerPoints(guildId, userId, name);
    const tier = this.economy.getPlayerTier(guildId, userId, name);
    return { rankTierId: tier.id, rankPoints: pts };
  }

  private buildPayloadWithMeta(
    state: GameState,
    lockControls = false,
    forceStatic = false
  ) {
    return buildBoardPayloadWithMeta(state, {
      lockControls,
      forceStatic,
      voiceChannelName: this.voice.getConnectedChannelName(state.guildId),
    });
  }

  private triggerSyncedAudio(
    state: GameState,
    res: Pick<
      ActionResult,
      | 'soundEffect'
      | 'soundDelayMs'
      | 'secondarySoundEffect'
      | 'secondarySoundDelayMs'
      | 'ttsNarration'
      | 'voiceCue'
    >,
    media?: RenderedBoardMedia
  ): void {
    if (!state.guildId) return;
    const clientLeadMs = computeClientGifLeadMs(media);
    const isReloadCutscene =
      res.soundEffect === 'reload' &&
      (state.lastVisual.kind === 'reload' || state.lastVisual.kind === 'round_clear');

    if (isReloadCutscene) {
      // Reload & Round Clear GIFs show Item Deal + Shell Tray + Shuffle BEFORE Stage 3 shotgun rack:
      // 1) speak opening narration right as GIF appears
      // 2) play reload.ogg right on Stage 3 shotgun rack!
      const rackOffsetMs = media?.sfxSyncOffsetMs ?? res.soundDelayMs ?? 0;
      const trayDropMs = media?.secondarySfxOffsetMs ?? res.secondarySoundDelayMs;
      this.voice.scheduleSyncedAudio(state.guildId, {
        matchId: state.matchId,
        sfx: res.soundEffect,
        delayMs: rackOffsetMs + clientLeadMs,
        secondarySfx: trayDropMs !== undefined ? res.secondarySoundEffect : undefined,
        secondaryDelayMs: trayDropMs !== undefined ? trayDropMs + clientLeadMs : undefined,
        voiceDelayMs: clientLeadMs + 150,
        tts: res.ttsNarration,
        voiceCue: res.voiceCue,
      });
      return;
    }

    if (res.soundEffect === 'victory') {
      // Announce winner first, then launch the epic victory fanfare right after!
      this.voice.scheduleSyncedAudio(state.guildId, {
        matchId: state.matchId,
        sfx: 'victory',
        delayMs: (res.soundDelayMs ?? 2400) + clientLeadMs,
        voiceDelayMs: clientLeadMs + 100,
        tts: res.ttsNarration,
        voiceCue: res.voiceCue,
      });
      return;
    }

    const baseOffsetMs = res.soundEffect
      ? (media?.sfxSyncOffsetMs ?? res.soundDelayMs ?? 0)
      : (res.soundDelayMs ?? (media?.isAnimated ? 250 : 0));

    const hasSecondary = Boolean(res.secondarySoundEffect);
    const secondaryOffsetMs = hasSecondary
      ? (media?.secondarySfxOffsetMs ?? res.secondarySoundDelayMs ?? baseOffsetMs + 800) +
        clientLeadMs
      : undefined;

    this.voice.scheduleSyncedAudio(state.guildId, {
      matchId: state.matchId,
      sfx: res.soundEffect,
      delayMs: baseOffsetMs + clientLeadMs,
      secondarySfx: res.secondarySoundEffect,
      secondaryDelayMs: secondaryOffsetMs,
      tts: res.ttsNarration,
      voiceCue: res.voiceCue,
    });
  }

  /**
   * Waits until BOTH the play-once GIF finishes its full cycle on the user's client AND any queued voice SFX/TTS finishes!
   */
  private async waitForGifAndVoice(
    state: GameState,
    media: RenderedBoardMedia
  ): Promise<void> {
    const leadMs = computeClientGifLeadMs(media);
    const minWait = media.durationMs > 0 ? media.durationMs + leadMs + GIF_BUFFER_MS : 600;
    const maxAudioWait = Math.max(MAX_AUDIO_LOCK_WAIT_MS, minWait + 2500);
    await Promise.all([
      sleep(minWait),
      this.voice.waitUntilQuiet(state.guildId, maxAudioWait),
    ]);
  }

  /**
   * Settles Ranked RP (±2 RP fixed stake) once when a match transitions to `finished`,
   * and immediately updates each player's rankTierId/rankPoints so the Victory GIF shows
   * their fresh badge and promotion!
   */
  private settleIfFinished(state: GameState): void {
    if (state.phase !== 'finished' || state.settlement) return;
    const winnerSeat = state.winnerSeat ?? 0;
    const winner = state.players[winnerSeat];
    if (!winner) return;
    const losers = state.players.filter((p) => p.seat !== winnerSeat && Boolean(p.id));
    const settled = this.economy.settleRankedMatch({
      guildId: state.guildId,
      mode: state.mode,
      isRanked: state.isRanked,
      winner: { id: winner.id, name: winner.name, isBot: winner.isBot },
      losers: losers.map((l) => ({ id: l.id, name: l.name, isBot: l.isBot })),
    });

    if (!winner.isBot) {
      winner.rankPoints = settled.winnerBalance;
      winner.rankTierId = settled.winnerNewTier.id;
    }
    for (const lc of settled.loserChanges) {
      const lp = state.players.find((p) => p.id === lc.userId);
      if (lp && !lp.isBot) {
        lp.rankPoints = lc.balance;
        lp.rankTierId = lc.newTier.id;
      }
    }

    state.settlement = {
      isRanked: settled.isRanked,
      stakePerPlayer: settled.stakePerPlayer,
      potTotal: settled.potTotal,
      winnerGain: settled.winnerGain,
      winnerBalance: settled.winnerBalance,
      winnerTierId: settled.winnerNewTier.id,
      winnerTierName: settled.winnerNewTier.name,
      promoted: settled.promoted,
      demotedLoserNames: settled.loserChanges
        .filter((lc) => lc.demoted)
        .map((lc) => lc.name),
    };
  }

  /**
   * Publishes a fresh board message with the new GIF/PNG attachment and immediately deletes
   * the previous board message so the channel ALWAYS stays clean with strictly 1 single board!
   * Why send-fresh + delete-old instead of editing in-place?
   * Editing a Discord message that currently holds an animated `.gif` triggers a known Discord
   * client re-render bug that briefly replays 150-400ms of the OLD GIF from frame 0 while the
   * new attachment downloads. Mounting a brand-new message makes old-GIF flicker 100% impossible!
   */
  private async replaceBoardMessage(
    session: ActiveSession,
    payload: ReturnType<typeof buildBoardPayloadWithMeta>['payload'],
    isAnimated: boolean
  ): Promise<boolean> {
    const oldMsg = session.boardMessage;
    if (!oldMsg) return false;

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
        session.currentMediaIsGif = isAnimated;
        // Delete previous board right after new message lands -> zero blank gap, strictly 1 board!
        void oldMsg.delete().catch(() => {});
        return true;
      } catch (err) {
        console.warn('[board-replace] channel.send fallback to edit:', err);
      }
    }

    try {
      await oldMsg.edit(payload);
      session.currentMediaIsGif = isAnimated;
      return true;
    } catch (err) {
      console.error('[board-edit] Failed updating board message:', err);
      return false;
    }
  }

  /**
   * Unlocks board controls. In `playing` phase:
   * - If the board currently displays a finished play-once GIF, swaps cleanly via a fresh
   *   640x400 static PNG message (+ deletes old GIF message) so Discord NEVER replays it!
   * - If the board is ALREADY a static PNG, updates components/header in-place instantly!
   */
  private async unlockControlsInPlace(session: ActiveSession): Promise<void> {
    const { state } = session;
    if (!session.boardMessage) return;

    if (state.phase === 'playing') {
      if (session.currentMediaIsGif) {
        const { payload } = this.buildPayloadWithMeta(state, false, true);
        await this.replaceBoardMessage(session, payload, false);
        return;
      }
      const { payload } = this.buildPayloadWithMeta(state, false, true);
      await session.boardMessage
        .edit({
          content: payload.content,
          components: payload.components,
        })
        .catch(() => {});
      return;
    }

    const voiceChannelName = this.voice.getConnectedChannelName(state.guildId);
    const unlockedComponents = buildBoardComponents(state, {
      lockControls: false,
      voiceChannelName,
    });
    await session.boardMessage.edit({ components: unlockedComponents }).catch(() => {});
  }

  /**
   * Runs the full 2-stage presentation lifecycle after any action (Match Start, Shoot, Item, Round Start):
   * 1) ALWAYS wait for the current play-once GIF (e.g. lethal gunshot!) + Voice SFX/TTS to finish.
   * 2) If a transition was queued:
   *    - `finish_match` -> settle Ranked RP, show Victory GIF + endgame menu, speak winner voice, clear match voices!
   *    - `round_break` -> enter calm Between-Rounds Ready-Up screen (unlocked so players click Ready!).
   *    - `reload_rack` -> play Reload Shuffle GIF (locked) + reload.ogg + wait!
   * 3) If still in `playing`: hand off to Solo Dealer AI or unlock buttons for the next human turn!
   */
  private async completeActionLifecycle(
    session: ActiveSession,
    res: ActionResult,
    initialMedia: RenderedBoardMedia
  ): Promise<void> {
    const { state } = session;

    // 1) Wait for the first GIF + TTS to finish completely BEFORE transitioning!
    await this.waitForGifAndVoice(state, initialMedia);

    // 2) Handle queued two-stage transition (`finish_match`, `round_break`, `reload_rack`)
    if (res.hasPendingTransition && state.pendingTransition && session.boardMessage) {
      const kind = state.pendingTransition.kind;
      const transRes = applyPendingTransition(state);
      if (transRes.ok) {
        if (kind === 'finish_match') {
          this.settleIfFinished(state);
          this.voice.prefetchTts(state.guildId, transRes.ttsNarration, state.matchId, transRes.voiceCue);
          const { payload, media } = this.buildPayloadWithMeta(state, false);
          await this.replaceBoardMessage(session, payload, media.isAnimated);
          this.triggerSyncedAudio(state, transRes, media);
          await this.voice.waitUntilQuiet(state.guildId, MAX_AUDIO_LOCK_WAIT_MS);
          this.voice.clearMatchVoices(state.matchId);
          return;
        }

        if (kind === 'round_break') {
          this.voice.prefetchTts(state.guildId, transRes.ttsNarration, state.matchId, transRes.voiceCue);
          const { payload, media } = this.buildPayloadWithMeta(state, false);
          await this.replaceBoardMessage(session, payload, media.isAnimated);
          this.triggerSyncedAudio(state, transRes, media);
          // Stay calmly on Between-Rounds screen until players click [Sẵn Sàng Hiệp X]!
          return;
        }

        // kind === 'reload_rack' | 'start_match_reload'
        this.voice.prefetchTts(state.guildId, transRes.ttsNarration, state.matchId, transRes.voiceCue);
        const { payload, media } = this.buildPayloadWithMeta(state, true);
        const ok = await this.replaceBoardMessage(session, payload, media.isAnimated);
        if (!ok) return;
        this.triggerSyncedAudio(state, transRes, media);
        await this.waitForGifAndVoice(state, media);
      }
    }

    // 3) Hand off to Dealer AI or cleanly unlock controls for the next human turn!
    if (state.phase === 'playing' && state.players[state.currentTurn]?.isBot) {
      await this.runDealerTurnLoop(session);
    } else if (state.phase === 'playing') {
      await this.unlockControlsInPlace(session);
    } else if (state.phase === 'finished') {
      this.voice.clearMatchVoices(state.matchId);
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

    if (sub === 'rank') {
      await this.handleRankCommand(interaction);
      return;
    }

    if (sub === 'hoso') {
      await this.handleProfileCommand(interaction);
      return;
    }

    // solo, pvp, or multi -> ALL start in Pre-Game Ready Lobby!
    const channelId = interaction.channelId;
    const existing = this.sessionsByChannel.get(channelId);
    if (existing && existing.state.phase !== 'finished') {
      await interaction.reply({
        content:
          'Kênh này đang có một bàn Cò Quay Shotgun hoạt động rồi. Bạn hãy chơi tiếp trên bàn đó hoặc dùng lệnh `/coquay dong` để đóng bàn cũ trước khi mở bàn mới.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const hostVoice = getMemberVoiceChannel(interaction.member);
    if (existing) {
      // Keep active voice connection alive if host is in voice (avoids destroy -> rejoin race!)
      this.deleteSession(channelId, Boolean(hostVoice));
    }

    const enablePenalty = interaction.options.getBoolean('hinh_phat') ?? true;
    const isRanked = interaction.options.getBoolean('rank') ?? true;
    const defaultRounds: 1 | 3 = sub === 'multi' ? 1 : 3;
    const rawRounds = interaction.options.getInteger('so_hiep');
    const maxRounds: 1 | 3 = rawRounds === 1 ? 1 : rawRounds === 3 ? 3 : defaultRounds;
    const maxPlayers =
      sub === 'multi'
        ? Math.min(4, Math.max(2, interaction.options.getInteger('so_nguoi') ?? 4))
        : 2;

    const guildId = interaction.guildId ?? undefined;
    const rawHostName = getDisplayName(interaction.member, interaction.user.username);
    const hostProfile = this.getPlayerProfileOrFallback(guildId, interaction.user.id, rawHostName);
    const hostName = hostProfile.name;
    const hostRank = this.getPlayerRankSnapshot(guildId, interaction.user.id, hostName);

    let invitedOpponent:
      | {
          id: string;
          name: string;
          avatarSprite?: string;
          rankTierId?: number;
          rankPoints?: number;
        }
      | undefined;
    if (sub === 'pvp') {
      const oppUser = interaction.options.getUser('doi_thu');
      if (oppUser) {
        if (oppUser.bot) {
          await interaction.reply({
            content:
              'Bạn không thể mời bot khác vào bàn đấu tay đôi. Nếu muốn đấu với máy, bạn hãy dùng lệnh `/coquay solo`.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        if (oppUser.id === interaction.user.id) {
          await interaction.reply({
            content:
              'Bạn không thể tự thách đấu chính mình được. Hãy chọn một người bạn khác hoặc dùng `/coquay solo` để đấu với Chủ Sòng.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        const oppProfile = this.getPlayerProfileOrFallback(
          guildId,
          oppUser.id,
          oppUser.username
        );
        const oppRank = this.getPlayerRankSnapshot(guildId, oppUser.id, oppProfile.name);
        invitedOpponent = {
          id: oppUser.id,
          name: oppProfile.name,
          avatarSprite: oppProfile.avatarSprite,
          rankTierId: oppRank.rankTierId,
          rankPoints: oppRank.rankPoints,
        };
      }
    }

    await interaction.deferReply();

    // Auto-join host's voice channel ONLY when the host is already in voice at table creation time.
    // If the host creates the table outside a voice channel, play silently with zero narration!
    if (hostVoice && guildId) {
      await this.voice.joinChannel(hostVoice).catch(() => {});
    }

    const matchId = crypto.randomBytes(4).toString('hex');
    const mode = sub === 'solo' ? 'dealer' : sub === 'multi' ? 'multi' : 'pvp';
    const state = createMatch({
      matchId,
      channelId,
      guildId,
      hostId: interaction.user.id,
      hostName,
      hostAvatarSprite: hostProfile.avatarSprite,
      hostRankTierId: hostRank.rankTierId,
      hostRankPoints: hostRank.rankPoints,
      mode,
      invitedOpponent,
      maxRounds,
      maxPlayers,
      isRanked,
      enablePenalty,
    });

    const { payload, media } = this.buildPayloadWithMeta(state, false);
    const replyMsg = await interaction.editReply(payload);
    state.messageId = replyMsg.id;

    if (guildId && this.voice.isConnected(guildId)) {
      this.voice.scheduleSyncedAudio(guildId, {
        delayMs: 0,
        voiceCue: {
          clipId: 'lobby_open',
          fallbackText: 'Phòng chờ đã mở rồi. Mọi người bấm nhập tên và sẵn sàng để bắt đầu nhé.',
        },
      });
    }

    const session: ActiveSession = {
      state,
      dealerMemory: createDealerMemory(),
      boardMessage: replyMsg,
      currentMediaIsGif: media.isAnimated,
      busy: false,
      lastPrivateMsg: new Map(),
    };
    this.sessionsByChannel.set(channelId, session);
    this.sessionsByMatchId.set(matchId, session);
  }

  async openSharedLeaderboard(
    interaction: ChatInputCommandInteraction | ButtonInteraction
  ): Promise<void> {
    await interaction.deferReply({
      flags: interaction.isButton() ? MessageFlags.Ephemeral : undefined,
    });
    const guildId = interaction.guildId ?? undefined;
    const callerName = getDisplayName(interaction.member, interaction.user.username);
    const callerPoints = this.economy.getPlayerPoints(guildId, interaction.user.id, callerName);
    const entries = this.economy.getTopLeaderboard(guildId, 10);
    const callerRank = this.economy.getPlayerRank(guildId, interaction.user.id);
    const serverName = interaction.guild?.name ?? 'BAOSHOT';

    const payload = buildLeaderboardPayload({
      entries,
      serverName,
      callerRank,
      callerPoints,
    });
    await interaction.editReply(payload);
  }

  private async handleLeaderboardCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    await this.openSharedLeaderboard(interaction);
  }

  private async handleRankCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    await interaction.deferReply();
    const guildId = interaction.guildId ?? undefined;
    const targetUser = interaction.options.getUser('nguoi_choi') ?? interaction.user;
    const targetName =
      targetUser.id === interaction.user.id
        ? getDisplayName(interaction.member, interaction.user.username)
        : targetUser.username;

    const entry = this.economy.ensurePlayer(guildId, targetUser.id, targetName);
    const rankInfo = this.economy.getPlayerRank(guildId, targetUser.id);
    const payload = buildRankProfilePayload({
      entry,
      serverRank: { rank: rankInfo.rank, totalPlayers: rankInfo.totalPlayers },
    });
    await interaction.editReply(payload);
  }

  async openSharedProfileEditor(
    interaction: ChatInputCommandInteraction | ButtonInteraction,
    targetMatchId = 'global'
  ): Promise<void> {
    const guildId = interaction.guildId ?? undefined;
    const fallbackName = getDisplayName(interaction.member, interaction.user.username);
    const saved = this.economy.getProfile(guildId, interaction.user.id);
    const draft: ProfileDraft = {
      name: (saved?.name || fallbackName).trim().slice(0, 18) || 'Người Chơi',
      avatarSprite: saved?.avatarSprite || DEFAULT_AVATAR_SPRITE,
      isFirstSetup: !saved?.isSetup,
    };
    this.profileDrafts.set(this.draftKey(guildId, interaction.user.id), draft);

    const payload = buildProfileEditorPayload({
      playerName: draft.name,
      selectedSpriteKey: draft.avatarSprite,
      isFirstSetup: draft.isFirstSetup,
      targetMatchId,
    });
    await interaction.reply({
      ...payload,
      flags: MessageFlags.Ephemeral,
    });
  }

  async openQuickCoquayLobby(
    interaction: ButtonInteraction,
    mode: 'dealer' | 'pvp' | 'multi'
  ): Promise<void> {
    const channelId = interaction.channelId;
    const existing = this.sessionsByChannel.get(channelId);
    if (existing && existing.state.phase !== 'finished') {
      await interaction.reply({
        content:
          'Kênh này đang có một bàn **Cò Quay Shotgun** hoạt động rồi. Hãy chơi tiếp hoặc dùng `/coquay dong` để đóng bàn cũ trước.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const hostVoice = getMemberVoiceChannel(interaction.member);
    if (existing) {
      this.deleteSession(channelId, Boolean(hostVoice));
    }

    const guildId = interaction.guildId ?? undefined;
    const rawHostName = getDisplayName(interaction.member, interaction.user.username);
    const hostProfile = this.getPlayerProfileOrFallback(guildId, interaction.user.id, rawHostName);
    const hostName = hostProfile.name;
    const hostRank = this.getPlayerRankSnapshot(guildId, interaction.user.id, hostName);

    await interaction.deferReply();
    if (hostVoice && guildId) {
      await this.voice.joinChannel(hostVoice).catch(() => {});
    }

    const matchId = crypto.randomBytes(4).toString('hex');
    const state = createMatch({
      matchId,
      channelId,
      guildId,
      hostId: interaction.user.id,
      hostName,
      hostAvatarSprite: hostProfile.avatarSprite,
      hostRankTierId: hostRank.rankTierId,
      hostRankPoints: hostRank.rankPoints,
      mode,
      maxRounds: mode === 'multi' ? 1 : 3,
      maxPlayers: mode === 'multi' ? 4 : 2,
      isRanked: true,
      enablePenalty: true,
    });

    const { payload, media } = this.buildPayloadWithMeta(state, false);
    const replyMsg = await interaction.editReply(payload);
    state.messageId = replyMsg.id;

    if (guildId && this.voice.isConnected(guildId)) {
      this.voice.scheduleSyncedAudio(guildId, {
        delayMs: 0,
        voiceCue: {
          clipId: 'lobby_open',
          fallbackText: 'Phòng chờ đã mở rồi. Mọi người bấm nhập tên và sẵn sàng để bắt đầu nhé.',
        },
      });
    }

    const session: ActiveSession = {
      state,
      dealerMemory: createDealerMemory(),
      boardMessage: replyMsg,
      currentMediaIsGif: media.isAnimated,
      busy: false,
      lastPrivateMsg: new Map(),
    };
    this.sessionsByChannel.set(channelId, session);
    this.sessionsByMatchId.set(matchId, session);
  }

  private async handleProfileCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    await this.openSharedProfileEditor(interaction, 'global');
  }

  private async handleVoiceSlashCommand(
    interaction: ChatInputCommandInteraction
  ): Promise<void> {
    if (!interaction.guildId) {
      await interaction.reply({
        content:
          'Tính năng tiếng súng và giọng đọc chỉ dùng được trong server Discord, không dùng được ở tin nhắn riêng.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const activeSession = this.sessionsByChannel.get(interaction.channelId);
    if (
      activeSession &&
      (activeSession.state.phase === 'playing' ||
        activeSession.state.phase === 'round_intermission') &&
      getPlayerSeatById(activeSession.state, interaction.user.id) === null
    ) {
      await interaction.reply({
        content:
          'Bàn này đang có người khác chơi nên bạn không thể bật hay tắt giọng đọc giúp họ. Hãy chờ ván đấu kết thúc nhé.',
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
        content: `${pxText('px_voice', '[THOẠI]')} Bot đã rời khỏi kênh thoại. Khi nào muốn nghe lại, bạn chỉ cần dùng \`/coquay voice\` hoặc bấm nút Bật Giọng Đọc.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const vc = getMemberVoiceChannel(interaction.member);
    if (!vc) {
      await interaction.reply({
        content:
          'Bạn chưa vào kênh thoại nào cả. Hãy vào một kênh thoại trước rồi bấm lại để bot phát tiếng súng và giọng đọc.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const joined = await this.voice.joinChannel(vc);
    if (!joined.ok) {
      await interaction.editReply(
        joined.error ??
          'Bot không kết nối được vào kênh thoại. Bạn hãy kiểm tra quyền Kết nối và Nói của bot rồi thử lại.'
      );
      return;
    }

    // If a match is already running, pre-warm natural Vietnamese player-name sentences immediately!
    if (activeSession && activeSession.state.phase !== 'lobby') {
      this.voice.warmMatchVoices(
        activeSession.state.matchId,
        interaction.guildId,
        activeSession.state.players,
        activeSession.state.mode === 'multi'
      );
    }

    // Play a clean, dedicated voice-connected greeting (NEVER match_start!)
    this.voice.scheduleSyncedAudio(interaction.guildId, {
      delayMs: 80,
      voiceCue: {
        clipId: 'voice_connected',
        fallbackText: 'Bot đã vào kênh thoại rồi, tiếng súng và giọng đọc đã sẵn sàng.',
      },
    });
    if (activeSession) {
      activeSession.state.updatedAt = Date.now();
      if (activeSession.boardMessage) {
        await this.unlockControlsInPlace(activeSession);
      }
    }
    await interaction.editReply(
      `${pxText('px_voice', '[THOẠI]')} Bot đã vào kênh **${vc.name}**. Từ giờ tiếng súng và giọng đọc sẽ tự chạy theo từng lượt trên bàn.`
    );
  }

  private async handleCloseCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const session = this.sessionsByChannel.get(interaction.channelId);
    if (!session) {
      await interaction.reply({
        content:
          'Kênh này hiện không có bàn Cò Quay Shotgun nào đang mở. Nếu muốn chơi, bạn hãy dùng `/coquay solo`, `/coquay pvp` hoặc `/coquay multi`.',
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
        content:
          'Chỉ người đang ngồi trong bàn hoặc quản trị viên kênh mới đóng được bàn này. Bạn hãy chờ họ chơi xong nhé.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (session.boardMessage) {
      try {
        await session.boardMessage.edit({
          components: [],
          content: '_Bàn Cò Quay Shotgun trong kênh này đã được đóng._',
        });
      } catch {
        // Ignore if message was already deleted
      }
    }

    this.deleteSession(interaction.channelId);
    await interaction.reply({
      content: 'Bot đã đóng bàn Cò Quay Shotgun trong kênh này. Bạn có thể mở bàn mới bất cứ lúc nào.',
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
                ? `Chỉ chủ bàn (${state.players[0].name}) mới hủy được phòng chờ này.`
                : `Chỉ chủ bàn (${state.players[0].name}) mới bấm Bắt Đầu Ngay được.`,
          };
        }
        return { allowed: true };
      }

      if (action === 'ready_modal') {
        if (seat !== null) return { allowed: true };
        if (state.mode === 'dealer') {
          return {
            allowed: false,
            reason: `Bàn này là bàn đấu riêng của ${state.players[0].name} với Chủ Sòng. Bạn hãy chờ họ chơi xong hoặc sang kênh khác mở bàn mới nhé.`,
          };
        }
        const hasOpenSeat = state.players.some((p) => !p.id);
        if (!hasOpenSeat) {
          return {
            allowed: false,
            reason: 'Bàn này đã đủ người ngồi rồi. Bạn hãy chờ ván sau hoặc mở bàn mới ở kênh khác nhé.',
          };
        }
        return { allowed: true };
      }

      if (action === 'unready') {
        if (seat === null) {
          return {
            allowed: false,
            reason: 'Bạn chưa ngồi vào bàn này nên không cần bỏ sẵn sàng.',
          };
        }
        return { allowed: true };
      }

      if (seat === null) {
        return {
          allowed: false,
          reason: 'Bạn chưa vào bàn này. Hãy bấm nút Nhập Tên & Sẵn Sàng để ngồi vào bàn trước.',
        };
      }
      return { allowed: true };
    }

    // Playing, Round Intermission, or Finished phase: STRICTLY only seated players!
    const seat = getPlayerSeatById(state, userId);
    if (seat === null) {
      return {
        allowed: false,
        reason:
          'Bàn này đang có người khác thi đấu nên bạn không thể bấm nút trên bàn của họ. Hãy chờ họ chơi xong nhé.',
      };
    }
    return { allowed: true };
  }

  async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    const profileParsed = parseProfileCustomId(interaction.customId);
    if (profileParsed && profileParsed.action === 'name_modal') {
      const guildId = interaction.guildId ?? undefined;
      const userId = interaction.user.id;
      const fallback = getDisplayName(interaction.member, interaction.user.username);
      const draft = this.getOrInitProfileDraft(guildId, userId, fallback);
      const rawName = interaction.fields.getTextInputValue(READY_NAME_INPUT_ID);
      const cleanName = rawName.trim().replace(/\s+/g, ' ').slice(0, 18);
      if (!cleanName) {
        await interaction.reply({
          content: 'Tên hiển thị đang bị trống. Bạn hãy nhập ít nhất một ký tự nhé.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      draft.name = cleanName;
      this.profileDrafts.set(this.draftKey(guildId, userId), draft);
      const payload = buildProfileEditorPayload({
        playerName: draft.name,
        selectedSpriteKey: draft.avatarSprite,
        isFirstSetup: draft.isFirstSetup,
        targetMatchId: profileParsed.matchId,
      });
      if (interaction.isFromMessage()) {
        await interaction.update(payload);
      } else {
        await interaction.reply({
          ...payload,
          flags: MessageFlags.Ephemeral,
        });
      }
      return;
    }

    const parsed = parseCustomId(interaction.customId);
    if (!parsed || parsed.action !== 'ready_modal') return;

    const session = this.sessionsByMatchId.get(parsed.matchId);
    if (!session) {
      await interaction.reply({
        content: 'Bàn chơi này đã hết hạn hoặc bị đóng mất rồi. Bạn hãy dùng lệnh `/coquay` để mở bàn mới nhé.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const { state } = session;
    const userId = interaction.user.id;
    const auth = this.isAuthorizedOnBoard(state, userId, 'ready_modal');
    if (!auth.allowed) {
      await interaction.reply({
        content: auth.reason ?? 'Bạn chưa thể tham gia bàn chơi này lúc này.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (session.busy) {
      await interaction.reply({
        content: 'Bàn đang xử lý lượt vừa rồi. Bạn đợi một giây rồi bấm lại nhé.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const rawName = interaction.fields.getTextInputValue(READY_NAME_INPUT_ID);
    const savedProfile = this.economy.getProfile(state.guildId, userId);
    const avatarSprite =
      savedProfile?.avatarSprite && isValidAvatarSprite(savedProfile.avatarSprite)
        ? savedProfile.avatarSprite
        : DEFAULT_AVATAR_SPRITE;
    this.economy.setProfile(state.guildId, userId, { name: rawName, avatarSprite });

    await this.executeReadyFlow(session, interaction, userId, rawName, avatarSprite, false);
  }

  private async executeReadyFlow(
    session: ActiveSession,
    interaction: ButtonInteraction | ModalSubmitInteraction,
    userId: string,
    rawName: string,
    avatarSprite: string,
    isFromButton: boolean
  ): Promise<void> {
    const { state } = session;
    const rankSnapshot = this.getPlayerRankSnapshot(state.guildId, userId, rawName);

    session.busy = true;
    try {
      const res = setPlayerNameAndReady(
        state,
        userId,
        rawName,
        undefined,
        {
          tierId: rankSnapshot.rankTierId,
          points: rankSnapshot.rankPoints,
        },
        avatarSprite
      );
      if (!res.ok) {
        await interaction.reply({
          content: res.error ?? 'Bot chưa thể xác nhận sẵn sàng cho bạn lúc này. Hãy thử bấm lại nhé.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      // ACK Discord IMMEDIATELY (<50ms) BEFORE rendering GIFs!
      const isModalFromMsg = !isFromButton && !interaction.isButton() && interaction.isFromMessage();
      if (isFromButton) {
        await (interaction as ButtonInteraction).deferUpdate();
      } else if (isModalFromMsg) {
        await interaction.deferUpdate();
      } else {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      }

      // NOTE: Do NOT auto-join voice here! Voice auto-joins ONLY when host creates the table inside voice.
      const matchJustStarted = state.phase === 'playing';
      this.voice.warmMatchVoices(
        state.matchId,
        state.guildId,
        state.players,
        state.mode === 'multi'
      );

      this.voice.prefetchTts(state.guildId, res.ttsNarration, state.matchId, res.voiceCue);

      const { payload, media } = this.buildPayloadWithMeta(state, matchJustStarted);
      await this.replaceBoardMessage(session, payload, media.isAnimated);
      if (!isFromButton && !isModalFromMsg) {
        await interaction.deleteReply().catch(() => {});
      }

      this.triggerSyncedAudio(state, res, media);

      if (matchJustStarted) {
        await this.completeActionLifecycle(session, res, media);
      }
    } finally {
      session.busy = false;
    }
  }

  private async handleProfileComponentInteraction(
    interaction: ButtonInteraction | StringSelectMenuInteraction,
    parsed: { action: 'select' | 'name' | 'save' | 'name_modal'; matchId: string }
  ): Promise<void> {
    const guildId = interaction.guildId ?? undefined;
    const userId = interaction.user.id;
    const fallback = getDisplayName(interaction.member, interaction.user.username);
    const draft = this.getOrInitProfileDraft(guildId, userId, fallback);

    if (parsed.action === 'select' && interaction.isStringSelectMenu()) {
      const picked = interaction.values[0];
      if (isValidAvatarSprite(picked)) {
        draft.avatarSprite = picked;
        this.profileDrafts.set(this.draftKey(guildId, userId), draft);
      }
      const payload = buildProfileEditorPayload({
        playerName: draft.name,
        selectedSpriteKey: draft.avatarSprite,
        isFirstSetup: draft.isFirstSetup,
        targetMatchId: parsed.matchId,
      });
      await interaction.update(payload);
      return;
    }

    if (parsed.action === 'name' && interaction.isButton()) {
      await interaction.showModal(
        buildProfileNameModal(parsed.matchId, draft.name, 'Đổi Tên Hiển Thị')
      );
      return;
    }

    if (parsed.action === 'save' && interaction.isButton()) {
      const cleanName = draft.name.trim().replace(/\s+/g, ' ').slice(0, 18) || fallback;
      const safeAvatar = isValidAvatarSprite(draft.avatarSprite)
        ? draft.avatarSprite
        : DEFAULT_AVATAR_SPRITE;
      this.economy.setProfile(guildId, userId, {
        name: cleanName,
        avatarSprite: safeAvatar,
      });
      this.profileDrafts.delete(this.draftKey(guildId, userId));

      // If opened from a lobby, ALSO mark player Ready in that lobby immediately!
      if (parsed.matchId !== 'global') {
        const session = this.sessionsByMatchId.get(parsed.matchId);
        if (!session) {
          await interaction.update({
            content:
              'Đã lưu hồ sơ của bạn xong. Tuy nhiên bàn chơi trước đó đã đóng, bạn hãy dùng `/coquay` để mở bàn mới nhé.',
            embeds: [],
            files: [],
            attachments: [],
            components: [],
          });
          return;
        }

        // Check if match is still in lobby so we can auto-ready them
        if (session.state.phase === 'lobby' && !session.busy) {
          const auth = this.isAuthorizedOnBoard(session.state, userId, 'ready_modal');
          if (auth.allowed) {
            const rankSnapshot = this.getPlayerRankSnapshot(
              session.state.guildId,
              userId,
              cleanName
            );
            session.busy = true;
            try {
              const res = setPlayerNameAndReady(
                session.state,
                userId,
                cleanName,
                undefined,
                { tierId: rankSnapshot.rankTierId, points: rankSnapshot.rankPoints },
                safeAvatar
              );
              if (!res.ok) {
                await interaction.update({
                  content: `Đã lưu hồ sơ **${cleanName}**. (${res.error ?? 'Chưa thể sẵn sàng vào bàn này.'})`,
                  embeds: [],
                  files: [],
                  attachments: [],
                  components: [],
                });
                return;
              }
              await interaction.update({
                content: `Đã lưu hồ sơ **${cleanName}** và sẵn sàng vào bàn rồi.`,
                embeds: [],
                files: [],
                attachments: [],
                components: [],
              });

              const matchJustStarted = res.state.phase === 'playing';
              this.voice.warmMatchVoices(
                session.state.matchId,
                session.state.guildId,
                session.state.players,
                session.state.mode === 'multi'
              );
              this.voice.prefetchTts(
                session.state.guildId,
                res.ttsNarration,
                session.state.matchId,
                res.voiceCue
              );
              const { payload, media } = this.buildPayloadWithMeta(session.state, matchJustStarted);
              await this.replaceBoardMessage(session, payload, media.isAnimated);
              this.triggerSyncedAudio(session.state, res, media);
              if (matchJustStarted) {
                await this.completeActionLifecycle(session, res, media);
              }
            } finally {
              session.busy = false;
            }
            return;
          }
        }
      }

      await interaction.update({
        content: `Đã lưu hồ sơ của bạn: **${cleanName}**. Từ lần sau khi vào bàn, bạn chỉ cần bấm **Sẵn Sàng** là chơi luôn nhé.`,
        embeds: [],
        files: [],
        attachments: [],
        components: [],
      });
    }
  }

  async handleComponentInteraction(
    interaction: ButtonInteraction | StringSelectMenuInteraction
  ): Promise<void> {
    const profileParsed = parseProfileCustomId(interaction.customId);
    if (profileParsed) {
      await this.handleProfileComponentInteraction(interaction, profileParsed);
      return;
    }

    const parsed = parseCustomId(interaction.customId);
    if (!parsed) return;

    const session = this.sessionsByMatchId.get(parsed.matchId);
    if (!session) {
      await interaction.reply({
        content: 'Bàn chơi này đã hết hạn hoặc bị đóng mất rồi. Bạn hãy dùng lệnh `/coquay` để mở bàn mới nhé.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const { state } = session;
    const userId = interaction.user.id;

    // 0) STRICT PARTICIPANT LOCK (allow anyone to view/edit their own profile via lobby Hồ Sơ button!)
    if (parsed.action !== 'profile_open') {
      const auth = this.isAuthorizedOnBoard(state, userId, parsed.action);
      if (!auth.allowed) {
        await interaction.reply({
          content: auth.reason ?? 'Bạn không ngồi trong bàn này nên không thể bấm nút ở đây.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    if (session.busy && parsed.action !== 'bag_info' && parsed.action !== 'profile_open') {
      await interaction.reply({
        content: 'Lượt vừa rồi vẫn đang chạy hình ảnh và giọng đọc. Bạn đợi một lát cho chạy xong rồi bấm lại nhé.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const displayName = getDisplayName(interaction.member, interaction.user.username);

    // 0b) Lobby [Hồ Sơ] button -> opens ephemeral big 4x4 avatar gallery + name editor
    if (parsed.action === 'profile_open' && interaction.isButton()) {
      const saved = this.economy.getProfile(state.guildId, userId);
      const draft: ProfileDraft = {
        name: (saved?.name || displayName).trim().slice(0, 18) || 'Người Chơi',
        avatarSprite: saved?.avatarSprite || DEFAULT_AVATAR_SPRITE,
        isFirstSetup: !saved?.isSetup,
      };
      this.profileDrafts.set(this.draftKey(state.guildId, userId), draft);
      const payload = buildProfileEditorPayload({
        playerName: draft.name,
        selectedSpriteKey: draft.avatarSprite,
        isFirstSetup: draft.isFirstSetup,
        targetMatchId: state.phase === 'lobby' ? state.matchId : 'global',
      });
      await interaction.reply({
        ...payload,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // 1) Smart Lobby [Sẵn Sàng] button:
    //    - Returning player WITH saved profile -> 1-click instant Ready!
    //    - First-time player WITHOUT saved profile -> opens big 4x4 Avatar + Name profile setup!
    if (parsed.action === 'ready_modal' && interaction.isButton()) {
      const saved = this.economy.getProfile(state.guildId, userId);
      if (saved?.isSetup) {
        const safeAvatar = isValidAvatarSprite(saved.avatarSprite)
          ? saved.avatarSprite
          : DEFAULT_AVATAR_SPRITE;
        await this.executeReadyFlow(session, interaction, userId, saved.name, safeAvatar, true);
        return;
      }

      const seat = getPlayerSeatById(state, userId);
      const existingName = seat !== null ? state.players[seat].name : '';
      const prefill =
        existingName &&
        existingName !== 'Chờ đối thủ' &&
        !existingName.startsWith('Ghế trống')
          ? existingName
          : displayName;
      const draft: ProfileDraft = {
        name: prefill.trim().slice(0, 18) || 'Người Chơi',
        avatarSprite: DEFAULT_AVATAR_SPRITE,
        isFirstSetup: true,
      };
      this.profileDrafts.set(this.draftKey(state.guildId, userId), draft);
      const payload = buildProfileEditorPayload({
        playerName: draft.name,
        selectedSpriteKey: draft.avatarSprite,
        isFirstSetup: true,
        targetMatchId: state.matchId,
      });
      await interaction.reply({
        ...payload,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // 2) Start Multi Match Early (when >= 2 players are ready)
    if (parsed.action === 'start_now' && interaction.isButton()) {
      session.busy = true;
      try {
        const res = startMultiMatchNow(state, userId);
        if (!res.ok) {
          await interaction.reply({
            content: res.error ?? 'Chưa thể bắt đầu bàn lúc này. Hãy chờ ít nhất 2 người sẵn sàng.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.deferUpdate();
        this.voice.warmMatchVoices(
          state.matchId,
          state.guildId,
          state.players,
          state.mode === 'multi'
        );
        this.voice.prefetchTts(state.guildId, res.ttsNarration, state.matchId, res.voiceCue);
        const { payload, media } = this.buildPayloadWithMeta(state, true);
        await this.replaceBoardMessage(session, payload, media.isAnimated);
        this.triggerSyncedAudio(state, res, media);
        await this.completeActionLifecycle(session, res, media);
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
            content: res.error ?? 'Không thể bỏ sẵn sàng lúc này.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.deferUpdate();
        const { payload, media } = this.buildPayloadWithMeta(state, false);
        await this.replaceBoardMessage(session, payload, media.isAnimated);
      } finally {
        session.busy = false;
      }
      return;
    }

    // 3b) Between-Rounds Ready-Up button!
    if (parsed.action === 'round_ready' && interaction.isButton()) {
      session.busy = true;
      try {
        const res = setPlayerReadyForNextRound(state, userId);
        if (!res.ok) {
          await interaction.reply({
            content: res.error ?? 'Chưa thể xác nhận sẵn sàng cho hiệp tiếp theo.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
        await interaction.deferUpdate();
        const startedNextRound = state.phase === 'playing';
        if (startedNextRound) {
          session.dealerMemory.knownCurrentShell = null;
          session.dealerMemory.knownPositions.clear();
          this.voice.prefetchTts(state.guildId, res.ttsNarration, state.matchId, res.voiceCue);
        }
        const { payload, media } = this.buildPayloadWithMeta(state, startedNextRound);
        await this.replaceBoardMessage(session, payload, media.isAnimated);

        if (startedNextRound) {
          this.triggerSyncedAudio(state, res, media);
          await this.completeActionLifecycle(session, res, media);
        }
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
        content: '_Chủ bàn đã hủy phòng chờ này._',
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
        this.voice.clearMatchVoices(state.matchId);
        const oldP0 = state.players[0];
        const oldP1 = state.players[1];
        const p0Rank = this.getPlayerRankSnapshot(state.guildId, oldP0.id, oldP0.name);
        const p1Rank =
          state.mode === 'pvp' && oldP1 && !oldP1.isBot
            ? this.getPlayerRankSnapshot(state.guildId, oldP1.id, oldP1.name)
            : undefined;

        const nextState = createMatch({
          matchId: state.matchId,
          channelId: state.channelId,
          guildId: state.guildId,
          hostId: oldP0.id,
          hostName: oldP0.name,
          hostAvatarSprite: oldP0.avatarSprite,
          hostRankTierId: p0Rank.rankTierId,
          hostRankPoints: p0Rank.rankPoints,
          mode: state.mode,
          invitedOpponent:
            state.mode === 'pvp' && oldP1 && !oldP1.isBot
              ? {
                  id: oldP1.id,
                  name: oldP1.name,
                  avatarSprite: oldP1.avatarSprite,
                  rankTierId: p1Rank?.rankTierId,
                  rankPoints: p1Rank?.rankPoints,
                }
              : undefined,
          maxRounds: state.maxRounds === 1 ? 1 : 3,
          maxPlayers: state.maxPlayers,
          isRanked: state.isRanked,
          enablePenalty: state.enablePenalty,
        });
        nextState.messageId = state.messageId;
        nextState.lastVisual.seq = state.lastVisual.seq + 1;

        await interaction.deferUpdate();
        session.state = nextState;
        session.dealerMemory = createDealerMemory();
        const rematchRender = this.buildPayloadWithMeta(session.state, false);
        await this.replaceBoardMessage(session, rematchRender.payload, rematchRender.media.isAnimated);
        if (session.state.guildId && this.voice.isConnected(session.state.guildId)) {
          this.voice.scheduleSyncedAudio(session.state.guildId, {
            delayMs: 0,
            voiceCue: {
              clipId: 'lobby_open',
              fallbackText: 'Bàn tái đấu đã mở rồi. Mọi người bấm nhập tên và sẵn sàng để chơi ván mới nhé.',
            },
          });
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
          state.pendingTransition = undefined;
          state.feed = pushFeed(
            state.feed,
            `${quitter.name} xin thua. ${state.players[winSeat].name} thắng luôn trận này.`
          );
          state.lastVisual = {
            kind: 'victory',
            actorSeat: winSeat,
            targetSeat: seat,
            seq: state.lastVisual.seq + 1,
          };
          await interaction.deferUpdate();
          this.settleIfFinished(state);
          const tts = `${quitter.name} đã xin thua. ${state.players[winSeat].name} thắng chung cuộc bàn này.`;
          const voiceCue = {
            matchSentenceKey: `win:${winSeat}`,
            clipId: 'endgame_win_1',
            fallbackText: tts,
          };
          this.voice.prefetchTts(state.guildId, tts, state.matchId, voiceCue);
          const finRender = this.buildPayloadWithMeta(state, false);
          await this.replaceBoardMessage(session, finRender.payload, finRender.media.isAnimated);
          this.triggerSyncedAudio(
            state,
            {
              soundEffect: 'victory',
              soundDelayMs: 2400,
              ttsNarration: tts,
              voiceCue,
            },
            finRender.media
          );
          await this.voice.waitUntilQuiet(state.guildId, MAX_AUDIO_LOCK_WAIT_MS);
          this.voice.clearMatchVoices(state.matchId);
        } else {
          await interaction.deferUpdate();
          state.feed = pushFeed(
            state.feed,
            `${quitter.name} xin rút lui khỏi bàn. Còn ${alive.length} người tiếp tục chơi.`
          );
          if (state.currentTurn === seat) {
            state.currentTurn = getOpponentSeat(seat, state);
          }
          state.lastVisual = {
            kind: 'idle',
            actorSeat: state.currentTurn,
            seq: state.lastVisual.seq + 1,
          };
          const contRender = this.buildPayloadWithMeta(state, false, true);
          await this.replaceBoardMessage(session, contRender.payload, false);
        }
      } finally {
        session.busy = false;
      }
      return;
    }

    // 10) Cancel Adrenaline sub-menu
    if (parsed.action === 'cancel_adrenaline') {
      if (getPlayerSeatById(state, userId) !== state.currentTurn) {
        const turnName = state.players[state.currentTurn]?.name ?? 'đối thủ';
        await interaction.reply({
          content: `Chưa tới lượt của bạn. Hãy chờ ${turnName} xử lý xong rồi bấm lại.`,
          flags: MessageFlags.Ephemeral,
        });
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
            content: res.error ?? 'Hiện bạn chưa thể bắn được. Hãy kiểm tra lại lượt trên bàn rồi thử lại.',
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
        this.voice.prefetchTts(state.guildId, res.ttsNarration, state.matchId, res.voiceCue);

        // Lock controls while the play-once shot GIF + gunshot SFX + TTS play!
        // Note: Lethal shots stay in `phase === 'playing'` with `pendingTransition` so the shot GIF ALWAYS plays!
        const shouldLock = state.phase === 'playing';
        const { payload, media } = this.buildPayloadWithMeta(state, shouldLock);
        await this.replaceBoardMessage(session, payload, media.isAnimated);

        // Fire SFX synced to Frame 36 muzzle flash / dry click + Discord client GIF startup lead!
        this.triggerSyncedAudio(state, res, media);

        if (shouldLock) {
          await this.completeActionLifecycle(session, res, media);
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
            content: res.error ?? 'Bạn chưa thể dùng món đồ này lúc này. Hãy kiểm tra lại điều kiện trên bàn.',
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
        this.voice.prefetchTts(state.guildId, res.ttsNarration, state.matchId, res.voiceCue);

        const shouldLock = state.phase === 'playing';
        const { payload, media } = this.buildPayloadWithMeta(state, shouldLock);
        await this.replaceBoardMessage(session, payload, media.isAnimated);

        this.triggerSyncedAudio(state, res, media);

        if (shouldLock) {
          await this.completeActionLifecycle(session, res, media);
        }

        // Deliver private ephemeral intel card AFTER the final unlocked board message lands
        // so it ALWAYS appears right at the bottom beneath the active board (zero scrolling up, zero GIF reflow)!
        if (res.privateIntel) {
          await this.deliverPrivateIntel(session, interaction, res.privateIntel).catch((err) => {
            console.warn('[intel] Failed delivering private intel card:', err);
          });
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
        content:
          'Tính năng tiếng súng và giọng đọc chỉ dùng được trong server Discord, không dùng được ở tin nhắn riêng.',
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
        content:
          'Bạn chưa vào kênh thoại nào cả. Hãy vào một kênh thoại trước rồi bấm lại nút Bật Giọng Đọc nhé.',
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
          content:
            joined.error ??
            'Bot không vào được kênh thoại của bạn. Hãy kiểm tra quyền Kết nối và Nói của bot rồi thử lại.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (state.phase !== 'lobby') {
        this.voice.warmMatchVoices(
          state.matchId,
          state.guildId,
          state.players,
          state.mode === 'multi'
        );
      }
      await interaction.editReply({
        components: buildBoardComponents(state, {
          lockControls: false,
          voiceChannelName: vc.name,
        }),
      });
      this.voice.scheduleSyncedAudio(state.guildId, {
        matchId: state.matchId,
        delayMs: 80,
        voiceCue: {
          clipId: 'voice_connected',
          fallbackText: 'Bot đã vào kênh thoại rồi, tiếng súng và giọng đọc đã sẵn sàng.',
        },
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
    const { state } = session;
    if (!session.boardMessage) return;

    let safetyCounter = 0;
    while (
      state.phase === 'playing' &&
      state.players[state.currentTurn]?.isBot &&
      safetyCounter < 12
    ) {
      safetyCounter++;
      await sleep(450);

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
      this.voice.prefetchTts(state.guildId, res.ttsNarration, state.matchId, res.voiceCue);

      const stillLocked = state.phase === 'playing';
      const { payload, media } = this.buildPayloadWithMeta(state, stillLocked);
      const sentOk = await this.replaceBoardMessage(session, payload, media.isAnimated);
      if (!sentOk) break;

      this.triggerSyncedAudio(state, res, media);

      // Wait for Dealer's GIF (including lethal shot!) + Voice to finish completely!
      await this.waitForGifAndVoice(state, media);

      // Play queued transition (`finish_match`, `round_break`, or `reload_rack`)!
      if (res.hasPendingTransition && state.pendingTransition) {
        const kind = state.pendingTransition.kind;
        const transRes = applyPendingTransition(state);
        if (transRes.ok) {
          if (kind === 'finish_match') {
            this.settleIfFinished(state);
            this.voice.prefetchTts(
              state.guildId,
              transRes.ttsNarration,
              state.matchId,
              transRes.voiceCue
            );
            const finRender = this.buildPayloadWithMeta(state, false);
            await this.replaceBoardMessage(session, finRender.payload, finRender.media.isAnimated);
            this.triggerSyncedAudio(state, transRes, finRender.media);
            await this.voice.waitUntilQuiet(state.guildId, MAX_AUDIO_LOCK_WAIT_MS);
            this.voice.clearMatchVoices(state.matchId);
            return;
          }

          if (kind === 'round_break') {
            this.voice.prefetchTts(
              state.guildId,
              transRes.ttsNarration,
              state.matchId,
              transRes.voiceCue
            );
            const brkRender = this.buildPayloadWithMeta(state, false);
            await this.replaceBoardMessage(session, brkRender.payload, brkRender.media.isAnimated);
            this.triggerSyncedAudio(state, transRes, brkRender.media);
            return;
          }

          // reload_rack
          this.voice.prefetchTts(
            state.guildId,
            transRes.ttsNarration,
            state.matchId,
            transRes.voiceCue
          );
          const transRender = this.buildPayloadWithMeta(state, true);
          const reloadOk = await this.replaceBoardMessage(
            session,
            transRender.payload,
            transRender.media.isAnimated
          );
          if (!reloadOk) break;
          this.triggerSyncedAudio(state, transRes, transRender.media);
          await this.waitForGifAndVoice(state, transRender.media);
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
        : '_Bạn chưa có món đồ nào trên bàn. Đợi lượt nạp băng đạn mới để được phát thêm đồ nhé._';

    const embed = new EmbedBuilder()
      .setColor(0x39ff14)
      .setTitle('ĐỒ TRÊN BÀN CỦA BẠN & NHẮC LUẬT')
      .setDescription(
        [
          '**Những món đồ bạn đang giữ:**',
          itemsList,
          '',
          '**Nhắc nhanh luật chơi:**',
          `${pxText('px_shell_live', '[ĐẠN ĐỎ]')} **Đạn đỏ** sẽ nổ thật, làm người trúng mất 1 tim (hoặc 2 tim nếu đã dùng Cưa Sắt) rồi chuyển lượt sang người khác.`,
          `${pxText('px_shell_blank', '[ĐẠN XANH]')} **Đạn xanh** không gây sát thương. Nếu bạn tự bắn mình trúng đạn xanh thì được giữ lượt bắn tiếp; còn nếu bắn đối thủ trúng đạn xanh thì bạn mất lượt.`,
          `${pxText('px_shell_unk', '[BĂNG ĐẠN]')} **Tự nhớ số đạn:** Trên bàn không ghi sẵn bao nhiêu viên đỏ hay xanh. Bạn hãy để ý khay đạn lúc mới nạp để tự tính toán.`,
          `${pxText('px_cig', '[THUỐC LÁ]')} **Thuốc Lá theo băng đạn:** Nếu bạn chưa dùng kịp Thuốc Lá, món này sẽ tự mất đi mỗi khi bàn nạp băng đạn mới.`,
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

    const rankLines = RANK_TIERS.map((tier) => {
      const next = getRankTierById(tier.id + 1);
      const range =
        tier.id === RANK_TIERS.length
          ? `${tier.minPoints}+ điểm`
          : `${tier.minPoints}–${next.minPoints - 1} điểm`;
      return `${pxText(rankPixelEmoji(tier.id), `[Bậc ${tier.id}]`)} **${tier.name}** (${range})`;
    }).join('  ·  ');

    return new EmbedBuilder()
      .setColor(0x39ff14)
      .setTitle('HƯỚNG DẪN CHƠI CÒ QUAY SHOTGUN')
      .setDescription(
        [
          'Bạn có thể chơi một mình với Chủ Sòng, đấu tay đôi 2 người, hoặc mở bàn từ 2 đến 4 người ngay trên một bảng hình ảnh duy nhất.',
          '',
          `${pxText('px_alert', '[MẸO]')} **Bật tự chạy ảnh động:** Bạn hãy vào **Cài đặt Discord → Trợ năng → bật mục "Tự động phát ảnh GIF khi mở Discord"** để cảnh nạp đạn và bắn súng tự chạy mượt mà không cần rê chuột vào ảnh.`,
          '',
          '**1. Cách mở bàn và tính điểm xếp hạng:**',
          `${pxText('px_join', '[LỆNH]')} Dùng \`/coquay solo\` để đấu với Chủ Sòng, \`/coquay pvp\` để đấu 2 người, hoặc \`/coquay multi\` để mở bàn 2–4 người. Bạn có thể chọn chơi 1 hiệp nhanh hoặc 3 hiệp thắng 2.`,
          `${pxText('px_crown', '[ĐIỂM]')} Khi bật đấu xếp hạng, mỗi người đặt **${RANK_STAKE_POINTS} điểm** mỗi trận. Bàn 2 người thắng cộng 2 điểm, thua trừ 2 điểm; bàn 3 người thắng cộng 4 điểm; bàn 4 người thắng cộng 6 điểm. Điểm thấp nhất là 0 điểm.`,
          `${pxText('px_rank_8', '[HẠNG]')} Dùng \`/coquay hoso\` để đặt tên và chọn 1 trong 16 ảnh đại diện, \`/coquay rank\` để xem điểm và bậc hạng, \`/coquay bxh\` để xem 10 người cao điểm nhất server.`,
          `-# 8 bậc hạng: ${rankLines}`,
          '',
          '**2. Luật bắn và giọng đọc:**',
          `${pxText('px_shell_blank', '[ĐẠN XANH]')} **Đạn xanh** không làm mất tim. Tự bắn mình trúng đạn xanh thì bạn được bắn tiếp; bắn đối thủ trúng đạn xanh thì lượt chuyển sang người khác.`,
          `${pxText('px_shell_live', '[ĐẠN ĐỎ]')} **Đạn đỏ** làm người trúng mất 1 tim (hoặc 2 tim nếu đã dùng Cưa Sắt) rồi đổi lượt, trừ khi đối thủ đang bị Còng Tay.`,
          `${pxText('px_shell_unk', '[BĂNG ĐẠN]')} **Tự nhớ băng đạn:** Bot chỉ hiện khay đạn đỏ và đạn xanh lúc mới nạp, sau đó bạn phải tự đếm số viên còn lại.`,
          `${pxText('px_cig', '[THUỐC LÁ]')} **Thuốc Lá theo băng đạn:** Thuốc Lá chưa dùng sẽ tự mất đi mỗi khi bàn nạp băng đạn mới, nhớ dùng trước khi hết đạn.`,
          `${pxText('px_voice', '[THOẠI]')} **Âm thanh trong kênh thoại:** Hãy vào kênh thoại rồi bấm **Bật Giọng Đọc** hoặc dùng \`/coquay voice\` để nghe tiếng súng và giọng đọc tiếng Việt khớp với từng lượt.`,
          '',
          '**3. Công dụng 10 món đồ:**',
          ...catalogLines,
        ].join('\n')
      );
  }
}
