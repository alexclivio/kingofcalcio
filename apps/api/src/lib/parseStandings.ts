import { z } from 'zod';

// football-data.org v4 /competitions/SA/standings, only the fields we use.
// Validated with Zod because this is external data: if the API changes shape
// we want a clear error, not NaN points written to the database.
const standingRowSchema = z.object({
  position: z.number().int(),
  team: z.object({ id: z.number().int() }),
  playedGames: z.number().int(),
  won: z.number().int(),
  draw: z.number().int(),
  lost: z.number().int(),
  points: z.number().int(),
  goalsFor: z.number().int(),
  goalsAgainst: z.number().int(),
  goalDifference: z.number().int(),
});

const standingsResponseSchema = z.object({
  season: z.object({ startDate: z.string().regex(/^\d{4}-/) }),
  standings: z.array(z.object({
    type: z.string(),
    table: z.array(standingRowSchema),
  })),
});

export interface ParsedStandingRow {
  externalTeamId: number;
  position: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
}

/**
 * Pure function: validate the raw API JSON and pick the overall ("TOTAL") table.
 * The API can also return HOME and AWAY tables; we only want TOTAL.
 * Throws if the shape is wrong or there is no TOTAL table.
 */
export function parseStandingsResponse(json: unknown): { season: number; rows: ParsedStandingRow[] } {
  const data = standingsResponseSchema.parse(json);
  const total = data.standings.find(s => s.type === 'TOTAL');
  if (!total) throw new Error('standings response has no TOTAL table');

  return {
    season: parseInt(data.season.startDate.slice(0, 4), 10),
    rows: total.table.map(r => ({
      externalTeamId: r.team.id,
      position: r.position,
      played: r.playedGames,
      won: r.won,
      drawn: r.draw,
      lost: r.lost,
      goalsFor: r.goalsFor,
      goalsAgainst: r.goalsAgainst,
      goalDifference: r.goalDifference,
      points: r.points,
    })),
  };
}
