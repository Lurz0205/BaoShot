import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addBotToVitNoLobby,
  buildDealIntroResult,
  createVitNoMatch,
  drawCardFromDeck,
  getBombDrawProbability,
  joinOrReadyVitNoPlayer,
  playActionCard,
  playCombo,
  playNinCounter,
  pullLastChanceTrigger,
  reinsertPendingBomb,
  resolveNinWindow,
  startVitNoMatch,
  submitAlterOrder,
  submitFavorCard,
} from './engine';
import { renderVitNoBoard, renderVitNoPersonalBoards } from './renderer';
import type { VitCardId, VitNoState } from './types';

function makeStartedMatch(opts?: {
  players?: number;
  enableExpansion?: boolean;
  enableLastChance?: boolean;
}): VitNoState {
  const count = opts?.players ?? 3;
  const state = createVitNoMatch({
    matchId: 'test01',
    channelId: 'ch1',
    guildId: 'g1',
    hostId: 'u1',
    hostName: 'An',
    maxPlayers: Math.max(2, count),
    enableExpansion: opts?.enableExpansion ?? true,
    enableLastChance: opts?.enableLastChance ?? true,
    enablePenalty: false,
  });
  for (let i = 2; i <= count; i++) {
    const r = joinOrReadyVitNoPlayer(state, { id: `u${i}`, name: `P${i}` });
    assert.equal(r.ok, true);
  }
  const started = startVitNoMatch(state);
  assert.equal(started.ok, true);
  return state;
}

test('Deck setup deals 1 Dập Ngòi + 6 safe cards per player and embeds bombs safely', () => {
  const state = makeStartedMatch({ players: 4, enableExpansion: true });
  assert.equal(state.phase, 'playing');
  assert.equal(state.players.length, 4);
  for (const p of state.players) {
    assert.equal(p.hand.length, 7);
    assert.ok(p.hand.includes('dap_ngoi'));
    assert.ok(!p.hand.includes('vit_no'));
    assert.ok(!p.hand.includes('vit_den'));
  }
  const vitNoCount = state.deck.filter((c) => c === 'vit_no').length;
  const vitDenCount = state.deck.filter((c) => c === 'vit_den').length;
  // 4 players -> 2 Vịt Nổ + 1 Vịt Đen Hạt Nhân = 3 bombs total (strictly N - 1)
  assert.equal(vitNoCount, 2);
  assert.equal(vitDenCount, 1);
  assert.equal(state.lastVisual.kind, 'first_turn');
  const dealStage = buildDealIntroResult(state);
  assert.equal(dealStage.ok, true);
  assert.equal(state.lastVisual.kind, 'deal');
  assert.ok(getBombDrawProbability(state).percent > 0 && getBombDrawProbability(state).percent < 100);

  // Strictly N - 1 total bombs for every N from 2..6 in BOTH Base and Expansion modes!
  for (const exp of [false, true]) {
    for (let n = 2; n <= 6; n++) {
      const s = makeStartedMatch({ players: n, enableExpansion: exp });
      const totalBombs = s.deck.filter((c) => c === 'vit_no' || c === 'vit_den').length;
      assert.equal(totalBombs, n - 1, `Expected ${n - 1} bombs for n=${n}, expansion=${exp}`);
    }
  }
});

test('Dập Ngòi defuses Vịt Nổ and allows secret reinsert at top/bottom', () => {
  const state = makeStartedMatch({ players: 2, enableExpansion: false });
  state.currentTurn = 0;
  state.players[0].hand = ['dap_ngoi', 'tra_da'];
  state.deck = ['vit_no', 'tra_da', 'chao_gang'];

  const drawRes = drawCardFromDeck(state, 'u1', false);
  assert.equal(drawRes.ok, true);
  assert.equal(state.players[0].alive, true);
  assert.ok(!state.players[0].hand.includes('dap_ngoi'));
  assert.equal(state.pendingDefuse?.kind, 'vit_no');

  const putRes = reinsertPendingBomb(state, 'u1', 'top');
  assert.equal(putRes.ok, true);
  assert.equal(state.deck[0], 'vit_no');
  assert.equal(state.pendingDefuse, undefined);
  assert.equal(state.currentTurn, 1);
});

