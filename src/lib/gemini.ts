import { GoogleGenAI } from '@google/genai';
import { answerMatchQuestionFromData } from './askMatchFallback.ts';
import { buildFallbackCommentary, type DeliverySpec } from './cricketEngine.ts';

let sharedAiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY' || apiKey.trim().length < 8) {
    return null;
  }
  if (!sharedAiClient) {
    sharedAiClient = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAiClient;
}

/**
 * Safely parses a positive finite integer from an environment variable.
 * Falls back to `defaultValue` for missing, empty, NaN, infinite, or non-positive values
 * so invalid env settings can never disable request pacing.
 */
function parsePositiveIntEnv(
  envName: string,
  defaultValue: number,
  min: number,
  max: number,
): number {
  const raw = process.env[envName];
  if (raw === undefined || raw.trim() === '') return defaultValue;
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return defaultValue;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
}

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  statusCode?: 422 | 503;
  unavailable?: boolean;
}

const MODERATION_UNAVAILABLE_REASON =
  'Chat moderation is temporarily unavailable. Please try again shortly.';
const MODERATION_QUOTA_REASON =
  'Chat moderation quota is exhausted. Please retry after the Gemini quota resets.';

const LOCAL_ABUSE_PATTERNS = [
  /\b(fuck|fucking|fucker|shit|bullshit|bastard|bitch|asshole|arsehole|dickhead|idiot|stupid\s+idiot|moron|cunt|slur|motherfucker|nigger|faggot|retard|whore|slut|kill\s+yourself|kys|die\s+loser|go\s+die)\b/i,
  /\b(spam\s+buy\s+crypto|free\s+money\s+click|telegram\s+scam|guaranteed\s+profit|dm\s+for\s+crypto|click\s+here\s+to\s+win)\b/i,
];

const OBFUSCATED_ABUSE_PATTERNS = [
  /\b(fuck|shit|bitch|asshole|bastard|cunt|whore|slut|kys|nigger|faggot)\b/i,
];

const SPAM_LINK_PATTERN = /(https?:\/\/|www\.|\b(?:bit\.ly|tinyurl\.com|t\.me|wa\.me|discord\.gg|cutt\.ly)\b)/i;
const CHAR_FLOOD_PATTERN = /(.)\1{6,}/;
const WORD_FLOOD_PATTERN = /\b(\w+)\b(?:\s+\1){4,}/i;

function normalizeForAbuseCheck(input: string): string {
  return input
    .toLowerCase()
    .replace(/@/g, 'a')
    .replace(/[$5]/g, 's')
    .replace(/[1!|]/g, 'i')
    .replace(/0/g, 'o')
    .replace(/3/g, 'e')
    .replace(/[*._\-+]+/g, '');
}

/**
 * Deterministic local moderation policy used as a fast pre-screen.
 * Known abusive, obfuscated, spam-link, flooding, or symbol-stuffed messages
 * are always rejected with statusCode 422 even when Gemini is unavailable.
 */
export function applyFallbackModerationPolicy(text: string): ModerationResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      allowed: false,
      reason: 'Message cannot be empty.',
      statusCode: 422,
      unavailable: false,
    };
  }

  if (LOCAL_ABUSE_PATTERNS.some((rx) => rx.test(trimmed))) {
    return {
      allowed: false,
      reason: 'Message blocked by moderation policy for abusive or spam language.',
      statusCode: 422,
      unavailable: false,
    };
  }

  const normalized = normalizeForAbuseCheck(trimmed);
  if (OBFUSCATED_ABUSE_PATTERNS.some((rx) => rx.test(normalized))) {
    return {
      allowed: false,
      reason: 'Message blocked by moderation policy for inappropriate language.',
      statusCode: 422,
      unavailable: false,
    };
  }

  if (SPAM_LINK_PATTERN.test(trimmed)) {
    return {
      allowed: false,
      reason: 'External links and promotional URLs are blocked by moderation policy.',
      statusCode: 422,
      unavailable: false,
    };
  }

  if (CHAR_FLOOD_PATTERN.test(trimmed) || WORD_FLOOD_PATTERN.test(trimmed)) {
    return {
      allowed: false,
      reason: 'Message blocked for repetitive spam flooding.',
      statusCode: 422,
      unavailable: false,
    };
  }

  const nonSpace = trimmed.replace(/\s+/g, '');
  if (nonSpace.length > 15) {
    const symbolCount = (nonSpace.match(/[^a-zA-Z0-9\u0B80-\u0BFF]/g) ?? []).length;
    if (symbolCount / nonSpace.length > 0.6) {
      return {
        allowed: false,
        reason: 'Message blocked for excessive symbols or spam formatting.',
        statusCode: 422,
        unavailable: false,
      };
    }
  }

  return { allowed: true };
}

