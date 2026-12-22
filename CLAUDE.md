# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# King of Calcio — project brief for Claude Code

Serie A football prediction game. Users predict the exact score of every match in a round,
earn points when results come in, and compete on leaderboards. The product name is **King of Calcio**
(domain: `www.kingofcalcio.com`; repo folder kept as `pronostico`).

## Who you're working with

- Alex is the owner. He is building this to ship a live portfolio app for his job search
  (targeting TypeScript/React/Node roles) and wants it done fast.
- Claude writes most of the code. Alex runs it, reads it and asks questions.
- He must be able to explain every part in interviews. After each feature, give a short
  plain-English summary: what you built, how it works, and why you made any non-obvious choice.
- Assume little database/SQL background: briefly explain database concepts when they come up.
- Prefer simple, readable code over clever code. No new libraries without a one-line reason.
- The decisions below were made deliberately. Don't change them silently. If one causes a
  problem, stop and explain the trade-off before deviating.
- Keep `docs/decisions.md` up to date (create it if missing): one short entry per significant
  decision (what, why, alternatives). It becomes README and interview material.

## Stack

- Monorepo with npm workspaces:
  - `apps/api`: Express 5 + TypeScript, run with `tsx` in dev
  - `apps/web`: React 19 + TypeScript + Vite
  - `packages/shared` (`@footyprophet/shared`): types shared by api and web; exports `./src/index.ts` directly, no build step
- Database: Postgres on Neon, accessed with **Drizzle ORM** + the **`pg`** (node-postgres) driver.
  - Use `pg`, NOT `@neondatabase/serverless`: we need interactive transactions (banker swap).
  - Schema changes: `drizzle-kit generate`, then `drizzle-kit migrate`. Never `drizzle-kit push`.
    Commit the `apps/api/drizzle/` migration folder.
  - camelCase in TypeScript, snake_case column names in Postgres.
- Auth: **Better Auth** (self-hosted library inside the Express app) with **Google** login only.
  Neon's own "Neon Auth" is OFF and must stay off.
- Football data: **football-data.org v4**, free tier. Competition code `SA`. Limit is 10 requests/minute.
  Scores are delayed on the free tier, which is fine: we only need final scores.
- Hosting plan: web on Vercel, rewriting `/api/*` to the API (same-origin, so cookies work);
  API on Render (free tier); database on Neon.
  - Vercel builds from the **repo root** (Root Directory left blank in the dashboard).
    `vercel.json` lives at the repo root; `apps/web/vercel.json` must not exist.
  - Render service: `footyprophet-api.onrender.com`. Build: `npm install`. Start: `npm run start -w apps/api`.
  - Free-tier note: Render spins down after 15 min inactivity (~30-50 s cold start on first request).

## Repo conventions

- Run npm commands from the repo root and target a package with `-w`, e.g. `npm run dev -w apps/api`.
- TypeScript is pinned to **6.0.3** repo-wide via `overrides` in the root `package.json`.
  TypeScript 7 breaks typescript-eslint. Don't upgrade it.
- `strict: true` everywhere. Use `import type` for type-only imports.
- Env vars live in `apps/api/.env` (gitignored). Keep `apps/api/.env.example` in sync (names only).
  Variables: `PORT`, `DATABASE_URL`, `FOOTBALL_DATA_TOKEN`, `JOB_SECRET`, `BETTER_AUTH_SECRET`,
  `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
  `BETTER_AUTH_URL` differs by environment: `http://localhost:5173` locally,
  `https://www.kingofcalcio.com` on Render.
- `import "dotenv/config"` must be the first import in the API entry point.
- Port: API on `Number(process.env.PORT) || 3001`. Vite dev proxy: `/api` → `http://localhost:3001`.
- Web uses `fetch` (no axios). Wrap it in a small typed helper that checks `response.ok`.
- Validate incoming request bodies at runtime (Zod). Types alone don't validate external data.
- The shell is zsh: avoid unmatched globs in commands (e.g. `rm -rf packages/*/node_modules`).
- Never pipe git commands through `tail`, `head` or `grep`: a pipe hides git's errors and
  replaces its exit code with the last command's. Always show git's full output and check its
  exit code before reporting success (e.g. confirm a push with `git status -sb` showing no "ahead").
