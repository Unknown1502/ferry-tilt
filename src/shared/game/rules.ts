import { RULES, SIM, type RulesParams } from '../sim/config';
import { HELM } from '../sim/voyage';
import { isCargoId, type CargoId } from './cargo';

/**
 * `ready` and `sailing` exist only in a voyage: loaded and waiting to cast off,
 * and under way to the berth.
 */
export type Phase = 'aiming' | 'falling' | 'holding' | 'ready' | 'sailing' | 'won' | 'lost';
/** `hold`: the classic game (load, then keep her level). `voyage`: load, then sail to the berth. */
export type RunMode = 'hold' | 'voyage';
/**
 * 'broken': fragile cargo was smashed.
 * 'wrecked': the hull took too many hard hits (voyage only).
 * 'timeout': the voyage never berthed (voyage only).
 * 'invalid': the physics state became non-finite, so the run is void and never scored.
 */
export type LossReason = 'capsized' | 'overboard' | 'broken' | 'wrecked' | 'timeout' | 'invalid';

/** A lean past this many degrees that the ferry recovers from counts as a near miss. */
export const NEAR_MISS_DEG = 25;
/** ...once she is back under this tilt. */
export const NEAR_MISS_RECOVERED_DEG = 15;

/** A player action, recorded so the run can be replayed and validated. */
export type DropRecord = {
  cargoId: CargoId;
  x: number;
  z: number;
  quarterTurns: number;
  /** Simulation step at which the item was released. */
  step: number;
};

/** The player dropped the anchor before this simulation step. */
export type AnchorRecord = { action: 'anchor'; step: number };

/** The player cast off from Port A before this simulation step. */
export type DepartRecord = { action: 'depart'; step: number };

/** The helm changed before this step: steer -1 left, 0 straight, +1 right; brake on or off. */
export type HelmRecord = { action: 'helm'; step: number; steer: -1 | 0 | 1; brake: boolean };

/** Everything a player does in a run, in a replayable form. */
export type RunAction = DropRecord | AnchorRecord | DepartRecord | HelmRecord;

const isStep = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** An AnchorRecord from untrusted data, or null. */
export const parseAnchorRecord = (value: unknown): AnchorRecord | null => {
  if (typeof value !== 'object' || value === null || !('action' in value) || !('step' in value)) return null;
  return value.action === 'anchor' && isStep(value.step) ? { action: 'anchor', step: value.step } : null;
};

/** A DepartRecord from untrusted data, or null. */
export const parseDepartRecord = (value: unknown): DepartRecord | null => {
  if (typeof value !== 'object' || value === null || !('action' in value) || !('step' in value)) return null;
  return value.action === 'depart' && isStep(value.step) ? { action: 'depart', step: value.step } : null;
};

/** A HelmRecord from untrusted data, or null. */
export const parseHelmRecord = (value: unknown): HelmRecord | null => {
  if (typeof value !== 'object' || value === null) return null;
  if (!('action' in value && 'step' in value && 'steer' in value && 'brake' in value)) return null;
  const { action, step, steer, brake } = value;
  if (action !== 'helm' || !isStep(step) || typeof brake !== 'boolean') return null;
  if (steer !== -1 && steer !== 0 && steer !== 1) return null;
  return { action: 'helm', step, steer, brake };
};

/**
 * The replayable action log of a finished run in step order: its drops, the
 * anchor, and (on a voyage) the departure and every helm change.
 */
export const actionLog = (m: {
  drops: readonly DropRecord[];
  anchorStep: number | null;
  departStep?: number | null;
  helm?: readonly HelmRecord[];
}): RunAction[] => {
  const log: RunAction[] = [...m.drops];
  const insert = (action: RunAction) => {
    const at = log.findIndex((a) => a.step > action.step);
    log.splice(at === -1 ? log.length : at, 0, action);
  };
  if (m.anchorStep !== null) insert({ action: 'anchor', step: m.anchorStep });
  if (m.departStep !== undefined && m.departStep !== null) insert({ action: 'depart', step: m.departStep });
  for (const h of m.helm ?? []) insert(h);
  return log;
};

