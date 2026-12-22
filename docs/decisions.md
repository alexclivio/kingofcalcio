# Architecture decisions

## Use `pg` (node-postgres) driver instead of `@neondatabase/serverless`

The banker swap requires reading the current banker and writing the new one atomically — an interactive transaction (BEGIN / do work / COMMIT). The Neon serverless driver doesn't support interactive transactions over HTTP; it only supports single-query execution. `pg` uses a persistent TCP connection and supports full transaction control.

Alternatives considered: `@neondatabase/serverless` (rejected — no interactive transactions), Prisma (rejected — heavier ORM, more magic).

---

## Single `/v4/competitions/SA/matches` request to sync both teams and matches

Each match in the response embeds the full home and away team objects (id, name, shortName, crest). This means one API call gives us everything needed to upsert both tables. With a 10 req/min free-tier limit, minimising requests matters.

Alternatives considered: separate `/teams` and `/matches` calls (two requests instead of one, same data).

---

## Season stored as the start year (integer)

The 2024/25 Serie A season is stored as `2024`. This matches how football-data.org identifies seasons (`startDate: "2024-08-01"`) and how fans refer to them. It's a simple integer, easy to filter on, and unambiguous for single-calendar-year competitions if we ever add one.

Alternatives considered: storing the full `startDate` string (more bytes, awkward to filter), a separate `seasons` table (unnecessary indirection for now).

---

## Upsert with `ON CONFLICT DO UPDATE` (the `excluded` pattern)

Both `sync-fixtures` and future jobs run on a schedule and must be idempotent — running twice should produce the same result as running once. `INSERT ... ON CONFLICT (external_id) DO UPDATE SET col = excluded.col` handles this in a single query: insert if new, update if already exists. `excluded` is a Postgres pseudo-table that holds the row that *would have been inserted* but conflicted.

Alternatives considered: SELECT then INSERT/UPDATE ("upsert by hand") — two round-trips, race-prone under concurrent writes.

---

## `drizzle-kit migrate` over `drizzle-kit push`

`push` applies schema changes directly to the database without generating a migration file — convenient locally but leaves no audit trail and can't be run in CI or against production safely. `generate` + `migrate` creates a versioned SQL file in `apps/api/drizzle/` that is committed to git, reviewed before deployment, and applied exactly once.

---

## Vercel + Render hosting: same-origin via rewrite

The web app is on Vercel and the API is on Render. Without a rewrite, every `fetch('/api/...')` call would be cross-origin, requiring CORS headers and preventing `httpOnly` cookies from being sent (browsers block cross-origin cookies by default). Instead, `vercel.json` rewrites `/api/*` to the Render URL server-side, so the browser only ever talks to the Vercel domain — same-origin, cookies included automatically.

Important details: Vercel builds from the **repo root** (Root Directory left blank in the dashboard). `vercel.json` must be at the repo root; a `vercel.json` inside `apps/web` is ignored. `BETTER_AUTH_URL` must be the canonical public URL (`https://www.kingofcalcio.com` in production), not the Render URL — Better Auth uses it to construct OAuth callback URLs.