function unavailableModerationResult(reason = MODERATION_UNAVAILABLE_REASON): ModerationResult {
  return {
    allowed: false,
    reason,
    statusCode: 503,
    unavailable: true,
  };
}

function moderationUnavailableReason(state: CooldownState): string {
  if (!isCoolingDown(state)) return MODERATION_UNAVAILABLE_REASON;

  const waitSec = Math.max(1, Math.ceil((state.cooldownUntil - Date.now()) / 1000));
  const waitLabel =
    waitSec >= 60 ? `${Math.ceil(waitSec / 60)} minute(s)` : `${waitSec} second(s)`;

  if (!state.dailyQuotaExhausted) return MODERATION_UNAVAILABLE_REASON;

  return state.cooldownSource === 'fallback'
    ? `${MODERATION_QUOTA_REASON} Exact reset time unavailable; retry in about ${waitLabel} (conservative estimate).`
    : `${MODERATION_QUOTA_REASON} Retry in about ${waitLabel}.`;
}

/**
 * Strictly validates the JSON output returned by Gemini moderation.
 * Rejects empty, malformed, non-object, or incomplete responses as unavailable
 * (HTTP 503) so messages are never automatically allowed on bad AI output.
 */
export function parseModerationResponse(raw: string | undefined): ModerationResult {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return unavailableModerationResult();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return unavailableModerationResult();
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return unavailableModerationResult();
  }

  const record = parsed as Record<string, unknown>;
  if (typeof record['allowed'] !== 'boolean' || typeof record['reason'] !== 'string') {
    return unavailableModerationResult();
  }

  const reason = record['reason'].trim();
  if (record['allowed'] === false) {
    return {
      allowed: false,
      reason: reason || 'Message flagged as abusive by AI moderation.',
      statusCode: 422,
      unavailable: false,
    };
  }

  return { allowed: true };
}

// -----------------------------------------------------------------------------
// Independent Gemini Rate Limiting, Circuit Breaker & Cooldown States
// Commentary, moderation, highlights, and Ask the Match each maintain their own
// cooldown state so failures or pacing in one feature never block the others.
// -----------------------------------------------------------------------------
interface CooldownState {
  cooldownUntil: number;
  consecutiveFailures: number;
  dailyQuotaExhausted: boolean;
  lastLogAt: number;
  lastRequestAt: number;
  cooldownSource?: 'api-reset' | 'api-retry-delay' | 'fallback';
}

function createCooldownState(): CooldownState {
  return {
    cooldownUntil: 0,
    consecutiveFailures: 0,
    dailyQuotaExhausted: false,
    lastLogAt: 0,
    lastRequestAt: 0,
    cooldownSource: undefined,
  };
}

const commentaryState: CooldownState = createCooldownState();
const moderationState: CooldownState = createCooldownState();
const highlightsState: CooldownState = createCooldownState();
const askState: CooldownState = createCooldownState();

const BASE_RETRY_COOLDOWN_MS = 60 * 1000; // 1 minute exponential base on 429/503
const MAX_RETRY_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes cap on transient 429/503
const MIN_DAILY_COOLDOWN_MS = 5 * 60 * 1000; // floor if server gives tiny reset hint
const MAX_DAILY_COOLDOWN_MS = 25 * 60 * 60 * 1000; // cap at 25 hours
const DEFAULT_DAILY_QUOTA_FALLBACK_MS = 6 * 60 * 60 * 1000; // conservative 6h fallback

const COMMENTARY_MIN_INTERVAL_MS = parsePositiveIntEnv(
  'GEMINI_COMMENTARY_MIN_INTERVAL_MS',
  12_000,
  3_000,
  300_000,
);
const COMMENTARY_QUEUE_MAX = 6;

const MODERATION_MIN_INTERVAL_MS = parsePositiveIntEnv(
  'GEMINI_MODERATION_MIN_INTERVAL_MS',
  1_500,
  500,
  60_000,
);
const MODERATION_MAX_PENDING = parsePositiveIntEnv(
  'GEMINI_MODERATION_MAX_PENDING',
  5,
  1,
  50,
);

const ASK_MIN_INTERVAL_MS = parsePositiveIntEnv(
  'GEMINI_ASK_MIN_INTERVAL_MS',
  2_000,
  1_000,
  60_000,
);
const ASK_MAX_PENDING = parsePositiveIntEnv(
  'GEMINI_ASK_MAX_PENDING',
  3,
  1,
  20,
);

