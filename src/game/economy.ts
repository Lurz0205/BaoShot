import fs from 'node:fs';
import path from 'node:path';

export const STARTING_POINTS = 1000;
export const DAILY_BONUS_POINTS = 500;
export const DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const BAILOUT_POINTS = 300;

export interface PlayerLedgerEntry {
  userId: string;
  name: string;
  points: number;
  wins: number;
  losses: number;
  matches: number;
  winStreak: number;
  bestStreak: number;
  totalProfit: number;
  lastDailyAt: number;
}

interface EconomyFileSchema {
  version: 1;
  guilds: Record<string, Record<string, PlayerLedgerEntry>>;
}

export interface MatchSettlementResult {
  winnerId: string;
  winnerName: string;
  winnerGain: number;
  winnerBalance: number;
  potTotal: number;
  betAmount: number;
  loserDeductions: Array<{ userId: string; name: string; lost: number; balance: number }>;
}

/**
 * Lightweight atomic JSON economy & leaderboard store designed for Render Free Tier.
 * Zero heavy DB needed; persists to DATA_DIR/economy.json (defaults to ./data/economy.json)
 * and degrades gracefully to in-memory if filesystem is read-only.
 */
export class EconomyStore {
  private readonly filePath: string;
  private data: EconomyFileSchema = { version: 1, guilds: {} };

  constructor(filePath?: string) {
    const baseDir = process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data');
    this.filePath = filePath ?? path.join(baseDir, 'economy.json');
    this.load();
  }

