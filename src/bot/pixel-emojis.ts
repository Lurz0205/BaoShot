import fs from 'node:fs';
import path from 'node:path';
import type { Client, ComponentEmojiResolvable } from 'discord.js';
import type { ItemId } from '../game/types';

export type PixelEmojiName =
  | 'px_hp_on'
  | 'px_hp_off'
  | 'px_shell_live'
  | 'px_shell_blank'
  | 'px_shell_unk'
  | 'px_shotgun'
  | 'px_fire'
  | 'px_target'
  | 'px_x2'
  | 'px_cuffed'
  | 'px_alert'
  | 'px_skull'
  | 'px_crown'
  | 'px_wheel'
  | 'px_reload'
  | 'px_mag'
  | 'px_saw'
  | 'px_beer'
  | 'px_cig'
  | 'px_cuff'
  | 'px_phone'
  | 'px_inv'
  | 'px_adr'
  | 'px_meds'
  | 'px_jam'
  | 'px_join'
  | 'px_close'
  | 'px_voice'
  | 'px_rank_1'
  | 'px_rank_2'
  | 'px_rank_3'
  | 'px_rank_4'
  | 'px_rank_5'
  | 'px_rank_6'
  | 'px_rank_7'
  | 'px_rank_8';

export function rankPixelEmoji(tierId: number): PixelEmojiName {
  const clamped = Math.max(1, Math.min(8, Math.round(tierId || 1)));
  return `px_rank_${clamped}` as PixelEmojiName;
}

export const ITEM_PIXEL_EMOJI: Record<ItemId, PixelEmojiName> = {
  magnifying_glass: 'px_mag',
  handsaw: 'px_saw',
  beer: 'px_beer',
  cigarettes: 'px_cig',
  handcuffs: 'px_cuff',
  burner_phone: 'px_phone',
  inverter: 'px_inv',
  adrenaline: 'px_adr',
  expired_meds: 'px_meds',
  jammer: 'px_jam',
};

interface SyncedEmoji {
  id: string;
  name: string;
}

const syncedMap = new Map<string, SyncedEmoji>();

function getEmojiDir(): string {
  return path.join(process.cwd(), 'assets/pixel/emojis');
}

/**
 * Uploads any missing `px_*` pixel art PNGs to Discord Application Emojis (max 2,000 per bot,
 * works across every server automatically without using server emoji slots!).
 */
export async function syncApplicationPixelEmojis(client: Client<true>): Promise<number> {
  const app = client.application;
  if (!app) return 0;

  const emojiDir = getEmojiDir();
  const manifestPath = path.join(emojiDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.warn('[emojis] assets/pixel/emojis/manifest.json not found.');
    return 0;
  }

  const names = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as string[];

  try {
    const existing = await app.emojis.fetch();
    for (const emoji of existing.values()) {
      if (emoji.name) {
        syncedMap.set(emoji.name, { id: emoji.id, name: emoji.name });
      }
    }

    let uploaded = 0;
    for (const name of names) {
      if (syncedMap.has(name)) continue;
      const filePath = path.join(emojiDir, `${name}.png`);
      if (!fs.existsSync(filePath)) continue;
      try {
        const created = await app.emojis.create({
          attachment: fs.readFileSync(filePath),
          name,
        });
        if (created.name) {
          syncedMap.set(created.name, { id: created.id, name: created.name });
          uploaded++;
        }
      } catch (err) {
        console.warn(`[emojis] Failed uploading ${name}:`, err);
      }
    }

    console.log(
      `[emojis] Pixel art emojis ready: ${syncedMap.size}/${names.length} (uploaded ${uploaded} new)`
    );
    return syncedMap.size;
  } catch (err) {
    console.warn('[emojis] Could not fetch/sync Application Emojis:', err);
    return syncedMap.size;
  }
}

/**
 * Returns Discord custom emoji markup `<:name:id>` for embeds/text,
 * or a crisp ASCII fallback (never default Unicode emojis).
 */
export function pxText(name: PixelEmojiName, asciiFallback = ''): string {
  const found = syncedMap.get(name);
  if (found) {
    return `<:${found.name}:${found.id}>`;
  }
  return asciiFallback;
}

/**
 * Returns `{ id, name }` for Discord Buttons and Select Menu Options when synced,
 * or `undefined` if not synced yet (so Discord never throws an invalid emoji error
 * and never falls back to default Unicode emojis).
 */
export function pxComponent(name: PixelEmojiName): ComponentEmojiResolvable | undefined {
  const found = syncedMap.get(name);
  if (!found) return undefined;
  return { id: found.id, name: found.name };
}

/** Test helper to inject mock emoji IDs during unit tests */
export function _setSyncedEmojisForTest(entries: Record<string, string>): void {
  syncedMap.clear();
  for (const [name, id] of Object.entries(entries)) {
    syncedMap.set(name, { id, name });
  }
}
