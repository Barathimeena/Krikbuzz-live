import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it } from 'node:test';
import {
  calculateCurrentRunRate,
  calculateEconomy,
  calculateRequiredRunRate,
  calculateStrikeRate,
  computeProjectedScoreAndWinProb,
  formatOvers,
  getBucketForRuns,
  isPredictionOpenForOver,
  scorePrediction,
  shouldRotateStrike,
} from '../src/lib/cricketEngine.ts';
import { hashPassword, signSessionToken, verifyPassword, verifySessionToken } from '../src/lib/auth.ts';
import { isTransientDbError, withDbRetry } from '../src/db/index.ts';
import { answerMatchQuestionFromData } from '../src/lib/askMatchFallback.ts';
import {
  answerMatchQuestion,
  enqueueBallCommentary,
  isCurrentScoreboardQuestion,
  moderateChatMessage,
  parseGeminiError,
} from '../src/lib/gemini.ts';
import {
  getFocusTrapTarget,
  getRovingButtonIndex,
  shouldCloseOnEscape,
} from '../src/lib/a11y.ts';
import {
  getAskConversationKey,
  shouldClearAskHistory,
} from '../src/lib/askMatchHistory.ts';
import { PredictionsPanel } from '../src/components/PredictionsPanel.tsx';
import { ScoreboardHero } from '../src/components/ScoreboardHero.tsx';
import { OverviewSection } from '../src/components/OverviewSection.tsx';
import type { MatchSnapshotDTO, UserDTO } from '../src/types/cricket.ts';

