// Tests run with TZ=America/Los_Angeles (set in vitest.config.ts).
// This is the critical timezone for catching the midnight-UTC off-by-one bug:
// new Date("2026-12-05T00:00:00Z") in Pacific time = Dec 4, not Dec 5.
import { describe, it, expect } from 'vitest';
import type { OpenRoundResponse } from '@footyprophet/shared';
import { computeDisplayRound, computeRoundStatusLine, dateRange, parseKickoff } from '@footyprophet/shared';

describe('parseKickoff', () => {
  it('converts midnight UTC to local midnight so the calendar date matches UTC', () => {
    // Without the fix, new Date("2026-12-05T00:00:00Z").getDate() === 4 in Pacific.
    const d = parseKickoff('2026-12-05T00:00:00.000Z');
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(11); // December (0-indexed)
    expect(d.getDate()).toBe(5);   // Dec 5, not Dec 4
  });

  it('also handles the Z-without-milliseconds form', () => {
    const d = parseKickoff('2026-12-06T00:00:00Z');
    expect(d.getDate()).toBe(6);
  });

  it('leaves non-midnight timestamps (real kickoffs) unchanged', () => {
    const iso = '2026-12-05T19:45:00.000Z';
    expect(parseKickoff(iso).getTime()).toBe(new Date(iso).getTime());
  });
});

describe('dateRange — TZ=America/Los_Angeles', () => {
  it('shows Dec 5–7 for matches with midnight-UTC placeholders on Dec 5, 6, 7', () => {
    // This is the exact bug the user reported: without parseKickoff these would
    // appear as Dec 4, 5, 6 in Pacific time and dateRange returned "Dec 4–6".
    expect(dateRange([
      '2026-12-05T00:00:00.000Z',
      '2026-12-06T00:00:00.000Z',
      '2026-12-07T00:00:00.000Z',
    ])).toBe('Dec 5–7');
  });

  it('shows the correct range for real kickoff timestamps', () => {
    expect(dateRange([
      '2026-12-05T19:45:00.000Z',
      '2026-12-07T14:00:00.000Z',
    ])).toBe('Dec 5–7');
  });

  it('formats cross-month range with spaces around the dash', () => {
    expect(dateRange([
      '2026-11-30T00:00:00.000Z',
      '2026-12-02T00:00:00.000Z',
    ])).toBe('Nov 30 – Dec 2');
  });

  it('formats a single date without a dash', () => {
    expect(dateRange(['2026-12-05T00:00:00.000Z'])).toBe('Dec 5');
  });

  it('sorts matches so earliest is always first', () => {
    expect(dateRange([
      '2026-12-07T00:00:00.000Z',
      '2026-12-05T00:00:00.000Z',
    ])).toBe('Dec 5–7');
  });

  it('returns empty string for no matches', () => {
    expect(dateRange([])).toBe('');
  });
});

// ── computeDisplayRound (TZ=America/Los_Angeles) ──────────────────────────────
//
// Scenario: round 14's last match kicks off Monday Dec 7 at 11:45 AM Pacific
//   = 2026-12-07T19:45:00Z
// End of Monday in Pacific (PST = UTC-8): midnight Tue Dec 8 = 2026-12-08T08:00:00Z
// Round 15 first match: Tuesday Dec 8 at 9:00 AM Pacific = 2026-12-08T17:00:00Z
//
// Monday 6 PM Pacific = 2026-12-08T02:00:00Z  → still Mon, within grace period
// Tuesday 8 AM Pacific = 2026-12-08T16:00:00Z → past end of Monday → switch to round 15

