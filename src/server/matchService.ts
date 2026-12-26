import { and, asc, desc, eq, gt, sql } from 'drizzle-orm';
import { db, withDbRetry, withDbTransaction } from '../db/index.ts';
import {
  chatMessages,
  deliveries,
  innings,
  leaderboardScores,
  matches,
  matchInsights,
  playerStats,
  predictions,
  users,
  type HighlightItem,
} from '../db/schema.ts';
import {
  buildFallbackCommentary,
  calculateCurrentRunRate,
  calculateEconomy,
  calculateRequiredRunRate,
  calculateStrikeRate,
  computeProjectedScoreAndWinProb,
  formatOvers,
  generateRealisticDelivery,
  scorePrediction,
  shouldRotateStrike,
  type PredictionBucket,
} from '../lib/cricketEngine.ts';
import { DEMO_MATCH_ID, TEAMS } from './rosters.ts';

export interface ScoreboardDTO {
  matchId: string;
  status: string;
  currentInnings: number;
  oversPerInnings: number;
  battingTeam: string;
  battingTeamName: string;
  bowlingTeam: string;
  bowlingTeamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  crr: number;
  rrr: number;
  targetScore: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  partnershipRuns: number;
  partnershipBalls: number;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    total: number;
  };
  recentBalls: {
    seq: number;
    outcome: string;
    totalRuns: number;
    isLegal: boolean;
    isWicket: boolean;
    overLabel: string;
  }[];
  winner: string | null;
  lastSeq: number;
}

export class ActiveScoreboardUnavailableError extends Error {
  constructor(matchId: string) {
    super(`Current scoreboard is unavailable for match ${matchId}.`);
    this.name = 'ActiveScoreboardUnavailableError';
  }
}

type MatchRow = typeof matches.$inferSelect;
type InningsRow = typeof innings.$inferSelect;
type DeliveryRow = typeof deliveries.$inferSelect;

function buildScoreboard(
  match: MatchRow,
  inn: InningsRow | undefined,
  recentRows: DeliveryRow[],
): ScoreboardDTO {
  if (!inn) {
    return {
      matchId: match.id,
      status: match.status,
      currentInnings: match.currentInnings,
      oversPerInnings: match.oversPerInnings,
      battingTeam: match.teamAShort,
      battingTeamName: match.teamAName,
      bowlingTeam: match.teamBShort,
      bowlingTeamName: match.teamBName,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      crr: 0,
      rrr: 0,
      targetScore: match.targetScore,
      runsNeeded: null,
      ballsRemaining: match.oversPerInnings * 6,
      striker: '-',
      nonStriker: '-',
      bowler: '-',
      partnershipRuns: 0,
      partnershipBalls: 0,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
      recentBalls: [],
      winner: match.winner,
      lastSeq: match.lastSeq,
    };
  }

  const battingName =
    inn.battingTeam === match.teamAShort ? match.teamAName : match.teamBName;
  const bowlingName =
    inn.bowlingTeam === match.teamAShort ? match.teamAName : match.teamBName;
  const maxBalls = match.oversPerInnings * 6;
  const extrasTotal = inn.extrasWides + inn.extrasNoBalls + inn.extrasByes + inn.extrasLegByes;

  return {
    matchId: match.id,
    status: match.status,
    currentInnings: match.currentInnings,
    oversPerInnings: match.oversPerInnings,
    battingTeam: inn.battingTeam,
    battingTeamName: battingName,
    bowlingTeam: inn.bowlingTeam,
    bowlingTeamName: bowlingName,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    overs: formatOvers(inn.legalBalls),
    crr: calculateCurrentRunRate(inn.runs, inn.legalBalls),
    rrr: calculateRequiredRunRate(
      match.targetScore,
      inn.runs,
      inn.legalBalls,
      match.oversPerInnings,
    ),
    targetScore: match.targetScore,
    runsNeeded:
      match.targetScore && match.currentInnings === 2
        ? Math.max(0, match.targetScore - inn.runs)
        : null,
    ballsRemaining: Math.max(0, maxBalls - inn.legalBalls),
    striker: inn.striker,
    nonStriker: inn.nonStriker,
    bowler: inn.bowler,
    partnershipRuns: inn.partnershipRuns,
    partnershipBalls: inn.partnershipBalls,
    extras: {
      wides: inn.extrasWides,
      noBalls: inn.extrasNoBalls,
      byes: inn.extrasByes,
      legByes: inn.extrasLegByes,
      total: extrasTotal,
    },
    recentBalls: recentRows.reverse().map((r) => ({
      seq: r.seq,
      outcome: r.outcome,
      totalRuns: r.totalRuns,
      isLegal: r.isLegal,
      isWicket: r.isWicket,
      overLabel: `${r.over}.${r.ballInOver}`,
    })),
    winner: match.winner,
    lastSeq: match.lastSeq,
  };
}

export interface DeliveryDTO {
  id: number;
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  overLabel: string;
  outcome: string;
  runsBat: number;
  runsExtra: number;
  totalRuns: number;
  extraType: string | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketKind: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  scoreAfter: number;
  wicketsAfter: number;
  legalBallsAfter: number;
  commentaryEn: string;
  commentaryTa: string;
  aiCommentaryStatus: string;
  createdAt: string;
}