Alternatives considered: a single host for both (simpler but costs money), CORS + credentials on cross-origin fetches (messy cookie handling, doesn't work for `sameSite: lax` by default).

---

## Better Auth for authentication

Better Auth is a self-hosted TypeScript auth library that runs inside the Express app. It handles the OAuth dance with Google, session management (httpOnly cookies, `session` table), and user creation. It was chosen over Auth.js (NextAuth) because Auth.js is tightly coupled to Next.js / Edge Functions and doesn't integrate cleanly with a plain Express API.

The `toNodeHandler` adapter converts Better Auth's Fetch-based handler to a Node.js `(req, res)` handler. It must be mounted **before** `express.json()` because it handles its own body parsing. In Express 5 (which changed wildcard path syntax), it is mounted via regex: `app.all(/^\/api\/auth/, toNodeHandler(auth))`.

Alternatives considered: Auth.js (rejected — Next.js-centric), Firebase Auth (rejected — vendor lock-in, adds a Google dependency we don't control), hand-rolling JWT auth (rejected — too much to get right securely).

---

## Usernames stored and compared lowercase

Usernames are lowercased before being written to the database (`PATCH /api/me` calls `.toLowerCase()`). This prevents "Alex" and "alex" from being two different accounts and avoids the need for a case-insensitive unique index. Users type whatever case they like; it's silently normalised.

Alternatives considered: case-sensitive uniqueness (confusing UX — "Alex" and "ALEX" would appear different), `UNIQUE (lower(username))` functional index (correct but adds schema complexity; unnecessary since we normalise on write).

---

## CSS custom properties for design tokens, with light/dark themes

All colour values are stored as CSS custom properties on `:root` (light) and
`[data-theme="dark"]` (dark). Component styles reference only the token names (`var(--accent)`)
— never raw hex values. This means a theme switch or a colour-system change touches one place
only. `data-theme` is set on `<html>` so the attribute cascades to every element automatically.

Dark mode defaults to `prefers-color-scheme`, is overridable via a header toggle, and the
override is persisted in `localStorage` so it survives navigation.

Alternatives considered: a CSS-in-JS solution (more runtime overhead, overkill for this scale),
Tailwind dark-mode variant (would work, but we're not using Tailwind).

---

## Single breakpoint at 640 px, mobile-first

The design has two distinct layouts (mobile and desktop) with one breakpoint at 640 px.
Below 640 px: single column, bottom nav. At 640 px+: side panels, wider match list.
Mobile-first means the base CSS is the mobile layout and `@media (min-width: 640px)` adds
the desktop layout on top. Test widths: 390, 768, 1024, 1280 px.

Alternatives considered: multiple breakpoints (unnecessary complexity for a two-layout design).

---

## Prediction card: collapsed state after first save, never treat untouched 0–0 as a prediction

Collapsing the card after a save (`INT 2–1 MIL · Saved ✓ · Edit`) keeps the round view
scannable — users can see all their picks at a glance without every card being expanded.
The Edit affordance makes it obvious how to change a pick.

An untouched 0–0 is explicitly not a prediction. The card starts at "– –" so users must
actively interact before anything is saved. This prevents ghost 0–0 predictions from users
who browsed without intending to predict.

---

## Standard competition ranking (1, 2, 3, 4, 4, 6) on leaderboards

Ties share the lower rank number and the next rank skips the gap — the same convention used
in sports leagues globally. This is more natural than dense ranking (1, 2, 3, 4, 4, 5) for
a game context. Implemented purely in the query; never stored.

---

## Single Neon database for dev and production (temporary)

There is currently one Neon database shared by local development and production. This is acceptable while there are no real users, but it means local dev writes (fixture syncs, test predictions) pollute the live data. Before real users join, the plan is to create a Neon branch (`dev`) from the Neon console and point the local `DATABASE_URL` at it. Neon branches are copy-on-write forks — they start with the current schema and data but diverge independently.

Alternatives considered: a local Postgres container (requires Docker, more setup), a separate Neon project (fine but requires running migrations twice).

---

## Serie A table: store the official standings instead of computing them

The fixtures page shows the league table and each team's position. We copy football-data.org's
`/competitions/SA/standings` into a `standings` table (one row per team per season, composite
primary key `(season, team_id)` so a re-sync updates rows instead of duplicating them).

Why: the official table applies Serie A's head-to-head tiebreakers and any points deductions.
A table computed from our own `matches` would be simpler (no new table, no extra API call) but
occasionally wrong, and a wrong league table is very visible.

Alternatives considered: computing the table in SQL from `matches` (rejected for the reason above).

---

## Team form is per round, computed from our matches

Each match card shows the two teams' form **going into that round**: for round N, their
results in rounds N-5 … N-1. It's computed on read by a pure `computeRoundForm()` from our own
finished matches; nothing is stored. (The API's `form` field is `null` on the v4 free tier.)

- **By round, not by date.** A slot belongs to the round the match was scheduled in, so a
  postponed match played weeks later fills its own round's slot.
- **Five fixed slots**, oldest on the left, round N-1 on the right. A round with no finished
  match (e.g. postponed, not yet played) is a hollow box, visually distinct from a draw.
  Cancelled/awarded matches are void in our game, so they don't count either.
- **Rounds 1–5** show a single "–": there aren't five previous rounds.
- **League position** is today's table, so it's shown only on the current and open rounds
  and hidden on past (and future) rounds, where it would be misleading.

Changed from the first version, which showed every team's latest five results on every
round. On a past round that described matches played *after* it, which is wrong for a page
about that round.

Alternatives considered: storing form per team per round (more data to keep in sync with
rescheduled/corrected results, for something cheap to compute); left-padding missing results
(hides *which* round is missing).

---

## Separate endpoints for the table and for form

- `GET /api/standings?season=`: today's table. Doesn't depend on the round, so the fixtures
  page fetches it once per season.
- `GET /api/rounds/:season/:round/form`: every team's form going into round N, fetched for
  the round being viewed. `teams` is `null` for rounds 1–5.

Neither is folded into `GET /api/rounds/:season/:round/matches`: that endpoint and the
leaderboard stay unchanged, and each piece can be cached/refetched on its own schedule.
`teams` also gained a nullable `tla` column (e.g. "INT") for the compact mobile table; the UI
falls back to the first three letters of the short name when it's missing.

---

## When the standings refresh

- **Daily fixture sync:** always refreshes the table after upserting teams. A failure fails the
  job so it shows up in GitHub Actions.
- **Score-results job (every 15 min):** refreshes only if a match in the latest season was
  scored after the table was last updated. Comparing timestamps, instead of "did this run score
  anything?", makes it self-healing: if a refresh fails, the table stays older than the scored
  match and the next run retries. A refresh failure is reported (`standings: "failed"`) but
  doesn't fail the job, because the scores are already saved. Usually 0 extra requests, at most
  1, well within the 10/minute limit.
- The API response is validated with Zod before anything is written.

---

## Fixtures layout: 1280 px pages, Serie A table side panel from 1240 px

- **1280 px max width on every page** (header, main, footer), set once as `--page-max-width`
  so pages can't drift apart. Account and Privacy keep their narrow reading column inside it.
- **Cards use `repeat(auto-fill, minmax(330px, 1fr))`**: as many columns as fit, never
  narrower than 330 px, the narrowest card whose team row (name, position, 5 form boxes) still
  fits next to the score steppers. Result: 1 column at 640 px, 2 at 768 px, 3 from ~1100 px.
- **Side panel from 1240 px.** The 460 px table panel plus two 330 px card columns needs about
  1240 px. Below that the table wraps under the cards (the "side panels wrap below" rule);
  under 640 px a compact top-5 table sits above the cards instead. 1240 is a layout breakpoint
  derived from content sizes, not a new device breakpoint.
- **Container query on each card** shrinks the form boxes when the card itself is narrow
  (under 314 px inside), so a 360 px phone still fits. A container query was chosen over a
  media query because the card's width depends on the grid, not just the viewport.

Alternatives considered: a fixed 2-column card grid (overflows at 640–720 px); a media-query
breakpoint at 1024 px for the panel (cards too narrow beside it at 1024).

---

## Season board trophies come from the rank, not the row position

- Ranks 1–3 on the **season** board show a gold, silver or bronze cup (`RankBadge`); the round
  board keeps plain numbers, because a single round is too small a sample to celebrate.
- The cup is picked from the **competition rank** the API already returns (`trophyTier(rank)`),
  not from the row's position in the list. So ties follow the existing ranking for free: two
  players tied 1st both get gold and the next player is 3rd with bronze, with no silver.
  Using the row index would have given the second tied player a silver cup for the same score.
- `assignRanks()` moved from the leaderboard route into `lib/assignRanks.ts` (unchanged), so
  the tie test can run it without a database.
- Colours are `--trophy-*` tokens. The bronze number is dark rather than the mockup's white:
  white on bronze is 2.8:1 contrast, too faint for an 8.5 px digit.
- Screen readers hear "Rank N" from visually hidden text; the SVG cup is `aria-hidden`.

Alternatives considered: an emoji (🥇, looks different on every OS and can't be themed); a
coloured circle (reads as a status badge rather than a trophy).

---

## The form "–" is decided by round numbers, not by the form request

- **Rule:** rounds 1–5 and every round after the open round show a single "–" under the team
  name instead of five form boxes; open and past rounds from 6 on show the boxes. The line is
  kept either way, so card layout doesn't change. League position still shows on the current
  and open rounds only.
- **Why future rounds get "–":** their five-round window includes rounds not played yet, so
  the boxes would be mostly hollow and suggest missing data rather than "not played".
- **The bug this fixes:** the page only showed "–" when the form request came back saying
  "no form for this round". If the request failed (e.g. an API without the endpoint, like a
  stale local server, or a cold Render instance timing out), the line was hidden and rounds
  1–5 showed nothing. Whether a round has form is known from the round number and the open
  round, so the page now decides it itself (`roundHasForm()` in shared) and skips the request
  for those rounds. A failed request now only hides the boxes on rounds that have them.
- The API is unchanged: `/form` still returns `teams: null` for rounds 1–5. Making it also
  return `null` for future rounds would need the open round on the server, for a case the
  page no longer asks about.
- **UI test:** `apps/web/src/__tests__/teamLabel.test.tsx` renders `TeamLabel` with
  `react-dom/server` for rounds 3, 5, 16, 18, 20 and 38. Vitest was already the API's runner
  (same version, so nothing new is installed); no DOM library or browser is needed for
  checking rendered markup.

Alternatives considered: React Testing Library + jsdom (two new dev dependencies for checks
that static markup already covers); a server-side rule in the API (couples a display rule to
the open round on every request).

---

## Team form is always five boxes (replaces the single "–")

- **Rule:** every team label shows exactly five form boxes, one per previous round, oldest on
  the left, newest on the right. A box whose round has no result shows a muted "–" in an
  outlined box (a draw is solid grey with a white D, so the two can't be confused).
  - Round 1: – – – – –. Round 2: – – – – W. Round 3: – – – W D. Round 6 on: five results.
  - Any round after the open round: – – – – –; form fills in when the round opens.
  - A postponed match not yet played: "–" in that round's box.
- **Why:** a fixed five-box strip reads the same on every card and every round, and early
  rounds still show what *has* happened (round 3 shows rounds 1 and 2) instead of hiding it.
- **API:** `GET /api/rounds/:season/:round/form` now always returns every team with five slots;
  `teams` is never `null` and `fromRound` is N-5 even when that's below 1 (those slots are
  null). Rounds after the open round return all-null slots, so the API and the page agree;
  `formIsBlank(round, openRound)` in shared is the one rule both use.
- **Loading / failed request:** five empty boxes, so the card layout never changes and no
  state ever renders a different shape. Same reasoning as the previous entry (don't let the
  request decide the layout), applied to every round.
- **Screen readers:** one sentence per strip ("Form, rounds 1 to 2: won, drew"), leaving out
  slots before round 1; round 1 reads "Form: no previous rounds".

Supersedes "The form '–' is decided by round numbers" and the "rounds 1–5 show '–'" part of
"Team form is per round".

---

## Fixtures page: card frames stay mounted, matches cached by round, neighbours prefetched

- **What:** the card frames and stat boxes stay mounted with the same layout between rounds;
  only their contents update. A round that hasn't loaded yet (including the very first load)
  shows skeleton contents with the same structure and classes as real cards, so the same size.
- **Frames:** the `<article>` is keyed by position (0–9) and the card inside it by match id.
  React keeps the frames, so nothing below them moves, while each match still gets fresh
  editing state.
- **Never the wrong round's matches:** responses are cached by the round they belong to and
  the page only ever shows the selected round's own entry. Clicking quickly through rounds can
  leave older requests in flight; when they land they fill their own round's cache slot (useful
  if you go back) but can't appear under the current title. Within a round, only the newest
  request may write, so an older response can't overwrite a newer one. Tested by holding back
  an older round's response in a real browser, and by unit tests on `roundRequests.ts`.
- **Prefetch:** after a round loads, the previous and next rounds' matches and form are
  fetched, so Prev/Next usually shows instantly. A cached round is still refetched when you
  open it, so lock state and results are never older than the visit.
- **Stat boxes** mount once the signed-in state is known (signed-out users don't have them, so
  reserving space before then would shift the layout for them instead).

Alternatives considered: keeping the previous round's cards on screen (dimmed) while the next
one loads (it showed one round's matches under another round's title); cancelling superseded
requests with `AbortController` (also works, but the late responses are worth keeping as cache).
