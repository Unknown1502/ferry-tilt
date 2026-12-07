import { FerrySim, type SimOptions } from './ferrySim';
import { RULES, SIM } from './config';
import {
  parseAnchorRecord,
  parseDepartRecord,
  parseDropRecord,
  parseHelmRecord,
  RunRules,
  type AnchorRecord,
  type DepartRecord,
  type DropRecord,
  type HelmRecord,
  type Phase,
  type RunMeasurements,
} from '../game/rules';
import { getCargoDef, type CargoId } from '../game/cargo';
import { clampToRect, placementRect } from '../game/placement';

/**
 * Couples the physics simulation and the game rules one fixed step at a time.
 * The client, the tests, the tuning bots and (later) the server replay all use
 * this class, so they all agree on exactly when observations and drops happen.
 * Agreement on the same JavaScript engine is exact; engines may differ in the
 * last bit of Math.sin/cos, so a replay recorded on another engine is not
 * guaranteed to reproduce (it then fails closed as invalid).
 */
export class RunDriver {
  readonly sim: FerrySim;
  readonly rules: RunRules;

  constructor(cargoIds: readonly CargoId[], options: SimOptions = {}) {
    this.sim = new FerrySim(options);
    this.rules = new RunRules(cargoIds, options.rules ?? RULES, options.sim?.dt ?? SIM.dt, options.voyage ? 'voyage' : 'hold');
  }

  /** Release the selected item at (x, z). Coordinates are clamped onto the deck. */
  drop(x: number, z: number, quarterTurns: number): DropRecord | null {
    const id = this.rules.selected;
    if (id === null || !this.rules.canDrop()) return null;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isInteger(quarterTurns)) return null;
    const turns = ((quarterTurns % 4) + 4) % 4;
    const at = clampToRect(placementRect(getCargoDef(id), turns, this.sim.ferryParams), x, z);
    const record = this.rules.drop({ x: at.x, z: at.z, quarterTurns: turns }, this.sim.stepIndex);
    if (record) this.sim.spawnCargo(record.cargoId, record.x, record.z, record.quarterTurns);
    return record;
  }

  /** Drop the anchor before the next step. Once per run, while it is live. */
  anchor(): AnchorRecord | null {
    if (!this.rules.canAnchor()) return null;
    const record = this.rules.anchor(this.sim.stepIndex);
    if (record) this.sim.dropAnchor();
    return record;
  }

  /** Cast off from Port A before the next step (voyage only, once everything is loaded). */
  depart(): DepartRecord | null {
    const record = this.rules.depart(this.sim.stepIndex);
    if (record && !this.sim.depart()) return null;
    return record;
  }

  /**
   * Set the helm before the next step. Returns a record when it changed (and
   * she is under way), null when it did not or she has not cast off.
   */
  helm(steer: -1 | 0 | 1, brake: boolean): HelmRecord | null {
    const record = this.rules.helm(steer, brake, this.sim.stepIndex);
    if (record) this.sim.setHelm(steer, brake);
    return record;
  }

  /** Advance physics one fixed step, then let the rules observe the result. */
  step(): void {
    this.sim.step();
    if (!this.rules.isOver) {
      const v = this.sim.voyageStatus;
      this.rules.observe({
        step: this.sim.stepIndex,
        physicsFault: this.sim.fault !== null,
        tiltDeg: this.sim.tiltDeg(),
        cargo: this.sim.cargoStatus(),
        ...(v
          ? {
              voyage: {
                departed: v.departed,
                docked: v.dock.docked,
                hull: v.hull,
                collisions: v.collisions,
                distance: v.distance,
                dockQuality: v.dock.quality,
              },
            }
          : {}),
      });
    }
  }
}

/** Ten minutes of simulated play. */
export const DEFAULT_REPLAY_MAX_STEPS = 60 * 60 * 10;
/** Hard ceiling on a replay budget (30 simulated minutes), so a caller can never ask for an endless loop. */
export const MAX_REPLAY_STEPS = 60 * 60 * 30;

export type ReplayDiagnostics = {
  /** Steps simulated before the replay stopped. */
  steps: number;
  actionsApplied: number;
  actionsRecorded: number;
  phase: Phase;
};

type ReplaySnapshot = ReturnType<FerrySim['snapshot']>;

/**
 * Only 'won' and 'lost' carry measurements, so code that scores a replay
 * cannot be handed one that is invalid, incomplete or cut short.
 */