export function formatDeliveryDTO(row: typeof deliveries.$inferSelect): DeliveryDTO {
  const overLabel = row.isLegal
    ? `${row.over}.${row.ballInOver}`
    : `${row.over}.${Math.max(1, row.ballInOver)}`;
  return {
    id: row.id,
    matchId: row.matchId,
    seq: row.seq,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ballInOver,
    overLabel,
    outcome: row.outcome,
    runsBat: row.runsBat,
    runsExtra: row.runsExtra,
    totalRuns: row.totalRuns,
    extraType: row.extraType,
    isLegal: row.isLegal,
    isWicket: row.isWicket,
    wicketKind: row.wicketKind,
    batter: row.batter,
    nonStriker: row.nonStriker,
    bowler: row.bowler,
    scoreAfter: row.scoreAfter,
    wicketsAfter: row.wicketsAfter,
    legalBallsAfter: row.legalBallsAfter,
    commentaryEn: row.commentaryEn,
    commentaryTa: row.commentaryTa,
    aiCommentaryStatus: row.aiCommentaryStatus,
    createdAt: row.createdAt.toISOString(),
  };
}

let seedPromise: Promise<void> | null = null;

export async function ensureMatchesSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    try {
      const existing = await withDbRetry(
        () =>
          db
            .select({ id: matches.id })
            .from(matches)
            .where(eq(matches.id, DEMO_MATCH_ID))
            .limit(1),
        'ensureMatchesSeeded',
      );

      if (!existing[0]) {
        await createFreshDemoMatch(false);
      }

      // Seed upcoming fixtures if missing
      const upcomingFixtures = [
        {
          id: 'upcoming-br-kh',
          title: 'Bengaluru Royals vs Kolkata Hawks',
          series: 'Krikbuzz Premier League 2026',
          venue: 'M. Chinnaswamy Stadium, Bengaluru',
          teamA: TEAMS['BR'],
          teamB: TEAMS['KH'],
          offsetHours: 6,
        },
        {
          id: 'upcoming-mt-br',
          title: 'Mumbai Titans vs Bengaluru Royals',
          series: 'Krikbuzz Premier League 2026',
          venue: 'Wankhede Stadium, Mumbai',
          teamA: TEAMS['MT'],
          teamB: TEAMS['BR'],
          offsetHours: 30,
        },
        {
          id: 'upcoming-kh-cs',
          title: 'Kolkata Hawks vs Chennai Strikers',
          series: 'Krikbuzz Premier League 2026',
          venue: 'Eden Gardens, Kolkata',
          teamA: TEAMS['KH'],
          teamB: TEAMS['CS'],
          offsetHours: 54,
        },
      ];

      for (const f of upcomingFixtures) {
        const scheduledAt = new Date(Date.now() + f.offsetHours * 3600 * 1000);
        await db
          .insert(matches)
          .values({
            id: f.id,
            title: f.title,
            series: f.series,
            venue: f.venue,
            format: 'T20',
            oversPerInnings: 20,
            status: 'upcoming',
            scheduledAt,
            teamAName: f.teamA.name,
            teamAShort: f.teamA.short,
            teamALogo: f.teamA.logo,
            teamAColor: f.teamA.color,
            teamBName: f.teamB.name,
            teamBShort: f.teamB.short,
            teamBLogo: f.teamB.logo,
            teamBColor: f.teamB.color,
            currentInnings: 1,
            tossSummary: 'Toss 30 mins before start',
            lastSeq: 0,
          })
          .onConflictDoNothing({ target: matches.id });
      }
    } catch (error) {
      seedPromise = null;
      throw error;
    }
  })();
  return seedPromise;
}

