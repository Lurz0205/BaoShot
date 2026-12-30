import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyPendingTransition,
  createMatch,
  getReadyCount,
  setPlayerNameAndReady,
  shootShotgun,
  startMultiMatchNow,
  togglePlayerUnready,
  useItem,
} from './engine';
import { createDealerMemory, decideDealerMove } from './dealer-ai';
import { EconomyStore, STARTING_POINTS } from './economy';
import { splitTtsChunks } from '../bot/voice-sfx';

function makeRng(values: number[]): () => number {
  let i = 0;
  return () => {
    const v = values[i % values.length];
    i++;
    return v;
  };
}

function startSoloMatch(
  rng: () => number,
  hostName = 'An',
  opts?: { enablePenalty?: boolean; maxRounds?: 1 | 3; betAmount?: number }
) {
  const state = createMatch({
    matchId: 'solo-test',
    channelId: 'c1',
    hostId: 'u1',
    hostName,
    mode: 'dealer',
    enablePenalty: opts?.enablePenalty ?? true,
    maxRounds: opts?.maxRounds ?? 3,
    betAmount: opts?.betAmount ?? 0,
    rng,
  });
  assert.equal(state.phase, 'lobby');
  assert.equal(getReadyCount(state), 1, 'Dealer bot starts ready (1/2)');
  const readyRes = setPlayerNameAndReady(state, 'u1', hostName, rng);
  assert.equal(readyRes.ok, true);
  assert.equal(state.phase, 'playing');
  assert.equal(getReadyCount(state), 2);
  return { state, readyRes };
}

test('Pre-game PvP lobby requires both players to enter name and ready (0/2 -> 1/2 -> 2/2)', () => {
  const rng = makeRng([0.2, 0.5, 0.8, 0.1, 0.6]);
  const state = createMatch({
    matchId: 'm1',
    channelId: 'c1',
    hostId: 'u1',
    hostName: 'An',
    mode: 'pvp',
    rng,
  });
  assert.equal(state.phase, 'lobby');
  assert.equal(getReadyCount(state), 0);

  const emptyName = setPlayerNameAndReady(state, 'u1', '   ', rng);
  assert.equal(emptyName.ok, false);

  const r1 = setPlayerNameAndReady(state, 'u1', 'Sát Thủ An', rng);
  assert.equal(r1.ok, true);
  assert.equal(state.phase, 'lobby');
  assert.equal(getReadyCount(state), 1);

  const unready = togglePlayerUnready(state, 'u1');
  assert.equal(unready.ok, true);
  assert.equal(getReadyCount(state), 0);
  setPlayerNameAndReady(state, 'u1', 'Sát Thủ An', rng);

  const r2 = setPlayerNameAndReady(state, 'u2', 'Trùm Bình', rng);
  assert.equal(r2.ok, true);
  assert.equal(state.phase, 'playing');
  assert.equal(r2.soundEffect, 'reload');
  assert.ok(r2.ttsNarration && r2.ttsNarration.length > 10);
  assert.equal(state.chamber.length, state.rackLiveTotal + state.rackBlankTotal);
});

test('Last shell in rack queues Reload Shuffle cutscene via applyPendingTransition', () => {
  const rng = makeRng([0.4, 0.6, 0.2]);
  const { state } = startSoloMatch(rng);
  state.currentTurn = 0;
  state.chamber = ['blank']; // Last shell in rack!
  state.players[0].hp = 3;
  state.players[1].hp = 3;

  const shot = shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(shot.ok, true);
  assert.equal(state.lastVisual.kind, 'fire_blank', 'Shot GIF must play first before reload!');
  assert.equal(shot.hasPendingTransition, true, 'Reload transition must be queued');
  assert.equal(state.pendingTransition?.kind, 'reload_rack');

  const trans = applyPendingTransition(state, rng);
  assert.equal(trans.ok, true);
  assert.equal(state.lastVisual.kind, 'reload', 'Reload shuffle animation must trigger now!');
  assert.equal(trans.soundEffect, 'reload');
  assert.ok(state.chamber.length >= 3, 'New rack must be loaded');
  assert.equal(state.pendingTransition, undefined);
});

