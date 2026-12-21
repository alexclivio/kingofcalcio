import { and, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { db } from '../db/index';
import { matches, predictions, standings } from '../db/schema';
import { scorePrediction } from '../lib/scoreMatch';
import { syncStandings } from './syncStandings';

interface FDScore {
  fullTime: { home: number | null; away: number | null };
}

interface FDMatch {
  id: number;
  status: string;
  score?: FDScore;
}

interface FDMatchesResponse {
  matches: FDMatch[];
}

function mapStatus(apiStatus: string): 'finished' | 'cancelled' | 'postponed' | 'scheduled' {
  switch (apiStatus) {
    case 'FINISHED':  return 'finished';
    case 'AWARDED':   return 'cancelled';
    case 'CANCELLED': return 'cancelled';
    case 'POSTPONED':
    case 'SUSPENDED': return 'postponed';
    default:          return 'scheduled';
  }
}

export interface ScoreResultsSummary {
  matchesChecked: number;
  matchesUpdated: number;
  predictionsScored: number;
  /** skipped = table already newer than every scored match; failed = will retry next run */
  standings: 'skipped' | 'ok' | 'failed';
  durationMs: number;
}

/**
 * Refresh the league table if any match was scored after the table was last updated.
 * Comparing timestamps (instead of "did this run score anything?") makes it self-healing:
 * if a refresh fails, the table stays older than the scored match, so the next run retries.
 * A failure is logged and reported but does not fail the job: the scores are already saved.
 */
async function refreshStandingsIfStale(): Promise<ScoreResultsSummary['standings']> {
  // Only the latest season: last season's table is never refreshed again, so
  // including it would make the table look stale forever.
  const [{ season }] = await db
    .select({ season: sql<number | null>`max(${matches.season})` })
    .from(matches);
  if (season === null) return 'skipped';

  const [{ lastScoredAt }] = await db
    .select({ lastScoredAt: sql<Date | null>`max(${matches.scoredAt})` })
    .from(matches)
    .where(eq(matches.season, season));
  const [{ tableUpdatedAt }] = await db
    .select({ tableUpdatedAt: sql<Date | null>`min(${standings.updatedAt})` })
    .from(standings)
    .where(eq(standings.season, season));

  if (lastScoredAt === null) return 'skipped';
  if (tableUpdatedAt !== null && new Date(tableUpdatedAt) >= new Date(lastScoredAt)) return 'skipped';

  try {
    await syncStandings();
    return 'ok';
  } catch (err) {
    console.error('[score-results] standings refresh failed', err);
    return 'failed';
  }
}

export async function scoreResults(): Promise<ScoreResultsSummary> {
  const start = Date.now();
  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) throw new Error('FOOTBALL_DATA_TOKEN is not set');

  // Fetch all SA matches in one call (same approach as syncFixtures)
  const response = await fetch('https://api.football-data.org/v4/competitions/SA/matches', {
    headers: { 'X-Auth-Token': token },
  });
  if (!response.ok) throw new Error(`football-data.org responded with ${response.status}`);

  const data = await response.json() as FDMatchesResponse;
  const apiByExtId = new Map<number, FDMatch>(data.matches.map(m => [m.id, m]));

  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);

  // Find all DB matches past kickoff + 2h with either no scored_at, or status/score
  // that might have changed (re-score everything matching the criteria for idempotency)
  const candidateMatches = await db
    .select({
      id: matches.id,
      externalId: matches.externalId,
      status: matches.status,
      homeScore: matches.homeScore,
      awayScore: matches.awayScore,
      scoredAt: matches.scoredAt,
    })
    .from(matches)
    .where(lte(matches.kickoffAt, twoHoursAgo));

  let matchesUpdated = 0;
  let predictionsScored = 0;

  for (const match of candidateMatches) {
    const apiMatch = apiByExtId.get(match.externalId);
    const apiStatus = apiMatch ? mapStatus(apiMatch.status) : match.status;
    const apiHome = apiMatch?.score?.fullTime.home ?? null;
    const apiAway = apiMatch?.score?.fullTime.away ?? null;

    // Determine what we'll write to the matches row
    const newStatus = apiStatus;
    const newHomeScore = (apiStatus === 'finished' && apiHome !== null) ? apiHome : match.homeScore;
    const newAwayScore = (apiStatus === 'finished' && apiAway !== null) ? apiAway : match.awayScore;

    const isCancelled = newStatus === 'cancelled';
    const isFinished  = newStatus === 'finished' && newHomeScore !== null && newAwayScore !== null;

    // Only score/void if it's ready and either not yet scored or scores have changed
    const scoresChanged =
      newHomeScore !== match.homeScore || newAwayScore !== match.awayScore;
    const needsScoring = match.scoredAt === null || scoresChanged;

    if (!needsScoring) continue;
    if (!isFinished && !isCancelled) continue;

    // Update the match row with latest status/scores
    await db
      .update(matches)
      .set({
        status: newStatus,
        homeScore: newHomeScore,
        awayScore: newAwayScore,
        scoredAt: new Date(),
      })
      .where(eq(matches.id, match.id));

    matchesUpdated++;

    if (isCancelled) {
      // Void: set all predictions for this match to 0 points, null result
      await db
        .update(predictions)
        .set({ points: 0, result: sql`NULL`, updatedAt: new Date() })
        .where(eq(predictions.matchId, match.id));
      console.log(`[score-results] voided match id=${match.id} (cancelled)`);
      continue;
    }

    // Score every prediction for this match
    const matchPredictions = await db
      .select({
        id: predictions.id,
        homeGoals: predictions.homeGoals,
        awayGoals: predictions.awayGoals,
        isBanker: predictions.isBanker,
      })
      .from(predictions)
      .where(eq(predictions.matchId, match.id));

    for (const pred of matchPredictions) {
      const { points, result } = scorePrediction(
        pred.homeGoals, pred.awayGoals,
        newHomeScore!, newAwayScore!,
        pred.isBanker,
      );
      await db
        .update(predictions)
        .set({ points, result, updatedAt: new Date() })
        .where(eq(predictions.id, pred.id));
      predictionsScored++;
    }

    console.log(`[score-results] scored match id=${match.id} ${newHomeScore}-${newAwayScore}: ${matchPredictions.length} predictions`);
  }

  const standingsStatus = await refreshStandingsIfStale();

  const summary: ScoreResultsSummary = {
    matchesChecked: candidateMatches.length,
    matchesUpdated,
    predictionsScored,
    standings: standingsStatus,
    durationMs: Date.now() - start,
  };
  console.log('[score-results]', summary);
  return summary;
}