test('Vịt Đen Hạt Nhân flips face-up on 1st draw and explodes undefusably on 2nd draw', () => {
  const state = makeStartedMatch({ players: 2, enableExpansion: true });
  state.currentTurn = 0;
  state.players[0].hand = ['dap_ngoi', 'dap_ngoi'];
  state.deck = ['vit_den', 'tra_da', 'chao_gang'];
  state.vitDenFaceUp = false;

  // 1st draw: flips face-up, no Dập Ngòi spent, waits for reinsert
  const first = drawCardFromDeck(state, 'u1', false);
  assert.equal(first.ok, true);
  assert.equal(state.vitDenFaceUp, true);
  assert.equal(state.players[0].hand.filter((c) => c === 'dap_ngoi').length, 2);
  assert.equal(state.pendingDefuse?.kind, 'vit_den_first');

  const putBack = reinsertPendingBomb(state, 'u1', 'top');
  assert.equal(putBack.ok, true);
  assert.equal(state.deck[0], 'vit_den');
  assert.equal(state.deck.indexOf('vit_den'), 0);

  // 2nd draw by P2 even WITH Dập Ngòi -> INSTANT NUKE BOOM!
  state.players[1].hand = ['dap_ngoi', 'tra_da'];
  const second = drawCardFromDeck(state, 'u2', false);
  assert.equal(second.ok, true);
  assert.equal(state.players[1].alive, false);
  assert.equal(state.phase, 'finished');
  assert.equal(state.winnerSeat, 0);
});

test('Chồng Giáp Vịt safely holds 1 Vịt Nổ in hand, and losing Chồng Giáp Vịt triggers immediate boom', () => {
  const state = makeStartedMatch({ players: 3, enableExpansion: true, enableLastChance: false });
  state.currentTurn = 0;
  state.players[0].hand = ['chong_giap_vit', 'tra_da']; // No Dập Ngòi!
  state.deck = ['vit_no', 'tra_da', 'chao_gang'];

  const drawRes = drawCardFromDeck(state, 'u1', false);
  assert.equal(drawRes.ok, true);
  assert.equal(state.players[0].alive, true);
  assert.ok(state.players[0].hand.includes('vit_no'));
  assert.ok(state.players[0].hand.includes('chong_giap_vit'));

  // Now P2 plays Combo Triple calling Chồng Giáp Vịt from P1 -> P1 loses armor while holding Vịt Nổ -> BOOM!
  state.currentTurn = 1;
  state.players[1].hand = ['dep_to_ong', 'dep_to_ong', 'dep_to_ong'];
  const comboStart = playCombo(state, 'u2', {
    kind: 'triple',
    cardId: 'dep_to_ong',
    targetSeat: 0,
    requestedCard: 'chong_giap_vit',
  });
  assert.equal(comboStart.ok, true);
  const resolved = resolveNinWindow(state);
  assert.equal(resolved.ok, true);
  assert.equal(state.players[0].alive, false);
  assert.equal(resolved.explodedSeat, 0);
});

test('Nín! counter stack cancels on odd count and restores on even count (Nope-on-Nope)', () => {
  const state = makeStartedMatch({ players: 3, enableExpansion: false });
  state.currentTurn = 0;
  state.players[0].hand = ['di_don', 'nin'];
  state.players[1].hand = ['nin', 'tra_da'];

  const playRes = playActionCard(state, 'u1', 'di_don');
  assert.equal(playRes.ok, true);
  assert.equal(state.ninWindow?.ninCount, 0);

  // P2 counters with 1st Nín! -> odd (cancelled)
  const nin1 = playNinCounter(state, 'u2');
  assert.equal(nin1.ok, true);
  assert.equal(state.ninWindow?.ninCount, 1);

  // P1 counters back with 2nd Nín! -> even (restored!)
  const nin2 = playNinCounter(state, 'u1');
  assert.equal(nin2.ok, true);
  assert.equal(state.ninWindow?.ninCount, 2);

  const resolved = resolveNinWindow(state);
  assert.equal(resolved.ok, true);
  assert.equal(state.currentTurn, 1);
  assert.equal(state.turnsRemaining, 2);
});

