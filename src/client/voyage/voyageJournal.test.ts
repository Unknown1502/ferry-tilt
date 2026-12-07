import { describe, expect, it } from 'vitest';
import { JOURNAL_LIMIT, VoyageJournal, journalEntryFor, type JournalEntry } from './voyageJournal';
import type { StoragePort } from '../progress/history';

const memory = (): StoragePort & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const entry = (dateKey: string, score: number, patch: Partial<JournalEntry> = {}): JournalEntry => ({
  dateKey,
  id: `fv1-${dateKey}`,
  theme: 'Cargo Rush',
  score,
  stars: score >= 820 ? 3 : score >= 600 ? 2 : score > 0 ? 1 : 0,
  objective: true,
  attempts: 1,
  ...patch,
});

describe('VoyageJournal', () => {
  it('keeps a personal history of days sailed, newest first', () => {
    const store = memory();
    const j = new VoyageJournal(store);
    j.record(entry('2026-12-04', 700));
    j.record(entry('2026-12-05', 850));
    expect(j.entries().map((e) => e.dateKey)).toEqual(['2026-12-05', '2026-12-04']);
    expect(new VoyageJournal(store).entries()).toHaveLength(2);
  });

  it('keeps the best result for a day and counts every attempt', () => {
    const j = new VoyageJournal(memory());
    j.record(entry('2026-12-04', 700));
    j.record(entry('2026-12-04', 500));
    j.record(entry('2026-12-04', 900));
    const [e] = j.entries();
    expect(e).toMatchObject({ dateKey: '2026-12-04', score: 900, attempts: 3 });
  });

  it('is not punished by missing days: skipping a day changes nothing, and there is no streak to lose', () => {
    const j = new VoyageJournal(memory());
    j.record(entry('2026-12-01', 800));
    j.record(entry('2026-12-09', 600));
    expect(j.entries()).toHaveLength(2);
    expect(j.summary()).toEqual({ days: 2, bestScore: 800, cleared: 2, objectives: 2, contracts: 0 });
    expect('streak' in j.summary()).toBe(false);
  });

  it('keeps the newest entries when the journal is full', () => {
    const j = new VoyageJournal(memory());
    for (let i = 0; i < JOURNAL_LIMIT + 5; i++) j.record(entry(`2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, 500));
    expect(j.entries()).toHaveLength(JOURNAL_LIMIT);
  });

  it('survives storage that is missing, full or refusing to read', () => {
    const j = new VoyageJournal(null);
    j.record(entry('2026-12-04', 700));
    expect(j.entries()).toHaveLength(1);
    const refusing: StoragePort = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    const k = new VoyageJournal(refusing);
    k.record(entry('2026-12-04', 700));
    expect(k.entries()).toHaveLength(1);
  });

  it('ignores stored data that is malformed, tampered with or from the future, and never lets it block a save', () => {
    for (const raw of ['nope', '{}', '[1,2]', JSON.stringify({ v: 99, entries: [] }), JSON.stringify({ v: 1, entries: 'x' })]) {
      const store = memory();
      store.data.set('ferry-tilt:journal', raw);
      const j = new VoyageJournal(store);
      expect(j.entries()).toEqual([]);
      j.record(entry('2026-12-04', 700));
      expect(JSON.parse(store.data.get('ferry-tilt:journal') ?? '{}')).toMatchObject({ v: 1 });
    }
  });

  it('drops individual bad entries but keeps the good ones', () => {
    const store = memory();
    store.data.set(
      'ferry-tilt:journal',
      JSON.stringify({
        v: 1,
        entries: [entry('2026-12-04', 700), { dateKey: 'x' }, { ...entry('2026-12-05', 5000) }, { ...entry('2026-12-06', 700), stars: 9 }, null],
      })
    );
    expect(new VoyageJournal(store).entries().map((e) => e.dateKey)).toEqual(['2026-12-04']);
  });

  it('never stores a score outside 0..1000', () => {
    const j = new VoyageJournal(memory());
    j.record(entry('2026-12-04', 99_999));
    expect(j.entries()[0]?.score).toBe(1000);
    j.record(entry('2026-12-05', Number.NaN));
    expect(j.entries().find((e) => e.dateKey === '2026-12-05')?.score).toBe(0);
  });

  it('counts a day once even when stored data repeats it, so duplicates cannot inflate the journal or push real days out', () => {
    const store = memory();
    const dup = [entry('2026-12-04', 700), entry('2026-12-04', 900, { attempts: 3 }), entry('2026-12-04', 400, { objective: false })];
    const other = Array.from({ length: JOURNAL_LIMIT - 1 }, (_, i) => entry(`2026-10-${String((i % 28) + 1).padStart(2, '0')}`, 500, { id: `fv1-x${i}` }));
    store.data.set('ferry-tilt:journal', JSON.stringify({ v: 1, entries: [...dup, ...other] }));
    const j = new VoyageJournal(store);
    const day = j.entries().filter((e) => e.dateKey === '2026-12-04');
    expect(day).toHaveLength(1);
    expect(day[0]).toMatchObject({ score: 900, attempts: 3, objective: true });
    expect(j.entries()).toHaveLength(JOURNAL_LIMIT);
    expect(j.summary().days).toBe(JOURNAL_LIMIT);
  });

  it('writes only what it would read back: a long theme is shortened, an impossible entry is refused', () => {
    const store = memory();
    const j = new VoyageJournal(store);
    j.record(entry('2026-12-04', 700, { theme: 'A very long theme name that no generator would ever make' }));
    j.record(entry('not-a-date', 700));
    j.record(entry('2026-12-06', 700, { id: '' }));
    expect(j.entries().map((e) => e.dateKey)).toEqual(['2026-12-04']);
    // A fresh load (what the next visit sees) keeps the day the page showed.
    const again = new VoyageJournal(store).entries();
    expect(again).toHaveLength(1);
    expect(again[0]?.theme.length).toBeLessThanOrEqual(40);
  });

  it('credits the objective only to a run that scored: a lost run never marks the objective met', () => {
    const lost = journalEntryFor({ dateKey: '2026-12-04', id: 'fv1-2026-12-04-00000000', theme: 'Cargo Rush', score: 0, stars: 0, objectiveMet: true });
    expect(lost.objective).toBe(false);
    const won = journalEntryFor({ dateKey: '2026-12-04', id: 'fv1-2026-12-04-00000000', theme: 'Cargo Rush', score: 700, stars: 2, objectiveMet: true });
    expect(won).toMatchObject({ objective: true, attempts: 1 });
    const missed = journalEntryFor({ dateKey: '2026-12-04', id: 'x', theme: 't', score: 700, stars: 2, objectiveMet: false });
    expect(missed.objective).toBe(false);
    // The day shows the objective only if a scoring run met it.
    const j = new VoyageJournal(memory());
    j.record(lost);
    j.record(journalEntryFor({ dateKey: '2026-12-04', id: lost.id, theme: 'Cargo Rush', score: 650, stars: 2, objectiveMet: false }));
    expect(j.entries()[0]?.objective).toBe(false);
    expect(j.summary().objectives).toBe(0);
  });

  it('keeps the days another tab saved while this page was open', () => {
    const store = memory();
    const a = new VoyageJournal(store);
    const b = new VoyageJournal(store);
    a.record(entry('2026-12-04', 700));
    b.record(entry('2026-12-05', 850));
    expect(b.entries().map((e) => e.dateKey)).toEqual(['2026-12-05', '2026-12-04']);
    expect(new VoyageJournal(store).entries()).toHaveLength(2);
  });

  it('keeps a changed version of the same day apart from the old one', () => {
    const j = new VoyageJournal(memory());
    j.record(entry('2026-12-04', 700));
    j.record(entry('2026-12-04', 400, { id: 'fv2-2026-12-04' }));
    expect(j.entries()).toHaveLength(2);
  });
});

describe("the journal and the Captain's Contract", () => {
  it('records whether a delivered run met the contract, beside the objective', () => {
    const j = new VoyageJournal(memory());
    j.record(entry('2026-12-04', 800, { contract: true }));
    expect(j.entries()[0]).toMatchObject({ objective: true, contract: true });
    expect(j.summary().contracts).toBe(1);
  });

  it('reads an older journal that has no contract field, and writes nothing it did not have', () => {
    const store = memory();
    store.setItem(
      'ferry-tilt:journal',
      JSON.stringify({ v: 1, entries: [{ dateKey: '2026-12-04', id: 'fv1-2026-12-04-aaaaaaaa', theme: 'Cargo Rush', score: 700, stars: 2, objective: true, attempts: 2 }] })
    );
    const j = new VoyageJournal(store);
    const [e] = j.entries();
    expect(e).toBeDefined();
    expect(e?.contract).toBeUndefined();
    expect(e?.score).toBe(700);
    expect(j.summary().contracts).toBe(0);
  });

  it('ignores a contract field of the wrong type without losing the entry', () => {
    const store = memory();
    store.setItem(
      'ferry-tilt:journal',
      JSON.stringify({ v: 1, entries: [{ dateKey: '2026-12-04', id: 'fv1-x', theme: 'Cargo Rush', score: 700, stars: 2, objective: false, contract: 'yes', attempts: 1 }] })
    );
    const [e] = new VoyageJournal(store).entries();
    expect(e?.score).toBe(700);
    expect(e?.contract).toBeUndefined();
  });

  it('keeps a met contract when a later attempt of the same day missed it (it never shrinks)', () => {
    const j = new VoyageJournal(memory());
    j.record(entry('2026-12-04', 700, { contract: true }));
    j.record(entry('2026-12-04', 900, { contract: false }));
    expect(j.entries()[0]).toMatchObject({ score: 900, contract: true, attempts: 2 });
  });

  it('credits the contract only to a run that scored', () => {
    const lost = journalEntryFor({ dateKey: '2026-12-04', id: 'fv1-x', theme: 'Cargo Rush', score: 0, stars: 0, objectiveMet: true, contractMet: true });
    expect(lost.contract).toBe(false);
    const won = journalEntryFor({ dateKey: '2026-12-04', id: 'fv1-x', theme: 'Cargo Rush', score: 800, stars: 3, objectiveMet: false, contractMet: true });
    expect(won).toMatchObject({ objective: false, contract: true });
    expect('contract' in journalEntryFor({ dateKey: '2026-12-04', id: 'fv1-x', theme: 'Practice', score: 800, stars: 3, objectiveMet: false })).toBe(false);
  });
});
