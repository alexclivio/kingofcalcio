import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { RoundFormResponse } from '@footyprophet/shared';
import { FORM_ROUNDS } from '@footyprophet/shared';
import { db } from '../db/index';
import { matches } from '../db/schema';
import { computeRoundForm } from '../lib/computeForm';
import { getOpenRound } from '../lib/openRound';

const router = Router();

const paramsSchema = z.object({
  season: z.string().regex(/^\d{4}$/).transform(Number),
  round: z.string().regex(/^\d{1,2}$/).transform(Number).pipe(z.number().int().min(1).max(38)),
});

// Public: every team's form going into round N: 5 slots for rounds N-5 … N-1, always.
router.get('/rounds/:season/:round/form', async (req: Request, res: Response) => {
  const parsed = paramsSchema.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid season or round' });
    return;
  }
  const { season, round } = parsed.data;

  const fromRound = round - FORM_ROUNDS; // below 1 for rounds 1–5: those slots stay empty
  const openRound = await getOpenRound(season);

  // Every team in the season gets an entry, even one with no result in the window.
  const teamRows = await db
    .selectDistinct({ teamId: sql<number>`t.team_id` })
    .from(sql`(
      SELECT ${matches.homeTeamId} AS team_id FROM ${matches} WHERE ${matches.season} = ${season}
      UNION
      SELECT ${matches.awayTeamId} FROM ${matches} WHERE ${matches.season} = ${season}
    ) AS t`);

  const windowMatches = await db
    .select({
      round: matches.round,
      homeTeamId: matches.homeTeamId,
      awayTeamId: matches.awayTeamId,
      homeScore: matches.homeScore,
      awayScore: matches.awayScore,
      status: matches.status,
      kickoffAt: matches.kickoffAt,
    })
    .from(matches)
    .where(and(
      eq(matches.season, season),
      gte(matches.round, fromRound),
      lt(matches.round, round),
      eq(matches.status, 'finished'),
    ));

  const teamIds = teamRows.map(t => Number(t.teamId));
  const form = computeRoundForm(windowMatches, teamIds, round, openRound);

  const result: RoundFormResponse = {
    season,
    round,
    fromRound,
    teams: teamIds.map(teamId => ({ teamId, results: form.get(teamId)! })),
  };
  res.json(result);
});

export default router;
