export type MatchStatus = "scheduled" | "postponed" | "finished" | "cancelled";
export type PredictionResult = "exact" | "outcome" | "miss";

export type HealthResponse = { ok: boolean };

export interface CurrentRoundResponse {
  season: number;
  round: number;
}

// Round users can still submit predictions for.
// Also carries kickoff anchors the client needs to compute the display default.
export interface OpenRoundResponse {
  season: number;
  /** Server's open round: the round predictions are accepted for (unchanged rule). */
  round: number;
  /** Current round: highest round whose earliest kickoff has passed. */
  currentRound: number;
  /** ISO timestamp of the last kickoff in the current round (null before season starts). */
  currentRoundLastKickoffAt: string | null;
  /** ISO timestamp of the first kickoff in the open round (null if not yet scheduled). */
  openRoundFirstKickoffAt: string | null;
}

export interface TeamDto {
  id: number;
  name: string;
  shortName: string;
  /** Three-letter code from football-data.org, e.g. "INT". Null until the next fixture sync. */
  tla: string | null;
  crestUrl: string | null;
}

export interface PredictionDto {
  homeGoals: number;
  awayGoals: number;
  isBanker: boolean;
  points: number | null;
  result: PredictionResult | null;
}

export interface MatchDto {
  id: number;
  round: number;
  kickoffAt: string; // ISO 8601, UTC
  status: MatchStatus;
  homeTeam: TeamDto;
  awayTeam: TeamDto;
  homeScore: number | null;
  awayScore: number | null;
  isLocked: boolean;             // server-computed: now >= kickoffAt
  prediction: PredictionDto | null; // null if not signed in or no prediction yet
}

export type RoundMatchesResponse = MatchDto[];

// ── Serie A table ─────────────────────────────────────────────────────────────

export type FormResult = 'W' | 'D' | 'L';

export interface StandingRow {
  position: number;
  team: TeamDto;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
}

/** Number of previous rounds that make up a team's form. */
export const FORM_ROUNDS = 5;

export interface TeamRoundForm {
  teamId: number;
  /**
   * Always FORM_ROUNDS slots, one per previous round, oldest first:
   * results[0] is round N-5, results[4] is round N-1 (most recent on the right).
   * null = no finished match for this team in that round (e.g. postponed, not yet played).
   */
  results: (FormResult | null)[];
}

/** GET /api/rounds/:season/:round/form: each team's form going into round N. */
export interface RoundFormResponse {
  season: number;
  round: number;
  /** First round counted (N-5); null when there aren't 5 previous rounds. */
  fromRound: number | null;
  /** null for rounds 1–5: there aren't 5 previous rounds, the UI shows "–". */
  teams: TeamRoundForm[] | null;
}

export interface StandingsResponse {
  season: number;
  /** When the table was last refreshed from football-data.org (null if never). */
  updatedAt: string | null;
  rows: StandingRow[]; // sorted by position; empty before the first sync
}

export interface MeResponse {
  id: string;
  email: string;
  name: string;            // Google display name; used as avatar-initial fallback
  username: string | null; // null until the user picks one after first login
  usernameChangedAt: string | null; // ISO string; null = never changed / first pick not done
  kitPattern: string | null;
  kitPrimary: string | null;
  kitSecondary: string | null;
  kitText: string | null;
}

// ── Kit customisation constants (shared between API validation and frontend) ──

export const KIT_PATTERNS = ['plain', 'stripes', 'sash', 'halves'] as const;
export type KitPattern = typeof KIT_PATTERNS[number];

/** Palette name → hex. Order is preserved for display. */
export const KIT_PALETTE: Record<string, string> = {
  black:      '#0F172A',
  white:      '#FFFFFF',
  blue:       '#1D4ED8',
  'light-blue': '#38BDF8',
  red:        '#DC2626',
  maroon:     '#7F1D1D',
  yellow:     '#FACC15',
  green:      '#15803D',
  purple:     '#7C3AED',
  orange:     '#EA580C',
};

/** Text colour name → hex (plus "auto" sentinel). */
export const KIT_TEXT_OPTIONS: Record<string, string | 'auto'> = {
  auto:   'auto',
  white:  '#FFFFFF',
  black:  '#0F172A',
  gold:   '#FACC15',
  red:    '#DC2626',
  blue:   '#1D4ED8',
};

/** WCAG relative luminance of a hex colour string (#RRGGBB). */
export function wcagLuminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lin = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two hex colours. */
export function wcagContrast(hex1: string, hex2: string): number {
  const l1 = wcagLuminance(hex1);
  const l2 = wcagLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker  = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  points: number;
  exactCount: number;
  outcomeCount: number;
  isOwnRow: boolean;
  kitPattern: string | null;
  kitPrimary: string | null;
  kitSecondary: string | null;
  kitText: string | null;
}

