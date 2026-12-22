// Team crest + name for match cards, with league position and form underneath.
// Shared by PredictionCard and FixtureCard so the two can't drift apart.
import type { FormResult, TeamDto } from '@footyprophet/shared';
import { FORM_ROUNDS, ordinal } from '@footyprophet/shared';

const FORM_WORDS: Record<FormResult, string> = { W: 'won', D: 'drew', L: 'lost' };

/** What to show under a team name. Built by the fixtures page for the round being viewed. */
export interface TeamMeta {
  /** Today's league position, or null to hide it (past/future rounds, or no table). */
  position: number | null;
  /**
   * Form going into the viewed round: 5 slots for rounds N-5 … N-1 (null slot = no result).
   * null = no form for this round (rounds 1–5 and rounds after the open round): shows "–".
   * undefined = still loading or failed: the line is hidden.
   */
  form: (FormResult | null)[] | null | undefined;
  /** First round of the form window (N-5), for the screen-reader label. */
  fromRound: number | null;
}

/**
 * One box per previous round, oldest on the left, most recent (round N-1) on the right.
 * A round with no result (e.g. a postponed match) is a hollow box, distinct from a draw.
 */
export function FormChips({ results, fromRound }: { results: (FormResult | null)[]; fromRound: number }) {
  // One label for the whole group: screen readers hear a sentence, not five letters.
  const words = results.map(r => (r ? FORM_WORDS[r] : 'no result'));
  const label = `Form, rounds ${fromRound} to ${fromRound + FORM_ROUNDS - 1}: ${words.join(', ')}`;

  return (
    <span className="form" role="img" aria-label={label}>
      {results.map((r, i) =>
        r
          ? <span key={i} className={`form__chip form__chip--${r}`}>{r}</span>
          : <span key={i} className="form__chip form__chip--empty" />,
      )}
    </span>
  );
}

export function TeamLabel({ team, meta }: { team: TeamDto; meta: TeamMeta }) {
  const showMeta = meta.position !== null || meta.form !== undefined;

  return (
    <span className="team-label">
      <span className="chip" aria-hidden="true">
        {team.crestUrl && <img src={team.crestUrl} alt="" />}
      </span>
      <span className="team-label__text">
        <span className="team-name">{team.shortName}</span>
        {showMeta && (
          <span className="team-meta">
            {meta.position !== null && (
              <span className="team-meta__pos">
                <span className="sr-only">League position </span>
                {ordinal(meta.position)}
              </span>
            )}
            {meta.form === null && (
              <span className="team-meta__noform">
                <span aria-hidden="true">–</span>
                <span className="sr-only">No form shown for this round</span>
              </span>
            )}
            {meta.form && meta.fromRound !== null && (
              <FormChips results={meta.form} fromRound={meta.fromRound} />
            )}
          </span>
        )}
      </span>
    </span>
  );
}