  private getGuildMap(guildId?: string): Record<string, PlayerLedgerEntry> {
    const key = guildId || 'global';
    if (!this.data.guilds[key]) {
      this.data.guilds[key] = {};
    }
    return this.data.guilds[key];
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<EconomyFileSchema>;
      if (parsed && typeof parsed.guilds === 'object' && parsed.guilds) {
        this.data = { version: 1, guilds: parsed.guilds };
      }
    } catch (err) {
      console.warn('[economy] Failed loading economy file, starting fresh:', err);
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.warn('[economy] Failed persisting economy file (continuing in-memory):', err);
    }
  }

  ensurePlayer(guildId: string | undefined, userId: string, name: string): PlayerLedgerEntry {
    const map = this.getGuildMap(guildId);
    let entry = map[userId];
    if (!entry) {
      entry = {
        userId,
        name: name.trim().slice(0, 20) || 'Người Chơi',
        points: STARTING_POINTS,
        wins: 0,
        losses: 0,
        matches: 0,
        winStreak: 0,
        bestStreak: 0,
        totalProfit: 0,
        lastDailyAt: 0,
      };
      map[userId] = entry;
      this.save();
    } else if (name.trim()) {
      const clean = name.trim().slice(0, 20);
      if (entry.name !== clean) {
        entry.name = clean;
        this.save();
      }
    }
    return entry;
  }

  getBalance(guildId: string | undefined, userId: string, name = 'Người Chơi'): number {
    return this.ensurePlayer(guildId, userId, name).points;
  }

  canAfford(guildId: string | undefined, userId: string, amount: number, name = 'Người Chơi'): boolean {
    if (amount <= 0) return true;
    return this.ensurePlayer(guildId, userId, name).points >= amount;
  }

  claimDaily(
    guildId: string | undefined,
    userId: string,
    name: string,
    now = Date.now()
  ): {
    ok: boolean;
    added: number;
    balance: number;
    remainingMs?: number;
    isBailout?: boolean;
  } {
    const entry = this.ensurePlayer(guildId, userId, name);
    const elapsed = now - entry.lastDailyAt;
    if (entry.lastDailyAt > 0 && elapsed < DAILY_COOLDOWN_MS) {
      // Allow emergency bailout if completely broke (< 50 pts)
      if (entry.points < 50) {
        entry.points += BAILOUT_POINTS;
        this.save();
        return {
          ok: true,
          added: BAILOUT_POINTS,
          balance: entry.points,
          isBailout: true,
        };
      }
      return {
        ok: false,
        added: 0,
        balance: entry.points,
        remainingMs: DAILY_COOLDOWN_MS - elapsed,
      };
    }

    entry.points += DAILY_BONUS_POINTS;
    entry.lastDailyAt = now;
    this.save();
    return { ok: true, added: DAILY_BONUS_POINTS, balance: entry.points };
  }

  /**
   * Settles points, win/loss stats, and streaks when a match finishes.
   * - If betAmount > 0:
   *   - Solo vs Dealer: Dealer matches 1:1 (human win -> +betAmount net; human lose -> -betAmount).
   *   - PvP / Multi: Each loser loses betAmount; winner gains betAmount * loserCount!
   * - If betAmount === 0:
   *   - Winner earns free rank points (+100 Solo / +150 PvP / +200 Multi) so leaderboard always climbs!
   */
  settleMatch(params: {
    guildId?: string;
    mode: 'dealer' | 'pvp' | 'multi';
    betAmount: number;
    winner: { id: string; name: string; isBot: boolean };
    losers: Array<{ id: string; name: string; isBot: boolean }>;
  }): MatchSettlementResult {
    const { guildId, mode, betAmount, winner, losers } = params;
    const bet = Math.max(0, Math.floor(betAmount));
    const loserDeductions: MatchSettlementResult['loserDeductions'] = [];

    let collectedFromHumans = 0;

    for (const loser of losers) {
      if (loser.isBot) continue;
      const entry = this.ensurePlayer(guildId, loser.id, loser.name);
      const actualLoss = Math.min(entry.points, bet);
      entry.points -= actualLoss;
      entry.losses += 1;
      entry.matches += 1;
      entry.winStreak = 0;
      entry.totalProfit -= actualLoss;
      collectedFromHumans += actualLoss;
      loserDeductions.push({
        userId: loser.id,
        name: entry.name,
        lost: actualLoss,
        balance: entry.points,
      });
    }

    const freeRankReward = mode === 'multi' ? 200 : mode === 'pvp' ? 150 : 100;
    let winnerGain = 0;
    let winnerBalance = 0;
    const potTotal =
      bet > 0 ? bet * (1 + losers.length) : freeRankReward;

    if (!winner.isBot) {
      const winEntry = this.ensurePlayer(guildId, winner.id, winner.name);
      if (bet > 0) {
        // Solo: Dealer matches human's bet 1:1. PvP/Multi: winner collects all losers' stakes!
        winnerGain = mode === 'dealer' ? bet : collectedFromHumans;
      } else {
        winnerGain = freeRankReward;
      }
      winEntry.points += winnerGain;
      winEntry.wins += 1;
      winEntry.matches += 1;
      winEntry.winStreak += 1;
      if (winEntry.winStreak > winEntry.bestStreak) {
        winEntry.bestStreak = winEntry.winStreak;
      }
      winEntry.totalProfit += winnerGain;
      winnerBalance = winEntry.points;
    }

    this.save();

    return {
      winnerId: winner.id,
      winnerName: winner.name,
      winnerGain,
      winnerBalance,
      potTotal,
      betAmount: bet,
      loserDeductions,
    };
  }

  getTopLeaderboard(guildId: string | undefined, limit = 10): PlayerLedgerEntry[] {
    const map = this.getGuildMap(guildId);
    return Object.values(map)
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.wins !== a.wins) return b.wins - a.wins;
        return b.bestStreak - a.bestStreak;
      })
      .slice(0, limit);
  }

  getPlayerRank(
    guildId: string | undefined,
    userId: string
  ): { rank: number; totalPlayers: number; entry?: PlayerLedgerEntry } {
    const map = this.getGuildMap(guildId);
    const sorted = Object.values(map).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.bestStreak - a.bestStreak;
    });
    const idx = sorted.findIndex((e) => e.userId === userId);
    return {
      rank: idx === -1 ? 0 : idx + 1,
      totalPlayers: sorted.length,
      entry: idx === -1 ? undefined : sorted[idx],
    };
  }
}
