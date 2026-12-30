import type { GameState, ItemId, ShellType } from './types';

export interface DealerMemory {
  /** Known shell type at chamber index 0 if dealer peeked or inverted */
  knownCurrentShell: ShellType | null;
  /** Future known shells mapped by remaining-chamber length snapshot */
  knownPositions: Map<number, ShellType>;
}

export type DealerMove =
  | { type: 'item'; itemId: ItemId; stealItemId?: ItemId }
  | { type: 'shoot'; target: 'self' | 'opponent' };

export function createDealerMemory(): DealerMemory {
  return {
    knownCurrentShell: null,
    knownPositions: new Map(),
  };
}

/**
 * Smart, fair Dealer AI adapted to the always-swap-turn rule:
 * - Only uses public rack counts + what it legitimately peeked.
 * - Uses handcuffs for extra turns, beer/inverter to convert known blanks, handsaw on known live.
 */
export function decideDealerMove(
  state: GameState,
  memory: DealerMemory,
  _rng: () => number = Math.random
): DealerMove {
  const dealer = state.players[1];
  const human = state.players[0];

  const totalLeft = state.chamber.length;
  let spentLive = 0;
  let spentBlank = 0;
  for (const s of state.spentShells) {
    if (s === 'live') spentLive++;
    else spentBlank++;
  }
  const remLive = Math.max(0, state.rackLiveTotal - spentLive);
  const remBlank = Math.max(0, state.rackBlankTotal - spentBlank);

  let knownNow: ShellType | null = memory.knownCurrentShell;
  if (!knownNow && remLive === 0 && remBlank > 0) knownNow = 'blank';
  if (!knownNow && remBlank === 0 && remLive > 0) knownNow = 'live';
  if (!knownNow && memory.knownPositions.has(totalLeft)) {
    knownNow = memory.knownPositions.get(totalLeft)!;
  }

  const canUseItems = !dealer.jammed;
  const has = (id: ItemId) => canUseItems && dealer.items.includes(id);

  // 1) Heal if injured and cigarettes available
  if (has('cigarettes') && !dealer.wiresCut && dealer.hp < dealer.maxHp) {
    return { type: 'item', itemId: 'cigarettes' };
  }

  // 2) Desperate expired meds if low HP
  if (has('expired_meds') && !dealer.wiresCut && dealer.hp <= 2 && dealer.hp + 2 <= dealer.maxHp) {
    return { type: 'item', itemId: 'expired_meds' };
  }

  // 3) Peek with magnifying glass if current shell is unknown
  if (has('magnifying_glass') && knownNow === null && totalLeft > 1) {
    return { type: 'item', itemId: 'magnifying_glass' };
  }

  // 4) If current shell is known BLANK:
  if (knownNow === 'blank') {
    // Flip blank -> live to punish human!
    if (has('inverter')) {
      return { type: 'item', itemId: 'inverter' };
    }
    // Classic Buckshot rule: shooting SELF with a known BLANK keeps turn for FREE (no need to waste Beer!)
    return { type: 'shoot', target: 'self' };
  }

  // 5) If current shell is known LIVE:
  if (knownNow === 'live') {
    if (has('handsaw') && !state.barrelSawed) {
      return { type: 'item', itemId: 'handsaw' };
    }
    if (has('handcuffs') && !human.cuffed && totalLeft > 1) {
      return { type: 'item', itemId: 'handcuffs' };
    }
    if (has('jammer') && !human.jammed && human.items.length > 0) {
      return { type: 'item', itemId: 'jammer' };
    }
    return { type: 'shoot', target: 'opponent' };
  }

  // 6) Unknown shell — tactical items
  if (has('burner_phone') && totalLeft >= 3) {
    return { type: 'item', itemId: 'burner_phone' };
  }

  if (has('adrenaline')) {
    const priority: ItemId[] = [
      'magnifying_glass',
      'handsaw',
      'cigarettes',
      'handcuffs',
      'beer',
      'inverter',
    ];
    for (const wanted of priority) {
      if (human.items.includes(wanted)) {
        if (wanted === 'cigarettes' && (dealer.hp >= dealer.maxHp || dealer.wiresCut)) {
          continue;
        }
        if (wanted === 'handsaw' && state.barrelSawed) continue;
        if (wanted === 'handcuffs' && human.cuffed) continue;
        return { type: 'item', itemId: 'adrenaline', stealItemId: wanted };
      }
    }
  }

  if (has('handcuffs') && !human.cuffed && totalLeft >= 2) {
    return { type: 'item', itemId: 'handcuffs' };
  }

  if (has('jammer') && !human.jammed && human.items.length >= 2) {
    return { type: 'item', itemId: 'jammer' };
  }

  // 7) Classic Buckshot probability play: shoot SELF if mostly blanks (to keep turn!), otherwise shoot opponent
  const liveProb = totalLeft > 0 ? remLive / totalLeft : 0.5;
  if (liveProb < 0.45 && !state.barrelSawed) {
    return { type: 'shoot', target: 'self' };
  }
  if (has('handsaw') && !state.barrelSawed && liveProb >= 0.65) {
    return { type: 'item', itemId: 'handsaw' };
  }
  return { type: 'shoot', target: 'opponent' };
}
