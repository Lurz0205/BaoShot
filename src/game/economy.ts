import fs from 'node:fs';
import path from 'node:path';

export const STARTING_RANK_POINTS = 0;
export const RANK_STAKE_POINTS = 2;

export interface RankTier {
  id: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  code: string;
  name: string;
  shortName: string;
  tagline: string;
  minPoints: number;
  nextPoints: number | null;
  spriteKey: string;
  largeSpriteKey: string;
  emojiName: `px_rank_${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`;
  colorRgb: [number, number, number];
}

export const RANK_TIERS: readonly RankTier[] = [
  {
    id: 1,
    code: 'SAT_RI',
    name: 'Sắt Rỉ',
    shortName: 'SẮT RỈ',
    tagline: 'Mới ngồi vào bàn, đang làm quen tay',
    minPoints: 0,
    nextPoints: 6,
    spriteKey: 'rank_1',
    largeSpriteKey: 'rank_1_lg',
    emojiName: 'px_rank_1',
    colorRgb: [186, 134, 96],
  },
  {
    id: 2,
    code: 'DONG_DEN',
    name: 'Đồng Đen',
    shortName: 'ĐỒNG ĐEN',
    tagline: 'Đã quen nhịp bắn và biết tính đạn',
    minPoints: 6,
    nextPoints: 14,
    spriteKey: 'rank_2',
    largeSpriteKey: 'rank_2_lg',
    emojiName: 'px_rank_2',
    colorRgb: [232, 148, 68],
  },
  {
    id: 3,
    code: 'BAC_LANH',
    name: 'Bạc Lạnh',
    shortName: 'BẠC LẠNH',
    tagline: 'Giữ được bình tĩnh khi cầm súng',
    minPoints: 14,
    nextPoints: 24,
    spriteKey: 'rank_3',
    largeSpriteKey: 'rank_3_lg',
    emojiName: 'px_rank_3',
    colorRgb: [194, 212, 232],
  },
  {
    id: 4,
    code: 'VANG_RONG',
    name: 'Vàng Ròng',
    shortName: 'VÀNG RÒNG',
    tagline: 'Đọc bài tốt và dùng đồ rất khéo',
    minPoints: 24,
    nextPoints: 36,
    spriteKey: 'rank_4',
    largeSpriteKey: 'rank_4_lg',
    emojiName: 'px_rank_4',
    colorRgb: [255, 208, 70],
  },
  {
    id: 5,
    code: 'BACH_KIM',
    name: 'Bạch Kim',
    shortName: 'BẠCH KIM',
    tagline: 'Ít khi đoán sai trong các lượt quyết định',
    minPoints: 36,
    nextPoints: 50,
    spriteKey: 'rank_5',
    largeSpriteKey: 'rank_5_lg',
    emojiName: 'px_rank_5',
    colorRgb: [46, 235, 255],
  },
  {
    id: 6,
    code: 'KIM_CUONG',
    name: 'Kim Cương',
    shortName: 'KIM CƯƠNG',
    tagline: 'Cao thủ dày dạn, rất khó bị gài bẫy',
    minPoints: 50,
    nextPoints: 70,
    spriteKey: 'rank_6',
    largeSpriteKey: 'rank_6_lg',
    emojiName: 'px_rank_6',
    colorRgb: [134, 130, 255],
  },
  {
    id: 7,
    code: 'HAC_AM',
    name: 'Hắc Ám',
    shortName: 'HẮC ÁM',
    tagline: 'Một trong những tay chơi đáng gờm nhất bàn',
    minPoints: 70,
    nextPoints: 100,
    spriteKey: 'rank_7',
    largeSpriteKey: 'rank_7_lg',
    emojiName: 'px_rank_7',
    colorRgb: [255, 58, 86],
  },
  {
    id: 8,
    code: 'CHU_SONG',
    name: 'Chủ Sòng',
    shortName: 'CHỦ SÒNG',
    tagline: 'Người đứng đầu bảng xếp hạng',
    minPoints: 100,
    nextPoints: null,
    spriteKey: 'rank_8',
    largeSpriteKey: 'rank_8_lg',
    emojiName: 'px_rank_8',
    colorRgb: [56, 255, 122],
  },
] as const;

export function getRankTierForPoints(points: number): RankTier {
  const safe = Math.max(0, Math.floor(points));
  let matched = RANK_TIERS[0];
  for (const tier of RANK_TIERS) {
    if (safe >= tier.minPoints) {
      matched = tier;
    }
  }
  return matched;
}