export type ReplayResult =
  | {
      status: 'won' | 'lost';
      measurements: RunMeasurements;
      snapshot: ReplaySnapshot;
      diagnostics: ReplayDiagnostics;
    }
  | {
      /** The log is malformed, illegal, does not reproduce, or the physics broke. */
      status: 'invalid';
      reason: string;
      /** Index of the offending action, or null when no single action is at fault. */
      actionIndex: number | null;
      snapshot: ReplaySnapshot;
      diagnostics: ReplayDiagnostics;
    }
  | {
      /**
       * 'incomplete': every action was applied but the run still waits for a drop.
       * 'step-budget-exhausted': the budget ran out with the run still in progress.
       */
      status: 'incomplete' | 'step-budget-exhausted';
      reason: string;
      snapshot: ReplaySnapshot;
      diagnostics: ReplayDiagnostics;
    };

/**
 * Re-simulate a run from its recorded drop actions, failing closed.
 *
 * The action log is untrusted: every entry is parsed. Drops must name a
 * distinct item from this challenge, with finite in-range values and strictly
 * increasing steps. At most one anchor record may appear, at any step; it is
 * applied before a drop recorded for the same step (both happen before that
 * step is simulated, so their order does not change the outcome). Each action must then be legal at its step and reproduce
 * the recorded position exactly. A run that ends with actions left over, never
 * ends, or breaks the physics is never reported as won or lost.
 */
