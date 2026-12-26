import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import {
  closePool,
  db,
  isTransientDbError,
  validateDatabaseSchema,
} from './src/db/index.ts';
import {
  chatMessages,
  deliveries,
  innings,
  leaderboardScores,
  matches,
  predictions,
  users,
} from './src/db/schema.ts';
import {
  hashPassword,
  isConfiguredAdminEmail,
  optionalAuth,
  requireAdmin,
  requireAuth,
  signSessionToken,
  toSafeUser,
  verifyPassword,
  type AuthRequest,
} from './src/lib/auth.ts';
import { isPredictionOpenForOver, type PredictionBucket } from './src/lib/cricketEngine.ts';
import {
  answerMatchQuestion,
  clearCommentaryQueue,
  enqueueBallCommentary,
  generateInningsHighlights,
  isCurrentScoreboardQuestion,
  moderateChatMessage,
} from './src/lib/gemini.ts';
import {
  ActiveScoreboardUnavailableError,
  createFreshDemoMatch,
  ensureMatchesSeeded,
  getAuthoritativeMatchScoreboard,
  getBallsSince,
  getLeaderboard,
  getMatchesList,
  getMatchSnapshot,
  getScoreboardForMatch,
  saveInningsHighlightsSummary,
  simulateDelivery,
  updateDeliveryCommentary,
} from './src/server/matchService.ts';
import { DEMO_MATCH_ID, TEAMS } from './src/server/rosters.ts';
import { adminAuth } from './src/lib/firebase-admin.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

// -----------------------------------------------------------------------------
// WebSocket Hub with Replay/Live Sync Guarantee (Zero Duplicates, Zero Gaps)
// -----------------------------------------------------------------------------
interface ClientState {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  liveQueue: { seq: number; payload: string }[];
}

const clientsByMatch = new Map<string, Set<ClientState>>();

function addClient(client: ClientState) {
  let set = clientsByMatch.get(client.matchId);
  if (!set) {
    set = new Set();
    clientsByMatch.set(client.matchId, set);
  }
  set.add(client);
}

function removeClient(client: ClientState) {
  const set = clientsByMatch.get(client.matchId);
  if (!set) return;
  set.delete(client);
  if (set.size === 0) clientsByMatch.delete(client.matchId);
}

function safeSend(ws: WebSocket, raw: string) {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(raw);
  } catch (err) {
    console.error('WebSocket send failed:', err instanceof Error ? err.message : err);
  }
}

function broadcastEvent(matchId: string, data: Record<string, unknown>) {
  const set = clientsByMatch.get(matchId);
  if (!set || set.size === 0) return;
  const payload = JSON.stringify(data);
  const isBall = data['type'] === 'ball' && typeof data['seq'] === 'number';
  const seq = isBall ? (data['seq'] as number) : -1;

  for (const client of set) {
    if (isBall) {
      if (client.replaying) {
        client.liveQueue.push({ seq, payload });
      } else if (seq > client.lastSentSeq) {
        client.lastSentSeq = seq;
        safeSend(client.ws, payload);
      }
    } else {
      safeSend(client.ws, payload);
    }
  }
}

