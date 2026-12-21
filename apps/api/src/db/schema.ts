import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const matchStatus = pgEnum('match_status', [
  'scheduled',
  'postponed',
  'finished',
  'cancelled',
]);

export const teams = pgTable('teams', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  externalId: integer('external_id').notNull().unique(),
  name: text('name').notNull(),
  shortName: text('short_name').notNull(),
  tla: text('tla'), // three-letter code, e.g. "INT"; nullable because the API may omit it
  crestUrl: text('crest_url'),
});

// ── Better Auth tables ────────────────────────────────────────────────────────
// Column names follow our snake_case convention; TypeScript fields are camelCase.
// Better Auth manages name/email/emailVerified/image/timestamps automatically.
// username is our addition: null until the user picks one after first login.

export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull(),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  username: text('username').unique(),
  usernameChangedAt: timestamp('username_changed_at', { withTimezone: true }),
  kitPattern: text('kit_pattern'),
  kitPrimary: text('kit_primary'),
  kitSecondary: text('kit_secondary'),
  kitText: text('kit_text'),
});

export const session = pgTable('session', {
  id: text('id').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
});

export const account = pgTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  password: text('password'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
});

export const verification = pgTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});

// ── Game tables ───────────────────────────────────────────────────────────────

export const matches = pgTable('matches', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  externalId: integer('external_id').notNull().unique(),
  season: integer('season').notNull(),
  round: integer('round').notNull(),
  homeTeamId: integer('home_team_id').notNull().references(() => teams.id),
  awayTeamId: integer('away_team_id').notNull().references(() => teams.id),
  kickoffAt: timestamp('kickoff_at', { withTimezone: true }).notNull(),
  status: matchStatus('status').notNull().default('scheduled'),
  homeScore: integer('home_score'),
  awayScore: integer('away_score'),
  scoredAt: timestamp('scored_at', { withTimezone: true }),
}, (table) => [
  index('matches_season_round_idx').on(table.season, table.round),
]);

// Official Serie A table, copied from football-data.org's standings endpoint.
// One row per team per season. The composite primary key (season, team_id) means
// a re-sync updates the existing row instead of adding a duplicate.
// Form (last 5 results) is NOT stored: it is computed from `matches` on read.
export const standings = pgTable('standings', {
  season: integer('season').notNull(),
  teamId: integer('team_id').notNull().references(() => teams.id),
  position: integer('position').notNull(),
  played: integer('played').notNull(),
  won: integer('won').notNull(),
  drawn: integer('drawn').notNull(),
  lost: integer('lost').notNull(),
  goalsFor: integer('goals_for').notNull(),
  goalsAgainst: integer('goals_against').notNull(),
  goalDifference: integer('goal_difference').notNull(),
  points: integer('points').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.season, table.teamId] }),
]);

// ── Prediction tables ─────────────────────────────────────────────────────────

export const predictionResult = pgEnum('prediction_result', ['exact', 'outcome', 'miss']);

export const predictions = pgTable('predictions', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  userId: text('user_id').notNull().references(() => user.id, { onDelete: 'cascade' }),
  matchId: integer('match_id').notNull().references(() => matches.id),
  season: integer('season').notNull(),
  round: integer('round').notNull(),
  homeGoals: integer('home_goals').notNull(),
  awayGoals: integer('away_goals').notNull(),
  isBanker: boolean('is_banker').notNull().default(false),
  points: integer('points'),
  result: predictionResult('result'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [
  index('predictions_match_id_idx').on(table.matchId),
  uniqueIndex('predictions_user_match_idx').on(table.userId, table.matchId),
  uniqueIndex('predictions_one_banker_idx')
    .on(table.userId, table.season, table.round)
    .where(sql`${table.isBanker} = true`),
  check('home_goals_range', sql`${table.homeGoals} >= 0 AND ${table.homeGoals} <= 20`),
  check('away_goals_range', sql`${table.awayGoals} >= 0 AND ${table.awayGoals} <= 20`),
]);
