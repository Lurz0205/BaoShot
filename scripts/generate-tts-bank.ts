import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';

const OUT_DIR = path.join(process.cwd(), 'assets/audio/tts');

/**
 * 34 varied, natural Vietnamese studio voice clips pre-baked to 48kHz Ogg/Opus.
 * Zero network latency, zero ffmpeg CPU spike during gameplay on Render Free Tier!
 */
export const STATIC_TTS_BANK: Record<string, string> = {
  // Live shot hits (standard 1 dmg)
  live_hit_1: 'Bùm! Đạn thật nổ tung! Mất một tim rồi!',
  live_hit_2: 'Đoàng! Dính trọn viên đạn đỏ cực rát!',
  live_hit_3: 'Chí mạng! Một phát đạn thật chuẩn xác không trượt phát nào!',
  live_hit_4: 'Nổ tan xác! Quá đau cho pha rút cò này!',

  // Live shot x2 sawed-off hits
  live_x2_1: 'Cưa nòng nhân đôi sát thương! Bay thẳng hai tim máu!',
  live_x2_2: 'Đoàng! Hai sát thương chí tử từ nòng cưa cực khét!',
  live_x2_3: 'Quá tàn bạo! Một phát đạn cưa nòng thổi bay hai tim!',

  // Live shot self-hit
  live_self_1: 'Ôi trời ơi! Tự bắn vào mình trúng ngay đạn thật!',
  live_self_2: 'Bùm! Đen thôi đỏ quên đi, tự bóp cò ăn trọn viên đạn đỏ!',

  // Blank shots (opponent or self)
  blank_1: 'Tạch! Đạn giả rồi, hú vía trong gang tấc!',
  blank_2: 'Cạch! Ổ rỗng không nổ, thoát chết ngoạn mục!',
  blank_3: 'Không nổ! Đạn xanh cứu mạng pha này!',
  blank_4: 'Tạch! Vẫn còn thở là vẫn còn gỡ, đổi lượt nào!',

  // Reload / Shuffle
  reload_1: 'Hết đạn rồi! Đang nạp và xáo trộn băng đạn mới vào buồng súng!',
  reload_2: 'Lên băng đạn mới! Xáo ngẫu nhiên toàn bộ đạn đỏ và đạn xanh!',
  reload_3: 'Cạch cạch! Đang nạp băng đạn mới, chuẩn bị căng não tiếp nào!',

  // Match Start
  match_start_1: 'Trận đấu bắt đầu! Xáo băng đạn đầu tiên, chúc anh em may mắn!',
  match_start_2: 'Đủ người sẵn sàng! Khai hỏa sòng cò quay sinh tử!',

  // Round Break / Intermission
  round_break_1: 'Hết hiệp! Quá căng thẳng! Nghỉ lấy hơi rồi bấm sẵn sàng sang hiệp mới nào!',
  round_break_2: 'Kết thúc hiệp đấu! Mọi người bấm sẵn sàng để hồi đầy máu và nhận đồ mới!',

  // Next Round Start
  next_round_1: 'Bước sang hiệp mới! Đã hồi đầy tim và phát đồ mới, lên đạn thôi!',
  next_round_2: 'Hiệp đấu mới chính thức khai hỏa! Đang xáo băng đạn mới!',

  // Handcuff skip
  cuffed_skip_1: 'Đối thủ đang bị còng tay mất lượt! Tiếp tục giữ quyền cầm súng!',
  cuffed_skip_2: 'Bị còng cứng vào ghế rồi, mất trắng một lượt!',

  // Items (natural punchy callouts)
  item_magnifying_glass: 'Dùng kính lúp soi kín viên đạn trong nòng!',
  item_handsaw: 'Cưa ngắn nòng shotgun! Phát bắn tới nhân đôi sát thương!',
  item_beer: 'Uống một ngụm bia, xả thẳng viên đạn hiện tại ra ngoài!',
  item_cigarettes: 'Làm một hơi thuốc lá bình tĩnh, hồi ngay một tim máu!',
  item_handcuffs: 'Bẻ còng khóa tay! Đối thủ sẽ bị mất lượt kế tiếp!',
  item_burner_phone: 'Nhấc điện thoại cùi nghe mật báo từ đầu dây bí ẩn!',
  item_inverter: 'Kích hoạt bộ đảo cực! Lật ngược đạn đỏ và đạn xanh trong nòng!',
  item_adrenaline: 'Tiêm ống adrenaline, cướp thẳng đồ trên bàn của đối thủ!',
  item_expired_meds_heal: 'Thuốc hết hạn mà vẫn linh nghiệm! Hồi liền hai tim máu!',
  item_expired_meds_poison: 'Toang rồi! Uống trúng thuốc quá đát bị ngộ độc mất một tim!',
  item_jammer: 'Bật máy phá sóng! Khóa sạch túi đồ của đối thủ ở lượt kế tiếp!',
};

async function fetchGoogleTtsMp3(text: string): Promise<Buffer> {
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
    text
  )}&tl=vi&client=tw-ob`;
  const res = await fetch(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
      Referer: 'https://translate.google.com/',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function mp3ToOggOpus(mp3: Buffer): Promise<Buffer> {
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
        '-filter:a',
        'atempo=1.08',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-c:a',
        'libopus',
        '-b:a',
        '40k',
        '-f',
        'ogg',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] }
    );
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => err.push(d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0 && out.length > 0) resolve(Buffer.concat(out));
      else reject(new Error(Buffer.concat(err).toString() || `ffmpeg exit ${code}`));
    });
    child.stdin.end(mp3);
  });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const entries = Object.entries(STATIC_TTS_BANK);
  let totalBytes = 0;

  for (let i = 0; i < entries.length; i++) {
    const [id, text] = entries[i];
    const outPath = path.join(OUT_DIR, `${id}.ogg`);
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
      totalBytes += fs.statSync(outPath).size;
      continue;
    }
    const mp3 = await fetchGoogleTtsMp3(text);
    const ogg = await mp3ToOggOpus(mp3);
    fs.writeFileSync(outPath, ogg);
    totalBytes += ogg.length;
    // Polite delay so Google TTS never rate-limits
    await new Promise((r) => setTimeout(r, 140));
  }

  console.log(
    `Generated ${entries.length} pre-baked Vietnamese Ogg/Opus voice clips in assets/audio/tts/ (total ${(totalBytes / 1024).toFixed(1)} KB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