describe('Cricket scoring & over calculations', () => {
  it('formats overs from legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
    assert.equal(formatOvers(120), '20.0');
  });

  function createCompletedSnapshot(): MatchSnapshotDTO {
    const now = '2026-12-26T22:00:00.000Z';
    return {
      match: {
        id: 'demo',
        title: 'Chennai Strikers vs Mumbai Titans',
        series: 'Krikbuzz Premier League 2026',
        venue: 'MA Chidambaram Stadium',
        format: 'T20',
        oversPerInnings: 20,
        status: 'completed',
        scheduledAt: now,
        teamAName: 'Chennai Strikers',
        teamAShort: 'CS',
        teamALogo: '',
        teamAColor: '#000',
        teamBName: 'Mumbai Titans',
        teamBShort: 'MT',
        teamBLogo: '',
        teamBColor: '#000',
        currentInnings: 2,
        targetScore: 180,
        winner: 'Chennai Strikers won by 5 wickets',
        tossSummary: 'Chennai Strikers won the toss',
        lastSeq: 240,
        updatedAt: now,
      },
      scoreboard: {
        matchId: 'demo',
        status: 'completed',
        currentInnings: 2,
        oversPerInnings: 20,
        battingTeam: 'CS',
        battingTeamName: 'Chennai Strikers',
        bowlingTeam: 'MT',
        bowlingTeamName: 'Mumbai Titans',
        runs: 181,
        wickets: 5,
        legalBalls: 113,
        overs: '18.5',
        crr: 9.61,
        rrr: 0,
        targetScore: 180,
        runsNeeded: 0,
        ballsRemaining: 7,
        striker: 'R. Gaikwad',
        nonStriker: 'S. Yadav',
        bowler: 'M. Pathirana',
        partnershipRuns: 22,
        partnershipBalls: 14,
        extras: { wides: 2, noBalls: 0, byes: 0, legByes: 1, total: 3 },
        recentBalls: [],
        winner: 'Chennai Strikers won by 5 wickets',
        lastSeq: 240,
      },
      innings: [],
      playerStats: { batters: [], bowlers: [] },
      allPlayerStats: { batters: [], bowlers: [] },
      insights: {
        matchId: 'demo',
        winProbTeamA: 100,
        winProbTeamB: 0,
        projectedScore: 181,
        factors: [],
        highlights: [],
      },
      deliveries: [],
      chatMessages: [],
      leaderboard: [],
      userPredictions: [
        {
          id: 1,
          matchId: 'demo',
          userId: 7,
          innings: 2,
          over: 18,
          bucket: '11+',
          actualRuns: 12,
          pointsAwarded: 10,
          isCorrect: true,
          scoredAt: now,
          createdAt: now,
        },
      ],
      overProgression: [],
    };
  }

  const completedUser: UserDTO = {
    id: 7,
    uid: 'test-user',
    name: 'Test Fan',
    email: 'fan@example.com',
    role: 'fan',
    favouriteTeams: ['CS'],
    createdAt: '2026-12-26T22:00:00.000Z',
  };

  describe('Completed match UI states', () => {
    it('shows match-completed prediction state and preserves historical predictions', () => {
      const snapshot = createCompletedSnapshot();
      const html = renderToStaticMarkup(
        createElement(PredictionsPanel, {
          snapshot,
          user: completedUser,
          onOpenAuth: () => {},
          onPredictionSubmitted: () => {},
        }),
      );

      assert.match(html, /Match completed/);
      assert.match(html, /predictions are closed/);
      assert.doesNotMatch(html, /Next over open|Submit Over|Sign In/);
      assert.match(html, /Your Prediction History/);
      assert.match(html, /11\+/);
    });

    it('keeps the completed scoreboard result and recent deliveries visible', () => {
      const html = renderToStaticMarkup(
        createElement(ScoreboardHero, {
          snapshot: createCompletedSnapshot(),
          wsStatus: 'live',
          user: null,
          adminBusy: false,
          onSimulateBall: () => {},
          onResetMatch: () => {},
        }),
      );

      assert.match(html, /Match Completed/);
      assert.match(html, /Chennai Strikers won by 5 wickets/);
      assert.match(html, /Recent Deliveries/);
      assert.doesNotMatch(html, /At the Crease|Current Bowler/);
    });

    it('does not advertise an open next over on the completed overview', () => {
      const snapshot = createCompletedSnapshot();
      const html = renderToStaticMarkup(
        createElement(OverviewSection, {
          matches: [],
          snapshot,
          user: null,
          onNavigate: () => {},
          onFavouritesUpdated: () => {},
          onOpenAuth: () => {},
        }),
      );

      assert.match(html, /Match completed · Predictions closed/);
      assert.doesNotMatch(html, /Next over open/);
    });
  });

  it('computes current and required run rates accurately', () => {
    assert.equal(calculateCurrentRunRate(0, 0), 0);
    assert.equal(calculateCurrentRunRate(18, 12), 9);
    assert.equal(calculateCurrentRunRate(45, 30), 9);
    assert.equal(calculateRequiredRunRate(180, 120, 90, 20), 12);
    assert.equal(calculateRequiredRunRate(150, 152, 100, 20), 0);
    assert.equal(calculateRequiredRunRate(null, 50, 30, 20), 0);
  });

  it('computes strike rate and bowling economy safely', () => {
    assert.equal(calculateStrikeRate(0, 0), 0);
    assert.equal(calculateStrikeRate(45, 30), 150);
    assert.equal(calculateEconomy(0, 0), 0);
    assert.equal(calculateEconomy(24, 18), 8);
  });

  it('handles strike rotation for legal and illegal deliveries', () => {
    assert.equal(
      shouldRotateStrike({
        outcome: '1',
        runsBat: 1,
        runsExtra: 0,
        totalRuns: 1,
        extraType: null,
        isLegal: true,
        isWicket: false,
        wicketKind: null,
      }),
      true,
    );
    assert.equal(
      shouldRotateStrike({
        outcome: 'WD',
        runsBat: 0,
        runsExtra: 1,
        totalRuns: 1,
        extraType: 'wide',
        isLegal: false,
        isWicket: false,
        wicketKind: null,
      }),
      false,
    );
    assert.equal(
      shouldRotateStrike({
        outcome: 'NB',
        runsBat: 1,
        runsExtra: 1,
        totalRuns: 2,
        extraType: 'no_ball',
        isLegal: false,
        isWicket: false,
        wicketKind: null,
      }),
      true,
    );
    assert.equal(
      shouldRotateStrike({
        outcome: 'LB',
        runsBat: 0,
        runsExtra: 1,
        totalRuns: 1,
        extraType: 'leg_bye',
        isLegal: true,
        isWicket: false,
        wicketKind: null,
      }),
      true,
    );
  });
});

