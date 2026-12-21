import 'dotenv/config';
import { beforeAll, afterAll, describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';

// Mocks must be declared before the app is imported so Vitest hoists them
vi.mock('better-auth/node', () => ({
  fromNodeHeaders: (h: unknown) => h,
  toNodeHandler: () => (_req: unknown, _res: unknown, next?: () => void) => { next?.(); },
}));

vi.mock('../../auth/index', () => ({
  auth: {
    api: {
      getSession: vi.fn().mockResolvedValue(null),
    },
  },
}));

import request from 'supertest';
import { and, eq, lte, sql } from 'drizzle-orm';
import { app } from '../../app';
import { db } from '../../db/index';
import { matches, predictions, standings, teams, user } from '../../db/schema';
import { syncStandings } from '../../jobs/syncStandings';

// ── Test state ────────────────────────────────────────────────────────────────

const TEST_SECRET = 'test-job-secret';
const testUserId = `test-${randomUUID()}`;

// Past matches used by tests
let pastMatchExternalId: number | null = null;
let pastMatchDbId: number | null = null;
let testPredictionId: number | null = null;

// Many past matches for the bulk size test
let bulkMatchIds: { id: number; externalId: number; season: number; round: number }[] = [];
let bulkPredictionIds: number[] = [];

// ── Setup / teardown ──────────────────────────────────────────────────────────

beforeAll(async () => {
  process.env.JOB_SECRET = TEST_SECRET;

  // Insert a temporary test user
  await db.insert(user).values({
    id: testUserId,
    name: 'Jobs Test User',
    email: `${testUserId}@test.com`,
    emailVerified: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  // Find a match that kicked off > 3h ago — round 1 of the latest season is safe
  const [latestSeason] = await db
    .select({ season: matches.season })
    .from(matches)
    .orderBy(sql`${matches.season} DESC`)
    .limit(1);

  if (!latestSeason) return;

  const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const [pastMatch] = await db
    .select({ id: matches.id, externalId: matches.externalId, season: matches.season, round: matches.round })
    .from(matches)
    .where(and(
      eq(matches.season, latestSeason.season),
      lte(matches.kickoffAt, threeHoursAgo),
    ))
    .limit(1);

  if (!pastMatch) return;
  pastMatchDbId = pastMatch.id;
  pastMatchExternalId = pastMatch.externalId;

  // Insert a prediction for it (home 1-0 guess)
  const [pred] = await db
    .insert(predictions)
    .values({
      userId: testUserId,
      matchId: pastMatch.id,
      season: pastMatch.season,
      round: pastMatch.round,
      homeGoals: 1,
      awayGoals: 0,
      isBanker: false,
    })
    .returning({ id: predictions.id });

  if (pred) testPredictionId = pred.id;

  // Grab up to 20 more past matches for the bulk test
  const threeHoursAgoBulk = new Date(Date.now() - 3 * 60 * 60 * 1000);
  bulkMatchIds = await db
    .select({ id: matches.id, externalId: matches.externalId, season: matches.season, round: matches.round })
    .from(matches)
    .where(and(
      eq(matches.season, latestSeason.season),
      lte(matches.kickoffAt, threeHoursAgoBulk),
    ))
    .limit(20);

  if (bulkMatchIds.length > 0) {
    const bulkPreds = await db
      .insert(predictions)
      .values(bulkMatchIds.map(m => ({
        userId: testUserId,
        matchId: m.id,
        season: m.season,
        round: m.round,
        homeGoals: 1,
        awayGoals: 1,
        isBanker: false,
      })))
      .onConflictDoNothing()
      .returning({ id: predictions.id });
    bulkPredictionIds = bulkPreds.map(p => p.id);
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  // Cascade delete removes predictions too
  await db.delete(user).where(eq(user.id, testUserId));
  await db.delete(standings).where(eq(standings.season, FAKE_SEASON));
});

// Throwaway season for standings-sync tests, so the real table is never touched
const FAKE_SEASON = 1999;

// ── Helpers ───────────────────────────────────────────────────────────────────

function jobHeaders() {
  return { 'x-job-secret': TEST_SECRET };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('POST /api/jobs/sync-fixtures', () => {
  it('success: small JSON with only number fields', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ matches: [] }),
    }));

    const res = await request(app)
      .post('/api/jobs/sync-fixtures')
      .set(jobHeaders());

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(typeof res.body.teamsUpserted).toBe('number');
    expect(typeof res.body.matchesUpserted).toBe('number');
    expect(typeof res.body.standingsUpserted).toBe('number');
    expect(typeof res.body.durationMs).toBe('number');
    for (const v of Object.values(res.body)) {
      expect(Array.isArray(v)).toBe(false);
    }
    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    expect(bytes).toBeLessThan(500);
  });

  it('error: returns { ok:false, error } under 500 bytes, never HTML', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('simulated network failure'); });

    const res = await request(app)
      .post('/api/jobs/sync-fixtures')
      .set(jobHeaders());

    expect(res.status).toBe(500);
    expect(res.body.ok).toBe(false);
    expect(typeof res.body.error).toBe('string');
    expect(res.body.error.length).toBeLessThanOrEqual(200);
    expect(res.text).not.toMatch(/<html/i);
    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    expect(bytes).toBeLessThan(500);
  });

  it('auth failure: returns { ok:false, error:"unauthorized" } with 401', async () => {
    const res = await request(app)
      .post('/api/jobs/sync-fixtures')
      .set('x-job-secret', 'wrong-secret');

    expect(res.status).toBe(401);
    expect(res.body.ok).toBe(false);
    expect(res.body.error).toBe('unauthorized');
    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    expect(bytes).toBeLessThan(500);
  });
});

