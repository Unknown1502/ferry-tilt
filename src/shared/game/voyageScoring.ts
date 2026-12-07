import type { Stars } from './scoring';
import type { RunMeasurements } from './rules';

/**
 * Scoring for a voyage, kept apart from the classic hold score (scoring.ts) so
 * that one never changes the other. Version it whenever a weight or threshold
 * changes.
 *
 *   cargo      400  all seven items delivered (losing one loses the run)
 *   hull       100  100 * hull integrity at the quay
 *   stability  250  250 * (1 - min(peak tilt under way, CAP) / CAP)
 *   docking    150  150 * docking quality (speed, heading, position over the hold)
 *   objective  100  the day's objective met
 *
 * The time under way is shown on the results but is not scored.
 */
export const VOYAGE_SCORING_VERSION = 'ft-voyage-score-1';
export const VOYAGE_TILT_CAP_DEG = 20;

/**
 * The docking quality as a whole percentage for display. It is floored, not
 * rounded, so the sheet never shows "85%" for a docking that a limit of "85% or
 * better" calls missed. The epsilon keeps an exact 0.7 from reading 69.
 */
export const dockPercent = (quality: number): number =>
  Number.isFinite(quality) ? Math.max(0, Math.min(100, Math.floor(quality * 100 + 1e-9))) : 0;
export const VOYAGE_STAR_THRESHOLDS = { three: 820, two: 600 } as const;

export type VoyageScoreParts = { cargo: number; hull: number; stability: number; docking: number; objective: number };
export type VoyageScore = { score: number; stars: Stars; parts: VoyageScoreParts };

const unit = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const ZERO: VoyageScore = { score: 0, stars: 0, parts: { cargo: 0, hull: 0, stability: 0, docking: 0, objective: 0 } };

export const scoreVoyage = (m: RunMeasurements, objectiveMet: boolean): VoyageScore => {
  const v = m.voyage;
  if (!v || !m.success || m.lostCount !== 0 || m.loadedCount !== m.totalCount) return ZERO;
  if (![v.hullPercent, v.dockQuality, v.peakSailTiltDeg].every(Number.isFinite)) return ZERO;
  const parts: VoyageScoreParts = {
    cargo: 400,
    hull: Math.round(100 * unit(v.hullPercent / 100)),
    stability: Math.round(250 * (1 - unit(Math.max(0, v.peakSailTiltDeg) / VOYAGE_TILT_CAP_DEG))),
    docking: Math.round(150 * unit(v.dockQuality)),
    objective: objectiveMet ? 100 : 0,
  };
  const score = parts.cargo + parts.hull + parts.stability + parts.docking + parts.objective;
  const stars: Stars = score >= VOYAGE_STAR_THRESHOLDS.three ? 3 : score >= VOYAGE_STAR_THRESHOLDS.two ? 2 : 1;
  return { score, stars, parts };
};
