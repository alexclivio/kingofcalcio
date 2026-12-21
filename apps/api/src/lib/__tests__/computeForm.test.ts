import { describe, it, expect } from 'vitest';
import { computeForm, type FormMatch } from '../computeForm';

const A = 1;
const B = 2;
const C = 3;

let day = 0;
function match(home: number, away: number, hs: number | null, as: number | null, status = 'finished'): FormMatch {
  day += 1;
  return {
    homeTeamId: home,
    awayTeamId: away,
    homeScore: hs,
    awayScore: as,
    status,
    kickoffAt: new Date(Date.UTC(2026, 8, day)),
  };
}

describe('computeForm', () => {
  it('scores W/D/L from each side of the match', () => {
    const form = computeForm([match(A, B, 2, 1), match(B, A, 0, 0), match(B, A, 3, 0)], [A, B]);
    expect(form.get(A)).toEqual(['W', 'D', 'L']);
    expect(form.get(B)).toEqual(['L', 'D', 'W']);
  });

  it('keeps only the last 5, oldest first (most recent on the right)', () => {
    const ms = [
      match(A, B, 0, 1), // L (dropped, oldest)
      match(A, B, 1, 1), // D
      match(A, B, 2, 0), // W
      match(A, B, 2, 0), // W
      match(A, B, 0, 3), // L
      match(A, B, 4, 4), // D (most recent)
    ];
    expect(computeForm(ms, [A]).get(A)).toEqual(['D', 'W', 'W', 'L', 'D']);
  });

  it('sorts by kickoff, not by input order', () => {
    const older = match(A, B, 1, 0); // W
    const newer = match(A, B, 0, 1); // L
    expect(computeForm([newer, older], [A]).get(A)).toEqual(['W', 'L']);
  });

  it('ignores matches that are not finished or have no score', () => {
    const ms = [
      match(A, B, 1, 0),
      match(A, B, null, null, 'scheduled'),
      match(A, B, null, null, 'postponed'),
      match(A, B, 3, 0, 'cancelled'), // awarded/cancelled are void
      match(A, B, null, 1, 'finished'),
    ];
    expect(computeForm(ms, [A]).get(A)).toEqual(['W']);
  });

  it('returns an empty array for a team with no finished matches', () => {
    const form = computeForm([match(A, B, 1, 0)], [A, B, C]);
    expect(form.get(C)).toEqual([]);
  });

  it('returns fewer than 5 results early in the season', () => {
    expect(computeForm([match(A, B, 1, 0), match(C, A, 1, 1)], [A]).get(A)).toEqual(['W', 'D']);
  });

  it('ignores teams not asked for', () => {
    const form = computeForm([match(A, B, 1, 0)], [A]);
    expect(form.has(B)).toBe(false);
  });
});