- Test runner: **Vitest** in `apps/api`. Run with `npm run test -w apps/api`.
  Tests live in `apps/api/src/routes/__tests__/`. They hit the live DB (no mocks for the DB;
  only `better-auth` is mocked). Step 9 will add scoring/locking logic tests.
  Web UI tests: **Vitest** in `apps/web/src/__tests__/` (`npm run test -w apps/web`). They render
  components with `react-dom/server` (`renderToStaticMarkup`): no browser, no DOM library.
- Useful commands:
  - `npm run dev -w apps/api` / `npm run dev -w apps/web`
  - `npm run typecheck -w apps/api`
  - `npm run lint -w apps/web` / `npm run build -w apps/web` (the build also typechecks)
  - `npm run preview -w apps/web`
  - `npm run db:generate -w apps/api -- --name <description>` / `npm run db:migrate -w apps/api`
  - `npm run sync:fixtures -w apps/api` (also refreshes the Serie A table)
  - `npm run sync:standings -w apps/api` (Serie A table only)
  - `npm run score:results -w apps/api`
  - `npm run seed -w apps/api` / `npm run seed:clean -w apps/api` (dev only; needs `SEED_ALLOWED=true`)
  - `npm run test -w apps/api`
  - `npm run test -w apps/web`

## Game rules (source of truth)

- **Serie A only.** A "round" = a Serie A matchday (`matchday` in the API).
- **Predictions:** for each match the user enters an exact score (home goals, away goals).
  Both are required, integers 0–20. The outcome (home/draw/away) is derived from the score.
- **Scoring per match:** wrong outcome 0, correct outcome 1, exact score 3. No goal-difference tier.
- **Banker:** each user may mark one match per round as their banker. It doubles that match's
  points (max 6). Enforced by the database (see the data model).
- **Locking:** each match locks at its own kickoff. This is enforced on the server: reject
  create/update/banker changes when `now >= kickoff_at`. The banker can't be moved off or onto
  a started match.
- **Prediction window:** a match is open for predictions as soon as it's in our database
  with a kickoff time. "Round" is a grouping for display, not a gate.
- **Postponed matches** keep their original round. Points from a late-played match count
  toward that original round.
- **Cancelled/awarded matches:** void. Predictions score 0 and don't count. (Tentative; confirm
  with Alex if it matters.)
- **Current round** = the highest round whose earliest kickoff has passed (round 1 if none).
  Compute it; never store it. It must react to rescheduled fixtures.
- **Open round** = the round the **server** accepts predictions for (unchanged rule). Take the
  current round; if it still has any match with kickoff in the future, use it; otherwise use
  the next round (capped at the last round of the season). Before the season starts, round 1
  is always open.
  Exposed as `GET /api/rounds/open`. Response also carries `currentRound`,
  `currentRoundLastKickoffAt`, and `openRoundFirstKickoffAt` for client display logic.
- **Default round (client-side, `computeDisplayRound()` in `@footyprophet/shared`):**
  Used by **both** the fixtures page and the leaderboard's Round tab. Computed in the
  viewer's local time zone from the kickoff timestamps the API returns.
  - If the open round equals the current round (current still has future matches): default to
    the open round (normal case).
  - If the current round is fully kicked off: default to the **current** round until the end
    of the viewer's local calendar day of its last kickoff, **or** until the open round's first
    match kicks off — whichever is sooner. During this window a banner is shown on the
    fixtures page: "Round N is open for predictions →" linking to the next round.
  - After that window: default to the open round.
  - **`currentRoundLastKickoffAt`** intentionally excludes `postponed` and `cancelled` matches
    so a delayed fixture cannot hold an old round as the default for weeks.
  - **The server's acceptance rule is unchanged**: predictions for the open round are accepted
    during the entire grace-period window, even though the page displays the previous round.