describe('computeDisplayRound — TZ=America/Los_Angeles', () => {
  const LAST_KICKOFF   = '2026-12-07T19:45:00.000Z'; // Mon Dec 7 11:45 AM Pacific
  const NEXT_FIRST     = '2026-12-08T17:00:00.000Z'; // Tue Dec 8  9:00 AM Pacific

  const baseInfo: OpenRoundResponse = {
    season: 2026,
    round: 15,          // server's open round
    currentRound: 14,
    currentRoundLastKickoffAt: LAST_KICKOFF,
    openRoundFirstKickoffAt: NEXT_FIRST,
  };

  it('Monday 6 PM: still shows round 14 with banner', () => {
    const now = new Date('2026-12-08T02:00:00.000Z'); // Mon 6 PM Pacific
    const result = computeDisplayRound(baseInfo, now);
    expect(result.round).toBe(14);
    expect(result.showBanner).toBe(true);
    expect(result.bannerNextRound).toBe(15);
  });

  it('Tuesday 8 AM: switches to round 15 (past end of Monday, before round 15 starts)', () => {
    // Round 15 starts at 9 AM Tue, but we switch at end of Mon = Tue 00:00 local = Tue 08:00 UTC.
    // 8 AM Tue Pacific = 16:00 UTC — past the cutoff.
    const now = new Date('2026-12-08T16:00:00.000Z'); // Tue 8 AM Pacific
    const result = computeDisplayRound(baseInfo, now);
    expect(result.round).toBe(15);
    expect(result.showBanner).toBe(false);
  });

  it('midweek: round 15 starts Tue 9 AM — still switch at end of Monday, not at kickoff', () => {
    // nextRoundStart (Tue 9 AM = 17:00 UTC) > endOfDay (Tue 00:00 = 08:00 UTC)
    // so the exception does not fire; switchAt = endOfDay
    const now = new Date('2026-12-08T16:00:00.000Z'); // Tue 8 AM Pacific
    const result = computeDisplayRound(baseInfo, now);
    expect(result.round).toBe(15); // switched at end of Monday, before round 15 starts
  });

  it('exception: round 15 starts Monday evening — switches at that kickoff, not end of day', () => {
    // Round 15 first match: Mon Dec 7 6:30 PM Pacific = 2026-12-08T02:30:00Z
    // endOfDay = Tue 00:00 local = 2026-12-08T08:00:00Z
    // nextRoundStart (02:30) < endOfDay (08:00) → switchAt = Mon 6:30 PM
    const info = { ...baseInfo, openRoundFirstKickoffAt: '2026-12-08T02:30:00.000Z' };

    // Mon 6:00 PM Pacific = 2026-12-08T02:00:00Z — before switch
    expect(computeDisplayRound(info, new Date('2026-12-08T02:00:00.000Z')).round).toBe(14);

    // Mon 7:00 PM Pacific = 2026-12-08T03:00:00Z — after switch
    const after = computeDisplayRound(info, new Date('2026-12-08T03:00:00.000Z'));
    expect(after.round).toBe(15);
    expect(after.showBanner).toBe(false);
  });

  it('normal: open round equals current round → no banner', () => {
    const info = { ...baseInfo, round: 14, currentRound: 14 };
    const result = computeDisplayRound(info, new Date());
    expect(result.round).toBe(14);
    expect(result.showBanner).toBe(false);
  });

  it('no last kickoff (before season) → shows open round, no banner', () => {
    const info = { ...baseInfo, round: 1, currentRound: 1, currentRoundLastKickoffAt: null };
    const result = computeDisplayRound(info, new Date());
    expect(result.round).toBe(1);
    expect(result.showBanner).toBe(false);
  });

  it('Wednesday 9 AM: shows round 15 (both fixtures and leaderboard use same function)', () => {
    // Monday was the last kickoff; Tuesday midnight switched; Wednesday is well past.
    // Wed Dec 9 9:00 AM Pacific = 2026-12-09T17:00:00Z
    const now = new Date('2026-12-09T17:00:00.000Z');
    const result = computeDisplayRound(baseInfo, now);
    expect(result.round).toBe(15);
    expect(result.showBanner).toBe(false);
  });

  it('Monday 11:59 PM Pacific: still round 14 (1 minute before midnight switchover)', () => {
    // Mon 11:59 PM Pacific = 2026-12-08T07:59:00Z (PST = UTC-8; midnight = 08:00Z)
    const now = new Date('2026-12-08T07:59:00.000Z');
    const result = computeDisplayRound(baseInfo, now);
    expect(result.round).toBe(14);
    expect(result.showBanner).toBe(true);
  });

  it('postponed match: API supplies last played kickoff; switch happens day after', () => {
    // Round 14 has 9 played matches with last kickoff Friday Dec 4,
    // plus 1 postponed to January (filtered out by the API's new query).
    // The API sets currentRoundLastKickoffAt to Friday's kickoff.
    // Switch should happen at end of Friday (Saturday 00:00 Pacific = 08:00 UTC).
    //
    // Fri Dec 4 2:45 PM Pacific = 2026-12-04T22:45:00Z  (last played kickoff)
    // End of Fri Pacific = Sat Dec 5 00:00 Pacific = 2026-12-05T08:00:00Z
    // Round 15 first match: Sat Dec 5 10:00 AM Pacific = 2026-12-05T18:00:00Z
    const info: OpenRoundResponse = {
      season: 2026,
      round: 15,
      currentRound: 14,
      currentRoundLastKickoffAt: '2026-12-04T22:45:00.000Z', // Fri 2:45 PM Pacific
      openRoundFirstKickoffAt:   '2026-12-05T18:00:00.000Z', // Sat 10:00 AM Pacific
    };

    // Friday 10 PM Pacific = 2026-12-05T06:00:00Z — still Friday, before midnight
    const friday = computeDisplayRound(info, new Date('2026-12-05T06:00:00.000Z'));
    expect(friday.round).toBe(14);
    expect(friday.showBanner).toBe(true);

    // Saturday 9 AM Pacific = 2026-12-05T17:00:00Z — past Friday midnight (08:00Z),
    // but before Saturday's first match (18:00Z). Should show round 15.
    const saturday = computeDisplayRound(info, new Date('2026-12-05T17:00:00.000Z'));
    expect(saturday.round).toBe(15);
    expect(saturday.showBanner).toBe(false);
  });
});

