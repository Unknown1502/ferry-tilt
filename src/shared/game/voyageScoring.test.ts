import { describe, expect, it } from 'vitest';
import { VOYAGE_STAR_THRESHOLDS, VOYAGE_TILT_CAP_DEG, dockPercent, scoreVoyage } from './voyageScoring';
import type { RunMeasurements } from './rules';

const run = (patch: Partial<NonNullable<RunMeasurements['voyage']>> = {}, top: Partial<RunMeasurements> = {}): RunMeasurements =>
  ({
    success: true,
    reason: null,
    lostCount: 0,
    loadedCount: 7,
    totalCount: 7,
    droppedCount: 7,
    peakTiltDeg: 3,
    peakHoldTiltDeg: 0,
    rmsHoldTiltDeg: 0,
    finalTiltDeg: 1,
    holdSeconds: 0,
    steps: 9000,
    nearMisses: 0,
    anchorStep: null,
    drops: [],
    voyage: {
      docked: true,
      dockQuality: 1,
      hullPercent: 100,
      collisions: 0,
      peakSailTiltDeg: 0,
      rmsSailTiltDeg: 0,
      distance: 100,
      sailSteps: 3000,
      departStep: 10,
      helm: [],
      ...patch,
    },
    ...top,
  });

describe('scoreVoyage', () => {
  it('gives a perfect voyage 1000 points and three stars, split 400/100/250/150/100', () => {
    const s = scoreVoyage(run(), true);
    expect(s.score).toBe(1000);
    expect(s.stars).toBe(3);
    expect(s.parts).toEqual({ cargo: 400, hull: 100, stability: 250, docking: 150, objective: 100 });
  });

  it('scores nothing for a lost, unfinished or invalid run', () => {
    expect(scoreVoyage(run({}, { success: false }), true).score).toBe(0);
    expect(scoreVoyage(run({}, { lostCount: 1 }), true).score).toBe(0);
    expect(scoreVoyage(run({}, { loadedCount: 6 }), true).score).toBe(0);
    expect(scoreVoyage(run({ hullPercent: Number.NaN }), true).score).toBe(0);
    const { voyage: _gone, ...classic } = run();
    expect(scoreVoyage(classic, true).score).toBe(0);
    expect(scoreVoyage(run({}, { success: false }), true).stars).toBe(0);
  });

  it('takes points for tilt, hull damage and a rough berthing, and a missed objective', () => {
    expect(scoreVoyage(run({ peakSailTiltDeg: VOYAGE_TILT_CAP_DEG / 2 }), true).parts.stability).toBe(125);
    expect(scoreVoyage(run({ peakSailTiltDeg: 99 }), true).parts.stability).toBe(0);
    expect(scoreVoyage(run({ hullPercent: 60 }), true).parts.hull).toBe(60);
    expect(scoreVoyage(run({ dockQuality: 0.5 }), true).parts.docking).toBe(75);
    expect(scoreVoyage(run(), false).parts.objective).toBe(0);
  });

  it('does not reward speed: the time under way is not in the score', () => {
    expect(scoreVoyage(run({ sailSteps: 600 }), true).score).toBe(scoreVoyage(run({ sailSteps: 9000 }), true).score);
  });

  it('stays within 0..1000 whatever it is given', () => {
    const hostile = scoreVoyage(run({ hullPercent: 900, dockQuality: 5, peakSailTiltDeg: -4 }), true);
    expect(hostile.score).toBeLessThanOrEqual(1000);
    expect(hostile.score).toBeGreaterThanOrEqual(0);
  });

  it('awards stars at the published thresholds', () => {
    const at = (score: number) => scoreVoyage(run({ peakSailTiltDeg: 0, hullPercent: 100, dockQuality: score }), true);
    expect(VOYAGE_STAR_THRESHOLDS.three).toBeGreaterThan(VOYAGE_STAR_THRESHOLDS.two);
    expect(at(1).stars).toBe(3);
    const poor = scoreVoyage(run({ peakSailTiltDeg: VOYAGE_TILT_CAP_DEG, hullPercent: 20, dockQuality: 0.1 }), false);
    expect(poor.stars).toBe(1);
  });
});

describe('dockPercent', () => {
  it('never shows a percentage the docking has not reached, so a limit of N% reads honestly', () => {
    expect(dockPercent(0.8472)).toBe(84);
    expect(dockPercent(0.8499)).toBe(84);
    expect(dockPercent(0.85)).toBe(85);
    expect(dockPercent(0.7)).toBe(70);
    expect(dockPercent(0.29)).toBe(29);
    expect(dockPercent(1)).toBe(100);
    expect(dockPercent(0)).toBe(0);
  });
  it('is bounded and survives damaged input', () => {
    expect(dockPercent(1.4)).toBe(100);
    expect(dockPercent(-0.2)).toBe(0);
    expect(dockPercent(Number.NaN)).toBe(0);
  });
});
