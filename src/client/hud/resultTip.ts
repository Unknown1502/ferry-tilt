import { getCargoDef, weightClass, type CargoId } from '../../shared/game/cargo';
import type { RunMeasurements } from '../../shared/game/rules';
import { STAR_THRESHOLDS, type ScoreBreakdown } from '../../shared/game/scoring';

/**
 * One line of advice under the result. Each tip comes from the tuning data in
 * docs/PHYSICS.md: loading heavy cargo first won 3 stars on 52 of 60 days,
 * light cargo first on none.
 */
export const resultTip = (m: RunMeasurements, score: ScoreBreakdown, lostItem: CargoId | null): string => {
  if (m.success) {
    if (score.stars === 3) return 'Three stars. Same cargo all day: can you hold it even flatter?';
    return `Three stars needs the hold under ${STAR_THRESHOLDS.three}°. Load the heaviest cargo first, close to the middle.`;
  }
  if (m.reason === 'overboard') {
    if (lostItem && weightClass(getCargoDef(lostItem).mass) >= 4) {
      return 'Heavy cargo near a rail tips the whole ferry. Keep it near the middle, away from the rails.';
    }
    return 'Light cargo gets shaken loose when heavy items land. Load the heavy ones first.';
  }
  if (m.reason === 'capsized') return 'Spread the weight: put heavy items on opposite sides so they cancel out.';
  if (m.reason === 'broken') return 'The vase breaks if anything lands on it. Load it last, or keep later drops well away from it.';
  return '';
};
