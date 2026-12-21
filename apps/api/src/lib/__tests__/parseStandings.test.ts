import { describe, it, expect } from 'vitest';
import { parseStandingsResponse } from '../parseStandings';

// Trimmed copy of a real football-data.org v4 /competitions/SA/standings response
function row(position: number, teamId: number, points: number) {
  return {
    position,
    team: { id: teamId, name: `Team ${teamId}`, shortName: `T${teamId}`, tla: 'TTT', crest: 'https://example.test/c.png' },
    playedGames: 16, form: null, won: 13, draw: 3, lost: 0, points,
    goalsFor: 40, goalsAgainst: 15, goalDifference: 25,
  };
}

const valid = {
  season: { id: 2494, startDate: '2026-08-23', endDate: '2027-05-30', currentMatchday: 16 },
  standings: [
    { stage: 'REGULAR_SEASON', type: 'HOME', group: null, table: [row(1, 999, 99)] },
    { stage: 'REGULAR_SEASON', type: 'TOTAL', group: null, table: [row(1, 110, 42), row(2, 108, 37)] },
  ],
};

describe('parseStandingsResponse', () => {
  it('reads the season start year and the TOTAL table, renaming fields', () => {
    const parsed = parseStandingsResponse(valid);
    expect(parsed.season).toBe(2026);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toEqual({
      externalTeamId: 110, position: 1, played: 16, won: 13, drawn: 3, lost: 0,
      goalsFor: 40, goalsAgainst: 15, goalDifference: 25, points: 42,
    });
  });

  it('throws when there is no TOTAL table', () => {
    expect(() => parseStandingsResponse({ ...valid, standings: [valid.standings[0]] })).toThrow(/TOTAL/);
  });

  it('throws on a wrong shape (e.g. a matches response or a missing number)', () => {
    expect(() => parseStandingsResponse({ matches: [] })).toThrow();
    const broken = structuredClone(valid);
    (broken.standings[1].table[0] as Record<string, unknown>).points = 'forty-two';
    expect(() => parseStandingsResponse(broken)).toThrow();
  });
});
