import { describe, expect, it } from 'vitest';
import { EXPLORER_RADIUS, ContractWatch, evaluateContract, type Contract } from './contract';
import { sailVoyage } from './voyageBot.testkit';
import {
  WEEK_RHYTHM,
  contractFor,
  getDailyVoyage,
  solveGrid,
  solveRoute,
  SOLVE_LATERAL_STEP,
  type DailyVoyage,
} from './voyageDaily';
import type { RunMeasurements, VoyageMeasurements } from './rules';
import { FERRY_RADIUS, offsetPoint, projectToRoute, routePoint } from '../sim/voyage';

const dayKey = (offset: number): string => new Date(Date.UTC(2026, 11, 1 + offset)).toISOString().slice(0, 10);
const DAYS = Array.from({ length: 120 }, (_, i) => dayKey(i));
const VOYAGES: DailyVoyage[] = DAYS.map((d) => getDailyVoyage(d));
/** One date per weekday theme. */
const WEEK = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];

const need = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error('missing');
  return v;
};

const voyageMeasures = (patch: Partial<VoyageMeasurements> = {}): VoyageMeasurements => ({
  docked: true,
  dockQuality: 0.9,
  hullPercent: 100,
  collisions: 0,
  peakSailTiltDeg: 5,
  rmsSailTiltDeg: 2,
  distance: 200,
  sailSteps: 6000,
  departStep: 10,
  helm: [],
  ...patch,
});
const delivered = (patch: Partial<VoyageMeasurements> = {}, success = true): Pick<RunMeasurements, 'success' | 'voyage'> => ({
  success,
  voyage: voyageMeasures(patch),
});

describe("every daily voyage has a Captain's Contract", () => {
  it('has one on every day of a 120-day sweep, and never one that repeats the objective', () => {
    for (const v of VOYAGES) {
      const c = need(v.contract);
      expect(c.title.length, v.dateKey).toBeGreaterThan(0);
      expect(c.label.length, v.dateKey).toBeGreaterThan(0);
      // A contract is judged by a limit or by a buoy, never both and never neither.
      expect(Boolean(c.goal) !== Boolean(c.marker), v.dateKey).toBe(true);
      if (c.goal) expect(c.goal.metric, `${v.dateKey} ${c.id}`).not.toBe(v.objective.metric);
    }
  });

  it('is the same for every player on the same date', () => {
    for (const d of DAYS.slice(0, 14)) expect(getDailyVoyage(d).contract).toEqual(getDailyVoyage(d).contract);
    expect(getDailyVoyage('2026-12-04').contract).toEqual(VOYAGES[3]?.contract);
  });

  it('offers variety: all four kinds appear over a season, and a week is not one contract repeated', () => {
    const kinds = new Set(VOYAGES.map((v) => v.contract?.id));
    expect([...kinds].sort()).toEqual(['clean-captain', 'explorer', 'precision-pilot', 'steady-hands']);
    const week = VOYAGES.slice(0, 14).map((v) => v.contract?.id);
    expect(new Set(week).size).toBeGreaterThan(1);
  });

  it('is part of the river fingerprint, so a client that disagrees about the contract never shares an id', () => {
    const ids = new Set(VOYAGES.map((v) => v.id));
    expect(ids.size).toBe(VOYAGES.length);
  });

  it('is never set for a practice voyage', async () => {
    const { PRACTICE_VOYAGES } = await import('./voyageDaily');
    for (const p of PRACTICE_VOYAGES) expect(p.contract).toBeNull();
  });

  it('uses only limits taken from the day table: each kind of day names its own eligible kinds', () => {
    for (const [weekday, theme] of Object.entries(WEEK_RHYTHM)) {
      expect(theme.contracts.length, `weekday ${weekday}`).toBeGreaterThanOrEqual(3);
      expect(theme.contracts.map((c) => c.id)).toContain('explorer');
    }
  });
});

