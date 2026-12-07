import type { Stars } from '../../shared/game/scoring';

/** The part of Web Storage this module uses, so tests and sandboxed iframes can supply their own. */
export type StoragePort = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export type DayRecord = { attempts: number; wins: number; bestScore: number; bestStars: Stars };

/** A daily challenge as stored records name it. */
export type ChallengeRef = { dateKey: string; id: string };

/** Today's daily record. */
const KEY = 'ferry-tilt:today';
/** The daily record of the last day played before today, moved aside by today's first run. */
const PREVIOUS_KEY = 'ferry-tilt:previous';
const practiceKey = (id: string) => `ferry-tilt:practice:${id}`;
const OFFLINE_KEY = 'ferry-tilt:offline';
/** Practice records belong to no day: they never expire at midnight. */
const NO_DAY = '';

const MAX_SCORE = 1000;
/** Counters stop here: far beyond any real day of play, and keeps stored values small. */
export const MAX_COUNT = 1_000_000;
const EMPTY: DayRecord = { attempts: 0, wins: 0, bestScore: 0, bestStars: 0 };

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= MAX_COUNT;
const isStars = (v: unknown): v is Stars => v === 0 || v === 1 || v === 2 || v === 3;

/**
 * A record that finish() could have produced: wins never exceed attempts, a
 * best score exists exactly when a run was won, and stars need a score.
 */
const isConsistent = (r: DayRecord): boolean =>
  r.wins <= r.attempts && r.bestScore <= MAX_SCORE && (r.wins > 0) === (r.bestScore > 0) && (r.bestStars === 0 || r.bestScore > 0);

/** Field-wise union of two records of the same day (another tab may have finished runs). */
const merge = (a: DayRecord, b: DayRecord): DayRecord => {
  const best = b.bestScore > a.bestScore ? b : a;
  return {
    attempts: Math.max(a.attempts, b.attempts),
    wins: Math.max(a.wins, b.wins),
    bestScore: best.bestScore,
    bestStars: best.bestStars,
  };
};

type Stored = { dateKey: string; id: string; record: DayRecord };

/**
 * Stored data is untrusted (another tab, an older version, a user edit):
 * accept only a well-formed, self-consistent record. A record saved before
 * records carried an id is named by its date alone (id = dateKey); a daily
 * challenge's id is never its bare date, so such a record is never counted
 * for a daily challenge (it was a different puzzle) and is replaced by the
 * next save.
 */
const parseStored = (raw: string | null): Stored | null => {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (!('dateKey' in value && 'attempts' in value && 'wins' in value && 'bestScore' in value && 'bestStars' in value)) {
    return null;
  }
  const { dateKey, attempts, wins, bestScore, bestStars } = value;
  const id = 'id' in value ? value.id : dateKey;
  if (typeof dateKey !== 'string' || typeof id !== 'string') return null;
  if (!isCount(attempts) || !isCount(wins) || !isCount(bestScore) || !isStars(bestStars)) return null;
  const record = { attempts, wins, bestScore, bestStars };
  return isConsistent(record) ? { dateKey, id, record } : null;
};

/** The record stored under `raw` if it belongs to exactly this day and challenge. */
const parse = (raw: string | null, dateKey: string, id: string): DayRecord | null => {
  const stored = parseStored(raw);
  return stored && stored.dateKey === dateKey && stored.id === id ? stored.record : null;
};

/** A real-looking calendar date key. Date keys (YYYY-MM-DD) sort as strings. */
const isDateKey = (v: string): boolean => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v);

