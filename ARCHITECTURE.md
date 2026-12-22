# Krikbuzz Live — Architecture & Database Documentation

## System Overview

```
React 19 SPA (Vite + Tailwind CSS v4 + Recharts)
        │
        ├── REST JSON (Bearer Auth in memory) ──▶ Express API (server.ts, default port 3000)
        │                                               ├── Drizzle ORM (pg.Pool) ──▶ PostgreSQL (Cloud SQL)
        │                                               ├── Gemini SDK            ──▶ @google/genai (server-side)
        │                                               └── Firebase Admin        ──▶ ID token verification
        │
        └── WebSocket /ws?matchId=demo&since=SEQ ──▶ ws Hub (server.ts, 30s ping/pong)
                                                            ▲
                                              3s Demo Ball Simulator (Row-locked DB Tx)
```

### Runtime Topology

- **Backend entry point (`server.ts`)**: Single Node.js (`>=22.0.0`) process hosting Express REST routes, the `ws` WebSocket server at `/ws`, and the 3-second automatic simulator for the `demo` match.
  - In development (`NODE_ENV !== 'production'`), mounts Vite in `middlewareMode` with `appType: 'spa'`.
  - In production (`NODE_ENV=production`), serves static files from `dist/` (including `dist/src/assets` copied during `vite build`) with SPA fallback to `dist/index.html`.
  - Disables `x-powered-by` and limits JSON request bodies to `100kb`.
  - Handles `SIGTERM` / `SIGINT` gracefully by clearing intervals, flushing the commentary queue to fallback, closing WebSocket/HTTP servers, and closing the PostgreSQL pool (5s force-exit safety timer).
  - Registers process-level `unhandledRejection` and `uncaughtException` guards (exiting with code `1` on `EADDRINUSE`).
- **Backend modules**:
  - `src/server/matchService.ts`: Seeding (`ensureMatchesSeeded`), demo reset (`createFreshDemoMatch`), delivery simulation (`simulateDelivery`), scoreboard/stats formatting, leaderboard queries, delivery replay (`getBallsSince`), and async commentary/highlights persistence.
  - `src/server/rosters.ts`: Static metadata, player rosters, and asset paths for the 4 teams (`CS`, `MT`, `BR`, `KH`) and `DEMO_MATCH_ID = 'demo'`.
  - `src/lib/cricketEngine.ts`: Pure cricket calculations, prediction bucketing/scoring/locking, strike rotation, delivery generator, deterministic EN/TA fallback commentary, and statistical win-probability/projected-score estimates.
  - `src/lib/auth.ts`: `scrypt` hashing, HMAC-SHA256 session tokens, `optionalAuth` / `requireAuth` / `requireAdmin` middleware, and Firebase token resolution.
  - `src/lib/firebase-admin.ts`: Initializes `firebase-admin` using `projectId` from `firebase-applet-config.json`.
  - `src/lib/gemini.ts`: Server-side `@google/genai` integration with independent per-feature cooldowns, serialized request gates, and bounded commentary queue.
  - `src/db/index.ts` & `src/db/schema.ts`: PostgreSQL pool, retry/transaction helpers, and Drizzle table definitions.
- **Frontend (`src/`)**:
  - `src/App.tsx`: Top-level navigation (`overview`, `live`, `predictions`, `leaderboard`, `analytics`), initial snapshot fetch, WebSocket lifecycle/reconnect management, and in-memory auth state.
  - `src/lib/api.ts`: Fetch wrapper holding the session token solely in JS memory (`memoryToken`) and throwing `ApiError` with HTTP status codes.
  - `src/lib/firebase.ts`: Client-side Google sign-in popup using `firebase-applet-config.json`.
  - `src/components/`: `ScoreboardHero`, `OverviewSection`, `CommentaryFeed`, `PredictionsPanel`, `LeaderboardPanel`, `ChatPanel`, `AskMatchPanel`, `AnalyticsView`, `AuthModal`, and `TeamLogo`.

## WebSocket Synchronization Protocol

Endpoint: `/ws?matchId=demo&since=SEQ` (the frontend connects specifically to `matchId=demo`).

### Replay & Live Guarantee (Zero Duplicates, Zero Gaps)

1. On connection, the server registers the client in `replaying = true` mode with `lastSentSeq = since` (non-negative integer floor).
2. Any live `ball` events broadcast during replay are appended to the client's `liveQueue`.
3. The server queries PostgreSQL for `deliveries` where `seq > since` ordered `ASC` and sends each as `{ type: "ball", matchId, seq, replayed: true, ball, scoreboard }`.
4. The server sorts `liveQueue` by `seq ASC` and flushes any event where `seq > lastSentSeq`.
5. `replaying` becomes `false` and the server emits `{ type: "sync_complete", matchId, lastSeq }`.
6. Subsequent `ball` events stream directly when `seq > lastSentSeq`. Non-ball events broadcast directly to open sockets in the match room.

