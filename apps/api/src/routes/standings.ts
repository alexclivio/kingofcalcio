import { asc, desc, eq, and } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { StandingRow, StandingsResponse } from '@footyprophet/shared';
import { db } from '../db/index';
import { matches, standings, teams } from '../db/schema';
import { computeForm } from '../lib/computeForm';

const router = Router();

// `season` is optional: when absent we use the latest season we have fixtures for.
const querySchema = z.object({
  season: z.string().regex(/^\d{4}$/, 'season must be a 4-digit year').optional(),
});

// Public: the Serie A table plus each team's last-5 form.
router.get('/standings', async (req: Request, res: Response) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid season' });
    return;
  }

  let season: number;
  if (parsed.data.season) {
    season = parseInt(parsed.data.season, 10);
  } else {
    const [latest] = await db
      .select({ season: matches.season })
      .from(matches)
      .orderBy(desc(matches.season))
      .limit(1);
    if (!latest) {
      res.status(404).json({ error: 'No matches found' });
      return;
    }
    season = latest.season;
  }

  const tableRows = await db
    .select({
      position: standings.position,
      played: standings.played,
      won: standings.won,
      drawn: standings.drawn,
      lost: standings.lost,
      goalsFor: standings.goalsFor,
      goalsAgainst: standings.goalsAgainst,
      goalDifference: standings.goalDifference,
      points: standings.points,
      updatedAt: standings.updatedAt,
      teamId: teams.id,
      teamName: teams.name,
      teamShortName: teams.shortName,
      teamTla: teams.tla,
      teamCrestUrl: teams.crestUrl,
    })
    .from(standings)
    .innerJoin(teams, eq(standings.teamId, teams.id))
    .where(eq(standings.season, season))
    .orderBy(asc(standings.position));

  // Form comes from our own finished matches (football-data.org's `form` field is null on v4).
  const finishedMatches = await db
    .select({
      homeTeamId: matches.homeTeamId,
      awayTeamId: matches.awayTeamId,
      homeScore: matches.homeScore,
      awayScore: matches.awayScore,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
    })
    .from(matches)
    .where(and(eq(matches.season, season), eq(matches.status, 'finished')));

  const form = computeForm(finishedMatches, tableRows.map(r => r.teamId));

  // All rows are written in one statement, so they share an updated_at; take the oldest to be safe.
  const updatedAt = tableRows.length === 0
    ? null
    : new Date(Math.min(...tableRows.map(r => r.updatedAt.getTime()))).toISOString();

  const result: StandingsResponse = {
    season,
    updatedAt,
    rows: tableRows.map((r): StandingRow => ({
      position: r.position,
      team: {
        id: r.teamId,
        name: r.teamName,
        shortName: r.teamShortName,
        tla: r.teamTla,
        crestUrl: r.teamCrestUrl,
      },
      played: r.played,
      won: r.won,
      drawn: r.drawn,
      lost: r.lost,
      goalsFor: r.goalsFor,
      goalsAgainst: r.goalsAgainst,
      goalDifference: r.goalDifference,
      points: r.points,
      form: form.get(r.teamId) ?? [],
    })),
  };
  res.json(result);
});

export default router;
