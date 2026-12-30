import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { fetchEdgeNeuralTtsMp3 } from '../src/bot/edge-tts';

const OUT_DIR = path.join(process.cwd(), 'assets/audio/tts');
const TMP_DIR = path.join(OUT_DIR, '.tmp_regen');

/**
 * 39 Vietnamese voice clips synthesized with Microsoft Edge Neural (`vi-VN-NamMinhNeural`)
 * and encoded to 48kHz stereo Ogg/Opus for instant, consistent playback in Discord voice channels.
 */
export const STATIC_TTS_BANK: Record<string, string> = {
  // Voice connection & lobby
  voice_connected: 'Bot đã vào kênh thoại rồi, tiếng súng và giọng đọc đã sẵn sàng.',
  lobby_open: 'Phòng chờ đã mở rồi. Mọi người bấm nhập tên và sẵn sàng để bắt đầu nhé.',

  // Live shot hits (standard 1 dmg)
  live_hit_1: 'Đạn đỏ rồi, mất một tim ngay.',
  live_hit_2: 'Trúng đạn đỏ rồi, đau đấy nhé.',
  live_hit_3: 'Viên này là đạn đỏ, mất một tim và đổi lượt.',
  live_hit_4: 'Không thoát được viên đạn đỏ này, mất một tim rồi.',

  // Live shot x2 sawed-off hits
  live_x2_1: 'Nòng súng đã cưa, phát đạn đỏ này lấy luôn hai tim.',
  live_x2_2: 'Cưa Sắt phát huy tác dụng, trúng đạn đỏ mất liền hai tim.',
  live_x2_3: 'Nòng cưa cộng đạn đỏ, mất thẳng hai tim không kịp trở tay.',

  // Live shot self-hit
  live_self_1: 'Trời ơi, tự bắn vào mình mà trúng ngay đạn đỏ rồi.',
  live_self_2: 'Tính giữ lượt nhưng lại trúng đạn đỏ, tự làm mình mất tim luôn.',

  // Blank shot on SELF -> KEEPS TURN!
  blank_self_keep_1: 'Đạn xanh rồi, tự bắn an toàn và được giữ nguyên lượt.',
  blank_self_keep_2: 'Pha tự bắn rất liều nhưng trúng đạn xanh, vẫn cầm súng bắn tiếp.',

  // Blank shots on OPPONENT -> SWAPS TURN!
  blank_1: 'Đạn xanh rồi, đối thủ không sao và lượt chuyển sang bên kia.',
  blank_2: 'Viên này là đạn xanh, bắn hụt rồi nên mất lượt nhé.',
  blank_3: 'Chỉ là đạn xanh thôi, khẩu súng chuyển sang người tiếp theo.',
  blank_4: 'May cho đối thủ, trúng đạn xanh nên đổi lượt luôn.',

  // Reload / Shuffle (ZERO red/blue count spoilers!)
  reload_1: 'Hết băng đạn rồi, đang phát thêm đồ và nạp băng đạn mới. Nhớ nhìn kỹ khay đạn nhé.',
  reload_2: 'Lên băng đạn mới rồi, mọi người tập trung đếm đạn đỏ và đạn xanh trên khay nào.',
  reload_3: 'Phát đồ mới và xếp lại băng đạn, nhớ tự đếm kỹ kẻo lát nữa đoán mò nhé.',

  // Match Start (ZERO red/blue count spoilers!)
  match_start_1: 'Trận đấu bắt đầu rồi, phát đồ và xáo băng đạn đầu tiên. Nhớ đếm đạn thật kỹ nhé.',
  match_start_2: 'Đủ người sẵn sàng rồi, mời mọi người nhìn khay đạn và chuẩn bị vào lượt đầu tiên.',

  // Round Break / Intermission
  round_break_1: 'Hết hiệp này rồi. Mọi người nghỉ một chút rồi bấm sẵn sàng sang hiệp tiếp theo nhé.',
  round_break_2: 'Xong một hiệp rồi, bấm sẵn sàng để hồi đầy tim và nhận đồ cho hiệp mới nào.',

  // Next Round Start (ZERO red/blue count spoilers!)
  next_round_1: 'Sang hiệp mới rồi, hồi đầy tim, phát đồ mới và nạp băng đạn. Nhớ đếm kỹ nhé.',
  next_round_2: 'Hiệp mới bắt đầu rồi, tập trung nhìn khay đạn đỏ và đạn xanh trước khi xáo nhé.',

  // Handcuff skip
  cuffed_skip_1: 'Đối thủ đang bị Còng Tay nên mất lượt này, bạn tiếp tục cầm súng.',
  cuffed_skip_2: 'Bị Còng Tay rồi nên đành ngồi xem thêm một lượt nữa.',

  // Items (natural, clear callouts)
  item_magnifying_glass: 'Dùng Kính Lúp để xem trước viên đạn đang nằm trong nòng.',
  item_handsaw: 'Dùng Cưa Sắt cưa ngắn nòng súng, phát bắn tới nếu trúng đạn đỏ sẽ mất hai tim.',
  item_beer: 'Dùng Bia để bỏ viên đạn trong nòng ra ngoài mà không mất lượt.',
  item_cigarettes: 'Dùng Thuốc Lá để bình tĩnh lại và hồi một tim.',
  item_handcuffs: 'Dùng Còng Tay, đối thủ kế tiếp sẽ bị mất một lượt.',
  item_burner_phone: 'Dùng Điện Thoại để xem trước màu một viên đạn nằm phía sau trong băng.',
  item_inverter: 'Dùng Đảo Đạn, viên đạn trong nòng vừa đổi màu rồi đấy.',
  item_adrenaline: 'Dùng Adrenaline để lấy một món đồ của đối thủ và dùng ngay.',
  item_expired_meds_heal: 'May quá, Thuốc Hết Hạn vẫn còn tác dụng và hồi liền hai tim.',
  item_expired_meds_poison: 'Xui rồi, uống nhầm Thuốc Hết Hạn bị đau bụng mất một tim.',
  item_jammer: 'Dùng Phá Sóng, đối thủ sẽ không dùng được đồ ở lượt kế tiếp.',

  // Death & End-game announcements
  death_1: 'Hết tim rồi, phát đạn đỏ vừa rồi đã hạ gục mục tiêu.',
  death_2: 'Không còn tim nào nữa, một người chơi đã ngã gục.',
  death_self_1: 'Tự bắn trúng đạn đỏ khi còn ít tim, thế là hết sạch tim luôn.',
  endgame_win_1: 'Trận đấu đã kết thúc rồi. Chúc mừng người chiến thắng cuối cùng nhé.',
  endgame_win_2: 'Hết trận rồi. Phần thắng đã thuộc về người trụ lại sau cùng.',
  endgame_lose_1: 'Ván đấu khép lại rồi, hẹn gặp lại mọi người ở bàn tái đấu nhé.',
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
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });

  const entries = Object.entries(STATIC_TTS_BANK);
  let cursor = 0;
  let completed = 0;
  let totalBytes = 0;

  const worker = async () => {
    while (cursor < entries.length) {
      const idx = cursor++;
      const [id, text] = entries[idx];
      const tmpPath = path.join(TMP_DIR, `${id}.ogg`);

      if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 2000) {
        const existing = fs.readFileSync(tmpPath);
        if (existing.subarray(0, 4).toString('ascii') === 'OggS') {
          totalBytes += existing.length;
          completed++;
          continue;
        }
      }

      let mp3: Buffer | null = null;
      for (let attempt = 0; attempt < 35; attempt++) {
        try {
          mp3 = await fetchEdgeNeuralTtsMp3(text, {
            voice: 'vi-VN-NamMinhNeural',
            rate: '+5%',
            timeoutMs: 7500,
          });
          break;
        } catch (err) {
          if (attempt === 34) {
            throw new Error(
              `Failed synthesizing "${id}" after 35 attempts: ${err instanceof Error ? err.message : String(err)}`
            );
          }
          const jitter = Math.floor(Math.random() * 250);
          await new Promise((r) => setTimeout(r, 250 + Math.min(attempt, 6) * 150 + jitter));
        }
      }

      const ogg = await mp3ToOggOpus(mp3!);
      if (ogg.length <= 2000 || ogg.subarray(0, 4).toString('ascii') !== 'OggS') {
        throw new Error(`Invalid Ogg/Opus output for "${id}" (${ogg.length} bytes)`);
      }

      fs.writeFileSync(tmpPath, ogg);
      totalBytes += ogg.length;
      completed++;
      console.log(`[${completed}/${entries.length}] OK ${id}.ogg (${ogg.length} bytes)`);
      await new Promise((r) => setTimeout(r, 150));
    }
  };

  await Promise.all([worker(), worker(), worker(), worker()]);

  // 2) Verify all 39 temp files exist and are valid Ogg/Opus BEFORE touching the live directory
  for (const [id] of entries) {
    const tmpPath = path.join(TMP_DIR, `${id}.ogg`);
    if (!fs.existsSync(tmpPath)) {
      throw new Error(`Missing temp file "${id}.ogg"`);
    }
    const buf = fs.readFileSync(tmpPath);
    if (buf.length <= 2000 || buf.subarray(0, 4).toString('ascii') !== 'OggS') {
      throw new Error(`Verification failed for temp file "${id}.ogg"`);
    }
  }

  // 3) Remove ALL old .ogg files in OUT_DIR (clears old clips + any stray/orphan files)
  for (const file of fs.readdirSync(OUT_DIR)) {
    if (file.endsWith('.ogg')) {
      fs.unlinkSync(path.join(OUT_DIR, file));
    }
  }

  // 4) Atomically move all 39 verified new clips into OUT_DIR
  for (const [id] of entries) {
    fs.renameSync(path.join(TMP_DIR, `${id}.ogg`), path.join(OUT_DIR, `${id}.ogg`));
  }

  fs.rmSync(TMP_DIR, { recursive: true, force: true });

  console.log(
    `Safely regenerated ${entries.length}/${entries.length} Microsoft Edge Neural (vi-VN-NamMinhNeural) Ogg/Opus clips in assets/audio/tts/ (total ${(totalBytes / 1024).toFixed(1)} KB)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