describe('POST /api/jobs/score-results', () => {
  it('success with 0 matches: small JSON', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ matches: [] }),
    }));

    const res = await request(app)
      .post('/api/jobs/score-results')
      .set(jobHeaders());

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(typeof res.body.matchesChecked).toBe('number');
    expect(typeof res.body.matchesUpdated).toBe('number');
    expect(typeof res.body.predictionsScored).toBe('number');
    expect(['skipped', 'ok', 'failed']).toContain(res.body.standings);
    expect(typeof res.body.durationMs).toBe('number');
    for (const v of Object.values(res.body)) {
      expect(Array.isArray(v)).toBe(false);
    }
    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    expect(bytes).toBeLessThan(500);
  });

  it('success with many matches and predictions: response still under 500 bytes', async () => {
    if (bulkMatchIds.length === 0) {
      console.warn('Skipping: no bulk past matches found in DB');
      return;
    }

    // Reset bulk matches to unscored
    for (const m of bulkMatchIds) {
      await db
        .update(matches)
        .set({ status: 'scheduled', homeScore: null, awayScore: null, scoredAt: null })
        .where(eq(matches.id, m.id));
    }

    // Mock fetch: return all bulk matches as FINISHED 2-0
    const apiMatches = bulkMatchIds.map(m => ({
      id: m.externalId,
      status: 'FINISHED',
      score: { fullTime: { home: 2, away: 0 } },
    }));
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ matches: apiMatches }),
    }));

    const res = await request(app)
      .post('/api/jobs/score-results')
      .set(jobHeaders());

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.matchesUpdated).toBeGreaterThanOrEqual(bulkMatchIds.length);
    expect(res.body.predictionsScored).toBeGreaterThanOrEqual(bulkPredictionIds.length);

    // No arrays; body stays tiny even with many scored matches/predictions
    for (const v of Object.values(res.body)) {
      expect(Array.isArray(v)).toBe(false);
    }
    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    console.log(`score-results bulk response: ${bytes} bytes, body: ${JSON.stringify(res.body)}`);
    expect(bytes).toBeLessThan(500);
  });

  it('error: returns { ok:false, error } under 500 bytes even when football-data.org returns a large HTML error page', async () => {
    // Simulate football-data.org returning a large HTML 429 page whose JSON parse throws
    const largeHtml = '<!DOCTYPE html><html>' + 'x'.repeat(5000) + '</html>';
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 429,
      json: async () => { throw new SyntaxError(`Unexpected token '<', "${largeHtml.slice(0, 100)}"... is not valid JSON`); },
    }));

    const res = await request(app)
      .post('/api/jobs/score-results')
      .set(jobHeaders());

    expect(res.status).toBe(500);
    expect(res.body.ok).toBe(false);
    expect(typeof res.body.error).toBe('string');
    expect(res.body.error.length).toBeLessThanOrEqual(200);
    expect(res.text).not.toMatch(/<html/i);
    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    expect(bytes).toBeLessThan(500);
  });

  it('auth failure: returns { ok:false, error:"unauthorized" } with 401', async () => {
    const res = await request(app)
      .post('/api/jobs/score-results')
      .set('x-job-secret', 'wrong-secret');

    expect(res.status).toBe(401);
    expect(res.body.ok).toBe(false);
    expect(res.body.error).toBe('unauthorized');
    const bytes = Buffer.byteLength(JSON.stringify(res.body), 'utf8');
    expect(bytes).toBeLessThan(500);
  });
});

