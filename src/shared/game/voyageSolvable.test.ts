import { describe, expect, it } from 'vitest';
import { sailVoyage } from './voyageBot.testkit';
import { PRACTICE_VOYAGES, getDailyVoyage, solveRoute, type PlayableVoyage } from './voyageDaily';

/**
 * The real proof that a day can be won: the pilot bot loads and sails it in the
 * physics simulation, steering by the solver's guide path. It tries a few ways
 * of loading and steering and needs one of them to berth with every item aboard.
 * (docs/VOYAGE.md lists the wider 14-day sweep, run with tools/voyage-sweep.tune.ts.)
 */
const wins = (voyage: PlayableVoyage): { won: boolean; tried: number } => {
  const solved = solveRoute(voyage.world);
  for (const [i, variant] of [0, 2, 3].entries()) {
    const m = sailVoyage(voyage, variant, solved).measurements;
    if (m.success && m.lostCount === 0 && m.voyage?.docked) return { won: true, tried: i + 1 };
  }
  return { won: false, tried: 3 };
};

describe('every kind of day can be won in the physics simulation', () => {
  // One date per weekday theme.
  const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];

  it.each(WEEK)('the voyage of %s berths with every item aboard', (key) => {
    const v = getDailyVoyage(key);
    expect(wins(v).won, `${key} ${v.theme}`).toBe(true);
  }, 240_000);

  it.each(PRACTICE_VOYAGES.map((p) => [p.id, p] as const))('the practice voyage %s berths with every item aboard', (_id, v) => {
    expect(wins(v).won, v.id).toBe(true);
  }, 240_000);
});