test('Expansion actions: Đảo Chiều (2P acts like Lượn), Chạy Sấp Mặt, Móc Đáy, Đổi Đỉnh Đáy, Đóng Thuế, Mù Tạm Thời, Xếp 3 Lá', () => {
  // 2P Đảo Chiều acts like Lượn
  const s2 = makeStartedMatch({ players: 2, enableExpansion: true });
  s2.currentTurn = 0;
  s2.players[0].hand = ['dao_chieu'];
  assert.equal(playActionCard(s2, 'u1', 'dao_chieu').ok, true);
  assert.equal(resolveNinWindow(s2).ok, true);
  assert.equal(s2.currentTurn, 1);

  // 3P Đóng Thuế + Mù Tạm Thời + Chạy Sấp Mặt + Xếp 3 Lá + Đổi Đỉnh Đáy + Móc Đáy
  const s3 = makeStartedMatch({ players: 3, enableExpansion: true });
  s3.currentTurn = 0;
  s3.players[0].hand = ['dong_thue', 'mu_tam_thoi', 'xep_3_la', 'doi_dinh_day', 'moc_day'];
  s3.players[1].hand = ['chay_sap_mat', 'tra_da'];
  s3.deck = ['phao_dap', 'chao_gang', 'loa_keo_keo', 'tra_da'];

  // Đóng Thuế onto P2
  assert.equal(playActionCard(s3, 'u1', 'dong_thue', 1).ok, true);
  assert.equal(resolveNinWindow(s3).ok, true);
  assert.equal(s3.players[1].taxedBySeat, 0);

  // Mù Tạm Thời onto P2
  assert.equal(playActionCard(s3, 'u1', 'mu_tam_thoi', 1).ok, true);
  assert.equal(resolveNinWindow(s3).ok, true);
  assert.equal(s3.players[1].blinded, true);

  // Đổi Đỉnh Đáy swaps top ('phao_dap') and bottom ('tra_da')
  assert.equal(playActionCard(s3, 'u1', 'doi_dinh_day').ok, true);
  assert.equal(resolveNinWindow(s3).ok, true);
  assert.equal(s3.deck[0], 'tra_da');
  assert.equal(s3.deck[s3.deck.length - 1], 'phao_dap');

  // Xếp 3 Lá reorders top 3 cards
  assert.equal(playActionCard(s3, 'u1', 'xep_3_la').ok, true);
  assert.equal(resolveNinWindow(s3).ok, true);
  assert.ok(s3.pendingAlter);
  assert.equal(submitAlterOrder(s3, 'u1', [2, 1, 0]).ok, true);
  assert.equal(s3.deck[0], 'loa_keo_keo');

  // Móc Đáy draws bottom ('phao_dap') and advances turn to P2
  assert.equal(playActionCard(s3, 'u1', 'moc_day').ok, true);
  assert.equal(resolveNinWindow(s3).ok, true);
  assert.ok(s3.players[0].hand.includes('phao_dap'));
  assert.equal(s3.currentTurn, 1);

  // P2 draws safely -> pays tax to P1 and clears Mù Tạm Thời!
  const beforeP1 = s3.players[0].hand.length;
  const p2Draw = drawCardFromDeck(s3, 'u2', false);
  assert.equal(p2Draw.ok, true);
  assert.equal(s3.players[1].blinded, false);
  assert.equal(s3.players[1].taxedBySeat, undefined);
  assert.equal(s3.players[0].hand.length, beforeP1 + 1);

  // Chạy Sấp Mặt clears stacked turns
  s3.currentTurn = 1;
  s3.turnsRemaining = 4;
  assert.equal(playActionCard(s3, 'u2', 'chay_sap_mat').ok, true);
  assert.equal(resolveNinWindow(s3).ok, true);
  assert.equal(s3.turnsRemaining, 1);
  assert.equal(s3.currentTurn, 2);
});

test('Bóp Cò Liều Mạng activates when out of Dập Ngòi and resolves cleanly (1/6 survive vs 5/6 boom)', () => {
  const state = makeStartedMatch({ players: 3, enableExpansion: false, enableLastChance: true });
  state.currentTurn = 0;
  state.players[0].hand = ['tra_da']; // No Dập Ngòi!
  state.deck = ['vit_no', 'tra_da', 'chao_gang'];

  const drawRes = drawCardFromDeck(state, 'u1', false);
  assert.equal(drawRes.ok, true);
  assert.ok(state.pendingLastChance);
  assert.equal(state.players[0].alive, true); // Not dead yet before pulling trigger!

  // Deterministic survive test (rng=0 -> slot 0 === 0 -> SURVIVE!)
  const surviveRes = pullLastChanceTrigger(state, 'u1', () => 0);
  assert.equal(surviveRes.ok, true);
  assert.equal(state.players[0].alive, true);
  assert.equal(state.pendingLastChance, undefined);
  assert.ok(state.deck.includes('vit_no')); // Bomb reinserted

  // Deterministic boom test (rng=0.5 -> slot 3 !== 0 -> BOOM!)
  state.currentTurn = 0;
  state.deck = ['vit_no', 'tra_da'];
  assert.equal(drawCardFromDeck(state, 'u1', false).ok, true);
  assert.ok(state.pendingLastChance);
  const boomRes = pullLastChanceTrigger(state, 'u1', () => 0.5);
  assert.equal(boomRes.ok, true);
  assert.equal(state.players[0].alive, false);
  assert.equal(boomRes.explodedSeat, 0);
});

