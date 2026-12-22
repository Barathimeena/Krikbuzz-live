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
   npm run db:push
   ```

   This deploys the existing tables and indexes from `src/db/schema.ts`. It is a non-destructive schema push, but review the printed SQL before approving any prompt and do not run destructive reset or drop operations.

   To check the local or deployed database configuration without changing data:

   ```bash
   npm run db:check
   ```

   > Note: `src/db/drizzle.config.ts` uses `SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, and `SQL_ADMIN_PASSWORD`. Unix sockets and local hosts use no TLS; remote TCP hosts, including Render PostgreSQL, use TLS. Runtime connections use `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, and `SQL_PASSWORD`.

4. **Run the development server:**

   ```bash
   npm run dev
   ```

   Starts the full-stack Express + WebSocket server with Vite middleware on `http://0.0.0.0:${PORT}` (default port `3000`). Before opening the HTTP/WebSocket listeners or starting the simulator, the server verifies that all required public-schema tables exist. It then seeds the `demo` live match (with 6 opening deliveries) and the 3 upcoming display fixtures. If the schema check or initial seeding fails, startup exits instead of repeatedly starting the simulator.

5. **View the app:**

   - Open `http://localhost:3000` in your web browser.
   - For mobile or remote access, find your host machine's IP address and use `http://<host-ip>:3000`.

6. **Admin simulation controls** (for manual testing, authenticated as admin):
   - Start/continue the demo match: `POST /api/matches/demo/simulate`
   - Reset the demo match: `POST /api/matches/demo/reset`
   - View match status: `GET /api/matches/demo`

7. **Database management** (for development, testing, or debugging):
   - Use `npx drizzle-kit push` to manually push schema changes.
   - Use `npx drizzle-kit check` to verify the local or deployed database configuration.
   - Use `npx drizzle-kit studio` to open a database management studio in your browser (requires `SQL_ADMIN_USER`/`SQL_ADMIN_PASSWORD` in `.env`).

8. **Testing** (optional, requires [Playwright](https://playwright.dev)):
   - Run all tests: `npm run test`
   - Run tests in watch mode: `npm run test:watch`
   - Run tests with coverage: `npm run test:coverage`
   - Open the coverage report: `npm run coverage`

## Troubleshooting

- **Common issues**:
  - If you encounter `ECONNREFUSED` or `ETIMEDOUT` errors, check your PostgreSQL connection settings and ensure the database is accessible.
  - If the server fails to start, check the console output for errors related to environment variables, database migrations, or port conflicts.
  - If WebSocket connections fail, ensure your network allows WebSocket traffic and the server is running on the correct IP and port.

- **Debugging tips**:
  - Use `npm run db:check` to verify the database schema and connection settings.
  - Check the server logs for detailed error messages and stack traces.
  - Use a database management tool (e.g., pgAdmin, DBeaver) to inspect the database state and manually run queries or migrations.

- **Performance considerations**:
  - For better performance in production, consider using a connection pooler (e.g., PgBouncer) and optimizing your PostgreSQL configuration.
  - Monitor the server and database performance using appropriate tools and adjust the resource allocation (CPU, memory, disk) as needed.

- **Security best practices**:
  - Never expose your database credentials or sensitive information in the client-side code or public repositories.
  - Use environment variables to manage configuration settings and secrets.
  - Regularly update your dependencies and server software to patch security vulnerabilities.
