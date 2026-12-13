/**
 * Dev-only seed script.
 * Requires SEED_ALLOWED=true in .env.
 * Usage:
 *   npm run seed -w apps/api                        # seed + score
 *   npm run seed -w apps/api -- --me alex           # also add predictions for real user "alex"
 *   npm run seed -w apps/api -- --skip-score        # seed only, score manually via the job endpoint
 *   npm run seed -w apps/api -- --me alex --skip-score
 *
 * To score manually after --skip-score (API must be running on port 3001):
 *   curl -s -X POST http://localhost:3001/api/jobs/score-results \
 *     -H "x-job-secret: $(grep '^JOB_SECRET=' apps/api/.env | cut -d= -f2)"
 */
import 'dotenv/config';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index';
import { matches, predictions, user } from '../db/schema';
import { scoreResults } from '../jobs/scoreResults';

// ── Safety guard ──────────────────────────────────────────────────────────────

if (process.env.SEED_ALLOWED !== 'true') {
  console.error('ERROR: SEED_ALLOWED is not set to "true". Set it in apps/api/.env to run this script.');
  console.error('Never set SEED_ALLOWED on Render (production).');
  process.exit(1);
}

// Print DB host before writing anything
const dbUrl = process.env.DATABASE_URL ?? '';
const hostMatch = dbUrl.match(/@([^/:]+)/);
const dbHost = hostMatch ? hostMatch[1] : '(unknown)';
console.log(`\nConnecting to: ${dbHost}`);
console.log('Proceeding with seed...\n');

// ── Parse args ────────────────────────────────────────────────────────────────

const meArg = (() => {
  const idx = process.argv.indexOf('--me');
  return idx !== -1 ? (process.argv[idx + 1] ?? null) : null;
})();

const skipScore = process.argv.includes('--skip-score');

// ── Seed user definitions ─────────────────────────────────────────────────────

const SEED_DOMAIN = '@seed.footyprophet.test';

const SEED_USERS = [
  { id: 'seed_alice', username: 'alice_seed', name: 'Alice Seed' },
  { id: 'seed_bob',   username: 'bob_seed',   name: 'Bob Seed' },
  { id: 'seed_carol', username: 'carol_seed', name: 'Carol Seed' },
  { id: 'seed_dave',  username: 'dave_seed',  name: 'Dave Seed' },
  { id: 'seed_eve',   username: 'eve_seed',   name: 'Eve Seed' },
  { id: 'seed_frank', username: 'frank_seed', name: 'Frank Seed' },
  { id: 'seed_grace', username: 'grace_seed', name: 'Grace Seed' },
  // henry: no predictions — must not appear on leaderboard
  { id: 'seed_henry', username: 'henry_seed', name: 'Henry Seed' },
];

// ── Prediction plan ───────────────────────────────────────────────────────────
// Match IDs from rounds 12 and 13 (season 2026). Final scores:
//   m114  Napoli 1-0 Torino      (home win)
//   m116  Bologna 1-1 Udinese    (draw)
//   m118  Milan 5-1 Frosinone    (home win)
//   m119  Atalanta 4-4 Inter     (draw)
//   m121  Venezia 0-0 Bologna    (draw)
//   m124  Inter 4-0 Genoa        (home win)
//   m126  Sassuolo 0-0 Napoli    (draw)
//   m128  Como 3-0 Juventus      (home win)
//
// Expected leaderboard (season-wide):
//   Rank 1: alice  15 pts  4 exact  0 outcome  (banker exact +6)
//   Rank 2: bob    12 pts  4 exact  0 outcome
//   Rank 3: carol   9 pts  3 exact  0 outcome  <-- tied pts with dave, more exacts
//   Rank 4: dave    9 pts  2 exact  3 outcome  <-- tied pts with carol, fewer exacts; banker miss
//   Rank 5: eve     6 pts  2 exact  0 outcome  <-- tied with frank on everything
//   Rank 5: frank   6 pts  2 exact  0 outcome  <-- (→ next rank is 7)
//   Rank 7: grace   4 pts  0 exact  4 outcome
//   ---:    henry   (no predictions — absent from leaderboard)

// Format: [matchId, homeGoals, awayGoals, isBanker]
type PredRow = [number, number, number, boolean];