describe('POST /api/jobs/score-results — end-to-end', () => {
  it('a match kicked off 3h ago and FINISHED in the API gets its status updated, score stored, and predictions scored in one run', async () => {
    if (!pastMatchDbId || !pastMatchExternalId || !testPredictionId) {
      console.warn('Skipping: no suitable past match found in DB');
      return;
    }

    // Reset the match to unscored/scheduled state so the job has work to do
    await db
      .update(matches)
      .set({ status: 'scheduled', homeScore: null, awayScore: null, scoredAt: null })
      .where(eq(matches.id, pastMatchDbId));

    // Mock fetch to return our match as FINISHED 2-1
    vi.stubGlobal('fetch', async (url: unknown) => {
      if (typeof url === 'string' && url.includes('football-data.org')) {
        return {
          ok: true,
          json: async () => ({
            matches: [{
              id: pastMatchExternalId,
              status: 'FINISHED',
              score: { fullTime: { home: 2, away: 1 } },
            }],
          }),
        };
      }
      // Safety net: fail loudly if any other URL is fetched
      throw new Error(`Unexpected fetch: ${String(url)}`);
    });

    const res = await request(app)
      .post('/api/jobs/score-results')
      .set(jobHeaders());

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.matchesUpdated).toBeGreaterThanOrEqual(1);
    expect(res.body.predictionsScored).toBeGreaterThanOrEqual(1);

    // Verify match row in DB
    const [updatedMatch] = await db
      .select({ status: matches.status, homeScore: matches.homeScore, awayScore: matches.awayScore, scoredAt: matches.scoredAt })
      .from(matches)
      .where(eq(matches.id, pastMatchDbId));

    expect(updatedMatch.status).toBe('finished');
    expect(updatedMatch.homeScore).toBe(2);
    expect(updatedMatch.awayScore).toBe(1);
    expect(updatedMatch.scoredAt).not.toBeNull();

    // Verify prediction was scored: our pick was 1-0, actual 2-1 → correct outcome (home win), 1 pt
    const [scored] = await db
      .select({ points: predictions.points, result: predictions.result })
      .from(predictions)
      .where(eq(predictions.id, testPredictionId));

    expect(scored.points).toBe(1);
    expect(scored.result).toBe('outcome');
  });
});

// ── Standings ─────────────────────────────────────────────────────────────────

type ApiRow = { position: number; teamExtId: number; points: number; won?: number };

function standingsApiBody(season: number, rows: ApiRow[]) {
  return {
    season: { startDate: `${season}-08-01` },
    standings: [{
      type: 'TOTAL',
      table: rows.map(r => ({
        position: r.position,
        team: { id: r.teamExtId },
        playedGames: 10, won: r.won ?? 5, draw: 2, lost: 10 - (r.won ?? 5) - 2,
        points: r.points, goalsFor: 15, goalsAgainst: 10, goalDifference: 5,
      })),
    }],
  };
}

describe('syncStandings', () => {
  it('upserts by (season, team): a second run updates rows instead of duplicating; unknown teams are skipped', async () => {
    const twoTeams = await db.select({ id: teams.id, externalId: teams.externalId }).from(teams).limit(2);
    if (twoTeams.length < 2) {
      console.warn('Skipping: need at least 2 teams in DB');
      return;
    }
    const [t1, t2] = twoTeams;
    const UNKNOWN_EXT_ID = 987654321;

    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => standingsApiBody(FAKE_SEASON, [
        { position: 1, teamExtId: t1.externalId, points: 20 },
        { position: 2, teamExtId: t2.externalId, points: 17 },
        { position: 3, teamExtId: UNKNOWN_EXT_ID, points: 1 },
      ]),
    }));
    const first = await syncStandings();
    expect(first).toEqual({ standingsUpserted: 2, standingsSkippedTeams: 1 });

    // Second run: positions swap and points change
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => standingsApiBody(FAKE_SEASON, [
        { position: 1, teamExtId: t2.externalId, points: 23, won: 7 },
        { position: 2, teamExtId: t1.externalId, points: 21, won: 6 },
      ]),
    }));
    await syncStandings();

    const rows = await db
      .select({ teamId: standings.teamId, position: standings.position, points: standings.points, won: standings.won })
      .from(standings)
      .where(eq(standings.season, FAKE_SEASON))
      .orderBy(standings.position);
    expect(rows).toEqual([
      { teamId: t2.id, position: 1, points: 23, won: 7 },
      { teamId: t1.id, position: 2, points: 21, won: 6 },
    ]);
  });

  it('throws on a non-OK response or an unexpected shape (nothing written)', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 429, json: async () => ({}) }));
    await expect(syncStandings()).rejects.toThrow(/429/);

    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ matches: [] }) }));
    await expect(syncStandings()).rejects.toThrow();
  });
});