- **Round states** (relative to the open round):
  - *Past*: rounds before the open round. Show final scores. Reserve layout space for
    per-match prediction + points display (added in step 7).
  - *Open*: the only round where prediction inputs appear (step 7). Show scores for locked
    matches, kickoff times for unlocked ones.
  - *Future*: rounds after the open round. Show fixtures and kickoff times only. Display a
    note that predictions aren't open yet.
- **Round navigation**: users can browse rounds 1–38 via Prev/Next buttons. Prev is disabled
  at round 1, Next at round 38. The round is in the URL (`/round/:n`) so refresh and back
  button work correctly.
  The arrows never move when the round changes: the title box is always as wide as
  "Round 38" (tabular-nums plus an invisible "Round 38" in the same grid cell), and the status
  block sits below the arrow row, left-aligned with the left arrow.
- **Round status** (`computeRoundStatusLine()` in shared): a status word plus a detail. It is
  the only explainer on the fixtures page (no separate hint line).

  | State | Status | Detail |
  |---|---|---|
  | Open | Open (`--good`) | "Pick one match for 2× points" ("2× points" in `--banker`); "Your 2× points match is locked in" once it has kicked off |
  | Upcoming | Upcoming | "Predictions open after Round N." (N = this round − 1) |
  | In progress (any past round) | In progress | "X of Y matches played" |
  | Finished, directly before the open round | Finished | "Round N is open" (`--accent-text`, plain text) |
  | Finished, older | Finished | "Jump to Round N →" (link to the open round) |

  Desktop: one line, "Status · detail". Mobile: always two lines (status, then detail), each
  one line tall even while loading, so the bar is the same height for every round.
  "Each match locks at kickoff" lives in the leaderboard's Scoring card and the home page's
  "How it works", not on the fixtures page.
- **Server enforcement**: the prediction endpoint (step 7) must reject predictions for any
  round other than the current open round — not just hide the inputs on the client.
- **Leaderboards:** always computed from `predictions.points`. Never stored as running totals.
  - Two views: **Season** and **Round**. The Round view default is determined by
    `computeDisplayRound()` (same grace-period logic as the fixtures page). The dropdown
    lists all 38 rounds; selecting a round beyond the open round shows "Round N hasn't
    started yet." (no predictions data exposed for future rounds).
  - Tiebreakers: total points → number of exact scores → number of correct outcomes →
    shared rank (equal values share a position).
  - Only users with at least one prediction appear.
  - Always show the signed-in user's own row (pinned) even if outside the visible list.
  - Late joiners start at 0 on the season board. The round board gives everyone a fresh start.
- **Access:** fixtures, results and leaderboards are public. Login is required only to predict.

## Data model (Postgres)

Already written in `apps/api/src/db/schema.ts` (check whether it has been migrated yet):