const PRED_PLAN: Record<string, PredRow[]> = {
  seed_alice: [
    [118, 5, 1, true],   // exact banker → 6 pts (2× exact)
    [114, 1, 0, false],  // exact → 3 pts
    [124, 4, 0, false],  // exact → 3 pts
    [128, 3, 0, false],  // exact → 3 pts
  ],
  seed_bob: [
    [118, 5, 1, false],  // exact → 3 pts
    [114, 1, 0, false],  // exact → 3 pts
    [124, 4, 0, false],  // exact → 3 pts
    [128, 3, 0, false],  // exact → 3 pts
  ],
  seed_carol: [
    [114, 1, 0, false],  // exact → 3 pts
    [124, 4, 0, false],  // exact → 3 pts
    [128, 3, 0, false],  // exact → 3 pts
  ],
  seed_dave: [
    [118, 5, 1, false],  // exact → 3 pts
    [114, 1, 0, false],  // exact → 3 pts
    [116, 2, 2, false],  // outcome (draw) → 1 pt
    [119, 1, 0, true],   // banker miss (predict home win, actual draw) → 0 pts (2× miss)
    [121, 1, 1, false],  // outcome (draw) → 1 pt
    [126, 2, 2, false],  // outcome (draw) → 1 pt
  ],
  seed_eve: [
    [114, 1, 0, false],  // exact → 3 pts
    [128, 3, 0, false],  // exact → 3 pts
  ],
  seed_frank: [
    [114, 1, 0, false],  // exact → 3 pts
    [128, 3, 0, false],  // exact → 3 pts
  ],
  seed_grace: [
    [116, 2, 2, false],  // outcome (draw) → 1 pt
    [119, 1, 1, false],  // outcome (draw, predict 1-1 actual 4-4) → 1 pt
    [121, 1, 1, false],  // outcome (draw) → 1 pt
    [126, 2, 2, false],  // outcome (draw) → 1 pt
  ],
  // henry: no entries → absent from leaderboard
};

// Predictions for --me user: 7 pts, 2 exact, 1 outcome → mid-table
const ME_PREDS: PredRow[] = [
  [114, 1, 0, false],  // exact → 3 pts
  [128, 3, 0, false],  // exact → 3 pts
  [121, 1, 1, false],  // outcome (draw) → 1 pt
];

// ── Step 1: wipe existing seed users (cascade-deletes their predictions) ──────

console.log('Removing existing seed users...');
const seedEmails = SEED_USERS.map(u => `${u.username}${SEED_DOMAIN}`);
const deleted = await db.delete(user).where(inArray(user.email, seedEmails)).returning({ id: user.id });
console.log(`  Removed ${deleted.length} seed user(s).`);

// ── Step 2: create seed users ─────────────────────────────────────────────────

console.log('Creating seed users...');
const now = new Date();
await db.insert(user).values(
  SEED_USERS.map(u => ({
    id: u.id,
    name: u.name,
    email: `${u.username}${SEED_DOMAIN}`,
    emailVerified: true,
    image: null,
    createdAt: now,
    updatedAt: now,
    username: u.username,
  })),
);
console.log(`  Created ${SEED_USERS.length} seed users.`);

// ── Step 3: load match metadata ───────────────────────────────────────────────

const allMatchIds = [...new Set(
  Object.values(PRED_PLAN).flatMap(rows => rows.map(r => r[0])),
)];
const matchRows = await db
  .select({
    id: matches.id,
    round: matches.round,
    season: matches.season,
  })
  .from(matches)
  .where(inArray(matches.id, allMatchIds));

const matchById = new Map(matchRows.map(m => [m.id, m]));

// ── Step 4: clear scored_at on seed matches ───────────────────────────────────
// scoreResults() skips matches where scored_at IS NOT NULL (unless scores changed).
// Clearing it here forces the job to re-score all predictions for these matches,
// including the new null-points rows we're about to insert.

await db
  .update(matches)
  .set({ scoredAt: null })
  .where(inArray(matches.id, allMatchIds));
console.log(`  Cleared scored_at on ${allMatchIds.length} match(es) so the scoring job will pick them up.`);

// ── Step 5: insert predictions (points and result left null) ──────────────────

type PredictionInsert = {
  userId: string;
  matchId: number;
  season: number;
  round: number;
  homeGoals: number;
  awayGoals: number;
  isBanker: boolean;
  points: null;
  result: null;
  createdAt: Date;
  updatedAt: Date;
};

console.log('Inserting predictions (unscored)...');

for (const [userId, rows] of Object.entries(PRED_PLAN)) {
  const toInsert: PredictionInsert[] = [];
  for (const [matchId, home, away, isBanker] of rows) {
    const m = matchById.get(matchId);
    if (!m) {
      console.warn(`  WARN: match id=${matchId} not found in DB — skipping`);
      continue;
    }
    toInsert.push({
      userId,
      matchId,
      season: m.season,
      round: m.round,
      homeGoals: home,
      awayGoals: away,
      isBanker,
      points: null,
      result: null,
      createdAt: now,
      updatedAt: now,
    });
  }
  if (toInsert.length > 0) {
    await db.insert(predictions).values(toInsert);
  }
}

// ── Step 6: --me predictions ──────────────────────────────────────────────────

