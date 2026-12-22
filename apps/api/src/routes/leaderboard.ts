import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Router, type Request, type Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import type { LeaderboardEntry, LeaderboardMeta, LeaderboardResponse } from '@footyprophet/shared';
import { auth } from '../auth/index';
import { db } from '../db/index';
import { matches, predictions, teams, user } from '../db/schema';
import { assignRanks } from '../lib/assignRanks';

const router = Router();

// Build ordered leaderboard rows from the DB, then find the signed-in user's row.
async function buildLeaderboard(
  userId: string | undefined,
  filter: { season: number; round?: number },
): Promise<{ rows: LeaderboardEntry[]; ownRow: LeaderboardEntry | null; totalPlayers: number }> {
  const whereClause = filter.round !== undefined
    ? and(
        eq(predictions.season, filter.season),
        eq(predictions.round, filter.round),
      )
    : and(
        eq(predictions.season, filter.season),
      );

  // Aggregate: sum points, count exact, count outcome per user
  const aggregated = await db
    .select({
      userId: predictions.userId,
      username: user.username,
      kitPattern:   user.kitPattern,
      kitPrimary:   user.kitPrimary,
      kitSecondary: user.kitSecondary,
      kitText:      user.kitText,
      points:       sql<number>`COALESCE(SUM(${predictions.points}), 0)`,
      exactCount:   sql<number>`COUNT(CASE WHEN ${predictions.result} = 'exact' THEN 1 END)`,
      outcomeCount: sql<number>`COUNT(CASE WHEN ${predictions.result} = 'outcome' THEN 1 END)`,
    })
    .from(predictions)
    .innerJoin(user, eq(predictions.userId, user.id))
    .where(whereClause)
    .groupBy(predictions.userId, user.username, user.kitPattern, user.kitPrimary, user.kitSecondary, user.kitText)
    .orderBy(
      desc(sql`COALESCE(SUM(${predictions.points}), 0)`),
      desc(sql`COUNT(CASE WHEN ${predictions.result} = 'exact' THEN 1 END)`),
      desc(sql`COUNT(CASE WHEN ${predictions.result} = 'outcome' THEN 1 END)`),
      asc(user.username),
    );

  const totalPlayers = aggregated.length;

  const ranks = assignRanks(aggregated.map(r => ({
    points: Number(r.points),
    exactCount: Number(r.exactCount),
    outcomeCount: Number(r.outcomeCount),
  })));

  const allEntries: LeaderboardEntry[] = aggregated.map((r, i) => ({
    rank: ranks[i],
    userId: r.userId,
    username: r.username ?? r.userId,
    points: Number(r.points),
    exactCount: Number(r.exactCount),
    outcomeCount: Number(r.outcomeCount),
    isOwnRow: r.userId === userId,
    kitPattern:   r.kitPattern,
    kitPrimary:   r.kitPrimary,
    kitSecondary: r.kitSecondary,
    kitText:      r.kitText,
  }));

  // Top 25 rows shown, extended to include everyone tied at the 25th position.
  // e.g. if positions 24–26 all share rank 25, all three are included.
  const TOP_N = 25;
  const topSlice = allEntries.slice(0, TOP_N);
  const boundaryRank = topSlice.length > 0 ? topSlice[topSlice.length - 1].rank : 0;
  const rows = boundaryRank > 0 ? allEntries.filter(e => e.rank <= boundaryRank) : [];
  const ownEntry = userId ? allEntries.find(e => e.isOwnRow) ?? null : null;

  return { rows, ownRow: ownEntry, totalPlayers };
}