- `teams`: `id` (identity PK), `external_id` (unique, the API's team id), `name`, `short_name`,
  `tla` (nullable 3-letter code, e.g. "INT"; UI falls back to the first 3 letters of `short_name`),
  `crest_url` (nullable). Teams are never deleted; promoted teams are added as new rows.
- `matches`: `id`, `external_id` (unique), `season` (int, start year e.g. 2026), `round` (int),
  `home_team_id` / `away_team_id` (FK → teams), `kickoff_at` (timestamptz),
  `status` enum `match_status` (`scheduled | postponed | finished | cancelled`, default `scheduled`),
  `home_score` / `away_score` (nullable), `scored_at` (nullable; set when points are calculated).
  Index on `(season, round)`.

- `standings` (migration `0005`): the official Serie A table copied from football-data.org.
  `season`, `team_id` (FK → teams), `position`, `played`, `won`, `drawn`, `lost`, `goals_for`,
  `goals_against`, `goal_difference`, `points`, `updated_at`. Primary key `(season, team_id)`.
  Team form is **not** stored: it's computed per round from `matches` on read.

Already built (migration `0001_add-auth-tables` applied):

- Better Auth's tables (`user`, `session`, `account`, `verification`) with an extra nullable
  unique `username` column on `user`. Null until the user picks one on first login.
  Never show real Google names publicly; always use `username`.

Still to build:

- `predictions`: `id`, `user_id` (FK → user), `match_id` (FK → matches),
  `season` + `round` (copied from the match on insert; matches never change round),
  `home_goals` / `away_goals` (NOT NULL, CHECK 0–20), `is_banker` (bool, default false),
  `points` (nullable until scored), `result` (`exact | outcome | miss`, nullable until scored),
  timestamps.
  - `UNIQUE (user_id, match_id)`
  - Partial unique index: one banker per user per round:
    `UNIQUE (user_id, season, round) WHERE is_banker`

## API

Public:
- `GET /api/health`
- `GET /api/rounds/current` → `{ season, round }`
- `GET /api/rounds/:season/:round/matches`: fixtures, kickoff, status, scores. If the request
  is signed in, also include the user's prediction per match and the lock state.
- `GET /api/leaderboard/season?season=` and `GET /api/leaderboard/round?season=&round=`:
  include the signed-in user's own row when signed in.
- `GET /api/standings?season=` (season optional, defaults to latest): today's Serie A table,
  sorted by position. `rows` is empty before the first sync.
- `GET /api/rounds/:season/:round/form`: every team's form going into round N: 5 slots for
  rounds N-5 … N-1 by the round a match belongs to, finished matches only, oldest first;
  always exactly 5 slots per team; a `null` slot = no result for that round (a round before
  round 1, a postponed match not yet played, or every slot when N is after the open round).
  `fromRound` = N-5 (below 1 for rounds 1–5). The page doesn't call it for rounds after the
  open round.

Signed in:
- `/api/auth/*`: handled by Better Auth
- `GET /api/me`, `PATCH /api/me` (`{ username }`)
- `PUT /api/matches/:id/prediction` (`{ homeGoals, awayGoals }`): upsert; **409** if kicked off
- `PUT /api/rounds/:season/:round/banker` (`{ matchId }`): in one transaction, clear the old
  banker and set the new one

Jobs (protected by a secret header; triggered on a schedule by GitHub Actions; must be
**idempotent**: running twice changes nothing):
- `POST /api/jobs/sync-fixtures`: about daily. Upsert Serie A teams and matches by `external_id`.
  Catches postponements and kickoff changes. Also saves `home_score`/`away_score` for FINISHED
  matches so the fixtures page can show results immediately. `scored_at` and points are owned
  by the score-results job (step 8), not sync. Then refreshes the Serie A table (a failure
  fails the job).
- `POST /api/jobs/score-results`: every ~15 min. For matches past kickoff + ~2h and not yet
  scored, fetch the final score. If finished, store the score, compute every prediction's
  `points` and `result` (banker doubles), and set `scored_at`. Recalculating a match must also
  work (corrected results). Refreshes the Serie A table only if a match in the latest season
  was scored after the table's last update (self-healing; a refresh failure is reported as
  `standings: "failed"` but doesn't fail the job).

## Web app

- Mobile-first, works well on a phone browser. No native app.
- Predictions **autosave** per match, with a small "saved ✓" indicator. Score entry uses +/−
  steppers starting at 0-0.
- Matches that have kicked off are shown locked (the server still enforces it).
- Leaderboard page with Season / Round tabs. While a round is in progress, poll about every 60s
  (no websockets).
- Alex has delegated UI design to Claude: aim for a clean, modern, football-flavored look.

## UI design reference

Mockups live in `docs/design/` (PNG exports) and `docs/design/source/` (editable `.dc.html`
sources). Read them before building any UI step.

| Screen | Mobile | Desktop |
|---|---|---|
| Home / auth | `docs/design/home-mobile.png` | `docs/design/home-desktop.png` |
| Fixtures / predictions | `docs/design/source/FixturesFull-mobile.dc.html` | `docs/design/source/FixturesFull-desktop.dc.html` |
| Round leaderboard | `docs/design/round-leaderboard-mobile.png` | `docs/design/round-leaderboard-desktop.png` |
| Season leaderboard | `docs/design/season-leaderboard-mobile.png` | `docs/design/season-leaderboard-desktop.png` |
| Season board trophies | `docs/design/source/SeasonBoardTrophy-mobile.dc.html` | `docs/design/source/SeasonBoardTrophy-desktop.dc.html` |

### When to apply the design

Apply design tokens and component rules **as each step is built** (starting step 7). Full
visual polish (typography scale, spacing rhythm, iconography, animations) is saved for step 9.
Do not restyle existing pages in isolation — do it in step 9 as a single pass.

### Design tokens (CSS custom properties)

Define on `:root` and `[data-theme="dark"]`. Use these names everywhere — no raw hex values
in component styles.

```css
:root {
  --bg:       #F6F7F9;
  --surface:  #FFFFFF;
  --border:   #E3E6EA;
  --text:     #0F172A;
  --muted:    #5B6472;
  --accent:   #15803D;   /* accent bg (buttons, badges) */
  --accent-text: #15803D; /* accent on light surfaces */
  --banker:   #B45309;   /* banker highlight */
  --radius-card: 14px;
}

[data-theme="dark"] {
  --bg:       #0B1120;
  --surface:  #111827;
  --border:   #263041;
  --text:     #F1F5F9;
  --muted:    #A3ADBD;
  --accent:   #166534;   /* accent bg (darker for dark mode) */
  --accent-text: #4ADE80; /* accent text on dark surfaces */
  --banker:   #92400E;
}
```

Added with the fixtures redesign (in `App.css` / `Layout.css`; trophies in `Leaderboard.css`):

| Token | Light | Dark | Use |
|---|---|---|---|
| `--form-win` | `#15803D` | `#15803D` | W form box |
| `--form-draw` | `#6B7280` | `#4B5563` | D form box |
| `--form-loss` | `#DC2626` | `#B91C1C` | L form box |
| `--form-text` | `#FFFFFF` | `#FFFFFF` | letter on a form box |
| `--thead` | `#FAFBFC` | `#0F1623` | table header row |
| `--page-max-width` | `1280px` | | header, main and footer width on every page |
| `--trophy-gold` / `-outline` / `-text` | `#F5B82E` / `#A16207` / `#422006` | `#E2A82A` / `#8A5A0B` / `#422006` | rank 1 cup (season board) |
| `--trophy-silver` / `-outline` / `-text` | `#CBD5E1` / `#64748B` / `#1E293B` | `#AEBACB` / `#4B5563` / `#1E293B` | rank 2 cup |
| `--trophy-bronze` / `-outline` / `-text` | `#D08A4E` / `#8A4B1E` / `#3B1A06` | `#C07A40` / `#6B3A16` / `#2A1204` | rank 3 cup |
| `--trophy-shine` | `#FFFFFF` | `#FFFFFF` | highlight stroke on a cup |

The bronze number is dark, not the mockup's white (white on bronze is 2.8:1, too faint at 8.5 px).
Form colours are darker than the mockup's so the white letter stays readable. A round with no
result is an outlined `--border2` box with a `–` in `--muted`, so it can't be mistaken for a draw.

Font: **Inter** (system fallback: `ui-sans-serif, system-ui, sans-serif`).
Minimum tap target: **44 × 44 px** on every interactive element.

### Responsive layout

One device breakpoint: **640 px**. Desktop content is at most **1280 px** wide on every page
(`--page-max-width`); Account and Privacy keep their narrow reading column inside it.

- **< 640 px (mobile):** single-column match list, bottom navigation bar.
- **≥ 640 px (desktop):** side panels, wider layout. Reflow for tablets:
  ~2 match columns at 768 px, side panels wrap below the main content.

Fixtures page specifically:

| Width | Layout |
|---|---|
| < 640 px | stats card → compact Serie A table (top 5 + toggle, team codes) → cards |
| 640–1239 px | cards in columns of ≥ 330 px (1 at 640, 2 at 768, 3 from ~1100), full table below |
| ≥ 1240 px | 2 card columns + 460 px Serie A table side panel |

1240 px is a layout breakpoint, not a device one: below it, the card column would be narrower
than two 330 px cards. 330 px is the narrowest card whose team row fits; cards also use a
container query (`@container`, card < 314 px inside) to shrink the form boxes so they never
overlap the steppers (fits a 360 px phone).

Test at **390, 768, 1024, and 1280 px** widths before marking any UI step done.

### Dark mode

- Default to `prefers-color-scheme` on first visit.
- A toggle in the header lets users override; the choice is saved in `localStorage`
  under the key `theme` (`"light"` | `"dark"`).
- On load: read `localStorage.theme`; fall back to `window.matchMedia`.
- Apply by setting `data-theme="dark"` on `<html>` (or remove it for light).

### Match card structure (all states)

**Loading and round switches** (fixtures page):
- The card frames (`CardFrame`, the `<article>`) are keyed by position and stay mounted from
  the first load through every round switch; only their contents change. Each card's contents
  are keyed by match id, so a new match never inherits another's editing state.
- **First load:** 10 skeleton cards (`SkeletonCardContent`) with the real 5-row structure and
  classes, so they are exactly the size of real cards (230 px tall); the stat boxes show
  skeleton values. No "Loading…" text.
- **Matches are cached by round** (`matchesByRound`). Every response is stored under its own
  round and the page only shows the selected round's entry (`matchesForRound()`), so a late
  response for a round you've clicked past can never appear under another round's title.
  Only the newest request per round may write (`createRequestGuard()` in `roundRequests.ts`).
- **Round switch:** a cached round shows instantly and is refetched in the background (lock
  state, results). An uncached round shows skeleton contents in the same frames until it loads.
- **Prefetch:** once a round is on screen, the previous and next rounds' matches and form are
  fetched into the cache (`neighbourRounds()`), so Prev/Next is usually instant.
- The stat boxes are mounted once the signed-in state is known and never unmount after that.

Every card — open, locked, finished, or future — uses the same 5-row DOM so card heights
never shift between states. The only elements ever hidden are the `−`/`+` steppers, with
`visibility:hidden` (not `display:none`) so they keep their space.

```
Row 1: header  (min-height 36px) — kickoff / status text  |  badge or 2× button
Row 2: labels  (height 16px)     — "PICK" and "FT" column headers (always shown)
Row 3: home    (min-height 44px) — team label  |  [−] pick [+] ft-score
Row 4: away    (min-height 44px) — team label  |  [−] pick [+] ft-score
Row 5: footer  (min-height 44px) — status text  |  Done/Edit button (open only)
```

- **Header date** (`.card-when`): full date + status, 14 px, font-weight 600, `var(--muted)`.
  Format: `"Sat, Dec 6 · 11:45 AM"` (open), `"Sat, Dec 6 · Locked"`, `"Sat, Dec 6 · Full time"`,
  etc. No "· Saved" appended to the header.

- **Team label** (`TeamLabel.tsx`, shared by both card types): crest, short name, and under it
  - league position (`13th`): **current and open rounds only** (it's today's table);
  - form going into the viewed round: **always exactly 5 boxes**, never a single `–`. One box
    per previous round N-5 … N-1, oldest left, newest right. W/D/L letter on `--form-*`; a round
    with no result is an outlined box with a muted `–` inside.

    | Round | Boxes |
    |---|---|
    | 1 | – – – – – |
    | 2 | – – – – W (round 1 on the right) |
    | 3 | – – – W D |
    | 6+ | five results, e.g. W D L W W |
    | after the open round | – – – – – (fills in when the round opens; `formIsBlank()`) |
    | postponed, not yet played | – in that round's box |

  While loading or if the request fails, the five boxes are empty (`–`), so the card never
  changes size. Built by `buildTeamMeta()` (`apps/web/src/teamMeta.ts`), which the UI test renders.

- **Score column:** `[−][PICK][+][FT]` — all four elements always rendered.
  `−` and `+` steppers are `visibility:hidden` when not editing.
  The "PICK / FT" label row and the FT column are **always shown** on every card (open, locked,
  finished; current, past and future rounds). FT shows `–` in `var(--muted)` for each team until
  the match is finished, then the final score.
  The **user's pick** is always the large (20 px) number (`–` when there's none); the final score
  is smaller (16 px, muted) in the FT column.