const DAILY_QUOTA_FALLBACK_COOLDOWN_MS = parsePositiveIntEnv(
  'GEMINI_DAILY_QUOTA_FALLBACK_COOLDOWN_MS',
  DEFAULT_DAILY_QUOTA_FALLBACK_MS,
  MIN_DAILY_COOLDOWN_MS,
  MAX_DAILY_COOLDOWN_MS,
);

/**
 * Returns the configurable conservative cooldown duration used when a daily
 * quota error does not include an explicit API retry/reset timestamp.
 */
export function getDailyQuotaFallbackCooldownMs(): number {
  return DAILY_QUOTA_FALLBACK_COOLDOWN_MS;
}

interface ParsedGeminiError {
  status?: number;
  isRateLimit: boolean;
  isServiceUnavailable: boolean;
  isDailyQuota: boolean;
  retryAfterMs?: number;
  resetAtMs?: number;
  summary: string;
}

function parseDurationMs(raw: string): number | undefined {
  const trimmed = raw.trim().replace(/\.+$/, '');
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.ceil(secs * 1000);
    }
    return undefined;
  }
  const hmsMatch = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const hours = Number(hmsMatch[1] ?? 0);
    const mins = Number(hmsMatch[2] ?? 0);
    const secs = Number(hmsMatch[3] ?? 0);
    const totalMs = Math.ceil((hours * 3600 + mins * 60 + secs) * 1000);
    return Number.isFinite(totalMs) && totalMs > 0 ? totalMs : undefined;
  }
  return undefined;
}

function extractHeaderRetryAfter(errObj: Record<string, unknown>): {
  retryAfterMs?: number;
  resetAtMs?: number;
} {
  const headers = errObj['headers'];
  let value: string | undefined;
  if (headers && typeof headers === 'object') {
    const getFn = (headers as { get?: unknown }).get;
    if (typeof getFn === 'function') {
      const lower = (getFn as (name: string) => unknown).call(headers, 'retry-after');
      const mixed = lower ?? (getFn as (name: string) => unknown).call(headers, 'Retry-After');
      if (typeof mixed === 'string') value = mixed;
    } else {
      const headerMap = headers as Record<string, unknown>;
      const raw = headerMap['retry-after'] ?? headerMap['Retry-After'];
      if (typeof raw === 'string' || typeof raw === 'number') value = String(raw);
    }
  }
  if (!value) return {};
  const secs = Number(value.trim());
  if (Number.isFinite(secs) && secs > 0) {
    return { retryAfterMs: Math.ceil(secs * 1000) };
  }
  const parsedDate = Date.parse(value);
  if (Number.isFinite(parsedDate) && parsedDate > Date.now()) {
    return { resetAtMs: parsedDate };
  }
  return {};
}

