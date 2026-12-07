import { describe, expect, it } from 'vitest';
import { scoreRun, STAR_THRESHOLDS, SCORE_TILT_CAP_DEG } from './scoring';
import type { RunMeasurements } from './rules';

const base: RunMeasurements = {
  success: true,
  reason: null,
  totalCount: 7,
  droppedCount: 7,
  loadedCount: 7,
  lostCount: 0,
  peakTiltDeg: 0,
  peakHoldTiltDeg: 0,
  rmsHoldTiltDeg: 0,
  finalTiltDeg: 0,
  holdSeconds: 5,
  steps: 1000,
  drops: [],
  nearMisses: 0,
  anchorStep: null,
};

describe('scoreRun', () => {
  it('scores a failed run as zero with no stars, whatever the tilt', () => {
    const s = scoreRun({ ...base, success: false, reason: 'capsized' });
    expect(s.score).toBe(0);
    expect(s.stars).toBe(0);
  });

  it('scores a failed run with flat tilt as zero (no reward for dropping cargo)', () => {
    const s = scoreRun({ ...base, success: false, reason: 'overboard', loadedCount: 5, lostCount: 2 });
    expect(s.score).toBe(0);
  });

  it('gives a perfectly flat successful run 1000 points and three stars', () => {
    const s = scoreRun(base);
    expect(s.score).toBe(1000);
    expect(s.stars).toBe(3);
  });

  it('is transparent: score = holdPoints + loadPoints', () => {
    const s = scoreRun({ ...base, peakHoldTiltDeg: 7.5, peakTiltDeg: 12 });
    expect(s.score).toBe(s.holdPoints + s.loadPoints);
    expect(s.holdPoints).toBe(Math.round(700 * (1 - 7.5 / SCORE_TILT_CAP_DEG)));
    expect(s.loadPoints).toBe(Math.round(300 * (1 - 12 / SCORE_TILT_CAP_DEG)));
  });

  it('decreases monotonically as tilt increases', () => {
    let prev = Infinity;
    for (let t = 0; t <= SCORE_TILT_CAP_DEG + 5; t += 0.5) {
      const s = scoreRun({ ...base, peakHoldTiltDeg: t, peakTiltDeg: t }).score;
      expect(s).toBeLessThanOrEqual(prev);
      prev = s;
    }
    expect(prev).toBe(0);
  });

  it('awards stars from the peak tilt during the hold', () => {
    expect(scoreRun({ ...base, peakHoldTiltDeg: STAR_THRESHOLDS.three }).stars).toBe(3);
    expect(scoreRun({ ...base, peakHoldTiltDeg: STAR_THRESHOLDS.three + 0.01 }).stars).toBe(2);
    expect(scoreRun({ ...base, peakHoldTiltDeg: STAR_THRESHOLDS.two }).stars).toBe(2);
    expect(scoreRun({ ...base, peakHoldTiltDeg: STAR_THRESHOLDS.two + 0.01 }).stars).toBe(1);
  });

  it('treats non-finite measurements as a failed run instead of a perfect one', () => {
    const s = scoreRun({ ...base, peakHoldTiltDeg: Number.NaN });
    expect(s.score).toBe(0);
    expect(s.stars).toBe(0);
  });
});