describe('the Explorer buoy', () => {
  const explorers = VOYAGES.filter((v) => v.contract?.id === 'explorer');

  it('is chosen on a good share of days', () => {
    expect(explorers.length).toBeGreaterThan(15);
  });

  it('sits where its description says: on the river, off the middle, inside the banks, clear of hazards and of the quays', () => {
    for (const v of explorers) {
      const m = need(v.contract?.marker);
      expect(m.radius).toBe(EXPLORER_RADIUS);
      const at = offsetPoint(v.world.route, m.s, m.lateral);
      expect(Math.hypot(at.x - m.x, at.z - m.z), v.dateKey).toBeLessThan(0.01);
      const p = projectToRoute(v.world.route, m.x, m.z);
      expect(Math.abs(p.lateral - m.lateral), v.dateKey).toBeLessThan(0.05);
      // Inside the banks with room for the ferry, and the whole catch circle stays on the river's s range.
      expect(Math.abs(m.lateral), v.dateKey).toBeLessThanOrEqual(routePoint(v.world.route, m.s).halfWidth - FERRY_RADIUS);
      expect(m.s, v.dateKey).toBeGreaterThan(v.world.route.length * 0.25);
      expect(m.s, v.dateKey).toBeLessThan(v.world.route.length * 0.75);
      for (const o of v.world.obstacles) expect(Math.hypot(m.x - o.x, m.z - o.z), v.dateKey).toBeGreaterThan(o.radius + FERRY_RADIUS);
      for (const st of v.world.storms) expect(Math.hypot(m.x - st.x, m.z - st.z), v.dateKey).toBeGreaterThan(st.radius);
    }
  });

  it('can be reached: the solver finds a way through the river that passes it, on every Explorer day', () => {
    const { ds } = solveGrid(explorers[0]?.world.route ?? need(VOYAGES[0]).world.route);
    expect(ds).toBeGreaterThan(0);
    for (const v of explorers) {
      const m = need(v.contract?.marker);
      const grid = solveGrid(v.world.route);
      const solved = solveRoute(v.world, { row: Math.round(m.s / grid.ds), k: Math.round(m.lateral / SOLVE_LATERAL_STEP) });
      expect(solved.solvable, v.dateKey).toBe(true);
      const nearest = Math.min(...solved.path.map((q) => Math.hypot(q.x - m.x, q.z - m.z)));
      expect(nearest, v.dateKey).toBeLessThan(0.01);
    }
  });

  it('is not free: on most Explorer days the plain straight-line guide path misses it', () => {
    let missed = 0;
    for (const v of explorers) {
      const m = need(v.contract?.marker);
      const plain = solveRoute(v.world).path;
      const nearest = Math.min(...plain.map((q) => Math.hypot(q.x - m.x, q.z - m.z)));
      if (nearest > EXPLORER_RADIUS) missed++;
    }
    expect(missed).toBeGreaterThan(explorers.length / 2);
  });

  it('is not offered where the river is too narrow to need a detour: the day gets another contract instead', () => {
    const none = VOYAGES.filter((v) => contractFor({ id: 'explorer' }, v.world, v.seed) === null);
    expect(none.length).toBeGreaterThan(0);
    for (const v of none) expect(v.contract?.id, v.dateKey).not.toBe('explorer');
    // Wide open days always offer it.
    const open = VOYAGES.filter((v) => v.theme === 'Cargo Rush');
    expect(open.every((v) => contractFor({ id: 'explorer' }, v.world, v.seed) !== null)).toBe(true);
  });

  it('is a plain, deterministic spot: the same date always puts the buoy in the same place', () => {
    for (const v of explorers.slice(0, 6)) expect(getDailyVoyage(v.dateKey).contract?.marker).toEqual(v.contract?.marker);
  });
});

describe('evaluateContract', () => {
  const clean: Contract = { id: 'clean-captain', title: 'Clean Captain', label: 'x', goal: { metric: 'collisions', max: 0 }, marker: null };
  const steady: Contract = { id: 'steady-hands', title: 'Steady Hands', label: 'x', goal: { metric: 'peakSailTiltDeg', max: 8 }, marker: null };
  const precise: Contract = { id: 'precision-pilot', title: 'Precision Pilot', label: 'x', goal: { metric: 'dockQuality', min: 0.85 }, marker: null };
  const buoy: Contract = {
    id: 'explorer',
    title: 'Explorer',
    label: 'x',
    goal: null,
    marker: { s: 100, lateral: 3, x: 100, z: 3, radius: EXPLORER_RADIUS },
  };

  it('Clean Captain: met with no collision, missed with one', () => {
    expect(evaluateContract(clean, delivered({ collisions: 0 }), false)).toBe(true);
    expect(evaluateContract(clean, delivered({ collisions: 1 }), false)).toBe(false);
  });

  it('Steady Hands: met up to the limit, missed beyond it', () => {
    expect(evaluateContract(steady, delivered({ peakSailTiltDeg: 8 }), false)).toBe(true);
    expect(evaluateContract(steady, delivered({ peakSailTiltDeg: 8.01 }), false)).toBe(false);
  });

  it('Precision Pilot: met at the quality, missed under it', () => {
    expect(evaluateContract(precise, delivered({ dockQuality: 0.85 }), false)).toBe(true);
    expect(evaluateContract(precise, delivered({ dockQuality: 0.849 }), false)).toBe(false);
  });

  it('Explorer: met only if she passed the buoy', () => {
    expect(evaluateContract(buoy, delivered(), true)).toBe(true);
    expect(evaluateContract(buoy, delivered(), false)).toBe(false);
  });

  it('a lost or void run never meets a contract, even one it satisfied on the way', () => {
    for (const c of [clean, steady, precise]) expect(evaluateContract(c, delivered({}, false), true)).toBe(false);
    expect(evaluateContract(buoy, delivered({}, false), true)).toBe(false);
    expect(evaluateContract(clean, { success: true }, false)).toBe(false);
  });

  it('a damaged measurement is not a pass', () => {
    expect(evaluateContract(steady, delivered({ peakSailTiltDeg: Number.NaN }), false)).toBe(false);
    expect(evaluateContract(precise, delivered({ dockQuality: Number.NaN }), false)).toBe(false);
  });

  it('a contract with neither a limit nor a buoy is never met', () => {
    expect(evaluateContract({ ...clean, goal: null }, delivered(), true)).toBe(false);
  });

  it('is independent of the objective and the score: judging a contract changes nothing about either', async () => {
    const { scoreVoyage } = await import('./voyageScoring');
    const m = { ...delivered({ collisions: 1 }), totalCount: 7, droppedCount: 7, loadedCount: 7, lostCount: 0 } as const;
    expect(m.success).toBe(true);
    const before = JSON.stringify(m);
    evaluateContract(clean, m, false);
    expect(JSON.stringify(m)).toBe(before);
    expect(scoreVoyage).toBeTypeOf('function');
  });
});