function emitSimulatedResult(matchId: string, sim: NonNullable<Awaited<ReturnType<typeof simulateDelivery>>>) {
  broadcastEvent(matchId, {
    type: 'ball',
    matchId,
    seq: sim.delivery.seq,
    ball: sim.delivery,
    scoreboard: sim.scoreboard,
    playerStats: sim.playerStats,
    insights: sim.insights,
  });

  if (sim.overCompleted) {
    broadcastEvent(matchId, {
      type: 'prediction_scored',
      matchId,
      innings: sim.overCompleted.innings,
      over: sim.overCompleted.over,
      actualRuns: sim.overCompleted.actualRuns,
      leaderboard: sim.overCompleted.leaderboard,
    });
  }

  if (sim.inningsChanged) {
    broadcastEvent(matchId, {
      type: 'innings_change',
      matchId,
      ...sim.inningsChanged,
    });
    // Generate 3 key highlights asynchronously at end of innings
    void (async () => {
      try {
        const snapshot = await getMatchSnapshot(matchId);
        const topBatters = (snapshot?.allPlayerStats.batters ?? [])
          .filter((b) => b.inningsNumber === sim.inningsChanged!.completedInnings)
          .sort((a, b) => b.runsScored - a.runsScored)
          .slice(0, 3)
          .map((b) => ({ name: b.playerName, runs: b.runsScored, balls: b.ballsFaced }));
        const topBowlers = (snapshot?.allPlayerStats.bowlers ?? [])
          .filter((b) => b.inningsNumber === sim.inningsChanged!.completedInnings)
          .sort((a, b) => b.wicketsTaken - a.wicketsTaken || a.runsConceded - b.runsConceded)
          .slice(0, 3)
          .map((b) => ({
            name: b.playerName,
            wickets: b.wicketsTaken,
            runsConceded: b.runsConceded,
            overs: b.overs,
          }));
        const summaryHighlights = await generateInningsHighlights({
          battingTeam: sim.inningsChanged!.battingTeam,
          bowlingTeam: sim.inningsChanged!.bowlingTeam,
          score: sim.inningsChanged!.score,
          overs: sim.inningsChanged!.overs,
          keyEvents: (snapshot?.insights.highlights ?? []).slice(0, 5).map((h) => ({
            over: h.over,
            outcome: h.label,
            batter: '',
            bowler: '',
            desc: h.description,
          })),
          topBatters,
          topBowlers,
        });
        await saveInningsHighlightsSummary(
          matchId,
          sim.inningsChanged!.completedInnings,
          summaryHighlights,
        );
        broadcastEvent(matchId, {
          type: 'innings_highlights',
          matchId,
          innings: sim.inningsChanged!.completedInnings,
          highlights: summaryHighlights,
        });
      } catch (err) {
        console.error('Async innings highlights failed:', err);
      }
    })();
  }

  if (sim.matchCompleted) {
    broadcastEvent(matchId, {
      type: 'match_completed',
      matchId,
      winner: sim.matchCompleted.winner,
    });
  }

  // Enqueue asynchronous Gemini AI commentary (rate-spaced, never blocks live feed)
  enqueueBallCommentary(
    {
      delivery: sim.spec,
      batter: sim.delivery.batter,
      bowler: sim.delivery.bowler,
      overLabel: sim.delivery.overLabel,
      battingTeam: sim.battingTeamName,
      scoreAfter: sim.delivery.scoreAfter,
      wicketsAfter: sim.delivery.wicketsAfter,
    },
    (commentary) => {
      void (async () => {
        try {
          await updateDeliveryCommentary(
            matchId,
            sim.delivery.seq,
            commentary.en,
            commentary.ta,
            commentary.status,
          );
          if (commentary.status === 'generated') {
            broadcastEvent(matchId, {
              type: 'commentary_update',
              matchId,
              seq: sim.delivery.seq,
              commentaryEn: commentary.en,
              commentaryTa: commentary.ta,
              aiCommentaryStatus: commentary.status,
            });
          }
        } catch (err) {
          console.error(
            'Async commentary update failed:',
            err instanceof Error ? err.message : err,
          );
        }
      })();
    },
  );
}

// -----------------------------------------------------------------------------
// Chat Rate Limiting (5 messages per 10 seconds per user) & Duplicate Prevention
// -----------------------------------------------------------------------------
const chatRateWindow = new Map<number, number[]>();
const lastChatByUser = new Map<number, { text: string; at: number }>();

function checkChatRateLimit(userId: number, text: string): { ok: boolean; status?: number; error?: string } {
  const now = Date.now();
  const windowMs = 10_000;
  const maxMsgs = 5;

  const recent = (chatRateWindow.get(userId) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= maxMsgs) {
    return {
      ok: false,
      status: 429,
      error: 'Rate limit exceeded: maximum 5 messages per 10 seconds.',
    };
  }

  const last = lastChatByUser.get(userId);
  if (last && last.text.toLowerCase() === text.toLowerCase() && now - last.at < 15_000) {
    return {
      ok: false,
      status: 409,
      error: 'Duplicate message detected. Please wait before sending the same message again.',
    };
  }

  recent.push(now);
  chatRateWindow.set(userId, recent);
  lastChatByUser.set(userId, { text, at: now });
  return { ok: true };
}

