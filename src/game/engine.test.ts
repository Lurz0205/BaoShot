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
  setPlayerReadyForNextRound,
  shootShotgun,
  startMultiMatchNow,
  togglePlayerUnready,
  useItem,
} from './engine';
import { createDealerMemory, decideDealerMove } from './dealer-ai';
import {
  EconomyStore,
  RANK_STAKE_POINTS,
  RANK_TIERS,
  STARTING_RANK_POINTS,
  getRankTierForPoints,
} from './economy';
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
  opts?: { enablePenalty?: boolean; maxRounds?: 1 | 3; isRanked?: boolean }
) {
  const state = createMatch({
    matchId: 'solo-test',
    channelId: 'c1',
    hostId: 'u1',
    hostName,
    mode: 'dealer',
    enablePenalty: opts?.enablePenalty ?? true,
    maxRounds: opts?.maxRounds ?? 3,
    isRanked: opts?.isRanked ?? true,
    rng,
  });
  assert.equal(state.phase, 'lobby');
  assert.equal(getReadyCount(state), 1, 'Dealer bot starts ready (1/2)');
  const readyRes = setPlayerNameAndReady(state, 'u1', hostName, rng);
  assert.equal(readyRes.ok, true);
  assert.equal(state.phase, 'playing');
  assert.equal(getReadyCount(state), 2);
  assert.equal(state.lastVisual.kind, 'first_turn');
  if (state.pendingTransition?.kind === 'start_match_reload') {
    const stage2 = applyPendingTransition(state, rng);
    assert.equal(stage2.ok, true);
  }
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
    isRanked: true,
    rng,
  });
  assert.equal(state.phase, 'lobby');
  assert.equal(state.isRanked, true);
  assert.equal(state.rankStake, RANK_STAKE_POINTS);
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
  assert.equal(state.lastVisual.kind, 'first_turn');
  assert.equal(r2.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'start_match_reload');
  assert.equal(state.chamber.length, state.rackLiveTotal + state.rackBlankTotal);

  const stage2 = applyPendingTransition(state, rng);
  assert.equal(stage2.ok, true);
  assert.equal(state.lastVisual.kind, 'reload');
  assert.equal(stage2.soundEffect, 'reload');
  assert.ok(stage2.voiceCue?.clipId, 'Match start Stage 2 must attach zero-lag pre-baked voice clip');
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
  assert.ok(
    Array.isArray(state.lastVisual.dealtItems) && state.lastVisual.dealtItems.length > 0,
    'Reload must expose dealtItems so everyone sees items being dealt!'
  );
  assert.equal(trans.soundEffect, 'reload');
  assert.ok(state.chamber.length >= 3, 'New rack must be loaded');
  assert.equal(state.pendingTransition, undefined);
  // Hardcore no-spoiler guarantee: feed & TTS must NEVER disclose exact Red/Blue shell counts!
  const latestFeed = state.feed[state.feed.length - 1] ?? '';
  assert.equal(/\d+\s*Đỏ/i.test(latestFeed), false, `Feed must NOT spoil Red shell count: ${latestFeed}`);
  assert.equal(/\d+\s*Xanh/i.test(latestFeed), false, `Feed must NOT spoil Blue shell count: ${latestFeed}`);
  assert.equal(/\d+\s*viên\s*đạn\s*đỏ/i.test(trans.ttsNarration ?? ''), false, 'TTS must NOT spoil Red count');
});

