import { isDateKey } from '../../shared/game/daily';
import type { Stars } from '../../shared/game/scoring';
import { MAX_COUNT, readStored, type StoragePort } from '../progress/history';

/** One day of the personal voyage journal: the best result so far and how often it was tried. */
export type JournalEntry = {
  dateKey: string;
  /** The voyage's versioned id, so a changed generator never mixes with an older day. */
  id: string;
  theme: string;
  score: number;
  stars: Stars;
  objective: boolean;
  /** Whether a delivered run met the day's Captain's Contract (absent: no contract was recorded for the day). */
  contract?: boolean;
  attempts: number;
};

export type JournalSummary = { days: number; bestScore: number; cleared: number; objectives: number; contracts: number };

/**
 * The journal line for one finished daily run. A lost run earns no objective
 * credit in the score, so it never marks the day's objective as met either.
 */
export const journalEntryFor = (run: {
  dateKey: string;
  id: string;
  theme: string;
  score: number;
  stars: Stars;
  objectiveMet: boolean;
  /** Whether the run met the day's contract; leave out for a voyage without one. */
  contractMet?: boolean;
}): JournalEntry => ({
  dateKey: run.dateKey,
  id: run.id,
  theme: run.theme,
  score: run.score,
  stars: run.stars,
  objective: run.objectiveMet && run.score > 0,
  ...(run.contractMet === undefined ? {} : { contract: run.contractMet && run.score > 0 }),
  attempts: 1,
});

const KEY = 'ferry-tilt:journal';
const VERSION = 1;
/** About two months of days: the newest are kept. */
export const JOURNAL_LIMIT = 60;
const MAX_SCORE = 1000;
const MAX_TEXT = 40;

const storableScore = (n: number): number => (Number.isFinite(n) ? Math.min(MAX_SCORE, Math.max(0, Math.round(n))) : 0);
/** A named field of an untrusted object (undefined when it has none). */
const field = (value: object, key: string): unknown => (key in value ? Reflect.get(value, key) : undefined);
const isStars = (v: unknown): v is Stars => v === 0 || v === 1 || v === 2 || v === 3;

/** Accept only an entry the journal itself could have written. */
const parseEntry = (value: unknown): JournalEntry | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const dateKey = field(value, 'dateKey');
  const id = field(value, 'id');
  const theme = field(value, 'theme');
  const score = field(value, 'score');
  const stars = field(value, 'stars');
  const objective = field(value, 'objective');
  const attempts = field(value, 'attempts');
  // Older entries have no contract; a field of the wrong type is ignored rather than costing the entry.
  const contract = field(value, 'contract');
  if (typeof dateKey !== 'string' || !isDateKey(dateKey)) return null;
  if (typeof id !== 'string' || id.length === 0 || id.length > MAX_TEXT) return null;
  if (typeof theme !== 'string' || theme.length > MAX_TEXT) return null;
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > MAX_SCORE) return null;
  if (!isStars(stars) || typeof objective !== 'boolean') return null;
  if (typeof attempts !== 'number' || !Number.isSafeInteger(attempts) || attempts < 1 || attempts > MAX_COUNT) return null;
  return { dateKey, id, theme, score, stars, objective, ...(typeof contract === 'boolean' ? { contract } : {}), attempts };
};

const parse = (raw: string | null): JournalEntry[] => {
  if (raw === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  const entries = field(value, 'entries');
  if (field(value, 'v') !== VERSION || !Array.isArray(entries)) return [];
  const out: JournalEntry[] = [];
  for (const e of entries) {
    const entry = parseEntry(e);
    if (entry) out.push(entry);
  }
  return out;
};

const union = (a: JournalEntry, b: JournalEntry): JournalEntry => {
  const best = b.score > a.score ? b : a;
  return {
    dateKey: a.dateKey,
    id: a.id,
    theme: b.theme,
    score: best.score,
    stars: best.stars,
    objective: a.objective || b.objective,
    ...(a.contract === undefined && b.contract === undefined ? {} : { contract: a.contract === true || b.contract === true }),
    attempts: Math.min(MAX_COUNT, Math.max(a.attempts, b.attempts)),
  };
};

/** One entry per day and voyage id: the best result, any objective met, the most attempts seen. */
const fold = (entries: readonly JournalEntry[]): Map<string, JournalEntry> => {
  const byId = new Map<string, JournalEntry>();
  for (const e of entries) {
    const key = `${e.dateKey}/${e.id}`;
    const have = byId.get(key);
    byId.set(key, have ? union(have, e) : e);
  }
  return byId;
};

/**
 * A personal history of the daily voyages sailed on this device. It is a
 * record, not a chain: there is no streak to keep or lose, a skipped day is
 * simply absent, and nothing here ever shrinks the best result of a day.
 * Stored data is untrusted: bad entries are dropped, a malformed or future
 * store is treated as empty and replaced by the next save, and a store that
 * refuses to read is never written over.
 */
export class VoyageJournal {
  readonly #storage: StoragePort | null;
  #entries: JournalEntry[];

  constructor(storage: StoragePort | null) {
    this.#storage = storage;
    this.#entries = this.#order([...fold(parse(readStored(storage, KEY))).values()]);
  }

  #order(entries: JournalEntry[]): JournalEntry[] {
    return [...entries].sort((a, b) => (a.dateKey === b.dateKey ? a.id.localeCompare(b.id) : a.dateKey < b.dateKey ? 1 : -1)).slice(0, JOURNAL_LIMIT);
  }

  /** Newest day first. */
  entries(): readonly JournalEntry[] {
    return this.#entries.map((e) => ({ ...e }));
  }

  summary(): JournalSummary {
    const cleared = this.#entries.filter((e) => e.score > 0);
    return {
      days: this.#entries.length,
      bestScore: this.#entries.reduce((m, e) => Math.max(m, e.score), 0),
      cleared: cleared.length,
      objectives: cleared.filter((e) => e.objective).length,
      contracts: cleared.filter((e) => e.contract === true).length,
    };
  }

  /** Count one finished attempt of a day. */
  record(entry: JournalEntry): void {
    // Written with the rules it is read with, or the next load would drop it silently.
    const clean = parseEntry({ ...entry, score: storableScore(entry.score), theme: entry.theme.slice(0, MAX_TEXT), attempts: 1 });
    if (clean === null) return;
    let read: { ok: true; raw: string | null } | { ok: false };
    try {
      read = { ok: true, raw: this.#storage?.getItem(KEY) ?? null };
    } catch {
      read = { ok: false };
    }
    // Start from the newest of memory and storage, so another tab's days are kept.
    const byId = fold([...this.#entries, ...(read.ok ? parse(read.raw) : [])]);
    const k = `${clean.dateKey}/${clean.id}`;
    const have = byId.get(k);
    byId.set(k, have ? { ...union(have, clean), attempts: Math.min(MAX_COUNT, have.attempts + 1) } : clean);
    this.#entries = this.#order([...byId.values()]);
    if (!read.ok) return;
    try {
      this.#storage?.setItem(KEY, JSON.stringify({ v: VERSION, entries: this.#entries }));
    } catch {
      // Storage full or blocked: the journal lives for this page only.
    }
  }
}
