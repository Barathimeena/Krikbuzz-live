import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _postgresPoolErrorBound: boolean | undefined;
  var _postgresPoolConnectBound: boolean | undefined;
}

const boundClients = new WeakSet<PoolClient>();
const erroredClients = new WeakMap<PoolClient, Error>();
const clientLastUsedAt = new WeakMap<PoolClient, number>();
const STALE_CLIENT_CHECK_MS = 5_000;
const CONNECTION_MAX_LIFETIME_SEC = 120;

const TRANSIENT_ERROR_CODES = new Set([
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '08006', // connection_failure
  '08007', // transaction_resolution_unknown
  '40001', // serialization_failure
  '40P01', // deadlock_detected
]);

const NON_RETRYABLE_PREFIXES = [
  '28', // auth / invalid credentials
  '42', // syntax / undefined table or column / schema errors
  '22', // invalid data representation
  '23', // integrity constraint violations (unique, FK, not null)
];

function extractPgError(error: unknown): { code?: string; message: string } {
  const messages: string[] = [];
  let code: string | undefined;
  let current: unknown = error;

  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current !== 'object') {
      messages.push(String(current));
      break;
    }
    const obj = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (!code && typeof obj.code === 'string') {
      code = obj.code;
    }
    if (typeof obj.message === 'string' && obj.message) {
      messages.push(obj.message);
    }
    current = obj.cause;
  }

  return { code, message: messages.join(' | ') };
}

function isFatalConnectionError(error: unknown): boolean {
  const { code, message } = extractPgError(error);
  if (
    code &&
    (code === 'ECONNRESET' ||
      code === 'EPIPE' ||
      code === 'ETIMEDOUT' ||
      code === 'ECONNREFUSED' ||
      code === '57P01' ||
      code === '57P02' ||
      code === '57P03' ||
      code.startsWith('08'))
  ) {
    return true;
  }
  return /connection terminated unexpectedly|client has encountered a connection error|not queryable|read econnreset|socket hang up|server closed the connection unexpectedly|connection timeout/i.test(
    message,
  );
}

export function isTransientDbError(error: unknown): boolean {
  const { code, message } = extractPgError(error);

  if (code) {
    if (NON_RETRYABLE_PREFIXES.some((prefix) => code.startsWith(prefix))) {
      return false;
    }
    if (TRANSIENT_ERROR_CODES.has(code)) {
      return true;
    }
  }

  return /connection terminated unexpectedly|client has encountered a connection error|connection timeout|read econnreset|socket hang up|cannot connect now|server closed the connection unexpectedly/i.test(
    message,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs a database operation with bounded exponential backoff + jitter on
 * transient connection failures only (max 3 attempts, >= 500 ms base delay).
 * Never retries auth, schema, data, or constraint errors.
 */
export async function withDbRetry<T>(
  operation: () => Promise<T>,
  label = 'db_operation',
  maxAttempts = 3,
): Promise<T> {
  const attempts = Math.max(1, Math.min(3, maxAttempts));
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransientDbError(error)) {
        throw error;
      }
      const { code, message } = extractPgError(error);
      const baseMs = 500 * 2 ** (attempt - 1); // 500ms, 1000ms
      const jitterMs = Math.floor(Math.random() * 250);
      const delayMs = baseMs + jitterMs;
      const retryMsg = `Transient PostgreSQL error during ${label} (attempt ${attempt}/${attempts}${code ? `, code=${code}` : ''}): ${message.slice(0, 180)}. Retrying in ${delayMs}ms.`;
      if (attempt >= 2) {
        console.warn(retryMsg);
      } else if (process.env['DEBUG_DB_RETRY'] === '1') {
        console.info(retryMsg);
      }
      await sleep(delayMs);
    }
  }

  throw lastError;
}

function describeClientErrorCode(err: Error): string {
  const code = (err as { code?: string })?.code;
  if (code) return code;
  if (/connection terminated unexpectedly/i.test(err.message)) return 'CONNECTION_TERMINATED';
  return 'UNKNOWN';
}

function attachClientErrorHandler(client: PoolClient): void {
  if (boundClients.has(client)) return;
  boundClients.add(client);
  client.on('error', (err) => {
    erroredClients.set(client, err);
    clientLastUsedAt.delete(client);
    // Transaction/retry callers handle and log recovery; only note non-transaction drops once here.
    if (!(client as { _inManagedTx?: boolean })._inManagedTx) {
      const code = describeClientErrorCode(err);
      console.warn(
        `PostgreSQL client disconnected (code=${code}): ${err.message}. Client will be replaced.`,
      );
    }
  });
}

