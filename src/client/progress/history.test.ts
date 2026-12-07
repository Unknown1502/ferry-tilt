import { describe, expect, it } from 'vitest';
import { dayStatus, MAX_COUNT, RunHistory, type DayRecord, type StoragePort } from './history';

const memory = (): StoragePort & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

const win = (score: number, stars: 0 | 1 | 2 | 3) => ({ score, stars, holdPoints: 0, loadPoints: 0 });
const loss = win(0, 0);
const EMPTY: DayRecord = { attempts: 0, wins: 0, bestScore: 0, bestStars: 0 };
const DEC2 = { dateKey: '2026-12-02', id: 'ft2-2026-12-02' };
const DEC3 = { dateKey: '2026-12-03', id: 'ft2-2026-12-03' };
const DEC4 = { dateKey: '2026-12-04', id: 'ft2-2026-12-04' };
const DEC5 = { dateKey: '2026-12-05', id: 'ft2-2026-12-05' };

describe('RunHistory: daily records by challenge id', () => {
  it('saves a day against its challenge id and reads it back', () => {
    const store = memory();
    RunHistory.daily(DEC4, store).finish(win(700, 2));
    expect(RunHistory.daily(DEC4, store).record).toEqual({ attempts: 1, wins: 1, bestScore: 700, bestStars: 2 });
    expect(JSON.parse(store.data.get('ferry-tilt:today') ?? '{}')).toMatchObject({ id: DEC4.id, dateKey: DEC4.dateKey });
  });

  it('starts fresh when the same day has a new challenge (a new generator version)', () => {
    const store = memory();
    RunHistory.daily(DEC4, store).finish(win(700, 2));
    expect(RunHistory.daily({ dateKey: DEC4.dateKey, id: 'ft3-2026-12-04' }, store).record).toEqual(EMPTY);
  });

  it('ignores a record saved before challenges had ids (it was a different puzzle)', () => {
    const store = memory();
    store.data.set('ferry-tilt:today', JSON.stringify({ dateKey: '2026-12-04', attempts: 3, wins: 1, bestScore: 640, bestStars: 1 }));
    expect(RunHistory.daily(DEC4, store).record).toEqual(EMPTY);
  });

  it("keeps yesterday's result after today's first run takes the daily slot", () => {
    const store = memory();
    RunHistory.daily(DEC3, store).finish(win(700, 2));
    // Before today's first run, yesterday's record is still in the daily slot.
    expect(RunHistory.previous(store, DEC3)).toEqual({ attempts: 1, wins: 1, bestScore: 700, bestStars: 2 });
    RunHistory.daily(DEC4, store).finish(loss);
    RunHistory.daily(DEC4, store).finish(win(820, 3));
    expect(RunHistory.previous(store, DEC3)).toEqual({ attempts: 1, wins: 1, bestScore: 700, bestStars: 2 });
    expect(RunHistory.daily(DEC4, store).record).toEqual({ attempts: 2, wins: 1, bestScore: 820, bestStars: 3 });
  });

  it('moves each day aside in turn, so the next day sees the day before it', () => {
    const store = memory();
    RunHistory.daily(DEC3, store).finish(win(700, 2));
    RunHistory.daily(DEC4, store).finish(win(820, 3));
    RunHistory.daily(DEC5, store).finish(loss);
    expect(RunHistory.previous(store, DEC4)?.bestScore).toBe(820);
    expect(RunHistory.previous(store, DEC3)).toBeNull();
  });

  it('reports no previous result for a day that was never played, or one from another version', () => {
    const store = memory();
    RunHistory.daily(DEC2, store).finish(win(700, 2));
    RunHistory.daily(DEC4, store).finish(win(820, 3));
    expect(RunHistory.previous(store, DEC3)).toBeNull();
    expect(RunHistory.previous(store, { dateKey: DEC2.dateKey, id: 'ft3-2026-12-02' })).toBeNull();
  });

  it('ignores a corrupt or contradictory previous-day record', () => {
    for (const bad of ['{', 'null', JSON.stringify({ ...DEC3, attempts: 1, wins: 2, bestScore: 700, bestStars: 2 })]) {
      const store = memory();
      store.data.set('ferry-tilt:previous', bad);
      expect(RunHistory.previous(store, DEC3)).toBeNull();
    }
  });
});

