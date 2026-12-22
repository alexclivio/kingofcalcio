// Team crest + name for match cards, with league position and form underneath.
// Shared by PredictionCard and FixtureCard so the two can't drift apart.
import type { FormResult, TeamDto } from '@footyprophet/shared';
import { ordinal } from '@footyprophet/shared';

const FORM_WORDS: Record<FormResult, string> = { W: 'won', D: 'drew', L: 'lost' };

/** What to show under a team name. Built by `buildTeamMeta()` for the round being viewed. */
export interface TeamMeta {
  /** Today's league position, or null to hide it (shown on the current and open rounds only). */
  position: number | null;
  /**
   * Always FORM_ROUNDS slots for rounds N-5 … N-1, oldest first. null = no result for that
   * round (before round 1, postponed, a round after the open round, or form still loading).
   */
  form: (FormResult | null)[];
  /** Round of the leftmost slot (N-5); below 1 for rounds 1–5. */
  fromRound: number;
}

/**
 * Always five boxes, one per previous round, oldest on the left, most recent (round N-1) on
 * the right. A round with no result is an outlined box with a muted "–", distinct from a draw.
 */
export function FormChips({ results, fromRound }: { results: (FormResult | null)[]; fromRound: number }) {
  // One label for the whole group: screen readers hear a sentence, not five letters.
  // Slots before round 1 aren't real rounds, so they're left out of the sentence.
  const real = results
    .map((r, i) => ({ r, round: fromRound + i }))
    .filter(s => s.round >= 1);
  const label = real.length === 0
    ? 'Form: no previous rounds'
    : `Form, rounds ${real[0].round} to ${real[real.length - 1].round}: `
      + real.map(s => (s.r ? FORM_WORDS[s.r] : 'no result')).join(', ');

  return (
    <span className="form" role="img" aria-label={label}>
      {results.map((r, i) =>
        r
          ? <span key={i} className={`form__chip form__chip--${r}`}>{r}</span>
          : <span key={i} className="form__chip form__chip--empty">–</span>,
      )}
    </span>
  );
}

export function TeamLabel({ team, meta }: { team: TeamDto; meta: TeamMeta }) {
  return (
    <span className="team-label">
      <span className="chip" aria-hidden="true">
        {team.crestUrl && <img src={team.crestUrl} alt="" />}
      </span>
      <span className="team-label__text">
        <span className="team-name">{team.shortName}</span>
        <span className="team-meta">
          {meta.position !== null && (
            <span className="team-meta__pos">
              <span className="sr-only">League position </span>
              {ordinal(meta.position)}
            </span>
          )}
          <FormChips results={meta.form} fromRound={meta.fromRound} />
        </span>
      </span>
    </span>
  );
}