describe('ContractWatch', () => {
  const marker = { s: 50, lateral: 0, x: 50, z: 0, radius: 4 };

  it('notes a pass within the radius, and a miss outside it', () => {
    const near = new ContractWatch(marker);
    for (let x = 0; x <= 100; x += 0.05) near.observe(x, 3.9);
    expect(near.reached).toBe(true);
    const far = new ContractWatch(marker);
    for (let x = 0; x <= 100; x += 0.05) far.observe(x, 4.5);
    expect(far.reached).toBe(false);
    expect(far.nearest).toBeCloseTo(4.5, 5);
  });

  it('never reaches with no marker, and ignores a damaged position', () => {
    const none = new ContractWatch(null);
    none.observe(0, 0);
    expect(none.reached).toBe(false);
    const w = new ContractWatch(marker);
    w.observe(Number.NaN, 0);
    w.observe(0, Number.POSITIVE_INFINITY);
    expect(w.nearest).toBe(Number.POSITIVE_INFINITY);
    expect(w.reached).toBe(false);
  });

  it('keeps the closest approach, so leaving the buoy again does not undo it', () => {
    const w = new ContractWatch(marker);
    w.observe(50, 1);
    w.observe(90, 0);
    expect(w.reached).toBe(true);
  });
});

describe('contracts can be met in the physics simulation', () => {
  it.each(WEEK)('a pilot bot meets every kind of contract the day of %s may offer', (key) => {
    const v = getDailyVoyage(key);
    const theme = need(WEEK_RHYTHM[new Date(`${key}T00:00:00Z`).getUTCDay()]);
    const plain = solveRoute(v.world);
    // The day's own contract is always one of the buildable kinds.
    expect(v.contract, key).not.toBeNull();
    for (const spec of theme.contracts) {
      const contract = contractFor(spec, v.world, v.seed);
      // A river too narrow to need a detour offers no Explorer buoy (see the narrow-river test).
      if (!contract) {
        expect(spec.id, key).toBe('explorer');
        continue;
      }
      let solved = plain;
      const watch = new ContractWatch(contract.marker);
      if (contract.marker) {
        const grid = solveGrid(v.world.route);
        solved = solveRoute(v.world, { row: Math.round(contract.marker.s / grid.ds), k: Math.round(contract.marker.lateral / SOLVE_LATERAL_STEP) });
        expect(solved.solvable, `${key} ${contract.id}`).toBe(true);
      }
      let met = false;
      // The best of the bot's three ways of loading and steering, as the daily-solvable test allows.
      for (const variant of [0, 2, 3]) {
        const w = contract.marker ? new ContractWatch(contract.marker) : watch;
        const run = sailVoyage(v, variant, solved, (d) => {
          const p = d.sim.ferry.position;
          w.observe(p.x, p.z);
        });
        if (run.measurements.success && run.measurements.lostCount === 0 && evaluateContract(contract, run.measurements, w.reached)) {
          met = true;
          break;
        }
      }
      expect(met, `${key} ${spec.id} (${contract.label})`).toBe(true);
    }
  }, 600_000);
});
