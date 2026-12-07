import { describe, expect, it } from 'vitest';
import { ARCHETYPES, getDailyVoyage, solveGrid, solveRoute, SOLVE_LATERAL_STEP } from './voyageDaily';
import { fixtureDates, runFixture, summarize } from './contractCalibration.testkit';

/**
 * Difficulty calibration of the daily contracts with the pilot bot over 35
 * deterministic days (7 for each of the five archetypes). This run checks the
 * structure on every fixture (a contract on every day, every buoy reachable)
 * and sails one fixture per archetype. The full 35 x 3 sail takes about four
 * minutes, so it lives in the tuning harness:
 *
 *   npx vitest run --config tools/vitest.tune.config.ts -t calibration --disableConsoleIntercept
 *
 * The rates are recorded in docs/REPLAYABILITY.md as a rough guide. A bot is not
 * a player, and no limit is tuned from this alone.
 */
describe('contract difficulty calibration (pilot bot, deterministic fixtures)', () => {
  const dates = fixtureDates(7);

  it('uses 35 distinct days, 7 of each archetype, covering every contract kind', () => {
    expect(dates.length).toBe(35);
    expect(new Set(dates).size).toBe(35);
    expect(fixtureDates(7)).toEqual(dates);
    const voyages = dates.map((d) => getDailyVoyage(d));
    for (const a of ARCHETYPES) expect(voyages.filter((v) => v.archetype === a).length, a).toBe(7);
    expect(new Set(voyages.map((v) => v.contract?.id)).size).toBe(4);
  });

  it('gives every fixture a contract that can be achieved: the river is solvable, and so is the way past an Explorer buoy', () => {
    for (const d of dates) {
      const v = getDailyVoyage(d);
      expect(v.contract, d).not.toBeNull();
      expect(solveRoute(v.world).solvable, d).toBe(true);
      const marker = v.contract?.marker;
      if (marker) {
        const grid = solveGrid(v.world.route);
        const via = { row: Math.round(marker.s / grid.ds), k: Math.round(marker.lateral / SOLVE_LATERAL_STEP) };
        expect(solveRoute(v.world, via).solvable, d).toBe(true);
      }
    }
  });

  it('sails one fixture per archetype with three bot variants: delivered, nothing reported met that was not', () => {
    const picked = ARCHETYPES.map((a) => dates.find((d) => getDailyVoyage(d).archetype === a)).filter((d): d is string => d !== undefined);
    expect(picked.length).toBe(5);
    const s = summarize(picked.map((d) => runFixture(d)));
    expect(s.unreachable).toBe(0);
    expect(s.falseSuccesses).toBe(0);
    expect(s.deliveredRate).toBe(1);
  }, 300_000);
});
