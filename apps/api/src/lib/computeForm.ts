import type { FormResult } from '@footyprophet/shared';

export interface FormMatch {
  homeTeamId: number;
  awayTeamId: number;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  kickoffAt: Date;
}

const FORM_LENGTH = 5;

/**
 * Pure function: each team's last 5 finished matches as W/D/L, oldest first,
 * so the most recent result is on the right.
 *
 * Only `finished` matches with both scores count. Cancelled/awarded matches are
 * void in our game, so they don't count toward form either.
 * Every id in `teamIds` gets an entry; a team with fewer than 5 games gets a shorter array.
 */
export function computeForm(matches: FormMatch[], teamIds: number[]): Map<number, FormResult[]> {
  const finished = matches
    .filter(m => m.status === 'finished' && m.homeScore !== null && m.awayScore !== null)
    .sort((a, b) => a.kickoffAt.getTime() - b.kickoffAt.getTime());

  const form = new Map<number, FormResult[]>(teamIds.map(id => [id, []]));

  for (const m of finished) {
    const home = m.homeScore!;
    const away = m.awayScore!;
    const homeResult: FormResult = home > away ? 'W' : home < away ? 'L' : 'D';
    const awayResult: FormResult = home > away ? 'L' : home < away ? 'W' : 'D';
    form.get(m.homeTeamId)?.push(homeResult);
    form.get(m.awayTeamId)?.push(awayResult);
  }

  for (const [id, results] of form) {
    form.set(id, results.slice(-FORM_LENGTH));
  }
  return form;
}