/**
 * A DropRecord from untrusted data (a stored or submitted action log), or null
 * if any field is missing, of the wrong type, non-finite or out of range.
 */
export const parseDropRecord = (value: unknown): DropRecord | null => {
  if (typeof value !== 'object' || value === null) return null;
  if (!('cargoId' in value && 'x' in value && 'z' in value && 'quarterTurns' in value && 'step' in value)) return null;
  const { cargoId, x, z, quarterTurns, step } = value;
  if (!isCargoId(cargoId)) return null;
  if (typeof x !== 'number' || !Number.isFinite(x) || typeof z !== 'number' || !Number.isFinite(z)) return null;
  if (typeof quarterTurns !== 'number' || !Number.isInteger(quarterTurns) || quarterTurns < 0 || quarterTurns > 3) {
    return null;
  }
  if (typeof step !== 'number' || !Number.isSafeInteger(step) || step < 0) return null;
  return { cargoId, x, z, quarterTurns, step };
};

/** Per dropped item, in drop order. `broken` is only ever true for fragile cargo. */
export type CargoStatus = { landed: boolean; lost: boolean; broken?: boolean };

/** What the rules need to know about a voyage each step. */
export type VoyageObservation = {
  departed: boolean;
  /** Berthed: aligned, slow and in the berth, held long enough. */
  docked: boolean;
  /** Hull integrity, 0..100. */
  hull: number;
  collisions: number;
  /** Metres sailed since departure. */
  distance: number;
  /** How well she berthed, 0..1 (0 until docked). */
  dockQuality: number;
};

export type StepObservation = {
  step: number;
  /** True once the simulation holds a non-finite value (see FerrySim.fault). */
  physicsFault: boolean;
  tiltDeg: number;
  cargo: readonly CargoStatus[];
  /** Present in a voyage run. */
  voyage?: VoyageObservation;
};

/** What the voyage part of a run measured. Present only in a voyage run. */
export type VoyageMeasurements = {
  departStep: number | null;
  helm: HelmRecord[];
  /** Steps under way. */
  sailSteps: number;
  distance: number;
  collisions: number;
  hullPercent: number;
  docked: boolean;
  /** 0..1, 0 unless docked. */
  dockQuality: number;
  /** Peak tilt while under way, degrees. */
  peakSailTiltDeg: number;
  /** RMS tilt while under way, degrees. */
  rmsSailTiltDeg: number;
};

/** Raw measurements kept with every result so the score formula can be revised. */
export type RunMeasurements = {
  success: boolean;
  reason: LossReason | null;
  totalCount: number;
  droppedCount: number;
  /** Landed on the ferry and never went overboard. */
  loadedCount: number;
  lostCount: number;
  /** Peak tilt over the whole run, degrees. */
  peakTiltDeg: number;
  /** Peak tilt during the survival hold, degrees. */
  peakHoldTiltDeg: number;
  /** RMS tilt during the survival hold, degrees. */
  rmsHoldTiltDeg: number;
  /** Tilt on the last observed step, degrees. */
  finalTiltDeg: number;
  /** Seconds survived after the final item landed. */
  holdSeconds: number;
  /** Steps observed in this run. */
  steps: number;
  /** Times she leaned past NEAR_MISS_DEG and came back under NEAR_MISS_RECOVERED_DEG. */
  nearMisses: number;
  /** Step before which the anchor was dropped, or null if it was not used. */
  anchorStep: number | null;
  drops: DropRecord[];
  /** Voyage runs only. */
  voyage?: VoyageMeasurements;
};

/**
 * Pure game rules. Knows nothing about rendering or the physics engine: it
 * consumes one observation per fixed step and the player's drop actions.
 *
 *   aiming --drop--> falling --item lands--> aiming (items remain)
 *                                        \-> holding (that was the 7th)
 *   holding --hold time elapsed--> won
 *   any live phase --capsize | item overboard | invalid physics--> lost
 *
 * In a voyage run the last landing leads to `ready` instead of `holding`:
 *
 *   ready --depart--> sailing --berthed--> won
 *   sailing --wrecked hull | too long under way--> lost
 */