export interface LeaderboardMeta {
  season: number;
  totalPlayers: number;
  completedRounds?: number;
  round?: number;
  playedMatches?: number;
  totalMatches?: number;
  bankerMatch?: { homeTeam: string; awayTeam: string; kickoffAt: string; isLocked: boolean } | null;
  bestRound?: { round: number; points: number } | null;
}

export interface LeaderboardResponse {
  rows: LeaderboardEntry[];
  ownRow: LeaderboardEntry | null; // null when signed out or user has no predictions
  meta: LeaderboardMeta;
}

// ── Username rules ────────────────────────────────────────────────────────────

/**
 * Names that may never be chosen as usernames. Shared so the client can give
 * instant feedback without a round-trip, and the server can enforce the same list.
 * Stored lowercase; the server normalizes before checking.
 */
export const RESERVED_USERNAMES = [
  'admin', 'administrator', 'support', 'help',
  'moderator', 'mod', 'official', 'staff',
  'system', 'root', 'kingofcalcio', 'king_of_calcio',
  'footyprophet', 'null', 'undefined',
] as const;

/**
 * Validate the format of a username and normalize it to lowercase.
 * Rules: 3–20 characters, [a-z0-9_], must start with a letter.
 * Returns the normalized username on success, or a user-visible error string.
 */
export function validateUsernameFormat(
  raw: string,
): { ok: true; normalized: string } | { ok: false; error: string } {
  const s = raw.trim().toLowerCase();
  if (s.length < 3)  return { ok: false, error: 'At least 3 characters required.' };
  if (s.length > 20) return { ok: false, error: 'At most 20 characters allowed.' };
  if (!/^[a-z]/.test(s)) return { ok: false, error: 'Must start with a letter (a–z).' };
  if (!/^[a-z][a-z0-9_]*$/.test(s)) return { ok: false, error: 'Letters, numbers and underscores only.' };
  return { ok: true, normalized: s };
}

// ── Round status line ─────────────────────────────────────────────────────────

/** The detail shown after the round status word. The web app turns it into text. */
export type RoundStatusDetail =
  /** Open round: "Pick one match for 2× points". */
  | { kind: 'banker' }
  /** Upcoming round: "Predictions open after Round N." */
  | { kind: 'opensAfter'; round: number }
  /** Round in progress: "X of Y matches played". */
  | { kind: 'played'; played: number; total: number }
  /** Finished round directly before the open round: "Round N is open" (accent, plain text). */
  | { kind: 'openRound'; round: number }
  /** Older finished round: "Jump to Round N →" link to the open round. */
  | { kind: 'jump'; round: number };

export interface RoundStatusLine {
  /** Status word: "Open" | "Upcoming" | "In progress" | "Finished"; empty while loading. */
  status: string;
  /** CSS token suffix for the status word: 'good' → var(--good), 'muted' → var(--muted). */
  color: 'good' | 'muted';
  /** null while the round's matches are still loading. */
  detail: RoundStatusDetail | null;
}

/**
 * Status shown under the round navigation on both mobile and desktop: a status word plus a
 * detail (desktop joins them with " · ", mobile puts them on two lines).
 */
export function computeRoundStatusLine(
  displayRound: number,
  openRound: number,
  matches: Array<{ status: string; isLocked: boolean }>,
): RoundStatusLine {
  if (displayRound === openRound) {
    return { status: 'Open', color: 'good', detail: { kind: 'banker' } };
  }

  if (displayRound > openRound) {
    return { status: 'Upcoming', color: 'muted', detail: { kind: 'opensAfter', round: displayRound - 1 } };
  }

  // Past round: needs its matches to tell "In progress" from "Finished"
  if (matches.length === 0) {
    return { status: '', color: 'muted', detail: null };
  }
  const played = matches.filter(m => m.status === 'finished').length;
  if (played < matches.length) {
    return { status: 'In progress', color: 'muted', detail: { kind: 'played', played, total: matches.length } };
  }
  return {
    status: 'Finished',
    color: 'muted',
    detail: openRound - displayRound === 1
      ? { kind: 'openRound', round: openRound }
      : { kind: 'jump', round: openRound },
  };
}

// ── Date utilities ────────────────────────────────────────────────────────────

/**
 * Parse a kickoff ISO timestamp for display.
 *
 * football-data.org uses midnight UTC ("2026-12-05T00:00:00Z") as a placeholder
 * when the actual kickoff time is not yet confirmed. Parsing that with new Date()
 * gives Dec 4 in UTC-negative timezones (US Pacific, etc.), so the UI shows the
 * wrong day. This function detects midnight-UTC strings and builds a local-midnight
 * Date for the same calendar date instead, so the displayed day always matches the
 * UTC calendar date.
 *
 * Non-midnight timestamps (real kickoffs) are returned unchanged.
 */
