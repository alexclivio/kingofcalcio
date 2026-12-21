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
import type { StandingRow, StandingsResponse } from '@footyprophet/shared';
import { app } from '../../app';

// Read-only against the live dev DB: requires `npm run sync:fixtures` to have run once.
describe('GET /api/standings', () => {
  it('defaults to the latest season and returns the table sorted by position', async () => {
    const res = await request(app).get('/api/standings');
    expect(res.status).toBe(200);
    const body = res.body as StandingsResponse;
    expect(typeof body.season).toBe('number');

    if (body.rows.length === 0) {
      console.warn('Skipping row checks: no standings in DB yet (run sync:fixtures)');
      expect(body.updatedAt).toBeNull();
      return;
    }

    expect(typeof body.updatedAt).toBe('string');
    const positions = body.rows.map(r => r.position);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('each row has the full shape, consistent numbers and at most 5 form results', async () => {
    const res = await request(app).get('/api/standings');
    const rows = (res.body as StandingsResponse).rows as StandingRow[];
    for (const r of rows) {
      expect(typeof r.team.id).toBe('number');
      expect(typeof r.team.name).toBe('string');
      expect(typeof r.team.shortName).toBe('string');
      expect('tla' in r.team).toBe(true);
      expect('crestUrl' in r.team).toBe(true);
      expect(r.won + r.drawn + r.lost).toBe(r.played);
      expect(r.goalsFor - r.goalsAgainst).toBe(r.goalDifference);
      expect(r.form.length).toBeLessThanOrEqual(5);
      for (const f of r.form) expect(['W', 'D', 'L']).toContain(f);
    }
  });

  it('accepts an explicit season and returns empty rows for a season we have no table for', async () => {
    const res = await request(app).get('/api/standings?season=1990');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ season: 1990, updatedAt: null, rows: [] });
  });

  it('rejects an invalid season with 400', async () => {
    for (const bad of ['abc', '26', '2026.5', '-2026']) {
      const res = await request(app).get(`/api/standings?season=${bad}`);
      expect(res.status).toBe(400);
    }
  });
});
