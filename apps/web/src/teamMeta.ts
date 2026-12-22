// Builds what each team label shows (position + form) for the round being viewed.
// Pure, so the rules can be tested without the fixtures page.
import type { FormResult, RoundFormResponse } from '@footyprophet/shared';
import { FORM_ROUNDS, formIsBlank } from '@footyprophet/shared';
import type { TeamMeta } from './TeamLabel';

export type TeamMetaLookup = (teamId: number) => TeamMeta;

const EMPTY: (FormResult | null)[] = new Array(FORM_ROUNDS).fill(null);

export function buildTeamMeta({ round, openRound, currentRound, positions, form }: {
  round: number | null;
  /** null until /api/rounds/open has answered. */
  openRound: number | null;
  currentRound: number | null;
  /** Today's league position by team id. */
  positions: Map<number, number>;
  /** The last form response; ignored unless it is for `round`. */
  form: RoundFormResponse | null;
}): TeamMetaLookup {
  // Position is today's table, so it's only meaningful on the current and open rounds.
  const showPosition = round !== null && (round === currentRound || round === openRound);

  // Rounds after the open round: five "–" boxes, whatever the form request returns.
  const blank = round !== null && openRound !== null && formIsBlank(round, openRound);

  // Ignore a form response for another round (the previous one, while the new one loads).
  const viewed = !blank && form && form.round === round ? form : null;
  const byTeam = new Map((viewed?.teams ?? []).map(t => [t.teamId, t.results]));

  return (teamId) => ({
    position: showPosition ? positions.get(teamId) ?? null : null,
    // Always five boxes: empty ones while loading or if the request failed, so the card
    // layout never changes.
    form: byTeam.get(teamId) ?? EMPTY,
    fromRound: (round ?? 1) - FORM_ROUNDS,
  });
}
