// Renders real team labels for different rounds and checks the five form boxes.
// Uses react-dom/server, so no browser or DOM library is needed.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FormResult, RoundFormResponse, TeamDto } from '@footyprophet/shared';
import { TeamLabel } from '../TeamLabel';
import { buildTeamMeta } from '../teamMeta';

const OPEN_ROUND = 17;
const CURRENT_ROUND = 16;
const TEAM: TeamDto = { id: 7, name: 'Genoa CFC', shortName: 'Genoa', tla: 'GEN', crestUrl: null };
const positions = new Map([[7, 14]]);

// The form responses the page would get from the API.
const formFor = (round: number, results: (FormResult | null)[]): RoundFormResponse =>
  ({ season: 2026, round, fromRound: round - 5, teams: [{ teamId: 7, results }] });

/** Renders the label and reads the five boxes back as text: a letter, or "–" for an empty box. */
function render(round: number, form: RoundFormResponse | null) {
  const meta = buildTeamMeta({ round, openRound: OPEN_ROUND, currentRound: CURRENT_ROUND, positions, form });
  const html = renderToStaticMarkup(<TeamLabel team={TEAM} meta={meta(TEAM.id)} />);
  const boxes = [...html.matchAll(/class="form__chip form__chip--(W|D|L|empty)">([^<]*)</g)]
    .map(([, kind, text]) => (kind === 'empty' ? `(${text})` : text));
  return { html, boxes: boxes.join(' '), position: html.includes('team-meta__pos') };
}

describe('team form on fixture cards: always five boxes, newest on the right', () => {
  it('round 1: – – – – –', () => {
    expect(render(1, formFor(1, [null, null, null, null, null])).boxes).toBe('(–) (–) (–) (–) (–)');
  });

  it('round 2: – – – – W', () => {
    expect(render(2, formFor(2, [null, null, null, null, 'W'])).boxes).toBe('(–) (–) (–) (–) W');
  });

  it('round 3: – – – W D, with a screen-reader sentence for rounds 1 to 2 only', () => {
    const r = render(3, formFor(3, [null, null, null, 'W', 'D']));
    expect(r.boxes).toBe('(–) (–) (–) W D');
    expect(r.html).toContain('aria-label="Form, rounds 1 to 2: won, drew"');
  });

  it('round 16: five results and its league position (current round)', () => {
    const r = render(16, formFor(16, ['W', 'D', 'L', 'W', 'W']));
    expect(r.boxes).toBe('W D L W W');
    expect(r.position).toBe(true);
  });

  it('a postponed match not yet played: "–" in that round\'s box', () => {
    expect(render(16, formFor(16, ['W', null, 'D', 'L', 'W'])).boxes).toBe('W (–) D L W');
  });

  it('rounds after the open round: – – – – –, no position, even if handed results', () => {
    for (const round of [OPEN_ROUND + 1, 38]) {
      const r = render(round, formFor(round, ['W', 'W', 'W', 'W', 'W']));
      expect(r.boxes).toBe('(–) (–) (–) (–) (–)');
      expect(r.position).toBe(false);
    }
  });

  it('while loading or after a failed request: five empty boxes, never a single "–"', () => {
    expect(render(16, null).boxes).toBe('(–) (–) (–) (–) (–)');
    expect(render(3, null).boxes).toBe('(–) (–) (–) (–) (–)');
    expect(render(3, null).html).not.toContain('noform');
  });

  it('ignores a response for a different round', () => {
    expect(render(16, formFor(15, ['L', 'L', 'L', 'L', 'L'])).boxes).toBe('(–) (–) (–) (–) (–)');
  });

  it('a draw and an empty box render differently', () => {
    const html = render(16, formFor(16, ['D', null, 'D', null, 'D'])).html;
    expect(html).toContain('form__chip--D">D<');
    expect(html).toContain('form__chip--empty">–<');
  });
});