// -----------------------------------------------------------------------------
// Zod Validation Schemas
// -----------------------------------------------------------------------------
const signupSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60),
  email: z.string().trim().email('Please enter a valid email address').max(120),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

const chatSchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(300, 'Message must be 300 characters or fewer'),
});

const askSchema = z.object({
  question: z.string().trim().min(2, 'Please enter a question').max(400),
});

const favouritesSchema = z.object({
  teams: z.array(z.string().trim().min(2).max(4)).max(4),
});

// -----------------------------------------------------------------------------
// Express Application Setup
// -----------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// Auth: Signup
app.post('/api/auth/signup', async (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid signup input.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const name = parsed.data.name;
  const password = parsed.data.password;

  try {
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing[0]) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = hashPassword(password);
    const uid = `local:${crypto.randomUUID()}`;
    // Public signup always assigns the 'fan' role to prevent self-elevation
    const [created] = await db
      .insert(users)
      .values({
        uid,
        name,
        email,
        passwordHash,
        role: 'fan',
        favouriteTeams: ['CS'],
      })
      .returning();

    if (!created) {
      res.status(500).json({ error: 'Could not create account.' });
      return;
    }

    const safeUser = toSafeUser(created);
    const token = signSessionToken(safeUser);
    res.status(201).json({ token, user: safeUser });
  } catch (error) {
    console.error('Signup error:', error);
    res.status(500).json({ error: 'Failed to create account. Please try again.' });
  }
});

// Auth: Login
app.post('/api/auth/login', async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid login input.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const password = parsed.data.password;

  try {
    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!userRow || !verifyPassword(password, userRow.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const safeUser = toSafeUser(userRow);
    const token = signSessionToken(safeUser);
    res.json({ token, user: safeUser });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Failed to log in. Please try again.' });
  }
});

// Auth: Exchange verified Firebase ID token for user profile + session token
app.post('/api/auth/firebase', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Firebase ID token.' });
    return;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email ?? '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Google account did not provide an email.' });
      return;
    }
    const name = decoded.name || email.split('@')[0] || 'Cricket Fan';
    const isAdmin = isConfiguredAdminEmail(email);

    const [row] = await db
      .insert(users)
      .values({
        uid: decoded.uid,
        name,
        email,
        role: isAdmin ? 'admin' : 'fan',
        favouriteTeams: ['CS'],
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          uid: decoded.uid,
          name,
          ...(isAdmin ? { role: 'admin' } : {}),
        },
      })
      .returning();

    const safeUser = toSafeUser(row);
    const token = signSessionToken(safeUser);
    res.json({ token, user: safeUser });
  } catch (error) {
    console.error('Firebase token exchange failed:', error);
    res.status(401).json({ error: 'Invalid Google sign-in token.' });
  }
});

// Auth: Current user
app.get('/api/auth/me', requireAuth, (req: AuthRequest, res: Response) => {
  res.json({ user: req.user });
});

// Auth: Logout
app.post('/api/auth/logout', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// Auth: Update favourite teams
app.put('/api/auth/favourites', requireAuth, async (req: AuthRequest, res: Response) => {
  const parsed = favouritesSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid favourite teams list.' });
    return;
  }
  const validCodes = parsed.data.teams.filter((t) => Boolean(TEAMS[t]));
  try {
    const [updated] = await db
      .update(users)
      .set({ favouriteTeams: validCodes })
      .where(eq(users.id, req.user!.id))
      .returning();
    res.json({ user: toSafeUser(updated) });
  } catch (error) {
    console.error('Update favourites failed:', error);
    res.status(500).json({ error: 'Could not update favourite teams.' });
  }
});

// Matches: List all
app.get('/api/matches', async (_req: Request, res: Response) => {
  try {
    const list = await getMatchesList();
    res.json({ matches: list });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load matches.';
    res.status(500).json({ error: msg });
  }
});

