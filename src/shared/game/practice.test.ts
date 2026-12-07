import { describe, expect, it } from 'vitest';
import { getPracticeSet, PRACTICE_SETS, PRACTICE_VERSION } from './practice';
import { challengeIdFor, fitsLimits } from './daily';
import { isCargoId } from './cargo';
import { RULES } from '../sim/config';
import { carefulRun } from './careful.testkit';

describe('practice sets', () => {
  it('offers one fixed drill per sea condition, calm first', () => {
    expect(PRACTICE_SETS.map((s) => s.sea.kind)).toEqual(['calm', 'current', 'waves', 'slippery']);
  });

  it('is the same every time: fixed cargo, sea and ids', () => {
    expect(PRACTICE_SETS.map((s) => s.id)).toEqual(['calm', 'current', 'waves', 'slippery'].map((k) => `p${PRACTICE_VERSION}-${k}`));
    for (const s of PRACTICE_SETS) expect(getPracticeSet(s.id)).toEqual(s);
    expect(getPracticeSet('nope')).toBeNull();
  });

  it('never shares an id with a daily challenge, so its scores are never daily scores', () => {
    const daily = new Set(['2026-12-04', '2027-01-01'].map((d) => challengeIdFor(d)));
    for (const s of PRACTICE_SETS) expect(daily.has(s.id)).toBe(false);
  });

  it('loads seven distinct items within the manifest limits', () => {
    for (const s of PRACTICE_SETS) {
      expect(s.cargoIds).toHaveLength(RULES.cargoCount);
      expect(new Set(s.cargoIds).size).toBe(RULES.cargoCount);
      expect(s.cargoIds.every(isCargoId)).toBe(true);
      expect(fitsLimits(s.cargoIds)).toBe(true);
    }
  });

  it('can be won, every one of them (the careful tuning bot finds a win)', () => {
    for (const s of PRACTICE_SETS) {
      const won = [0, 1, 2, 3].some((v) => carefulRun(s, v).success);
      expect(won, s.name).toBe(true);
    }
  });
});