export function getRankTierById(id: number): RankTier {
  return RANK_TIERS[Math.max(0, Math.min(RANK_TIERS.length - 1, Math.round(id) - 1))];
}

export interface PlayerLedgerEntry {
  userId: string;
  name: string;
  /** Ranked Points (RP) — fixed +-2 RP per Ranked match */
  points: number;
  wins: number;
  losses: number;
  matches: number;
  winStreak: number;
  bestStreak: number;
  peakPoints: number;
  /** Custom profile display name chosen by the player */
  profileName?: string;
  /** Selected pixel-art avatar sprite key (avatar_01..avatar_16) */
  avatarSprite?: string;
  /** True once the player has explicitly completed profile setup */
  profileSetup?: boolean;
}

interface EconomyFileSchema {
  version: 2;
  guilds: Record<string, Record<string, PlayerLedgerEntry>>;
}

export interface RankedSettlementResult {
  isRanked: boolean;
  stakePerPlayer: number;
  potTotal: number;
  winnerId: string;
  winnerName: string;
  winnerGain: number;
  winnerBalance: number;
  winnerOldTier: RankTier;
  winnerNewTier: RankTier;
  promoted: boolean;
  loserChanges: Array<{
    userId: string;
    name: string;
    lost: number;
    balance: number;
    oldTier: RankTier;
    newTier: RankTier;
    demoted: boolean;
  }>;
}

/**
 * Lightweight atomic JSON Ranked Ladder store designed for Render Free Tier.
 * Fixed 2 RP stake per Ranked match (Solo/PvP: +2/-2; Multi 3P: +4/-2; Multi 4P: +6/-2).
 */
export class EconomyStore {
  private readonly filePath: string;
  private data: EconomyFileSchema = { version: 2, guilds: {} };