### Heartbeat & Reconnect Backoff

- **Server ping/pong heartbeat (`server.ts`)**: Every `30,000ms`, the server iterates over `wss.clients`, marks each socket unacknowledged in a `WeakMap<WebSocket, boolean>`, and sends `ws.ping()`. Receiving a `pong` resets the flag to `true`. Any socket still marked `false` on the next sweep is forcibly closed with `ws.terminate()`.
- **Client reconnect backoff (`src/App.tsx`)**: On socket `close`, the client switches status to `reconnecting`, increments `attempt`, and schedules reconnect with:
  `Math.min(8000, 1000 * 2 ** Math.min(attempt, 3))` (`2s`, `4s`, `8s`, capped at `8s`).
  On `open`, `attempt` resets to `0`. Every reconnect passes `since=${lastSeqRef.current}` so missed deliveries replay cleanly. On socket `error`, the client calls `ws.close()` to trigger the reconnect path.

### Event Types & Asynchronous Commentary Updates

- `ball` — New delivery, updated scoreboard, player stats, and insights. Broadcast immediately with deterministic EN/TA fallback text and `aiCommentaryStatus: 'pending'`.
- `commentary_update` — Emitted asynchronously when Gemini returns `status: 'generated'`. Carries `{ matchId, seq, commentaryEn, commentaryTa, aiCommentaryStatus }` and updates the matching delivery in PostgreSQL and in the client's delivery list in place (fallback commentary is persisted to PostgreSQL without emitting a `commentary_update` frame).
- `prediction_scored` — Emitted when an over completes, containing `{ innings, over, actualRuns, leaderboard }`. The client also refreshes `/api/matches/demo` to sync personal `userPredictions`, `allPlayerStats`, and `innings`.
- `chat` — Newly approved community chat message (sent only after moderation passes and DB insert succeeds).
- `innings_change` — Transition from 1st to 2nd innings with target score (client refetches snapshot).
- `innings_highlights` — Async 3-bullet summary attached to the completed innings.
- `match_completed` / `match_reset` — End-of-match winner announcement and automatic/manual rollover to a fresh live game (`lastSeqRef` resets to `0`).
- `error` — Emitted if delivery replay fails during WebSocket connection setup.

## PostgreSQL Architecture & Resilience (`src/db/index.ts`)

### Pool Configuration

- Global singleton pool (`global._postgresPool`) configured with:
  - `max: 8`
  - `idleTimeoutMillis: 10_000`
  - `connectionTimeoutMillis: 15_000`
  - `query_timeout: 20_000`
  - `maxLifetimeSeconds: 120`
  - `keepAlive: true`
  - `keepAliveInitialDelayMillis: 5_000`
- Error handlers are bound on **both** `pool.on('error')` and every newly connected client via `pool.on('connect')` (deduplicated with a `WeakSet<PoolClient>`).
- Per-client health metadata is stored in `WeakMap`s (`erroredClients`, `clientLastUsedAt`).

### Safe Transaction Wrapper (`withDbTransaction`)

1. `acquireHealthyTransactionClient()` attempts up to 2 checkouts:
   - Destroys and replaces any client already flagged in `erroredClients`.
   - If a client has been idle for more than `5,000ms`, pre-validates it with `SELECT 1`; destroys and retries on failure.
2. Marks the client with `_inManagedTx = true` so disconnect logging is centralized in the caller rather than duplicated in the client `error` listener.
3. Executes `BEGIN`, runs the Drizzle transaction callback, checks `erroredClients` before `COMMIT`, and updates `clientLastUsedAt` on success.
4. On error:
   - If the client socket failed (`erroredClients` or `isFatalConnectionError`), **skips `ROLLBACK`** and passes the error to `client.release(destroyClientError)` so the dead socket is destroyed instead of returned to the pool.
   - Otherwise attempts `ROLLBACK` (destroying the client if `ROLLBACK` hits a fatal connection error).

### Transient Retry Wrapper (`withDbRetry`)