- **Header right:**
  - Open: 2× banker toggle button
  - Finished: points badge — `+3 pts` / `+1 pt` / `0 pts` (muted) / `+6 pts` (amber banker)
  - Locked: nothing

- **Footer status text** (13 px, font-weight 600) by state:
  - Open, no pick yet: `'Set your prediction'` (muted)
  - Open, saving: `'Saving…'` (muted)
  - Open, saved and collapsed: `'Saved · tap Edit to change'` — "Saved" in `var(--good)`, rest muted
  - Open, saved and editing: `'Saved automatically'` (green)
  - Locked + pick: `'Waiting for result'` (muted)
  - Locked + no pick: `'No pick'` (muted)
  - Finished, exact score: `'Exact score'` (green)
  - Finished, correct result: `'Correct result'` (green)
  - Finished, wrong result: `'Wrong result'` (muted)
  - Finished, no pick: `'No pick'` (muted)
  - Append `'· 2× points'` in `--banker` colour whenever the card is the user's banker **and**
    they have a prediction — in ALL states (open, locked, finished).

- **Banker match:** amber `--banker-border` on the card in every state.
  2× toggle on open cards; banker **cannot be set or moved once its match has kicked off**.
  - API enforces this: `PUT /api/rounds/:season/:round/banker` returns 403 if the user's current
    2× match has already kicked off. The transaction also never clears `is_banker` on a prediction
    whose match has started — the flag is locked in place.
  - UI enforces this: once the 2× match kicks off, the 2× button on all other open cards is
    `disabled`. The footer status on those cards reads
    "Your 2× points match is locked in for this round."
  - The "· 2× points" suffix in the footer is shown on **locked and finished cards only**
    (not on open cards; the 2× button already communicates it there).