  constructor(filePath?: string) {
    const baseDir = process.env.DATA_DIR?.trim() || path.join(process.cwd(), 'data');
    this.filePath = filePath ?? path.join(baseDir, 'rank_ladder.json');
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
        this.data = { version: 2, guilds: parsed.guilds };
      }
    } catch (err) {
      console.warn('[rank] Failed loading rank ladder file, starting fresh:', err);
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
      console.warn('[rank] Failed persisting rank ladder (continuing in-memory):', err);
    }
  }

  ensurePlayer(guildId: string | undefined, userId: string, name: string): PlayerLedgerEntry {
    const map = this.getGuildMap(guildId);
    let entry = map[userId];
    if (!entry) {
      entry = {
        userId,
        name: name.trim().slice(0, 20) || 'Người Chơi',
        points: STARTING_RANK_POINTS,
        wins: 0,
        losses: 0,
        matches: 0,
        winStreak: 0,
        bestStreak: 0,
        peakPoints: STARTING_RANK_POINTS,
      };
      map[userId] = entry;
      this.save();
    } else if (!entry.profileSetup && name.trim()) {
      const clean = name.trim().slice(0, 20);
      if (entry.name !== clean) {
        entry.name = clean;
        this.save();
      }
    }
    return entry;
  }

  hasProfile(guildId: string | undefined, userId: string): boolean {
    const entry = this.getGuildMap(guildId)[userId];
    return Boolean(entry?.profileSetup && entry.profileName && entry.avatarSprite);
  }

  getProfile(
    guildId: string | undefined,
    userId: string
  ): { name: string; avatarSprite: string; isSetup: boolean } | null {
    const entry = this.getGuildMap(guildId)[userId];
    if (!entry) return null;
    const isSetup = Boolean(entry.profileSetup && entry.profileName && entry.avatarSprite);
    return {
      name: entry.profileName || entry.name,
      avatarSprite: entry.avatarSprite || 'avatar_01',
      isSetup,
    };
  }

  setProfile(
    guildId: string | undefined,
    userId: string,
    profile: { name: string; avatarSprite: string }
  ): PlayerLedgerEntry {
    const cleanName = profile.name.trim().replace(/\s+/g, ' ').slice(0, 18) || 'Người Chơi';
    const entry = this.ensurePlayer(guildId, userId, cleanName);
    entry.profileName = cleanName;
    entry.name = cleanName;
    entry.avatarSprite = profile.avatarSprite;
    entry.profileSetup = true;
    this.save();
    return entry;
  }

  getPlayerPoints(guildId: string | undefined, userId: string, name = 'Người Chơi'): number {
    return this.ensurePlayer(guildId, userId, name).points;
  }

  getPlayerTier(guildId: string | undefined, userId: string, name = 'Người Chơi'): RankTier {
    return getRankTierForPoints(this.getPlayerPoints(guildId, userId, name));
  }

  /**
   * Settles Ranked Points (RP) when a Ranked match finishes.
   * Fixed 2 RP per player:
   * - Solo vs Dealer: Human wins -> +2 RP; Human loses -> -2 RP (min 0).
   * - PvP 1v1: Winner -> +2 RP; Loser -> -2 RP (min 0).
   * - Multi 3-4P: Winner -> +(2 * losers.length) RP; Each loser -> -2 RP (min 0).
   * Non-ranked (casual) matches do NOT alter RP or Rank Tier.
   */
  settleRankedMatch(params: {
    guildId?: string;
    mode: 'dealer' | 'pvp' | 'multi';
    isRanked: boolean;
    winner: { id: string; name: string; isBot: boolean };
    losers: Array<{ id: string; name: string; isBot: boolean }>;
  }): RankedSettlementResult {
    const { guildId, mode, isRanked, winner, losers } = params;
    const stake = isRanked ? RANK_STAKE_POINTS : 0;

    if (!isRanked) {
      const fallbackTier = winner.isBot
        ? RANK_TIERS[7]
        : this.getPlayerTier(guildId, winner.id, winner.name);
      return {
        isRanked: false,
        stakePerPlayer: 0,
        potTotal: 0,
        winnerId: winner.id,
        winnerName: winner.name,
        winnerGain: 0,
        winnerBalance: winner.isBot ? 0 : this.getPlayerPoints(guildId, winner.id, winner.name),
        winnerOldTier: fallbackTier,
        winnerNewTier: fallbackTier,
        promoted: false,
        loserChanges: [],
      };
    }

    const loserChanges: RankedSettlementResult['loserChanges'] = [];

    for (const loser of losers) {
      if (loser.isBot) continue;
      const entry = this.ensurePlayer(guildId, loser.id, loser.name);
      const oldTier = getRankTierForPoints(entry.points);
      const actualLoss = Math.min(entry.points, stake);
      entry.points = Math.max(0, entry.points - stake);
      entry.losses += 1;
      entry.matches += 1;
      entry.winStreak = 0;
      const newTier = getRankTierForPoints(entry.points);
      loserChanges.push({
        userId: loser.id,
        name: entry.name,
        lost: actualLoss,
        balance: entry.points,
        oldTier,
        newTier,
        demoted: newTier.id < oldTier.id,
      });
    }

    const totalOpponents = Math.max(1, losers.length);
    const winnerGain = winner.isBot
      ? 0
      : mode === 'dealer'
        ? stake
        : stake * totalOpponents;
    const potTotal = stake * (1 + totalOpponents);

    let winnerBalance = 0;
    let winnerOldTier: RankTier = RANK_TIERS[7];
    let winnerNewTier: RankTier = RANK_TIERS[7];
    let promoted = false;

    if (!winner.isBot) {
      const winEntry = this.ensurePlayer(guildId, winner.id, winner.name);
      winnerOldTier = getRankTierForPoints(winEntry.points);
      winEntry.points += winnerGain;
      winEntry.wins += 1;
      winEntry.matches += 1;
      winEntry.winStreak += 1;
      if (winEntry.winStreak > winEntry.bestStreak) {
        winEntry.bestStreak = winEntry.winStreak;
      }
      if (winEntry.points > winEntry.peakPoints) {
        winEntry.peakPoints = winEntry.points;
      }
      winnerBalance = winEntry.points;
      winnerNewTier = getRankTierForPoints(winEntry.points);
      promoted = winnerNewTier.id > winnerOldTier.id;
    }

    this.save();

    return {
      isRanked: true,
      stakePerPlayer: stake,
      potTotal,
      winnerId: winner.id,
      winnerName: winner.name,
      winnerGain,
      winnerBalance,
      winnerOldTier,
      winnerNewTier,
      promoted,
      loserChanges,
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
  ): { rank: number; totalPlayers: number; entry?: PlayerLedgerEntry; tier: RankTier } {
    const map = this.getGuildMap(guildId);
    const sorted = Object.values(map).sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.bestStreak - a.bestStreak;
    });
    const idx = sorted.findIndex((e) => e.userId === userId);
    const entry = idx === -1 ? undefined : sorted[idx];
    return {
      rank: idx === -1 ? 0 : idx + 1,
      totalPlayers: sorted.length,
      entry,
      tier: getRankTierForPoints(entry?.points ?? 0),
    };
  }
}
