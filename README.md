# Krikbuzz Live — AI-Powered Real-Time Cricket Match Centre

Krikbuzz Live is a full-stack real-time cricket match centre featuring live ball-by-ball updates over WebSockets, an always-running demo T20 match simulator persisted in PostgreSQL, fan over predictions with automatic leaderboard scoring, rate-limited community chat with Gemini AI moderation, bilingual English/Tamil AI commentary, and the **Ask the Match** factual assistant.

## Features

- **Live Cricket Scoreboard (`demo`)**: Tracks batting/bowling teams, runs, wickets, legal overs, CRR, RRR when chasing, target, striker/non-striker, bowler, partnership, extras, and recent ball strip.
- **Automatic Demo Ball Simulator**: Generates a simulated T20 delivery every 3 seconds in PostgreSQL inside a row-locked transaction — runs continuously even when no fans are connected. When the demo match finishes, the result displays for ~12 seconds (4 simulator ticks) before rolling over to a fresh live match.
- **Display Fixtures (Upcoming Matches)**: Three upcoming fixtures (`upcoming-br-kh`, `upcoming-mt-br`, `upcoming-kh-cs`) are seeded in PostgreSQL strictly as display fixtures for the schedule view and are not simulated or live.
- **Reliable WebSocket Sync (`/ws?matchId=demo&since=SEQ`)**: Replays missed deliveries in ascending sequence order before streaming live events, with per-connection queueing to prevent duplicates or gaps, 30s server ping/pong heartbeats, and automatic client reconnect with exponential backoff.
- **Fan Over Predictions**: Predict runs (`0-5`, `6-10`, `11+`) before an over begins. One prediction per fan per over, automatically locked when the over starts (including via wide or no-ball), and rescored on completion (`10` exact / `3` adjacent / `0` miss).
- **Live Leaderboard**: Ranks fans by total points, correct predictions, and earliest update timestamp, with expandable prediction history (up to the 8 most recent entries per fan).
- **Fan Community Chat**: Real-time WebSocket chat with 5 messages / 10 seconds rate limiting, 15-second duplicate suppression, deterministic local abuse/spam pre-screening, and Gemini AI moderation (HTTP `422` on rejected content, fail-closed HTTP `503` when moderation is unavailable).
- **Gemini AI Integration** (server-side only):
  - Asynchronous English & Tamil 1-line ball commentary (never delays live score or WebSocket broadcasts; deterministic fallback if unavailable).
  - Chat moderation.
  - **Ask the Match** factual Q&A grounded strictly in verified PostgreSQL match statistics.
  - End-of-innings 3-point highlights summary (with deterministic fallback).
- **Advanced Insights**: Estimated win probability, projected innings total, cumulative & per-over Recharts graphs, and full batting/bowling scorecards.
- **Authentication & RBAC**: Email/password signup & login (`scrypt` password hashing + signed Bearer tokens kept in client memory) plus Google Sign-In via Firebase Authentication. Admin-only manual simulation (`POST /api/matches/:id/simulate`) and reset (`POST /api/matches/:id/reset`).

## Tech Stack

- **Frontend**: React 19, Vite, Tailwind CSS v4, Recharts, Lucide Icons
- **Backend**: Node.js (`>=22.0.0`), Express, TypeScript (`tsx`), `ws` WebSockets, Zod validation
- **Database**: PostgreSQL (e.g., Cloud SQL) via Drizzle ORM (`drizzle-orm/node-postgres`)
- **AI**: `@google/genai` SDK (`gemini-helium` via Interactions API)
- **Auth**: Salted `scrypt` + HMAC-SHA256 Bearer tokens + Firebase Admin ID token verification (`firebase-applet-config.json`)

## Prerequisites