export async function createFreshDemoMatch(clearOld = true): Promise<void> {
  const teamA = TEAMS['CS'];
  const teamB = TEAMS['MT'];

  await withDbRetry(
    () => withDbTransaction(async (tx) => {
    if (clearOld) {
      await tx.delete(deliveries).where(eq(deliveries.matchId, DEMO_MATCH_ID));
      await tx.delete(playerStats).where(eq(playerStats.matchId, DEMO_MATCH_ID));
      await tx.delete(innings).where(eq(innings.matchId, DEMO_MATCH_ID));
      await tx.delete(predictions).where(eq(predictions.matchId, DEMO_MATCH_ID));
      await tx.delete(matchInsights).where(eq(matchInsights.matchId, DEMO_MATCH_ID));
    }

    await tx
      .insert(matches)
      .values({
        id: DEMO_MATCH_ID,
        title: `${teamA.name} vs ${teamB.name}`,
        series: 'Krikbuzz Premier League 2026',
        venue: 'MA Chidambaram Stadium, Chennai',
        format: 'T20',
        oversPerInnings: 20,
        status: 'live',
        scheduledAt: new Date(),
        teamAName: teamA.name,
        teamAShort: teamA.short,
        teamALogo: teamA.logo,
        teamAColor: teamA.color,
        teamBName: teamB.name,
        teamBShort: teamB.short,
        teamBLogo: teamB.logo,
        teamBColor: teamB.color,
        currentInnings: 1,
        targetScore: null,
        winner: null,
        tossSummary: `${teamA.name} won the toss and elected to bat first`,
        lastSeq: 0,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: matches.id,
        set: {
          status: 'live',
          currentInnings: 1,
          targetScore: null,
          winner: null,
          lastSeq: 0,
          tossSummary: `${teamA.name} won the toss and elected to bat first`,
          updatedAt: new Date(),
        },
      });

    await tx
      .insert(innings)
      .values({
        matchId: DEMO_MATCH_ID,
        inningsNumber: 1,
        battingTeam: teamA.short,
        bowlingTeam: teamB.short,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        striker: teamA.batters[0],
        nonStriker: teamA.batters[1],
        bowler: teamB.bowlers[0],
        partnershipRuns: 0,
        partnershipBalls: 0,
        isComplete: false,
        summaryHighlights: [],
      })
      .onConflictDoNothing();

    // Seed initial batters and opening bowler stats
    await tx
      .insert(playerStats)
      .values([
        {
          matchId: DEMO_MATCH_ID,
          inningsNumber: 1,
          playerName: teamA.batters[0],
          team: teamA.short,
          role: 'batter',
          battingOrder: 1,
        },
        {
          matchId: DEMO_MATCH_ID,
          inningsNumber: 1,
          playerName: teamA.batters[1],
          team: teamA.short,
          role: 'batter',
          battingOrder: 2,
        },
        {
          matchId: DEMO_MATCH_ID,
          inningsNumber: 1,
          playerName: teamB.bowlers[0],
          team: teamB.short,
          role: 'bowler',
          battingOrder: 1,
        },
      ])
      .onConflictDoNothing();

    await tx
      .insert(matchInsights)
      .values({
        matchId: DEMO_MATCH_ID,
        winProbTeamA: 50,
        winProbTeamB: 50,
        projectedScore: 168,
        factors: [
          'Opening overs underway — conditions look balanced for both batters and seamers.',
          'All 10 wickets remaining for Chennai Strikers.',
        ],
        highlights: [],
      })
      .onConflictDoUpdate({
        target: matchInsights.matchId,
        set: {
          winProbTeamA: 50,
          winProbTeamB: 50,
          projectedScore: 168,
          factors: [
            'Opening overs underway — conditions look balanced for both batters and seamers.',
            'All 10 wickets remaining for Chennai Strikers.',
          ],
          highlights: [],
          updatedAt: new Date(),
        },
      });
  }),
    'createFreshDemoMatch',
  );

  // Pre-seed 6 opening balls (1 completed over) on very first creation so dashboard looks rich immediately
  if (!clearOld) {
    for (let i = 0; i < 6; i++) {
      await simulateDelivery(DEMO_MATCH_ID);
    }
  }
}

export async function getLeaderboard(matchId: string) {
  try {
    const scoreRows = await withDbRetry(
      () =>
        db
          .select({
            userId: leaderboardScores.userId,
            userName: users.name,
            totalPoints: leaderboardScores.totalPoints,
            correctPredictions: leaderboardScores.correctPredictions,
            totalPredictions: leaderboardScores.totalPredictions,
            updatedAt: leaderboardScores.updatedAt,
          })
          .from(leaderboardScores)
          .innerJoin(users, eq(leaderboardScores.userId, users.id))
          .where(eq(leaderboardScores.matchId, matchId))
          .orderBy(
            desc(leaderboardScores.totalPoints),
            desc(leaderboardScores.correctPredictions),
            asc(leaderboardScores.updatedAt),
          ),
      'getLeaderboard_scores',
    );

    const historyRows = await withDbRetry(
      () =>
        db
          .select({
            id: predictions.id,
            userId: predictions.userId,
            innings: predictions.innings,
            over: predictions.over,
            bucket: predictions.bucket,
            actualRuns: predictions.actualRuns,
            pointsAwarded: predictions.pointsAwarded,
            isCorrect: predictions.isCorrect,
            scoredAt: predictions.scoredAt,
            createdAt: predictions.createdAt,
          })
          .from(predictions)
          .where(eq(predictions.matchId, matchId))
          .orderBy(desc(predictions.innings), desc(predictions.over)),
      'getLeaderboard_history',
    );

    const historyByUser = new Map<number, typeof historyRows>();
    for (const h of historyRows) {
      const list = historyByUser.get(h.userId) ?? [];
      list.push(h);
      historyByUser.set(h.userId, list);
    }

    return scoreRows.map((row, idx) => ({
      rank: idx + 1,
      userId: row.userId,
      name: row.userName,
      totalPoints: row.totalPoints,
      correctPredictions: row.correctPredictions,
      totalPredictions: row.totalPredictions,
      history: (historyByUser.get(row.userId) ?? []).slice(0, 8),
    }));
  } catch (error) {
    console.error('Failed to load leaderboard:', error);
    throw new Error('Failed to load leaderboard data.', { cause: error });
  }
}

export async function getScoreboardForMatch(
  matchId: string,
  snapshotMatch?: typeof matches.$inferSelect,
): Promise<ScoreboardDTO | null> {
  const [loadedMatch] = snapshotMatch
    ? [snapshotMatch]
    : await withDbRetry(
        () => db.select().from(matches).where(eq(matches.id, matchId)).limit(1),
        'getScoreboard_match',
      );
  const match = loadedMatch;
  if (!match) return null;

  const [inn] = await withDbRetry(
    () =>
      db
        .select()
        .from(innings)
        .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, match.currentInnings)))
        .limit(1),
    'getScoreboard_innings',
  );

  const recentRows = inn
    ? await withDbRetry(
        () =>
          db
            .select()
            .from(deliveries)
            .where(and(eq(deliveries.matchId, matchId), eq(deliveries.innings, match.currentInnings)))
            .orderBy(desc(deliveries.seq))
            .limit(12),
        'getScoreboard_recentBalls',
      )
    : [];

  return buildScoreboard(match, inn, recentRows);
}

