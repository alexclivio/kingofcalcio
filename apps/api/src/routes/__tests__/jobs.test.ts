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
import { matches, predictions, user } from '../../db/schema';

// ── Test state ────────────────────────────────────────────────────────────────

const TEST_SECRET = 'test-job-secret';
const testUserId = `test-${randomUUID()}`;

// A past match (kickoffAt > 2h ago) used for the score-results test
let pastMatchExternalId: number | null = null;
let pastMatchDbId: number | null = null;
let testPredictionId: number | null = null;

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
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  // Cascade delete removes predictions too
  await db.delete(user).where(eq(user.id, testUserId));
});

// ── Helpers ───────────────────────────────────────────────────────────────────

function jobHeaders() {
  return { 'x-job-secret': TEST_SECRET };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('POST /api/jobs/sync-fixtures response shape', () => {
  it('returns small JSON with no array fields', async () => {
    // Mock fetch so the test doesn't hit the real football-data.org API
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
    expect(typeof res.body.durationMs).toBe('number');
    // No arrays in the response
    for (const v of Object.values(res.body)) {
      expect(Array.isArray(v)).toBe(false);
    }
    expect(JSON.stringify(res.body).length).toBeLessThan(500);
  });
});

describe('POST /api/jobs/score-results response shape', () => {
  it('returns small JSON with no array fields', async () => {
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
    expect(typeof res.body.durationMs).toBe('number');
    for (const v of Object.values(res.body)) {
      expect(Array.isArray(v)).toBe(false);
    }
    expect(JSON.stringify(res.body).length).toBeLessThan(500);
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