describe('RunHistory: practice records', () => {
  it('keeps practice apart from the daily record', () => {
    const store = memory();
    RunHistory.practice('p2-calm', store).finish(win(900, 3));
    expect(RunHistory.daily(DEC4, store).record).toEqual(EMPTY);
    expect(RunHistory.practice('p2-calm', store).record).toEqual({ attempts: 1, wins: 1, bestScore: 900, bestStars: 3 });
  });

  it('keeps each practice set separate, and does not reset them at midnight', () => {
    const store = memory();
    RunHistory.practice('p2-calm', store).finish(win(900, 3));
    RunHistory.practice('p2-waves', store).finish(loss);
    expect(RunHistory.practice('p2-waves', store).record).toEqual({ attempts: 1, wins: 0, bestScore: 0, bestStars: 0 });
    RunHistory.daily(DEC5, store).finish(win(400, 1));
    expect(RunHistory.practice('p2-calm', store).record.bestScore).toBe(900);
  });

  it('keeps an unofficial offline day out of the daily record, in one slot that each offline day replaces', () => {
    const store = memory();
    RunHistory.offline(DEC4, store).finish(win(820, 3));
    expect(RunHistory.daily(DEC4, store).record).toEqual(EMPTY);
    expect(RunHistory.previous(store, DEC4)).toBeNull();
    expect(RunHistory.offline(DEC4, store).record.bestScore).toBe(820);
    RunHistory.offline(DEC5, store).finish(loss);
    expect(RunHistory.offline(DEC5, store).record.attempts).toBe(1);
    expect([...store.data.keys()].filter((k) => k.includes('offline'))).toHaveLength(1);
  });

  it('never lets a daily run touch practice records', () => {
    const store = memory();
    RunHistory.daily(DEC4, store).finish(win(820, 3));
    expect(RunHistory.practice('p2-calm', store).record).toEqual(EMPTY);
  });
});

describe('dayStatus', () => {
  it('is new before a run, attempted after a loss, and cleared after a win', () => {
    expect(dayStatus(EMPTY)).toBe('new');
    expect(dayStatus({ attempts: 2, wins: 0, bestScore: 0, bestStars: 0 })).toBe('attempted');
    expect(dayStatus({ attempts: 3, wins: 1, bestScore: 640, bestStars: 1 })).toBe('cleared');
  });
});

