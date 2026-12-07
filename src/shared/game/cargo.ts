import type { Vec3Tuple } from '../sim/config';

/**
 * Configuration-driven cargo registry.
 *
 * Each definition is expressed in the item's *geometric frame*: origin at the
 * middle of its rough bounding volume, +Y up, +X along its long side. The
 * physics body origin is the centre of mass, so the simulation offsets every
 * shape by `-centerOfMass`; the renderer does the same to its meshes.
 *
 * Masses are game masses, compressed from real-world values so the heaviest
 * item is ~50x the lightest (wider ratios destabilise the contact solver).
 */

export const CARGO_IDS = [
  'crate',
  'watermelon',
  'fridge',
  'anvil',
  'piano',
  'barrel',
  'safe',
  'duck',
  'plank',
  'chest',
  'keg',
  'vase',
  'ballast',
  'tall',
] as const;

export type CargoId = (typeof CARGO_IDS)[number];

export type CollisionShape =
  | { kind: 'box'; halfExtents: Vec3Tuple; offset: Vec3Tuple }
  | { kind: 'sphere'; radius: number; offset: Vec3Tuple }
  | { kind: 'cylinder'; radius: number; height: number; segments: number; offset: Vec3Tuple };

export type WeightClass = 1 | 2 | 3 | 4 | 5;

/** Behaviour a player has to plan around. Shown on the manifest and in the briefing. */
export type CargoTrait = 'rolls' | 'fragile' | 'ballast' | 'tall';

export const TRAIT_LABELS: Record<CargoTrait, string> = {
  rolls: 'Rolls',
  fragile: 'Fragile',
  ballast: 'Ballast',
  tall: 'Top-heavy',
};

/** One-line warning shown before the item is placed. */
export const TRAIT_WARNINGS: Record<CargoTrait, string> = {
  rolls: 'Rolls downhill across its length. Wedge it against cargo or keep the deck level.',
  fragile: 'Breaks if anything lands on it or it is knocked hard. Keep later drops away from it.',
  ballast: 'Very heavy and low. A short way off-centre it cancels a big list; at a rail it sinks that side.',
  tall: 'Top-heavy. It tips over long before the ferry does.',
};

export type CargoDef = {
  id: CargoId;
  name: string;
  emoji: string;
  /** kg */
  mass: number;
  friction: number;
  restitution: number;
  /** Fraction of linear velocity lost per second (cannon-es damping). */
  linearDamping: number;
  /** Fraction of angular velocity lost per second. Doubles as rolling resistance. */
  angularDamping: number;
  /** Collision shapes in the geometric frame. */
  shapes: readonly CollisionShape[];
  /** Centre of mass in the geometric frame. */
  centerOfMass: Vec3Tuple;
  /** Base colours, used by the procedural mesh builder. */
  palette: readonly string[];
  /** One-line flavour shown in the HUD. */
  blurb: string;
  /** Special behaviours (none for ordinary cargo). */
  traits?: readonly CargoTrait[];
  /**
   * Breaks when a new contact hits it faster than this (m/s, relative speed
   * along the contact normal). Only fragile cargo has it.
   */
  breakSpeed?: number;
  /**
   * The crane lowers this item closer before letting go (m between its bottom
   * and whatever is under it). Unset: the standard hang height for all cargo.
   */
  hangClearance?: number;
};

const O: Vec3Tuple = [0, 0, 0];

