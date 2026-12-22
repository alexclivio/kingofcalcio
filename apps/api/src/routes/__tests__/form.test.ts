import 'dotenv/config';
import { describe, it, expect, vi } from 'vitest';

vi.mock('better-auth/node', () => ({
  fromNodeHeaders: (h: unknown) => h,
  toNodeHandler: () => (_req: unknown, _res: unknown, next?: () => void) => { next?.(); },
}));

vi.mock('../../auth/index', () => ({
  auth: { api: { getSession: vi.fn().mockResolvedValue(null) } },
}));

import request from 'supertest';
import { and, desc, eq } from 'drizzle-orm';
import type { RoundFormResponse } from '@footyprophet/shared';
import { app } from '../../app';
import { db } from '../../db/index';
import { matches } from '../../db/schema';

// Read-only against the live dev DB.
async function latestSeason(): Promise<number | null> {
  const [row] = await db.select({ season: matches.season }).from(matches).orderBy(desc(matches.season)).limit(1);
  return row?.season ?? null;
}

describe('GET /api/rounds/:season/:round/form', () => {
  it('round 1: every team has 5 empty slots', async () => {
    const res = await request(app).get('/api/rounds/2026/1/form');
    expect(res.status).toBe(200);
    const body = res.body as RoundFormResponse;
    expect(body.fromRound).toBe(-4);
    expect(body.teams.length).toBeGreaterThan(0);
    for (const t of body.teams) expect(t.results).toEqual([null, null, null, null, null]);
  });

  it('round 3: three empty slots, then rounds 1 and 2', async () => {
    const res = await request(app).get('/api/rounds/2026/3/form');
    const body = res.body as RoundFormResponse;
    for (const t of body.teams) {
      expect(t.results).toHaveLength(5);
      expect(t.results.slice(0, 3)).toEqual([null, null, null]);
    }
    // Rounds 1 and 2 are finished in the dev data: most teams have both results
    expect(body.teams.some(t => t.results[3] !== null && t.results[4] !== null)).toBe(true);
  });

  it('the round after the open round: every slot empty', async () => {
    const open = await request(app).get('/api/rounds/open');
    const { season, round } = open.body as { season: number; round: number };
    if (round >= 38) { console.warn('Skipping: open round is the last one'); return; }
    const res = await request(app).get(`/api/rounds/${season}/${round + 1}/form`);
    const body = res.body as RoundFormResponse;
    expect(body.teams.length).toBeGreaterThan(0);
    for (const t of body.teams) expect(t.results).toEqual([null, null, null, null, null]);
  });

  it('round 15: 5 slots per team, each matching that team\'s finished match in rounds 10–14', async () => {
    const season = await latestSeason();
    if (season === null) { console.warn('Skipping: no matches in DB'); return; }

    const res = await request(app).get(`/api/rounds/${season}/15/form`);
    expect(res.status).toBe(200);
    const body = res.body as RoundFormResponse;
    expect(body.fromRound).toBe(10);
    expect(body.teams.length).toBeGreaterThan(0);

    for (const t of body.teams) {
      expect(t.results).toHaveLength(5);
      for (const r of t.results) expect([null, 'W', 'D', 'L']).toContain(r);
    }

    // Cross-check one team slot by slot against the DB
    const team = body.teams[0];
    for (let i = 0; i < 5; i++) {
      const round = 10 + i;
      const rows = await db
        .select({ home: matches.homeTeamId, hs: matches.homeScore, as: matches.awayScore, status: matches.status, away: matches.awayTeamId })
        .from(matches)
        .where(and(eq(matches.season, season), eq(matches.round, round)));
      const m = rows.find(r => (r.home === team.teamId || r.away === team.teamId) && r.status === 'finished');
      if (!m || m.hs === null || m.as === null) {
        expect(team.results[i]).toBeNull();
        continue;
      }
      const [mine, theirs] = m.home === team.teamId ? [m.hs, m.as] : [m.as, m.hs];
      expect(team.results[i]).toBe(mine > theirs ? 'W' : mine < theirs ? 'L' : 'D');
    }
  });

  it('rejects invalid season or round with 400', async () => {
    for (const path of ['abc/15', '2026/0', '2026/39', '2026/x', '26/15']) {
      const res = await request(app).get(`/api/rounds/${path}/form`);
      expect(res.status).toBe(400);
    }
  });
});
