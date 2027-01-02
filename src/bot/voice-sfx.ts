import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import ffmpegPath from 'ffmpeg-static';
import {
  AudioPlayerStatus,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  getVoiceConnection,
  joinVoiceChannel,
  type AudioPlayer,
  type AudioResource,
  type VoiceConnection,
} from '@discordjs/voice';
import type { VoiceBasedChannel } from 'discord.js';
import type { SoundEffectKind, VoiceNarrationCue } from '../game/types';
import { fetchEdgeNeuralTtsMp3, fetchGoogleTranslateTtsMp3 } from './edge-tts';

export type { SoundEffectKind };

export interface SyncedAudioCue {
  sfx?: SoundEffectKind;
  /** Delay before firing SFX (and voice if voiceDelayMs is not set) */
  delayMs?: number;
  /** Optional secondary SFX (e.g. shell_drop during reload/beer, or stolen item SFX after Adrenaline injection) */
  secondarySfx?: SoundEffectKind;
  /** Delay before firing secondary SFX */
  secondaryDelayMs?: number;
  /** Optional independent delay for voice narration (e.g. speak on GIF open while reload SFX fires at Stage 3) */
  voiceDelayMs?: number;
  matchId?: string;
  voiceCue?: VoiceNarrationCue;
  /** Optional raw fallback TTS if no structured voiceCue is given */
  tts?: string;
}

const AUDIO_FILES: Record<SoundEffectKind, string> = {
  live_shot: 'live_shot.ogg',
  blank_shot: 'blank_shot.ogg',
  reload: 'reload.ogg',
  shell_drop: 'shell_drop.ogg',
  item_magnifying_glass: 'item_magnifying_glass.ogg',
  item_handsaw: 'item_handsaw.ogg',
  item_beer: 'item_beer.ogg',
  item_cigarettes: 'item_cigarettes.ogg',
  item_handcuffs: 'item_handcuffs.ogg',
  item_burner_phone: 'item_burner_phone.ogg',
  item_inverter: 'item_inverter.ogg',
  item_adrenaline: 'item_adrenaline.ogg',
  item_expired_meds: 'item_expired_meds.ogg',
  item_jammer: 'item_jammer.ogg',
  victory: 'victory.ogg',
};

type QueuedAudioItem =
  | { type: 'buffer'; ogg: Buffer; label: string }
  | { type: 'tts_dynamic'; text: string };

interface GuildVoiceState {
  connection: VoiceConnection;
  player: AudioPlayer;
  channelId: string;
  channelName: string;
  queue: QueuedAudioItem[];
  processing: boolean;
  currentResource: AudioResource | null;
  pendingTimers: Set<NodeJS.Timeout>;
  idleWaiters: Set<() => void>;
}

const TTS_CACHE_MAX = 24;

/**
 * Normalizes narration text and splits into TTS-safe chunks (<= maxLen chars).
 */