const DEFS: Record<CargoId, CargoDef> = {
  crate: {
    id: 'crate',
    name: 'Crate',
    emoji: '📦',
    mass: 22,
    friction: 0.75,
    restitution: 0.25,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'box', halfExtents: [0.4, 0.4, 0.4], offset: O }],
    centerOfMass: O,
    palette: ['#c98b4f', '#8a5a2e'],
    blurb: 'Honest. Square. Reliable.',
  },
  watermelon: {
    id: 'watermelon',
    name: 'Watermelon',
    emoji: '🍉',
    mass: 9,
    friction: 0.6,
    restitution: 0.3,
    linearDamping: 0.15,
    angularDamping: 0.75,
    shapes: [
      { kind: 'sphere', radius: 0.26, offset: [-0.09, 0, 0] },
      { kind: 'sphere', radius: 0.26, offset: [0.09, 0, 0] },
    ],
    centerOfMass: O,
    palette: ['#3e8e41', '#28602b', '#e24a4a'],
    blurb: 'Rolls when nobody is looking.',
  },
  fridge: {
    id: 'fridge',
    name: 'Fridge',
    emoji: '🧊',
    mass: 75,
    friction: 0.55,
    restitution: 0.15,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'box', halfExtents: [0.38, 0.9, 0.36], offset: O }],
    centerOfMass: [0, -0.3, 0],
    palette: ['#eef2f4', '#a9b6bf', '#5b6b75'],
    blurb: 'Tall, heavy at the bottom, full of yoghurt.',
  },
  anvil: {
    id: 'anvil',
    name: 'Anvil',
    emoji: '⚒️',
    mass: 95,
    friction: 0.5,
    restitution: 0.05,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [
      { kind: 'box', halfExtents: [0.22, 0.09, 0.15], offset: [0, -0.14, 0] },
      { kind: 'box', halfExtents: [0.12, 0.06, 0.1], offset: [0, 0.01, 0] },
      { kind: 'box', halfExtents: [0.36, 0.08, 0.14], offset: [0.04, 0.15, 0] },
    ],
    centerOfMass: [0, -0.02, 0],
    palette: ['#4a4f57', '#7d848d'],
    blurb: 'Small. Dense. Unimpressed.',
  },
  piano: {
    id: 'piano',
    name: 'Grand Piano',
    emoji: '🎹',
    mass: 150,
    friction: 0.5,
    restitution: 0.1,
    linearDamping: 0.05,
    angularDamping: 0.12,
    shapes: [
      { kind: 'box', halfExtents: [0.75, 0.21, 0.65], offset: [0, 0.29, 0] },
      { kind: 'box', halfExtents: [0.06, 0.29, 0.06], offset: [-0.6, -0.21, 0.52] },
      { kind: 'box', halfExtents: [0.06, 0.29, 0.06], offset: [0.6, -0.21, 0.52] },
      { kind: 'box', halfExtents: [0.06, 0.29, 0.06], offset: [0.25, -0.21, -0.52] },
    ],
    centerOfMass: [0, 0.18, 0.04],
    palette: ['#1d1f24', '#f4f1e8', '#c9a227'],
    blurb: 'Three spindly legs. One terrible idea.',
  },
  barrel: {
    id: 'barrel',
    name: 'Oil Barrel',
    emoji: '🛢️',
    mass: 45,
    friction: 0.6,
    restitution: 0.2,
    linearDamping: 0.05,
    angularDamping: 0.2,
    shapes: [{ kind: 'cylinder', radius: 0.3, height: 0.88, segments: 12, offset: O }],
    centerOfMass: [0, -0.12, 0],
    palette: ['#c0392b', '#7f2318'],
    blurb: 'Half full. Sloshes ominously.',
  },
  safe: {
    id: 'safe',
    name: 'Bank Safe',
    emoji: '🔐',
    mass: 130,
    friction: 0.6,
    restitution: 0.05,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'box', halfExtents: [0.35, 0.375, 0.35], offset: O }],
    centerOfMass: O,
    palette: ['#2f3a45', '#c9a227', '#55626e'],
    blurb: 'Contents: unknown. Weight: yes.',
  },
  duck: {
    id: 'duck',
    name: 'Rubber Duck',
    emoji: '🦆',
    mass: 3,
    friction: 0.9,
    restitution: 0.85,
    linearDamping: 0.2,
    angularDamping: 0.3,
    shapes: [
      { kind: 'box', halfExtents: [0.3, 0.17, 0.22], offset: [0, -0.12, 0] },
      { kind: 'sphere', radius: 0.17, offset: [0.17, 0.2, 0] },
    ],
    centerOfMass: [0, -0.1, 0],
    palette: ['#ffd23f', '#ff8c1a', '#1d1f24'],
    blurb: 'Giant. Bouncy. Morally neutral.',
  },
  plank: {
    id: 'plank',
    name: 'Long Plank',
    emoji: '🪵',
    mass: 16,
    friction: 0.7,
    restitution: 0.2,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'box', halfExtents: [1.2, 0.06, 0.16], offset: O }],
    centerOfMass: O,
    palette: ['#d9a066', '#a8743f'],
    blurb: 'Bridges gaps. Creates new ones.',
  },
  chest: {
    id: 'chest',
    name: 'Treasure Chest',
    emoji: '💰',
    mass: 60,
    friction: 0.65,
    restitution: 0.15,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'box', halfExtents: [0.45, 0.31, 0.3], offset: O }],
    centerOfMass: [0, -0.1, 0],
    palette: ['#7b4a26', '#c9a227', '#4a2c16'],
    blurb: 'Full of gold. Mostly gold. Some sand.',
  },
  keg: {
    id: 'keg',
    name: 'Rolling Barrel',
    emoji: '🛞',
    mass: 40,
    friction: 0.6,
    restitution: 0.1,
    linearDamping: 0.05,
    // Rolling resistance: it still rolls on a few degrees of tilt, but on a
    // level deck it loses about a third of its speed every 2 s instead of
    // coasting to the rail (personalities.test.ts).
    angularDamping: 0.35,
    // Lying on its side along +X: a row of spheres rolls cleanly across its
    // length (a faceted cylinder would bump along) and cannot roll along it.
    shapes: [
      { kind: 'sphere', radius: 0.27, offset: [-0.22, 0, 0] },
      { kind: 'sphere', radius: 0.27, offset: [0, 0, 0] },
      { kind: 'sphere', radius: 0.27, offset: [0.22, 0, 0] },
    ],
    centerOfMass: O,
    palette: ['#a0612f', '#5b3a1d', '#b9bec4'],
    blurb: 'Lies on its side. Goes wherever the deck slopes.',
    traits: ['rolls'],
  },
  vase: {
    id: 'vase',
    name: 'Fragile Vase',
    emoji: '🏺',
    mass: 12,
    friction: 0.7,
    restitution: 0.05,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'cylinder', radius: 0.2, height: 0.66, segments: 10, offset: O }],
    centerOfMass: [0, -0.08, 0],
    palette: ['#2f6fb0', '#f4f1e8', '#c9a227'],
    blurb: 'Ming dynasty, probably. Handle with care.',
    traits: ['fragile'],
    breakSpeed: 3.2,
    hangClearance: 0.3,
  },
  ballast: {
    id: 'ballast',
    name: 'Heavy Ballast',
    emoji: '🧱',
    mass: 120,
    friction: 0.8,
    restitution: 0.05,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'box', halfExtents: [0.5, 0.11, 0.36], offset: O }],
    centerOfMass: O,
    palette: ['#5d6168', '#3c3f44', '#e0b43a'],
    blurb: 'Pig iron. Low, wide and very heavy.',
    traits: ['ballast'],
  },
  tall: {
    id: 'tall',
    name: 'Tall Container',
    emoji: '🗄️',
    mass: 50,
    friction: 0.65,
    restitution: 0.1,
    linearDamping: 0.05,
    angularDamping: 0.1,
    shapes: [{ kind: 'box', halfExtents: [0.32, 0.75, 0.32], offset: O }],
    // Packed from the top down: the centre of mass sits above the middle. On a
    // still deck it tips at about 21 degrees (the fridge holds past 30).
    centerOfMass: [0, 0.12, 0],
    palette: ['#2e8a6e', '#1f5f4c', '#f0e6c8'],
    blurb: 'Stacked to the lid. Heavy at the top.',
    traits: ['tall'],
  },
};

