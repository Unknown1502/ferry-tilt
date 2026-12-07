/**
 * Difficulty calibration for the daily Captain's Contracts, for tests and the
 * tuning notes only (never imported by the game). It sails a deterministic set
 * of daily voyages with the pilot bot and records, for each day, whether the
 * voyage was delivered and whether the day's contract was met.
 *
 * A bot is a rough, repeatable pilot. Its results show that a contract is
 * *possible* and roughly where it sits; they are not a substitute for playtests
 * with people, and nothing here changes a limit or the scoring by itself.
 */
import { evaluateContract, type Contract } from './contract';
import { sailVoyage } from './voyageBot.testkit';
import { ARCHETYPES, evaluateObjective, getDailyVoyage, solveGrid, solveRoute, SOLVE_LATERAL_STEP, type Archetype, type DailyVoyage } from './voyageDaily';

/** The bot's three ways of loading and steering (the same as the daily-solvable test). */
export const BOT_VARIANTS: readonly number[] = [0, 2, 3];

export type FixtureRun = {
  variant: number;
  delivered: boolean;
  objectiveMet: boolean;
  contractMet: boolean;
  /** What the contract measures, in its own unit (or the closest approach to the buoy, m). */
  value: number;
  /** Positive when the limit was cleared by that much (m for the buoy, otherwise in the metric's unit). */
  margin: number;
  /** The contract said "met" while an independent recomputation says it was not. */
  falseSuccess: boolean;
};

export type Fixture = {
  dateKey: string;
  archetype: Archetype;
  contract: Contract['id'];
  /** The buoy has a way through the river that passes it (always checked for an Explorer day). */
  reachable: boolean;
  runs: FixtureRun[];
};

const dayKey = (offset: number): string => new Date(Date.UTC(2026, 11, 1 + offset)).toISOString().slice(0, 10);

/**
 * `perArchetype` dates for each of the five archetypes, taken in date order from
 * a 180-day window, preferring a day whose contract kind that archetype has not
 * had yet so every kind is exercised on several archetypes.
 */
export const fixtureDates = (perArchetype = 7): string[] => {
  const days = Array.from({ length: 180 }, (_, i) => getDailyVoyage(dayKey(i)));
  const out: string[] = [];
  for (const archetype of ARCHETYPES) {
    const of = days.filter((v) => v.archetype === archetype);
    const seen = new Set<string>();
    const chosen: DailyVoyage[] = [];
    for (const v of of) {
      const kind = v.contract?.id ?? 'none';
      if (!seen.has(kind) && chosen.length < perArchetype) {
        seen.add(kind);
        chosen.push(v);
      }
    }
    for (const v of of) if (chosen.length < perArchetype && !chosen.includes(v)) chosen.push(v);
    out.push(...chosen.map((v) => v.dateKey));
  }
  return out.sort();
};

/** The contract's own measurement for a finished run, recomputed from the raw measurements and the ferry's positions. */
const judge = (contract: Contract, nearest: number, run: ReturnType<typeof sailVoyage>) => {
  const m = run.measurements;
  const delivered = m.success && m.lostCount === 0;
  if (contract.marker) {
    const value = nearest;
    return { value, margin: contract.marker.radius - nearest, honest: delivered && nearest <= contract.marker.radius };
  }
  const goal = contract.goal;
  const raw = goal && m.voyage ? m.voyage[goal.metric] : Number.NaN;
  if (!goal || typeof raw !== 'number' || !Number.isFinite(raw)) return { value: Number.NaN, margin: Number.NEGATIVE_INFINITY, honest: false };
  const under = goal.max !== undefined ? goal.max - raw : Number.POSITIVE_INFINITY;
  const over = goal.min !== undefined ? raw - goal.min : Number.POSITIVE_INFINITY;
  const margin = Math.min(under, over);
  return { value: raw, margin, honest: delivered && margin >= 0 };
};

