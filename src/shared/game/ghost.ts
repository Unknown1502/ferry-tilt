import { projectToRoute, type Route } from '../sim/voyage';

/**
 * The personal ghost: the pose of the ferry along its best run, sampled a few
 * times a second, kept as whole numbers and drawn later as a translucent copy.
 * It is a picture of a run, never an input to the simulation: nothing here is
 * read by the physics, so a ghost can never touch the live ferry or its cargo.
 *
 * A track is stored in the player's own browser, so it is untrusted when it
 * is read back: `parseGhostTrack` checks its shape and `makeGhost` checks it
 * against the river it claims to have sailed.
 */

/** Schema version of a stored track. A track of another version is ignored. */
export const GHOST_VERSION = 1;
/** Simulation steps between two samples (60 steps a second, so four samples a second). */
export const GHOST_STRIDE = 15;
/** A run is at most five minutes, so at most 1200 samples plus the closing one. */
export const GHOST_MAX_SAMPLES = 1300;
/** The longest run a track may describe, in simulation steps. */
export const GHOST_MAX_STEPS = (GHOST_MAX_SAMPLES - 1) * GHOST_STRIDE;

const MAX_SCORE = 1000;
/** Positions are stored in centimetres; nothing real is 10 km from the origin. */
const MAX_COORD_CM = 1_000_000;
const MAX_YAW_MRAD = 3142;
const MAX_ROLL_DDEG = 900;
/** Most the ferry may move between two samples (a quarter second), m. Her top speed is 3 m/s plus a current. */
const MAX_JUMP = 8;
/** How far past the bank a sample may be, m. The ferry's centre stays inside the banks, so this only covers rounding to whole centimetres and the projection onto a bend. */
const BANK_SLACK = 1;
/** Longest voyage id a track may carry (the store keeps the same limit). */
export const GHOST_MAX_ID = 60;
/** How far a sample may fall back along the river, m (a current can push her a little). */
const BACKSLIP = 3;
/** The first sample is near the start of the river and the last near the quay, m. */
const END_SLACK = 20;

/** The ferry as the ghost draws her. Angles in radians. */
export type GhostPose = { x: number; z: number; yaw: number; roll: number };

export type GhostTrack = {
  v: typeof GHOST_VERSION;
  /** The voyage's id, which carries the fingerprint of its river. */
  id: string;
  /** Score of the run this track came from, 1..1000. */
  score: number;
  /** Steps the run took from cast-off to berth. */
  steps: number;
  /** Per sample: x (cm), z (cm), yaw (milliradians), roll (tenths of a degree). */
  pts: number[];
};

/** A track that has been checked against its river, with each sample's distance along it. */
export type Ghost = { track: GhostTrack; s: readonly number[] };

const wrap = (a: number): number => {
  let x = (a + Math.PI) % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x - Math.PI;
};

/** Samples for a track of `steps` steps: one every stride, and one at the end. */
const sampleCount = (steps: number): number => Math.ceil(steps / GHOST_STRIDE) + 1;

const encode = (p: GhostPose): number[] => {
  const roll = Math.max(-MAX_ROLL_DDEG, Math.min(MAX_ROLL_DDEG, Math.round(((p.roll * 180) / Math.PI) * 10)));
  return [Math.round(p.x * 100), Math.round(p.z * 100), Math.round(wrap(p.yaw) * 1000), roll];
};

/** Collects the poses of a run as it sails. */
export class GhostRecorder {
  #pts: number[] = [];
  #last: GhostPose | null = null;
  #lastStep = -1;
  #bad = false;