// Matches: Full snapshot
app.get('/api/matches/:id', optionalAuth, async (req: AuthRequest, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  try {
    const snapshot = await getMatchSnapshot(matchId, req.user?.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    res.json(snapshot);
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load match.';
    res.status(500).json({ error: msg });
  }
});

// Matches: Balls since sequence number (ascending)
app.get('/api/matches/:id/balls', async (req: Request, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  const sinceRaw = req.query['since'];
  const since = sinceRaw !== undefined ? Number(sinceRaw) : 0;

  if (!Number.isFinite(since) || since < 0) {
    res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer.' });
    return;
  }

  try {
    await ensureMatchesSeeded();
    const [exists] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (!exists) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const balls = await getBallsSince(matchId, Math.floor(since));
    res.json({ balls });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load deliveries.';
    res.status(500).json({ error: msg });
  }
});

// Predictions: Submit over run bucket prediction
app.post('/api/matches/:id/predictions', requireAuth, async (req: AuthRequest, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  const parsed = predictionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message ?? 'Invalid prediction payload. Expected innings, over, and bucket ("0-5", "6-10", or "11+").',
    });
    return;
  }

  const { innings: targetInnings, over: targetOver, bucket } = parsed.data;

  try {
    await ensureMatchesSeeded();
    const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const [inn] = await db
      .select()
      .from(innings)
      .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, match.currentInnings)))
      .limit(1);

    const [targetOverDelivery] = await db
      .select({ id: deliveries.id })
      .from(deliveries)
      .where(
        and(
          eq(deliveries.matchId, matchId),
          eq(deliveries.innings, targetInnings),
          eq(deliveries.over, targetOver - 1),
        ),
      )
      .limit(1);

    const openCheck = isPredictionOpenForOver(
      match.status,
      match.currentInnings,
      targetInnings,
      inn?.legalBalls ?? 0,
      targetOver,
      match.oversPerInnings,
      Boolean(targetOverDelivery),
    );

    if (!openCheck.open) {
      res.status(409).json({ error: openCheck.reason ?? 'Prediction window is closed.' });
      return;
    }

    const existing = await db
      .select({ id: predictions.id })
      .from(predictions)
      .where(
        and(
          eq(predictions.matchId, matchId),
          eq(predictions.userId, req.user!.id),
          eq(predictions.innings, targetInnings),
          eq(predictions.over, targetOver),
        ),
      )
      .limit(1);

    if (existing[0]) {
      res.status(409).json({
        error: `You have already submitted a prediction for Innings ${targetInnings}, Over ${targetOver}.`,
      });
      return;
    }

    const [created] = await db
      .insert(predictions)
      .values({
        matchId,
        userId: req.user!.id,
        innings: targetInnings,
        over: targetOver,
        bucket: bucket as PredictionBucket,
      })
      .returning();

    // Ensure user appears on match leaderboard table immediately
    const userPreds = await db
      .select({ id: predictions.id })
      .from(predictions)
      .where(and(eq(predictions.matchId, matchId), eq(predictions.userId, req.user!.id)));

    await db
      .insert(leaderboardScores)
      .values({
        matchId,
        userId: req.user!.id,
        totalPoints: 0,
        correctPredictions: 0,
        totalPredictions: userPreds.length,
      })
      .onConflictDoUpdate({
        target: [leaderboardScores.matchId, leaderboardScores.userId],
        set: {
          totalPredictions: userPreds.length,
          updatedAt: new Date(),
        },
      });

    res.status(201).json({
      prediction: {
        ...created,
        createdAt: created.createdAt.toISOString(),
        scoredAt: created.scoredAt ? created.scoredAt.toISOString() : null,
      },
    });
  } catch (error) {
    console.error('Prediction submit error:', error);
    res.status(500).json({ error: 'Could not save prediction.' });
  }
});

// Leaderboard
app.get('/api/matches/:id/leaderboard', async (req: Request, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  try {
    await ensureMatchesSeeded();
    const leaderboard = await getLeaderboard(matchId);
    res.json({ leaderboard });
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Failed to load leaderboard.';
    res.status(500).json({ error: msg });
  }
});

