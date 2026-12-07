/**
 * Sails the generated voyages with the pilot bot and prints how each went.
 *   npx vitest run --config tools/vitest.tune.config.ts -t sweep --disableConsoleIntercept
 */
import { it } from 'vitest';
import { sailVoyage } from '../src/shared/game/voyageBot.testkit';
import { PRACTICE_VOYAGES, evaluateObjective, getDailyVoyage } from '../src/shared/game/voyageDaily';
import { scoreVoyage } from '../src/shared/game/voyageScoring';

const days = (n: number, from = 0): string[] =>
  Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 11, 1 + from + i)).toISOString().slice(0, 10));

it('sweep: practice voyages', () => {
  for (const v of PRACTICE_VOYAGES) {
    for (const variant of [0, 1, 2, 3]) {
      const r = sailVoyage(v, variant);
      const m = r.measurements;
      console.log(`${v.id} v${variant} ${m.success ? 'WON ' : 'LOST'} ${m.reason ?? ''} tilt ${m.voyage?.peakSailTiltDeg.toFixed(1)} col ${m.voyage?.collisions} hull ${m.voyage?.hullPercent} dock ${m.voyage?.dockQuality.toFixed(2)} ${r.seconds.toFixed(0)}s obj ${evaluateObjective(v.objective, m)} score ${scoreVoyage(m, evaluateObjective(v.objective, m)).score}`);
    }
  }
});

it('sweep: daily week', () => {
  for (const key of days(Number(process.env.SWEEP_DAYS ?? 7))) {
    const v = getDailyVoyage(key);
    for (const variant of [0, 1, 2, 3]) {
      const r = sailVoyage(v, variant);
      const m = r.measurements;
      console.log(`${key} ${v.theme.padEnd(16)} v${variant} ${m.success ? 'WON ' : 'LOST'} ${(m.reason ?? '').padEnd(9)} tilt ${m.voyage?.peakSailTiltDeg.toFixed(1).padStart(4)} col ${m.voyage?.collisions} hull ${String(m.voyage?.hullPercent).padStart(3)} dock ${m.voyage?.dockQuality.toFixed(2)} ${r.seconds.toFixed(0)}s obj ${evaluateObjective(v.objective, m)} score ${scoreVoyage(m, evaluateObjective(v.objective, m)).score}`);
    }
  }
});
