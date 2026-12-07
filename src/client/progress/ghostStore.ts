import { GHOST_VERSION, parseGhostTrack, type GhostTrack } from '../../shared/game/ghost';
import { readStored, tryRead, writeStored, type StoragePort } from './history';

/** Where a ghost's voyage was played. A ghost from one kind of play is never shown in another. */
export type GhostMode = 'daily' | 'offline' | 'practice';

const KEY = 'ferry-tilt:ghosts';
const VISIBLE_KEY = 'ferry-tilt:ghost-visible';
/** Newest voyages kept. A week of dailies plus a few practice rivers. */
export const GHOST_STORE_LIMIT = 8;
/** The whole store, as written, never exceeds this many characters. */
const MAX_CHARS = 120_000;

type Entry = { mode: GhostMode; id: string; track: GhostTrack };

const isMode = (v: unknown): v is GhostMode => v === 'daily' || v === 'offline' || v === 'practice';
const field = (value: object, key: string): unknown => (Object.prototype.hasOwnProperty.call(value, key) ? Reflect.get(value, key) : undefined);

/** What a read of the store found: the valid entries, and whether the store is ours to replace. */
type Parsed = { entries: Entry[]; /** A store of a newer version must be kept as it is. */ future: boolean };
const NOTHING: Parsed = { entries: [], future: false };

/** Every entry that is exactly what `save` could have written (the rest is dropped). */
const parse = (raw: string | null): Parsed => {
  if (raw === null) return NOTHING;
  // The writer never writes more than MAX_CHARS, so a larger value is not ours,
  // unless it names a newer version in its first bytes (the writer puts `v` first): that one is kept.
  if (raw.length > MAX_CHARS) {
    const head = /^\s*\{\s*"v"\s*:\s*(\d{1,6})\b/.exec(raw.slice(0, 64));
    return head !== null && Number(head[1]) > GHOST_VERSION ? { entries: [], future: true } : NOTHING;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return NOTHING;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return NOTHING;
  const version = field(value, 'v');
  if (typeof version === 'number' && version > GHOST_VERSION) return { entries: [], future: true };
  const list = field(value, 'entries');
  if (version !== GHOST_VERSION || !Array.isArray(list)) return NOTHING;
  const out: Entry[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const mode = field(item, 'mode');
    const id = field(item, 'id');
    if (!isMode(mode) || typeof id !== 'string') continue;
    const track = parseGhostTrack(field(item, 'track'), id);
    if (track) out.push({ mode, id, track });
  }
  return { entries: out, future: false };
};

/**
 * Each voyage's best run on this device, as a track for the ghost ferry. It is
 * a personal best kept in this browser profile: it is not shared, not
 * synchronised and not a leaderboard. Stored data is untrusted: anything that
 * is not exactly a track this code could have written is dropped, a store that
 * refuses to be read is never written over, and when storage fails the ghost
 * still lives for this page.
 */
export class GhostStore {
  readonly #storage: StoragePort | null;
  /** Best tracks of this page, used when storage cannot hold them. */
  readonly #memory = new Map<string, GhostTrack>();
  #visible: boolean | null = null;

  constructor(storage: StoragePort | null) {
    this.#storage = storage;
  }

  #keyOf = (mode: GhostMode, id: string): string => `${mode}:${id}`;

  /** The best run kept for this voyage and mode, or null. */
  load(mode: GhostMode, id: string): GhostTrack | null {
    const stored = parse(readStored(this.#storage, KEY)).entries.find((e) => e.mode === mode && e.id === id)?.track ?? null;
    const mem = this.#memory.get(this.#keyOf(mode, id)) ?? null;
    if (stored && mem) return mem.score > stored.score ? mem : stored;
    return stored ?? mem;
  }

  /**
   * Keep `track` if it beats the run kept for the same voyage and mode.
   * Returns true only when it was written to storage.
   */
  save(mode: GhostMode, track: GhostTrack): boolean {
    const checked = parseGhostTrack(track, track.id);
    if (!checked) return false;
    const k = this.#keyOf(mode, checked.id);
    this.#flush(mode, checked.id);
    const have = this.load(mode, checked.id);
    if (have && have.score >= checked.score) return false;
    const result = this.#write(mode, checked);
    this.#memory.delete(k);
    if (result === 'failed') {
      // Storage could not take it: keep it for this page, a few at most.
      this.#memory.set(k, checked);
      for (const old of [...this.#memory.keys()].slice(0, -GHOST_STORE_LIMIT)) this.#memory.delete(old);
    }
    return result === 'written';
  }

  /** A best that only lives in memory (storage was refusing) is tried again when storage may have recovered. */
  #flush(mode: GhostMode, id: string): void {
    const k = this.#keyOf(mode, id);
    const mem = this.#memory.get(k);
    if (!mem) return;
    if (this.#write(mode, mem) !== 'failed') this.#memory.delete(k);
  }

  /**
   * Write `checked` as the best of its voyage and mode. `kept` means the store
   * already holds a run at least as good (found in the very read used to build
   * the write). `failed` means it could not be written (and nothing was changed).
   */
  #write(mode: GhostMode, checked: GhostTrack): 'written' | 'failed' | 'kept' {
    const read = tryRead(this.#storage, KEY);
    // A store that refused to be read holds something unknown: never write over it.
    if (!read.ok) return 'failed';
    const parsed = parse(read.raw);
    // A store of a newer version stays as it is; this page keeps its best in memory instead.
    if (parsed.future) return 'failed';
    const same = (e: Entry): boolean => e.mode === mode && e.id === checked.id;
    const existing = parsed.entries.find(same);
    if (existing && existing.track.score >= checked.score) return 'kept';
    let entries: Entry[] = [{ mode, id: checked.id, track: checked }, ...parsed.entries.filter((e) => !same(e))].slice(0, GHOST_STORE_LIMIT);
    let text = JSON.stringify({ v: GHOST_VERSION, entries });
    while (text.length > MAX_CHARS && entries.length > 1) {
      entries = entries.slice(0, -1);
      text = JSON.stringify({ v: GHOST_VERSION, entries });
    }
    if (text.length > MAX_CHARS) return 'failed';
    return writeStored(this.#storage, KEY, text) ? 'written' : 'failed';
  }

  /** Whether the ghost is drawn (on unless the player turned it off). */
  visible(): boolean {
    if (this.#visible !== null) return this.#visible;
    return readStored(this.#storage, VISIBLE_KEY) !== '0';
  }

  setVisible(on: boolean): void {
    this.#visible = on;
    writeStored(this.#storage, VISIBLE_KEY, on ? '1' : '0');
  }
}