test('Xin Đểu interactive favor + Combo Ngũ Sắc discard pickup + Bot Vịt lobby join', () => {
  const state = createVitNoMatch({
    matchId: 'bot01',
    channelId: 'ch2',
    hostId: 'u1',
    hostName: 'An',
    maxPlayers: 4,
    enableExpansion: false,
    enableLastChance: false,
    enablePenalty: false,
  });
  assert.equal(addBotToVitNoLobby(state).ok, true);
  assert.equal(addBotToVitNoLobby(state).ok, true);
  assert.equal(startVitNoMatch(state).ok, true);
  assert.equal(state.players.length, 3);

  // Xin Đểu from human u1 targeting human-like seat
  state.players[1].isBot = false;
  state.players[0].hand = ['xin_deu', 'dep_to_ong', 'phao_dap', 'tra_da', 'chao_gang', 'loa_keo_keo'];
  state.players[1].hand = ['dap_ngoi'];
  state.discardPile = ['soi_3_la'];
  state.currentTurn = 0;

  assert.equal(playActionCard(state, 'u1', 'xin_deu', 1).ok, true);
  assert.equal(resolveNinWindow(state).ok, true);
  assert.ok(state.pendingFavor);
  assert.equal(submitFavorCard(state, state.players[1].id, 0).ok, true);
  assert.ok(state.players[0].hand.includes('dap_ngoi'));

  // Combo Five distinct picks soi_3_la from discard
  const five = playCombo(state, 'u1', {
    kind: 'five',
    cards: ['dep_to_ong', 'phao_dap', 'tra_da', 'chao_gang', 'loa_keo_keo'],
    wantedDiscardCard: 'soi_3_la',
  });
  assert.equal(five.ok, true);
  assert.equal(resolveNinWindow(state).ok, true);
  assert.ok(state.players[0].hand.includes('soi_3_la'));
});

test('Vịt Nổ renders 7.2s 20fps first_turn roulette and 20fps unique animations for every card & combo', () => {
  const state = makeStartedMatch({ players: 4, enableExpansion: true });
  assert.equal(state.lastVisual.kind, 'first_turn');

  // Stage 1: 7.2s 20fps First-Turn Roulette GIF
  const firstTurn = renderVitNoBoard(state);
  assert.equal(firstTurn.isAnimated, true);
  assert.equal(firstTurn.fps, 20);
  assert.ok(firstTurn.durationMs >= 7000, `Expected >= 7000ms, got ${firstTurn.durationMs}`);
  assert.ok((firstTurn.frameCount ?? 0) >= 140, `Expected >= 140 frames, got ${firstTurn.frameCount}`);
  assert.equal(firstTurn.buffer.subarray(0, 6).toString('ascii'), 'GIF89a');

  // Stage 2: 5.0s 20fps Deal Cards GIF
  buildDealIntroResult(state);
  const deal = renderVitNoBoard(state);
  assert.equal(deal.fps, 20);
  assert.ok(deal.durationMs >= 5000, `Expected deal >= 5000ms, got ${deal.durationMs}`);
  assert.equal(deal.buffer.subarray(0, 6).toString('ascii'), 'GIF89a');

  // Verify every single playable card & all 3 combos render cleanly at 20fps and >= 5.0s!
  const cardsToCheck: Array<{ cardId: VitCardId; qty?: number }> = [
    { cardId: 'luon' },
    { cardId: 'di_don' },
    { cardId: 'chi_dich_danh' },
    { cardId: 'soi_3_la' },
    { cardId: 'xep_3_la' },
    { cardId: 'xao_tung' },
    { cardId: 'xin_deu' },
    { cardId: 'chay_sap_mat' },
    { cardId: 'dao_chieu' },
    { cardId: 'moc_day' },
    { cardId: 'doi_dinh_day' },
    { cardId: 'dong_thue' },
    { cardId: 'mu_tam_thoi' },
    { cardId: 'vit_den' },
    { cardId: 'dep_to_ong', qty: 2 },
    { cardId: 'tra_da', qty: 3 },
    { cardId: 'loa_keo_keo', qty: 5 },
  ];

  for (const item of cardsToCheck) {
    state.lastVisual = {
      kind: 'play_card',
      actorSeat: 0,
      targetSeat: 1,
      cardId: item.cardId,
      cardQty: item.qty,
      seq: state.lastVisual.seq + 1,
    };
    const media = renderVitNoBoard(state);
    assert.equal(media.isAnimated, true, `${item.cardId} must be animated`);
    assert.equal(media.fps, 20, `${item.cardId} must be 20fps`);
    assert.ok(media.durationMs >= 5000, `${item.cardId} expected >= 5000ms, got ${media.durationMs}`);
    assert.equal(media.buffer.subarray(0, 6).toString('ascii'), 'GIF89a');
  }

  // Verify core event GIFs are 20fps and >= 5.0s too
  for (const kind of ['draw_safe', 'boom', 'nuke_boom', 'defuse', 'nin_flash', 'last_chance_win'] as const) {
    state.lastVisual = { kind, actorSeat: 0, seq: state.lastVisual.seq + 1 };
    const media = renderVitNoBoard(state);
    assert.equal(media.fps, 20, `${kind} must be 20fps`);
    assert.ok(media.durationMs >= 5000, `${kind} expected >= 5000ms, got ${media.durationMs}`);
    assert.equal(media.buffer.subarray(0, 6).toString('ascii'), 'GIF89a');
  }
});

