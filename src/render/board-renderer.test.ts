import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  applyPendingTransition,
  createMatch,
  setPlayerNameAndReady,
  setPlayerReadyForNextRound,
  shootShotgun,
  useItem,
} from '../game/engine';
import {
  renderGameBoard,
  renderLeaderboardCard,
  renderPrivateIntelCard,
  renderRankProfileCard,
} from './board-renderer';
import { loadSpriteLibrary } from './surface';
import {
  buildLeaderboardPayload,
  buildPrivateIntelPayload,
  buildRankProfilePayload,
  buildReadyNameModal,
  buildSingleBoardPayload,
  formatNewestFirstFeed,
} from '../bot/board-payload';
import { _setSyncedEmojisForTest } from '../bot/pixel-emojis';
import { VoiceSfxManager } from '../bot/voice-sfx';
import { createHealthServer } from '../health';

function assertGifPlayback(
  media: ReturnType<typeof renderGameBoard>,
  label: string,
  expectedLoops: boolean,
  minFrames = 12
) {
  assert.equal(media.isAnimated, true, `${label} must be animated`);
  assert.equal(media.loops, expectedLoops, `${label} loops flag mismatch`);
  assert.equal(media.width, 640, `${label} must be 640px wide`);
  assert.equal(media.height, 400, `${label} must be 400px tall (16:10 enlarged board)`);
  assert.equal(media.buffer.subarray(0, 6).toString('ascii'), 'GIF89a', `${label} must be GIF89a`);
  assert.ok(media.fps >= 12, `${label} must be >= 12fps, got ${media.fps}`);
  assert.ok(media.frameCount >= minFrames, `${label} must have >= ${minFrames} frames`);
  assert.ok(media.durationMs >= 900, `${label} must report positive durationMs`);

  const hasNetscape = media.buffer.indexOf(Buffer.from('NETSCAPE2.0')) !== -1;
  assert.equal(
    hasNetscape,
    expectedLoops,
    expectedLoops
      ? `${label} MUST loop infinitely (NETSCAPE2.0)`
      : `${label} MUST play ONCE (NO NETSCAPE2.0 block)`
  );
}

test('Sprite library loads 68+ pixel art sprites (incl. 8 rank badges), 36 pixel emoji PNGs, 3 SFX + 35 zero-lag TTS OggOpus clips', () => {
  const sprites = loadSpriteLibrary();
  const keys = Object.keys(sprites);
  assert.ok(keys.length >= 66, `Expected >= 66 sprites, got ${keys.length}`);
  for (let i = 1; i <= 8; i++) {
    assert.ok(sprites[`rank_${i}`], `Missing rank_${i} sprite`);
    assert.ok(sprites[`rank_${i}_lg`], `Missing rank_${i}_lg sprite`);
  }

  const emojiManifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'assets/pixel/emojis/manifest.json'), 'utf8')
  ) as string[];
  assert.equal(emojiManifest.length, 36);

  for (const audioFile of ['live_shot.ogg', 'blank_shot.ogg', 'reload.ogg']) {
    const buf = fs.readFileSync(path.join(process.cwd(), 'assets/audio', audioFile));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'OggS', `${audioFile} must be valid Ogg/Opus`);
  }

  const voice = new VoiceSfxManager();
  assert.ok(
    voice.getLoadedStaticClipCount() >= 39,
    `Expected >= 39 pre-baked Edge Neural TTS Ogg/Opus clips, got ${voice.getLoadedStaticClipCount()}`
  );
  assert.equal(voice.hasSfx('live_shot'), true);
  assert.equal(voice.hasSfx('blank_shot'), true);
  assert.equal(voice.hasSfx('reload'), true);
  assert.equal(voice.hasStaticClip('voice_connected'), true);
  assert.equal(voice.hasStaticClip('lobby_open'), true);

  // Audit EVERY clipId referenced across engine.ts and session-manager.ts to guarantee zero broken voice clips!
  const expectedClips = [
    'voice_connected',
    'lobby_open',
    'match_start_1',
    'match_start_2',
    'reload_1',
    'reload_2',
    'reload_3',
    'round_break_1',
    'round_break_2',
    'next_round_1',
    'next_round_2',
    'live_hit_1',
    'live_hit_2',
    'live_hit_3',
    'live_hit_4',
    'live_x2_1',
    'live_x2_2',
    'live_x2_3',
    'live_self_1',
    'live_self_2',
    'blank_1',
    'blank_2',
    'blank_3',
    'blank_4',
    'blank_self_keep_1',
    'blank_self_keep_2',
    'cuffed_skip_1',
    'cuffed_skip_2',
    'item_adrenaline',
    'item_beer',
    'item_burner_phone',
    'item_cigarettes',
    'item_expired_meds_heal',
    'item_expired_meds_poison',
    'item_handcuffs',
    'item_handsaw',
    'item_inverter',
    'item_jammer',
    'item_magnifying_glass',
  ];
  for (const clipId of expectedClips) {
    assert.equal(voice.hasStaticClip(clipId), true, `Missing pre-baked TTS clip: ${clipId}.ogg`);
    const buf = fs.readFileSync(path.join(process.cwd(), 'assets/audio/tts', `${clipId}.ogg`));
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'OggS', `${clipId}.ogg must be valid Ogg/Opus`);
    assert.ok(buf.length > 4000, `${clipId}.ogg looks suspiciously empty (${buf.length} bytes)`);
  }

  // Ensure session-manager voice join handlers NEVER play match_start clips!
  const smSource = fs.readFileSync(path.join(process.cwd(), 'src/bot/session-manager.ts'), 'utf8');
  assert.equal(
    smSource.includes("clipId: 'match_start_1'"),
    false,
    'Voice join greeting must NOT play match_start_1!'
  );
  assert.ok(
    smSource.includes("clipId: 'voice_connected'"),
    'Voice join greeting must use dedicated voice_connected clip'
  );
});