// Chat: List recent messages
app.get('/api/matches/:id/chat', async (req: Request, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  try {
    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.matchId, matchId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(60);
    res.json({
      messages: rows.reverse().map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error('Failed to load chat:', error);
    res.status(500).json({ error: 'Failed to load chat messages.' });
  }
});

// Chat: Post message with rate limit + duplicate check + Gemini AI moderation (422 if abusive)
app.post('/api/matches/:id/chat', requireAuth, async (req: AuthRequest, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid chat message.' });
    return;
  }

  const text = parsed.data.text;

  const rateCheck = checkChatRateLimit(req.user!.id, text);
  if (!rateCheck.ok) {
    res.status(rateCheck.status ?? 429).json({ error: rateCheck.error });
    return;
  }

  try {
    await ensureMatchesSeeded();
    const [match] = await db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      const statusCode = moderation.statusCode ?? (moderation.unavailable ? 503 : 422);
      res.status(statusCode).json({
        error:
          moderation.reason ??
          (statusCode === 503
            ? 'Chat moderation is temporarily unavailable. Please try again shortly.'
            : 'Message rejected by moderation for inappropriate language.'),
      });
      return;
    }

    const [created] = await db
      .insert(chatMessages)
      .values({
        matchId,
        userId: req.user!.id,
        userName: req.user!.name,
        userRole: req.user!.role,
        text,
        moderationStatus: 'approved',
      })
      .returning();

    const dto = {
      ...created,
      createdAt: created.createdAt.toISOString(),
    };

    broadcastEvent(matchId, {
      type: 'chat',
      matchId,
      message: dto,
    });

    res.status(201).json({ message: dto });
  } catch (error) {
    console.error('Chat post error:', error);
    res.status(500).json({ error: 'Could not send chat message.' });
  }
});

// Ask the Match AI Assistant (strictly grounded in PostgreSQL data)
app.post('/api/matches/:id/ask', async (req: Request, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  const parsed = askSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Please enter a valid question.' });
    return;
  }

  try {
    if (isCurrentScoreboardQuestion(parsed.data.question)) {
      const authoritative = await getAuthoritativeMatchScoreboard(matchId);
      if (!authoritative) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const answer = await answerMatchQuestion(parsed.data.question, {
        status: authoritative.match.status,
        scoreboard: authoritative.scoreboard,
      });
      res.json({ answer });
      return;
    }

    const snapshot = await getMatchSnapshot(matchId);
    if (!snapshot) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const batters = snapshot.allPlayerStats.batters.map((b) => ({
      innings: b.inningsNumber,
      name: b.playerName,
      team: b.team,
      runs: b.runsScored,
      balls: b.ballsFaced,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      isOut: b.isOut,
      dismissal: b.dismissalText,
    }));

    const bowlers = snapshot.allPlayerStats.bowlers.map((b) => ({
      innings: b.inningsNumber,
      name: b.playerName,
      team: b.team,
      overs: b.overs,
      runsConceded: b.runsConceded,
      wickets: b.wicketsTaken,
      economy: b.economy,
    }));

    const topBatter = [...batters].sort((a, b) => b.runs - a.runs)[0] ?? null;
    const highestStrikeRateBatter =
      [...batters]
        .filter((b) => b.balls >= 3)
        .sort((a, b) => b.strikeRate - a.strikeRate)[0] ?? null;
    const topBowler =
      [...bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0] ?? null;

    const context = {
      matchTitle: snapshot.match.title,
      venue: snapshot.match.venue,
      status: snapshot.match.status,
      toss: snapshot.match.tossSummary,
      winner: snapshot.match.winner,
      scoreboard: snapshot.scoreboard,
      insightsEstimate: {
        winProbTeamA: `${snapshot.match.teamAName}: ${snapshot.insights.winProbTeamA}%`,
        winProbTeamB: `${snapshot.match.teamBName}: ${snapshot.insights.winProbTeamB}%`,
        projectedScore: snapshot.insights.projectedScore,
        note: 'These are statistical estimates, not guaranteed outcomes.',
      },
      inningsBreakdown: snapshot.innings.map((i) => ({
        innings: i.inningsNumber,
        battingTeam: i.battingTeam,
        bowlingTeam: i.bowlingTeam,
        score: `${i.runs}/${i.wickets}`,
        overs: i.overs,
        crr: i.crr,
      })),
      topScorer: topBatter,
      highestStrikeRateBatterMin3Balls: highestStrikeRateBatter,
      leadingBowler: topBowler,
      allBatters: batters,
      allBowlers: bowlers,
      last5Deliveries: snapshot.deliveries.slice(0, 5).map((d) => ({
        over: d.overLabel,
        outcome: d.outcome,
        batter: d.batter,
        bowler: d.bowler,
        totalRuns: d.totalRuns,
        scoreAfter: `${d.scoreAfter}/${d.wicketsAfter}`,
      })),
    };

    const answer = await answerMatchQuestion(parsed.data.question, context);
    res.json({ answer });
  } catch (error) {
    if (error instanceof ActiveScoreboardUnavailableError) {
      res.status(503).json({ error: error.message });
      return;
    }
    const msg = error instanceof Error ? error.message : 'Unable to answer question right now.';
    res.status(502).json({ error: msg });
  }
});