  /** Call once per step while under way, with `sailStep` counted from cast-off (the step that ends the run included). */
  sample(sailStep: number, pose: GhostPose): void {
    if (![pose.x, pose.z, pose.yaw, pose.roll].every(Number.isFinite)) {
      this.#bad = true;
      return;
    }
    this.#last = pose;
    this.#lastStep = sailStep;
    if (sailStep % GHOST_STRIDE === 0 && this.#pts.length / 4 <= GHOST_MAX_SAMPLES) this.#pts.push(...encode(pose));
  }

  /** The finished track, or null if the run cannot be kept (a bad number, no score, too long, never sailed). */
  finish(id: string, score: number, sailSteps: number): GhostTrack | null {
    if (this.#bad || this.#last === null || this.#lastStep !== sailSteps) return null;
    if (!Number.isSafeInteger(sailSteps) || sailSteps < 1 || sailSteps > GHOST_MAX_STEPS) return null;
    if (!Number.isFinite(score) || Math.round(score) < 1) return null;
    const pts = [...this.#pts];
    // A run that ends between two strides still gets its final pose.
    if (sailSteps % GHOST_STRIDE !== 0) pts.push(...encode(this.#last));
    if (pts.length !== sampleCount(sailSteps) * 4) return null;
    return { v: GHOST_VERSION, id, score: Math.min(MAX_SCORE, Math.round(score)), steps: sailSteps, pts };
  }
}

/** A named own field of an untrusted object (never one inherited through the prototype chain). */
const field = (value: object, key: string): unknown => (Object.prototype.hasOwnProperty.call(value, key) ? Reflect.get(value, key) : undefined);
const inRange = (v: unknown, limit: number): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= limit;

/** A stored track, if it has exactly the shape the recorder writes and belongs to voyage `id`. */
export const parseGhostTrack = (value: unknown, id: string): GhostTrack | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (id.length === 0 || id.length > GHOST_MAX_ID) return null;
  if (field(value, 'v') !== GHOST_VERSION || field(value, 'id') !== id) return null;
  const score = field(value, 'score');
  const steps = field(value, 'steps');
  const pts = field(value, 'pts');
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > MAX_SCORE) return null;
  if (typeof steps !== 'number' || !Number.isSafeInteger(steps) || steps < 1 || steps > GHOST_MAX_STEPS) return null;
  if (!Array.isArray(pts) || pts.length !== sampleCount(steps) * 4) return null;
  const out: number[] = [];
  for (let i = 0; i < pts.length; i += 4) {
    const x: unknown = pts[i];
    const z: unknown = pts[i + 1];
    const yaw: unknown = pts[i + 2];
    const roll: unknown = pts[i + 3];
    if (!inRange(x, MAX_COORD_CM) || !inRange(z, MAX_COORD_CM) || !inRange(yaw, MAX_YAW_MRAD) || !inRange(roll, MAX_ROLL_DDEG)) return null;
    out.push(x, z, yaw, roll);
  }
  return { v: GHOST_VERSION, id, score, steps, pts: out };
};

/**
 * Check a track against the river it claims to have sailed: every sample is
 * inside the banks, the ferry never moves faster than she can, never sails
 * back up the river, and starts and ends at its two ends.
 */
export const makeGhost = (track: GhostTrack, route: Route): Ghost | null => {
  const n = track.pts.length / 4;
  if (n < 2) return null;
  const s: number[] = [];
  let px = 0;
  let pz = 0;
  for (let i = 0; i < n; i++) {
    const x = (track.pts[i * 4] ?? 0) / 100;
    const z = (track.pts[i * 4 + 1] ?? 0) / 100;
    const at = projectToRoute(route, x, z);
    if (Math.abs(at.lateral) > at.halfWidth + BANK_SLACK) return null;
    if (i > 0) {
      if (Math.hypot(x - px, z - pz) > MAX_JUMP) return null;
      if (at.s < (s[i - 1] ?? 0) - BACKSLIP) return null;
      // Along the river she cannot advance faster than she can move either (two reaches of a hairpin can lie close together).
      if (at.s > (s[i - 1] ?? 0) + MAX_JUMP + BACKSLIP) return null;
    }
    s.push(at.s);
    px = x;
    pz = z;
  }
  if ((s[0] ?? Infinity) > END_SLACK || (s[n - 1] ?? 0) < route.length - END_SLACK) return null;
  return { track, s };
};

export type GhostSnapshot = GhostPose & {
  /** Distance along the river, m. */
  s: number;
  /** True once the run it records is over (the ghost then waits at the quay). */
  done: boolean;
};

/** Time of sample `i`, in steps: every stride, and the run's last step for the closing one. */
const timeOf = (g: Ghost, i: number): number => Math.min(i * GHOST_STRIDE, g.track.steps);

/** Where the ghost is `steps` steps after cast-off. */
export const ghostAt = (g: Ghost, steps: number): GhostSnapshot => {
  const n = g.track.pts.length / 4;
  const t = Math.max(0, steps);
  const done = t >= g.track.steps;
  const i = done ? n - 1 : Math.min(n - 2, Math.floor(t / GHOST_STRIDE));
  const j = Math.min(n - 1, i + 1);
  const t0 = timeOf(g, i);
  const t1 = timeOf(g, j);
  const f = done || t1 <= t0 ? (done ? 1 : 0) : Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
  const at = (k: number, o: number): number => g.track.pts[k * 4 + o] ?? 0;
  const lerp = (o: number): number => at(i, o) + (at(j, o) - at(i, o)) * f;
  const yawA = at(i, 2) / 1000;
  const yawB = at(j, 2) / 1000;
  return {
    x: lerp(0) / 100,
    z: lerp(1) / 100,
    yaw: yawA + wrap(yawB - yawA) * f,
    roll: ((lerp(3) / 10) * Math.PI) / 180,
    s: (g.s[i] ?? 0) + ((g.s[j] ?? 0) - (g.s[i] ?? 0)) * f,
    done,
  };
};

/** Metres the ghost is ahead of a ferry at `liveS` metres along the river `steps` steps after cast-off (negative: behind). */
export const ghostGap = (g: Ghost, steps: number, liveS: number): number => ghostAt(g, steps).s - liveS;