describe('RunHistory', () => {
  it('starts empty for a new day', () => {
    expect(new RunHistory('2026-12-03', memory()).record).toEqual({ attempts: 0, wins: 0, bestScore: 0, bestStars: 0 });
  });

  it('counts every finished run and keeps the best score with its stars', () => {
    const h = new RunHistory('2026-12-03', memory());
    expect(h.finish(loss)).toEqual({ record: { attempts: 1, wins: 0, bestScore: 0, bestStars: 0 }, newBest: false });
    expect(h.finish(win(640, 1)).newBest).toBe(true);
    expect(h.finish(win(500, 2)).newBest).toBe(false);
    const last = h.finish(win(910, 3));
    expect(last).toEqual({ record: { attempts: 4, wins: 3, bestScore: 910, bestStars: 3 }, newBest: true });
  });

  it('remembers the day across page loads when storage works', () => {
    const store = memory();
    new RunHistory('2026-12-03', store).finish(win(700, 2));
    expect(new RunHistory('2026-12-03', store).record).toEqual({ attempts: 1, wins: 1, bestScore: 700, bestStars: 2 });
  });

  it('starts over on a new day', () => {
    const store = memory();
    new RunHistory('2026-12-03', store).finish(win(700, 2));
    expect(new RunHistory('2026-12-04', store).record.attempts).toBe(0);
  });

  it('ignores stored data that is corrupt or the wrong shape', () => {
    for (const bad of ['{', 'null', '[]', '{"dateKey":"2026-12-03","attempts":"9"}', '{"dateKey":"2026-12-03","attempts":-1,"wins":0,"bestScore":0,"bestStars":0}', '{"dateKey":"2026-12-03","attempts":1,"wins":0,"bestScore":5000,"bestStars":0}', '{"dateKey":"2026-12-03","attempts":1,"wins":0,"bestScore":0,"bestStars":7}']) {
      const store = memory();
      store.data.set('ferry-tilt:today', bad);
      expect(new RunHistory('2026-12-03', store).record.attempts).toBe(0);
    }
  });

  it('ignores stored records whose fields contradict each other or exceed the counter cap', () => {
    const rec = (attempts: number, wins: number, bestScore: number, bestStars: number) =>
      JSON.stringify({ dateKey: '2026-12-03', attempts, wins, bestScore, bestStars });
    for (const bad of [
      rec(3, 0, 900, 3), // a best score with no win
      rec(3, 2, 0, 0), // wins but no best score
      rec(3, 1, 0, 2), // stars without a score
      rec(MAX_COUNT + 1, 0, 0, 0),
    ]) {
      const store = memory();
      store.data.set('ferry-tilt:today', bad);
      expect(new RunHistory('2026-12-03', store).record).toEqual({ attempts: 0, wins: 0, bestScore: 0, bestStars: 0 });
    }
  });

  it('stops counting at the cap instead of growing without bound', () => {
    const store = memory();
    store.data.set('ferry-tilt:today', JSON.stringify({ dateKey: '2026-12-03', attempts: MAX_COUNT, wins: MAX_COUNT, bestScore: 900, bestStars: 3 }));
    const h = new RunHistory('2026-12-03', store);
    expect(h.finish(win(950, 3)).record).toEqual({ attempts: MAX_COUNT, wins: MAX_COUNT, bestScore: 950, bestStars: 3 });
    expect(new RunHistory('2026-12-03', store).record.attempts).toBe(MAX_COUNT);
  });

  it('keeps runs finished in another tab instead of overwriting them', () => {
    const store = memory();
    const a = new RunHistory('2026-12-03', store);
    const b = new RunHistory('2026-12-03', store);
    a.finish(win(700, 2));
    expect(b.finish(loss)).toEqual({ record: { attempts: 2, wins: 1, bestScore: 700, bestStars: 2 }, newBest: false });
    expect(a.finish(loss).record).toEqual({ attempts: 3, wins: 1, bestScore: 700, bestStars: 2 });
    expect(new RunHistory('2026-12-03', store).record.attempts).toBe(3);
  });

  it('never overwrites a later day saved by another tab (a page left open past midnight UTC)', () => {
    const store = memory();
    const yesterday = new RunHistory('2026-12-03', store);
    new RunHistory('2026-12-04', store).finish(win(880, 3));
    const today = store.data.get('ferry-tilt:today');
    expect(yesterday.finish(win(500, 1)).record).toEqual({ attempts: 1, wins: 1, bestScore: 500, bestStars: 1 });
    expect(store.data.get('ferry-tilt:today')).toBe(today);
    expect(new RunHistory('2026-12-04', store).record).toEqual({ attempts: 1, wins: 1, bestScore: 880, bestStars: 3 });
  });

  it('keeps daily, previous-day and practice records working when storage is missing or throws', () => {
    const throwing: StoragePort = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    for (const store of [null, throwing]) {
      const h = RunHistory.daily(DEC4, store);
      h.finish(win(300, 1));
      expect(h.finish(win(800, 3)).record.bestScore).toBe(800);
      expect(RunHistory.previous(store, DEC3)).toBeNull();
      expect(RunHistory.practice('p2-calm', store).finish(win(500, 2)).newBest).toBe(true);
    }
  });

  it('keeps working in memory when storage is missing or throws (sandboxed iframe)', () => {
    const throwing: StoragePort = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    for (const store of [null, throwing]) {
      const h = new RunHistory('2026-12-03', store);
      h.finish(win(300, 1));
      expect(h.finish(win(800, 3))).toEqual({ record: { attempts: 2, wins: 2, bestScore: 800, bestStars: 3 }, newBest: true });
    }
  });
});