test('Round clear queues Round Clear + New Round Reload cutscene (Round 1 -> Round 2)', () => {
  const rng = makeRng([0.4, 0.7, 0.2]);
  const { state } = startSoloMatch(rng, 'An', { maxRounds: 3 });
  state.round = 1;
  state.currentTurn = 0;
  state.players[1].hp = 1;
  state.chamber = ['live', 'blank'];

  const shot = shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(shot.ok, true);
  assert.equal(state.lastVisual.kind, 'fire_live', 'Fatal shot GIF must play first!');
  assert.equal(shot.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'next_round');
  assert.equal(state.players[0].roundsWon, 1);

  const trans = applyPendingTransition(state, rng);
  assert.equal(trans.ok, true);
  assert.equal(state.round, 2);
  assert.equal(state.lastVisual.kind, 'round_clear', 'Round Clear + Reload cutscene must fire!');
  assert.equal(trans.soundEffect, 'reload');
  assert.equal(state.players[0].hp, 4, 'Round 2 resets HP to 4');
  assert.equal(state.players[1].hp, 4);
  assert.ok(state.chamber.length >= 4);
});

test('1-Round quick mode finishes the entire match immediately after Round 1', () => {
  const rng = makeRng([0.3]);
  const { state } = startSoloMatch(rng, 'An', { maxRounds: 1 });
  assert.equal(state.maxRounds, 1);
  state.currentTurn = 0;
  state.players[1].hp = 1;
  state.chamber = ['live', 'blank'];

  const res = shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(res.ok, true);
  assert.equal(state.phase, 'finished');
  assert.equal(state.winnerSeat, 0);
  assert.equal(res.hasPendingTransition, false);
});

test('Multiplayer 3-4 player mode supports early start, targeted shooting, eliminations, and last-survivor win', () => {
  const rng = makeRng([0.1, 0.5, 0.8]);
  const state = createMatch({
    matchId: 'multi1',
    channelId: 'c1',
    hostId: 'u1',
    hostName: 'An',
    mode: 'multi',
    maxPlayers: 4,
    maxRounds: 1,
    betAmount: 200,
    rng,
  });

  setPlayerNameAndReady(state, 'u1', 'An', rng);
  setPlayerNameAndReady(state, 'u2', 'Bình', rng);
  setPlayerNameAndReady(state, 'u3', 'Châu', rng);
  assert.equal(state.phase, 'lobby');
  assert.equal(getReadyCount(state), 3);

  // Host starts early with 3/4 ready players!
  const startRes = startMultiMatchNow(state, 'u1', rng);
  assert.equal(startRes.ok, true);
  assert.equal(state.phase, 'playing');
  assert.equal(state.players.length, 3, 'Empty 4th seat trimmed on early start');

  // Seat 0 shoots Seat 2 specifically (fatal) -> Seat 2 eliminated, Seat 0 & Seat 1 continue!
  state.currentTurn = 0;
  state.players[2].hp = 1;
  state.players[1].hp = 1;
  state.chamber = ['live', 'live', 'blank'];

  const elimShot = shootShotgun(state, 'u1', 2, rng);
  assert.equal(elimShot.ok, true);
  assert.equal(state.players[2].hp, 0);
  assert.equal(state.phase, 'playing', '2 players still alive -> match continues');
  assert.equal(state.currentTurn, 1, 'Turn advances clockwise to alive Seat 1');

  // Seat 1 shoots Seat 0 (fatal -> Seat 1 wins as last survivor!)
  state.players[0].hp = 1;
  const winShot = shootShotgun(state, 'u2', 0, rng);
  assert.equal(winShot.ok, true);
  assert.equal(state.phase, 'finished');
  assert.equal(state.winnerSeat, 1);
});

