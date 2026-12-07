import type { RunMeasurements } from './rules';
import type { ObjectiveMetric } from './voyageDaily';

/**
 * The Captain's Contract: one optional extra goal a day, beside the day's
 * objective. A contract is part of the voyage (it is made by the generator and
 * is covered by the river's fingerprint), but it never changes the score, the
 * stars, the attempts or whether a run counts: it only says "met" or "missed".
 *
 * This module is pure. It holds the shapes and the judging; the generator
 * (voyageDaily.ts) chooses the day's contract.
 */

export type ContractId = 'clean-captain' | 'steady-hands' | 'precision-pilot' | 'explorer';

/** A buoy to sail past. `s` and `lateral` place it on the river, `x`/`z` in the world. */
export type ContractMarker = { s: number; lateral: number; x: number; z: number; radius: number };

/** A limit on one measurement of the finished run. */
export type ContractGoal = { metric: ObjectiveMetric; min?: number; max?: number };

/**
 * One contract. Exactly one of `goal` (judged from the run's measurements) and
 * `marker` (judged from where the ferry sailed) is set.
 */
export type Contract = {
  id: ContractId;
  /** Short name, e.g. "Steady Hands". */
  title: string;
  /** What to do, in a plain sentence. */
  label: string;
  goal: ContractGoal | null;
  marker: ContractMarker | null;
};

/** How close to the buoy the ferry's centre must pass, m. The river is never narrower than 7.5 m each side. */
export const EXPLORER_RADIUS = 4;

/**
 * Was the contract met? Only a delivered run can meet one (as with the
 * objective). `reached` says whether the ferry passed within the marker's
 * radius at any step of the run (see `ContractWatch`).
 */
export const evaluateContract = (contract: Contract, m: Pick<RunMeasurements, 'success' | 'voyage'>, reached: boolean): boolean => {
  if (!m.success || !m.voyage) return false;
  if (contract.marker) return reached;
  const goal = contract.goal;
  if (!goal) return false;
  const v = m.voyage[goal.metric];
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (goal.min !== undefined && v < goal.min) return false;
  if (goal.max !== undefined && v > goal.max) return false;
  return true;
};

/**
 * Watches the ferry's position every simulation step and remembers whether she
 * ever passed within the marker's radius. It reads positions and never writes
 * to the simulation, so it cannot change a run; a replay of the same run
 * (same steps, same positions) gives the same answer.
 */
export class ContractWatch {
  readonly #marker: ContractMarker | null;
  #nearest = Number.POSITIVE_INFINITY;

  constructor(marker: ContractMarker | null) {
    this.#marker = marker;
  }

  /** Call once per step while under way, with the ferry's position. A non-finite position is ignored. */
  observe(x: number, z: number): void {
    const m = this.#marker;
    if (!m || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const d = Math.hypot(x - m.x, z - m.z);
    if (d < this.#nearest) this.#nearest = d;
  }

  get reached(): boolean {
    return this.#marker !== null && this.#nearest <= this.#marker.radius;
  }

  /** Metres from the buoy at the closest approach so far (Infinity before any step, or with no marker). */
  get nearest(): number {
    return this.#nearest;
  }
}
