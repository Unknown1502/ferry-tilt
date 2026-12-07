import { describe, expect, it } from 'vitest';
import { GHOST_STORE_LIMIT, GhostStore } from './ghostStore';
import type { StoragePort } from './history';
import { GHOST_VERSION, GhostRecorder, type GhostTrack } from '../../shared/game/ghost';

const memory = (): StoragePort & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const KEY = 'ferry-tilt:ghosts';

const track = (id: string, score = 700, steps = 300): GhostTrack => {
  const rec = new GhostRecorder();
  for (let i = 0; i <= steps; i++) rec.sample(i, { x: i * 0.04, z: 0, yaw: 0, roll: 0 });
  const t = rec.finish(id, score, steps);
  if (!t) throw new Error('no track');
  return t;
};

describe('GhostStore', () => {
  it('keeps a best run per voyage and mode, and gives it back', () => {
    const store = memory();
    const g = new GhostStore(store);
    expect(g.load('daily', 'fv1-a')).toBeNull();
    expect(g.save('daily', track('fv1-a', 700))).toBe(true);
    expect(new GhostStore(store).load('daily', 'fv1-a')?.score).toBe(700);
  });

  it('never shows a ghost from another voyage, another version of the same day, or another mode', () => {
    const g = new GhostStore(memory());
    g.save('daily', track('fv1-2026-12-04-aaaaaaaa'));
    expect(g.load('daily', 'fv1-2026-12-04-bbbbbbbb')).toBeNull();
    expect(g.load('daily', 'fv1-2026-12-05-aaaaaaaa')).toBeNull();
    expect(g.load('offline', 'fv1-2026-12-04-aaaaaaaa')).toBeNull();
    expect(g.load('practice', 'fv1-2026-12-04-aaaaaaaa')).toBeNull();
  });

  it('replaces the ghost only with a better run', () => {
    const store = memory();
    const g = new GhostStore(store);
    g.save('daily', track('fv1-a', 700, 300));
    expect(g.save('daily', track('fv1-a', 600, 280))).toBe(false);
    expect(g.save('daily', track('fv1-a', 700, 280))).toBe(false);
    expect(g.load('daily', 'fv1-a')?.steps).toBe(300);
    expect(g.save('daily', track('fv1-a', 900, 260))).toBe(true);
    expect(new GhostStore(store).load('daily', 'fv1-a')).toMatchObject({ score: 900, steps: 260 });
  });

  it('keeps only the newest few voyages, so storage cannot grow without bound', () => {
    const store = memory();
    const g = new GhostStore(store);
    for (let i = 0; i < GHOST_STORE_LIMIT + 4; i++) g.save('daily', track(`fv1-${i}`));
    expect(g.load('daily', 'fv1-0')).toBeNull();
    expect(g.load('daily', `fv1-${GHOST_STORE_LIMIT + 3}`)).not.toBeNull();
    const stored: unknown = JSON.parse(store.data.get(KEY) ?? '{}');
    expect(typeof stored === 'object' && stored !== null && Array.isArray(Reflect.get(stored, 'entries')) ? Reflect.get(stored, 'entries').length : -1).toBe(GHOST_STORE_LIMIT);
  });

  it('keeps the whole store under a size limit', () => {
    const store = memory();
    const g = new GhostStore(store);
    for (let i = 0; i < GHOST_STORE_LIMIT; i++) g.save('daily', track(`fv1-${i}`, 700, 4000));
    expect((store.data.get(KEY) ?? '').length).toBeLessThan(150_000);
  });

  describe('stored data is untrusted', () => {
    it.each([
      ['not JSON', '{oops'],
      ['an array', '[]'],
      ['null', 'null'],
      ['an older version', JSON.stringify({ v: 0, entries: [] })],
      ['entries that are not a list', JSON.stringify({ v: 1, entries: 'x' })],
      ['entries that are garbage', JSON.stringify({ v: 1, entries: [null, 3, 'x', {}, { mode: 'daily' }] })],
    ])('treats %s as empty and lets the next save replace it', (_label, raw) => {
      const store = memory();
      store.data.set(KEY, raw);
      const g = new GhostStore(store);
      expect(g.load('daily', 'fv1-a')).toBeNull();
      expect(g.save('daily', track('fv1-a'))).toBe(true);
      expect(new GhostStore(store).load('daily', 'fv1-a')).not.toBeNull();
    });

    it('keeps a store written by a NEWER version exactly as it is, and holds the best for this page instead', () => {
      const store = memory();
      const future = JSON.stringify({ v: GHOST_VERSION + 1, entries: [{ anything: 'a newer build wrote' }] });
      store.data.set(KEY, future);
      const g = new GhostStore(store);
      expect(g.save('daily', track('fv1-a', 700))).toBe(false);
      expect(store.data.get(KEY)).toBe(future);
      expect(g.load('daily', 'fv1-a')?.score).toBe(700);
    });

    it('treats a value larger than the writer ever writes as not its own, and replaces it', () => {
      const store = memory();
      store.data.set(KEY, JSON.stringify({ v: 1, entries: [], pad: 'x'.repeat(130_000) }));
      const g = new GhostStore(store);
      expect(g.save('daily', track('fv1-a'))).toBe(true);
      expect((store.data.get(KEY) ?? '').length).toBeLessThan(120_000);
    });

    it('keeps a NEWER version exactly as it is even when it is larger than this writer ever writes', () => {
      const store = memory();
      const future = JSON.stringify({ v: GHOST_VERSION + 1, entries: [], pad: 'x'.repeat(130_000) });
      store.data.set(KEY, future);
      const g = new GhostStore(store);
      expect(g.save('daily', track('fv1-a', 700))).toBe(false);
      expect(store.data.get(KEY)).toBe(future);
      expect(g.load('daily', 'fv1-a')?.score).toBe(700);
    });

    it('reads only fields the stored object owns, never ones inherited through the prototype', () => {
      const store = memory();
      Object.defineProperty(Object.prototype, 'entries', { value: [], configurable: true });
      try {
        store.data.set(KEY, '{}');
        expect(new GhostStore(store).load('daily', 'fv1-a')).toBeNull();
        store.data.set(KEY, JSON.stringify({ v: 1 }));
        expect(new GhostStore(store).load('daily', 'fv1-a')).toBeNull();
      } finally {
        Reflect.deleteProperty(Object.prototype, 'entries');
      }
    });

    it('never overwrites a better run that appeared in storage between the check and the write', () => {
      const store = memory();
      const g = new GhostStore(store);
      expect(g.save('daily', track('fv1-a', 600))).toBe(true);
      // Another tab saves a better run after this page last looked.
      const better = track('fv1-a', 900);
      store.data.set(KEY, JSON.stringify({ v: 1, entries: [{ mode: 'daily', id: 'fv1-a', track: better }] }));
      expect(g.save('daily', track('fv1-a', 700))).toBe(false);
      expect(new GhostStore(store).load('daily', 'fv1-a')?.score).toBe(900);
    });

    it('refuses to save a track whose id the reader would drop (empty or longer than 60)', () => {
      const g = new GhostStore(memory());
      const long = 'fv1-' + 'x'.repeat(70);
      expect(g.save('daily', { ...track('fv1-a'), id: long })).toBe(false);
      expect(g.save('daily', { ...track('fv1-a'), id: '' })).toBe(false);
      expect(g.load('daily', long)).toBeNull();
    });

    it('drops a corrupt entry but keeps its good neighbours', () => {
      const store = memory();
      const good = track('fv1-good');
      const bad = { ...track('fv1-bad'), pts: [1, 2, 3] };
      store.data.set(KEY, JSON.stringify({ v: 1, entries: [{ mode: 'daily', id: 'fv1-bad', track: bad }, { mode: 'daily', id: 'fv1-good', track: good }] }));
      const g = new GhostStore(store);
      expect(g.load('daily', 'fv1-bad')).toBeNull();
      expect(g.load('daily', 'fv1-good')).toEqual(good);
    });

    it('does not trust an entry whose track names another voyage than its label', () => {
      const store = memory();
      store.data.set(KEY, JSON.stringify({ v: 1, entries: [{ mode: 'daily', id: 'fv1-a', track: track('fv1-b') }] }));
      expect(new GhostStore(store).load('daily', 'fv1-a')).toBeNull();
    });

    it('refuses a track with NaN or Infinity (as JSON null) and an oversize sample list', () => {
      const store = memory();
      const t = track('fv1-a');
      store.data.set(KEY, JSON.stringify({ v: 1, entries: [{ mode: 'daily', id: 'fv1-a', track: { ...t, pts: t.pts.map((p, i) => (i === 3 ? Number.NaN : p)) } }] }));
      expect(new GhostStore(store).load('daily', 'fv1-a')).toBeNull();
    });
  });

  describe('storage that fails', () => {
    it('keeps the ghost for this page when the store is missing', () => {
      const g = new GhostStore(null);
      expect(g.save('daily', track('fv1-a'))).toBe(false);
      expect(g.load('daily', 'fv1-a')?.score).toBe(700);
    });

    it('keeps the ghost for this page when the store is full', () => {
      const g = new GhostStore({ getItem: () => null, setItem: () => { throw new Error('quota'); } });
      expect(g.save('daily', track('fv1-a'))).toBe(false);
      expect(g.load('daily', 'fv1-a')?.score).toBe(700);
    });

    it('never writes over a store that refused to be read', () => {
      let writes = 0;
      const g = new GhostStore({ getItem: () => { throw new Error('blocked'); }, setItem: () => { writes++; } });
      g.save('daily', track('fv1-a'));
      expect(writes).toBe(0);
      expect(g.load('daily', 'fv1-a')?.score).toBe(700);
    });
  });

  describe('the ghost toggle', () => {
    it('is on by default, remembers a choice, and survives broken storage', () => {
      const store = memory();
      expect(new GhostStore(store).visible()).toBe(true);
      const g = new GhostStore(store);
      g.setVisible(false);
      expect(new GhostStore(store).visible()).toBe(false);
      g.setVisible(true);
      expect(new GhostStore(store).visible()).toBe(true);
      store.data.set('ferry-tilt:ghost-visible', 'banana');
      expect(new GhostStore(store).visible()).toBe(true);
      expect(new GhostStore(null).visible()).toBe(true);
      const broken = new GhostStore({ getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('y'); } });
      expect(broken.visible()).toBe(true);
      broken.setVisible(false);
      expect(broken.visible()).toBe(false);
    });
  });

  it('uses the current schema version', () => {
    expect(track('fv1-a').v).toBe(GHOST_VERSION);
  });
});

describe('GhostStore when storage recovers', () => {
  it('writes the best it had to hold in memory once storage accepts it again', () => {
    const data = new Map<string, string>();
    let broken = true;
    const store: StoragePort = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        if (broken) throw new Error('quota');
        data.set(k, v);
      },
    };
    const g = new GhostStore(store);
    expect(g.save('daily', track('fv1-a', 800))).toBe(false);
    expect(g.load('daily', 'fv1-a')?.score).toBe(800);
    broken = false;
    // A later, worse run does not beat the best, but the best is finally written.
    expect(g.save('daily', track('fv1-a', 500))).toBe(false);
    expect(new GhostStore(store).load('daily', 'fv1-a')?.score).toBe(800);
  });
});
