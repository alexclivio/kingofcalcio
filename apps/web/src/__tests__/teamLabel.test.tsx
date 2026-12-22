// Renders real team labels for different rounds and checks what's under the team name.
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

// The form response the page would get for round 16 (rounds 11–15).
const FORM_16: RoundFormResponse = {
  season: 2026, round: 16, fromRound: 11,
  teams: [{ teamId: 7, results: ['W', 'D', null, 'L', 'W'] as (FormResult | null)[] }],
};

function render(round: number, form: RoundFormResponse | null) {
  const meta = buildTeamMeta({ round, openRound: OPEN_ROUND, currentRound: CURRENT_ROUND, positions, form });
  const html = renderToStaticMarkup(<TeamLabel team={TEAM} meta={meta(TEAM.id)} />);
  return {
    html,
    boxes: (html.match(/class="form__chip /g) ?? []).length,
    dash: html.includes('team-meta__noform') && html.includes('>–<'),
    position: html.includes('team-meta__pos'),
  };
}

describe('team label under the name', () => {
  it('round 3 shows a single "–" and no boxes', () => {
    const r = render(3, null);
    expect(r.dash).toBe(true);
    expect(r.boxes).toBe(0);
  });

  it('round 3 shows "–" even when the form request failed or never ran', () => {
    // The bug: the "–" used to depend on the form response, so a failed request hid it.
    expect(render(3, null).dash).toBe(true);
    expect(render(5, null).dash).toBe(true);
  });

  it('a round after the open round shows "–", no boxes and no position', () => {
    for (const round of [OPEN_ROUND + 1, 38]) {
      const r = render(round, null);
      expect(r.dash).toBe(true);
      expect(r.boxes).toBe(0);
      expect(r.position).toBe(false);
    }
  });

  it('a future round ignores any form data it is handed', () => {
    const futureForm: RoundFormResponse = { ...FORM_16, round: 20, fromRound: 15 };
    const r = render(20, futureForm);
    expect(r.dash).toBe(true);
    expect(r.boxes).toBe(0);
  });

  it('round 16 shows five boxes, hollow for a round with no result, and its position', () => {
    const r = render(16, FORM_16);
    expect(r.dash).toBe(false);
    expect(r.boxes).toBe(5);
    expect((r.html.match(/form__chip--empty/g) ?? []).length).toBe(1);
    expect(r.html).toContain('Form, rounds 11 to 15: won, drew, no result, lost, won');
    expect(r.position).toBe(true); // 16 is the current round
  });

  it('round 16 hides the line while its form is loading (no "–", no boxes)', () => {
    const r = render(16, null);
    expect(r.dash).toBe(false);
    expect(r.boxes).toBe(0);
  });

  it('round 6 is the first round with boxes', () => {
    const form6: RoundFormResponse = { ...FORM_16, round: 6, fromRound: 1 };
    expect(render(6, form6).boxes).toBe(5);
  });
});