- **Node.js `>=22.0.0`** (runtime requirement matching `engines.node` in `package.json`)
- **Bun** (package manager & lockfile via `bun.lock`) — install via [bun.sh](https://bun.sh):
  ```bash
  curl -fsSL https://bun.sh/install | bash
  ```
- **PostgreSQL** database accessible via `SQL_HOST` (Unix socket path such as Cloud SQL or a standard host), with:
  - A runtime application user (`SQL_USER` / `SQL_PASSWORD`)
  - An admin/migration user (`SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD`) for Drizzle schema pushes
- **Gemini API key** (optional for running the scoreboard and simulator, required for live AI commentary, AI chat moderation, AI highlights, and Ask the Match)
- **Firebase project configuration** (`firebase-applet-config.json`) for Google Sign-In (optional if using only email/password auth)

## Setup & Installation

1. **Install dependencies:**

   ```bash
   bun install --frozen-lockfile
   ```

2. **Configure environment variables:**

   ```bash
   cp .env.example .env
   ```

   Fill in your PostgreSQL connection settings, optional `GEMINI_API_KEY`, and auth/tuning variables in `.env` (never commit real secrets).

3. **Push the database schema with Drizzle Kit:**

   ```bash
   bunx drizzle-kit push --config=src/db/drizzle.config.ts
   ```

   > Note: `src/db/drizzle.config.ts` requires `SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, and `SQL_ADMIN_PASSWORD` and connects with `ssl: false` (suitable for Cloud SQL Auth Proxy/Unix sockets or local non-TLS PostgreSQL).

## Running the App

### Development

```bash
bun run dev
```

Starts the full-stack Express + WebSocket server with Vite middleware on `http://0.0.0.0:${PORT}` (default port `3000`). On first request or simulator tick, `ensureMatchesSeeded()` automatically seeds the `demo` live match (with 6 opening deliveries) and the 3 upcoming display fixtures.

### Production Build & Start

```bash
bun run build
bun run start
```

- `bun run build` bundles the React frontend into `dist/` and copies `src/assets` into `dist/src/assets` via the Vite plugin in `vite.config.ts`.
- `bun run start` runs `NODE_ENV=production tsx server.ts`, serving the built `dist/` SPA and all API/WebSocket routes on `PORT` (default `3000`). `tsx` is listed under `dependencies` in `package.json`, so production startup works even when `devDependencies` are omitted.

### Other Scripts

```bash
bun run lint     # TypeScript type-check (tsc --noEmit)
bun test         # Run unit tests with Bun's test runner (tests/cricket.test.ts)
bun run test     # Run unit tests with Node's test runner via tsx
bun run preview  # Preview the built Vite frontend bundle without the API/WS server
bun run clean    # Remove dist/ and server.js
```

## Environment Variables

See `.env.example` for the full template with defaults and valid ranges:

- **Server & Diagnostics**: `PORT` (default `3000`), `NODE_ENV`, `APP_URL`, `DEBUG_DB_RETRY` (`1` to log attempt-1 transient DB retries at info level).
- **PostgreSQL**: `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD` (runtime pool), `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` (Drizzle Kit schema push).
- **Auth & Roles**:
  - `SESSION_SECRET`: Optional HMAC signing secret (minimum 16 characters). If omitted or shorter, an ephemeral CSPRNG key is generated per server boot (local tokens invalidate on restart).
  - `ADMIN_EMAIL`: Optional email granted the `admin` role upon verified Google sign-in. Set this explicitly in production deployments (if unset, `src/lib/auth.ts` falls back to a built-in default address).
- **Gemini AI & Tuning**:
  - `GEMINI_API_KEY`: Server-side Gemini API key (never exposed to browser code).
  - `GEMINI_COMMENTARY_MIN_INTERVAL_MS` (default `12000`, range `3000`–`300000`).
  - `GEMINI_MODERATION_MIN_INTERVAL_MS` (default `1500`, range `500`–`60000`).
  - `GEMINI_MODERATION_MAX_PENDING` (default `5`, range `1`–`50`).
  - `GEMINI_ASK_MIN_INTERVAL_MS` (default `2000`, range `1000`–`60000`).
  - `GEMINI_ASK_MAX_PENDING` (default `3`, range `1`–`20`).
  - `GEMINI_DAILY_QUOTA_FALLBACK_COOLDOWN_MS` (default `21600000` / 6h, range `300000`–`90000000`).

> Invalid, empty, non-positive, or non-finite values for Gemini tuning variables safely fall back to their defaults.

## Prediction Scoring & Over-Locking Rules

- **Buckets**: Total runs scored in an over (including extras: wides, no-balls, byes, leg-byes):
  - `0-5`
  - `6-10`
  - `11+`
- **Scoring** (triggered automatically when an over finishes at `legalBalls % 6 === 0`):
  - Exact bucket match: **`10` points** (`isCorrect: true`)
  - Adjacent bucket (`0-5` ↔ `6-10`, or `6-10` ↔ `11+`): **`3` points** (`isCorrect: false`)
  - Non-adjacent bucket (`0-5` ↔ `11+`): **`0` points** (`isCorrect: false`)
- **Entry & Locking Rules**:
  - One prediction per user per `(match_id, innings, over)` (enforced in API logic and by a unique database index).
  - Match must be `live`, `innings` must match the active innings, and `over` must be between `1` and `oversPerInnings` (20 for T20).
  - A target over locks as soon as its first delivery is recorded — **including illegal deliveries (wide or no-ball)** — checked both against existing deliveries for that over (`over = targetOver - 1`) and `legalBalls` (`Over 1`: `legalBalls > 0`; `Over N`: `legalBalls >= (N - 1) * 6`).
  - The UI (`PredictionsPanel`) offers up to the next 4 open overs, caps the displayed over label at `oversPerInnings` (never shows Over 21), and displays an innings-finished state when `legalBalls >= oversPerInnings * 6` or `wickets >= 10`.

## AI Moderation Behaviour (`422` vs `503`)

Every `POST /api/matches/:id/chat` request passes through Zod validation, rate limiting (`5 messages / 10s`), duplicate suppression (same text case-insensitively within `15s`), a deterministic local policy check, and Gemini AI moderation:

- **HTTP `422` (Rejected / Blocked)**: Returned when a message violates either:
  - the fast deterministic local pre-screen (empty text, known profanity/abuse, obfuscated slurs, spam/external links, character/word flooding, or excessive symbols >60% for non-space strings longer than 15 chars) — enforced even if Gemini is offline; or
  - Gemini AI moderation returning `allowed: false`.
  The message is **not** stored or broadcast. The UI displays a red **Message blocked** alert.
- **HTTP `503` (Moderation Unavailable — Fail-Closed)**: Returned when a message passes the local pre-screen but Gemini moderation is unconfigured, cooling down after `429`/`503`/daily quota exhaustion, at max pending queue depth, errors out, or returns empty/malformed/incomplete JSON. The message is **not** stored or broadcast. The UI displays an amber **Moderation temporarily unavailable** alert advising the user to retry shortly.

## REST API Reference

All responses are JSON. Protected routes expect `Authorization: Bearer <token>`.

| Method | Endpoint | Auth | Status Codes | Description |
| --- | --- | --- | --- | --- |
| `GET` | `/api/health` | Public | `200` | Returns `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | `201`, `400`, `409`, `500` | `{name, email, password}` → `{"token","user"}` (always assigns `fan` role) |
| `POST` | `/api/auth/login` | Public | `200`, `400`, `401`, `500` | `{email, password}` → `{"token","user"}` |
| `POST` | `/api/auth/firebase` | Firebase ID Token | `200`, `400`, `401` | Exchanges verified Google sign-in token → `{"token","user"}` |
| `GET` | `/api/auth/me` | Bearer Token | `200`, `401` | Returns current authenticated user |
| `POST` | `/api/auth/logout` | Public | `200` | Acknowledges logout (client clears in-memory token) |
| `PUT` | `/api/auth/favourites` | Bearer Token | `200`, `400`, `401`, `500` | `{teams}` — updates favourite team codes (valid codes: `CS`, `MT`, `BR`, `KH`) |
| `GET` | `/api/matches` | Public | `200`, `500` | Lists live `demo` match and upcoming display fixtures |
| `GET` | `/api/matches/:id` | Optional Bearer | `200`, `404`, `500` | Full match snapshot, scorecards, insights, recent deliveries (40), chat (50), leaderboard, and `userPredictions` when signed in |
| `GET` | `/api/matches/:id/balls?since=SEQ` | Public | `200`, `400`, `404`, `500` | Returns `{"balls":[...]}` with `seq > since` in ascending order |
| `POST` | `/api/matches/:id/predictions` | Bearer Token | `201`, `400`, `401`, `404`, `409`, `500` | `{innings, over, bucket}` — `409` if window closed or duplicate entry |
| `GET` | `/api/matches/:id/leaderboard` | Public | `200`, `500` | Ranked leaderboard with recent prediction history (max 8 per user) |
| `GET` | `/api/matches/:id/chat` | Public | `200`, `500` | Latest 60 approved chat messages (returned oldest-first) |
| `POST` | `/api/matches/:id/chat` | Bearer Token | `201`, `400`, `401`, `404`, `409`, `422`, `429`, `500`, `503` | `{text}` — `409` duplicate, `429` rate limit, `422` blocked, `503` moderation unavailable |
| `POST` | `/api/matches/:id/ask` | Public | `200`, `400`, `404`, `502` | `{question}` → `{"answer":"..."}` grounded in DB stats (`200` fallback notice if API key missing; `502` on cooldown, busy queue, quota, or AI failure) |
| `POST` | `/api/matches/:id/simulate` | Admin Only | `200`, `401`, `403`, `409`, `500` | `{count?}` (`1`–`6`, default `1`) — `409` if match is not live |
| `POST` | `/api/matches/:id/reset` | Admin Only | `200`, `400`, `401`, `403`, `500` | Resets the `demo` match (`400` for any other match ID) |

## Testing & Limitations

Run unit tests with:

```bash
bun test
```

`tests/cricket.test.ts` runs 14 unit tests across 5 suites (also runnable via Node's built-in test runner with `bun run test`):
- Cricket scoring math (over formatting, CRR, RRR, strike rate, economy, strike rotation for legal/illegal deliveries).
- Prediction bucketing, `10 / 3 / 0` scoring, and over-locking (including wide/no-ball start).
- Estimated win probability summing to `100%` and projected score bounds.
- `scrypt` password hashing/verification and HMAC-SHA256 session token signing/tamper rejection.
- Backend safeguards: transient PostgreSQL error classification and bounded retry (`withDbRetry`), Gemini `429`/`503`/daily quota error parsing, and immediate EN/TA fallback commentary when `GEMINI_API_KEY` is absent.

**Test limitations:**
- The automated test suite is unit-only and does **not** cover live PostgreSQL transactions, HTTP route integration, WebSocket replay/broadcasting, Firebase ID token verification, live Gemini API responses (such as verifying the approved `201` chat path when Gemini quota is available), or browser UI/accessibility rendering.
- End-to-end verification requires running PostgreSQL and, for live AI paths, an active Gemini API quota.
