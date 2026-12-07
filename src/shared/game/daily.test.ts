import { describe, expect, it } from 'vitest';
import {
  CHALLENGE_VERSION,
  challengeIdFor,
  dateKeyUTC,
  dayNumber,
  getDailyChallenge,
  hashSeed,
  isDateKey,
  MANIFEST_LIMITS,
  mulberry32,
  previousDateKey,
  SEA_STRENGTH,
  simOptionsFor,
  TEMPLATES,
} from './daily';
import { getCargoDef, isCargoId } from './cargo';
import { PHYSICS_VERSION, RULES } from '../sim/config';
import { carefulRun } from './careful.testkit';

describe('daily challenge', () => {
  it('formats the UTC date key as YYYY-MM-DD regardless of local time', () => {
    expect(dateKeyUTC(new Date(Date.UTC(2026, 11, 3, 23, 59, 59)))).toBe('2026-12-03');
    expect(dateKeyUTC(new Date(Date.UTC(2027, 0, 1, 0, 0, 0)))).toBe('2027-01-01');
  });

  it('gives every player the same challenge for the same date', () => {
    expect(getDailyChallenge('2026-12-03')).toEqual(getDailyChallenge('2026-12-03'));
  });

  it('picks seven distinct, valid cargo items', () => {
    for (let d = 1; d <= 28; d++) {
      const key = `2027-02-${String(d).padStart(2, '0')}`;
      const c = getDailyChallenge(key);
      expect(c.cargoIds).toHaveLength(RULES.cargoCount);
      expect(new Set(c.cargoIds).size).toBe(RULES.cargoCount);
      for (const id of c.cargoIds) expect(isCargoId(id)).toBe(true);
    }
  });

  it('varies between days', () => {
    const a = getDailyChallenge('2026-12-03');
    const b = getDailyChallenge('2026-12-04');
    expect(a.seed).not.toBe(b.seed);
    const keys = new Set<string>();
    for (let d = 1; d <= 14; d++) keys.add(getDailyChallenge(`2026-12-${String(d).padStart(2, '0')}`).cargoIds.join());
    expect(keys.size).toBeGreaterThan(10);
  });

  it('records the physics version, ferry and water parameters', () => {
    const c = getDailyChallenge('2026-12-03');
    expect(c.physicsVersion).toBe(PHYSICS_VERSION);
    expect(c.ferry.mass).toBeGreaterThan(0);
    expect(c.water.density).toBeGreaterThan(0);
  });

  it('numbers days from the launch epoch', () => {
    expect(dayNumber('2026-12-01')).toBe(1);
    expect(dayNumber('2026-12-03')).toBe(3);
  });

  it('rejects malformed date keys', () => {
    expect(() => getDailyChallenge('2026-13-01')).toThrow();
    expect(() => getDailyChallenge('yesterday')).toThrow();
  });

  it('has a deterministic seeded PRNG in [0, 1)', () => {
    const a = mulberry32(hashSeed('x'));
    const b = mulberry32(hashSeed('x'));
    for (let i = 0; i < 100; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('daily challenge v2: identity and determinism', () => {
  it('names each challenge by generator version and date, and saves that in the challenge', () => {
    const c = getDailyChallenge('2026-12-04');
    expect(c.id).toBe(`ft${CHALLENGE_VERSION}-2026-12-04`);
    expect(c.id).toBe(challengeIdFor('2026-12-04'));
    expect(c.version).toBe(CHALLENGE_VERSION);
    expect(c.dateKey).toBe('2026-12-04');
  });

  it('gives the same date the same challenge every time: id, seed, cargo order and sea', () => {
    for (const key of ['2026-12-01', '2026-12-04', '2027-06-30', '2028-02-29']) {
      const a = getDailyChallenge(key);
      const b = getDailyChallenge(key);
      expect(b).toEqual(a);
      expect(b.cargoIds).toEqual(a.cargoIds);
      expect(b.sea).toEqual(a.sea);
    }
  });

  it('gives a new date a new challenge', () => {
    const a = getDailyChallenge('2026-12-04');
    const b = getDailyChallenge('2026-12-05');
    expect(b.id).not.toBe(a.id);
    expect(b.seed).not.toBe(a.seed);
  });

  it('still generates exactly the published challenge for a fixed day (golden)', () => {
    // Players' saved bests are keyed by challenge id. If this fails, the
    // generator, the cargo or PHYSICS_VERSION changed what a day contains: bump
    // CHALLENGE_VERSION (a new id for every day), then update this golden.
    const c = getDailyChallenge('2026-12-03');
    expect({ id: c.id, seed: c.seed, name: c.name, cargoIds: c.cargoIds, sea: c.sea, level: c.difficulty.level }).toEqual({
      id: 'ft2-2026-12-03',
      seed: 3539796774,
      name: 'Rogue Rollers',
      cargoIds: ['safe', 'duck', 'tall', 'barrel', 'anvil', 'plank', 'chest'],
      sea: { kind: 'waves', heading: 1.716503581265313, height: 0.24, period: 11, firstAt: 9 },
      level: 3,
    });
  });

  it('changes every challenge when the generator version changes', () => {
    for (const key of ['2026-12-04', '2027-01-01']) {
      const now = getDailyChallenge(key);
      const next = getDailyChallenge(key, CHALLENGE_VERSION + 1);
      expect(next.id).not.toBe(now.id);
      expect(next.seed).not.toBe(now.seed);
      expect(next.version).toBe(CHALLENGE_VERSION + 1);
    }
  });

  it('rolls over at midnight UTC, not before', () => {
    const last = new Date(Date.UTC(2026, 11, 4, 23, 59, 59, 999));
    const first = new Date(Date.UTC(2026, 11, 5, 0, 0, 0, 0));
    expect(dateKeyUTC(last)).toBe('2026-12-04');
    expect(dateKeyUTC(first)).toBe('2026-12-05');
    expect(getDailyChallenge(dateKeyUTC(first)).id).not.toBe(getDailyChallenge(dateKeyUTC(last)).id);
  });

  it('gives players in different time zones the same challenge at the same instant', () => {
    const instants = ['2026-12-05T23:30:00-08:00', '2026-12-06T07:30:00Z', '2026-12-06T13:00:00+05:30', '2026-12-06T20:30:00+13:00'];
    const ids = new Set(instants.map((s) => getDailyChallenge(dateKeyUTC(new Date(s))).id));
    expect([...ids]).toEqual([challengeIdFor('2026-12-06')]);
  });

  it('knows the day before, across month and year ends', () => {
    expect(previousDateKey('2026-12-01')).toBe('2026-11-30');
    expect(previousDateKey('2027-01-01')).toBe('2026-12-31');
    expect(previousDateKey('2028-03-01')).toBe('2028-02-29');
  });

  it('recognises only real calendar days as date keys', () => {
    expect(isDateKey('2026-12-04')).toBe(true);
    for (const bad of ['2026-13-01', '2026-02-30', '2026-12-4', '', null, 20261204]) expect(isDateKey(bad)).toBe(false);
  });
});

describe('daily challenge v2: content', () => {
  const days = Array.from({ length: 366 }, (_, i) => dateKeyUTC(new Date(Date.UTC(2026, 11, 1 + i))));

  it('has exactly one sea condition a day, at its template strength', () => {
    for (const key of days) {
      const c = getDailyChallenge(key);
      expect(['current', 'waves', 'slippery']).toContain(c.sea.kind);
      const level = c.difficulty.level;
      if (c.sea.kind === 'current') expect(c.sea.force).toBe(SEA_STRENGTH.current[level]);
      if (c.sea.kind === 'waves') {
        expect(c.sea.height).toBe(SEA_STRENGTH.waveHeight[level]);
        expect(c.sea.period).toBe(SEA_STRENGTH.wavePeriod[level]);
      }
      if (c.sea.kind === 'slippery') expect(c.sea.deckFriction).toBe(SEA_STRENGTH.deckFriction[level]);
    }
  });

  it('always carries its featured personality cargo, and stays within the manifest limits', () => {
    for (const key of days) {
      const c = getDailyChallenge(key);
      const template = TEMPLATES.find((t) => t.name === c.name);
      expect(template).toBeDefined();
      for (const id of template?.featured ?? []) expect(c.cargoIds).toContain(id);
      const masses = c.cargoIds.map((id) => getCargoDef(id).mass);
      expect(masses.filter((m) => m >= 110).length).toBeLessThanOrEqual(MANIFEST_LIMITS.maxMassive);
      expect(masses.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(MANIFEST_LIMITS.maxTotalKg);
      expect(new Set(c.cargoIds).size).toBe(RULES.cargoCount);
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.mission.length).toBeGreaterThan(20);
    }
  });

  it('mixes templates and sea conditions from day to day', () => {
    const month = days.slice(0, 30).map((k) => getDailyChallenge(k));
    expect(new Set(month.map((c) => c.sea.kind)).size).toBe(3);
    expect(new Set(month.map((c) => c.name)).size).toBeGreaterThanOrEqual(6);
  });

  it('builds simulation options from the challenge itself, so play and replay match', () => {
    const c = getDailyChallenge('2026-12-04');
    expect(simOptionsFor(c)).toEqual({ ferry: c.ferry, water: c.water, sea: c.sea });
  });
});

describe('daily challenge v2: solvable', () => {
  // A careful player: biggest items first, each placed to cancel the load's
  // moment (and the current's, when there is one). Each of these days must be
  // won by one of a few such strategies. A wider sample (120 days) is measured
  // by `npm run tune`: the hardest template (Riptide) has days that need a
  // wider search than four variants, so do not widen this test's sample
  // without running that first.
  it('can be won on every day of a sample week', () => {
    for (let d = 0; d < 7; d++) {
      const key = dateKeyUTC(new Date(Date.UTC(2026, 11, 4 + d)));
      const won = [0, 1, 2, 3].some((variant) => carefulRun(getDailyChallenge(key), variant).success);
      expect(won, key).toBe(true);
    }
  });
});