// ── computeRoundStatusLine ────────────────────────────────────────────────────

const FINISHED = { status: 'finished', isLocked: true };
const SCHEDULED_LOCKED = { status: 'scheduled', isLocked: true };
const SCHEDULED_OPEN = { status: 'scheduled', isLocked: false };
const POSTPONED = { status: 'postponed', isLocked: true };

describe('computeRoundStatusLine', () => {
  it('open round: "Open" in green + the 2× points detail', () => {
    expect(computeRoundStatusLine(15, 15, [SCHEDULED_OPEN])).toEqual({
      status: 'Open', color: 'good', detail: { kind: 'banker' },
    });
  });

  it('upcoming round: "Upcoming" + predictions open after the previous round', () => {
    expect(computeRoundStatusLine(18, 15, [SCHEDULED_OPEN])).toEqual({
      status: 'Upcoming', color: 'muted', detail: { kind: 'opensAfter', round: 17 },
    });
  });

  it('round in progress: "In progress" + X of Y matches played, even right before the open round', () => {
    expect(computeRoundStatusLine(14, 15, [FINISHED, FINISHED, SCHEDULED_LOCKED])).toEqual({
      status: 'In progress', color: 'muted', detail: { kind: 'played', played: 2, total: 3 },
    });
  });

  it('a postponed match keeps an older round "In progress"', () => {
    expect(computeRoundStatusLine(10, 15, [FINISHED, POSTPONED])).toEqual({
      status: 'In progress', color: 'muted', detail: { kind: 'played', played: 1, total: 2 },
    });
  });

  it('finished round directly before the open round: "Round N is open"', () => {
    expect(computeRoundStatusLine(14, 15, [FINISHED, FINISHED])).toEqual({
      status: 'Finished', color: 'muted', detail: { kind: 'openRound', round: 15 },
    });
  });

  it('older finished rounds: jump link to the open round', () => {
    expect(computeRoundStatusLine(13, 15, [FINISHED]).detail).toEqual({ kind: 'jump', round: 15 });
    expect(computeRoundStatusLine(10, 15, [FINISHED]).detail).toEqual({ kind: 'jump', round: 15 });
  });

  it('past round still loading: empty status, no detail', () => {
    expect(computeRoundStatusLine(10, 15, [])).toEqual({ status: '', color: 'muted', detail: null });
  });
});
