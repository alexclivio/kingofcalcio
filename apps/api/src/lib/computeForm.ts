import type { FormResult } from '@footyprophet/shared';
import { FORM_ROUNDS, formIsBlank } from '@footyprophet/shared';

export interface FormMatch {
  round: number;
  homeTeamId: number;
  awayTeamId: number;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
  kickoffAt: Date;
}

/**
 * Pure function: each team's form going into `round`, from the 5 previous rounds.
 *
 * - Always exactly 5 slots per team, oldest first: slot 0 = round N-5, slot 4 = round N-1.
 * - Window is by the round a match belongs to (N-5 … N-1), not by date, so a
 *   postponed match played late still counts in its own round's slot.
 * - Only `finished` matches with both scores count. A postponed match not yet
 *   played (or a cancelled/awarded one, which is void in our game) leaves null.
 * - Rounds 1–5: slots for rounds before round 1 stay null (round 2 → [–, –, –, –, R1]).
 * - Rounds after the open round: every slot null; form fills in when the round opens.
 */
export function computeRoundForm(
  matches: FormMatch[],
  teamIds: number[],
  round: number,
  openRound: number,
): Map<number, (FormResult | null)[]> {
  const fromRound = round - FORM_ROUNDS;

  const form = new Map<number, (FormResult | null)[]>(
    teamIds.map(id => [id, new Array<FormResult | null>(FORM_ROUNDS).fill(null)]),
  );

  // Oldest kickoff first, so in the (unusual) case of two matches for one team in
  // the same round, the later one wins the slot.
  const counted = matches
    .filter(m =>
      !formIsBlank(round, openRound)
      && m.status === 'finished'
      && m.homeScore !== null && m.awayScore !== null
      && m.round >= fromRound && m.round < round)
    .sort((a, b) => a.kickoffAt.getTime() - b.kickoffAt.getTime());

  for (const m of counted) {
    const slot = m.round - fromRound;
    const home = m.homeScore!;
    const away = m.awayScore!;
    const homeResult: FormResult = home > away ? 'W' : home < away ? 'L' : 'D';
    const awayResult: FormResult = home > away ? 'L' : home < away ? 'W' : 'D';
    const h = form.get(m.homeTeamId);
    if (h) h[slot] = homeResult;
    const a = form.get(m.awayTeamId);
    if (a) a[slot] = awayResult;
  }
  return form;
}
