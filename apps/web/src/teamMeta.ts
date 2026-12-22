// Builds what each team label shows (position + form) for the round being viewed.
// Pure, so the rules can be tested without the fixtures page.
import type { RoundFormResponse } from '@footyprophet/shared';
import { roundHasForm } from '@footyprophet/shared';
import type { TeamMeta } from './TeamLabel';

export type TeamMetaLookup = (teamId: number) => TeamMeta;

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

  // Rounds 1–5 and rounds after the open round: "–", whatever the form request does.
  const known = round !== null && openRound !== null;
  const dash = known && !roundHasForm(round, openRound);

  // Ignore a form response for another round (the previous one, while the new one loads).
  const viewed = !dash && form && form.round === round && form.teams ? form : null;
  const byTeam = new Map((viewed?.teams ?? []).map(t => [t.teamId, t.results]));

  return (teamId) => ({
    position: showPosition ? positions.get(teamId) ?? null : null,
    form: dash ? null : byTeam.get(teamId),   // undefined = loading or failed: line hidden
    fromRound: viewed?.fromRound ?? null,
  });
}
