import { describe, it, expect } from 'vitest';
import { computeRoundForm, type FormMatch } from '../computeForm';

const A = 1;
const B = 2;
const C = 3;

// Kickoff follows the round (one week apart) unless a test overrides it
function match(
  round: number, home: number, away: number, hs: number | null, as: number | null,
  status = 'finished', kickoffAt = new Date(Date.UTC(2026, 7, 23 + round * 7)),
): FormMatch {
  return { round, homeTeamId: home, awayTeamId: away, homeScore: hs, awayScore: as, status, kickoffAt };
}

describe('computeRoundForm', () => {
  it('round 15 uses rounds 10–14 only, one slot per round, oldest first', () => {
    const ms = [
      match(9, A, B, 5, 0),   // before the window: ignored
      match(10, A, B, 1, 0),  // W
      match(11, B, A, 2, 2),  // D
      match(12, A, C, 0, 1),  // L
      match(13, C, A, 0, 3),  // W
      match(14, A, B, 2, 1),  // W
      match(15, A, B, 0, 4),  // the round being viewed: ignored
      match(16, A, C, 0, 4, 'scheduled'), // future: ignored
    ];
    const form = computeRoundForm(ms, [A, B, C], 15)!;
    expect(form.get(A)).toEqual(['W', 'D', 'L', 'W', 'W']);
    expect(form.get(B)).toEqual(['L', 'D', null, null, 'L']); // B didn't play in rounds 12–13
    expect(form.get(C)).toEqual([null, null, 'W', 'L', null]);
  });

  it('rounds 1–5 return null (not enough previous rounds; the UI shows "–")', () => {
    const ms = [match(1, A, B, 1, 0), match(2, A, B, 1, 0)];
    for (const round of [1, 2, 3, 4, 5]) {
      expect(computeRoundForm(ms, [A, B], round)).toBeNull();
    }
  });

  it('round 6 is the first with form, covering rounds 1–5', () => {
    const form = computeRoundForm([match(1, A, B, 1, 0), match(5, B, A, 1, 0)], [A], 6)!;
    expect(form.get(A)).toEqual(['W', null, null, null, 'L']);
  });

  it('a postponed match not yet played is skipped: its round slot stays empty', () => {
    const ms = [
      match(10, A, B, 1, 0),
      match(11, A, B, null, null, 'postponed'),
      match(12, A, B, 1, 1),
      match(13, A, B, 0, 2),
      match(14, A, B, 3, 0),
    ];
    expect(computeRoundForm(ms, [A], 15)!.get(A)).toEqual(['W', null, 'D', 'L', 'W']);
  });

  it('a postponed match played late counts in its own round, not when it was played', () => {
    // Round-11 match actually played after round 14's
    const late = match(11, A, B, 0, 1, 'finished', new Date(Date.UTC(2026, 11, 30)));
    const ms = [match(10, A, B, 1, 0), late, match(12, A, B, 1, 1), match(13, A, B, 2, 2), match(14, A, B, 3, 0)];
    expect(computeRoundForm(ms, [A], 15)!.get(A)).toEqual(['W', 'L', 'D', 'D', 'W']);
  });

  it('cancelled/awarded matches and missing scores do not count', () => {
    const ms = [
      match(10, A, B, 3, 0, 'cancelled'),
      match(11, A, B, null, 1, 'finished'),
      match(12, A, B, 2, 0),
    ];
    expect(computeRoundForm(ms, [A], 15)!.get(A)).toEqual([null, null, 'W', null, null]);
  });

  it('every requested team gets 5 slots, even with no matches; others are ignored', () => {
    const form = computeRoundForm([match(14, A, B, 1, 0)], [C], 15)!;
    expect(form.get(C)).toEqual([null, null, null, null, null]);
    expect(form.has(A)).toBe(false);
  });
});