export class RunRules {
  readonly cargoIds: readonly CargoId[];
  readonly #rules: RulesParams;
  readonly #holdSteps: number;
  readonly #graceSteps: number;
  readonly #mode: RunMode;
  readonly #timeoutSteps: number;

  phase: Phase = 'aiming';
  selected: CargoId | null = null;
  holdStartStep: number | null = null;

  #remaining: CargoId[] = [];
  #drops: DropRecord[] = [];
  #overTiltSince: number | null = null;
  #lastStatus: readonly CargoStatus[] = [];
  #reason: LossReason | null = null;
  #peakTilt = 0;
  #peakHoldTilt = 0;
  #holdSumSq = 0;
  #holdSamples = 0;
  #finalTilt = 0;
  #lastStep = 0;
  #firstStep: number | null = null;
  #nearMisses = 0;
  #leaning = false;
  #anchorStep: number | null = null;
  #departStep: number | null = null;
  #helm: HelmRecord[] = [];
  #helmNow: { steer: -1 | 0 | 1; brake: boolean } = { steer: 0, brake: false };
  #sailPeak = 0;
  #sailSumSq = 0;
  #sailSamples = 0;
  #voyage: VoyageObservation | null = null;

  constructor(cargoIds: readonly CargoId[], rules: RulesParams = RULES, dt: number = SIM.dt, mode: RunMode = 'hold') {
    if (cargoIds.length !== rules.cargoCount) {
      throw new Error(`A run needs exactly ${rules.cargoCount} cargo items, got ${cargoIds.length}`);
    }
    for (const id of cargoIds) {
      if (!isCargoId(id)) throw new Error(`Unknown cargo id: ${String(id)}`);
    }
    // Each item is dropped once; replay validation depends on it.
    if (new Set(cargoIds).size !== cargoIds.length) throw new Error('A challenge lists a cargo item more than once');
    this.cargoIds = [...cargoIds];
    this.#rules = rules;
    this.#mode = mode;
    this.#timeoutSteps = Math.round(HELM.timeoutSeconds / dt);
    this.#holdSteps = Math.round(rules.holdSeconds / dt);
    this.#graceSteps = Math.round(rules.capsizeGraceSeconds / dt);
    this.reset();
  }

  reset(): void {
    this.phase = 'aiming';
    this.#remaining = [...this.cargoIds];
    this.selected = this.#remaining[0] ?? null;
    this.holdStartStep = null;
    this.#drops = [];
    this.#overTiltSince = null;
    this.#lastStatus = [];
    this.#reason = null;
    this.#peakTilt = 0;
    this.#peakHoldTilt = 0;
    this.#holdSumSq = 0;
    this.#holdSamples = 0;
    this.#finalTilt = 0;
    this.#lastStep = 0;
    this.#firstStep = null;
    this.#nearMisses = 0;
    this.#leaning = false;
    this.#anchorStep = null;
    this.#departStep = null;
    this.#helm = [];
    this.#helmNow = { steer: 0, brake: false };
    this.#sailPeak = 0;
    this.#sailSumSq = 0;
    this.#sailSamples = 0;
    this.#voyage = null;
  }