router.get('/leaderboard/season', async (req: Request, res: Response) => {
  const sess = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  const userId = sess?.user.id;

  const seasonParam = req.query.season;
  if (!seasonParam) {
    res.status(400).json({ error: 'season is required' });
    return;
  }
  const season = parseInt(seasonParam as string, 10);
  if (isNaN(season)) {
    res.status(400).json({ error: 'Invalid season' });
    return;
  }

  const { rows, ownRow, totalPlayers } = await buildLeaderboard(userId, { season });

  const [completedResult] = await db
    .select({ completed: sql<number>`COUNT(DISTINCT ${matches.round})` })
    .from(matches)
    .where(and(eq(matches.season, season), eq(matches.status, 'finished')));

  let bestRound: LeaderboardMeta['bestRound'];
  if (userId) {
    const [bestRoundRow] = await db
      .select({
        round: predictions.round,
        points: sql<number>`SUM(${predictions.points})`,
      })
      .from(predictions)
      .where(and(
        eq(predictions.userId, userId),
        eq(predictions.season, season),
        isNotNull(predictions.points),
      ))
      .groupBy(predictions.round)
      .orderBy(desc(sql`SUM(${predictions.points})`))
      .limit(1);
    bestRound = bestRoundRow
      ? { round: bestRoundRow.round, points: Number(bestRoundRow.points) }
      : null;
  }

  const meta: LeaderboardMeta = {
    season,
    totalPlayers,
    completedRounds: Number(completedResult?.completed ?? 0),
    bestRound,
  };
  const result: LeaderboardResponse = { rows, ownRow, meta };
  res.json(result);
});

router.get('/leaderboard/round', async (req: Request, res: Response) => {
  const sess = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  const userId = sess?.user.id;

  const seasonParam = req.query.season;
  const roundParam  = req.query.round;
  if (!seasonParam || !roundParam) {
    res.status(400).json({ error: 'season and round are required' });
    return;
  }
  const season = parseInt(seasonParam as string, 10);
  const round  = parseInt(roundParam  as string, 10);
  if (isNaN(season) || isNaN(round)) {
    res.status(400).json({ error: 'Invalid season or round' });
    return;
  }

  const [playedResult] = await db
    .select({ played: sql<number>`COUNT(*)` })
    .from(matches)
    .where(and(eq(matches.season, season), eq(matches.round, round), eq(matches.status, 'finished')));

  const [totalResult] = await db
    .select({ total: sql<number>`COUNT(*)` })
    .from(matches)
    .where(and(eq(matches.season, season), eq(matches.round, round)));

  const { rows, ownRow, totalPlayers } = await buildLeaderboard(userId, { season, round });

  let bankerMatch: LeaderboardMeta['bankerMatch'];
  if (userId) {
    const homeTeam = alias(teams, 'home_team');
    const awayTeam = alias(teams, 'away_team');
    const [bankerRow] = await db
      .select({
        homeTeam: homeTeam.name,
        awayTeam: awayTeam.name,
        kickoffAt: matches.kickoffAt,
        isLocked: sql<boolean>`${matches.kickoffAt} <= now()`,
      })
      .from(predictions)
      .innerJoin(matches, eq(predictions.matchId, matches.id))
      .innerJoin(homeTeam, eq(matches.homeTeamId, homeTeam.id))
      .innerJoin(awayTeam, eq(matches.awayTeamId, awayTeam.id))
      .where(and(
        eq(predictions.userId, userId),
        eq(predictions.season, season),
        eq(predictions.round, round),
        eq(predictions.isBanker, true),
      ))
      .limit(1);
    bankerMatch = bankerRow
      ? {
          homeTeam: bankerRow.homeTeam,
          awayTeam: bankerRow.awayTeam,
          kickoffAt: bankerRow.kickoffAt.toISOString(),
          isLocked: Boolean(bankerRow.isLocked),
        }
      : null;
  }

  const meta: LeaderboardMeta = {
    season,
    round,
    totalPlayers,
    playedMatches: Number(playedResult?.played ?? 0),
    totalMatches:  Number(totalResult?.total  ?? 0),
    bankerMatch,
  };
  const result: LeaderboardResponse = { rows, ownRow, meta };
  res.json(result);
});

export default router;