export async function getAuthoritativeMatchScoreboard(matchId: string): Promise<{
  match: MatchRow;
  scoreboard: ScoreboardDTO;
} | null> {
  await ensureMatchesSeeded();

  return withDbRetry(
    () =>
      withDbTransaction(async (tx) => {
        await tx.execute(sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`);

        const [match] = await tx
          .select()
          .from(matches)
          .where(eq(matches.id, matchId))
          .limit(1);
        if (!match) return null;

        const [inn] = await tx
          .select()
          .from(innings)
          .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, match.currentInnings)))
          .limit(1);
        if (!inn) {
          throw new ActiveScoreboardUnavailableError(matchId);
        }

        const recentRows = inn
          ? await tx
              .select()
              .from(deliveries)
              .where(and(eq(deliveries.matchId, matchId), eq(deliveries.innings, match.currentInnings)))
              .orderBy(desc(deliveries.seq))
              .limit(12)
          : [];

        return { match, scoreboard: buildScoreboard(match, inn, recentRows) };
      }),
    'getAuthoritativeMatchScoreboard',
  );
}

export async function getFormattedPlayerStats(matchId: string, inningsNumber?: number) {
  const rows = await withDbRetry(
    () =>
      db
        .select()
        .from(playerStats)
        .where(
          inningsNumber
            ? and(eq(playerStats.matchId, matchId), eq(playerStats.inningsNumber, inningsNumber))
            : eq(playerStats.matchId, matchId),
        )
        .orderBy(
          asc(playerStats.inningsNumber),
          asc(playerStats.battingOrder),
          desc(playerStats.runsScored),
        ),
    'getFormattedPlayerStats',
  );

  const batters = rows
    .filter((r) => r.role === 'batter')
    .map((r) => ({
      ...r,
      strikeRate: calculateStrikeRate(r.runsScored, r.ballsFaced),
    }));

  const bowlers = rows
    .filter((r) => r.role === 'bowler')
    .map((r) => ({
      ...r,
      overs: formatOvers(r.ballsBowled),
      economy: calculateEconomy(r.runsConceded, r.ballsBowled),
    }));

  return { batters, bowlers };
}

export async function getMatchesList() {
  try {
    await ensureMatchesSeeded();
    const allMatches = await db
      .select()
      .from(matches)
      .orderBy(
        sql`CASE WHEN ${matches.status} = 'live' THEN 0 WHEN ${matches.status} = 'upcoming' THEN 1 ELSE 2 END`,
        asc(matches.scheduledAt),
      );

    const allInnings = await db.select().from(innings);
    const allInsights = await db.select().from(matchInsights);

    return allMatches.map((m) => {
      const mInnings = allInnings.filter((i) => i.matchId === m.id);
      const currentInn = mInnings.find((i) => i.inningsNumber === m.currentInnings) ?? null;
      const insight = allInsights.find((i) => i.matchId === m.id) ?? null;
      return {
        ...m,
        scheduledAt: m.scheduledAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
        inningsSummary: mInnings.map((i) => ({
          inningsNumber: i.inningsNumber,
          battingTeam: i.battingTeam,
          bowlingTeam: i.bowlingTeam,
          runs: i.runs,
          wickets: i.wickets,
          overs: formatOvers(i.legalBalls),
          crr: calculateCurrentRunRate(i.runs, i.legalBalls),
          isComplete: i.isComplete,
        })),
        scoreSummary: currentInn
          ? `${currentInn.battingTeam} ${currentInn.runs}/${currentInn.wickets} (${formatOvers(currentInn.legalBalls)})`
          : null,
        winProbTeamA: insight?.winProbTeamA ?? 50,
        winProbTeamB: insight?.winProbTeamB ?? 50,
        projectedScore: insight?.projectedScore ?? null,
      };
    });
  } catch (error) {
    console.error('Failed to list matches:', error);
    throw new Error('Failed to retrieve matches.', { cause: error });
  }
}

export async function getMatchSnapshot(matchId: string, userId?: number) {
  try {
    await ensureMatchesSeeded();
    const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
    if (!match) return null;

    const scoreboard = await getScoreboardForMatch(matchId, match);
    const inningsRows = await db
      .select()
      .from(innings)
      .where(eq(innings.matchId, matchId))
      .orderBy(asc(innings.inningsNumber));

    const stats = await getFormattedPlayerStats(matchId, match.currentInnings);
    const allStats = await getFormattedPlayerStats(matchId);

    const [insight] = await db
      .select()
      .from(matchInsights)
      .where(eq(matchInsights.matchId, matchId))
      .limit(1);

    const recentDeliveries = await db
      .select()
      .from(deliveries)
      .where(eq(deliveries.matchId, matchId))
      .orderBy(desc(deliveries.seq))
      .limit(40);

    const recentChat = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.matchId, matchId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(50);

    const leaderboard = await getLeaderboard(matchId);

    const userPredictions = userId
      ? await db
          .select()
          .from(predictions)
          .where(and(eq(predictions.matchId, matchId), eq(predictions.userId, userId)))
          .orderBy(desc(predictions.innings), desc(predictions.over))
      : [];

    // Compute over-by-over scoring worm data for chart
    const allDeliveriesAsc = await db
      .select({
        innings: deliveries.innings,
        over: deliveries.over,
        scoreAfter: deliveries.scoreAfter,
        totalRuns: deliveries.totalRuns,
        isWicket: deliveries.isWicket,
      })
      .from(deliveries)
      .where(eq(deliveries.matchId, matchId))
      .orderBy(asc(deliveries.seq));

    const overMap = new Map<string, { over: number; innings1?: number; innings2?: number; runs1: number; runs2: number; w1: number; w2: number }>();
    for (const d of allDeliveriesAsc) {
      const overNum = d.over + 1;
      const key = String(overNum);
      const entry = overMap.get(key) ?? { over: overNum, runs1: 0, runs2: 0, w1: 0, w2: 0 };
      if (d.innings === 1) {
        entry.innings1 = d.scoreAfter;
        entry.runs1 += d.totalRuns;
        if (d.isWicket) entry.w1 += 1;
      } else {
        entry.innings2 = d.scoreAfter;
        entry.runs2 += d.totalRuns;
        if (d.isWicket) entry.w2 += 1;
      }
      overMap.set(key, entry);
    }

    return {
      match: {
        ...match,
        scheduledAt: match.scheduledAt.toISOString(),
        updatedAt: match.updatedAt.toISOString(),
      },
      scoreboard,
      innings: inningsRows.map((i) => ({
        ...i,
        overs: formatOvers(i.legalBalls),
        crr: calculateCurrentRunRate(i.runs, i.legalBalls),
      })),
      playerStats: stats,
      allPlayerStats: allStats,
      insights: insight ?? {
        matchId,
        winProbTeamA: 50,
        winProbTeamB: 50,
        projectedScore: 168,
        factors: [],
        highlights: [],
      },
      deliveries: recentDeliveries.map(formatDeliveryDTO),
      chatMessages: recentChat.reverse().map((c) => ({
        ...c,
        createdAt: c.createdAt.toISOString(),
      })),
      leaderboard,
      userPredictions: userPredictions.map((p) => ({
        ...p,
        createdAt: p.createdAt.toISOString(),
        scoredAt: p.scoredAt ? p.scoredAt.toISOString() : null,
      })),
      overProgression: Array.from(overMap.values()).sort((a, b) => a.over - b.over),
    };
  } catch (error) {
    console.error('Failed to fetch match snapshot:', error);
    throw new Error('Failed to load match details.', { cause: error });
  }
}

export async function getBallsSince(matchId: string, sinceSeq: number): Promise<DeliveryDTO[]> {
  try {
    const safeSince = Number.isFinite(sinceSeq) && sinceSeq >= 0 ? Math.floor(sinceSeq) : 0;
    const rows = await withDbRetry(
      () =>
        db
          .select()
          .from(deliveries)
          .where(and(eq(deliveries.matchId, matchId), gt(deliveries.seq, safeSince)))
          .orderBy(asc(deliveries.seq)),
      'getBallsSince',
    );
    return rows.map(formatDeliveryDTO);
  } catch (error) {
    console.error('Failed to fetch deliveries since seq:', error);
    throw new Error('Failed to fetch deliveries.', { cause: error });
  }
}

export interface SimulationResult {
  delivery: DeliveryDTO;
  scoreboard: ScoreboardDTO;
  playerStats: { batters: unknown[]; bowlers: unknown[] };
  insights: {
    winProbTeamA: number;
    winProbTeamB: number;
    projectedScore: number;
    factors: string[];
    highlights: HighlightItem[];
  };
  overCompleted?: {
    innings: number;
    over: number;
    actualRuns: number;
    leaderboard: Awaited<ReturnType<typeof getLeaderboard>>;
  };
  inningsChanged?: {
    newInnings: number;
    targetScore: number;
    completedInnings: number;
    battingTeam: string;
    bowlingTeam: string;
    score: string;
    overs: string;
  };
  matchCompleted?: {
    winner: string;
  };
  spec: ReturnType<typeof generateRealisticDelivery>;
  battingTeamName: string;
}

export async function simulateDelivery(matchId: string): Promise<SimulationResult | null> {
  const result = await withDbRetry(
    () =>
      withDbTransaction(async (tx) => {
    const [match] = await tx
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .for('update')
      .limit(1);

    if (!match || match.status !== 'live') {
      return null;
    }

    const [inn] = await tx
      .select()
      .from(innings)
      .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, match.currentInnings)))
      .for('update')
      .limit(1);

    if (!inn || inn.isComplete) {
      return null;
    }

    const battingMeta = TEAMS[inn.battingTeam] ?? TEAMS['CS'];
    const bowlingMeta = TEAMS[inn.bowlingTeam] ?? TEAMS['MT'];

    const spec = generateRealisticDelivery({
      legalBalls: inn.legalBalls,
      oversPerInnings: match.oversPerInnings,
      wickets: inn.wickets,
      inningsNumber: match.currentInnings,
      targetScore: match.targetScore,
      runs: inn.runs,
    });

    const nextSeq = match.lastSeq + 1;
    const overIndex = Math.floor(inn.legalBalls / 6);
    const ballInOver = spec.isLegal ? (inn.legalBalls % 6) + 1 : (inn.legalBalls % 6) + 1;
    const overLabel = `${overIndex}.${ballInOver}`;

    const newRuns = inn.runs + spec.totalRuns;
    const newWickets = inn.wickets + (spec.isWicket ? 1 : 0);
    const newLegalBalls = inn.legalBalls + (spec.isLegal ? 1 : 0);
    const newExtrasWides = inn.extrasWides + (spec.extraType === 'wide' ? spec.runsExtra : 0);
    const newExtrasNoBalls = inn.extrasNoBalls + (spec.extraType === 'no_ball' ? spec.runsExtra : 0);
    const newExtrasByes = inn.extrasByes + (spec.extraType === 'bye' ? spec.runsExtra : 0);
    const newExtrasLegByes = inn.extrasLegByes + (spec.extraType === 'leg_bye' ? spec.runsExtra : 0);

    const striker = inn.striker;
    const nonStriker = inn.nonStriker;
    const bowler = inn.bowler;

    const fallback = buildFallbackCommentary(spec, striker, bowler, overLabel);

    const [insertedDelivery] = await tx
      .insert(deliveries)
      .values({
        matchId,
        seq: nextSeq,
        innings: match.currentInnings,
        over: overIndex,
        ballInOver,
        outcome: spec.outcome,
        runsBat: spec.runsBat,
        runsExtra: spec.runsExtra,
        totalRuns: spec.totalRuns,
        extraType: spec.extraType,
        isLegal: spec.isLegal,
        isWicket: spec.isWicket,
        wicketKind: spec.wicketKind,
        batter: striker,
        nonStriker,
        bowler,
        scoreAfter: newRuns,
        wicketsAfter: newWickets,
        legalBallsAfter: newLegalBalls,
        commentaryEn: fallback.en,
        commentaryTa: fallback.ta,
        aiCommentaryStatus: 'pending',
      })
      .returning();

    // Update batter stats
    const facesBall = spec.extraType !== 'wide';
    await tx
      .insert(playerStats)
      .values({
        matchId,
        inningsNumber: match.currentInnings,
        playerName: striker,
        team: inn.battingTeam,
        role: 'batter',
        battingOrder: 1,
        runsScored: spec.runsBat,
        ballsFaced: facesBall ? 1 : 0,
        fours: spec.runsBat === 4 ? 1 : 0,
        sixes: spec.runsBat === 6 ? 1 : 0,
        isOut: spec.isWicket,
        dismissalText: spec.isWicket ? `${spec.wicketKind ?? 'out'} b ${bowler}` : null,
      })
      .onConflictDoUpdate({
        target: [
          playerStats.matchId,
          playerStats.inningsNumber,
          playerStats.playerName,
          playerStats.role,
        ],
        set: {
          runsScored: sql`${playerStats.runsScored} + ${spec.runsBat}`,
          ballsFaced: sql`${playerStats.ballsFaced} + ${facesBall ? 1 : 0}`,
          fours: sql`${playerStats.fours} + ${spec.runsBat === 4 ? 1 : 0}`,
          sixes: sql`${playerStats.sixes} + ${spec.runsBat === 6 ? 1 : 0}`,
          ...(spec.isWicket
            ? {
                isOut: true,
                dismissalText: `${spec.wicketKind ?? 'out'} b ${bowler}`,
              }
            : {}),
        },
      });

    // Update bowler stats (byes/leg-byes don't count against bowler)
    const bowlerRuns =
      spec.extraType === 'bye' || spec.extraType === 'leg_bye' ? 0 : spec.totalRuns;
    await tx
      .insert(playerStats)
      .values({
        matchId,
        inningsNumber: match.currentInnings,
        playerName: bowler,
        team: inn.bowlingTeam,
        role: 'bowler',
        battingOrder: 1,
        ballsBowled: spec.isLegal ? 1 : 0,
        runsConceded: bowlerRuns,
        wicketsTaken: spec.isWicket ? 1 : 0,
        wides: spec.extraType === 'wide' ? 1 : 0,
        noBalls: spec.extraType === 'no_ball' ? 1 : 0,
      })
      .onConflictDoUpdate({
        target: [
          playerStats.matchId,
          playerStats.inningsNumber,
          playerStats.playerName,
          playerStats.role,
        ],
        set: {
          ballsBowled: sql`${playerStats.ballsBowled} + ${spec.isLegal ? 1 : 0}`,
          runsConceded: sql`${playerStats.runsConceded} + ${bowlerRuns}`,
          wicketsTaken: sql`${playerStats.wicketsTaken} + ${spec.isWicket ? 1 : 0}`,
          wides: sql`${playerStats.wides} + ${spec.extraType === 'wide' ? 1 : 0}`,
          noBalls: sql`${playerStats.noBalls} + ${spec.extraType === 'no_ball' ? 1 : 0}`,
        },
      });

    // Determine next striker, non-striker, bowler, partnership
    let nextStriker = striker;
    let nextNonStriker = nonStriker;
    let nextBowler = bowler;
    let nextPartnershipRuns = inn.partnershipRuns + spec.totalRuns;
    let nextPartnershipBalls = inn.partnershipBalls + (spec.isLegal ? 1 : 0);

    if (spec.isWicket) {
      nextPartnershipRuns = 0;
      nextPartnershipBalls = 0;
      const nextBatIndex = newWickets + 1;
      if (nextBatIndex < battingMeta.batters.length) {
        const incomingBatter = battingMeta.batters[nextBatIndex];
        nextStriker = incomingBatter;
        await tx
          .insert(playerStats)
          .values({
            matchId,
            inningsNumber: match.currentInnings,
            playerName: incomingBatter,
            team: inn.battingTeam,
            role: 'batter',
            battingOrder: nextBatIndex + 1,
          })
          .onConflictDoNothing();
      }
    } else if (shouldRotateStrike(spec)) {
      const tmp = nextStriker;
      nextStriker = nextNonStriker;
      nextNonStriker = tmp;
    }

    const overJustFinished = spec.isLegal && newLegalBalls > 0 && newLegalBalls % 6 === 0;
    let completedOverInfo: { innings: number; over: number; actualRuns: number } | undefined;

    if (overJustFinished) {
      // End-of-over strike swap
      const tmp = nextStriker;
      nextStriker = nextNonStriker;
      nextNonStriker = tmp;

      const completedOverNumber = Math.floor(newLegalBalls / 6);
      const nextBowlerIdx = completedOverNumber % bowlingMeta.bowlers.length;
      nextBowler = bowlingMeta.bowlers[nextBowlerIdx];

      await tx
        .insert(playerStats)
        .values({
          matchId,
          inningsNumber: match.currentInnings,
          playerName: nextBowler,
          team: inn.bowlingTeam,
          role: 'bowler',
          battingOrder: nextBowlerIdx + 1,
        })
        .onConflictDoNothing();

      // Calculate total runs in that completed over (including extras)
      const overDeliveries = await tx
        .select({ totalRuns: deliveries.totalRuns })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.matchId, matchId),
            eq(deliveries.innings, match.currentInnings),
            eq(deliveries.over, completedOverNumber - 1),
          ),
        );
      const actualRuns = overDeliveries.reduce((sum, d) => sum + d.totalRuns, 0);
      completedOverInfo = {
        innings: match.currentInnings,
        over: completedOverNumber,
        actualRuns,
      };

      // Score all pending predictions for this over
      const overPreds = await tx
        .select()
        .from(predictions)
        .where(
          and(
            eq(predictions.matchId, matchId),
            eq(predictions.innings, match.currentInnings),
            eq(predictions.over, completedOverNumber),
          ),
        );

      const touchedUserIds = new Set<number>();
      for (const pred of overPreds) {
        if (pred.scoredAt !== null) continue;
        const { points, isCorrect } = scorePrediction(pred.bucket as PredictionBucket, actualRuns);
        await tx
          .update(predictions)
          .set({
            actualRuns,
            pointsAwarded: points,
            isCorrect,
            scoredAt: new Date(),
          })
          .where(eq(predictions.id, pred.id));
        touchedUserIds.add(pred.userId);
      }

      // Recompute leaderboard_scores for touched users
      for (const uid of touchedUserIds) {
        const userPreds = await tx
          .select()
          .from(predictions)
          .where(and(eq(predictions.matchId, matchId), eq(predictions.userId, uid)));

        const totalPoints = userPreds.reduce((s, p) => s + (p.pointsAwarded ?? 0), 0);
        const correctPredictions = userPreds.filter((p) => p.isCorrect === true).length;
        const totalPredictions = userPreds.length;

        await tx
          .insert(leaderboardScores)
          .values({
            matchId,
            userId: uid,
            totalPoints,
            correctPredictions,
            totalPredictions,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [leaderboardScores.matchId, leaderboardScores.userId],
            set: {
              totalPoints,
              correctPredictions,
              totalPredictions,
              updatedAt: new Date(),
            },
          });
      }
    }

    const maxBalls = match.oversPerInnings * 6;
    const inningsEnded =
      newWickets >= 10 ||
      newLegalBalls >= maxBalls ||
      (match.currentInnings === 2 && match.targetScore !== null && newRuns >= match.targetScore);

    await tx
      .update(innings)
      .set({
        runs: newRuns,
        wickets: newWickets,
        legalBalls: newLegalBalls,
        extrasWides: newExtrasWides,
        extrasNoBalls: newExtrasNoBalls,
        extrasByes: newExtrasByes,
        extrasLegByes: newExtrasLegByes,
        striker: nextStriker,
        nonStriker: nextNonStriker,
        bowler: nextBowler,
        partnershipRuns: nextPartnershipRuns,
        partnershipBalls: nextPartnershipBalls,
        isComplete: inningsEnded,
      })
      .where(eq(innings.id, inn.id));

    let nextMatchStatus = match.status;
    let nextCurrentInnings = match.currentInnings;
    let nextTargetScore = match.targetScore;
    let nextWinner = match.winner;
    let inningsChanged: SimulationResult['inningsChanged'];
    let matchCompleted: SimulationResult['matchCompleted'];

    if (inningsEnded && match.currentInnings === 1) {
      nextCurrentInnings = 2;
      nextTargetScore = newRuns + 1;

      await tx
        .insert(innings)
        .values({
          matchId,
          inningsNumber: 2,
          battingTeam: bowlingMeta.short,
          bowlingTeam: battingMeta.short,
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          striker: bowlingMeta.batters[0],
          nonStriker: bowlingMeta.batters[1],
          bowler: battingMeta.bowlers[0],
          partnershipRuns: 0,
          partnershipBalls: 0,
          isComplete: false,
          summaryHighlights: [],
        })
        .onConflictDoNothing();

      await tx
        .insert(playerStats)
        .values([
          {
            matchId,
            inningsNumber: 2,
            playerName: bowlingMeta.batters[0],
            team: bowlingMeta.short,
            role: 'batter',
            battingOrder: 1,
          },
          {
            matchId,
            inningsNumber: 2,
            playerName: bowlingMeta.batters[1],
            team: bowlingMeta.short,
            role: 'batter',
            battingOrder: 2,
          },
          {
            matchId,
            inningsNumber: 2,
            playerName: battingMeta.bowlers[0],
            team: battingMeta.short,
            role: 'bowler',
            battingOrder: 1,
          },
        ])
        .onConflictDoNothing();

      inningsChanged = {
        newInnings: 2,
        targetScore: nextTargetScore,
        completedInnings: 1,
        battingTeam: battingMeta.name,
        bowlingTeam: bowlingMeta.name,
        score: `${newRuns}/${newWickets}`,
        overs: formatOvers(newLegalBalls),
      };
    } else if (inningsEnded && match.currentInnings === 2) {
      nextMatchStatus = 'completed';
      const target = match.targetScore ?? 1;
      if (newRuns >= target) {
        const wicketsWonBy = Math.max(1, 10 - newWickets);
        nextWinner = `${battingMeta.name} (${battingMeta.short}) won by ${wicketsWonBy} wicket${wicketsWonBy === 1 ? '' : 's'}`;
      } else if (newRuns === target - 1) {
        nextWinner = 'Match Tied';
      } else {
        const runsMargin = target - 1 - newRuns;
        nextWinner = `${bowlingMeta.name} (${bowlingMeta.short}) won by ${runsMargin} run${runsMargin === 1 ? '' : 's'}`;
      }
      matchCompleted = { winner: nextWinner };
    }

    await tx
      .update(matches)
      .set({
        status: nextMatchStatus,
        currentInnings: nextCurrentInnings,
        targetScore: nextTargetScore,
        winner: nextWinner,
        lastSeq: nextSeq,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, matchId));

    // Update match insights (win prob, projected score, highlights)
    const [existingInsight] = await tx
      .select()
      .from(matchInsights)
      .where(eq(matchInsights.matchId, matchId))
      .limit(1);

    const existingHighlights = existingInsight?.highlights ?? [];
    const newHighlights = [...existingHighlights];
    if (spec.isWicket) {
      newHighlights.unshift({
        seq: nextSeq,
        label: 'Wicket',
        description: `${striker} out (${spec.wicketKind ?? 'caught'}) b ${bowler}`,
        over: overLabel,
        type: 'wicket',
      });
    } else if (spec.outcome === '6') {
      newHighlights.unshift({
        seq: nextSeq,
        label: 'Maximum',
        description: `${striker} smashes ${bowler} for six`,
        over: overLabel,
        type: 'six',
      });
    } else if (spec.outcome === '4') {
      newHighlights.unshift({
        seq: nextSeq,
        label: 'Boundary',
        description: `${striker} finds the rope off ${bowler}`,
        over: overLabel,
        type: 'four',
      });
    }
    const cappedHighlights = newHighlights.slice(0, 12);

    const insightCalc = computeProjectedScoreAndWinProb({
      inningsNumber: match.currentInnings,
      runs: newRuns,
      wickets: newWickets,
      legalBalls: newLegalBalls,
      oversPerInnings: match.oversPerInnings,
      targetScore: match.targetScore,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      teamAShort: match.teamAShort,
      status: nextMatchStatus,
      winner: nextWinner,
    });

    await tx
      .insert(matchInsights)
      .values({
        matchId,
        winProbTeamA: insightCalc.winProbTeamA,
        winProbTeamB: insightCalc.winProbTeamB,
        projectedScore: insightCalc.projectedScore,
        factors: insightCalc.factors,
        highlights: cappedHighlights,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: matchInsights.matchId,
        set: {
          winProbTeamA: insightCalc.winProbTeamA,
          winProbTeamB: insightCalc.winProbTeamB,
          projectedScore: insightCalc.projectedScore,
          factors: insightCalc.factors,
          highlights: cappedHighlights,
          updatedAt: new Date(),
        },
      });

    return {
      insertedDelivery,
      completedOverInfo,
      inningsChanged,
      matchCompleted,
      spec,
      battingTeamName: battingMeta.name,
      insights: {
        ...insightCalc,
        highlights: cappedHighlights,
      },
    };
      }),
    'simulateDelivery',
  );

  if (!result) return null;

  const scoreboard = await getScoreboardForMatch(matchId);
  if (!scoreboard) return null;

  const stats = await getFormattedPlayerStats(matchId, scoreboard.currentInnings);

  let overCompleted: SimulationResult['overCompleted'];
  if (result.completedOverInfo) {
    const lb = await getLeaderboard(matchId);
    overCompleted = {
      ...result.completedOverInfo,
      leaderboard: lb,
    };
  }

  return {
    delivery: formatDeliveryDTO(result.insertedDelivery),
    scoreboard,
    playerStats: stats,
    insights: result.insights,
    overCompleted,
    inningsChanged: result.inningsChanged,
    matchCompleted: result.matchCompleted,
    spec: result.spec,
    battingTeamName: result.battingTeamName,
  };
}

export async function updateDeliveryCommentary(
  matchId: string,
  seq: number,
  en: string,
  ta: string,
  status: 'generated' | 'fallback',
) {
  await withDbRetry(
    () =>
      db
        .update(deliveries)
        .set({
          commentaryEn: en,
          commentaryTa: ta,
          aiCommentaryStatus: status,
        })
        .where(and(eq(deliveries.matchId, matchId), eq(deliveries.seq, seq))),
    'updateDeliveryCommentary',
  );
}

export async function saveInningsHighlightsSummary(
  matchId: string,
  inningsNumber: number,
  highlights: string[],
) {
  await withDbRetry(
    () =>
      db
        .update(innings)
        .set({ summaryHighlights: highlights })
        .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, inningsNumber))),
    'saveInningsHighlightsSummary',
  );
}