test('Shooting BLANK or LIVE always swaps turn (unless cuffed) and Beer last-shell queues reload', () => {
  const rng = makeRng([0.4]);
  const { state } = startSoloMatch(rng);
  state.currentTurn = 0;
  state.chamber = ['blank', 'live', 'blank'];

  const r1 = shootShotgun(state, 'u1', 'self', rng);
  assert.equal(r1.ok, true);
  assert.equal(state.currentTurn, 1, 'Blank self-shot MUST swap turn');
  assert.equal(r1.soundDelayMs, 600);

  // Beer ejecting last shell queues reload cutscene
  state.currentTurn = 0;
  state.chamber = ['live'];
  state.players[0].items = ['beer'];
  const beerRes = useItem(state, 'u1', 'beer', { rng });
  assert.equal(beerRes.ok, true);
  assert.equal(beerRes.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'reload_rack');
});

test('Handcuffs skip opponent turn once and Handsaw doubles damage', () => {
  const rng = makeRng([0.5]);
  const { state } = startSoloMatch(rng);
  state.currentTurn = 0;
  state.players[0].items = ['handcuffs', 'handsaw'];
  state.players[1].hp = 4;
  state.players[1].maxHp = 4;
  state.chamber = ['live', 'blank', 'blank'];

  useItem(state, 'u1', 'handcuffs', { rng });
  useItem(state, 'u1', 'handsaw', { rng });
  shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(state.players[1].hp, 2);
  assert.equal(state.currentTurn, 0, 'Cuffed opponent skipped');
  assert.equal(state.players[1].cuffed, false);
});

test('EconomyStore handles starter balance, daily bonus, betting pot settlement, and leaderboard ranking', () => {
  const tmpFile = path.join(os.tmpdir(), `br_econ_${Date.now()}.json`);
  try {
    const store = new EconomyStore(tmpFile);
    assert.equal(store.getBalance('g1', 'u1', 'An'), STARTING_POINTS);
    assert.equal(store.getBalance('g1', 'u2', 'Bình'), STARTING_POINTS);
    assert.equal(store.getBalance('g1', 'u3', 'Châu'), STARTING_POINTS);

    // Daily bonus works once, blocks repeat within 24h
    const d1 = store.claimDaily('g1', 'u1', 'An', 1_000_000);
    assert.equal(d1.ok, true);
    assert.equal(d1.balance, STARTING_POINTS + 500);
    const d2 = store.claimDaily('g1', 'u1', 'An', 1_005_000);
    assert.equal(d2.ok, false);

    // 3-player Multi bet of 300 each -> Winner u2 collects +600 from u1 & u3!
    const settled = store.settleMatch({
      guildId: 'g1',
      mode: 'multi',
      betAmount: 300,
      winner: { id: 'u2', name: 'Bình', isBot: false },
      losers: [
        { id: 'u1', name: 'An', isBot: false },
        { id: 'u3', name: 'Châu', isBot: false },
      ],
    });
    assert.equal(settled.winnerGain, 600);
    assert.equal(settled.winnerBalance, 1600);
    assert.equal(store.getBalance('g1', 'u1', 'An'), 1200);
    assert.equal(store.getBalance('g1', 'u3', 'Châu'), 700);

    const top = store.getTopLeaderboard('g1', 10);
    assert.equal(top[0].userId, 'u2');
    assert.equal(top[1].userId, 'u1');
    assert.equal(top[2].userId, 'u3');
    assert.equal(store.getPlayerRank('g1', 'u2').rank, 1);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('Dealer AI adapts to always-swap-turn rule and TTS chunker splits cleanly', () => {
  const rng = makeRng([0.5]);
  const { state } = startSoloMatch(rng);
  state.currentTurn = 1;
  state.chamber = ['live', 'blank'];
  state.players[1].items = ['handsaw'];
  const mem = createDealerMemory();
  mem.knownCurrentShell = 'live';
  assert.deepEqual(decideDealerMove(state, mem, rng), { type: 'item', itemId: 'handsaw' });

  const chunks = splitTtsChunks(
    '[BẮN] **Minh Khôi** bóp cò! Đạn đỏ nổ vang trời, gây 2 sát thương cực mạnh! Chủ Sòng còn đúng 1 tim, chuẩn bị xáo lại băng đạn mới ngay bây giờ!',
    85
  );
  assert.ok(chunks.length >= 2);
  for (const c of chunks) assert.ok(c.length <= 85);
});
