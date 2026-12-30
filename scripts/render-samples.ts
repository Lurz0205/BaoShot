import fs from 'node:fs';
import path from 'node:path';
import {
  applyPendingTransition,
  createMatch,
  setPlayerNameAndReady,
  shootShotgun,
} from '../src/game/engine';
import { renderGameBoard, renderLeaderboardCard } from '../src/render/board-renderer';

const OUT_DIR = path.join(process.cwd(), 'assets/previews');
fs.mkdirSync(OUT_DIR, { recursive: true });

let seed = 42;
const rng = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

// 1) 4-Player Multiplayer Lobby GIF + Active 4-Player Combat Board PNG
const multiState = createMatch({
  matchId: 'm4demo',
  channelId: 'ch1',
  hostId: 'u1',
  hostName: 'Minh Khôi',
  mode: 'multi',
  maxPlayers: 4,
  maxRounds: 1,
  betAmount: 500,
  rng,
});
setPlayerNameAndReady(multiState, 'u1', 'Minh Khôi', rng);
setPlayerNameAndReady(multiState, 'u2', 'Tuấn Anh', rng);
setPlayerNameAndReady(multiState, 'u3', 'Hải Đăng', rng);
const multiLobby = renderGameBoard(multiState);
fs.writeFileSync(path.join(OUT_DIR, 'multi_lobby.gif'), multiLobby.buffer);

setPlayerNameAndReady(multiState, 'u4', 'Gia Bảo', rng);
multiState.players[2].hp = 0; // Show eliminated state on seat 2!
multiState.players[1].cuffed = true;
multiState.currentTurn = 0;
multiState.lastVisual = { kind: 'idle', actorSeat: 0, seq: 8 };
multiState.feed = ['[BỊ LOẠI] Hải Đăng gục ngã! Còn 3 người tranh hũ 2,000 điểm.'];
const multiCombat = renderGameBoard(multiState);
fs.writeFileSync(path.join(OUT_DIR, 'inspect_multi_4p.png'), multiCombat.buffer);

// 2) Round Clear + New Round Reload Shuffle Cutscene (35 frames, play-once!)
const solo = createMatch({
  matchId: 'rcdemo',
  channelId: 'ch2',
  hostId: 'u1',
  hostName: 'Tuấn Anh',
  mode: 'dealer',
  maxRounds: 3,
  rng,
});
setPlayerNameAndReady(solo, 'u1', 'Tuấn Anh', rng);
solo.currentTurn = 0;
solo.players[1].hp = 1;
solo.chamber = ['live', 'blank'];
shootShotgun(solo, 'u1', 'opponent', rng);
applyPendingTransition(solo, rng);
const roundClearGif = renderGameBoard(solo);
fs.writeFileSync(path.join(OUT_DIR, 'round_clear.gif'), roundClearGif.buffer);

// 3) Pixel Art Top-10 Leaderboard PNG Card
const lb = renderLeaderboardCard(
  [
    { userId: '1', name: 'Sát Thủ Khôi', points: 3850, wins: 14, losses: 3, matches: 17, winStreak: 6, bestStreak: 6, totalProfit: 2850, lastDailyAt: 0 },
    { userId: '2', name: 'Tuấn Anh VIP', points: 2900, wins: 10, losses: 4, matches: 14, winStreak: 3, bestStreak: 5, totalProfit: 1900, lastDailyAt: 0 },
    { userId: '3', name: 'Hải Đăng', points: 2150, wins: 7, losses: 5, matches: 12, winStreak: 2, bestStreak: 4, totalProfit: 1150, lastDailyAt: 0 },
    { userId: '4', name: 'Gia Bảo', points: 1400, wins: 4, losses: 4, matches: 8, winStreak: 0, bestStreak: 2, totalProfit: 400, lastDailyAt: 0 },
    { userId: '5', name: 'Hoàng Nam', points: 950, wins: 2, losses: 5, matches: 7, winStreak: 0, bestStreak: 1, totalProfit: -50, lastDailyAt: 0 },
  ],
  'HỘI QUÁN CALL'
);
fs.writeFileSync(path.join(OUT_DIR, 'inspect_leaderboard.png'), lb.buffer);

console.log(
  `Rendered previews: multiLobby=${multiLobby.frameCount}f(loops=${multiLobby.loops}), roundClear=${roundClearGif.frameCount}f(loops=${roundClearGif.loops}, ${roundClearGif.durationMs}ms, ${Math.round(roundClearGif.buffer.length / 1024)}KB)`
);