describe('Fan prediction locking and scoring', () => {
  it('maps over runs into exact prediction buckets', () => {
    assert.equal(getBucketForRuns(0), '0-5');
    assert.equal(getBucketForRuns(5), '0-5');
    assert.equal(getBucketForRuns(6), '6-10');
    assert.equal(getBucketForRuns(10), '6-10');
    assert.equal(getBucketForRuns(11), '11+');
    assert.equal(getBucketForRuns(24), '11+');
  });

  it('scores exact = 10, adjacent = 3, non-adjacent = 0', () => {
    assert.deepEqual(scorePrediction('0-5', 4), {
      points: 10,
      isCorrect: true,
      actualBucket: '0-5',
    });
    assert.deepEqual(scorePrediction('0-5', 8), {
      points: 3,
      isCorrect: false,
      actualBucket: '6-10',
    });
    assert.deepEqual(scorePrediction('0-5', 14), {
      points: 0,
      isCorrect: false,
      actualBucket: '11+',
    });
    assert.deepEqual(scorePrediction('6-10', 12), {
      points: 3,
      isCorrect: false,
      actualBucket: '11+',
    });
    assert.deepEqual(scorePrediction('11+', 2), {
      points: 0,
      isCorrect: false,
      actualBucket: '0-5',
    });
  });

  it('locks predictions once an over starts or match is not live', () => {
    // Over 1 is open before the first delivery, then locks on any legal ball, wide, or no-ball
    assert.equal(isPredictionOpenForOver('live', 1, 1, 0, 1, 20, false).open, true);
    assert.equal(isPredictionOpenForOver('live', 1, 1, 0, 1, 20, true).open, false);
    assert.equal(isPredictionOpenForOver('live', 1, 1, 1, 1, 20, true).open, false);

    // Other overs preserve existing behavior and also lock on a wide/no-ball start
    assert.equal(isPredictionOpenForOver('live', 1, 1, 0, 2, 20, false).open, true);
    assert.equal(isPredictionOpenForOver('live', 1, 1, 6, 2, 20, false).open, false);
    assert.equal(isPredictionOpenForOver('live', 1, 1, 6, 2, 20, true).open, false);
    assert.equal(isPredictionOpenForOver('live', 1, 1, 6, 3, 20).open, true);
    assert.equal(isPredictionOpenForOver('live', 1, 1, 12, 3, 20).open, false);
    assert.equal(isPredictionOpenForOver('live', 1, 1, 13, 3, 20).open, false);
    assert.equal(isPredictionOpenForOver('live', 2, 1, 6, 3, 20).open, false);
    assert.equal(isPredictionOpenForOver('completed', 2, 2, 6, 3, 20).open, false);
  });
});

describe('Win probability and projected score estimates', () => {
  it('always sums probabilities to 100%', () => {
    const first = computeProjectedScoreAndWinProb({
      inningsNumber: 1,
      runs: 84,
      wickets: 2,
      legalBalls: 54,
      oversPerInnings: 20,
      targetScore: null,
      battingTeam: 'CS',
      bowlingTeam: 'MT',
      teamAShort: 'CS',
      status: 'live',
      winner: null,
    });
    assert.equal(first.winProbTeamA + first.winProbTeamB, 100);
    assert.ok(first.projectedScore >= 84);
    assert.ok(first.factors.length > 0);

    const chase = computeProjectedScoreAndWinProb({
      inningsNumber: 2,
      runs: 140,
      wickets: 3,
      legalBalls: 96,
      oversPerInnings: 20,
      targetScore: 175,
      battingTeam: 'MT',
      bowlingTeam: 'CS',
      teamAShort: 'CS',
      status: 'live',
      winner: null,
    });
    assert.equal(chase.winProbTeamA + chase.winProbTeamB, 100);
    assert.ok(chase.winProbTeamB > chase.winProbTeamA);
  });
});

describe('Password hashing & session token verification', () => {
  it('hashes and verifies passwords with scrypt', () => {
    const hash = hashPassword('password123');
    assert.ok(hash.includes(':'));
    assert.equal(verifyPassword('password123', hash), true);
    assert.equal(verifyPassword('wrongpassword', hash), false);
    assert.equal(verifyPassword('password123', null), false);
  });

  it('signs, verifies, and rejects tampered session tokens', () => {
    const token = signSessionToken({
      id: 42,
      uid: 'local:abc',
      name: 'Test Fan',
      email: 'fan@example.com',
      role: 'fan',
      favouriteTeams: ['CS'],
      createdAt: new Date(),
    });
    const payload = verifySessionToken(token);
    assert.ok(payload);
    assert.equal(payload.sub, 42);
    assert.equal(payload.email, 'fan@example.com');
    assert.equal(verifySessionToken(`${token}tampered`), null);
  });
});