export function parseGeminiError(error: unknown): ParsedGeminiError {
  const errObj = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const rawMessage =
    typeof errObj['message'] === 'string'
      ? errObj['message']
      : error instanceof Error
        ? error.message
        : String(error ?? 'Unknown error');

  const detailsStr = Array.isArray(errObj['details']) ? JSON.stringify(errObj['details']) : '';
  const searchable = `${rawMessage} ${detailsStr}`;

  let status: number | undefined;
  if (typeof errObj['status'] === 'number') {
    status = errObj['status'];
  } else if (typeof errObj['code'] === 'number') {
    status = errObj['code'];
  } else if (/status["']?\s*[:=]\s*429|\b429\b|RESOURCE_EXHAUSTED/i.test(searchable)) {
    status = 429;
  } else if (/status["']?\s*[:=]\s*503|\b503\b|UNAVAILABLE/i.test(searchable)) {
    status = 503;
  }

  const isRateLimit =
    status === 429 || /RESOURCE_EXHAUSTED|rate[\s_-]?limit|quota\s+exceeded/i.test(searchable);
  const isServiceUnavailable =
    status === 503 || /UNAVAILABLE|overloaded|high demand|try again later/i.test(searchable);

  // Extract explicit retryDelay / Retry-After / resetTime hints from error payload
  const headerHint = extractHeaderRetryAfter(errObj);
  let retryAfterMs = headerHint.retryAfterMs;
  let resetAtMs = headerHint.resetAtMs;

  if (!retryAfterMs) {
    const retryDelayMatch =
      searchable.match(/retryDelay["']?\s*[:=]\s*["']?([0-9hms.]+)/i) ??
      searchable.match(/retry\s+in\s+([0-9hms.]+)/i);
    if (retryDelayMatch?.[1]) {
      retryAfterMs = parseDurationMs(retryDelayMatch[1]);
    }
  }

  if (!resetAtMs) {
    const resetMatch = searchable.match(
      /(?:resetTime|reset_at|quotaResetTime|quotaResetTimeStamp)["']?\s*[:=]\s*["']?(\d{4}-\d{2}-\d{2}T[\d:.+Z-]+)/i,
    );
    if (resetMatch?.[1]) {
      const ts = Date.parse(resetMatch[1]);
      if (Number.isFinite(ts) && ts > Date.now()) {
        resetAtMs = ts;
      }
    }
  }

  const isDailyQuota =
    /per[\s_-]?day|daily\s+quota|requestsperday|limit:\s*0\b/i.test(searchable) ||
    (isRateLimit &&
      ((typeof retryAfterMs === 'number' && retryAfterMs >= 5 * 60 * 1000) ||
        (typeof resetAtMs === 'number' && resetAtMs - Date.now() >= 5 * 60 * 1000)));

  return {
    status,
    isRateLimit,
    isServiceUnavailable,
    isDailyQuota,
    retryAfterMs,
    resetAtMs,
    summary: rawMessage.replace(/\s+/g, ' ').slice(0, 180),
  };
}

function isCoolingDown(state: CooldownState): boolean {
  if (state.cooldownUntil <= 0) return false;
  if (Date.now() >= state.cooldownUntil) {
    state.cooldownUntil = 0;
    state.dailyQuotaExhausted = false;
    state.cooldownSource = undefined;
    return false;
  }
  return true;
}

function recordSuccess(state: CooldownState): void {
  state.consecutiveFailures = 0;
  state.cooldownUntil = 0;
  state.dailyQuotaExhausted = false;
  state.cooldownSource = undefined;
}

function recordFailure(state: CooldownState, scope: string, error: unknown): ParsedGeminiError {
  const parsed = parseGeminiError(error);
  const now = Date.now();

  if (parsed.isDailyQuota) {
    let cooldownMs: number;
    let source: string;
    if (typeof parsed.resetAtMs === 'number' && parsed.resetAtMs > now) {
      cooldownMs = Math.max(
        MIN_DAILY_COOLDOWN_MS,
        Math.min(MAX_DAILY_COOLDOWN_MS, parsed.resetAtMs - now),
      );
      source = 'API reset timestamp';
    } else if (typeof parsed.retryAfterMs === 'number' && parsed.retryAfterMs > 0) {
      cooldownMs = Math.max(
        MIN_DAILY_COOLDOWN_MS,
        Math.min(MAX_DAILY_COOLDOWN_MS, parsed.retryAfterMs),
      );
      source = 'API retry delay';
    } else {
      // Conservative configurable fallback (avoids hardcoding timezone/DST offsets)
      cooldownMs = DAILY_QUOTA_FALLBACK_COOLDOWN_MS;
      source = 'conservative fallback';
    }

    state.dailyQuotaExhausted = true;
    state.cooldownUntil = now + cooldownMs;
    state.cooldownSource =
      source === 'API reset timestamp'
        ? 'api-reset'
        : source === 'API retry delay'
          ? 'api-retry-delay'
          : 'fallback';
    state.consecutiveFailures += 1;
    const resumeIso = new Date(state.cooldownUntil).toISOString();
    console.warn(
      `Gemini [${scope}] daily quota exhausted (HTTP ${parsed.status ?? 429}). Pausing ${scope} calls until ${resumeIso} (~${Math.round(cooldownMs / 60000)} min, source: ${source}) and using fallback.`,
    );
    state.lastLogAt = now;
    return parsed;
  }

  if (parsed.isRateLimit || parsed.isServiceUnavailable) {
    state.consecutiveFailures += 1;
    const expCooldown = Math.min(
      MAX_RETRY_COOLDOWN_MS,
      BASE_RETRY_COOLDOWN_MS * 2 ** Math.min(state.consecutiveFailures - 1, 4),
    );
    const explicitCooldown =
      typeof parsed.resetAtMs === 'number' && parsed.resetAtMs > now
        ? parsed.resetAtMs - now
        : parsed.retryAfterMs ?? 0;
    const cooldownMs = Math.min(MAX_DAILY_COOLDOWN_MS, Math.max(expCooldown, explicitCooldown));
    state.cooldownUntil = now + cooldownMs;
    state.cooldownSource = undefined;
    if (now - state.lastLogAt > 30_000) {
      console.warn(
        `Gemini [${scope}] returned HTTP ${parsed.status ?? '429/503'} (${parsed.summary}). Cooling down for ${Math.round(cooldownMs / 1000)}s.`,
      );
      state.lastLogAt = now;
    }
    return parsed;
  }

  if (now - state.lastLogAt > 30_000) {
    console.error(`Gemini [${scope}] error:`, parsed.summary);
    state.lastLogAt = now;
  }
  return parsed;
}

// -----------------------------------------------------------------------------
// Reusable Serialized Request Gate (spacing + bounded concurrency queue)
// -----------------------------------------------------------------------------
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class GateBusyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GateBusyError';
  }
}

class GateCooldownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GateCooldownError';
  }
}

interface RequestGate {
  run: <T>(task: () => Promise<T>) => Promise<T>;
  isInFlight: () => boolean;
  getPendingCount: () => number;
}

function createRequestGate(options: {
  state: CooldownState;
  minIntervalMs: number;
  maxPending: number;
  busyMessage: string;
  cooldownMessage: (waitLabel: string, isDaily: boolean) => string;
}): RequestGate {
  let inFlight = false;
  let pendingCount = 0;
  let chain: Promise<void> = Promise.resolve();

  const run = async <T>(task: () => Promise<T>): Promise<T> => {
    if (pendingCount >= options.maxPending) {
      throw new GateBusyError(options.busyMessage);
    }

    pendingCount += 1;
    let releaseNext!: () => void;
    const previous = chain;
    chain = new Promise<void>((resolve) => {
      releaseNext = resolve;
    });

    try {
      await previous;
      const elapsed = Date.now() - options.state.lastRequestAt;
      const waitMs = Math.max(0, options.minIntervalMs - elapsed);
      if (waitMs > 0) {
        await sleep(waitMs);
      }

      if (isCoolingDown(options.state)) {
        const waitSec = Math.max(1, Math.ceil((options.state.cooldownUntil - Date.now()) / 1000));
        const waitLabel = waitSec >= 60 ? `${Math.ceil(waitSec / 60)} minute(s)` : `${waitSec} seconds`;
        throw new GateCooldownError(
          options.cooldownMessage(waitLabel, options.state.dailyQuotaExhausted),
        );
      }

      inFlight = true;
      options.state.lastRequestAt = Date.now();
      return await task();
    } finally {
      inFlight = false;
      pendingCount = Math.max(0, pendingCount - 1);
      releaseNext();
    }
  };

  return {
    run,
    isInFlight: () => inFlight,
    getPendingCount: () => pendingCount,
  };
}

const moderationGate = createRequestGate({
  state: moderationState,
  minIntervalMs: MODERATION_MIN_INTERVAL_MS,
  maxPending: MODERATION_MAX_PENDING,
  busyMessage: MODERATION_UNAVAILABLE_REASON,
  cooldownMessage: (waitLabel, isDaily) =>
    isDaily
      ? `${MODERATION_QUOTA_REASON} Retry in about ${waitLabel}.`
      : MODERATION_UNAVAILABLE_REASON,
});

const askGate = createRequestGate({
  state: askState,
  minIntervalMs: ASK_MIN_INTERVAL_MS,
  maxPending: ASK_MAX_PENDING,
  busyMessage: 'Ask the Match is busy handling other questions. Please try again shortly.',
  cooldownMessage: (waitLabel, isDaily) =>
    isDaily
      ? `Ask the Match has reached its daily AI quota. Please try again in about ${waitLabel}.`
      : `Ask the Match is temporarily rate limited. Please retry in about ${waitLabel}.`,
});

// -----------------------------------------------------------------------------
// Controlled Asynchronous Commentary Queue (single worker, rate-spaced)
// -----------------------------------------------------------------------------
export interface BallCommentaryParams {
  delivery: DeliverySpec;
  batter: string;
  bowler: string;
  overLabel: string;
  battingTeam: string;
  scoreAfter: number;
  wicketsAfter: number;
}

export interface CommentaryResult {
  en: string;
  ta: string;
  status: 'generated' | 'fallback';
}

interface QueuedCommentaryJob {
  params: BallCommentaryParams;
  priority: number; // Higher = more important (W=3, 6=2, 4=2, other=1)
  fallback: CommentaryResult;
  onComplete: (result: CommentaryResult) => void;
}

const commentaryQueue: QueuedCommentaryJob[] = [];
let commentaryWorkerActive = false;
let commentaryTimer: ReturnType<typeof setTimeout> | null = null;

function deliveryPriority(outcome: DeliverySpec['outcome']): number {
  if (outcome === 'W') return 3;
  if (outcome === '6' || outcome === '4') return 2;
  return 1;
}

function invokeCommentaryCallback(
  callback: (result: CommentaryResult) => void,
  result: CommentaryResult,
  context: string,
): void {
  try {
    callback(result);
  } catch (err) {
    console.error(`Commentary callback failed (${context}):`, err);
  }
}

function flushQueueToFallback(): void {
  while (commentaryQueue.length > 0) {
    const job = commentaryQueue.shift();
    if (job) {
      invokeCommentaryCallback(job.onComplete, job.fallback, 'flush-fallback');
    }
  }
}

export function clearCommentaryQueue(): void {
  if (commentaryTimer) {
    clearTimeout(commentaryTimer);
    commentaryTimer = null;
  }
  commentaryWorkerActive = false;
  flushQueueToFallback();
}

function scheduleNextCommentaryJob(): void {
  if (commentaryWorkerActive || commentaryTimer || commentaryQueue.length === 0) return;

  if (!getAiClient() || isCoolingDown(commentaryState)) {
    flushQueueToFallback();
    return;
  }

  const elapsed = Date.now() - commentaryState.lastRequestAt;
  const waitMs = Math.max(0, COMMENTARY_MIN_INTERVAL_MS - elapsed);

  commentaryTimer = setTimeout(() => {
    commentaryTimer = null;
    void processNextCommentaryJob();
  }, waitMs);
}

async function processNextCommentaryJob(): Promise<void> {
  if (commentaryWorkerActive || commentaryQueue.length === 0) return;

  if (!getAiClient() || isCoolingDown(commentaryState)) {
    flushQueueToFallback();
    return;
  }

  // Pick highest-priority pending job (tie-break: most recent first)
  let bestIdx = 0;
  for (let i = 1; i < commentaryQueue.length; i++) {
    if (commentaryQueue[i].priority >= commentaryQueue[bestIdx].priority) {
      bestIdx = i;
    }
  }
  const [job] = commentaryQueue.splice(bestIdx, 1);
  if (!job) return;

  commentaryWorkerActive = true;
  commentaryState.lastRequestAt = Date.now();
  try {
    const result = await generateBallCommentary(job.params);
    invokeCommentaryCallback(job.onComplete, result, 'completion');
    if (isCoolingDown(commentaryState)) {
      flushQueueToFallback();
    }
  } catch (err) {
    console.error('Commentary worker unexpected failure:', err);
    invokeCommentaryCallback(job.onComplete, job.fallback, 'worker-error-fallback');
  } finally {
    commentaryWorkerActive = false;
    scheduleNextCommentaryJob();
  }
}

/**
 * Enqueues a non-blocking Gemini commentary request with strict pacing and
 * bounded queue depth. Immediately resolves with fallback commentary when
 * Gemini is unconfigured or cooling down from 429/503/daily quota errors.
 */
export function enqueueBallCommentary(
  params: BallCommentaryParams,
  onComplete: (result: CommentaryResult) => void,
): void {
  const fallbackBase = buildFallbackCommentary(
    params.delivery,
    params.batter,
    params.bowler,
    params.overLabel,
  );
  const fallback: CommentaryResult = { ...fallbackBase, status: 'fallback' };

  if (!getAiClient() || isCoolingDown(commentaryState)) {
    invokeCommentaryCallback(onComplete, fallback, 'immediate-fallback');
    return;
  }

  const priority = deliveryPriority(params.delivery.outcome);
  if (commentaryQueue.length >= COMMENTARY_QUEUE_MAX) {
    // Evict the oldest lowest-priority job so key moments (W/6/4) stay queued
    let dropIdx = 0;
    for (let i = 1; i < commentaryQueue.length; i++) {
      if (commentaryQueue[i].priority < commentaryQueue[dropIdx].priority) {
        dropIdx = i;
      }
    }
    if (commentaryQueue[dropIdx].priority > priority) {
      invokeCommentaryCallback(onComplete, fallback, 'queue-full-reject');
      return;
    }
    const [dropped] = commentaryQueue.splice(dropIdx, 1);
    if (dropped) {
      invokeCommentaryCallback(dropped.onComplete, dropped.fallback, 'queue-evict-fallback');
    }
  }

  commentaryQueue.push({ params, priority, fallback, onComplete });
  scheduleNextCommentaryJob();
}

export function getGeminiStatus() {
  const now = Date.now();
  const formatState = (state: CooldownState) => ({
    coolingDown: isCoolingDown(state),
    dailyQuotaExhausted: state.dailyQuotaExhausted,
    cooldownRemainingSec: Math.max(0, Math.ceil((state.cooldownUntil - now) / 1000)),
  });

  return {
    configured: Boolean(getAiClient()),
    commentary: {
      ...formatState(commentaryState),
      queueLength: commentaryQueue.length,
    },
    moderation: {
      ...formatState(moderationState),
      inFlight: moderationGate.isInFlight(),
      pendingRequests: moderationGate.getPendingCount(),
    },
    highlights: formatState(highlightsState),
    ask: {
      ...formatState(askState),
      inFlight: askGate.isInFlight(),
      pendingRequests: askGate.getPendingCount(),
    },
  };
}

export async function generateBallCommentary(
  params: BallCommentaryParams,
): Promise<CommentaryResult> {
  const fallback = buildFallbackCommentary(
    params.delivery,
    params.batter,
    params.bowler,
    params.overLabel,
  );
  const ai = getAiClient();
  if (!ai || isCoolingDown(commentaryState)) {
    return { ...fallback, status: 'fallback' };
  }

  try {
    const facts = {
      over: params.overLabel,
      battingTeam: params.battingTeam,
      batter: params.batter,
      bowler: params.bowler,
      outcome: params.delivery.outcome,
      runsBat: params.delivery.runsBat,
      runsExtra: params.delivery.runsExtra,
      extraType: params.delivery.extraType,
      isWicket: params.delivery.isWicket,
      wicketKind: params.delivery.wicketKind,
      scoreAfter: `${params.scoreAfter}/${params.wicketsAfter}`,
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'You are a concise cricket broadcast commentator. Return ONLY JSON with keys "en" (one crisp English sentence, max 20 words) and "ta" (one crisp natural Tamil sentence, max 20 words). Use ONLY the exact delivery facts provided. Never invent player stats, bowling speeds, previous events, or records.',
      input: JSON.stringify(facts),
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            en: { type: 'string' },
            ta: { type: 'string' },
          },
          required: ['en', 'ta'],
        },
      },
      store: false,
    });

    const raw = interaction.output_text?.trim();
    if (!raw) return { ...fallback, status: 'fallback' };
    const parsed = JSON.parse(raw) as { en?: string; ta?: string };
    const en = typeof parsed.en === 'string' && parsed.en.trim().length > 4 ? parsed.en.trim() : fallback.en;
    const ta = typeof parsed.ta === 'string' && parsed.ta.trim().length > 4 ? parsed.ta.trim() : fallback.ta;
    recordSuccess(commentaryState);
    return { en, ta, status: 'generated' };
  } catch (error) {
    recordFailure(commentaryState, 'commentary', error);
    return { ...fallback, status: 'fallback' };
  }
}