- **Points badge text:** `0 pts` (no plus sign for zero), `+1 pt` (singular), `+N pts` otherwise.
  Badge shown on finished matches for signed-in users (even with 0 pts / no prediction).

### Leaderboard ranking

Use **standard competition ranking** (1, 2, 3, 4, 4, 6 — gaps after ties) after applying
the tiebreaker chain: total points → number of exact scores → number of correct outcomes →
shared rank. The signed-in user's own row is **always visible**, pinned at the bottom of the
visible list when outside the top N, with their actual rank shown.

**Season board trophies** (`RankBadge.tsx`): ranks 1, 2 and 3 show a 30 px gold, silver or bronze
cup with the number inside; rank 4+ is a plain number centred in the same 30 px box. Driven by
the rank alone (`trophyTier()` in shared), so ties follow the ranking: two on rank 1 both get
gold and the next is 3rd (bronze, no silver). Screen readers hear "Rank N". Used in every rank
cell of the Season tab, pinned "you" rows included. The Round tab keeps plain numbers.

## Build order and status

1. ✅ Monorepo scaffold: api `/api/health` with shared `HealthResponse` type, web fetching it
   through the Vite proxy, TypeScript pinned.
2. ✅ Database: schema, Drizzle connection (`src/db/index.ts`), `drizzle.config.ts`, `db:generate` /
   `db:migrate` scripts. Migration `0000_premium_juggernaut.sql` applied to Neon.
