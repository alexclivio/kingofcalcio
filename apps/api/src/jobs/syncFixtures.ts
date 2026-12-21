import { sql } from 'drizzle-orm';
import type { MatchStatus } from '@footyprophet/shared';
import { db } from '../db/index';
import { matches, teams } from '../db/schema';
import { syncStandings, type SyncStandingsSummary } from './syncStandings';

interface FDTeam {
  id: number;
  name: string;
  shortName: string;
  tla: string | null;
  crest: string;
}

interface FDMatch {
  id: number;
  matchday: number | null;
  utcDate: string;
  status: string;
  season: { startDate: string };
  homeTeam: FDTeam;
  awayTeam: FDTeam;
  score?: { fullTime: { home: number | null; away: number | null } };
}

interface FDMatchesResponse {
  matches: FDMatch[];
}

function mapStatus(apiStatus: string): MatchStatus {
  switch (apiStatus) {
    case 'FINISHED':
      return 'finished';
    case 'AWARDED':
      return 'cancelled';
    case 'POSTPONED':
    case 'SUSPENDED':
      return 'postponed';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return 'scheduled';
  }
}

export interface SyncFixturesSummary extends SyncStandingsSummary {
  teamsUpserted: number;
  matchesUpserted: number;
  durationMs: number;
}

export async function syncFixtures(): Promise<SyncFixturesSummary> {
  const start = Date.now();
  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) throw new Error('FOOTBALL_DATA_TOKEN is not set');

  const response = await fetch('https://api.football-data.org/v4/competitions/SA/matches', {
    headers: { 'X-Auth-Token': token },
  });
  if (!response.ok) {
    throw new Error(`football-data.org responded with ${response.status}`);
  }

  const data = await response.json() as FDMatchesResponse;
  // Some API entries lack a matchday (e.g. cup-style rounds); skip them
  const apiMatches = data.matches.filter(m => m.matchday !== null);

  if (apiMatches.length === 0) {
    return { teamsUpserted: 0, matchesUpserted: 0, standingsUpserted: 0, standingsSkippedTeams: 0, durationMs: Date.now() - start };
  }

  const season = parseInt(apiMatches[0].season.startDate.slice(0, 4), 10);

  // Collect unique teams — each match embeds homeTeam + awayTeam, so a team appears many times
  const teamMap = new Map<number, typeof teams.$inferInsert>();
  for (const m of apiMatches) {
    for (const team of [m.homeTeam, m.awayTeam]) {
      if (!teamMap.has(team.id)) {
        teamMap.set(team.id, {
          externalId: team.id,
          name: team.name,
          shortName: team.shortName ?? team.name,
          tla: team.tla ?? null,
          crestUrl: team.crest ?? null,
        });
      }
    }
  }

  await db
    .insert(teams)
    .values([...teamMap.values()])
    .onConflictDoUpdate({
      target: teams.externalId,
      set: {
        name: sql`excluded.name`,
        shortName: sql`excluded.short_name`,
        tla: sql`excluded.tla`,
        crestUrl: sql`excluded.crest_url`,
      },
    });

  // Fetch internal DB ids so we can set the FK columns on matches
  const dbTeams = await db.select({ id: teams.id, externalId: teams.externalId }).from(teams);
  const teamIdByExtId = new Map(dbTeams.map(t => [t.externalId, t.id]));

  const matchRows = apiMatches.map(m => {
    const homeTeamId = teamIdByExtId.get(m.homeTeam.id);
    const awayTeamId = teamIdByExtId.get(m.awayTeam.id);
    if (!homeTeamId || !awayTeamId) throw new Error(`Unknown team in match ${m.id}`);
    const isFinished = m.status === 'FINISHED';
    return {
      externalId: m.id,
      season,
      round: m.matchday!,
      homeTeamId,
      awayTeamId,
      kickoffAt: new Date(m.utcDate),
      status: mapStatus(m.status),
      homeScore: isFinished ? (m.score?.fullTime.home ?? null) : null,
      awayScore: isFinished ? (m.score?.fullTime.away ?? null) : null,
    };
  });

  await db
    .insert(matches)
    .values(matchRows)
    .onConflictDoUpdate({
      target: matches.externalId,
      set: {
        // Update fields that can legitimately change between syncs
        kickoffAt: sql`excluded.kickoff_at`,
        status: sql`excluded.status`,
        round: sql`excluded.round`,
        homeScore: sql`excluded.home_score`,
        awayScore: sql`excluded.away_score`,
      },
    });

  // Refresh the league table after teams exist (standings rows reference teams).
  // A failure here fails the whole daily job on purpose, so it shows up in GitHub Actions.
  const standingsSummary = await syncStandings();

  const summary: SyncFixturesSummary = {
    teamsUpserted: teamMap.size,
    matchesUpserted: matchRows.length,
    ...standingsSummary,
    durationMs: Date.now() - start,
  };
  console.log('[sync-fixtures]', summary);
  return summary;
}
