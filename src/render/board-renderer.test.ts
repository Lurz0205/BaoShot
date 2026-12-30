import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  applyPendingTransition,
  createMatch,
  setPlayerNameAndReady,
  shootShotgun,
  useItem,
} from '../game/engine';
import {
  renderGameBoard,
  renderLeaderboardCard,
  renderPrivateIntelCard,
} from './board-renderer';
import { loadSpriteLibrary } from './surface';
import {
  buildLeaderboardPayload,
  buildPrivateIntelPayload,
  buildReadyNameModal,
  buildSingleBoardPayload,
  formatNewestFirstFeed,
} from '../bot/board-payload';
import { _setSyncedEmojisForTest } from '../bot/pixel-emojis';
import { createHealthServer } from '../health';

function assertGifPlayback(
  media: ReturnType<typeof renderGameBoard>,
  label: string,
  expectedLoops: boolean,
  minFrames = 14
) {
  assert.equal(media.isAnimated, true, `${label} must be animated`);
  assert.equal(media.loops, expectedLoops, `${label} loops flag mismatch`);
  assert.equal(media.buffer.subarray(0, 6).toString('ascii'), 'GIF89a', `${label} must be GIF89a`);
  assert.ok(media.fps >= 12, `${label} must be >= 12fps, got ${media.fps}`);
  assert.ok(media.frameCount >= minFrames, `${label} must have >= ${minFrames} frames`);
  assert.ok(media.durationMs >= 1000, `${label} must report positive durationMs`);

  const hasNetscape = media.buffer.indexOf(Buffer.from('NETSCAPE2.0')) !== -1;
  assert.equal(
    hasNetscape,
    expectedLoops,
    expectedLoops
      ? `${label} MUST loop infinitely (NETSCAPE2.0)`
      : `${label} MUST play ONCE (NO NETSCAPE2.0 block)`
  );
}

test('Sprite library loads all 52 crisp pixel art PNG assets + 28 pixel emoji PNGs + 3 OggOpus audio files', () => {
  const sprites = loadSpriteLibrary();
  const keys = Object.keys(sprites);
  assert.ok(keys.length >= 50, `Expected >= 50 sprites, got ${keys.length}`);

  const emojiManifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'assets/pixel/emojis/manifest.json'), 'utf8')
  ) as string[];
  assert.equal(emojiManifest.length, 28);

  for (const audioFile of ['live_shot.ogg', 'blank_shot.ogg', 'reload.ogg']) {
    const buf = fs.readFileSync(path.join(process.cwd(), 'assets/audio', audioFile));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'OggS', `${audioFile} must be valid Ogg/Opus`);
  }
});