export const isCargoId = (value: unknown): value is CargoId =>
  CARGO_IDS.some((id) => id === value);

export const getCargoDef = (id: CargoId): CargoDef => DEFS[id];

export const allCargoDefs = (): CargoDef[] => CARGO_IDS.map((id) => DEFS[id]);

export const hasTrait = (def: CargoDef, trait: CargoTrait): boolean => def.traits?.includes(trait) ?? false;

/** 1 = feather ... 5 = massive. Used for HUD weight pips. */
export const weightClass = (mass: number): WeightClass => {
  if (mass < 5) return 1;
  if (mass < 30) return 2;
  if (mass < 55) return 3;
  if (mass < 110) return 4;
  return 5;
};

export const WEIGHT_LABELS: Record<WeightClass, string> = {
  1: 'Feather',
  2: 'Light',
  3: 'Medium',
  4: 'Heavy',
  5: 'Massive',
};

export type Bounds = { min: Vec3Tuple; max: Vec3Tuple };

const shapeBounds = (shape: CollisionShape): Bounds => {
  const [ox, oy, oz] = shape.offset;
  if (shape.kind === 'box') {
    const [hx, hy, hz] = shape.halfExtents;
    return { min: [ox - hx, oy - hy, oz - hz], max: [ox + hx, oy + hy, oz + hz] };
  }
  if (shape.kind === 'sphere') {
    const r = shape.radius;
    return { min: [ox - r, oy - r, oz - r], max: [ox + r, oy + r, oz + r] };
  }
  const r = shape.radius;
  const h = shape.height / 2;
  return { min: [ox - r, oy - h, oz - r], max: [ox + r, oy + h, oz + r] };
};

/** Axis-aligned bounds of all collision shapes, in the geometric frame. */
export const cargoBounds = (def: CargoDef): Bounds => {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const shape of def.shapes) {
    const b = shapeBounds(shape);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i] ?? Infinity, b.min[i] ?? Infinity);
      max[i] = Math.max(max[i] ?? -Infinity, b.max[i] ?? -Infinity);
    }
  }
  return { min, max };
};

/**
 * Horizontal half-size of an item's footprint after `quarterTurns` 90° yaw
 * rotations, measured from the centre of mass (the body origin).
 */
export const footprint = (
  def: CargoDef,
  quarterTurns: number
): { minX: number; maxX: number; minZ: number; maxZ: number } => {
  const { min, max } = cargoBounds(def);
  const [cx, , cz] = def.centerOfMass;
  // Extents relative to the centre of mass.
  const x0 = min[0] - cx;
  const x1 = max[0] - cx;
  const z0 = min[2] - cz;
  const z1 = max[2] - cz;
  // Yaw by +90° about +Y maps (x, z) -> (z, -x).
  switch (((quarterTurns % 4) + 4) % 4) {
    case 1:
      return { minX: z0, maxX: z1, minZ: -x1, maxZ: -x0 };
    case 2:
      return { minX: -x1, maxX: -x0, minZ: -z1, maxZ: -z0 };
    case 3:
      return { minX: -z1, maxX: -z0, minZ: x0, maxZ: x1 };
    default:
      return { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
  }
};

/** Distance from the centre of mass down to the lowest collision point. */
export const bottomOffset = (def: CargoDef): number => def.centerOfMass[1] - cargoBounds(def).min[1];

/** Distance from the centre of mass up to the highest collision point. */
export const topOffset = (def: CargoDef): number => cargoBounds(def).max[1] - def.centerOfMass[1];
