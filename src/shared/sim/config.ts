/**
 * Physics configuration for Ferry Tilt.
 *
 * Units are SI: metres, kilograms, seconds, newtons.
 *
 * Everything that changes simulation outcomes lives here and is versioned by
 * PHYSICS_VERSION. A daily challenge records the version it was played with so
 * scores from different physics revisions are never compared.
 */

/** 2: sea conditions, Drop Anchor, fragile breakage and four new cargo types. */
export const PHYSICS_VERSION = 'ft-physics-2';

export type Vec3Tuple = readonly [number, number, number];

export type SimConstants = {
  /** Fixed physics step in seconds. */
  dt: number;
  /** Gravitational acceleration, m/s^2 (negative = down). */
  gravity: number;
  /** Gauss-Seidel solver iterations per step. Higher = stiffer stacks. */
  solverIterations: number;
  /** Most physics steps run for one rendered frame before time is dropped. */
  maxSubSteps: number;
  /** Longest frame delta (s) fed to the accumulator; longer frames are clamped. */
  maxFrameDelta: number;
};

export const SIM: SimConstants = {
  dt: 1 / 60,
  gravity: -9.81,
  solverIterations: 20,
  maxSubSteps: 5,
  maxFrameDelta: 0.1,
};

/**
 * Simplified water model. The water surface is y = 0 plus a gentle travelling
 * swell. Buoyancy uses an effective density (see docs/PHYSICS.md for why it is
 * lower than real water: it trades realism for visible, readable tilt).
 */
export type WaterParams = {
  /** Effective fluid density, kg/m^3. */
  density: number;
  /** Swell amplitude, m. */
  swellAmplitude: number;
  /** Swell wavelength, m. */
  swellWavelength: number;
  /** Swell period, s. */
  swellPeriod: number;
  /** Swell travel direction, radians around +Y from +X. */
  swellDirection: number;
  /** Vertical damping per m^2 of submerged waterplane, N·s/m per m^2. */
  heaveDamping: number;
  /** Horizontal drag on the hull, N·s/m (scaled by submerged fraction). */
  hullDrag: number;
  /** Rotational drag on the hull, N·m·s/rad (scaled by submerged fraction). */
  hullAngularDrag: number;
};

export const WATER: WaterParams = {
  density: 160,
  swellAmplitude: 0.025,
  swellWavelength: 16,
  swellPeriod: 4.2,
  swellDirection: 0.6,
  heaveDamping: 200,
  hullDrag: 900,
  hullAngularDrag: 300,
};

export type FerryParams = {
  /** Hull half extents (x = length, y = height, z = beam), m. */
  halfExtents: Vec3Tuple;
  /** Hull mass, kg. */
  mass: number;
  /** Centre of mass offset from the hull's geometric centre (ballast), m. */
  centerOfMass: Vec3Tuple;
  /** Buoyancy sample grid on the hull bottom: points along x, points along z. */
  buoyancyGrid: readonly [number, number];
  /** Height of the raised rim around the deck, m. 0 disables the rim. */
  rimHeight: number;
  /** Rim thickness, m. */
  rimThickness: number;
  /** Deck surface friction coefficient (combined multiplicatively with cargo). */
  friction: number;
  /** Deck restitution (combined multiplicatively with cargo). */
  restitution: number;
  /** Mooring spring that keeps the ferry near x = z = 0, N/m. */
  mooringStiffness: number;
  /** Mooring damping, N·s/m. */
  mooringDamping: number;
  /** Mooring yaw spring, N·m/rad. */
  yawStiffness: number;
  /** Mooring yaw damping, N·m·s/rad. */
  yawDamping: number;
  /** cannon-es per-body damping (fraction of velocity lost per second). */
  linearDamping: number;
  angularDamping: number;
};

export const FERRY: FerryParams = {
  halfExtents: [2.2, 0.35, 1.5],
  mass: 380,
  centerOfMass: [0, -0.12, 0],
  buoyancyGrid: [5, 3],
  rimHeight: 0.09,
  rimThickness: 0.08,
  friction: 0.85,
  restitution: 0.3,
  mooringStiffness: 1400,
  mooringDamping: 900,
  yawStiffness: 6000,
  yawDamping: 3500,
  linearDamping: 0.05,
  angularDamping: 0.08,
};

/** Rules thresholds. Tuned with tools/tune.tune.ts, documented in docs/PHYSICS.md. */
export type RulesParams = {
  /** Cargo items per challenge. */
  cargoCount: number;
  /** Seconds the ferry must survive after the final item lands. */
  holdSeconds: number;
  /** Tilt (deg) beyond which the capsize timer runs. */
  capsizeTiltDeg: number;
  /** Seconds beyond capsizeTiltDeg before the run is lost. */
  capsizeGraceSeconds: number;
  /** Tilt (deg) that loses immediately: the ferry is past recovery. */
  capsizeInstantTiltDeg: number;
  /** A cargo item whose centre drops below this y (m) is overboard. */
  overboardY: number;
  /** A cargo item further than this from the ferry centre (m, horizontal) is overboard. */
  overboardRadius: number;
};

export const RULES: RulesParams = {
  cargoCount: 7,
  holdSeconds: 5,
  capsizeTiltDeg: 38,
  capsizeGraceSeconds: 0.8,
  capsizeInstantTiltDeg: 75,
  overboardY: -1.2,
  overboardRadius: 7,
};

export const secondsToSteps = (seconds: number, dt: number = SIM.dt): number =>
  Math.round(seconds / dt);
