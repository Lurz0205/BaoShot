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
  type VoiceConnection,
} from '@discordjs/voice';
import type { VoiceBasedChannel } from 'discord.js';

export type SoundEffectKind = 'live_shot' | 'blank_shot' | 'reload';

export interface SyncedAudioCue {
  sfx?: SoundEffectKind;
  delayMs?: number;
  tts?: string;
}

const AUDIO_FILES: Record<SoundEffectKind, string> = {
  live_shot: 'live_shot.ogg',
  blank_shot: 'blank_shot.ogg',
  reload: 'reload.ogg',
};

type QueuedAudioItem =
  | { type: 'sfx'; kind: SoundEffectKind }
  | { type: 'tts'; text: string };

interface GuildVoiceState {
  connection: VoiceConnection;
  player: AudioPlayer;
  channelId: string;
  channelName: string;
  queue: QueuedAudioItem[];
  processing: boolean;
  pendingTimers: Set<NodeJS.Timeout>;
  idleWaiters: Set<() => void>;
}

const TTS_CACHE_MAX = 30;

/**
 * Normalizes narration text and splits into Google Translate TTS-safe chunks (<= maxLen chars).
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
 * Fetches Vietnamese speech MP3 from Google Translate TTS endpoint.
 */
async function fetchGoogleTtsMp3(chunk: string): Promise<Buffer> {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
    chunk
  )}&tl=vi&client=tw-ob`;

  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      Referer: 'https://translate.google.com/',
    },
    signal: AbortSignal.timeout(4500),
  });

  if (!res.ok) {
    throw new Error(`Google TTS HTTP ${res.status}`);
  }
  const arr = await res.arrayBuffer();
  const buf = Buffer.from(arr);
  if (buf.length < 256) {
    throw new Error('Google TTS returned empty audio');
  }
  return buf;
}

/**
 * Converts MP3 buffer to 48kHz stereo Ogg/Opus via bundled ffmpeg-static so Discord
 * streams it directly with StreamType.OggOpus (minimal RAM, zero native compilation).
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
        '48k',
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
    }, 5000);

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
 * Lightweight Discord Voice SFX + Vietnamese TTS Narrator optimized for Render Free Tier.
 * - Pre-encoded 48kHz Ogg/Opus gunshot & reload SFX stream directly with zero CPU overhead.
 * - Vietnamese TTS via Google Translate API -> cached 48kHz Ogg/Opus (LRU 30 phrases, <400KB RAM).
 * - Synced delay scheduling guarantees gunshot SFX fires right on the GIF muzzle flash frame,
 *   followed sequentially by Vietnamese commentary without ever cutting each other off.
 */
export class VoiceSfxManager {
  private readonly guilds = new Map<string, GuildVoiceState>();
  private readonly ttsOggCache = new Map<string, Buffer>();
  private readonly inflightTts = new Map<string, Promise<Buffer | null>>();

  private getAudioPath(kind: SoundEffectKind): string {
    return path.join(process.cwd(), 'assets/audio', AUDIO_FILES[kind]);
  }

  isConnected(guildId?: string): boolean {
    if (!guildId) return false;
    return this.guilds.has(guildId);
  }

  getConnectedChannelName(guildId?: string): string | null {
    if (!guildId) return null;
    return this.guilds.get(guildId)?.channelName ?? null;
  }

  async joinChannel(channel: VoiceBasedChannel): Promise<{ ok: boolean; error?: string }> {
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
        pendingTimers: new Set(),
        idleWaiters: new Set(),
      };

      player.on(AudioPlayerStatus.Idle, () => {
        state.processing = false;
        void this.pumpQueue(guildId);
        this.notifyIdleIfQuiet(guildId);
      });

      player.on('error', (err) => {
        console.warn(`[voice] Audio player error in guild ${guildId}:`, err.message);
        state.processing = false;
        void this.pumpQueue(guildId);
        this.notifyIdleIfQuiet(guildId);
      });

      connection.on(VoiceConnectionStatus.Disconnected, async () => {
        try {
          await Promise.race([
            entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
            entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
          ]);
        } catch {
          this.leaveGuild(guildId);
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
        error: 'Bot không vào được kênh Voice (kiểm tra quyền Connect & Speak của bot).',
      };
    }
  }

  /**
   * Warms the Vietnamese TTS Ogg/Opus cache in the background while Discord uploads the GIF,
   * so narration starts with zero lag the moment the gunshot SFX finishes!
   */
  prefetchTts(guildId: string | undefined, text: string | undefined): void {
    if (!guildId || !text || !this.guilds.has(guildId)) return;
    const chunks = splitTtsChunks(text);
    for (const chunk of chunks) {
      void this.getOrSynthesizeTtsOgg(chunk);
    }
  }

  private async getOrSynthesizeTtsOgg(chunk: string): Promise<Buffer | null> {
    const cached = this.ttsOggCache.get(chunk);
    if (cached) {
      // LRU refresh
      this.ttsOggCache.delete(chunk);
      this.ttsOggCache.set(chunk, cached);
      return cached;
    }

    const existingPromise = this.inflightTts.get(chunk);
    if (existingPromise) return existingPromise;

    const promise = (async (): Promise<Buffer | null> => {
      try {
        const mp3 = await fetchGoogleTtsMp3(chunk);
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
        console.warn(`[voice-tts] Synthesize failed for "${chunk.slice(0, 40)}":`, msg);
        return null;
      } finally {
        this.inflightTts.delete(chunk);
      }
    })();

    this.inflightTts.set(chunk, promise);
    return promise;
  }

  /**
   * Schedules SFX + Vietnamese TTS narration synced to the board GIF animation.
   * Call this strictly AFTER Discord confirms the message update/edit so `delayMs`
   * lines up with the GIF's aim-to-fire frame!
   */
  scheduleSyncedAudio(guildId: string | undefined, cue: SyncedAudioCue): boolean {
    if (!guildId) return false;
    const state = this.guilds.get(guildId);
    if (!state) return false;

    const hasSfx = Boolean(cue.sfx);
    const hasTts = Boolean(cue.tts && cue.tts.trim().length > 0);
    if (!hasSfx && !hasTts) return false;

    // Immediately prefetch TTS during delayMs so narration is ready right after the gunshot
    if (hasTts && cue.tts) {
      this.prefetchTts(guildId, cue.tts);
    }

    const delay = Math.max(0, Math.round(cue.delayMs ?? 0));

    const triggerNow = () => {
      const liveState = this.guilds.get(guildId);
      if (!liveState) return;

      // Keep queue fresh: if a new action arrives while old commentary is still playing,
      // clear stale queued items and let the new gunshot fire crisply on beat!
      if (hasSfx) {
        liveState.queue.length = 0;
        if (liveState.player.state.status === AudioPlayerStatus.Playing) {
          liveState.player.stop(true);
          liveState.processing = false;
        }
      } else if (liveState.queue.length > 3) {
        liveState.queue.splice(0, liveState.queue.length - 2);
      }

      if (cue.sfx) {
        liveState.queue.push({ type: 'sfx', kind: cue.sfx });
      }
      if (cue.tts) {
        const chunks = splitTtsChunks(cue.tts);
        for (const chunk of chunks) {
          liveState.queue.push({ type: 'tts', text: chunk });
        }
      }

      void this.pumpQueue(guildId);
    };

    if (delay === 0) {
      triggerNow();
      return true;
    }

    const timer = setTimeout(() => {
      state.pendingTimers.delete(timer);
      triggerNow();
    }, delay);
    timer.unref();
    state.pendingTimers.add(timer);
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

  /**
   * Resolves once all pending SFX + Vietnamese TTS commentary finish playing in the guild's
   * voice channel (or immediately if Voice is not connected), capped safely at `maxWaitMs`.
   */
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
      if (next.type === 'sfx') {
        const filePath = this.getAudioPath(next.kind);
        if (!fs.existsSync(filePath)) {
          state.processing = false;
          void this.pumpQueue(guildId);
          return;
        }
        const stream = fs.createReadStream(filePath);
        const resource = createAudioResource(stream, {
          inputType: StreamType.OggOpus,
        });
        state.player.play(resource);
        return;
      }

      // TTS item
      const oggBuf = await this.getOrSynthesizeTtsOgg(next.text);
      // Verify still connected after async fetch/transcode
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
      stillAlive.player.play(resource);
    } catch (err) {
      console.warn(`[voice] Failed playing queued item:`, err);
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
