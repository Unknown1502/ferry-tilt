import { readInitChallenge } from '../../shared/api';
import { dateKeyUTC, getDailyChallenge, type DailyChallenge } from '../../shared/game/daily';
import { voyageIdFor } from '../../shared/game/voyageDaily';

/** The part of a fetch Response that initialization reads. */
export type InitHttpResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
};

export type DailyInitOptions = {
  /** Performs GET /api/init. Should reject when `signal` aborts (fetch does). */
  request: (signal: AbortSignal) => Promise<InitHttpResponse>;
  /** Clock used only for the fallback date, read as UTC. */
  now: () => Date;
  /** Limit per attempt, including reading the body. */
  timeoutMs: number;
  /** Total attempts. Only network errors, timeouts and HTTP 5xx are retried. */
  attempts: number;
  retryDelayMs: number;
};

/**
 * Why the server date was not used. `version`: the server's official challenge
 * for its date has another id than this client generates (one of them is a
 * different build), so this client cannot reproduce the official puzzle.
 */
export type InitFailure = 'network' | 'timeout' | 'http' | 'malformed' | 'version';

export type DailyInit =
  /**
   * `voyageOfficial`: the server named a voyage and this client generates
   * exactly that river. Without it (an older server, or a build whose generator
   * disagrees) the classic challenge is still official but the voyage is not.
   */
  | { source: 'server'; challenge: DailyChallenge; voyageOfficial: boolean }
  | { source: 'device-clock'; failure: InitFailure; challenge: DailyChallenge };

/** Worst case before falling back: 2 × 3 s + 0.5 s. */
export const DAILY_INIT_DEFAULTS = { timeoutMs: 3000, attempts: 2, retryDelayMs: 500 } as const;

type Attempt =
  | { ok: true; challenge: DailyChallenge; voyageOfficial: boolean }
  | { ok: false; failure: InitFailure; retryable: boolean };

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Did the server name exactly the voyage this client generates for that day? Silence is not agreement. */
const voyageAgrees = (ref: { dateKey: string; voyageId?: string }): boolean => {
  if (ref.voyageId === undefined) return false;
  try {
    return ref.voyageId === voyageIdFor(ref.dateKey);
  } catch {
    return false;
  }
};


/**
 * Server date keys are accepted only if they name a real calendar day
 * (YYYY-MM-DD), and only if this client's challenge for that day has exactly
 * the id the server's generator gave it. The daily voyage is official only if
 * `voyageAgrees`; any other answer leaves the classic challenge official and
 * the voyage unofficial.
 */
const challengeFor = (body: unknown): Attempt => {
  const ref = readInitChallenge(body);
  if (ref === null) return { ok: false, failure: 'malformed', retryable: false };
  let challenge: DailyChallenge;
  try {
    challenge = getDailyChallenge(ref.dateKey);
  } catch {
    return { ok: false, failure: 'malformed', retryable: false };
  }
  if (challenge.id !== ref.challengeId) return { ok: false, failure: 'version', retryable: false };
  return { ok: true, challenge, voyageOfficial: voyageAgrees(ref) };
};

const attemptOnce = async (options: DailyInitOptions): Promise<Attempt> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve('timeout');
    }, options.timeoutMs);
  });

  const read = async (): Promise<Attempt> => {
    const response = await options.request(controller.signal);
    if (!response.ok) return { ok: false, failure: 'http', retryable: response.status >= 500 };
    let body: unknown;
    try {
      body = await response.json();
    } catch (error) {
      // Only a body that arrived but is not JSON is malformed. A transport
      // failure or abort while reading it goes to the retryable catch below.
      if (error instanceof SyntaxError) return { ok: false, failure: 'malformed', retryable: false };
      throw error;
    }
    return challengeFor(body);
  };

  try {
    const outcome = await Promise.race([read(), timedOut]);
    return outcome === 'timeout' ? { ok: false, failure: 'timeout', retryable: true } : outcome;
  } catch {
    return { ok: false, failure: controller.signal.aborted ? 'timeout' : 'network', retryable: true };
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Resolve today's challenge, preferring the server's UTC date. A server that
 * cannot be used never rejects: the result says so (`source: 'device-clock'`)
 * and uses this device's clock read as UTC, so every fallback is the same
 * deterministic puzzle for that UTC day. Only an unusable device clock (an
 * invalid Date) rejects; the game's boot reports that on the home screen.
 */
export const loadDailyChallenge = async (options: DailyInitOptions): Promise<DailyInit> => {
  let failure: InitFailure = 'network';
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    const result = await attemptOnce(options);
    if (result.ok) return { source: 'server', challenge: result.challenge, voyageOfficial: result.voyageOfficial };
    failure = result.failure;
    if (!result.retryable || attempt === options.attempts) break;
    await delay(options.retryDelayMs);
  }
  return { source: 'device-clock', failure, challenge: getDailyChallenge(dateKeyUTC(options.now())) };
};

/**
 * Single-flight initializer: every call returns the same promise, so duplicate
 * callers share one request and the day can never change after it resolves.
 */
export const createDailyInit = (options: DailyInitOptions): (() => Promise<DailyInit>) => {
  let pending: Promise<DailyInit> | null = null;
  return () => (pending ??= loadDailyChallenge(options));
};