test('Round end plays lethal shot GIF first, pauses on calm Between-Rounds Ready-Up, then starts Round 2 when Ready', () => {
  const rng = makeRng([0.4, 0.7, 0.2]);
  const { state } = startSoloMatch(rng, 'An', { maxRounds: 3 });
  state.round = 1;
  state.currentTurn = 0;
  state.players[1].hp = 1;
  state.chamber = ['live', 'blank'];

  // Stage 1: Lethal shot plays full fire_live GIF first!
  const shot = shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(shot.ok, true);
  assert.equal(state.phase, 'playing', 'Must stay in playing while lethal shot GIF plays!');
  assert.equal(state.lastVisual.kind, 'fire_live', 'Fatal shot GIF must play first!');
  assert.equal(shot.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'round_break');
  assert.equal(state.players[0].roundsWon, 1);

  // Stage 2: Transition enters calm Between-Rounds Intermission (NOT instant Round 2!)
  const brk = applyPendingTransition(state, rng);
  assert.equal(brk.ok, true);
  assert.equal(state.phase, 'round_intermission');
  assert.equal(state.round, 1, 'Round number stays at 1 until players press Ready');
  assert.equal(state.players[0].ready, false, 'Human must press Ready for Round 2');
  assert.equal(state.players[1].ready, true, 'Dealer Bot auto-readies in solo');

  // Stage 3: Human presses Ready -> transitions to Round 2 + plays Round Clear & Reload Shuffle!
  const readyNext = setPlayerReadyForNextRound(state, 'u1', rng);
  assert.equal(readyNext.ok, true);
  assert.equal(state.phase, 'playing');
  assert.equal(state.round, 2);
  assert.equal(state.lastVisual.kind, 'round_clear', 'Round Clear + Reload cutscene must fire!');
  assert.equal(readyNext.soundEffect, 'reload');
  assert.equal(state.players[0].hp, 4, 'Round 2 resets HP to 4');
  assert.equal(state.players[1].hp, 4);
  assert.ok(state.chamber.length >= 4);
});

test('1-Round lethal shot plays full fire_live GIF first via finish_match before showing Endgame screen', () => {
  const rng = makeRng([0.3]);
  const { state } = startSoloMatch(rng, 'An', { maxRounds: 1 });
  assert.equal(state.maxRounds, 1);
  state.currentTurn = 0;
  state.players[1].hp = 1;
  state.chamber = ['live', 'blank'];

  // Stage 1: Lethal shot does NOT skip straight to finished!
  const res = shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(res.ok, true);
  assert.equal(state.phase, 'playing', 'Must stay playing during lethal shot GIF!');
  assert.equal(state.lastVisual.kind, 'fire_live', 'Lethal shot GIF must play before Victory!');
  assert.equal(res.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'finish_match');

  // Stage 2: After lethal shot GIF ends, applyPendingTransition reveals Victory screen!
  const fin = applyPendingTransition(state, rng);
  assert.equal(fin.ok, true);
  assert.equal(state.phase, 'finished');
  assert.equal(state.winnerSeat, 0);
  assert.equal(state.loserSeat, 1);
  assert.equal(state.lastVisual.kind, 'victory');
  assert.equal(fin.voiceCue?.matchSentenceKey, 'win:0');
});

