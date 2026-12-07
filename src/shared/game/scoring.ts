import type { RunMeasurements } from './rules';

/**
 * Transparent scoring. Version it whenever the formula or thresholds change.
 *
 *   A run scores only if all 7 items were loaded and the ferry survived the
 *   5-second hold. Otherwise: 0 points, 0 stars. (Losing cargo is never
 *   rewarded, however flat the ferry stayed.)
 *
 *   holdPoints = round(700 * (1 - min(peakHoldTilt, CAP) / CAP))
 *   loadPoints = round(300 * (1 - min(peakTilt,     CAP) / CAP))
 *   score      = holdPoints + loadPoints                 (0..1000)
 *
 *   peakHoldTilt: worst tilt during the 5 s after the last item landed
 *                 ("stability after the last object lands").
 *   peakTilt:     worst tilt over the whole run, including drop impacts
 *                 ("maximum ferry tilt").
 *
 *   Stars use peakHoldTilt only: 3 if <= three, 2 if <= two, else 1.
 */
export const SCORING_VERSION = 'ft-score-1';
export const SCORE_TILT_CAP_DEG = 30;
export const STAR_THRESHOLDS = { three: 4, two: 10 } as const;

export type Stars = 0 | 1 | 2 | 3;

export type ScoreBreakdown = {
  score: number;
  stars: Stars;
  holdPoints: number;
  loadPoints: number;
};

const component = (weight: number, tiltDeg: number): number =>
  Math.round(weight * (1 - Math.min(Math.max(tiltDeg, 0), SCORE_TILT_CAP_DEG) / SCORE_TILT_CAP_DEG));

export const scoreRun = (m: RunMeasurements): ScoreBreakdown => {
  const valid =
    m.success &&
    m.lostCount === 0 &&
    m.loadedCount === m.totalCount &&
    Number.isFinite(m.peakHoldTiltDeg) &&
    Number.isFinite(m.peakTiltDeg);
  if (!valid) return { score: 0, stars: 0, holdPoints: 0, loadPoints: 0 };

  const holdPoints = component(700, m.peakHoldTiltDeg);
  const loadPoints = component(300, m.peakTiltDeg);
  const stars: Stars =
    m.peakHoldTiltDeg <= STAR_THRESHOLDS.three ? 3 : m.peakHoldTiltDeg <= STAR_THRESHOLDS.two ? 2 : 1;
  return { score: holdPoints + loadPoints, stars, holdPoints, loadPoints };
};