test('renderVitNoPersonalBoards renders shared-tail personalized 20fps GIFs & static PNGs per player', () => {
  const state = makeStartedMatch({ players: 4, enableExpansion: true });
  state.players[0].hand = ['dap_ngoi', 'nin', 'soi_3_la', 'tra_da', 'tra_da'];
  state.players[1].hand = ['di_don', 'luon', 'dep_to_ong', 'chao_gang', 'phao_dap', 'xao_tung'];
  state.players[2].hand = ['chong_giap_vit', 'vit_no', 'moc_day'];
  state.players[3].hand = ['xin_deu', 'dao_chieu'];
  state.players[3].blinded = true;
  state.lastVisual = {
    kind: 'play_card',
    actorSeat: 0,
    targetSeat: 1,
    cardId: 'di_don',
    seq: state.lastVisual.seq + 1,
  };

  const peekBySeat = new Map<number, VitCardId[]>([[0, ['vit_no', 'dap_ngoi', 'tra_da']]]);
  const gifMap = renderVitNoPersonalBoards(state, [0, 1, 2, 3], { peekBySeat });
  assert.equal(gifMap.size, 4);

  const hashes = new Set<string>();
  for (const seat of [0, 1, 2, 3]) {
    const m = gifMap.get(seat)!;
    assert.equal(m.isAnimated, true);
    assert.equal(m.fps, 20);
    assert.ok(m.durationMs >= 5000);
    assert.equal(m.width, 640);
    assert.ok(m.height > 400, `Expected unified height > 400 for seat ${seat}, got ${m.height}`);
    assert.equal(m.buffer.subarray(0, 6).toString('ascii'), 'GIF89a');
    assert.equal(m.buffer[m.buffer.length - 1], 0x3b, 'GIF must end with 0x3B trailer');
    hashes.add(m.buffer.toString('base64').slice(0, 200) + ':' + m.buffer.length);
  }
  // Every player must receive a distinct personalized image (different hand docks / peek strip)
  assert.equal(hashes.size, 4);
  // Seat 0 with embedded Soi 3 Lá strip must be taller than Seat 2 (3 cards, no peek)
  assert.ok(gifMap.get(0)!.height > gifMap.get(2)!.height);

  // Static unified PNGs must also render cleanly for all 4 players
  const pngMap = renderVitNoPersonalBoards(state, [0, 1, 2, 3], { forceStatic: true, peekBySeat });
  assert.equal(pngMap.size, 4);
  for (const seat of [0, 1, 2, 3]) {
    const m = pngMap.get(seat)!;
    assert.equal(m.isAnimated, false);
    assert.equal(m.width, 640);
    assert.ok(m.height > 400);
    assert.equal(m.buffer.subarray(1, 4).toString('ascii'), 'PNG');
  }
});