if (meArg) {
  console.log(`\nAdding predictions for --me "${meArg}"...`);
  const [meUser] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.username, meArg));

  if (!meUser) {
    console.error(`  ERROR: No user with username "${meArg}" found. Skipping --me.`);
  } else {
    const mePredMatchIds = ME_PREDS.map(r => r[0]);
    await db
      .delete(predictions)
      .where(
        and(
          eq(predictions.userId, meUser.id),
          inArray(predictions.matchId, mePredMatchIds),
        ),
      );
    const toInsert: PredictionInsert[] = [];
    for (const [matchId, home, away, isBanker] of ME_PREDS) {
      const m = matchById.get(matchId);
      if (!m) continue;
      toInsert.push({
        userId: meUser.id,
        matchId,
        season: m.season,
        round: m.round,
        homeGoals: home,
        awayGoals: away,
        isBanker,
        points: null,
        result: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    await db.insert(predictions).values(toInsert);
    console.log(`  Added ${toInsert.length} unscored predictions for "${meArg}".`);
  }
}

// ── Step 7: score via the same function the job endpoint uses ─────────────────

if (skipScore) {
  console.log('\n--skip-score set. Predictions inserted but not scored.');
  console.log('Trigger scoring manually while the API is running (port 3001):');
  console.log();
  console.log('  curl -s -X POST http://localhost:3001/api/jobs/score-results \\');
  console.log('    -H "x-job-secret: $(grep \'^JOB_SECRET=\' apps/api/.env | cut -d= -f2)"');
  console.log();
} else {
  console.log('\nScoring via scoreResults()...');
  const { matchesUpdated, predictionsScored } = await scoreResults();
  console.log(`  Updated ${matchesUpdated} match(es), scored ${predictionsScored} prediction(s).`);
}

// ── Step 8: print expected vs actual table ────────────────────────────────────

console.log('\n─── Expected vs actual points ───────────────────────────────\n');

if (skipScore) {
  console.log('(Scoring was skipped — all points will read 0 until the job runs)\n');
}

console.log('User          │ Pts │ Exact │ Outcome │ Notes');
console.log('──────────────┼─────┼───────┼─────────┼────────────────────────');

const expected: Record<string, { pts: number; exact: number; outcome: number; notes: string }> = {
  alice_seed: { pts: 15, exact: 4, outcome: 0, notes: 'Rank 1 · banker exact (+6)' },
  bob_seed:   { pts: 12, exact: 4, outcome: 0, notes: 'Rank 2' },
  carol_seed: { pts:  9, exact: 3, outcome: 0, notes: 'Rank 3 · tied pts with dave, more exacts' },
  dave_seed:  { pts:  9, exact: 2, outcome: 3, notes: 'Rank 4 · banker miss (0)' },
  eve_seed:   { pts:  6, exact: 2, outcome: 0, notes: 'Rank 5 (tied with frank)' },
  frank_seed: { pts:  6, exact: 2, outcome: 0, notes: 'Rank 5 (tied with eve)' },
  grace_seed: { pts:  4, exact: 0, outcome: 4, notes: 'Rank 7' },
  henry_seed: { pts:  0, exact: 0, outcome: 0, notes: 'No preds — absent' },
};

const allSeedUserIds = SEED_USERS.map(u => u.id);
const actualPreds = await db
  .select({
    userId: predictions.userId,
    points: predictions.points,
    result: predictions.result,
  })
  .from(predictions)
  .where(inArray(predictions.userId, allSeedUserIds));

const actualByUser = new Map<string, { pts: number; exact: number; outcome: number }>();
for (const p of actualPreds) {
  const u = actualByUser.get(p.userId) ?? { pts: 0, exact: 0, outcome: 0 };
  u.pts += p.points ?? 0;
  if (p.result === 'exact') u.exact++;
  if (p.result === 'outcome') u.outcome++;
  actualByUser.set(p.userId, u);
}

for (const su of SEED_USERS) {
  const exp = expected[su.username];
  const act = actualByUser.get(su.id) ?? { pts: 0, exact: 0, outcome: 0 };
  const ptsOk     = skipScore ? '?' : (exp.pts     === act.pts     ? '✓' : `✗ (got ${act.pts})`);
  const exactOk   = skipScore ? '?' : (exp.exact   === act.exact   ? '✓' : `✗ (got ${act.exact})`);
  const outcomeOk = skipScore ? '?' : (exp.outcome === act.outcome ? '✓' : `✗ (got ${act.outcome})`);
  console.log(
    `${su.username.padEnd(13)} │ ${String(exp.pts).padStart(2)} ${ptsOk.padEnd(8)} │  ${exp.exact} ${exactOk.padEnd(8)} │    ${exp.outcome} ${outcomeOk.padEnd(8)} │ ${exp.notes}`,
  );
}

console.log('\nSeed complete.\n');
process.exit(0);