export const runFixture = (dateKey: string, variants: readonly number[] = BOT_VARIANTS): Fixture => {
  const v = getDailyVoyage(dateKey);
  const contract = v.contract;
  if (!contract) throw new Error(`${dateKey} has no contract`);
  let solved = solveRoute(v.world);
  let reachable = solved.solvable;
  if (contract.marker) {
    const grid = solveGrid(v.world.route);
    solved = solveRoute(v.world, { row: Math.round(contract.marker.s / grid.ds), k: Math.round(contract.marker.lateral / SOLVE_LATERAL_STEP) });
    reachable = solved.solvable;
  }
  const runs: FixtureRun[] = [];
  for (const variant of variants) {
    let nearest = Number.POSITIVE_INFINITY;
    let watchReached = false;
    const marker = contract.marker;
    const run = sailVoyage(v, variant, solved, (d) => {
      const p = d.sim.ferry.position;
      if (marker) {
        // Independent of ContractWatch: plain distance to the buoy at every step.
        const dist = Math.hypot(p.x - marker.x, p.z - marker.z);
        if (dist < nearest) nearest = dist;
        if (dist <= marker.radius) watchReached = true;
      }
    });
    const m = run.measurements;
    const delivered = m.success && m.lostCount === 0;
    const contractMet = evaluateContract(contract, m, watchReached);
    const j = judge(contract, nearest, run);
    runs.push({
      variant,
      delivered,
      objectiveMet: evaluateObjective(v.objective, m),
      contractMet,
      value: j.value,
      margin: j.margin,
      falseSuccess: contractMet && !j.honest,
    });
  }
  return { dateKey, archetype: v.archetype, contract: contract.id, reachable, runs };
};

export type Summary = {
  fixtures: number;
  byArchetype: Record<string, number>;
  /** Fixtures where at least one bot variant met the contract / delivered the voyage. */
  contractMetRate: number;
  deliveredRate: number;
  /** Over every individual bot run. */
  runContractRate: number;
  runDeliveredRate: number;
  falseSuccesses: number;
  unreachable: number;
  /** Days where a variant delivered the voyage and still never met the contract (the bot calls it too hard). */
  tooHard: string[];
  /** Days where every delivering variant met the contract with a wide margin (the bot calls it free). */
  tooEasy: string[];
};

const rate = (a: number, b: number): number => (b === 0 ? 0 : Math.round((a / b) * 1000) / 1000);

export const summarize = (fixtures: readonly Fixture[]): Summary => {
  const byArchetype: Record<string, number> = {};
  for (const f of fixtures) byArchetype[f.archetype] = (byArchetype[f.archetype] ?? 0) + 1;
  const runs = fixtures.flatMap((f) => f.runs);
  const tooHard: string[] = [];
  const tooEasy: string[] = [];
  for (const f of fixtures) {
    const delivering = f.runs.filter((r) => r.delivered);
    if (delivering.length > 0 && !f.runs.some((r) => r.contractMet)) tooHard.push(f.dateKey);
    if (delivering.length >= 2 && delivering.every((r) => r.contractMet && r.margin > 0) && f.contract !== 'explorer' && f.contract !== 'clean-captain') {
      // A limit the bot clears every time with more than a third of the limit to spare is not much of a goal.
      if (delivering.every((r) => r.margin >= Math.abs(r.value) * 0.5)) tooEasy.push(f.dateKey);
    }
  }
  return {
    fixtures: fixtures.length,
    byArchetype,
    contractMetRate: rate(fixtures.filter((f) => f.runs.some((r) => r.contractMet)).length, fixtures.length),
    deliveredRate: rate(fixtures.filter((f) => f.runs.some((r) => r.delivered)).length, fixtures.length),
    runContractRate: rate(runs.filter((r) => r.contractMet).length, runs.length),
    runDeliveredRate: rate(runs.filter((r) => r.delivered).length, runs.length),
    falseSuccesses: runs.filter((r) => r.falseSuccess).length,
    unreachable: fixtures.filter((f) => !f.reachable).length,
    tooHard,
    tooEasy,
  };
};