describe('Backend stability safeguards', () => {
  it('classifies transient PostgreSQL errors accurately without retrying auth or schema errors', () => {
    assert.equal(isTransientDbError({ code: 'ECONNRESET', message: 'read ECONNRESET' }), true);
    assert.equal(isTransientDbError({ code: '57P01', message: 'terminating connection' }), true);
    assert.equal(isTransientDbError(new Error('Connection terminated unexpectedly')), true);
    assert.equal(isTransientDbError({ code: '28P01', message: 'password authentication failed' }), false);
    assert.equal(isTransientDbError({ code: '42P01', message: 'relation does not exist' }), false);
    assert.equal(isTransientDbError({ code: '23505', message: 'duplicate key value' }), false);
  });

  it('recovers from transient DB disconnect using bounded retry and aborts non-retryable errors', async () => {
    let attempts = 0;
    const recovered = await withDbRetry(async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('Connection terminated unexpectedly') as Error & { code?: string };
        err.code = '57P01';
        throw err;
      }
      return 'ok';
    }, 'unit_test_recovery');
    assert.equal(recovered, 'ok');
    assert.equal(attempts, 2);

    let schemaAttempts = 0;
    await assert.rejects(
      () =>
        withDbRetry(async () => {
          schemaAttempts += 1;
          const err = new Error('column missing') as Error & { code?: string };
          err.code = '42703';
          throw err;
        }, 'unit_test_schema'),
      /column missing/,
    );
    assert.equal(schemaAttempts, 1);
  });

  it('detects Gemini HTTP 429, 503, and daily quota exhaustion errors', () => {
    const rate429 = parseGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED: retry in 45s' });
    assert.equal(rate429.status, 429);
    assert.equal(rate429.isRateLimit, true);
    assert.equal(rate429.isDailyQuota, false);
    assert.equal(rate429.retryAfterMs, 45_000);

    const daily = parseGeminiError({
      status: 429,
      message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, PerDay',
    });
    assert.equal(daily.isDailyQuota, true);

    const unavailable = parseGeminiError({ status: 503, message: 'Service UNAVAILABLE' });
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.isServiceUnavailable, true);
  });

  it('uses an explicit Gemini 876-minute retry delay for daily quota cooldown', () => {
    const parsed = parseGeminiError({
      status: 429,
      message: 'RESOURCE_EXHAUSTED',
      details: [{ retryDelay: '876m' }],
    });

    assert.equal(parsed.isDailyQuota, true);
    assert.equal(parsed.retryAfterMs, 876 * 60 * 1000);
  });

  it('uses an explicit Gemini reset timestamp instead of inventing a shorter cooldown', () => {
    const resetAt = new Date(Date.now() + 876 * 60 * 1000).toISOString();
    const parsed = parseGeminiError({
      status: 429,
      message: 'RESOURCE_EXHAUSTED',
      details: [{ resetTime: resetAt }],
    });

    assert.equal(parsed.isDailyQuota, true);
    assert.equal(parsed.resetAtMs, Date.parse(resetAt));
  });

  it('delivers immediate English and Tamil fallback commentary without blocking', () => {
    const originalKey = process.env['GEMINI_API_KEY'];
    delete process.env['GEMINI_API_KEY'];
    try {
      let received: { en: string; ta: string; status: string } | null = null;
      enqueueBallCommentary(
        {
          delivery: {
            outcome: '4',
            runsBat: 4,
            runsExtra: 0,
            totalRuns: 4,
            extraType: null,
            isLegal: true,
            isWicket: false,
            wicketKind: null,
          },
          batter: 'R. Gaikwad',
          bowler: 'J. Bumrah',
          overLabel: '1.2',
          battingTeam: 'Chennai Strikers',
          scoreAfter: 12,
          wicketsAfter: 0,
        },
        (res) => {
          received = res;
        },
      );
      assert.ok(received);
      assert.equal((received as { status: string }).status, 'fallback');
      assert.ok((received as { en: string }).en.includes('Four'));
      assert.ok((received as { ta: string }).ta.length > 0);
    } finally {
      if (originalKey !== undefined) process.env['GEMINI_API_KEY'] = originalKey;
    }
  });
});

