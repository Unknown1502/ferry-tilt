import { describe, expect, it } from 'vitest';
import type { RunMeasurements } from '../../shared/game/rules';
import { scoreRun } from '../../shared/game/scoring';
import { resultTip } from './resultTip';

const base: RunMeasurements = {
  success: true,
  reason: null,
  totalCount: 7,
  droppedCount: 7,
  loadedCount: 7,
  lostCount: 0,
  peakTiltDeg: 6,
  peakHoldTiltDeg: 2,
  rmsHoldTiltDeg: 1,
  finalTiltDeg: 1,
  holdSeconds: 5,
  steps: 900,
  drops: [],
  nearMisses: 0,
  anchorStep: null,
};

describe('resultTip', () => {
  it('points a one- or two-star win at the three-star limit and the heavy-first strategy', () => {
    const m = { ...base, peakHoldTiltDeg: 7 };
    const tip = resultTip(m, scoreRun(m), null);
    expect(tip).toMatch(/4°/);
    expect(tip).toMatch(/heav/i);
  });

  it('congratulates a three-star win without teaching', () => {
    expect(resultTip(base, scoreRun(base), null)).toMatch(/three stars/i);
  });

  it('explains a heavy item going overboard differently from a light one', () => {
    const m = { ...base, success: false, reason: 'overboard' as const, loadedCount: 4, lostCount: 1 };
    const heavy = resultTip(m, scoreRun(m), 'piano');
    const light = resultTip(m, scoreRun(m), 'duck');
    expect(heavy).not.toBe(light);
    expect(heavy).toMatch(/middle/i);
    // Measured: heavy items do not slide first (most hold past 33° on a still deck).
    expect(heavy).not.toMatch(/slides? first/i);
    expect(light).toMatch(/heav/i);
  });

  it('tells a capsized player to spread the weight', () => {
    const m = { ...base, success: false, reason: 'capsized' as const };
    expect(resultTip(m, scoreRun(m), null)).toMatch(/opposite|spread/i);
  });

  it('tells a player who broke the vase how to protect it', () => {
    const m = { ...base, success: false, reason: 'broken' as const, loadedCount: 5 };
    const tip = resultTip(m, scoreRun(m), null);
    expect(tip).toMatch(/vase|fragile/i);
    expect(tip).toMatch(/last|away/i);
  });

  it('gives no strategy tip for a void run', () => {
    const m = { ...base, success: false, reason: 'invalid' as const };
    expect(resultTip(m, scoreRun(m), null)).toBe('');
  });
});