export function splitTtsChunks(rawText: string, maxLen = 175): string[] {
  const cleaned = rawText
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[*_`~>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];
  if (cleaned.length <= maxLen) return [cleaned];

  const chunks: string[] = [];
  const sentences = cleaned.split(/(?<=[.!?,;:])\s+/);
  let current = '';

  for (const sentence of sentences) {
    if (!sentence) continue;
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      const words = sentence.split(/\s+/);
      let part = '';
      for (const word of words) {
        if (!part) {
          part = word.slice(0, maxLen);
        } else if (part.length + 1 + word.length <= maxLen) {
          part += ` ${word}`;
        } else {
          chunks.push(part);
          part = word.slice(0, maxLen);
        }
      }
      if (part) chunks.push(part);
      continue;
    }

    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxLen) {
      current += ` ${sentence}`;
    } else {
      chunks.push(current.trim());
      current = sentence;
    }
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
}

/**
 * Converts MP3 buffer to 48kHz stereo Ogg/Opus cleanly (no tempo pitch artifacts — Edge Neural controls cadence natively!).
 */
function transcodeMp3ToOggOpus(mp3Buffer: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const bin = typeof ffmpegPath === 'string' ? ffmpegPath : 'ffmpeg';
    const child = spawn(
      bin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'mp3',
        '-i',
        'pipe:0',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'libopus',
        '-b:a',
        '44k',
        '-f',
        'ogg',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );

    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error('ffmpeg TTS transcode timeout'));
      }
    }, 5500);

    child.stdout.on('data', (d: Buffer) => outChunks.push(d));
    child.stderr.on('data', (d: Buffer) => errChunks.push(d));

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0 && outChunks.length > 0) {
        resolve(Buffer.concat(outChunks));
      } else {
        const errMsg = Buffer.concat(errChunks).toString('utf8').trim();
        reject(new Error(errMsg || `ffmpeg exited with code ${code}`));
      }
    });

    child.stdin.on('error', () => {
      // ignore EPIPE if ffmpeg exits early
    });
    child.stdin.end(mp3Buffer);
  });
}

/**
 * Zero-Lag Discord Voice SFX + Natural Vietnamese Voice Bank (Render Free Tier optimized):
 * 1) Pre-loads all 14 SFX + 45 pre-baked Vietnamese 48kHz Ogg/Opus voice clips into RAM (~1.2MB total)
 *    -> zero latency, ZERO network RTT, ZERO ffmpeg CPU spikes during combat!
 * 2) Per-Match Complete Natural Sentence Pre-Warming (`warmMatchVoices`):
 *    Synthesizes whole fluent Vietnamese sentences containing the players' chosen names
 *    ("Chúc mừng Minh Khôi đã giành chiến thắng chung cuộc!") once per match in the background,
 *    NEVER splicing isolated name clips onto verbs, and frees them immediately when the match ends.
 */
export class VoiceSfxManager {
  private readonly guilds = new Map<string, GuildVoiceState>();
  private readonly guildAudioModes = new Map<string, 'off' | 'sfx' | 'sfx_tts'>();
  private readonly sfxBank = new Map<SoundEffectKind, Buffer>();
  private readonly vitnoSfxBank = new Map<string, Buffer>();
  private readonly staticClipBank = new Map<string, Buffer>();
  private readonly matchVoiceBanks = new Map<string, Map<string, Buffer>>();
  private readonly ttsOggCache = new Map<string, Buffer>();
  private readonly inflightTts = new Map<string, Promise<Buffer | null>>();
  private edgeFailCount = 0;
  private edgeCooldownUntil = 0;
  private banksLoaded = false;

  private ensureBanksLoaded(): void {
    if (this.banksLoaded) return;
    this.banksLoaded = true;

    const audioDir = path.join(process.cwd(), 'assets/audio');
    for (const [kind, filename] of Object.entries(AUDIO_FILES) as Array<
      [SoundEffectKind, string]
    >) {
      const p = path.join(audioDir, filename);
      if (fs.existsSync(p)) {
        this.sfxBank.set(kind, fs.readFileSync(p));
      }
    }

    // Optional dedicated Vịt Nổ SFX overrides (drop .ogg files into assets/audio/vitno/)
    const vitnoDir = path.join(audioDir, 'vitno');
    if (fs.existsSync(vitnoDir)) {
      for (const file of fs.readdirSync(vitnoDir)) {
        if (!file.endsWith('.ogg')) continue;
        const id = file.slice(0, -4);
        this.vitnoSfxBank.set(id, fs.readFileSync(path.join(vitnoDir, file)));
      }
    }

    const ttsDir = path.join(audioDir, 'tts');
    if (fs.existsSync(ttsDir)) {
      for (const file of fs.readdirSync(ttsDir)) {
        if (!file.endsWith('.ogg')) continue;
        const id = file.slice(0, -4);
        this.staticClipBank.set(id, fs.readFileSync(path.join(ttsDir, file)));
      }
    }
  }

  getAudioMode(guildId?: string): 'off' | 'sfx' | 'sfx_tts' {
    if (!guildId || !this.guilds.has(guildId)) return 'off';
    return this.guildAudioModes.get(guildId) ?? 'sfx_tts';
  }

  setAudioMode(guildId: string | undefined, mode: 'off' | 'sfx' | 'sfx_tts'): void {
    if (!guildId) return;
    this.guildAudioModes.set(guildId, mode);
    if (mode === 'off') {
      this.leaveGuild(guildId);
    }
  }

  /**
   * Plays a public-only Vịt Nổ SFX and/or TTS cue respecting the guild's 3-level mode:
   * - 'off': silent
   * - 'sfx': dedicated Vịt Nổ SFX from assets/audio/vitno/*.ogg ONLY (NEVER falls back to Cò Quay SFX!)
   * - 'sfx_tts': dedicated Vịt Nổ SFX + clean, non-overlapping Vietnamese public narration
   */
  playVitNoCue(
    guildId: string | undefined,
    cue: {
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
      /** Sync delay in ms (GIF client load lead + animation impact offset) */
      delayMs?: number;
      publicVoiceText?: string;
    }
  ): boolean {
    if (!guildId) return false;
    const state = this.guilds.get(guildId);
    if (!state) return false;
    const mode = this.getAudioMode(guildId);
    if (mode === 'off') return false;
    this.ensureBanksLoaded();

    const sfxBuf = cue.sfx ? this.vitnoSfxBank.get(cue.sfx) : undefined;
    const cleanVoice =
      mode === 'sfx_tts' && cue.publicVoiceText
        ? cue.publicVoiceText
            .replace(/\*\*/g, '')
            .replace(/\bx2\b/gi, 'hai lượt')
            .replace(/1\/6/g, 'một phần sáu')
            .replace(/\b5s\b/gi, 'năm giây')
            .replace(/[^\p{L}\p{N}\s.,!?]/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        : '';

    if (!sfxBuf && !cleanVoice) return false;

    // Pre-synthesize TTS in parallel during the GIF delay so it plays with ZERO gap right after SFX!
    if (cleanVoice) {
      for (const chunk of splitTtsChunks(cleanVoice)) {
        void this.getOrSynthesizeTtsOgg(chunk);
      }
    }

    // Clear any stale pending audio from an older turn so old SFX/TTS never piles up!
    for (const oldTimer of state.pendingTimers) {
      clearTimeout(oldTimer);
    }
    state.pendingTimers.clear();

    const fireNow = () => {
      const liveState = this.guilds.get(guildId);
      if (!liveState) return;
      liveState.queue.length = 0;
      liveState.currentResource = null;
      liveState.processing = false;
      if (liveState.player.state.status !== AudioPlayerStatus.Idle) {
        liveState.player.stop(true);
      }

      if (cue.sfx === 'victory' && cleanVoice && sfxBuf) {
        // Announce the winner first, then play the full victory fanfare!
        for (const chunk of splitTtsChunks(cleanVoice)) {
          liveState.queue.push({ type: 'tts_dynamic', text: chunk });
        }
        liveState.queue.push({ type: 'buffer', ogg: sfxBuf, label: `vitno_sfx:${cue.sfx}` });
      } else {
        if (sfxBuf) {
          liveState.queue.push({ type: 'buffer', ogg: sfxBuf, label: `vitno_sfx:${cue.sfx}` });
        }
        if (cleanVoice) {
          for (const chunk of splitTtsChunks(cleanVoice)) {
            liveState.queue.push({ type: 'tts_dynamic', text: chunk });
          }
        }
      }

      void this.pumpQueue(guildId);
    };

    const delay = Math.max(0, Math.round(cue.delayMs ?? 0));
    if (delay === 0) {
      fireNow();
    } else {
      const timer = setTimeout(() => {
        state.pendingTimers.delete(timer);
        fireNow();
      }, delay);
      timer.unref();
      state.pendingTimers.add(timer);
    }

    return true;
  }

  getLoadedStaticClipCount(): number {
    this.ensureBanksLoaded();
    return this.staticClipBank.size;
  }

  hasStaticClip(clipId: string): boolean {
    this.ensureBanksLoaded();
    return this.staticClipBank.has(clipId);
  }

  hasSfx(kind: SoundEffectKind): boolean {
    this.ensureBanksLoaded();
    return this.sfxBank.has(kind);
  }

  isConnected(guildId?: string): boolean {
    if (!guildId) return false;
    return this.guilds.has(guildId);
  }

  getConnectedChannelName(guildId?: string): string | null {
    if (!guildId) return null;
    return this.guilds.get(guildId)?.channelName ?? null;
  }

  /**
   * Background-warms a curated set of COMPLETE, natural Vietnamese sentences containing each player's
   * real chosen name (hit, x2, self-shot, blank, handcuff, adrenaline steal, round win, match victory).
   * Supports incremental calls (e.g. warming as each player readies in lobby + finishing on match start),
   * skips keys already synthesized, and frees memory automatically via `clearMatchVoices(matchId)`.
   */
  warmMatchVoices(
    matchId: string,
    guildId: string | undefined,
    players: Array<{ seat: number; name: string; id: string }>,
    isMulti: boolean
  ): void {
    if (!guildId || !this.guilds.has(guildId)) return;
    this.ensureBanksLoaded();

    let bank = this.matchVoiceBanks.get(matchId);
    if (!bank) {
      bank = new Map<string, Buffer>();
      this.matchVoiceBanks.set(matchId, bank);
    }

    const active = players.filter((p) => Boolean(p.id));
    const jobs: Array<{ key: string; sentence: string }> = [];

    // Priority 1: Most frequent immediate combat events (ready BEFORE first shot!)
    for (const p of active) {
      const cleanName = p.name.replace(/[^\p{L}\p{N}\s]/gu, '').trim() || 'người chơi';
      jobs.push(
        {
          key: `hit:${p.seat}`,
          sentence: `${cleanName} trúng đạn đỏ và mất một tim.`,
        },
        {
          key: `blank_keep:${p.seat}`,
          sentence: `${cleanName} tự bắn trúng đạn xanh nên được giữ nguyên lượt.`,
        },
        {
          key: `blank_act:${p.seat}`,
          sentence: `${cleanName} bắn trúng đạn xanh nên lượt chuyển sang người khác.`,
        },
        {
          key: `x2:${p.seat}`,
          sentence: `Nòng súng đã cưa, ${cleanName} trúng đạn đỏ và mất hai tim.`,
        },
        {
          key: `self_live:${p.seat}`,
          sentence: `Trời ơi, ${cleanName} tự bắn trúng đạn đỏ rồi.`,
        }
      );
    }

    // Priority 2: Key tactical items, round wins & match victory
    for (const p of active) {
      const cleanName = p.name.replace(/[^\p{L}\p{N}\s]/gu, '').trim() || 'người chơi';
      jobs.push(
        {
          key: `cuff:${p.seat}`,
          sentence: `${cleanName} bị còng tay nên sẽ mất lượt kế tiếp.`,
        },
        {
          key: `steal:${p.seat}`,
          sentence: `${cleanName} dùng Adrenaline lấy đồ của đối thủ và dùng luôn.`,
        },
        {
          key: `death:${p.seat}`,
          sentence: `${cleanName} đã hết tim và gục xuống sau phát đạn đỏ vừa rồi.`,
        },
        {
          key: `roundwin:${p.seat}`,
          sentence: `Hết hiệp này rồi, ${cleanName} đã giành phần thắng.`,
        },
        {
          key: `win:${p.seat}`,
          sentence: `Trận đấu kết thúc rồi. Chúc mừng ${cleanName} đã giành chiến thắng chung cuộc.`,
        }
      );
      if (isMulti) {
        jobs.push({
          key: `elim:${p.seat}`,
          sentence: `${cleanName} đã hết tim và bị loại khỏi bàn.`,
        });
      }
    }

    const pendingJobs = jobs.filter((j) => !bank!.has(j.key));
    if (pendingJobs.length === 0) return;

    // Run 1 sequential Edge Neural worker with gentle spacing so Microsoft Edge never drops concurrent sockets
    void (async () => {
      for (const job of pendingJobs) {
        if (!this.matchVoiceBanks.has(matchId) || !this.guilds.has(guildId)) return;
        if (bank!.has(job.key)) continue;
        const ogg = await this.getOrSynthesizeTtsOgg(job.sentence);
        if (ogg && this.matchVoiceBanks.has(matchId)) {
          bank!.set(job.key, ogg);
        }
        await new Promise((r) => setTimeout(r, 120));
      }
    })();
  }

  /** Frees all per-match synthesized voice buffers immediately when a match closes or finishes. */
  clearMatchVoices(matchId: string): void {
    this.matchVoiceBanks.delete(matchId);
  }

  async joinChannel(channel: VoiceBasedChannel): Promise<{ ok: boolean; error?: string }> {
    this.ensureBanksLoaded();
    const guildId = channel.guild.id;

    const existing = this.guilds.get(guildId);
    if (existing && existing.channelId === channel.id) {
      return { ok: true };
    }

    if (existing) {
      this.leaveGuild(guildId);
    }

    try {
      const connection = joinVoiceChannel({
        channelId: channel.id,
        guildId,
        adapterCreator: channel.guild.voiceAdapterCreator,
        selfDeaf: true,
        selfMute: false,
      });

      const player = createAudioPlayer({
        behaviors: {
          noSubscriber: NoSubscriberBehavior.Pause,
        },
      });

      connection.subscribe(player);

      const state: GuildVoiceState = {
        connection,
        player,
        channelId: channel.id,
        channelName: channel.name,
        queue: [],
        processing: false,
        currentResource: null,
        pendingTimers: new Set(),
        idleWaiters: new Set(),
      };

      // Guard with `oldState.resource === state.currentResource` so an async Idle event from
      // stopping a previous sound NEVER races with and cuts off a newly-started SFX!
      player.on('stateChange', (oldState, newState) => {
        if (
          oldState.status !== AudioPlayerStatus.Idle &&
          newState.status === AudioPlayerStatus.Idle &&
          oldState.resource === state.currentResource
        ) {
          state.currentResource = null;
          state.processing = false;
          void this.pumpQueue(guildId);
          this.notifyIdleIfQuiet(guildId);
        }
      });

      player.on('error', (err) => {
        console.warn(`[voice] Audio player error in guild ${guildId}:`, err.message);
        state.currentResource = null;
        state.processing = false;
        void this.pumpQueue(guildId);
        this.notifyIdleIfQuiet(guildId);
      });

      connection.on('error', (err) => {
        console.warn(`[voice] VoiceConnection error in guild ${guildId}:`, err.message);
        if (this.guilds.get(guildId)?.connection === connection) {
          this.leaveGuild(guildId);
        }
      });

      connection.on(VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([
            entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
            entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
          ]);
        } catch {
          if (this.guilds.get(guildId)?.connection === connection) {
            this.leaveGuild(guildId);
          }
        }
      });

      await entersState(connection, VoiceConnectionStatus.Ready, 12_000);

      this.guilds.set(guildId, state);
      return { ok: true };
    } catch (err) {
      const existingConn = getVoiceConnection(guildId);
      if (existingConn) {
        try {
          existingConn.destroy();
        } catch {
          // ignore
        }
      }
      this.guilds.delete(guildId);
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[voice] Failed joining voice channel ${channel.id}:`, msg);
      return {
        ok: false,
        error:
          'Bot không vào được kênh thoại của bạn. Hãy kiểm tra xem bot đã có quyền Kết nối và Nói trong kênh đó chưa rồi thử lại.',
      };
    }
  }

  /**
   * Only prefetches dynamic text when it is NOT already satisfied by our 0ms pre-baked bank
   * or pre-warmed per-match sentence bank.
   */
  prefetchTts(
    guildId: string | undefined,
    text: string | undefined,
    matchId?: string,
    voiceCue?: VoiceNarrationCue
  ): void {
    if (!guildId || !this.guilds.has(guildId)) return;
    this.ensureBanksLoaded();

    // If a 0ms static clip exists as instant fallback (or match sentence is already warmed),
    // NEVER waste Render CPU/network dynamically synthesizing fallback text that won't be played!
    if (voiceCue?.clipId && this.staticClipBank.has(voiceCue.clipId)) {
      return;
    }
    if (voiceCue?.matchSentenceKey && matchId) {
      const bank = this.matchVoiceBanks.get(matchId);
      if (bank?.has(voiceCue.matchSentenceKey)) return;
    }

    const fallback = voiceCue?.fallbackText ?? text;
    if (!fallback) return;
    const chunks = splitTtsChunks(fallback);
    for (const chunk of chunks) {
      void this.getOrSynthesizeTtsOgg(chunk);
    }
  }

  private async getOrSynthesizeTtsOgg(chunk: string): Promise<Buffer | null> {
    const cached = this.ttsOggCache.get(chunk);
    if (cached) {
      this.ttsOggCache.delete(chunk);
      this.ttsOggCache.set(chunk, cached);
      return cached;
    }

    const existingPromise = this.inflightTts.get(chunk);
    if (existingPromise) return existingPromise;

    const promise = (async (): Promise<Buffer | null> => {
      try {
        let mp3: Buffer | null = null;
        const now = Date.now();
        if (now >= this.edgeCooldownUntil) {
          try {
            mp3 = await fetchEdgeNeuralTtsMp3(chunk, {
              voice: 'vi-VN-NamMinhNeural',
              rate: '+5%',
              timeoutMs: 2500,
            });
            this.edgeFailCount = 0;
          } catch {
            this.edgeFailCount += 1;
            if (this.edgeFailCount >= 2) {
              // Skip broken Edge WSS for 10 minutes so Google TTS responds in ~150ms immediately!
              this.edgeCooldownUntil = Date.now() + 10 * 60_000;
            }
          }
        }
        if (!mp3) {
          mp3 = await fetchGoogleTranslateTtsMp3(chunk, {
            lang: 'vi',
            timeoutMs: 4500,
          });
        }
        const ogg = await transcodeMp3ToOggOpus(mp3);
        if (this.ttsOggCache.size >= TTS_CACHE_MAX) {
          const oldestKey = this.ttsOggCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.ttsOggCache.delete(oldestKey);
          }
        }
        this.ttsOggCache.set(chunk, ogg);
        return ogg;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[voice-tts] All TTS providers failed for "${chunk.slice(0, 40)}":`, msg);
        return null;
      } finally {
        this.inflightTts.delete(chunk);
      }
    })();

    this.inflightTts.set(chunk, promise);
    return promise;
  }

  /**
   * Schedules SFX + zero-lag Vietnamese narration synced to the board GIF animation.
   */
  scheduleSyncedAudio(guildId: string | undefined, cue: SyncedAudioCue): boolean {
    if (!guildId) return false;
    const state = this.guilds.get(guildId);
    if (!state) return false;
    this.ensureBanksLoaded();

    const hasSfx = Boolean(cue.sfx);
    const hasVoice = Boolean(
      cue.voiceCue?.clipId ||
        cue.voiceCue?.matchSentenceKey ||
        cue.voiceCue?.fallbackText ||
        (cue.tts && cue.tts.trim().length > 0)
    );
    if (!hasSfx && !hasVoice) return false;

    if (hasVoice) {
      this.prefetchTts(guildId, cue.tts, cue.matchId, cue.voiceCue);
    }

    const sfxDelay = Math.max(0, Math.round(cue.delayMs ?? 0));
    const hasSplitVoiceDelay =
      cue.voiceDelayMs !== undefined && hasSfx && hasVoice;
    const voiceDelay = Math.max(
      0,
      Math.round(cue.voiceDelayMs ?? cue.delayMs ?? 0)
    );

    // When a new combat SFX cue arrives, cancel any stale delayed audio timers from an older turn!
    if (hasSfx) {
      for (const oldTimer of state.pendingTimers) {
        clearTimeout(oldTimer);
      }
      state.pendingTimers.clear();
    }

    const pushVoiceItems = (liveState: GuildVoiceState): void => {
      const vc = cue.voiceCue;
      let queuedAnyVoice = false;

      if (vc?.matchSentenceKey && cue.matchId) {
        const matchBuf = this.matchVoiceBanks.get(cue.matchId)?.get(vc.matchSentenceKey);
        if (matchBuf) {
          liveState.queue.push({
            type: 'buffer',
            ogg: matchBuf,
            label: `match:${vc.matchSentenceKey}`,
          });
          queuedAnyVoice = true;
        }
      }

      if (!queuedAnyVoice && vc?.clipId) {
        const clipBuf = this.staticClipBank.get(vc.clipId);
        if (clipBuf) {
          liveState.queue.push({
            type: 'buffer',
            ogg: clipBuf,
            label: `clip:${vc.clipId}`,
          });
          queuedAnyVoice = true;
        }
      }

      if (!queuedAnyVoice) {
        const fallback = vc?.fallbackText ?? cue.tts;
        if (fallback) {
          for (const chunk of splitTtsChunks(fallback)) {
            liveState.queue.push({ type: 'tts_dynamic', text: chunk });
          }
        }
      }
    };

    const scheduleFn = (delay: number, fn: () => void) => {
      if (delay === 0) {
        fn();
        return;
      }
      const timer = setTimeout(() => {
        state.pendingTimers.delete(timer);
        fn();
      }, delay);
      timer.unref();
      state.pendingTimers.add(timer);
    };

    if (hasSplitVoiceDelay) {
      // Split timeline (e.g. Reload / Round Clear): narration speaks right when GIF opens,
      // shell_drop.ogg plays when shells hit the tray, and reload.ogg fires on Stage 3 shotgun rack!
      scheduleFn(voiceDelay, () => {
        const liveState = this.guilds.get(guildId);
        if (!liveState) return;
        liveState.queue.length = 0;
        liveState.currentResource = null;
        liveState.processing = false;
        if (liveState.player.state.status !== AudioPlayerStatus.Idle) {
          liveState.player.stop(true);
        }
        pushVoiceItems(liveState);
        void this.pumpQueue(guildId);
      });

      if (cue.secondarySfx && cue.secondaryDelayMs !== undefined) {
        const secDelay = Math.max(0, Math.round(cue.secondaryDelayMs));
        scheduleFn(secDelay, () => {
          const liveState = this.guilds.get(guildId);
          if (!liveState || !cue.secondarySfx) return;
          const secBuf = this.sfxBank.get(cue.secondarySfx);
          if (secBuf) {
            liveState.queue.push({ type: 'buffer', ogg: secBuf, label: `sfx:${cue.secondarySfx}` });
            void this.pumpQueue(guildId);
          }
        });
      }

      scheduleFn(sfxDelay, () => {
        const liveState = this.guilds.get(guildId);
        if (!liveState || !cue.sfx) return;
        const sfxBuf = this.sfxBank.get(cue.sfx);
        if (sfxBuf) {
          liveState.queue.push({ type: 'buffer', ogg: sfxBuf, label: `sfx:${cue.sfx}` });
          void this.pumpQueue(guildId);
        }
      });
      return true;
    }

    const isComboSecondary = Boolean(cue.secondarySfx && cue.secondaryDelayMs !== undefined);

    const triggerNow = () => {
      const liveState = this.guilds.get(guildId);
      if (!liveState) return;

      if (hasSfx) {
        liveState.queue.length = 0;
        liveState.currentResource = null;
        liveState.processing = false;
        if (liveState.player.state.status !== AudioPlayerStatus.Idle) {
          liveState.player.stop(true);
        }
      } else if (liveState.queue.length > 3) {
        liveState.queue.splice(0, liveState.queue.length - 2);
      }

      if (cue.sfx) {
        const sfxBuf = this.sfxBank.get(cue.sfx);
        if (sfxBuf) {
          liveState.queue.push({ type: 'buffer', ogg: sfxBuf, label: `sfx:${cue.sfx}` });
        }
      }

      // If a combo secondary SFX is scheduled (e.g. Beer -> shell_drop, or Adrenaline -> stolen item),
      // defer voice narration until the secondary SFX fires so the audio tells the story in order!
      if (!isComboSecondary) {
        pushVoiceItems(liveState);
      }
      void this.pumpQueue(guildId);
    };

    scheduleFn(sfxDelay, triggerNow);

    if (isComboSecondary && cue.secondarySfx) {
      const secDelay = Math.max(0, Math.round(cue.secondaryDelayMs ?? 0));
      scheduleFn(secDelay, () => {
        const liveState = this.guilds.get(guildId);
        if (!liveState || !cue.secondarySfx) return;
        const secBuf = this.sfxBank.get(cue.secondarySfx);
        if (secBuf) {
          liveState.queue.push({ type: 'buffer', ogg: secBuf, label: `sfx:${cue.secondarySfx}` });
        }
        pushVoiceItems(liveState);
        void this.pumpQueue(guildId);
      });
    }
    return true;
  }

  playSfx(guildId: string | undefined, kind: SoundEffectKind): boolean {
    return this.scheduleSyncedAudio(guildId, { sfx: kind, delayMs: 0 });
  }

  speakVietnamese(guildId: string | undefined, text: string): boolean {
    return this.scheduleSyncedAudio(guildId, { tts: text, delayMs: 0 });
  }

  private isQuiet(state: GuildVoiceState): boolean {
    return (
      !state.processing &&
      state.queue.length === 0 &&
      state.pendingTimers.size === 0 &&
      state.player.state.status === AudioPlayerStatus.Idle
    );
  }

  private notifyIdleIfQuiet(guildId: string): void {
    const state = this.guilds.get(guildId);
    if (!state || !this.isQuiet(state)) return;
    for (const resolve of Array.from(state.idleWaiters)) {
      state.idleWaiters.delete(resolve);
      resolve();
    }
  }

  waitUntilQuiet(guildId: string | undefined, maxWaitMs = 5200): Promise<void> {
    if (!guildId) return Promise.resolve();
    const state = this.guilds.get(guildId);
    if (!state || this.isQuiet(state)) return Promise.resolve();

    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        state.idleWaiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, Math.max(200, maxWaitMs));
      timer.unref();
      state.idleWaiters.add(finish);
    });
  }

  private async pumpQueue(guildId: string): Promise<void> {
    const state = this.guilds.get(guildId);
    if (!state || state.processing) return;
    if (state.queue.length === 0) {
      this.notifyIdleIfQuiet(guildId);
      return;
    }

    const next = state.queue.shift()!;
    state.processing = true;

    try {
      let oggBuf: Buffer | null = null;
      if (next.type === 'buffer') {
        oggBuf = next.ogg;
      } else {
        oggBuf = await this.getOrSynthesizeTtsOgg(next.text);
      }

      const stillAlive = this.guilds.get(guildId);
      if (!stillAlive || !oggBuf) {
        if (stillAlive) {
          stillAlive.processing = false;
          void this.pumpQueue(guildId);
        }
        return;
      }

      const stream = Readable.from(oggBuf);
      const resource = createAudioResource(stream, {
        inputType: StreamType.OggOpus,
      });
      stillAlive.currentResource = resource;
      stillAlive.player.play(resource);
    } catch (err) {
      console.warn(`[voice] Failed playing queued item:`, err);
      state.currentResource = null;
      state.processing = false;
      void this.pumpQueue(guildId);
    }
  }

  leaveGuild(guildId?: string): void {
    if (!guildId) return;
    const state = this.guilds.get(guildId);
    if (state) {
      for (const timer of state.pendingTimers) {
        clearTimeout(timer);
      }
      state.pendingTimers.clear();
      state.queue.length = 0;
      state.processing = false;
      for (const resolve of Array.from(state.idleWaiters)) {
        resolve();
      }
      state.idleWaiters.clear();
      try {
        state.player.stop(true);
      } catch {
        // ignore
      }
      try {
        state.connection.destroy();
      } catch {
        // ignore
      }
      this.guilds.delete(guildId);
    } else {
      const conn = getVoiceConnection(guildId);
      if (conn) {
        try {
          conn.destroy();
        } catch {
          // ignore
        }
      }
    }
  }

  leaveAll(): void {
    for (const guildId of Array.from(this.guilds.keys())) {
      this.leaveGuild(guildId);
    }
  }
}