  remaining(): CargoId[] {
    return [...this.#remaining];
  }

  dropped(): DropRecord[] {
    return [...this.#drops];
  }

  get isOver(): boolean {
    return this.phase === 'won' || this.phase === 'lost';
  }

  /** Choose which remaining item to drop next. */
  select(id: CargoId): boolean {
    if (this.phase !== 'aiming' || !this.#remaining.includes(id)) return false;
    this.selected = id;
    return true;
  }

  canDrop(): boolean {
    return this.phase === 'aiming' && this.selected !== null;
  }

  /** Peak tilt so far, degrees. */
  get peakTiltDeg(): number {
    return this.#peakTilt;
  }

  /** Near misses so far this run (see RunMeasurements.nearMisses). */
  get nearMisses(): number {
    return this.#nearMisses;
  }

  /** Step at which the anchor was dropped this run, or null. */
  get anchorStep(): number | null {
    return this.#anchorStep;
  }

  /** The anchor can be dropped once per run, while the run is live. */
  canAnchor(): boolean {
    // A voyage has no anchor: she is under way, and the ferry's steering is the helm.
    return this.#mode !== 'voyage' && !this.isOver && this.#anchorStep === null;
  }

  /** Record the anchor drop before `step`. Returns null if it is not allowed now. */
  anchor(step: number): AnchorRecord | null {
    if (!this.canAnchor() || !isStep(step)) return null;
    this.#anchorStep = step;
    return { action: 'anchor', step };
  }

  /** Loaded and waiting to cast off (voyage runs). */
  canDepart(): boolean {
    return this.#mode === 'voyage' && this.phase === 'ready';
  }

  /** Cast off from Port A before `step`. Once, when ready; null otherwise. */
  depart(step: number): DepartRecord | null {
    if (!this.canDepart() || !isStep(step)) return null;
    this.#departStep = step;
    this.phase = 'sailing';
    return { action: 'depart', step };
  }

  /** Step at which she cast off, or null. */
  get departStep(): number | null {
    return this.#departStep;
  }

  /** Set the helm before `step`. A record is made only when it changes, and only under way. */
  helm(steer: -1 | 0 | 1, brake: boolean, step: number): HelmRecord | null {
    if (this.phase !== 'sailing' || !isStep(step)) return null;
    if (steer === this.#helmNow.steer && brake === this.#helmNow.brake) return null;
    this.#helmNow = { steer, brake };
    const record: HelmRecord = { action: 'helm', step, steer, brake };
    this.#helm.push(record);
    return record;
  }

  /** Release the selected item. Returns null if a drop is not allowed now. */
  drop(at: { x: number; z: number; quarterTurns: number }, step: number): DropRecord | null {
    if (!this.canDrop() || this.selected === null) return null;
    if (!Number.isFinite(at.x) || !Number.isFinite(at.z)) return null;
    const record: DropRecord = {
      cargoId: this.selected,
      x: at.x,
      z: at.z,
      quarterTurns: ((at.quarterTurns % 4) + 4) % 4,
      step,
    };
    this.#drops.push(record);
    const index = this.#remaining.indexOf(record.cargoId);
    this.#remaining.splice(index, 1);
    this.selected = this.#remaining[0] ?? null;
    this.phase = 'falling';
    return record;
  }

  /** Feed one fixed-step observation. */
  observe(obs: StepObservation): void {
    if (this.isOver) return;
    this.#firstStep ??= obs.step;
    this.#lastStep = obs.step;
    // Checked before anything is measured: values from a broken simulation must
    // not reach tilt peaks, cargo counts or the score.
    if (obs.physicsFault) return this.#lose('invalid');
    this.#lastStatus = obs.cargo;
    const tilt = Number.isFinite(obs.tiltDeg) ? obs.tiltDeg : 180;
    this.#finalTilt = tilt;
    this.#peakTilt = Math.max(this.#peakTilt, tilt);

    // Losses are checked before progress: a capsize on the winning step loses.
    // Cargo that falls off while she is going over (past the capsize angle on
    // this step and the one before, or past the instant angle) fell because
    // she was capsizing: report what the player saw. A one-step lurch past the
    // angle is still an overboard. Against what the ferry then did in the
    // following 4 s, this mislabels 8 of 149 tuning losses; calling every such
    // loss overboard mislabelled 15 (docs/PHYSICS.md).
    // Smashed cargo can never be delivered: the run is over the moment it breaks.
    if (obs.cargo.some((c) => c.broken === true)) return this.#lose('broken');
    if (obs.cargo.some((c) => c.lost)) {
      const goingOver =
        tilt >= this.#rules.capsizeInstantTiltDeg || (tilt > this.#rules.capsizeTiltDeg && this.#overTiltSince !== null);
      return this.#lose(goingOver ? 'capsized' : 'overboard');
    }
    if (tilt >= this.#rules.capsizeInstantTiltDeg) return this.#lose('capsized');
    if (tilt >= NEAR_MISS_DEG) {
      this.#leaning = true;
    } else if (this.#leaning && tilt < NEAR_MISS_RECOVERED_DEG) {
      this.#leaning = false;
      this.#nearMisses++;
    }
    if (tilt > this.#rules.capsizeTiltDeg) {
      this.#overTiltSince ??= obs.step;
      if (obs.step - this.#overTiltSince + 1 >= this.#graceSteps) return this.#lose('capsized');
    } else {
      this.#overTiltSince = null;
    }

    if (obs.voyage) this.#voyage = obs.voyage;
    if (this.phase === 'sailing') {
      this.#sailPeak = Math.max(this.#sailPeak, tilt);
      this.#sailSumSq += tilt * tilt;
      this.#sailSamples++;
      const v = obs.voyage;
      if (v) {
        // Losses first, as everywhere: a wreck on the berthing step loses.
        if (v.hull <= 0) return this.#lose('wrecked');
        if (v.docked) {
          this.phase = 'won';
          return;
        }
      }
      if (this.#departStep !== null && obs.step - this.#departStep >= this.#timeoutSteps) return this.#lose('timeout');
    }

    if (this.phase === 'falling') {
      const last = obs.cargo[this.#drops.length - 1];
      if (last?.landed) {
        if (this.#remaining.length === 0) {
          if (this.#mode === 'voyage') {
            this.phase = 'ready';
          } else {
            this.phase = 'holding';
            this.holdStartStep = obs.step;
          }
        } else {
          this.phase = 'aiming';
        }
      }
    }

    if (this.phase === 'holding' && this.holdStartStep !== null) {
      // The landing step itself starts the clock; it is not a hold sample.
      if (obs.step > this.holdStartStep) {
        this.#peakHoldTilt = Math.max(this.#peakHoldTilt, tilt);
        this.#holdSumSq += tilt * tilt;
        this.#holdSamples++;
      }
      if (obs.step - this.holdStartStep >= this.#holdSteps) this.phase = 'won';
    }
  }

  measurements(): RunMeasurements {
    const lostCount = this.#lastStatus.filter((c) => c.lost).length;
    // A broken item landed but did not arrive: it is not loaded. (A break ends
    // the run as a loss, so no score changes; the result and share text do.)
    const loadedCount = this.#lastStatus.filter((c) => c.landed && !c.lost && c.broken !== true).length;
    const holdSteps =
      this.holdStartStep === null ? 0 : Math.min(this.#lastStep - this.holdStartStep, this.#holdSteps);
    return {
      success: this.phase === 'won',
      reason: this.#reason,
      totalCount: this.cargoIds.length,
      droppedCount: this.#drops.length,
      loadedCount,
      lostCount,
      peakTiltDeg: this.#peakTilt,
      peakHoldTiltDeg: this.#peakHoldTilt,
      rmsHoldTiltDeg: this.#holdSamples > 0 ? Math.sqrt(this.#holdSumSq / this.#holdSamples) : 0,
      finalTiltDeg: this.#finalTilt,
      holdSeconds: (holdSteps * this.#rules.holdSeconds) / this.#holdSteps,
      steps: this.#firstStep === null ? 0 : this.#lastStep - this.#firstStep + 1,
      nearMisses: this.#nearMisses,
      anchorStep: this.#anchorStep,
      drops: this.dropped(),
      ...(this.#mode === 'voyage' ? { voyage: this.#voyageMeasurements() } : {}),
    };
  }

  #voyageMeasurements(): VoyageMeasurements {
    const v = this.#voyage;
    return {
      departStep: this.#departStep,
      helm: [...this.#helm],
      sailSteps: this.#departStep === null ? 0 : Math.max(0, this.#lastStep - this.#departStep),
      distance: v?.distance ?? 0,
      collisions: v?.collisions ?? 0,
      hullPercent: v?.hull ?? 100,
      docked: v?.docked ?? false,
      dockQuality: v?.docked ? v.dockQuality : 0,
      peakSailTiltDeg: this.#sailPeak,
      rmsSailTiltDeg: this.#sailSamples > 0 ? Math.sqrt(this.#sailSumSq / this.#sailSamples) : 0,
    };
  }

  #lose(reason: LossReason): void {
    this.phase = 'lost';
    this.#reason = reason;
  }
}