test('Multiplayer 3-4 player mode supports early start, targeted shooting, eliminations, and 2-stage last-survivor win', () => {
  const rng = makeRng([0.1, 0.5, 0.8]);
  const state = createMatch({
    matchId: 'multi1',
    channelId: 'c1',
    hostId: 'u1',
    hostName: 'An',
    mode: 'multi',
    maxPlayers: 4,
    maxRounds: 1,
    isRanked: true,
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
  assert.equal(state.lastVisual.kind, 'first_turn');
  assert.equal(state.players.length, 3, 'Empty 4th seat trimmed on early start');
  assert.equal(applyPendingTransition(state, rng).ok, true);
  assert.equal(state.lastVisual.kind, 'reload');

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
  assert.equal(elimShot.voiceCue?.matchSentenceKey, 'elim:2');

  // Seat 1 shoots Seat 0 (fatal -> queues finish_match so lethal shot GIF plays first!)
  state.players[0].hp = 1;
  const winShot = shootShotgun(state, 'u2', 0, rng);
  assert.equal(winShot.ok, true);
  assert.equal(state.lastVisual.kind, 'fire_live');
  assert.equal(winShot.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'finish_match');

  const fin = applyPendingTransition(state, rng);
  assert.equal(fin.ok, true);
  assert.equal(state.phase, 'finished');
  assert.equal(state.winnerSeat, 1);
});

test('Blank self-shot KEEPS turn, blank opponent-shot SWAPS turn, 20fps SFX sync (1800ms/1400ms), and Beer last-shell queues reload', () => {
  const rng = makeRng([0.4]);
  const { state } = startSoloMatch(rng);
  state.currentTurn = 0;
  state.chamber = ['blank', 'blank', 'live'];

  // 1) Shooting SELF with BLANK keeps turn!
  const rSelf = shootShotgun(state, 'u1', 'self', rng);
  assert.equal(rSelf.ok, true);
  assert.equal(state.currentTurn, 0, 'Blank self-shot MUST KEEP turn!');
  assert.equal(rSelf.soundDelayMs, 1800, 'Gunshot SFX must sync with 20 FPS Frame 36 (1800ms)');
  assert.equal(rSelf.voiceCue?.matchSentenceKey, 'blank_keep:0');
  assert.ok(rSelf.voiceCue?.clipId?.startsWith('blank_self_keep_'));

  // 2) Shooting OPPONENT with BLANK swaps turn!
  const rOpp = shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(rOpp.ok, true);
  assert.equal(state.currentTurn, 1, 'Blank opponent-shot MUST SWAP turn!');
  assert.equal(rOpp.soundDelayMs, 1800);
  assert.equal(rOpp.voiceCue?.matchSentenceKey, 'blank_act:0');

  // 3) Beer ejecting last shell syncs at 1400ms (Frame 28 @ 20 FPS) and queues reload cutscene
  state.currentTurn = 0;
  state.chamber = ['live'];
  state.players[0].items = ['beer'];
  const beerRes = useItem(state, 'u1', 'beer', { rng });
  assert.equal(beerRes.ok, true);
  assert.equal(beerRes.soundDelayMs, 1400, 'Beer eject SFX must sync with 20 FPS Frame 28 (1400ms)');
  assert.equal(beerRes.hasPendingTransition, true);
  assert.equal(state.pendingTransition?.kind, 'reload_rack');
});

test('Handcuffs skip opponent turn once, Handsaw doubles damage with named TTS cues, and Adrenaline triggers steal animation', () => {
  const rng = makeRng([0.5]);
  const { state } = startSoloMatch(rng);
  state.currentTurn = 0;
  state.players[0].items = ['handcuffs', 'handsaw', 'adrenaline'];
  state.players[1].items = ['cigarettes'];
  state.players[1].hp = 4;
  state.players[1].maxHp = 4;
  state.chamber = ['live', 'blank', 'blank'];

  const cuffRes = useItem(state, 'u1', 'handcuffs', { rng });
  assert.equal(cuffRes.voiceCue?.matchSentenceKey, 'cuff:1');
  useItem(state, 'u1', 'handsaw', { rng });
  const x2Shot = shootShotgun(state, 'u1', 'opponent', rng);
  assert.equal(x2Shot.voiceCue?.matchSentenceKey, 'x2:1');
  assert.equal(state.players[1].hp, 2);
  assert.equal(state.currentTurn, 0, 'Cuffed opponent skipped');
  assert.equal(state.players[1].cuffed, false);

  // Adrenaline steals opponent item and sets dedicated adrenaline_steal visual + named steal TTS cue
  state.players[0].hp = 2;
  const stealRes = useItem(state, 'u1', 'adrenaline', {
    stealItemId: 'cigarettes',
    stealFromSeat: 1,
    rng,
  });
  assert.equal(stealRes.ok, true);
  assert.equal(state.players[0].hp, 3, 'Stolen cigarette heals actor immediately');
  assert.equal(state.lastVisual.kind, 'adrenaline_steal');
  assert.equal(state.lastVisual.stolenItem, 'cigarettes');
  assert.equal(state.lastVisual.stolenFromSeat, 1);
  assert.equal(stealRes.voiceCue?.matchSentenceKey, 'steal:0');
});

test('8-Tier Rank Ladder & EconomyStore settle fixed ±2 RP per player with floor 0 and promotions', () => {
  assert.equal(RANK_TIERS.length, 8);
  assert.equal(RANK_STAKE_POINTS, 2);
  assert.equal(getRankTierForPoints(0).name, 'Sắt Rỉ');
  assert.equal(getRankTierForPoints(6).name, 'Đồng Đen');
  assert.equal(getRankTierForPoints(14).name, 'Bạc Lạnh');
  assert.equal(getRankTierForPoints(24).name, 'Vàng Ròng');
  assert.equal(getRankTierForPoints(36).name, 'Bạch Kim');
  assert.equal(getRankTierForPoints(50).name, 'Kim Cương');
  assert.equal(getRankTierForPoints(70).name, 'Hắc Ám');
  assert.equal(getRankTierForPoints(100).name, 'Chủ Sòng');

  const tmpFile = path.join(os.tmpdir(), `br_rank_${Date.now()}.json`);
  try {
    const store = new EconomyStore(tmpFile);
    assert.equal(store.getPlayerPoints('g1', 'u1', 'An'), STARTING_RANK_POINTS);

    // 3-player Ranked Multi: winner u2 gains +4 RP (2 RP * 2 losers), losers lose -2 RP (floored at 0)
    const m1 = store.settleRankedMatch({
      guildId: 'g1',
      mode: 'multi',
      isRanked: true,
      winner: { id: 'u2', name: 'Bình', isBot: false },
      losers: [
        { id: 'u1', name: 'An', isBot: false },
        { id: 'u3', name: 'Châu', isBot: false },
      ],
    });
    assert.equal(m1.winnerGain, 4);
    assert.equal(m1.winnerBalance, 4);
    assert.equal(store.getPlayerPoints('g1', 'u1', 'An'), 0, 'RP floor must be 0');

    // u2 wins a 1v1 PvP Ranked (+2 RP -> 6 RP -> PROMOTED to Đồng Đen!)
    const m2 = store.settleRankedMatch({
      guildId: 'g1',
      mode: 'pvp',
      isRanked: true,
      winner: { id: 'u2', name: 'Bình', isBot: false },
      losers: [{ id: 'u1', name: 'An', isBot: false }],
    });
    assert.equal(m2.winnerGain, 2);
    assert.equal(m2.winnerBalance, 6);
    assert.equal(m2.winnerNewTier.id, 2);
    assert.equal(m2.promoted, true);

    // Casual match (isRanked: false) does NOT modify RP
    const casual = store.settleRankedMatch({
      guildId: 'g1',
      mode: 'pvp',
      isRanked: false,
      winner: { id: 'u1', name: 'An', isBot: false },
      losers: [{ id: 'u2', name: 'Bình', isBot: false }],
    });
    assert.equal(casual.winnerGain, 0);
    assert.equal(store.getPlayerPoints('g1', 'u2', 'Bình'), 6);

    const top = store.getTopLeaderboard('g1', 10);
    assert.equal(top[0].userId, 'u2');
    assert.equal(store.getPlayerRank('g1', 'u2').rank, 1);
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('Dealer AI adapts to blank-self-keeps-turn rule and TTS chunker splits cleanly', () => {
  const rng = makeRng([0.5]);
  const { state } = startSoloMatch(rng);
  state.currentTurn = 1;
  state.chamber = ['live', 'blank'];
  state.players[1].items = ['handsaw'];
  const mem = createDealerMemory();
  mem.knownCurrentShell = 'live';
  assert.deepEqual(decideDealerMove(state, mem, rng), { type: 'item', itemId: 'handsaw' });

  // When Dealer knows current shell is BLANK, Dealer shoots SELF to keep turn!
  state.chamber = ['blank', 'live'];
  state.players[1].items = [];
  mem.knownCurrentShell = 'blank';
  assert.deepEqual(decideDealerMove(state, mem, rng), { type: 'shoot', target: 'self' });

  const chunks = splitTtsChunks(
    '[BẮN] **Minh Khôi** bóp cò! Đạn đỏ nổ vang trời, gây 2 sát thương cực mạnh! Chủ Sòng còn đúng 1 tim, chuẩn bị xáo lại băng đạn mới ngay bây giờ!',
    85
  );
  assert.ok(chunks.length >= 2);
  for (const c of chunks) assert.ok(c.length <= 85);
});
