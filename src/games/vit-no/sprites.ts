import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import type { SpriteLibrary } from '../../render/surface';

let cachedVitNoSprites: SpriteLibrary | null = null;

export function getVitNoAssetsDir(): string {
  return path.join(process.cwd(), 'assets/pixel/vitno');
}

/**
 * Loads all 40 original Vịt Nổ pixel-art PNG sprites once into RAM (< 1.2 MB).
 */
export function loadVitNoSprites(): SpriteLibrary {
  if (cachedVitNoSprites) return cachedVitNoSprites;

  const baseDir = getVitNoAssetsDir();
  const manifestPath = path.join(baseDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
    string,
    { file: string }
  >;

  const library: SpriteLibrary = {};
  for (const [key, entry] of Object.entries(manifest)) {
    const pngBuf = fs.readFileSync(path.join(baseDir, entry.file));
    const parsed = PNG.sync.read(pngBuf);
    library[key] = {
      width: parsed.width,
      height: parsed.height,
      data: new Uint8Array(parsed.data),
    };
  }

  cachedVitNoSprites = library;
  return library;
}