export const createPool = () => {
  if (!global._postgresPool) {
    const databaseUrl = process.env['DATABASE_URL'];

    if (databaseUrl) {
      global._postgresPool = new Pool({
        connectionString: databaseUrl,
        ssl: { rejectUnauthorized: false },
        max: 8,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 15_000,
        query_timeout: 20_000,
        maxLifetimeSeconds: CONNECTION_MAX_LIFETIME_SEC,
        keepAlive: true,
        keepAliveInitialDelayMillis: 5_000,
      });
    } else {
      const sqlHost = process.env['SQL_HOST'];
      const isUnixSocket = Boolean(sqlHost && (sqlHost.startsWith('/') || sqlHost.startsWith('\\')));
      const isLocalTcpHost = sqlHost === 'localhost' || sqlHost === '127.0.0.1' || sqlHost === '::1';

      global._postgresPool = new Pool({
        host: sqlHost,
        user: process.env['SQL_USER'],
        password: process.env['SQL_PASSWORD'],
        database: process.env['SQL_DB_NAME'],
        ssl: isUnixSocket || isLocalTcpHost ? false : { rejectUnauthorized: false },
        max: 8,
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 15_000,
        query_timeout: 20_000,
        maxLifetimeSeconds: CONNECTION_MAX_LIFETIME_SEC,
        keepAlive: true,
        keepAliveInitialDelayMillis: 5_000,
      });
    }
  }

  if (!global._postgresPoolErrorBound && global._postgresPool) {
    global._postgresPoolErrorBound = true;
    global._postgresPool.on('error', (err) => {
      const code = describeClientErrorCode(err);
      console.warn(
        `Idle PostgreSQL client disconnected (code=${code}): ${err.message}. Pool will replace it on the next query.`,
      );
    });
  }

  if (!global._postgresPoolConnectBound && global._postgresPool) {
    global._postgresPoolConnectBound = true;
    global._postgresPool.on('connect', (client) => {
      attachClientErrorHandler(client);
    });
  }

  return global._postgresPool;
};

export async function closePool(): Promise<void> {
  const existing = global._postgresPool;
  if (!existing) return;
  global._postgresPool = undefined;
  global._postgresPoolErrorBound = false;
  global._postgresPoolConnectBound = false;
  try {
    await existing.end();
  } catch (err) {
    console.error('Error closing PostgreSQL pool:', err instanceof Error ? err.message : err);
  }
}

export const pool = createPool();
export const db = drizzle(pool, { schema });

export type DbClient = NodePgDatabase<typeof schema>;

const REQUIRED_DATABASE_TABLES = [
  'users',
  'matches',
  'innings',
  'player_stats',
  'deliveries',
  'predictions',
  'leaderboard_scores',
  'chat_messages',
  'match_insights',
  'app_config',
] as const;

export async function validateDatabaseSchema(): Promise<void> {
  const result = await pool.query<{ table_name: string }>(
    `SELECT table_name
       FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ANY($1::text[])`,
    [Array.from(REQUIRED_DATABASE_TABLES)],
  );

  const present = new Set(result.rows.map((row) => row.table_name));
  const missing = REQUIRED_DATABASE_TABLES.filter((tableName) => !present.has(tableName));

  if (missing.length > 0) {
    throw new Error(`Database schema is incomplete. Missing tables: ${missing.join(', ')}`);
  }
}

async function acquireHealthyTransactionClient(): Promise<PoolClient> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const client = await pool.connect();
    attachClientErrorHandler(client);
    const managed = client as PoolClient & { _inManagedTx?: boolean };
    managed._inManagedTx = true;

    const lastUsed = clientLastUsedAt.get(client);
    if (erroredClients.has(client)) {
      const staleErr = erroredClients.get(client)!;
      erroredClients.delete(client);
      clientLastUsedAt.delete(client);
      managed._inManagedTx = false;
      client.release(staleErr);
      lastError = staleErr;
      continue;
    }

    if (lastUsed !== undefined && Date.now() - lastUsed > STALE_CLIENT_CHECK_MS) {
      try {
        await client.query('SELECT 1');
      } catch (pingErr) {
        const destroyErr = erroredClients.get(client) ?? (pingErr instanceof Error ? pingErr : true);
        erroredClients.delete(client);
        clientLastUsedAt.delete(client);
        managed._inManagedTx = false;
        client.release(destroyErr);
        lastError = pingErr;
        continue;
      }
    }

    return client;
  }
  throw lastError ?? new Error('Unable to acquire a healthy PostgreSQL client.');
}

/**
 * Runs a Drizzle transaction on a dedicated PoolClient with safe disconnect handling.
 * Pre-validates stale pooled connections before BEGIN, avoids sending ROLLBACK on a
 * broken socket, destroys dead clients on release, and records last-used timestamps.
 */
export async function withDbTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
  const client = await acquireHealthyTransactionClient();
  const managed = client as PoolClient & { _inManagedTx?: boolean };
  let destroyClientError: Error | boolean | undefined;

  try {
    await client.query('BEGIN');
    const txDb = drizzle(client, { schema });
    const result = await fn(txDb);
    if (erroredClients.has(client)) {
      throw erroredClients.get(client);
    }
    await client.query('COMMIT');
    clientLastUsedAt.set(client, Date.now());
    return result;
  } catch (error) {
    const clientErr = erroredClients.get(client);
    const broken = Boolean(clientErr) || isFatalConnectionError(error);
    if (broken) {
      destroyClientError = clientErr ?? (error instanceof Error ? error : true);
      clientLastUsedAt.delete(client);
    } else {
      try {
        await client.query('ROLLBACK');
        clientLastUsedAt.set(client, Date.now());
      } catch (rollbackErr) {
        if (isFatalConnectionError(rollbackErr) || erroredClients.has(client)) {
          destroyClientError =
            erroredClients.get(client) ?? (rollbackErr instanceof Error ? rollbackErr : true);
          clientLastUsedAt.delete(client);
        } else {
          console.warn(
            'PostgreSQL ROLLBACK failed:',
            rollbackErr instanceof Error ? rollbackErr.message : rollbackErr,
          );
        }
      }
    }
    throw clientErr ?? error;
  } finally {
    erroredClients.delete(client);
    managed._inManagedTx = false;
    client.release(destroyClientError);
  }
}