// Admin: Manually trigger simulation
app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  const countRaw = req.body?.count;
  const count = typeof countRaw === 'number' && Number.isFinite(countRaw)
    ? Math.max(1, Math.min(6, Math.floor(countRaw)))
    : 1;

  try {
    await ensureMatchesSeeded();
    const createdBalls = [];
    for (let i = 0; i < count; i++) {
      const sim = await simulateDelivery(matchId);
      if (!sim) break;
      emitSimulatedResult(matchId, sim);
      createdBalls.push(sim.delivery);
    }

    if (createdBalls.length === 0) {
      res.status(409).json({ error: 'Match is not live or has already ended.' });
      return;
    }

    res.json({ balls: createdBalls, scoreboard: await getScoreboardForMatch(matchId) });
  } catch (error) {
    console.error('Manual simulate error:', error);
    res.status(500).json({ error: 'Simulation failed.' });
  }
});

// Admin: Reset demo match
app.post('/api/matches/:id/reset', requireAuth, requireAdmin, async (req: AuthRequest, res: Response) => {
  const matchId = String(req.params['id'] || DEMO_MATCH_ID);
  if (matchId !== DEMO_MATCH_ID) {
    res.status(400).json({ error: 'Only the demo match can be reset.' });
    return;
  }
  try {
    await createFreshDemoMatch(true);
    const snapshot = await getMatchSnapshot(matchId);
    broadcastEvent(matchId, {
      type: 'match_reset',
      matchId,
      scoreboard: snapshot?.scoreboard,
    });
    res.json({ ok: true, match: snapshot });
  } catch (error) {
    console.error('Demo reset failed:', error);
    res.status(500).json({ error: 'Could not reset demo match.' });
  }
});

