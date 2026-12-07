import type { WaterSurface } from './buoyancy';

/**
 * Daily sea conditions. Each is deterministic: forces and wave timing are
 * functions of simulation time only (never a wall clock or a random draw at
 * run time), so a recorded run replays exactly.
 *
 * Headings are directions in the water plane, radians around +Y from +X, the
 * same convention as WaterParams.swellDirection. +Z points toward the camera.
 */
export type SeaCondition =
  | { kind: 'calm' }
  | {
      /** Water flowing past the hull pushes its keel sideways and holds her at a steady list. */
      kind: 'current';
      /** Direction the water flows. */
      heading: number;
      /** Push on the hull, N. */
      force: number;
    }
  | {
      /** Single big crests that roll under the ferry at a fixed interval. */
      kind: 'waves';
      /** Direction the crests travel. */
      heading: number;
      /** Crest height above the normal swell, m. */
      height: number;
      /** Seconds between crests reaching the ferry. */
      period: number;
      /** Seconds into the run when the first crest reaches the ferry. */
      firstAt: number;
    }
  | {
      /** A wet deck: cargo grips it less. */
      kind: 'slippery';
      /** Deck friction coefficient, replacing FerryParams.friction. */
      deckFriction: number;
    };

export type SeaKind = SeaCondition['kind'];

export const CALM: SeaCondition = { kind: 'calm' };

/**
 * Lever arm of the current's push below the ferry's centre of mass, m: the
 * hull and rudder's centre of lateral resistance, plus the mooring line's pull
 * at deck level. The push times this lever is the steady heeling moment.
 */
export const CURRENT_LEVER = 1;

/** Crest speed, m/s. Slow enough to watch one cross the water. */
export const WAVE_SPEED = 3.5;
/** Crest half-width, m: about half the ferry's beam, so one side lifts before the other. */
export const WAVE_WIDTH = 1.4;
/** A crest is announced this long before it reaches the ferry, s. */
export const WAVE_WARNING_SECONDS = 2.5;

/** Seconds into the run when crest `index` (0-based) reaches the ferry's centre. */
export const waveArrival = (sea: Extract<SeaCondition, { kind: 'waves' }>, index: number): number =>
  sea.firstAt + index * sea.period;

/** The crest closest in time to `t` (the only one that matters: they are far apart). */
const nearestWave = (sea: Extract<SeaCondition, { kind: 'waves' }>, t: number): number =>
  Math.max(0, Math.round((t - sea.firstAt) / sea.period));

/**
 * Height of the wave train at (x, z) at time t, on top of the swell: a sech²
 * crest travelling along the heading, centred on the ferry at its arrival time.
 */
export const waveHeight = (sea: Extract<SeaCondition, { kind: 'waves' }>, x: number, z: number, t: number): number => {
  const arrival = waveArrival(sea, nearestWave(sea, t));
  const along = x * Math.cos(sea.heading) + z * Math.sin(sea.heading);
  const u = (along - WAVE_SPEED * (t - arrival)) / WAVE_WIDTH;
  // sech²(u); beyond |u| = 12 it is below 1e-10, and cosh would only grow.
  if (Math.abs(u) > 12) return 0;
  const c = Math.cosh(u);
  return sea.height / (c * c);
};

/** The water surface with the day's waves added (other conditions leave it unchanged). */
export const withSea = (surface: WaterSurface, sea: SeaCondition): WaterSurface => {
  if (sea.kind !== 'waves') return surface;
  return (x, z, t) => surface(x, z, t) + waveHeight(sea, x, z, t);
};

export type WaveStatus = {
  /** Seconds until the next crest reaches the ferry (0 while one is passing). */
  secondsToNext: number;
  /** Arrival time of that crest, seconds into the run. */
  arrival: number;
  /** True during the warning window before a crest. */
  warning: boolean;
};

/** Where the wave cycle stands at time t: for the HUD warning and the water shader. */
export const waveStatus = (sea: Extract<SeaCondition, { kind: 'waves' }>, t: number): WaveStatus => {
  let index = Math.max(0, Math.ceil((t - sea.firstAt) / sea.period));
  // A crest counts as "next" until it has passed the ferry's centre.
  if (waveArrival(sea, index) < t) index++;
  const arrival = waveArrival(sea, index);
  const secondsToNext = Math.max(0, arrival - t);
  return { secondsToNext, arrival, warning: secondsToNext <= WAVE_WARNING_SECONDS };
};

/** Unit vector (x, z) of a heading. */
export const headingVector = (heading: number): { x: number; z: number } => ({
  x: Math.cos(heading),
  z: Math.sin(heading),
});

/**
 * Drop Anchor: once per run the crew drops a sea anchor that damps the
 * ferry's roll and pitch for a few seconds. Damping opposes motion only, so it
 * calms rocking but never rights a ferry listing from a badly placed load.
 */
export const ANCHOR = {
  seconds: 6,
  /**
   * Extra roll and pitch damping while it holds, N·m·s/rad. Measured on a
   * 0.16-0.24 m crest: peak roll drops 40-45% with three items aboard and
   * about 20-25% when one off-centre item holds a list (docs/PHYSICS.md).
   */
  rollDamping: 3000,
} as const;