describe('POST /api/jobs/score-results — standings refresh', () => {
  // Real table for the latest season, read back so the "API" can return the same rows:
  // the refresh then runs for real without changing any values in the dev DB.
  async function currentTable() {
    const [latest] = await db.select({ season: matches.season }).from(matches).orderBy(sql`${matches.season} DESC`).limit(1);
    if (!latest) return null;
    const rows = await db
      .select({
        position: standings.position, played: standings.played, won: standings.won, drawn: standings.drawn,
        lost: standings.lost, points: standings.points, goalsFor: standings.goalsFor,
        goalsAgainst: standings.goalsAgainst, goalDifference: standings.goalDifference,
        updatedAt: standings.updatedAt, teamExtId: teams.externalId,
      })
      .from(standings)
      .innerJoin(teams, eq(standings.teamId, teams.id))
      .where(eq(standings.season, latest.season))
      .orderBy(standings.position);
    const [{ lastScoredAt }] = await db
      .select({ lastScoredAt: sql<Date | null>`max(${matches.scoredAt})` })
      .from(matches)
      .where(eq(matches.season, latest.season));
    return { season: latest.season, rows, lastScoredAt };
  }

  async function makeTableStale(season: number) {
    await db.update(standings).set({ updatedAt: new Date('2000-01-01T00:00:00Z') }).where(eq(standings.season, season));
  }

  function stubApi(standingsResponse: () => unknown) {
    vi.stubGlobal('fetch', async (url: unknown) => {
      const u = String(url);
      if (u.endsWith('/competitions/SA/matches')) return { ok: true, json: async () => ({ matches: [] }) };
      if (u.endsWith('/competitions/SA/standings')) return standingsResponse();
      throw new Error(`Unexpected fetch: ${u}`);
    });
  }

  it('stale table + standings API down: job still succeeds and reports standings "failed"', async () => {
    const t = await currentTable();
    if (!t || t.rows.length === 0 || t.lastScoredAt === null) {
      console.warn('Skipping: need a synced table and at least one scored match');
      return;
    }
    await makeTableStale(t.season);
    stubApi(() => ({ ok: false, status: 503, json: async () => ({}) }));

    const res = await request(app).post('/api/jobs/score-results').set(jobHeaders());
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.standings).toBe('failed');
  });

  it('stale table: the next run retries and refreshes it ("ok"), values unchanged', async () => {
    const t = await currentTable();
    if (!t || t.rows.length === 0 || t.lastScoredAt === null) {
      console.warn('Skipping: need a synced table and at least one scored match');
      return;
    }
    await makeTableStale(t.season); // still stale from the previous test; set explicitly so this test stands alone
    stubApi(() => ({
      ok: true,
      json: async () => ({
        season: { startDate: `${t.season}-08-01` },
        standings: [{
          type: 'TOTAL',
          table: t.rows.map(r => ({
            position: r.position, team: { id: r.teamExtId }, playedGames: r.played,
            won: r.won, draw: r.drawn, lost: r.lost, points: r.points,
            goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst, goalDifference: r.goalDifference,
          })),
        }],
      }),
    }));

    const res = await request(app).post('/api/jobs/score-results').set(jobHeaders());
    expect(res.status).toBe(200);
    expect(res.body.standings).toBe('ok');

    const after = await currentTable();
    expect(after!.rows.map(({ updatedAt: _u, ...r }) => r)).toEqual(t.rows.map(({ updatedAt: _u, ...r }) => r));
    for (const r of after!.rows) {
      expect(r.updatedAt.getTime()).toBeGreaterThanOrEqual(new Date(t.lastScoredAt).getTime());
    }
  });

  it('fresh table: no standings request is made ("skipped")', async () => {
    const t = await currentTable();
    if (!t || t.rows.length === 0) {
      console.warn('Skipping: need a synced table');
      return;
    }
    stubApi(() => { throw new Error('standings must not be fetched when the table is fresh'); });

    const res = await request(app).post('/api/jobs/score-results').set(jobHeaders());
    expect(res.status).toBe(200);
    expect(res.body.standings).toBe('skipped');
  });
});