// -----------------------------------------------------------------------------
// Static / Vite Integration & HTTP + WebSocket Server
// -----------------------------------------------------------------------------
async function startServer() {
  await validateDatabaseSchema();
  await ensureMatchesSeeded();

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);

  // WebSocket server at /ws?matchId=demo&since=SEQ
  const wss = new WebSocketServer({ server, path: '/ws' });
  const aliveSockets = new WeakMap<WebSocket, boolean>();

  wss.on('error', (err) => {
    console.error('WebSocket server error:', err.message);
  });

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
    const matchId = url.searchParams.get('matchId') || DEMO_MATCH_ID;
    const sinceParam = Number(url.searchParams.get('since') ?? '0');
    const since = Number.isFinite(sinceParam) && sinceParam >= 0 ? Math.floor(sinceParam) : 0;

    aliveSockets.set(ws, true);
    ws.on('pong', () => {
      aliveSockets.set(ws, true);
    });

    const client: ClientState = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: since,
      liveQueue: [],
    };
    addClient(client);

    ws.on('close', () => removeClient(client));
    ws.on('error', (err) => {
      console.error('WebSocket client error:', err.message);
      removeClient(client);
    });

    try {
      await ensureMatchesSeeded();
      // Replay missed deliveries in ascending sequence order
      const missed = await getBallsSince(matchId, since);
      const scoreboard = await getScoreboardForMatch(matchId);

      for (const ball of missed) {
        if (ball.seq > client.lastSentSeq) {
          client.lastSentSeq = ball.seq;
          safeSend(
            ws,
            JSON.stringify({
              type: 'ball',
              matchId,
              seq: ball.seq,
              replayed: true,
              ball,
              scoreboard,
            }),
          );
        }
      }

      // Flush any live balls buffered during replay without duplicates
      client.liveQueue.sort((a, b) => a.seq - b.seq);
      for (const queued of client.liveQueue) {
        if (queued.seq > client.lastSentSeq) {
          client.lastSentSeq = queued.seq;
          safeSend(ws, queued.payload);
        }
      }
      client.liveQueue = [];
      client.replaying = false;

      safeSend(
        ws,
        JSON.stringify({
          type: 'sync_complete',
          matchId,
          lastSeq: client.lastSentSeq,
        }),
      );
    } catch (error) {
      console.error('WebSocket replay error:', error);
      client.replaying = false;
      safeSend(
        ws,
        JSON.stringify({
          type: 'error',
          message: 'Unable to replay missed deliveries.',
        }),
      );
    }
  });

  // Periodic ping/pong heartbeat to clean up dead WebSocket clients
  const heartbeatInterval = setInterval(() => {
    for (const ws of wss.clients) {
      if (aliveSockets.get(ws) === false) {
        ws.terminate();
        continue;
      }
      aliveSockets.set(ws, false);
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, 30_000);

  // Always-running automatic ball simulator (1 delivery every 3 seconds)
  let simBusy = false;
  let completedCooldownTicks = 0;
  let dbErrorBackoffUntil = 0;
  let consecutiveDbErrors = 0;

  const simulatorInterval = setInterval(async () => {
    if (simBusy || Date.now() < dbErrorBackoffUntil) return;
    simBusy = true;
    try {
      await ensureMatchesSeeded();
      const sim = await simulateDelivery(DEMO_MATCH_ID);
      consecutiveDbErrors = 0;
      dbErrorBackoffUntil = 0;
      if (sim) {
        completedCooldownTicks = 0;
        emitSimulatedResult(DEMO_MATCH_ID, sim);
      } else {
        // Match finished — show result for ~12s (4 ticks) then restart a fresh live match
        completedCooldownTicks += 1;
        if (completedCooldownTicks >= 4) {
          completedCooldownTicks = 0;
          await createFreshDemoMatch(true);
          const snapshot = await getMatchSnapshot(DEMO_MATCH_ID);
          broadcastEvent(DEMO_MATCH_ID, {
            type: 'match_reset',
            matchId: DEMO_MATCH_ID,
            scoreboard: snapshot?.scoreboard,
          });
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (isTransientDbError(error)) {
        consecutiveDbErrors += 1;
        const backoffMs = Math.min(30_000, 3_000 * 2 ** Math.min(consecutiveDbErrors - 1, 3));
        dbErrorBackoffUntil = Date.now() + backoffMs;
        console.warn(
          `Simulator paused ${Math.round(backoffMs / 1000)}s after transient PostgreSQL disconnect: ${msg}`,
        );
      } else {
        console.error('Simulator tick error:', msg);
      }
    } finally {
      simBusy = false;
    }
  }, 3000);

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down Krikbuzz Live gracefully...`);
    clearInterval(simulatorInterval);
    clearInterval(heartbeatInterval);
    clearCommentaryQueue();
    wss.close();
    server.close(() => {
      void closePool().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5_000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  server.on('close', () => {
    clearInterval(simulatorInterval);
    clearInterval(heartbeatInterval);
    clearCommentaryQueue();
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Krikbuzz Live server running on http://0.0.0.0:${PORT}`);
  });
}

// Guard against unhandled database/socket errors crashing the process
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection caught:', reason instanceof Error ? reason.message : reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception caught:', err.message);
  if ((err as { code?: string }).code === 'EADDRINUSE') {
    process.exit(1);
  }
});

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
