import { sql } from 'drizzle-orm';
import { db } from '../db/index';
import { standings, teams } from '../db/schema';
import { parseStandingsResponse } from '../lib/parseStandings';

export interface SyncStandingsSummary {
  standingsUpserted: number;
  standingsSkippedTeams: number; // teams in the API table we don't have in `teams` yet
}

/**
 * Fetch the official Serie A table and upsert it into `standings`.
 * Idempotent: rows are keyed by (season, team_id), so running twice leaves the same data.
 * Teams are owned by the fixture sync; a team we don't know yet is skipped (and counted).
 */
export async function syncStandings(): Promise<SyncStandingsSummary> {
  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) throw new Error('FOOTBALL_DATA_TOKEN is not set');

  const response = await fetch('https://api.football-data.org/v4/competitions/SA/standings', {
    headers: { 'X-Auth-Token': token },
  });
  if (!response.ok) {
    throw new Error(`football-data.org standings responded with ${response.status}`);
  }

  const { season, rows } = parseStandingsResponse(await response.json());

  const dbTeams = await db.select({ id: teams.id, externalId: teams.externalId }).from(teams);
  const teamIdByExtId = new Map(dbTeams.map(t => [t.externalId, t.id]));

  const values: (typeof standings.$inferInsert)[] = [];
  let skipped = 0;
  for (const r of rows) {
    const teamId = teamIdByExtId.get(r.externalTeamId);
    if (!teamId) { skipped++; continue; }
    const { externalTeamId: _ext, ...stats } = r;
    values.push({ season, teamId, ...stats, updatedAt: new Date() });
  }

  if (skipped > 0) console.warn(`[sync-standings] skipped ${skipped} unknown team(s)`);
  if (values.length === 0) return { standingsUpserted: 0, standingsSkippedTeams: skipped };

  // One INSERT ... ON CONFLICT statement, so the whole table updates atomically.
  await db
    .insert(standings)
    .values(values)
    .onConflictDoUpdate({
      target: [standings.season, standings.teamId],
      set: {
        position: sql`excluded.position`,
        played: sql`excluded.played`,
        won: sql`excluded.won`,
        drawn: sql`excluded.drawn`,
        lost: sql`excluded.lost`,
        goalsFor: sql`excluded.goals_for`,
        goalsAgainst: sql`excluded.goals_against`,
        goalDifference: sql`excluded.goal_difference`,
        points: sql`excluded.points`,
        updatedAt: sql`excluded.updated_at`,
      },
    });

  const summary = { standingsUpserted: values.length, standingsSkippedTeams: skipped };
  console.log('[sync-standings]', summary);
  return summary;
}