export interface ModerateChatMessageOptions {
  /** Optional client override for deterministic tests without live network calls. */
  aiClient?: {
    interactions: {
      create: (params: Record<string, unknown>) => Promise<{ output_text?: string }>;
    };
  } | null;
  /** Optional state override for deterministic cooldown/recovery tests. */
  state?: CooldownState;
}

export async function moderateChatMessage(
  text: string,
  options?: ModerateChatMessageOptions,
): Promise<ModerationResult> {
  const trimmed = text.trim();
  const localCheck = applyFallbackModerationPolicy(trimmed);
  if (!localCheck.allowed) {
    return localCheck;
  }

  const hasInjectedClient = options !== undefined && 'aiClient' in options;
  const ai = hasInjectedClient ? options.aiClient : getAiClient();
  const state = options?.state ?? (hasInjectedClient ? createCooldownState() : moderationState);
  const gate = hasInjectedClient
    ? createRequestGate({
        state,
        minIntervalMs: 0,
        maxPending: 1,
        busyMessage: MODERATION_UNAVAILABLE_REASON,
        cooldownMessage: (waitLabel, isDaily) =>
          isDaily
            ? `${MODERATION_QUOTA_REASON} Retry in about ${waitLabel}.`
            : MODERATION_UNAVAILABLE_REASON,
      })
    : moderationGate;

  if (!ai || isCoolingDown(state)) {
    return unavailableModerationResult(moderationUnavailableReason(state));
  }

  try {
    return await gate.run(async () => {
      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction:
          'You are a live sports chat moderator. Decide if the fan message is safe for a family-friendly cricket match chat. Reject profanity, harassment, hate speech, threats, sexual content, or spam/scams. Allow normal sports banter, cheers, frustration about wickets, and team support. Respond strictly in JSON.',
        input: `Message to evaluate: ${JSON.stringify(trimmed)}`,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              allowed: { type: 'boolean' },
              reason: { type: 'string' },
            },
            required: ['allowed', 'reason'],
          },
        },
        store: false,
      });

      recordSuccess(state);
      return parseModerationResponse(interaction.output_text);
    });
  } catch (error) {
    if (error instanceof GateBusyError || error instanceof GateCooldownError) {
      return unavailableModerationResult(error.message);
    }
    recordFailure(state, 'moderation', error);
    return unavailableModerationResult(moderationUnavailableReason(state));
  }
}