export function parseKickoff(iso: string): Date {
  if (/T00:00:00(\.000)?Z$/.test(iso)) {
    const [y, m, d] = iso.substring(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d); // local midnight for the named calendar date
  }
  return new Date(iso);
}

/**
 * Format a date range from an array of ISO kickoff strings.
 * Uses parseKickoff so midnight-UTC placeholders show the correct calendar date.
 * Same month → "Dec 5–7". Across months → "Nov 30 – Dec 2".
 */
export function dateRange(kickoffs: string[]): string {
  if (!kickoffs.length) return '';
  const dates = kickoffs.map(parseKickoff);
  dates.sort((a, b) => a.getTime() - b.getTime());
  const first = dates[0];
  const last = dates[dates.length - 1];
  const mo = (d: Date) => d.toLocaleDateString('en-US', { month: 'short' });
  const da = (d: Date) => d.getDate();
  if (mo(first) === mo(last)) {
    if (da(first) === da(last)) return `${mo(first)} ${da(first)}`;
    return `${mo(first)} ${da(first)}–${da(last)}`;
  }
  return `${mo(first)} ${da(first)} – ${mo(last)} ${da(last)}`;
}

export interface DisplayRoundResult {
  round: number;
  showBanner: boolean;
  bannerNextRound?: number;
}

/**
 * Compute the fixtures-page display default round from the viewer's local time.
 *
 * Rule: once the current round's last match kicks off, keep showing that round
 * until the end of the viewer's local calendar day *or* the open round's first
 * kickoff, whichever comes first. While in that window, showBanner = true so
 * the UI can prompt users toward the open round's predictions.
 *
 * The server's open-round rule (which round accepts predictions) is unchanged.
 * This function only determines what the fixtures page *displays* by default.
 */
export function computeDisplayRound(info: OpenRoundResponse, now: Date): DisplayRoundResult {
  const { round: openRound, currentRound, currentRoundLastKickoffAt, openRoundFirstKickoffAt } = info;

  // Normal case: current round still has at least one future match.
  if (openRound === currentRound || !currentRoundLastKickoffAt) {
    return { round: openRound, showBanner: false };
  }

  // Current round is fully kicked off. Grace-period window:
  // stay on the current round until end of its last-kickoff's local calendar day,
  // or until the open round's first match kicks off — whichever is sooner.
  const lastKickoff = parseKickoff(currentRoundLastKickoffAt);
  const endOfDay = new Date(
    lastKickoff.getFullYear(),
    lastKickoff.getMonth(),
    lastKickoff.getDate() + 1, // local midnight starting the next day
  );

  const nextRoundStart = openRoundFirstKickoffAt ? parseKickoff(openRoundFirstKickoffAt) : null;
  const switchAt =
    nextRoundStart && nextRoundStart.getTime() < endOfDay.getTime()
      ? nextRoundStart
      : endOfDay;

  if (now.getTime() < switchAt.getTime()) {
    return { round: currentRound, showBanner: true, bannerNextRound: openRound };
  }
  return { round: openRound, showBanner: false };
}

// ── Display helpers (Serie A table / team labels) ────────────────────────────

/** 1 → "1st", 2 → "2nd", 11 → "11th", 21 → "21st". */
export function ordinal(n: number): string {
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
  const suffix = ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** Three-letter team code: the API's tla, or the first 3 letters of the short name. */
export function teamCode(team: Pick<TeamDto, 'tla' | 'shortName'>): string {
  return team.tla ?? team.shortName.slice(0, 3).toUpperCase();
}

/** 2026 → "2026/27". */
export function formatSeasonLabel(season: number): string {
  return `${season}/${String((season + 1) % 100).padStart(2, '0')}`;
}

export type TrophyTier = 'gold' | 'silver' | 'bronze';

/**
 * Season-board cup for a competition rank: 1 gold, 2 silver, 3 bronze, else none.
 * Driven by the rank alone, so ties follow the ranking: two players on rank 1 both get
 * gold and the next player is rank 3 (bronze); there is no rank 2, so no silver.
 */
export function trophyTier(rank: number): TrophyTier | null {
  if (rank === 1) return 'gold';
  if (rank === 2) return 'silver';
  if (rank === 3) return 'bronze';
  return null;
}

/**
 * Whether a round shows form boxes under team names. Rounds 1–5 don't (there aren't 5
 * previous rounds), and nor do rounds after the open round (their window includes rounds not
 * played yet). Both show a single "–" instead. Decided from round numbers alone, so the "–"
 * never depends on the form request succeeding.
 */
export function roundHasForm(round: number, openRound: number): boolean {
  return round > FORM_ROUNDS && round <= openRound;
}