/** Read a key, treating a missing or refusing store as empty. */
export const readStored = (storage: StoragePort | null, key: string): string | null => {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

/** A read that tells "nothing stored" from "the store refused": only the first is safe to write over. */
type Read = { ok: true; raw: string | null } | { ok: false };

export const tryRead = (storage: StoragePort | null, key: string): Read => {
  try {
    return { ok: true, raw: storage?.getItem(key) ?? null };
  } catch {
    return { ok: false };
  }
};

/** Returns false when the store is missing, full or blocked: the record then lives for this page only. */
export const writeStored = (storage: StoragePort | null, key: string, value: string): boolean => {
  try {
    if (!storage) return false;
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

/** A score the reader will accept: a whole number from 0 to MAX_SCORE (a non-number counts as 0). */
const storableScore = (score: number): number => (Number.isFinite(score) ? Math.min(MAX_SCORE, Math.max(0, Math.round(score))) : 0);

/** Returns working storage, or null where it is blocked (Reddit's sandboxed iframe may refuse it). */
export const browserStorage = (): StoragePort | null => {
  try {
    const s = window.localStorage;
    s.setItem(`${KEY}:probe`, '1');
    s.removeItem(`${KEY}:probe`);
    return s;
  } catch {
    return null;
  }
};

/** Where a player stands on a challenge: not yet played, played without a win, or won at least once. */
export type DayStatus = 'new' | 'attempted' | 'cleared';

export const dayStatus = (r: DayRecord): DayStatus => (r.wins > 0 ? 'cleared' : r.attempts > 0 ? 'attempted' : 'new');

/** Where a record lives: its storage key, what it belongs to, and whether it is a daily record. */
export type HistorySlot = {
  key: string;
  id: string;
  daily: boolean;
  /** Where a replaced day is kept (daily slots). Defaults to the classic challenge's. */
  previousKey?: string;
};

/** What a result needs to be recorded: the classic breakdown or a voyage's. */
export type Scored = { score: number; stars: Stars };

const VOYAGE_KEY = 'ferry-tilt:voyage:today';
const VOYAGE_PREVIOUS_KEY = 'ferry-tilt:voyage:previous';

/**
 * Attempts and best score for one puzzle, on this device only. Kept in memory
 * and mirrored to storage when the browser allows it. Nothing leaves the
 * device, and nothing is shared between devices.
 *
 * - The daily record is saved against the challenge id; a new day (or a new
 *   generator version) starts a fresh record, and the day it replaces is
 *   kept as the previous day's result.
 * - Practice records are kept per practice set and never touch the daily one.
 */
export class RunHistory {
  readonly #dateKey: string;
  readonly #storage: StoragePort | null;
  readonly #slot: HistorySlot;
  #record: DayRecord;

  /** `new RunHistory(dateKey, storage)` is the daily record named by its date alone. */
  constructor(dateKey: string, storage: StoragePort | null, slot: HistorySlot = { key: KEY, id: dateKey, daily: true }) {
    this.#dateKey = dateKey;
    this.#storage = storage;
    this.#slot = slot;
    this.#record = parse(readStored(storage, slot.key), dateKey, slot.id) ?? { ...EMPTY };
  }

  /** The record for a daily challenge. */
  static daily(challenge: ChallengeRef, storage: StoragePort | null): RunHistory {
    return new RunHistory(challenge.dateKey, storage, { key: KEY, id: challenge.id, daily: true });
  }

  /** The record for a practice set: separate from every daily record (an unofficial offline day has its own, `offline`). */
  static practice(id: string, storage: StoragePort | null): RunHistory {
    return new RunHistory(NO_DAY, storage, { key: practiceKey(id), id, daily: false });
  }

  /**
   * The record for a day played without the server's date (offline, or a
   * client out of step with the server): unofficial, so never the daily
   * record. One slot, replaced by each offline day.
   */
  static offline(challenge: ChallengeRef, storage: StoragePort | null): RunHistory {
    return new RunHistory(NO_DAY, storage, { key: OFFLINE_KEY, id: `offline-${challenge.id}`, daily: false });
  }

  /** The record for a daily voyage: its own slot, never the classic challenge's. */
  static voyageDaily(voyage: ChallengeRef, storage: StoragePort | null): RunHistory {
    return new RunHistory(voyage.dateKey, storage, { key: VOYAGE_KEY, id: voyage.id, daily: true, previousKey: VOYAGE_PREVIOUS_KEY });
  }

  /** The record for a practice voyage. */
  static voyagePractice(id: string, storage: StoragePort | null): RunHistory {
    return new RunHistory(NO_DAY, storage, { key: `ferry-tilt:voyage:practice:${id}`, id, daily: false });
  }

  /** The record for a voyage day played without the server's date: unofficial, one slot. */
  static voyageOffline(voyage: ChallengeRef, storage: StoragePort | null): RunHistory {
    return new RunHistory(NO_DAY, storage, { key: 'ferry-tilt:voyage:offline', id: `offline-${voyage.id}`, daily: false });
  }

  /** The saved result of an earlier daily voyage. */
  static voyagePrevious(storage: StoragePort | null, voyage: ChallengeRef): DayRecord | null {
    for (const key of [VOYAGE_KEY, VOYAGE_PREVIOUS_KEY]) {
      const record = parse(readStored(storage, key), voyage.dateKey, voyage.id);
      if (record) return record;
    }
    return null;
  }

  /** The saved result of an earlier daily challenge, if this device played it and still holds it. */
  static previous(storage: StoragePort | null, challenge: ChallengeRef): DayRecord | null {
    for (const key of [KEY, PREVIOUS_KEY]) {
      const record = parse(readStored(storage, key), challenge.dateKey, challenge.id);
      if (record) return record;
    }
    return null;
  }

  get record(): DayRecord {
    return { ...this.#record };
  }

  /** Record a finished run (a loss scores 0). */
  finish(score: Scored): { record: DayRecord; newBest: boolean } {
    const { key, id, daily } = this.#slot;
    const previousKey = this.#slot.previousKey ?? PREVIOUS_KEY;
    // Start from the newest of memory and storage, so runs finished in another
    // tab since this page loaded are kept rather than overwritten.
    const read = tryRead(this.#storage, key);
    const raw = read.ok ? read.raw : null;
    const stored = parse(raw, this.#dateKey, id);
    const r = stored ? merge(this.#record, stored) : this.#record;
    // Only a record that passes every read-side check can own the daily slot,
    // and only for a real calendar day. Anything else is replaceable: rejected
    // data must never decide what is written.
    const held = daily ? parseStored(raw) : null;
    const heldDay = held !== null && isDateKey(held.dateKey) ? held.dateKey : null;
    // A page left open past midnight UTC still plays its own day; it must not
    // replace the record a newer tab keeps for the next day.
    const laterDaySaved = heldDay !== null && heldDay > this.#dateKey;
    const points = storableScore(score.score);
    const newBest = points > r.bestScore;
    this.#record = {
      attempts: Math.min(MAX_COUNT, r.attempts + 1),
      wins: Math.min(MAX_COUNT, r.wins + (points > 0 ? 1 : 0)),
      bestScore: newBest ? points : r.bestScore,
      bestStars: newBest ? score.stars : r.bestStars,
    };
    // When the store refused the read, what it holds is unknown: keep the
    // result in memory rather than risk replacing a saved record.
    if (read.ok && !laterDaySaved) {
      // The first run of a new day keeps the day it replaces as the previous
      // day. If that copy cannot be saved, the old record stays in the daily
      // slot rather than be the only thing lost.
      const archived =
        raw !== null && heldDay !== null && heldDay < this.#dateKey ? writeStored(this.#storage, previousKey, raw) : true;
      if (archived) writeStored(this.#storage, key, JSON.stringify({ dateKey: this.#dateKey, id, ...this.#record }));
    }
    return { record: this.record, newBest };
  }
}
