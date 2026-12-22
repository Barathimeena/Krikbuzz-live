import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface HighlightItem {
  seq: number;
  label: string;
  description: string;
  over: string;
  type: 'wicket' | 'six' | 'four' | 'milestone';
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('fan'),
  favouriteTeams: jsonb('favourite_teams').$type<string[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const matches = pgTable('matches', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  series: text('series').notNull(),
  venue: text('venue').notNull(),
  format: text('format').notNull().default('T20'),
  oversPerInnings: integer('overs_per_innings').notNull().default(20),
  status: text('status').notNull().default('upcoming'),
  scheduledAt: timestamp('scheduled_at').notNull(),
  teamAName: text('team_a_name').notNull(),
  teamAShort: text('team_a_short').notNull(),
  teamALogo: text('team_a_logo').notNull(),
  teamAColor: text('team_a_color').notNull(),
  teamBName: text('team_b_name').notNull(),
  teamBShort: text('team_b_short').notNull(),
  teamBLogo: text('team_b_logo').notNull(),
  teamBColor: text('team_b_color').notNull(),
  currentInnings: integer('current_innings').notNull().default(1),
  targetScore: integer('target_score'),
  winner: text('winner'),
  tossSummary: text('toss_summary'),
  lastSeq: integer('last_seq').notNull().default(0),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const innings = pgTable(
  'innings',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    inningsNumber: integer('innings_number').notNull(),
    battingTeam: text('batting_team').notNull(),
    bowlingTeam: text('bowling_team').notNull(),
    runs: integer('runs').notNull().default(0),
    wickets: integer('wickets').notNull().default(0),
    legalBalls: integer('legal_balls').notNull().default(0),
    extrasWides: integer('extras_wides').notNull().default(0),
    extrasNoBalls: integer('extras_no_balls').notNull().default(0),
    extrasByes: integer('extras_byes').notNull().default(0),
    extrasLegByes: integer('extras_leg_byes').notNull().default(0),
    striker: text('striker').notNull(),
    nonStriker: text('non_striker').notNull(),
    bowler: text('bowler').notNull(),
    partnershipRuns: integer('partnership_runs').notNull().default(0),
    partnershipBalls: integer('partnership_balls').notNull().default(0),
    isComplete: boolean('is_complete').notNull().default(false),
    summaryHighlights: jsonb('summary_highlights').$type<string[]>().notNull().default([]),
  },
  (table) => [uniqueIndex('innings_match_num_idx').on(table.matchId, table.inningsNumber)],
);

export const playerStats = pgTable(
  'player_stats',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    inningsNumber: integer('innings_number').notNull(),
    playerName: text('player_name').notNull(),
    team: text('team').notNull(),
    role: text('role').notNull(),
    runsScored: integer('runs_scored').notNull().default(0),
    ballsFaced: integer('balls_faced').notNull().default(0),
    fours: integer('fours').notNull().default(0),
    sixes: integer('sixes').notNull().default(0),
    isOut: boolean('is_out').notNull().default(false),
    dismissalText: text('dismissal_text'),
    battingOrder: integer('batting_order').notNull().default(0),
    ballsBowled: integer('balls_bowled').notNull().default(0),
    runsConceded: integer('runs_conceded').notNull().default(0),
    wicketsTaken: integer('wickets_taken').notNull().default(0),
    wides: integer('wides').notNull().default(0),
    noBalls: integer('no_balls').notNull().default(0),
  },
  (table) => [
    uniqueIndex('player_stats_unique_idx').on(
      table.matchId,
      table.inningsNumber,
      table.playerName,
      table.role,
    ),
  ],
);

export const deliveries = pgTable(
  'deliveries',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    ballInOver: integer('ball_in_over').notNull(),
    outcome: text('outcome').notNull(),
    runsBat: integer('runs_bat').notNull().default(0),
    runsExtra: integer('runs_extra').notNull().default(0),
    totalRuns: integer('total_runs').notNull().default(0),
    extraType: text('extra_type'),
    isLegal: boolean('is_legal').notNull().default(true),
    isWicket: boolean('is_wicket').notNull().default(false),
    wicketKind: text('wicket_kind'),
    batter: text('batter').notNull(),
    nonStriker: text('non_striker').notNull(),
    bowler: text('bowler').notNull(),
    scoreAfter: integer('score_after').notNull(),
    wicketsAfter: integer('wickets_after').notNull(),
    legalBallsAfter: integer('legal_balls_after').notNull(),
    commentaryEn: text('commentary_en').notNull(),
    commentaryTa: text('commentary_ta').notNull(),
    aiCommentaryStatus: text('ai_commentary_status').notNull().default('pending'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('deliveries_match_seq_idx').on(table.matchId, table.seq)],
);

export const predictions = pgTable(
  'predictions',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    innings: integer('innings').notNull(),
    over: integer('over').notNull(),
    bucket: text('bucket').notNull(),
    actualRuns: integer('actual_runs'),
    pointsAwarded: integer('points_awarded'),
    isCorrect: boolean('is_correct'),
    scoredAt: timestamp('scored_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('predictions_unique_user_over_idx').on(
      table.matchId,
      table.userId,
      table.innings,
      table.over,
    ),
  ],
);

export const leaderboardScores = pgTable(
  'leaderboard_scores',
  {
    id: serial('id').primaryKey(),
    matchId: text('match_id')
      .notNull()
      .references(() => matches.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    totalPoints: integer('total_points').notNull().default(0),
    correctPredictions: integer('correct_predictions').notNull().default(0),
    totalPredictions: integer('total_predictions').notNull().default(0),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('leaderboard_match_user_idx').on(table.matchId, table.userId)],
);

export const chatMessages = pgTable('chat_messages', {
  id: serial('id').primaryKey(),
  matchId: text('match_id')
    .notNull()
    .references(() => matches.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  userName: text('user_name').notNull(),
  userRole: text('user_role').notNull().default('fan'),
  text: text('text').notNull(),
  moderationStatus: text('moderation_status').notNull().default('approved'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const matchInsights = pgTable('match_insights', {
  id: serial('id').primaryKey(),
  matchId: text('match_id')
    .notNull()
    .references(() => matches.id, { onDelete: 'cascade' })
    .unique(),
  winProbTeamA: integer('win_prob_team_a').notNull().default(50),
  winProbTeamB: integer('win_prob_team_b').notNull().default(50),
  projectedScore: integer('projected_score').notNull().default(168),
  factors: jsonb('factors').$type<string[]>().notNull().default([]),
  highlights: jsonb('highlights').$type<HighlightItem[]>().notNull().default([]),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const appConfig = pgTable('app_config', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});