describe('RunHistory: stored data that is rejected can never block a save (audit aud_EnztT8lADU)', () => {
  const VALID_PAST = JSON.stringify({ dateKey: '2026-12-03', id: DEC3.id, attempts: 1, wins: 1, bestScore: 700, bestStars: 2 });

  it.each([
    ['a non-date key', JSON.stringify({ dateKey: 'z' })],
    ['a far-future key on an incomplete record', JSON.stringify({ dateKey: '9999-01-01' })],
    [
      'a far-future key with impossible counters',
      JSON.stringify({ dateKey: '2099-01-01', id: 'x', attempts: 1, wins: 5, bestScore: 0, bestStars: 0 }),
    ],
    [
      'a well-formed record whose key is not a calendar date',
      JSON.stringify({ dateKey: 'zzzz', id: 'zzzz', attempts: 1, wins: 0, bestScore: 0, bestStars: 0 }),
    ],
  ])('replaces a daily record with %s by the new result', (_label, raw) => {
    const store = memory();
    store.data.set('ferry-tilt:today', raw);
    RunHistory.daily(DEC4, store).finish(win(700, 2));
    expect(RunHistory.daily(DEC4, store).record).toEqual({ attempts: 1, wins: 1, bestScore: 700, bestStars: 2 });
  });

  it('replaces a rejected practice or offline record by the new result', () => {
    const store = memory();
    const bad = JSON.stringify({ dateKey: 'z' });
    store.data.set('ferry-tilt:practice:p2-calm', bad);
    store.data.set('ferry-tilt:offline', bad);
    RunHistory.practice('p2-calm', store).finish(win(500, 1));
    RunHistory.offline(DEC4, store).finish(win(600, 2));
    expect(RunHistory.practice('p2-calm', store).record.bestScore).toBe(500);
    expect(RunHistory.offline(DEC4, store).record.bestScore).toBe(600);
  });

  it('reads a failed read as unknown, not as empty: it keeps the result in memory and writes nothing', () => {
    const writes: string[] = [];
    const flaky: StoragePort = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: (k) => void writes.push(k),
    };
    const h = RunHistory.daily(DEC4, flaky);
    expect(h.finish(win(700, 2)).record).toEqual({ attempts: 1, wins: 1, bestScore: 700, bestStars: 2 });
    expect(writes).toEqual([]);
  });

  it("keeps the previous day's only copy when it cannot be archived", () => {
    const data = new Map<string, string>([['ferry-tilt:today', VALID_PAST]]);
    const noArchive: StoragePort = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        if (k === 'ferry-tilt:previous') throw new Error('QuotaExceededError');
        data.set(k, v);
      },
    };
    const h = RunHistory.daily(DEC4, noArchive);
    expect(h.finish(win(800, 3)).record).toEqual({ attempts: 1, wins: 1, bestScore: 800, bestStars: 3 });
    expect(data.get('ferry-tilt:today')).toBe(VALID_PAST);
  });

  it('still protects a valid record dated later than this page (a newer tab owns the slot)', () => {
    const store = memory();
    RunHistory.daily(DEC5, store).finish(win(900, 3));
    const kept = store.data.get('ferry-tilt:today');
    RunHistory.daily(DEC4, store).finish(win(500, 1));
    expect(store.data.get('ferry-tilt:today')).toBe(kept);
  });

  it('writes only scores the reader will accept: whole numbers from 0 to 1000', () => {
    const store = memory();
    const h = RunHistory.daily(DEC4, store);
    expect(h.finish(win(5000, 3)).record.bestScore).toBe(1000);
    expect(RunHistory.daily(DEC4, store).record).toEqual({ attempts: 1, wins: 1, bestScore: 1000, bestStars: 3 });
    expect(h.finish(win(Number.NaN, 0)).record).toEqual({ attempts: 2, wins: 1, bestScore: 1000, bestStars: 3 });
    expect(h.finish(win(-40, 0)).record.attempts).toBe(3);
    expect(RunHistory.daily(DEC4, store).record.attempts).toBe(3);
  });
});