export const replayRun = (
  cargoIds: readonly CargoId[],
  actions: unknown,
  options: SimOptions = {},
  maxSteps: number = DEFAULT_REPLAY_MAX_STEPS
): ReplayResult => {
  if (!Number.isSafeInteger(maxSteps) || maxSteps < 0 || maxSteps > MAX_REPLAY_STEPS) {
    throw new RangeError(`maxSteps must be an integer from 0 to ${MAX_REPLAY_STEPS}, got ${maxSteps}`);
  }
  const driver = new RunDriver(cargoIds, options);
  // The log arrives decoded from untrusted JSON: anything but a list is invalid.
  const log: readonly unknown[] = Array.isArray(actions) ? actions : [];
  let applied = 0;
  const state = () => ({
    snapshot: driver.sim.snapshot(),
    diagnostics: {
      steps: driver.sim.stepIndex,
      actionsApplied: applied,
      actionsRecorded: log.length,
      phase: driver.rules.phase,
    },
  });
  const invalid = (reason: string, actionIndex: number | null): ReplayResult => ({
    status: 'invalid',
    reason,
    actionIndex,
    ...state(),
  });
  if (!Array.isArray(actions)) return invalid('the action log is not a list', null);

  // 1. Validate the whole log before simulating anything. The challenge's items
  //    are distinct (RunRules enforces it), which also bounds a valid log at one
  //    drop per item plus one anchor.
  //    A hole in a sparse list reads as undefined and fails parsing.
  const drops: DropRecord[] = [];
  /** Position of each drop in the log, for error reports. */
  const dropIndex: number[] = [];
  let anchor: { step: number; index: number } | null = null;
  let depart: { step: number; index: number } | null = null;
  const helms: Array<{ record: HelmRecord; index: number }> = [];
  for (const [i, raw] of log.entries()) {
    const anchorRecord = parseAnchorRecord(raw);
    if (anchorRecord) {
      if (anchor) return invalid(`action ${i} drops the anchor a second time`, i);
      anchor = { step: anchorRecord.step, index: i };
      continue;
    }
    const departRecord = parseDepartRecord(raw);
    if (departRecord) {
      if (!options.voyage) return invalid(`action ${i} departs, but this challenge has no voyage`, i);
      if (depart) return invalid(`action ${i} departs a second time`, i);
      depart = { step: departRecord.step, index: i };
      continue;
    }
    const helmRecord = parseHelmRecord(raw);
    if (helmRecord) {
      if (!options.voyage) return invalid(`action ${i} steers, but this challenge has no voyage`, i);
      const before = helms[helms.length - 1];
      if (before && helmRecord.step <= before.record.step) {
        return invalid(`action ${i} at step ${helmRecord.step} does not come after step ${before.record.step}`, i);
      }
      helms.push({ record: helmRecord, index: i });
      continue;
    }
    const drop = parseDropRecord(raw);
    if (!drop) return invalid(`action ${i} is malformed, non-finite or out of range`, i);
    if (!driver.rules.cargoIds.includes(drop.cargoId)) {
      return invalid(`action ${i} drops ${drop.cargoId}, which is not in this challenge`, i);
    }
    if (drops.some((d) => d.cargoId === drop.cargoId)) return invalid(`action ${i} drops ${drop.cargoId} a second time`, i);
    const prev = drops[drops.length - 1];
    if (prev && drop.step <= prev.step) {
      return invalid(`action ${i} at step ${drop.step} does not come after step ${prev.step}`, i);
    }
    drops.push(drop);
    dropIndex.push(i);
  }

  // 2. Re-simulate, applying each action on exactly its recorded step.
  let dropsApplied = 0;
  let anchorApplied = false;
  let departApplied = false;
  let helmsApplied = 0;
  /** Log positions of the actions used so far. */
  const used = new Set<number>();
  while (!driver.rules.isOver && driver.sim.stepIndex < maxSteps) {
    if (anchor && !anchorApplied && anchor.step === driver.sim.stepIndex) {
      if (!driver.anchor()) return invalid(`action ${anchor.index}: the anchor cannot be dropped at step ${anchor.step}`, anchor.index);
      anchorApplied = true;
      used.add(anchor.index);
      applied++;
    }
    if (depart && !departApplied && depart.step === driver.sim.stepIndex) {
      if (!driver.depart()) {
        return invalid(`action ${depart.index}: she cannot depart at step ${depart.step} (${driver.rules.phase})`, depart.index);
      }
      departApplied = true;
      used.add(depart.index);
      applied++;
    }
    const nextHelm = helms[helmsApplied];
    if (nextHelm && nextHelm.record.step === driver.sim.stepIndex) {
      if (!driver.helm(nextHelm.record.steer, nextHelm.record.brake)) {
        return invalid(`action ${nextHelm.index}: the helm cannot be set at step ${nextHelm.record.step} (${driver.rules.phase})`, nextHelm.index);
      }
      helmsApplied++;
      used.add(nextHelm.index);
      applied++;
    }
    const action = drops[dropsApplied];
    if (action && action.step === driver.sim.stepIndex) {
      const at = dropIndex[dropsApplied] ?? dropsApplied;
      if (!driver.rules.select(action.cargoId)) {
        return invalid(`action ${at}: ${action.cargoId} cannot be chosen at step ${action.step} (${driver.rules.phase})`, at);
      }
      const rec = driver.drop(action.x, action.z, action.quarterTurns);
      if (!rec) return invalid(`action ${at}: a drop is not allowed at step ${action.step}`, at);
      if (rec.x !== action.x || rec.z !== action.z) {
        return invalid(`action ${at} is outside the area a player can drop into`, at);
      }
      dropsApplied++;
      used.add(at);
      applied++;
    }
    driver.step();
  }
  // Every entry of a log that got this far is a valid action, so the total is its length.
  const total = log.length;

  // 3. Classify. Only a finished run with every action used is a result.
  if (driver.rules.isOver) {
    const m = driver.rules.measurements();
    if (m.reason === 'invalid') {
      const f = driver.sim.fault;
      return invalid(`the physics state became non-finite${f ? ` at step ${f.step} (${f.field})` : ''}`, null);
    }
    if (applied < total) {
      // The anchor, departure and helm can sit anywhere in the log, so the
      // actions used need not be a prefix of it: report the first never reached.
      const unreached = log.findIndex((_, i) => !used.has(i));
      return invalid(
        `${total - applied} action(s) recorded after the run ended at step ${driver.sim.stepIndex}`,
        unreached === -1 ? null : unreached
      );
    }
    return { status: m.success ? 'won' : 'lost', measurements: m, ...state() };
  }
  if (applied === total && (driver.rules.phase === 'aiming' || driver.rules.phase === 'ready')) {
    return {
      status: 'incomplete',
      reason:
        driver.rules.phase === 'ready'
          ? 'everything is loaded but the log never casts off'
          : `the log ends after ${dropsApplied} of ${driver.rules.cargoIds.length} drops and the run never finished`,
      ...state(),
    };
  }
  return {
    status: 'step-budget-exhausted',
    reason: `stopped at the ${maxSteps}-step limit (${driver.rules.phase}, ${total - applied} action(s) not reached)`,
    ...state(),
  };
};
