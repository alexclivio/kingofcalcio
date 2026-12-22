import { describe, expect, it } from 'vitest';
import { createRequestGuard, matchesForRound, neighbourRounds } from '../roundRequests';

// Simulates the fixtures page: responses are stored under the round they belong to, and the
// page shows matchesForRound(cache, selectedRound).
function page() {
  const guard = createRequestGuard();
  let cache: Record<number, string> = {};
  let selected = 16;
  return {
    select(r: number) { selected = r; },
    request(r: number) {
      const ticket = guard.start(r);
      return (data: string) => {             // call to deliver this request's response
        if (guard.isLatest(r, ticket)) cache = { ...cache, [r]: data };
        guard.finish(r, ticket);
      };
    },
    shown: () => matchesForRound(cache, selected),
    guard,
  };
}

describe('fast round switching', () => {
  it('an older round\'s held-back response never shows under the new round\'s title', () => {
    const p = page();
    const deliver16 = p.request(16);      // round 16 requested, response held back
    p.select(17); const deliver17 = p.request(17);
    p.select(18); const deliver18 = p.request(18);
    expect(p.shown()).toBeUndefined();    // round 18 not loaded yet: skeleton, not round 16
    deliver18('round 18 matches');
    expect(p.shown()).toBe('round 18 matches');
    deliver16('round 16 matches');        // the held-back response finally arrives
    deliver17('round 17 matches');
    expect(p.shown()).toBe('round 18 matches');
    p.select(16);                          // ...and is still right when you go back to 16
    expect(p.shown()).toBe('round 16 matches');
  });

  it('a superseded request for the same round is ignored (newer data wins)', () => {
    const p = page();
    const first = p.request(16);
    const second = p.request(16);          // e.g. revalidating after sign-in
    second('fresh');
    first('stale');                        // arrives last but is older
    expect(p.shown()).toBe('fresh');
  });

  it('tracks in-flight rounds so a prefetch is not sent twice', () => {
    const p = page();
    const deliver = p.request(17);
    expect(p.guard.isPending(17)).toBe(true);
    deliver('x');
    expect(p.guard.isPending(17)).toBe(false);
  });
});

describe('neighbourRounds', () => {
  it('prefetches the previous and next round, within 1…38', () => {
    expect(neighbourRounds(16, 38)).toEqual([15, 17]);
    expect(neighbourRounds(1, 38)).toEqual([2]);
    expect(neighbourRounds(38, 38)).toEqual([37]);
  });
});