- Bounded to a maximum of `3` attempts with exponential backoff + jitter: `500ms * 2^(attempt - 1)` (`500ms`, `1000ms`) plus `0–249ms` random jitter.
- Classifies errors by inspecting up to 4 levels of nested `cause` chains:
  - **Retryable**: `ECONNRESET`, `EPIPE`, `ETIMEDOUT`, `ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `EAI_AGAIN`, PostgreSQL `57P01`–`57P03`, `08000`/`08001`/`08003`/`08004`/`08006`/`08007`, `40001`, `40P01`, and disconnect message patterns (e.g., `connection terminated unexpectedly`, `socket hang up`, `connection timeout`).
  - **Never retried**: Auth (`28*`), syntax/schema (`42*`), invalid data (`22*`), and integrity constraint (`23*`) error prefixes.
- Logging: attempt-1 retries log at `info` only when `DEBUG_DB_RETRY=1`; attempt 2+ logs at `warn`.
- Currently wraps `ensureMatchesSeeded` (demo lookup), `createFreshDemoMatch`, `simulateDelivery`, `getLeaderboard`, `getScoreboardForMatch`, `getFormattedPlayerStats`, `getBallsSince`, `updateDeliveryCommentary`, and `saveInningsHighlightsSummary`.
- **Simulator disconnect backoff (`server.ts`)**: When `simulateDelivery` or seeding throws a transient DB error, the 3-second simulator loop pauses exponentially (`3s`, `6s`, `12s`, `24s`, capped at `30s`) while Express routes stay responsive.

### Database Schema (`src/db/schema.ts`)

| Table | Purpose | Key Constraints |
| --- | --- | --- |
| `users` | Fan & admin accounts | `uid` UNIQUE, `email` UNIQUE |
| `matches` | Match metadata, live status, target, `last_seq` | `id` PRIMARY KEY (`'demo'`, `'upcoming-*'`) |
| `innings` | Runs, wickets, legal balls, extras, crease players, highlights | UNIQUE `(match_id, innings_number)` |
| `player_stats` | Per-innings batting & bowling aggregates | UNIQUE `(match_id, innings_number, player_name, role)` |
| `deliveries` | Immutable ball-by-ball ledger with EN/TA commentary | UNIQUE `(match_id, seq)` |
| `predictions` | Fan over-bucket picks and scored points | UNIQUE `(match_id, user_id, innings, over)` |
| `leaderboard_scores` | Materialized match rankings | UNIQUE `(match_id, user_id)` |
| `chat_messages` | Approved match community messages | FK → `matches`, `users` |
| `match_insights` | Win probability, projected score, factors, highlights | `match_id` UNIQUE |
| `app_config` | Key-value runtime configuration store | `key` PRIMARY KEY |

All match-scoped child tables use `ON DELETE CASCADE` on `match_id`. Note: `createFreshDemoMatch(true)` explicitly deletes `deliveries`, `player_stats`, `innings`, `predictions`, and `match_insights` for `demo`, while leaving `leaderboard_scores` and `chat_messages` intact.

## Gemini AI Architecture (`src/lib/gemini.ts`)

Uses `@google/genai` with model `gemini-helium` via the Interactions API (`ai.interactions.create`, `thinking_level: 'low'`, `store: false`).

### Independent Cooldowns & Error Parsing

Four separate in-memory `CooldownState` trackers isolate each AI feature so rate limits or failures in one never stall another:
- `commentaryState`
- `moderationState`
- `highlightsState`
- `askState`

`parseGeminiError()` detects HTTP `429` / `RESOURCE_EXHAUSTED`, HTTP `503` / `UNAVAILABLE`, `Retry-After` headers, `retryDelay` / `retry in ...` strings, `resetTime` timestamps, and daily quota exhaustion (`per day`, `daily quota`, `requestsperday`, `limit: 0`, or retry/reset >= `5m`).

- **Transient `429` / `503`**: Exponential cooldown starting at `60s`, capped at `15m` (or a larger explicit API hint capped at `25h`).
- **Daily quota exhausted**: Uses explicit API reset timestamp or retry delay clamped to `5m`–`25h`; otherwise falls back to `GEMINI_DAILY_QUOTA_FALLBACK_COOLDOWN_MS` (default `6h`, clamped `5m`–`25h`).
- **`parsePositiveIntEnv()`**: Safely ignores missing, empty, non-positive, or non-finite values so bad env config cannot disable request pacing.

### Queues, Gates & Fallback Behaviour

| Feature | Concurrency / Queue | Min Interval Env (Default) | Max Pending Env (Default) | When Unavailable / Cooling Down |
| --- | --- | --- | --- | --- |
| Ball commentary | Single async worker, max `6` jobs, priority-ordered (`W=3`, `6/4=2`, others=`1`); evicts oldest lowest-priority job when full | `GEMINI_COMMENTARY_MIN_INTERVAL_MS` (`12000`) | Fixed `6` | Immediate deterministic EN/TA fallback (`status: 'fallback'`); callbacks wrapped in `try/catch` |
| Chat moderation | Serialized FIFO `moderationGate` | `GEMINI_MODERATION_MIN_INTERVAL_MS` (`1500`) | `GEMINI_MODERATION_MAX_PENDING` (`5`) | Local pre-screen still rejects abuse with `422`; otherwise **fails closed** with `503` (never stored/broadcast) |
| Ask the Match | Serialized FIFO `askGate` | `GEMINI_ASK_MIN_INTERVAL_MS` (`2000`) | `GEMINI_ASK_MAX_PENDING` (`3`) | Missing API key returns `200` unavailable notice; cooldown/busy/API error throws (HTTP `502`) |
| Innings highlights | Fire-and-forget async task on `innings_change` | None (event-driven per innings) | Unqueued | Deterministic 3-line summary from top batter, top bowler, and innings score |

`parseModerationResponse()` strictly requires a JSON object with boolean `allowed` and string `reason`; empty, non-JSON, non-object, or incomplete responses return `503` unavailable.

Note: `getGeminiStatus()` is exported for inspecting per-feature cooldown/queue state, but is not exposed on any HTTP endpoint.

## Security Model

- All secrets (`GEMINI_API_KEY`, `SQL_*`, `SESSION_SECRET`) stay strictly on the server.
- Passwords hashed with Node `crypto.scryptSync` using per-user 16-byte random salt and verified with `crypto.timingSafeEqual`.
- Session tokens are HMAC-SHA256 signed with 7-day expiry and held only in JavaScript memory on the client (`src/lib/api.ts`, never in `localStorage` or cookies).
- Public email/password signup always assigns the `fan` role. The `admin` role is only assigned on verified Firebase Google sign-in matching `ADMIN_EMAIL` (configure `ADMIN_EMAIL` explicitly in production to override the fallback default in `src/lib/auth.ts`).
- All database access uses Drizzle ORM parameterized queries; delivery sequencing uses PostgreSQL row locks (`FOR UPDATE`) inside `withDbTransaction`.
- Chat endpoints enforce Zod validation (`1–300` chars), duplicate suppression (`15s`), per-user sliding-window rate limiting (`5 messages / 10s`), local abuse/spam filtering (`422`), and Gemini AI moderation (`422` rejected / `503` unavailable).

## Implemented Features vs. Current Limitations

### Implemented
- Full-stack Express + `ws` + Vite/React 19 app serving both dev middleware and production `dist/` builds (`tsx` in `dependencies`).
- PostgreSQL persistence with Drizzle ORM, row-locked ball simulation, bounded retries, stale-client pre-ping, and safe transaction rollback/destruction.
- Sequence-ordered WebSocket replay (`since=SEQ`), duplicate-free live queueing, 30s ping/pong heartbeat, and exponential client reconnect backoff.
- Email/password (`scrypt` + HMAC) and Firebase Google Sign-In with `fan`/`admin` RBAC.
- Fan over predictions with illegal-delivery lock protection, automatic `10 / 3 / 0` scoring, and live leaderboard updates.
- Rate-limited, fail-closed moderated community chat with distinct `422` and `503` server and UI handling.
- Isolated per-feature Gemini queues/cooldowns with deterministic fallbacks for commentary and innings highlights.
- Unit test suite (`tests/cricket.test.ts`, 14 tests).

### Current Limitations
- **Simulated match & static fixtures**: Only the `demo` match is simulated; the 3 upcoming fixtures (`upcoming-*`) are static display rows seeded for the schedule view.
- **Single-instance in-memory state**: WebSocket rooms, chat rate-limit windows, duplicate tracking, Gemini queues/cooldowns, and ephemeral `SESSION_SECRET` fallback live in process memory and are not shared across horizontally scaled instances or preserved across restarts.
- **Client session persistence & logout**: Auth tokens are stored only in JS memory (refreshing the page signs the user out), and `POST /api/auth/logout` does not revoke issued HMAC tokens server-side.
- **Demo reset retention**: `createFreshDemoMatch(true)` clears deliveries, stats, innings, predictions, and insights for `demo`, but does **not** clear `leaderboard_scores` or `chat_messages`.
- **Database TLS configuration**: `src/db/drizzle.config.ts` hardcodes `ssl: false` for Drizzle Kit pushes, and `src/db/index.ts` does not configure TLS options for remote TCP PostgreSQL hosts requiring SSL.
- **Admin fallback email**: If `ADMIN_EMAIL` is unset, `src/lib/auth.ts` falls back to a hardcoded default address.
- **External AI availability**: Live Gemini commentary, AI highlights, Ask the Match, and approved `201` chat messages depend on valid API keys and remaining Gemini quota.
- **Unexposed diagnostics & no CI/CD**: `getGeminiStatus()` has no HTTP route, and the repository has no Dockerfile or automated CI/CD workflow.
- **Test scope**: Automated tests are unit-only; there are no automated live PostgreSQL, HTTP, WebSocket, Firebase, Gemini, or browser E2E tests in the repo.
