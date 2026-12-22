import { describe, it, expect } from 'vitest';
import { trophyTier } from '@footyprophet/shared';
import { assignRanks } from '../assignRanks';

// The season board's cups come from the competition rank alone, so these tests run a
// sorted table through the real ranking, then map each rank to its cup.
type Row = { points: number; exactCount: number; outcomeCount: number };
const row = (points: number, exactCount = 0, outcomeCount = 0): Row => ({ points, exactCount, outcomeCount });
const cups = (rows: Row[]) => assignRanks(rows).map(r => ({ rank: r, cup: trophyTier(r) }));

describe('season board trophies', () => {
  it('no ties: gold, silver, bronze, then plain numbers', () => {
    expect(cups([row(30), row(25), row(20), row(15)])).toEqual([
      { rank: 1, cup: 'gold' },
      { rank: 2, cup: 'silver' },
      { rank: 3, cup: 'bronze' },
      { rank: 4, cup: null },
    ]);
  });

  it('two players tied for 3rd both get bronze; the next player is 5th', () => {
    expect(cups([row(30), row(25), row(20, 4, 6), row(20, 4, 6), row(10)])).toEqual([
      { rank: 1, cup: 'gold' },
      { rank: 2, cup: 'silver' },
      { rank: 3, cup: 'bronze' },
      { rank: 3, cup: 'bronze' },
      { rank: 5, cup: null },
    ]);
  });

  it('two players tied for 1st both get gold; the next is 3rd with bronze, no silver', () => {
    expect(cups([row(30, 5, 8), row(30, 5, 8), row(25), row(20)])).toEqual([
      { rank: 1, cup: 'gold' },
      { rank: 1, cup: 'gold' },
      { rank: 3, cup: 'bronze' },
      { rank: 4, cup: null },
    ]);
  });

  it('equal points split by exact scores are not a tie', () => {
    expect(cups([row(30, 6, 8), row(30, 5, 9), row(25)]).map(c => c.cup)).toEqual(['gold', 'silver', 'bronze']);
  });

  it('three-way tie for 1st: all gold, the next player is 4th with no cup', () => {
    expect(cups([row(9), row(9), row(9), row(3)]).map(c => c.cup)).toEqual(['gold', 'gold', 'gold', null]);
  });
});