export interface AnswerMatchQuestionOptions {
  /** Optional client override for deterministic tests without live network calls. */
  aiClient?: {
    interactions: {
      create: (params: Record<string, unknown>) => Promise<{ output_text?: string }>;
    };
  } | null;
}

const CURRENT_SCOREBOARD_QUESTION_PATTERN =
  /\b(?:current\s+score|score|total|target|runs\s+needed|chasing|how\s+many\s+runs|batting|wickets?|run\s+rate|crr|rrr|required\s+rate|overs?|balls\s+remaining|current\s+innings|current\s+bowler|who\s+is\s+bowling|bowling\s+right\s+now|active\s+bowler)\b/i;

export function isCurrentScoreboardQuestion(question: string): boolean {
  return CURRENT_SCOREBOARD_QUESTION_PATTERN.test(question);
}

export async function answerMatchQuestion(
  question: string,
  matchContext: Record<string, unknown>,
  options?: AnswerMatchQuestionOptions,
): Promise<string> {
  // Score and innings status have one authoritative source: the active scoreboard.
  // Historical innings remain available for history questions, but a model must
  // not select an older innings when answering a current scoreboard question.
  if (isCurrentScoreboardQuestion(question)) {
    return answerMatchQuestionFromData(question, matchContext);
  }

  const hasInjectedClient = options !== undefined && 'aiClient' in options;
  const ai = hasInjectedClient ? options.aiClient : getAiClient();
  if (!ai) {
    return answerMatchQuestionFromData(question, matchContext);
  }

  const state = hasInjectedClient ? createCooldownState() : askState;
  if (!hasInjectedClient && isCoolingDown(state)) {
    return answerMatchQuestionFromData(question, matchContext);
  }

  const invokeGemini = async (): Promise<string> => {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are "Ask the Match", a factual cricket statistics assistant for Krikbuzz Live. Answer the user question using ONLY the verified JSON match data provided. NEVER invent scores, players, overs, records, weather, or external history. If the requested fact is not present in the JSON data, clearly reply that the information is unavailable in the current match data. Keep answers crisp, helpful, and under 3 sentences.',
        input: `Verified Match Data:\n${JSON.stringify(matchContext)}\n\nFan Question: ${question.trim()}`,
        generation_config: { thinking_level: 'low' },
        store: false,
      });

      recordSuccess(state);
      const answer = interaction.output_text?.trim();
      return answer || answerMatchQuestionFromData(question, matchContext);
    } catch (error) {
      recordFailure(state, 'ask', error);
      return answerMatchQuestionFromData(question, matchContext);
    }
  };

  if (hasInjectedClient) {
    return invokeGemini();
  }

  try {
    return await askGate.run(invokeGemini);
  } catch (error) {
    if (error instanceof GateBusyError || error instanceof GateCooldownError) {
      return answerMatchQuestionFromData(question, matchContext);
    }
    recordFailure(state, 'ask', error);
    return answerMatchQuestionFromData(question, matchContext);
  }
}