describe('RunHistory: voyage records', () => {
  const V4 = { dateKey: '2026-12-04', id: 'fv1-2026-12-04' };
  const V5 = { dateKey: '2026-12-05', id: 'fv1-2026-12-05' };
  const voyageWin = (score: number, stars: 0 | 1 | 2 | 3) => ({ score, stars });

  it('keeps the daily voyage apart from the classic daily challenge, in storage and in memory', () => {
    const store = memory();
    RunHistory.daily(DEC4, store).finish(win(500, 1));
    RunHistory.voyageDaily(V4, store).finish(voyageWin(900, 3));
    expect(RunHistory.daily(DEC4, store).record.bestScore).toBe(500);
    expect(RunHistory.voyageDaily(V4, store).record.bestScore).toBe(900);
    expect(store.data.has('ferry-tilt:voyage:today')).toBe(true);
  });

  it('moves a replaced voyage day to its own previous slot, never the classic one', () => {
    const store = memory();
    RunHistory.daily(DEC3, store).finish(win(640, 1));
    RunHistory.voyageDaily({ dateKey: '2026-12-03', id: 'fv1-2026-12-03' }, store).finish(voyageWin(700, 2));
    RunHistory.voyageDaily(V4, store).finish(voyageWin(800, 3));
    expect(RunHistory.voyagePrevious(store, { dateKey: '2026-12-03', id: 'fv1-2026-12-03' })?.bestScore).toBe(700);
    expect(RunHistory.previous(store, DEC3)?.bestScore).toBe(640);
    expect(store.data.has('ferry-tilt:previous')).toBe(false);
  });

  it('never loses the best score: a worse run, a loss or a refused read keeps it', () => {
    const store = memory();
    RunHistory.voyageDaily(V4, store).finish(voyageWin(900, 3));
    const h = RunHistory.voyageDaily(V4, store);
    h.finish(voyageWin(300, 1));
    expect(h.finish(voyageWin(0, 0)).record).toEqual({ attempts: 3, wins: 2, bestScore: 900, bestStars: 3 });
    const refusing: StoragePort = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(RunHistory.voyageDaily(V4, refusing).finish(voyageWin(100, 1)).record.bestScore).toBe(100);
  });

  it('does not overwrite a later day saved by another tab when this page is left open past midnight', () => {
    const store = memory();
    RunHistory.voyageDaily(V5, store).finish(voyageWin(650, 2));
    RunHistory.voyageDaily(V4, store).finish(voyageWin(990, 3));
    expect(RunHistory.voyageDaily(V5, store).record.bestScore).toBe(650);
  });

  it('starts a fresh record when the same day has a different river (the id names the river)', () => {
    const store = memory();
    RunHistory.voyageDaily(V4, store).finish(voyageWin(900, 3));
    expect(RunHistory.voyageDaily({ dateKey: V4.dateKey, id: 'fv1-2026-12-04-0badf00d' }, store).record).toEqual(EMPTY);
    expect(RunHistory.voyageDaily(V4, store).record.bestScore).toBe(900);
  });

  it('keeps practice voyages and offline voyage days out of the daily slot', () => {
    const store = memory();
    RunHistory.voyagePractice('pv1-calm-river', store).finish(voyageWin(950, 3));
    RunHistory.voyageOffline(V4, store).finish(voyageWin(800, 3));
    expect(RunHistory.voyageDaily(V4, store).record).toEqual(EMPTY);
    expect(RunHistory.voyagePractice('pv1-calm-river', store).record.bestScore).toBe(950);
  });
});
