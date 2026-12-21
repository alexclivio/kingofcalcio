import { and, desc, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Router, type Request, type Response } from 'express';
import { fromNodeHeaders } from 'better-auth/node';
import type { CurrentRoundResponse, MatchDto, OpenRoundResponse, RoundMatchesResponse } from '@footyprophet/shared';
import { auth } from '../auth/index';
import { db } from '../db/index';
import { matches, predictions, teams } from '../db/schema';

const router = Router();

router.get('/rounds/current', async (_req: Request, res: Response) => {
  const [latest] = await db
    .select({ season: matches.season })
    .from(matches)
    .orderBy(desc(matches.season))
    .limit(1);

  if (!latest) {
    res.status(404).json({ error: 'No matches found' });
    return;
  }

  const { season } = latest;

  // Highest round whose earliest kickoff has already passed
  const [currentRound] = await db
    .select({ round: matches.round })
    .from(matches)
    .where(eq(matches.season, season))
    .groupBy(matches.round)
    .having(sql`min(${matches.kickoffAt}) <= now()`)
    .orderBy(desc(matches.round))
    .limit(1);

  const round = currentRound?.round ?? 1;
  const result: CurrentRoundResponse = { season, round };
  res.json(result);
});

router.get('/rounds/open', async (_req: Request, res: Response) => {
  const [latest] = await db
    .select({ season: matches.season })
    .from(matches)
    .orderBy(desc(matches.season))
    .limit(1);

  if (!latest) {
    res.status(404).json({ error: 'No matches found' });
    return;
  }

  const { season } = latest;

  // One query: for every round in this season, get its earliest and latest kickoff.
  // `latest` intentionally excludes postponed/cancelled so one delayed match
  // cannot hold an old round as the default for weeks.
  const roundKickoffs = await db
    .select({
      round: matches.round,
      earliest: sql<Date | null>`min(${matches.kickoffAt})`,
      latest: sql<Date | null>`max(CASE WHEN ${matches.status} NOT IN ('postponed', 'cancelled') THEN ${matches.kickoffAt} END)`,
    })
    .from(matches)
    .where(eq(matches.season, season))
    .groupBy(matches.round)
    .orderBy(desc(matches.round));

  if (roundKickoffs.length === 0) {
    res.status(404).json({ error: 'No rounds found' });
    return;
  }

  const now = new Date();
  const maxRound = roundKickoffs[0].round;

  // Current round: highest round whose earliest kickoff has passed
  const currentRow = roundKickoffs.find(
    r => r.earliest !== null && new Date(r.earliest).getTime() <= now.getTime()
  );
  const currentRound = currentRow?.round ?? 1;

  // Open round: use current round if it still has at least one future non-postponed match;
  // otherwise advance to the next round (capped at the last round of the season).
  // currentRow === undefined means no round has started yet → round 1 is open.
  // latestInCurrent === null means all matches in the current round are postponed/cancelled
  // → treat as fully played and advance.
  const latestInCurrent = currentRow?.latest;
  const hasUpcoming =
    currentRow === undefined ||
    (latestInCurrent !== null &&
      latestInCurrent !== undefined &&
      new Date(latestInCurrent).getTime() > now.getTime());

  const round = hasUpcoming ? currentRound : Math.min(currentRound + 1, maxRound);

  // Find the first kickoff of the open round for the client's grace-period logic
  const openRow = roundKickoffs.find(r => r.round === round);

  const result: OpenRoundResponse = {
    season,
    round,
    currentRound,
    currentRoundLastKickoffAt: currentRow?.latest
      ? new Date(currentRow.latest).toISOString()
      : null,
    openRoundFirstKickoffAt: openRow?.earliest
      ? new Date(openRow.earliest).toISOString()
      : null,
  };
  res.json(result);
});

router.get('/rounds/:season/:round/matches', async (req: Request, res: Response) => {
  const season = parseInt(req.params.season as string, 10);
  const round = parseInt(req.params.round as string, 10);

  if (isNaN(season) || isNaN(round)) {
    res.status(400).json({ error: 'Invalid season or round' });
    return;
  }

  // Optional auth: include predictions if signed in
  const sess = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  const userId = sess?.user.id;

  const homeTeam = alias(teams, 'home_team');
  const awayTeam = alias(teams, 'away_team');

  const rows = await db
    .select({
      id: matches.id,
      round: matches.round,
      kickoffAt: matches.kickoffAt,
      status: matches.status,
      homeScore: matches.homeScore,
      awayScore: matches.awayScore,
      homeTeamId: homeTeam.id,
      homeTeamName: homeTeam.name,
      homeTeamShortName: homeTeam.shortName,
      homeTeamTla: homeTeam.tla,
      homeTeamCrestUrl: homeTeam.crestUrl,
      awayTeamId: awayTeam.id,
      awayTeamName: awayTeam.name,
      awayTeamShortName: awayTeam.shortName,
      awayTeamTla: awayTeam.tla,
      awayTeamCrestUrl: awayTeam.crestUrl,
      predHomeGoals: predictions.homeGoals,
      predAwayGoals: predictions.awayGoals,
      predIsBanker: predictions.isBanker,
      predPoints: predictions.points,
      predResult: predictions.result,
    })
    .from(matches)
    .innerJoin(homeTeam, eq(matches.homeTeamId, homeTeam.id))
    .innerJoin(awayTeam, eq(matches.awayTeamId, awayTeam.id))
    .leftJoin(
      predictions,
      userId
        ? and(eq(predictions.matchId, matches.id), eq(predictions.userId, userId))
        : sql`false`,
    )
    .where(and(eq(matches.season, season), eq(matches.round, round)))
    .orderBy(matches.kickoffAt);

  const now = new Date();

  const result: RoundMatchesResponse = rows.map((row): MatchDto => ({
    id: row.id,
    round: row.round,
    kickoffAt: row.kickoffAt.toISOString(),
    status: row.status,
    homeScore: row.homeScore,
    awayScore: row.awayScore,
    isLocked: now >= new Date(row.kickoffAt),
    homeTeam: {
      id: row.homeTeamId,
      name: row.homeTeamName,
      shortName: row.homeTeamShortName,
      tla: row.homeTeamTla,
      crestUrl: row.homeTeamCrestUrl,
    },
    awayTeam: {
      id: row.awayTeamId,
      name: row.awayTeamName,
      shortName: row.awayTeamShortName,
      tla: row.awayTeamTla,
      crestUrl: row.awayTeamCrestUrl,
    },
    prediction: row.predHomeGoals !== null && row.predAwayGoals !== null
      ? {
          homeGoals: row.predHomeGoals,
          awayGoals: row.predAwayGoals,
          isBanker: row.predIsBanker ?? false,
          points: row.predPoints,
          result: row.predResult,
        }
      : null,
  }));

  res.json(result);
});

export default router;
