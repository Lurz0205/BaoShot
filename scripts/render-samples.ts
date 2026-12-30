import fs from 'node:fs';
import path from 'node:path';
import {
  applyPendingTransition,
  createMatch,
  setPlayerNameAndReady,
  shootShotgun,
} from '../src/game/engine';
import {
  renderGameBoard,
  renderLeaderboardCard,
  renderRankProfileCard,
} from '../src/render/board-renderer';

const OUT_DIR = path.join(process.cwd(), 'assets/previews');
fs.mkdirSync(OUT_DIR, { recursive: true });

let seed = 42;
const rng = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

// 1) Enlarged 640x400 2P Ranked Combat Board (Static PNG)
const solo = createMatch({
  matchId: 'solo2p',
  channelId: 'ch1',
  hostId: 'u1',
  hostName: 'Minh Khôi',
  hostRankTierId: 6,
  hostRankPoints: 58,
  mode: 'dealer',
  maxRounds: 3,
  isRanked: true,
  rng,
});
setPlayerNameAndReady(solo, 'u1', 'Minh Khôi', rng, { tierId: 6, points: 58 });
solo.players[0].items = ['magnifying_glass', 'handsaw', 'handcuffs', 'cigarettes'];
solo.players[1].items = ['burner_phone', 'beer', 'inverter', 'adrenaline'];
solo.currentTurn = 0;
solo.lastVisual = { kind: 'idle', actorSeat: 0, seq: 5 };
solo.feed = ['[BẮN] Minh Khôi hạ Chủ Sòng xuống 2 tim! Lượt kế cực căng.'];
const board2p = renderGameBoard(solo);
fs.writeFileSync(path.join(OUT_DIR, 'inspect_2p_rank.png'), board2p.buffer);

// 2) Enlarged 640x400 4-Player Ranked Multiplayer Board (Static PNG)
const multiState = createMatch({
  matchId: 'm4demo',
  channelId: 'ch2',
  hostId: 'u1',
  hostName: 'Minh Khôi',
  hostRankTierId: 6,
  hostRankPoints: 58,
  mode: 'multi',
  maxPlayers: 4,
  maxRounds: 1,
  isRanked: true,
  rng,
});
setPlayerNameAndReady(multiState, 'u1', 'Minh Khôi', rng, { tierId: 6, points: 58 });
setPlayerNameAndReady(multiState, 'u2', 'Tuấn Anh', rng, { tierId: 4, points: 30 });
setPlayerNameAndReady(multiState, 'u3', 'Hải Đăng', rng, { tierId: 2, points: 10 });
setPlayerNameAndReady(multiState, 'u4', 'Gia Bảo', rng, { tierId: 8, points: 112 });
multiState.players[2].hp = 0;
multiState.players[1].cuffed = true;
multiState.currentTurn = 0;
multiState.lastVisual = { kind: 'idle', actorSeat: 0, seq: 8 };
multiState.feed = ['[BỊ LOẠI] Hải Đăng đã rời bàn. Còn 3 người tranh +6 điểm.'];
const multiCombat = renderGameBoard(multiState);
fs.writeFileSync(path.join(OUT_DIR, 'inspect_multi_4p.png'), multiCombat.buffer);

// 3) Between-Rounds Ready-Up Intermission GIF (640x400)
solo.currentTurn = 0;
solo.players[1].hp = 1;
solo.chamber = ['live', 'blank'];
shootShotgun(solo, 'u1', 'opponent', rng);
applyPendingTransition(solo, rng);
const roundBreakGif = renderGameBoard(solo);
fs.writeFileSync(path.join(OUT_DIR, 'inspect_round_break.gif'), roundBreakGif.buffer);

// 4) Pixel Art Top-10 Rank Leaderboard PNG Card (640x400)
const lb = renderLeaderboardCard(
  [
    { userId: '1', name: 'Gia Bảo Boss', points: 112, wins: 62, losses: 10, matches: 72, winStreak: 9, bestStreak: 11, peakPoints: 112 },
    { userId: '2', name: 'Sát Thủ Khôi', points: 78, wins: 45, losses: 12, matches: 57, winStreak: 4, bestStreak: 7, peakPoints: 80 },
    { userId: '3', name: 'Tuấn Anh VIP', points: 54, wins: 31, losses: 11, matches: 42, winStreak: 2, bestStreak: 5, peakPoints: 58 },
    { userId: '4', name: 'Hải Đăng', points: 28, wins: 19, losses: 9, matches: 28, winStreak: 1, bestStreak: 4, peakPoints: 30 },
    { userId: '5', name: 'Hoàng Nam', points: 10, wins: 8, losses: 6, matches: 14, winStreak: 0, bestStreak: 2, peakPoints: 12 },
    { userId: '6', name: 'Tân Binh Mèo', points: 2, wins: 1, losses: 2, matches: 3, winStreak: 0, bestStreak: 1, peakPoints: 4 },
  ],
  'HỘI QUÁN CALL'
);
fs.writeFileSync(path.join(OUT_DIR, 'inspect_leaderboard.png'), lb.buffer);

// 5) Pixel Art Rank Profile + Full 8-Tier Ladder PNG Card (640x400)
const rankCard = renderRankProfileCard({
  playerName: 'Sát Thủ Khôi',
  entry: {
    userId: '2',
    name: 'Sát Thủ Khôi',
    points: 58,
    wins: 34,
    losses: 9,
    matches: 43,
    winStreak: 4,
    bestStreak: 7,
    peakPoints: 62,
  },
  serverRank: 2,
  totalPlayers: 18,
});
fs.writeFileSync(path.join(OUT_DIR, 'inspect_rank_profile.png'), rankCard.buffer);

console.log(
  `Rendered 640x400 inspection previews: 2p=${board2p.width}x${board2p.height}, multi=${multiCombat.width}x${multiCombat.height}, roundBreak=${roundBreakGif.frameCount}f(${Math.round(roundBreakGif.buffer.length / 1024)}KB), lb=${lb.width}x${lb.height}, rankProfile=${rankCard.width}x${rankCard.height}`
);