3. ✅ Fixture sync job: `POST /api/jobs/sync-fixtures` (protected by `x-job-secret` header);
   `npm run sync:fixtures` for manual runs. Upserts teams + matches from football-data.org v4 `/competitions/SA/matches`.
4. ✅ Read endpoints (`GET /api/rounds/current`, `GET /api/rounds/open`, `GET /api/rounds/:season/:round/matches`) + matches page with round navigation, URL routing (`/round/:n`), and three round states (past / open / future).
5. ✅ Deploy: Vercel (web, repo root, `/api/*` rewrite to Render) + Render free tier (API) + Neon.
6. ✅ Auth: Better Auth + Google + username picker. Migration `0001_add-auth-tables` applied.
7. ✅ Predictions: upsert endpoint, banker endpoint, server-side locking, autosave UI.
   Also: sync saves scores for FINISHED matches; card status label driven by `status` field
   (`finished` → "Full time", locked non-finished → "Locked"); "This match has
   started · locked" shown when match kicks off mid-prediction; view-only past/future/signed-out
   views; Vitest integration tests for all prediction + banker edge cases (15 tests, all pass).
8. ✅ Scoring job + leaderboards + GitHub Actions schedules:
   - `scorePrediction()` pure function (exact=3, outcome=1, miss=0; ×2 for banker); 15 unit tests
   - `POST /api/jobs/score-results`: fetches scores from football-data.org, scores predictions,
     idempotent/recalculates on corrected results, voids cancelled/awarded matches
   - GitHub Actions cron every 15 min (`.github/workflows/score-results.yml`)
   - `GET /api/leaderboard/season?season=` and `/round?season=&round=`: aggregate points,
     tiebreak exact→outcome→username, standard competition ranks, ownRow always returned
   - Leaderboard page at `/leaderboard` and `/leaderboard/season`: Round/Season tabs, round picker
     dropdown, desktop aside card, mobile pinned "You" row, 60s polling while round in progress
   - Fixture cards show `+N pts` badge (green/amber/muted) and footer status (`Exact score` / `Correct result` / `Wrong result`) once scored
   - `npm run score:results -w apps/api` for manual runs
   - Fixtures redesign (FixturesFull mockups) ✅: official Serie A table (`standings`, synced by
     both jobs), per-round team form, league position, table side panel ≥ 1240 px / compact
     table on mobile, 1280 px page width on all pages