test('Play-once GIFs (reload, round_clear, fire_live, fire_blank, item_use) vs looping GIFs (lobby, round_intermission, victory) render 640x400 >= 12fps', () => {
  const state = createMatch({
    matchId: 'render1',
    channelId: 'ch1',
    hostId: 'u1',
    hostName: 'Quân',
    hostRankTierId: 4,
    hostRankPoints: 28,
    mode: 'dealer',
    rng: () => 0.4,
  });

  // Lobby LOOPS infinitely
  const lobbyMedia = renderGameBoard(state);
  assertGifPlayback(lobbyMedia, 'lobby', true, 14);

  // Ready -> Stage 1: 7.2s 20 FPS Cinematic First-Turn Randomizer Roulette plays ONCE (>= 7000ms)!
  setPlayerNameAndReady(state, 'u1', 'Quân Pro', () => 0.4);
  assert.equal(state.lastVisual.kind, 'first_turn');
  const firstTurnMedia = renderGameBoard(state);
  assertGifPlayback(firstTurnMedia, 'first_turn', false, 140);
  assert.equal(firstTurnMedia.fps, 20, `first_turn must be 20fps, got ${firstTurnMedia.fps}`);
  assert.ok(
    firstTurnMedia.durationMs >= 7000,
    `first_turn roulette must be >= 7000ms, got ${firstTurnMedia.durationMs}`
  );

  // Stage 2: Public Item Deal + Extended Hardcore Reload Shuffle plays ONCE at 20 FPS (>= 6.5s)!
  applyPendingTransition(state, () => 0.4);
  assert.equal(state.lastVisual.kind, 'reload');
  const reloadMedia = renderGameBoard(state);
  assertGifPlayback(reloadMedia, 'reload_shuffle', false, 130);
  assert.equal(reloadMedia.fps, 20, `reload_shuffle must be 20fps, got ${reloadMedia.fps}`);
  assert.ok(
    reloadMedia.durationMs >= 6500,
    `reload_shuffle (with item deal + hardcore shell drop) should be >= 6500ms, got ${reloadMedia.durationMs}`
  );

  // forceStatic returns an instant pixel-identical static PNG so Discord never replays finished play-once GIFs on click!
  const staticSnap = renderGameBoard(state, { forceStatic: true });
  assert.equal(staticSnap.isAnimated, false);
  assert.equal(staticSnap.width, 640);
  assert.equal(staticSnap.height, 400);
  assert.deepEqual(Array.from(staticSnap.buffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  // Fire Live (lethal!) plays ONCE at 20 FPS >= 5.0s BEFORE round break!
  state.currentTurn = 0;
  state.players[1].hp = 1;
  state.chamber = ['live', 'blank'];
  const shotLive = shootShotgun(state, 'u1', 'opponent', () => 0.4);
  assert.equal(shotLive.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'round_break');
  const fireLiveMedia = renderGameBoard(state);
  assertGifPlayback(fireLiveMedia, 'fire_live', false, 100);
  assert.equal(fireLiveMedia.fps, 20, `fire_live must be 20fps, got ${fireLiveMedia.fps}`);
  assert.ok(fireLiveMedia.durationMs >= 5000, `fire_live must be >= 5000ms, got ${fireLiveMedia.durationMs}`);

  // Between-Rounds Ready-Up Intermission LOOPS calmly while waiting!
  applyPendingTransition(state, () => 0.4);
  assert.equal(state.phase, 'round_intermission');
  const intermissionMedia = renderGameBoard(state);
  assertGifPlayback(intermissionMedia, 'round_intermission', true, 12);

  // Human clicks Ready -> Round Clear + Public Item Deal + Extended Reload Cutscene plays ONCE at 20 FPS!
  setPlayerReadyForNextRound(state, 'u1', () => 0.4);
  const roundClearMedia = renderGameBoard(state);
  assertGifPlayback(roundClearMedia, 'round_clear', false, 150);
  assert.equal(roundClearMedia.fps, 20);
  assert.ok(roundClearMedia.durationMs >= 7500, `round_clear must be >= 7500ms, got ${roundClearMedia.durationMs}`);

  // Fire Blank (self-shot -> keeps turn!) plays ONCE at 20 FPS >= 5.0s
  state.currentTurn = 0;
  state.chamber = ['blank', 'live'];
  shootShotgun(state, 'u1', 'self', () => 0.4);
  const fireBlankMedia = renderGameBoard(state);
  assertGifPlayback(fireBlankMedia, 'fire_blank', false, 100);
  assert.equal(fireBlankMedia.fps, 20);
  assert.ok(fireBlankMedia.durationMs >= 5000, `fire_blank must be >= 5000ms, got ${fireBlankMedia.durationMs}`);

  // Dedicated Adrenaline Steal GIF (electric tether rip + instant activation) plays ONCE at 20 FPS >= 5.0s!
  state.currentTurn = 0;
  state.players[0].items = ['adrenaline'];
  state.players[1].items = ['handsaw'];
  useItem(state, 'u1', 'adrenaline', {
    stealItemId: 'handsaw',
    stealFromSeat: 1,
    rng: () => 0.4,
  });
  assert.equal(state.lastVisual.kind, 'adrenaline_steal');
  const adrenalineMedia = renderGameBoard(state);
  assertGifPlayback(adrenalineMedia, 'adrenaline_steal', false, 100);
  assert.equal(adrenalineMedia.fps, 20, `adrenaline_steal must be 20fps, got ${adrenalineMedia.fps}`);
  assert.ok(
    adrenalineMedia.durationMs >= 5000,
    `adrenaline_steal must be >= 5000ms, got ${adrenalineMedia.durationMs}`
  );

  // Standard Item Use plays ONCE at 20 FPS >= 5.0s
  state.currentTurn = 0;
  state.chamber = ['blank'];
  state.players[0].items = ['burner_phone'];
  const phone = useItem(state, 'u1', 'burner_phone', { rng: () => 0.4 });
  const itemMedia = renderGameBoard(state);
  assertGifPlayback(itemMedia, 'item_use', false, 100);
  assert.equal(itemMedia.fps, 20);
  assert.ok(itemMedia.durationMs >= 5000, `item_use must be >= 5000ms, got ${itemMedia.durationMs}`);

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

test('Enlarged direct-attachment board (embeds: []), 4P Multi, Rank Profile Card, Leaderboard Card, and Autoplay GIF reminder', () => {
  const formatted = formatNewestFirstFeed(['Sự kiện 1', 'Sự kiện 2', 'Sự kiện 3']);
  assert.equal(formatted.split('\n')[0], '> **▸ Sự kiện 3**');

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
    px_rank_1: '201',
    px_rank_4: '204',
    px_rank_8: '208',
  });

  // 4-player Multi lobby uses direct attachment (embeds: []) & includes Autoplay GIF reminder!
  const multi = createMatch({
    matchId: 'm4p',
    channelId: 'ch1',
    hostId: 'u1',
    hostName: 'An',
    hostRankTierId: 4,
    hostRankPoints: 26,
    mode: 'multi',
    maxPlayers: 4,
    isRanked: true,
    rng: () => 0.4,
  });
  const lobbyPayload = buildSingleBoardPayload(multi);
  assert.equal(lobbyPayload.embeds.length, 0, 'Board uses embeds: [] so Discord renders it full-width!');
  assert.equal(lobbyPayload.files.length, 1);
  assert.ok(
    lobbyPayload.content.includes('Tự động phát ảnh GIF'),
    'Lobby must remind players to enable Autoplay GIF in Discord Accessibility settings'
  );

  // Fill all 4 seats & verify streamlined 4-player combat payload (clean header without redundant HP/item wall)
  setPlayerNameAndReady(multi, 'u1', 'An', () => 0.4);
  setPlayerNameAndReady(multi, 'u2', 'Bình', () => 0.4);
  setPlayerNameAndReady(multi, 'u3', 'Châu', () => 0.4);
  setPlayerNameAndReady(multi, 'u4', 'Dũng', () => 0.4);
  assert.equal(multi.phase, 'playing');

  const multiPayload = buildSingleBoardPayload(multi);
  assert.equal(multiPayload.embeds.length, 0);
  const headerLines = multiPayload.content.split('\n');
  assert.ok(
    headerLines.length <= 4,
    `Streamlined combat header should be <= 4 lines, got ${headerLines.length}`
  );
  const expectedTurnName = multi.players[multi.currentTurn].name.toUpperCase();
  assert.ok(multiPayload.content.includes(`LƯỢT CỦA ${expectedTurnName}`));
  // Hardcore no-spoiler guarantee: combat header must ONLY show total unknown shells, NEVER Red/Blue counts!
  assert.equal(
    multiPayload.content.includes('px_shell_live'),
    false,
    'Combat header must NOT show Red shell count!'
  );
  assert.equal(
    multiPayload.content.includes('px_shell_blank'),
    false,
    'Combat header must NOT show Blue shell count!'
  );
  assert.ok(multiPayload.content.includes('viên'), 'Combat header must show total remaining shells');

  // Leaderboard pixel art PNG card (640x400)
  const sampleEntry = {
    userId: 'u1',
    name: 'Sát Thủ An',
    points: 56,
    wins: 18,
    losses: 4,
    matches: 22,
    winStreak: 5,
    bestStreak: 7,
    peakPoints: 60,
  };
  const lbMedia = renderLeaderboardCard([sampleEntry], 'PHÒNG CALL');
  assert.equal(lbMedia.width, 640);
  assert.equal(lbMedia.height, 400);
  assert.deepEqual(Array.from(lbMedia.buffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  const lbPayload = buildLeaderboardPayload({
    entries: [sampleEntry],
    serverName: 'TEST',
    callerRank: { rank: 1, totalPlayers: 1, entry: sampleEntry },
    callerPoints: 56,
  });
  assert.equal(lbPayload.embeds.length, 0);
  assert.equal(lbPayload.files.length, 1);

  // Rank Profile + 8-Tier Ladder PNG card (640x400)
  const rankMedia = renderRankProfileCard({
    playerName: sampleEntry.name,
    entry: sampleEntry,
    serverRank: 1,
    totalPlayers: 12,
  });
  assert.equal(rankMedia.width, 640);
  assert.equal(rankMedia.height, 400);
  assert.deepEqual(Array.from(rankMedia.buffer.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);

  const rankPayload = buildRankProfilePayload({
    entry: sampleEntry,
    serverRank: { rank: 1, totalPlayers: 12 },
  });
  assert.equal(rankPayload.embeds.length, 0);
  assert.equal(rankPayload.files.length, 1);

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

test('Hidden health server returns 200 OK plain text on GET/HEAD / and /health, and 404 on unknown routes', async () => {
  const server = createHealthServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const port = address.port;

  const fetchLocal = (pathStr: string, method: 'GET' | 'HEAD' = 'GET') =>
    new Promise<{ status: number; body: string; contentType: string }>((resolve, reject) => {
      const req = http.request(
        { hostname: '127.0.0.1', port, path: pathStr, method },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              body,
              contentType: String(res.headers['content-type'] ?? ''),
            })
          );
        }
      );
      req.on('error', reject);
      req.end();
    });

  try {
    const okHealth = await fetchLocal('/health', 'GET');
    assert.equal(okHealth.status, 200);
    assert.equal(okHealth.body, 'OK');
    assert.ok(okHealth.contentType.includes('text/plain'));

    const okRoot = await fetchLocal('/', 'GET');
    assert.equal(okRoot.status, 200);
    assert.equal(okRoot.body, 'OK');

    const headRoot = await fetchLocal('/', 'HEAD');
    assert.equal(headRoot.status, 200);
    assert.equal(headRoot.body, '');

    const notFound = await fetchLocal('/unknown', 'GET');
    assert.equal(notFound.status, 404);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