describe('Ask the Match deterministic DB-backed fallback', () => {
  const sampleMatchContext: Record<string, unknown> = {
    matchTitle: 'Chennai Strikers vs Mumbai Titans',
    venue: 'MA Chidambaram Stadium, Chennai',
    status: 'live',
    toss: 'Chennai Strikers won the toss and elected to bat first',
    winner: null,
    scoreboard: {
      matchId: 'demo',
      status: 'live',
      currentInnings: 2,
      oversPerInnings: 20,
      battingTeam: 'MT',
      battingTeamName: 'Mumbai Titans',
      bowlingTeam: 'CS',
      bowlingTeamName: 'Chennai Strikers',
      runs: 112,
      wickets: 3,
      legalBalls: 78,
      overs: '13.0',
      crr: 8.62,
      rrr: 9.86,
      targetScore: 181,
      runsNeeded: 69,
      ballsRemaining: 42,
      striker: 'S. Yadav',
      nonStriker: 'T. Varma',
      bowler: 'M. Pathirana',
      winner: null,
    },
    topScorer: {
      innings: 1,
      name: 'R. Gaikwad',
      team: 'CS',
      runs: 64,
      balls: 41,
      fours: 7,
      sixes: 2,
      strikeRate: 156.1,
      isOut: true,
      dismissal: 'caught at long-on b J. Bumrah',
    },
    highestStrikeRateBatterMin3Balls: {
      innings: 2,
      name: 'S. Yadav',
      team: 'MT',
      runs: 38,
      balls: 19,
      fours: 4,
      sixes: 2,
      strikeRate: 200.0,
      isOut: false,
      dismissal: null,
    },
    leadingBowler: {
      innings: 1,
      name: 'J. Bumrah',
      team: 'MT',
      overs: '4.0',
      runsConceded: 24,
      wickets: 3,
      economy: 6.0,
    },
    allBatters: [
      {
        innings: 1,
        name: 'R. Gaikwad',
        team: 'CS',
        runs: 64,
        balls: 41,
        fours: 7,
        sixes: 2,
        strikeRate: 156.1,
        isOut: true,
        dismissal: 'caught at long-on b J. Bumrah',
      },
      {
        innings: 2,
        name: 'S. Yadav',
        team: 'MT',
        runs: 38,
        balls: 19,
        fours: 4,
        sixes: 2,
        strikeRate: 200.0,
        isOut: false,
        dismissal: null,
      },
    ],
    allBowlers: [
      {
        innings: 1,
        name: 'J. Bumrah',
        team: 'MT',
        overs: '4.0',
        runsConceded: 24,
        wickets: 3,
        economy: 6.0,
      },
      {
        innings: 2,
        name: 'M. Pathirana',
        team: 'CS',
        overs: '3.0',
        runsConceded: 21,
        wickets: 2,
        economy: 7.0,
      },
    ],
  };

  it('uses Gemini response when available', async () => {
    let called = false;
    const answer = await answerMatchQuestion('Who won the toss?', sampleMatchContext, {
      aiClient: {
        interactions: {
          create: async () => {
            called = true;
            return { output_text: 'Mumbai Titans are 112/3 after 13.0 overs.' };
          },
        },
      },
    });
    assert.equal(called, true);
    assert.equal(answer, 'Mumbai Titans are 112/3 after 13.0 overs.');
  });

  it('answers current scoreboard questions from the active innings when Gemini returns a historical score', async () => {
    let called = false;
    const answer = await answerMatchQuestion('What is the current score?', sampleMatchContext, {
      aiClient: {
        interactions: {
          create: async () => {
            called = true;
            return { output_text: 'Chennai Strikers are 155/5 after 13.1 overs.' };
          },
        },
      },
    });

    assert.equal(called, false);
    assert.match(answer, /Mumbai Titans are 112\/3 in 13\.0\/20\.0 overs \(Innings 2/);
    assert.doesNotMatch(answer, /155\/5|13\.1/);
  });

  it('keeps the homepage scoreboard and Ask the Match on the same active innings', () => {
    const scoreboard = sampleMatchContext['scoreboard'] as Record<string, unknown>;
    const answer = answerMatchQuestionFromData('What is the current score?', sampleMatchContext);

    assert.equal(scoreboard['currentInnings'], 2);
    assert.match(answer, /Mumbai Titans are 112\/3/);
    assert.match(answer, /Innings 2/);
  });

  it('uses the latest authoritative scoreboard as it advances across successive snapshots', async () => {
    const snapshots = [
      { runs: 29, wickets: 2, legalBalls: 21, overs: '3.3', crr: 8.29 },
      { runs: 91, wickets: 3, legalBalls: 39, overs: '6.3', crr: 14 },
      { runs: 121, wickets: 4, legalBalls: 55, overs: '9.1', crr: 13.2 },
    ];

    const questions = [
      { question: 'What is the current score?', value: (s: (typeof snapshots)[number]) => `${s.runs}/${s.wickets}` },
      { question: 'What is the current run rate?', value: (s: (typeof snapshots)[number]) => s.crr.toFixed(2) },
      { question: 'How many wickets have fallen?', value: (s: (typeof snapshots)[number]) => `${s.wickets} wickets` },
      { question: 'What is the current over?', value: (s: (typeof snapshots)[number]) => s.overs },
    ];

    for (const { question, value } of questions) {
      assert.equal(isCurrentScoreboardQuestion(question), true);
      let geminiCalled = false;

      for (const snapshot of snapshots) {
        const context = {
          status: 'live',
          scoreboard: {
            matchId: 'demo',
            status: 'live',
            currentInnings: 1,
            oversPerInnings: 10,
            battingTeam: 'MM',
            battingTeamName: 'Mumbai Mavericks',
            bowlingTeam: 'CC',
            bowlingTeamName: 'Chennai Chargers',
            runs: snapshot.runs,
            wickets: snapshot.wickets,
            legalBalls: snapshot.legalBalls,
            overs: snapshot.overs,
            crr: snapshot.crr,
            rrr: 0,
            targetScore: null,
            runsNeeded: null,
            ballsRemaining: 60 - snapshot.legalBalls,
            striker: '-',
            nonStriker: '-',
            bowler: '-',
            partnershipRuns: 0,
            partnershipBalls: 0,
            extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
            recentBalls: [],
            winner: null,
            lastSeq: snapshot.legalBalls,
          },
        };

        const answer = await answerMatchQuestion(question, context, {
          aiClient: {
            interactions: {
              create: async () => {
                geminiCalled = true;
                return { output_text: 'stale Gemini answer' };
              },
            },
          },
        });

        assert.match(answer, new RegExp(value(snapshot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      }

      assert.equal(geminiCalled, false);
    }
  });

  it('routes current-bowler questions to the verified active scoreboard', () => {
    assert.equal(isCurrentScoreboardQuestion('Who is bowling right now?'), true);
    const answer = answerMatchQuestionFromData('Who is bowling right now?', {
      status: 'live',
      scoreboard: {
        ...(sampleMatchContext['scoreboard'] as Record<string, unknown>),
        bowler: 'M. Pathirana',
        bowlingTeamName: 'Mumbai Titans',
      },
    });
    assert.match(answer, /M\. Pathirana/);
    assert.match(answer, /currently bowling/);
  });

  it('returns unavailable instead of historical statistics when current data is missing', () => {
    const answer = answerMatchQuestionFromData('Who is bowling right now?', {
      status: 'live',
      scoreboard: null,
    });
    assert.match(answer, /unavailable/i);
    assert.doesNotMatch(answer, /M\. Pathirana|Mumbai Titans/);
  });

  it('falls back to stored match data on daily quota, rate limit, 503, missing client, or empty output', async () => {
    const quotaError = Object.assign(
      new Error('Quota exceeded for metric: requests per day, limit: 0, PerDay'),
      { status: 429 },
    );
    const unavailableError = Object.assign(new Error('Service UNAVAILABLE'), { status: 503 });

    const quotaAnswer = await answerMatchQuestion('What is the current score?', sampleMatchContext, {
      aiClient: {
        interactions: {
          create: async () => {
            throw quotaError;
          },
        },
      },
    });
    assert.match(quotaAnswer, /Mumbai Titans are 112\/3 in 13\.0\/20\.0 overs/);
    assert.match(quotaAnswer, /Target: 181/);
    assert.match(quotaAnswer, /69 runs/);

    const unavailableAnswer = await answerMatchQuestion('How many wickets have fallen?', sampleMatchContext, {
      aiClient: {
        interactions: {
          create: async () => {
            throw unavailableError;
          },
        },
      },
    });
    assert.match(unavailableAnswer, /lost 3 wickets/);
    assert.match(unavailableAnswer, /7 wickets remaining/);

    const noClientAnswer = await answerMatchQuestion('What is the current run rate?', sampleMatchContext, {
      aiClient: null,
    });
    assert.match(noClientAnswer, /8\.62/);
    assert.match(noClientAnswer, /Required run rate is 9\.86/);

    const emptyOutputAnswer = await answerMatchQuestion('Who is the top scorer?', sampleMatchContext, {
      aiClient: {
        interactions: {
          create: async () => ({ output_text: '   ' }),
        },
      },
    });
    assert.match(emptyOutputAnswer, /R\. Gaikwad/);
    assert.match(emptyOutputAnswer, /64 runs/);
  });

  it('answers all supported match questions accurately from database snapshot', () => {
    const overs = answerMatchQuestionFromData('How many overs have been bowled?', sampleMatchContext);
    assert.match(overs, /13\.0\/20\.0 overs/);
    assert.match(overs, /42 balls remaining/);

    const currentBowler = answerMatchQuestionFromData('Who is bowling right now?', sampleMatchContext);
    assert.match(currentBowler, /M\. Pathirana/);
    assert.match(currentBowler, /2\/21 in 3\.0 overs/);

    const bowlingFigures = answerMatchQuestionFromData('Show bowling figures', sampleMatchContext);
    assert.match(bowlingFigures, /J\. Bumrah \(MT\) \[Inn 1\]: 3\/24 in 4\.0 overs \(economy 6\.00\)/);

    const specificBowler = answerMatchQuestionFromData('What are Bumrah bowling stats?', sampleMatchContext);
    assert.match(specificBowler, /J\. Bumrah/);
    assert.match(specificBowler, /3\/24/);

    const strikeRate = answerMatchQuestionFromData('Which player has the highest strike rate?', sampleMatchContext);
    assert.match(strikeRate, /S\. Yadav/);
    assert.match(strikeRate, /200\.0/);

    const status = answerMatchQuestionFromData('What is the current innings and match status?', sampleMatchContext);
    assert.match(status, /Match status: live/);
    assert.match(status, /Innings 2 of 2/);

    const completedContext: Record<string, unknown> = {
      ...sampleMatchContext,
      status: 'completed',
      winner: 'Mumbai Titans (MT) won by 5 wickets',
      scoreboard: { ...(sampleMatchContext['scoreboard'] as Record<string, unknown>), status: 'completed' },
    };
    const winnerAnswer = answerMatchQuestionFromData('Who won the match?', completedContext);
    assert.match(winnerAnswer, /Match status: completed/);
    assert.match(winnerAnswer, /Mumbai Titans \(MT\) won by 5 wickets/);
  });

  it('refuses unknown or unsupported questions without inventing statistics', () => {
    const weather = answerMatchQuestionFromData('What is the weather forecast today?', sampleMatchContext);
    assert.match(weather, /unavailable in the stored match data/i);

    const history = answerMatchQuestionFromData('Who won the 2011 World Cup?', sampleMatchContext);
    assert.match(history, /unavailable in the stored match data/i);

    const random = answerMatchQuestionFromData('Tell me a joke about cricket', sampleMatchContext);
    assert.match(random, /unavailable in the stored match data/i);

    const upcomingContext: Record<string, unknown> = {
      matchTitle: 'Bengaluru Royals vs Kolkata Hawks',
      venue: 'M. Chinnaswamy Stadium, Bengaluru',
      status: 'upcoming',
      scoreboard: null,
      topScorer: null,
      highestStrikeRateBatterMin3Balls: null,
      leadingBowler: null,
      allBatters: [],
      allBowlers: [],
    };
    assert.match(
      answerMatchQuestionFromData('Who is the top scorer?', upcomingContext),
      /unavailable/i,
    );
    assert.match(
      answerMatchQuestionFromData('Show bowling figures', upcomingContext),
      /not available/i,
    );
    assert.match(
      answerMatchQuestionFromData('What is the current score?', upcomingContext),
      /No score is available yet/i,
    );
    assert.match(
      answerMatchQuestionFromData('What is the match status?', upcomingContext),
      /upcoming/i,
    );
  });
});

describe('Chat moderation', () => {
  it('allows clean messages after successful Gemini moderation', async () => {
    let requestedModel = '';
    const result = await moderateChatMessage('Great shot!', {
      aiClient: {
        interactions: {
          create: async (params) => {
            requestedModel = String(params['model']);
            return {
              output_text: JSON.stringify({ allowed: true, reason: 'Safe sports chat.' }),
            };
          },
        },
      },
    });

    assert.deepEqual(result, { allowed: true });
    assert.equal(requestedModel, 'gemini-3.5-flash-lite');
  });

  it('rejects inappropriate messages with HTTP 422 semantics', async () => {
    const result = await moderateChatMessage('Bad message', {
      aiClient: {
        interactions: {
          create: async () =>
            ({ output_text: JSON.stringify({ allowed: false, reason: 'Abusive language.' }) }),
        },
      },
    });

    assert.equal(result.allowed, false);
    assert.equal(result.statusCode, 422);
    assert.equal(result.unavailable, false);
  });

  it('fails closed with HTTP 503 when moderation is unavailable', async () => {
    const result = await moderateChatMessage('Great shot!', {
      aiClient: {
        interactions: {
          create: async () => {
            throw Object.assign(new Error('Service UNAVAILABLE'), { status: 503 });
          },
        },
      },
    });

    assert.equal(result.allowed, false);
    assert.equal(result.statusCode, 503);
    assert.equal(result.unavailable, true);
  });

  it('reports a clear retry reason when Gemini quota is exhausted', async () => {
    const result = await moderateChatMessage('Great shot!', {
      aiClient: {
        interactions: {
          create: async () => {
            throw Object.assign(
              new Error('Quota exceeded for metric: requests per day, limit: 0, PerDay'),
              { status: 429 },
            );
          },
        },
      },
    });

    assert.equal(result.allowed, false);
    assert.equal(result.statusCode, 503);
    assert.match(result.reason ?? '', /quota is exhausted/i);
    assert.match(result.reason ?? '', /retry/i);
  });

  it('avoids repeated Gemini calls during quota cooldown and recovers after expiry', async () => {
    let calls = 0;
    const state = {
      cooldownUntil: 0,
      consecutiveFailures: 0,
      dailyQuotaExhausted: false,
      lastLogAt: 0,
      lastRequestAt: 0,
    };
    const aiClient = {
      interactions: {
        create: async () => {
          calls += 1;
          if (calls === 1) {
            throw Object.assign(
              new Error('Quota exceeded for metric: requests per day, limit: 0, PerDay'),
              { status: 429, details: [{ retryDelay: '876m' }] },
            );
          }
          return { output_text: JSON.stringify({ allowed: true, reason: 'Safe.' }) };
        },
      },
    };

    const exhausted = await moderateChatMessage('Great shot!', {
      aiClient,
      state,
    });
    assert.equal(exhausted.allowed, false);
    assert.equal(exhausted.statusCode, 503);
    assert.match(exhausted.reason ?? '', /876 minute\(s\)/);

    const blocked = await moderateChatMessage('Great shot!', {
      aiClient,
      state,
    });
    assert.equal(blocked.allowed, false);
    assert.equal(calls, 1);

    state.cooldownUntil = Date.now() - 1;
    const recovered = await moderateChatMessage('Great shot!', {
      aiClient,
      state,
    });
    assert.deepEqual(recovered, { allowed: true });
    assert.equal(calls, 2);
  });

  it('labels a quota cooldown as conservative when no reset hint is supplied', async () => {
    const state = {
      cooldownUntil: 0,
      consecutiveFailures: 0,
      dailyQuotaExhausted: false,
      lastLogAt: 0,
      lastRequestAt: 0,
    };
    const result = await moderateChatMessage('Great shot!', {
      aiClient: {
        interactions: {
          create: async () => {
            throw Object.assign(
              new Error('Quota exceeded for metric: requests per day, limit: 0, PerDay'),
              { status: 429 },
            );
          },
        },
      },
      state,
    });

    assert.equal(result.allowed, false);
    assert.match(result.reason ?? '', /conservative estimate/);
  });
});

describe('Ask the Match conversation scope', () => {
  it('clears stale history when the demo match resets', () => {
    const beforeReset = getAskConversationKey('demo', 0);
    const afterReset = getAskConversationKey('demo', 1);
    assert.equal(shouldClearAskHistory(beforeReset, afterReset), true);
  });

  it('separates history for mismatched match IDs', () => {
    const demoKey = getAskConversationKey('demo', 0);
    const otherKey = getAskConversationKey('upcoming-mt-br', 0);
    assert.equal(shouldClearAskHistory(demoKey, otherKey), true);
  });

  it('keeps history stable for the same active match and reset generation', () => {
    const key = getAskConversationKey('demo', 3);
    assert.equal(shouldClearAskHistory(key, key), false);
  });
});

describe('Keyboard accessibility helpers', () => {
  it('wraps Tab focus forward from last element to first element', () => {
    const els = ['close', 'email', 'submit', 'google'];
    assert.equal(getFocusTrapTarget(els, 'google', false), 'close');
    assert.equal(getFocusTrapTarget(els, 'email', false), null);
  });

  it('wraps Shift+Tab focus backward from first element to last element', () => {
    const els = ['close', 'email', 'submit', 'google'];
    assert.equal(getFocusTrapTarget(els, 'close', true), 'google');
    assert.equal(getFocusTrapTarget(els, 'submit', true), null);
  });

  it('pulls focus back inside container when active element is outside or empty', () => {
    const els = ['first', 'middle', 'last'];
    assert.equal(getFocusTrapTarget(els, 'outside', false), 'first');
    assert.equal(getFocusTrapTarget(els, 'outside', true), 'last');
    assert.equal(getFocusTrapTarget(els, null, false), 'first');
    assert.equal(getFocusTrapTarget(els, null, true), 'last');
    assert.equal(getFocusTrapTarget([], 'first', false), null);
  });

  it('handles Escape key consistently and ignores other keys', () => {
    assert.equal(shouldCloseOnEscape('Escape'), true);
    assert.equal(shouldCloseOnEscape('Esc'), true);
    assert.equal(shouldCloseOnEscape('Enter'), false);
    assert.equal(shouldCloseOnEscape('Tab'), false);
    assert.equal(shouldCloseOnEscape(' '), false);
  });

  it('navigates prediction over buttons with ArrowRight, ArrowLeft, Home, and End', () => {
    assert.equal(getRovingButtonIndex(0, 4, 'ArrowRight'), 1);
    assert.equal(getRovingButtonIndex(3, 4, 'ArrowRight'), 0);
    assert.equal(getRovingButtonIndex(0, 4, 'ArrowLeft'), 3);
    assert.equal(getRovingButtonIndex(2, 4, 'ArrowLeft'), 1);
    assert.equal(getRovingButtonIndex(2, 4, 'Home'), 0);
    assert.equal(getRovingButtonIndex(1, 4, 'End'), 3);
    assert.equal(getRovingButtonIndex(1, 4, 'Tab'), null);
    assert.equal(getRovingButtonIndex(1, 4, 'Enter'), null);
    assert.equal(getRovingButtonIndex(1, 4, ' '), null);
    assert.equal(getRovingButtonIndex(0, 0, 'ArrowRight'), null);
    assert.equal(getRovingButtonIndex(0, 1, 'ArrowRight'), 0);
    assert.equal(getRovingButtonIndex(0, 1, 'ArrowLeft'), 0);
  });
});
