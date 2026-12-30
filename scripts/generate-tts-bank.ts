import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { fetchEdgeNeuralTtsMp3 } from '../src/bot/edge-tts';

const OUT_DIR = path.join(process.cwd(), 'assets/audio/tts');

/**
 * 39 studio-grade Microsoft Edge Neural Vietnamese (`vi-VN-NamMinhNeural`) voice clips
 * pre-baked to 48kHz Ogg/Opus -> 0ms playback latency, ZERO CPU/network delay in combat!
 */
export const STATIC_TTS_BANK: Record<string, string> = {
  // Voice connection & lobby
  voice_connected: 'Đã bật âm thanh súng và giọng bình luận Cò Quay Shotgun!',
  lobby_open: 'Phòng chờ Cò Quay Shotgun đã mở! Mọi người nhập tên và bấm sẵn sàng nhé!',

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

  // Blank shot on SELF -> KEEPS TURN!
  blank_self_keep_1: 'Tạch! Đạn xanh! Tự bắn thoát nạn, giữ luôn lượt bắn tiếp!',
  blank_self_keep_2: 'Cạch! Đạn giả cực lì! Tim còn nguyên và vẫn giữ quyền cầm súng!',

  // Blank shots on OPPONENT -> SWAPS TURN!
  blank_1: 'Tạch! Đạn giả rồi, đổi lượt sang đối thủ!',
  blank_2: 'Cạch! Ổ rỗng không nổ, khẩu súng chuyển tay ngay!',
  blank_3: 'Không nổ! Trượt kèo đạn xanh, mất lượt rồi!',
  blank_4: 'Tạch! Đạn xanh cứu đối thủ, đổi lượt nào!',

  // Reload / Shuffle (ZERO red/blue count spoilers!)
  reload_1: 'Hết đạn rồi! Đang phát đồ và nạp băng đạn mới, nhớ nhìn kỹ để tự đếm nhé!',
  reload_2: 'Lên băng đạn mới! Tập trung mắt đếm kỹ đạn đỏ và đạn xanh trên khay nào!',
  reload_3: 'Cạch cạch! Nạp băng đạn mới và phát đồ tiếp tế, ai không đếm kịp là toang!',

  // Match Start (ZERO red/blue count spoilers!)
  match_start_1: 'Trận đấu bắt đầu! Phát đồ và xáo băng đạn đầu tiên, nhớ tự đếm đạn thật kỹ nhé!',
  match_start_2: 'Đủ người sẵn sàng! Khai hỏa sòng cò quay sinh tử, chuẩn bị đếm đạn trên bàn!',

  // Round Break / Intermission
  round_break_1: 'Hết hiệp! Quá căng thẳng! Nghỉ lấy hơi rồi bấm sẵn sàng sang hiệp mới nào!',
  round_break_2: 'Kết thúc hiệp đấu! Mọi người bấm sẵn sàng để hồi đầy máu và nhận đồ mới!',

  // Next Round Start (ZERO red/blue count spoilers!)
  next_round_1: 'Bước sang hiệp mới! Hồi đầy tim, phát đồ mới và nạp băng đạn, nhớ tự đếm nhé!',
  next_round_2: 'Hiệp đấu mới chính thức khai hỏa! Tập trung đếm đạn trên khay trước khi xáo!',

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
  const force = process.argv.includes('--force');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const entries = Object.entries(STATIC_TTS_BANK);
  let totalBytes = 0;
  let cursor = 0;
  let doneCount = 0;

  const worker = async () => {
    while (cursor < entries.length) {
      const idx = cursor++;
      const [id, text] = entries[idx];
      const outPath = path.join(OUT_DIR, `${id}.ogg`);
      if (!force && fs.existsSync(outPath) && fs.statSync(outPath).size > 512) {
        totalBytes += fs.statSync(outPath).size;
        doneCount++;
        continue;
      }
      let mp3: Buffer | null = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        try {
          mp3 = await fetchEdgeNeuralTtsMp3(text, {
            voice: 'vi-VN-NamMinhNeural',
            rate: '+5%',
            timeoutMs: 8500,
          });
          break;
        } catch (err) {
          if (attempt === 7) throw err;
          await new Promise((r) => setTimeout(r, 250 + attempt * 200));
        }
      }
      const ogg = await mp3ToOggOpus(mp3!);
      fs.writeFileSync(outPath, ogg);
      totalBytes += ogg.length;
      doneCount++;
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  await Promise.all([worker(), worker(), worker()]);

  console.log(
    `Baked ${doneCount}/${entries.length} Microsoft Edge Neural (vi-VN-NamMinhNeural) Ogg/Opus clips in assets/audio/tts/ (total ${(totalBytes / 1024).toFixed(1)} KB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