export async function generateInningsHighlights(params: {
  battingTeam: string;
  bowlingTeam: string;
  score: string;
  overs: string;
  keyEvents: { over: string; outcome: string; batter: string; bowler: string; desc: string }[];
  topBatters: { name: string; runs: number; balls: number }[];
  topBowlers: { name: string; wickets: number; runsConceded: number; overs: string }[];
}): Promise<string[]> {
  const fallback: string[] = [];
  if (params.topBatters[0]) {
    fallback.push(
      `${params.topBatters[0].name} led ${params.battingTeam} with ${params.topBatters[0].runs} (${params.topBatters[0].balls}).`,
    );
  }
  if (params.topBowlers[0]) {
    fallback.push(
      `${params.topBowlers[0].name} returned ${params.topBowlers[0].wickets}/${params.topBowlers[0].runsConceded} in ${params.topBowlers[0].overs} overs.`,
    );
  }
  fallback.push(`${params.battingTeam} finished on ${params.score} in ${params.overs} overs.`);

  const ai = getAiClient();
  if (!ai || isCoolingDown(highlightsState)) return fallback.slice(0, 3);

  try {
    highlightsState.lastRequestAt = Date.now();
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction:
        'Generate exactly 3 short factual innings highlights from the verified cricket summary JSON. Return JSON { "highlights": [string, string, string] }. Do not invent any statistics.',
      input: JSON.stringify(params),
      generation_config: { thinking_level: 'low' },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            highlights: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          required: ['highlights'],
        },
      },
      store: false,
    });
    recordSuccess(highlightsState);
    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as { highlights?: string[] };
    if (Array.isArray(parsed.highlights) && parsed.highlights.length > 0) {
      return parsed.highlights.slice(0, 3);
    }
    return fallback.slice(0, 3);
  } catch (error) {
    recordFailure(highlightsState, 'highlights', error);
    return fallback.slice(0, 3);
  }
}