test('Play-once GIFs (reload, round_clear, fire_live, fire_blank, item_use) vs looping GIFs (lobby, victory) all render >= 12fps', () => {
  const state = createMatch({
    matchId: 'render1',
    channelId: 'ch1',
    hostId: 'u1',
    hostName: 'Quân',
    mode: 'dealer',
    rng: () => 0.4,
  });

  // Lobby LOOPS infinitely
  const lobbyMedia = renderGameBoard(state);
  assertGifPlayback(lobbyMedia, 'lobby', true, 14);

  // Ready -> Reload Shuffle plays ONCE
  setPlayerNameAndReady(state, 'u1', 'Quân Pro', () => 0.4);
  const reloadMedia = renderGameBoard(state);
  assertGifPlayback(reloadMedia, 'reload_shuffle', false, 24);

  // Fire Live plays ONCE
  state.currentTurn = 0;
  state.players[1].hp = 1;
  state.chamber = ['live', 'blank'];
  const shotLive = shootShotgun(state, 'u1', 'opponent', () => 0.4);
  assert.equal(shotLive.hasPendingTransition, true);
  const fireLiveMedia = renderGameBoard(state);
  assertGifPlayback(fireLiveMedia, 'fire_live', false, 20);

  // Round Clear + Reload Cutscene plays ONCE (35 frames!)
  applyPendingTransition(state, () => 0.4);
  const roundClearMedia = renderGameBoard(state);
  assertGifPlayback(roundClearMedia, 'round_clear', false, 30);

  // Fire Blank plays ONCE
  state.currentTurn = 0;
  state.chamber = ['blank', 'live'];
  shootShotgun(state, 'u1', 'opponent', () => 0.4);
  const fireBlankMedia = renderGameBoard(state);
  assertGifPlayback(fireBlankMedia, 'fire_blank', false, 16);

  // Item Use plays ONCE
  state.currentTurn = 0;
  state.chamber = ['blank'];
  state.players[0].items = ['burner_phone'];
  const phone = useItem(state, 'u1', 'burner_phone', { rng: () => 0.4 });
  const itemMedia = renderGameBoard(state);
  assertGifPlayback(itemMedia, 'item_use', false, 14);

  const intelMedia = renderPrivateIntelCard(phone.privateIntel!);
  assert.deepEqual(Array.from(intelMedia.buffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  // Victory Endgame LOOPS infinitely!
  state.phase = 'finished';
  state.winnerSeat = 0;
  state.loserSeat = 1;
  state.lastVisual = { kind: 'victory', actorSeat: 0, targetSeat: 1, seq: 99 };
  const victoryMedia = renderGameBoard(state);
  assertGifPlayback(victoryMedia, 'victory', true, 14);
});

test('4-Player Multiplayer board, Autoplay GIF reminder, Leaderboard PNG card, and custom pixel emojis', () => {
  const formatted = formatNewestFirstFeed(['Sự kiện 1', 'Sự kiện 2', 'Sự kiện 3']);
  assert.equal(formatted.split('\n')[0], '**▸ Sự kiện 3**');

  const modal = buildReadyNameModal('pay1', 'Hùng');
  assert.equal(modal.toJSON().custom_id, 'br:ready_modal:pay1');

  _setSyncedEmojisForTest({
    px_hp_on: '111',
    px_hp_off: '112',
    px_shell_live: '113',
    px_shell_blank: '114',
    px_shell_unk: '115',
    px_fire: '116',
    px_target: '117',
    px_voice: '118',
    px_mag: '119',
    px_skull: '120',
    px_join: '121',
    px_alert: '122',
    px_crown: '123',
  });

  // 4-player Multi lobby includes Autoplay GIF accessibility reminder!
  const multi = createMatch({
    matchId: 'm4p',
    channelId: 'ch1',
    hostId: 'u1',
    hostName: 'An',
    mode: 'multi',
    maxPlayers: 4,
    betAmount: 500,
    rng: () => 0.4,
  });
  const lobbyPayload = buildSingleBoardPayload(multi);
  const lobbyDesc = lobbyPayload.embeds[0].data.description ?? '';
  assert.ok(
    lobbyDesc.includes('Tự động phát ảnh GIF'),
    'Lobby must remind players to enable Autoplay GIF in Discord Accessibility settings'
  );

  // Fill all 4 seats & render 4-player board
  setPlayerNameAndReady(multi, 'u1', 'An', () => 0.4);
  setPlayerNameAndReady(multi, 'u2', 'Bình', () => 0.4);
  setPlayerNameAndReady(multi, 'u3', 'Châu', () => 0.4);
  setPlayerNameAndReady(multi, 'u4', 'Dũng', () => 0.4);
  assert.equal(multi.phase, 'playing');

  const multiPayload = buildSingleBoardPayload(multi);
  assert.equal(multiPayload.embeds[0].data.fields?.length, 4);

  // Leaderboard pixel art PNG card
  const lbMedia = renderLeaderboardCard(
    [
      {
        userId: 'u1',
        name: 'Sát Thủ An',
        points: 2450,
        wins: 8,
        losses: 2,
        matches: 10,
        winStreak: 4,
        bestStreak: 5,
        totalProfit: 1450,
        lastDailyAt: 0,
      },
    ],
    'PHÒNG CALL'
  );
  assert.deepEqual(Array.from(lbMedia.buffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  const lbPayload = buildLeaderboardPayload({
    entries: [],
    serverName: 'TEST',
    callerRank: { rank: 0, totalPlayers: 0 },
    callerBalance: 1000,
  });
  assert.equal(lbPayload.files.length, 1);

  const intelPayload = buildPrivateIntelPayload({
    recipientId: 'u1',
    kind: 'burner_phone',
    title: 'TÍN HIỆU ĐIỆN THOẠI CÙI',
    summary: 'Viên thứ #2 là ĐẠN ĐỎ',
    shellType: 'live',
    shellPosition: 2,
    totalRemaining: 3,
  });
  assert.deepEqual(intelPayload.attachments, []);
});

test('Hidden health server returns 200 OK plain text on GET /health and 404 on /', async () => {
  const server = createHealthServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;

  const fetchLocal = (pathStr: string) =>
    new Promise<{ status: number; body: string; contentType: string }>((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}${pathStr}`, (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              body,
              contentType: String(res.headers['content-type'] ?? ''),
            })
          );
        })
        .on('error', reject);
    });

  try {
    const okRes = await fetchLocal('/health');
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body, 'OK');
    assert.ok(okRes.contentType.includes('text/plain'));

    const rootRes = await fetchLocal('/');
    assert.equal(rootRes.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
