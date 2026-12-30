import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { loadSpriteLibrary, PixelSurface, type SpriteData } from '../src/render/surface';

const OUT_DIR = path.join(process.cwd(), 'assets/pixel/emojis');
const EMOJI_SIZE = 64;

const SPRITE_EMOJI_MAP: Record<string, string> = {
  px_hp_on: 'hud_charge_full',
  px_hp_off: 'hud_charge_empty',
  px_shell_live: 'shell_live',
  px_shell_blank: 'shell_blank',
  px_shell_unk: 'shell_unknown',
  px_shotgun: 'shotgun_idle',
  px_fire: 'vfx_muzzle_2',
  px_target: 'vfx_scan_reticle',
  px_x2: 'hud_badge_double_dmg',
  px_cuffed: 'hud_badge_cuffed',
  px_alert: 'hud_crt_alert',
  px_skull: 'skull_dead',
  px_crown: 'winner_skull',
  px_wheel: 'hud_penalty_wheel',
  px_reload: 'vfx_reload_clink',
  px_mag: 'item_magnifying_glass',
  px_saw: 'item_handsaw',
  px_beer: 'item_beer',
  px_cig: 'item_cigarettes',
  px_cuff: 'item_handcuffs',
  px_phone: 'item_burner_phone',
  px_inv: 'item_inverter',
  px_adr: 'item_adrenaline',
  px_meds: 'item_expired_meds',
  px_jam: 'item_jammer',
  px_join: 'player_gas_mask',
  px_close: 'vfx_glitch_shatter',
};

function spriteToSquareEmoji(sprite: SpriteData, size = EMOJI_SIZE): Buffer {
  const pad = 4;
  const maxInner = size - pad * 2;
  const scale = Math.max(1, Math.min(maxInner / sprite.width, maxInner / sprite.height));
  // Prefer integer scaling if it fits nicely, else crisp nearest-neighbor fit
  const intScale = Math.floor(scale);
  const useScale = intScale >= 1 && sprite.width * intScale >= maxInner * 0.55 ? intScale : scale;
  const w = Math.max(8, Math.round(sprite.width * useScale));
  const h = Math.max(8, Math.round(sprite.height * useScale));
  const ox = Math.floor((size - w) / 2);
  const oy = Math.floor((size - h) / 2);

  const surface = new PixelSurface(size, size);
  surface.blitScaled(sprite, ox, oy, w, h);

  const png = new PNG({ width: size, height: size });
  png.data = Buffer.from(surface.data);
  return PNG.sync.write(png, { colorType: 6 });
}

/**
 * Hand-crafted crisp 16x16 pixel art neon CRT speaker icon for Voice SFX button.
 */
function buildPixelVoiceIcon(): Buffer {
  const grid = [
    '................',
    '.......OO.......',
    '......OGGO......',
    '.....OGGGGO..C..',
    '..OOOGGGGGO...C.',
    '.OGGGGGGGGO.C..C',
    '.OGGGGGGGGO..C.C',
    '.OGGGGGGGGO..C.C',
    '.OGGGGGGGGO..C.C',
    '.OGGGGGGGGO..C.C',
    '.OGGGGGGGGO.C..C',
    '..OOOGGGGGO...C.',
    '.....OGGGGO..C..',
    '......OGGO......',
    '.......OO.......',
    '................',
  ];
  const small = new PixelSurface(16, 16);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const ch = grid[y][x];
      if (ch === 'O') small.setPixel(x, y, [12, 16, 22, 255]);
      else if (ch === 'G') small.setPixel(x, y, [96, 118, 136, 255]);
      else if (ch === 'C') small.setPixel(x, y, [72, 255, 118, 255]);
    }
  }
  const upscaled = small.upscaleNearest(4);
  return upscaled.toPngBuffer();
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sprites = loadSpriteLibrary();
  const names: string[] = [];

  for (const [emojiName, spriteKey] of Object.entries(SPRITE_EMOJI_MAP)) {
    const spr = sprites[spriteKey];
    if (!spr) {
      throw new Error(`Missing sprite ${spriteKey} for emoji ${emojiName}`);
    }
    const buf = spriteToSquareEmoji(spr);
    fs.writeFileSync(path.join(OUT_DIR, `${emojiName}.png`), buf);
    names.push(emojiName);
  }

  fs.writeFileSync(path.join(OUT_DIR, 'px_voice.png'), buildPixelVoiceIcon());
  names.push('px_voice');

  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(names, null, 2));
  console.log(`Built ${names.length} crisp 64x64 pixel art emojis in assets/pixel/emojis/`);
}

main();