9. Polish: UI design pass, signed-out home page ✅, tests for the scoring/locking logic, README (from `docs/decisions.md`),
   demo video.

Target: playable v1 (steps 2–8) live by mid/late December; polish in early January.

## Open items and known issues

- **Database environments — dev branch vs production main:**
  - `apps/api/.env` (local) points at the **Neon dev branch** (`ep-solitary-lake-…`).
    This is a copy-on-write fork of production; local writes never touch the production DB.
  - Production (`DATABASE_URL` on Render) points at the **Neon main branch**.
  - **Running migrations:** run `npm run db:generate -w apps/api -- --name <desc>` and
    `npm run db:migrate -w apps/api` locally (applies to the dev branch). To apply the same
    migration to production, run once with the Neon main branch connection string:
    ```
    DATABASE_URL="<neon-main-url>" npm run db:migrate -w apps/api
    ```
    Then Render will pick it up on next deploy. Never run `drizzle-kit push`.
  - **Seed scripts** (dev only): `apps/api/.env` must have `SEED_ALLOWED=true` (never set
    this on Render). Scripts:
    - `npm run seed -w apps/api` — creates 8 fake users (`@seed.footyprophet.test`) with
      predictions on rounds 12 and 13, calls `scorePrediction()` directly, and prints an
      expected-vs-actual points table. Add `-- --me <username>` to also insert predictions
      for a real user (places them mid-table). Idempotent: wipes seed users first.
    - `npm run seed:clean -w apps/api` — removes only seed users and their predictions.
  - The seed verifies the leaderboard scenarios: two users tied on points/separated by exact
    count (carol vs dave, rank 3 vs 4), two users tied on everything (eve & frank, rank 5,5),
    one banker exact (+6 pts), one banker miss (0 pts), one user with no predictions (henry,
    absent from leaderboard).
- **UI polish backlog** — see section below; to be addressed in step 9.

## UI polish backlog

Items to fix in step 9's design pass. Add to this list as you notice things.

- **Sign-in button**: current plain `<button>` is off-brand. Must follow Google's official
  ["Sign in with Google" button guidelines](https://developers.google.com/identity/branding-guidelines):
  correct logo, font (Google Sans / Roboto), colours, border-radius, and padding. Use their
  pre-built HTML/CSS snippet or the Google Identity Services SDK button — do not hand-roll it.
- **Username display in header**: current `@username` text needs proper styling — size, weight,
  colour, and spacing relative to the sign-out button.
- **Full UI design pass** (step 9): clean, modern, football-flavoured look across all pages.

## Out of scope for v1

Private/custom leagues (the likely next feature, so keep leaderboard queries filterable),
goal-difference scoring tier, live in-match scores, native mobile app, other competitions,
monetization, betting odds.
