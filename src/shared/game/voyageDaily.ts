import { CARGO_IDS, getCargoDef, type CargoId } from './cargo';
import { PHYSICS_VERSION, RULES } from '../sim/config';
import type { SimOptions } from '../sim/ferrySim';
import {
  CLEARANCE,
  FERRY_RADIUS,
  VOYAGE_PHYSICS_VERSION,
  buildRoute,
  offsetPoint,
  projectToRoute,
  routePoint,
  type CurrentZone,
  type Obstacle,
  type Route,
  type SegmentShape,
  type StormZone,
  type VoyageSimConfig,
} from '../sim/voyage';
import { dayNumber, fitsLimits, hashSeed, mulberry32 } from './daily';
import type { RunMeasurements } from './rules';
import { VOYAGE_SCORING_VERSION } from './voyageScoring';
import { EXPLORER_RADIUS, type Contract, type ContractId } from './contract';

/**
 * The daily voyage: one river, one cargo list, one set of hazards and one
 * objective per UTC date, the same for every player. Everything below is a
 * function of the date key and VOYAGE_VERSION alone (no clock, no unseeded
 * random): see voyageDaily.test.ts for the 120-day sweep that proves it.
 */

/**
 * Version of the voyage generator. Bump it whenever the catalog, the plans, the
 * cargo pool or the hazard strengths change: the same date then yields a new
 * voyage with a new id, and results saved under the old id are never mixed in.
 */
export const VOYAGE_VERSION = 1;

/** Everything that makes one day's river what it is, and nothing that merely describes it. */
export type RiverContent = Pick<DailyVoyage, 'seed' | 'fallback' | 'ports' | 'cargoIds' | 'objective' | 'contract' | 'segments'> &
  Pick<DailyVoyage, 'voyagePhysicsVersion' | 'physicsVersion' | 'scoringVersion'> &
  Pick<VoyageSimConfig, 'obstacles' | 'currents' | 'storms'>;

/**
 * A short fingerprint of the generated river (layout, hazards, cargo, ports,
 * objective and the physics and scoring versions it was made under), so two
 * builds that disagree about a day's river never share an id. Numbers are
 * rounded to a millimetre so no engine's last digit can split two equal rivers.
 * It detects version skew; it is not a security boundary.
 */
export const riverFingerprint = (river: RiverContent): string =>
  hashSeed(JSON.stringify(gameplayIdentity(river), (_key, value: unknown) => (typeof value === 'number' ? Math.round(value * 1000) / 1000 : value)))
    .toString(16)
    .padStart(8, '0');

/**
 * What the fingerprint hashes: the rules of the river, with presentation copy
 * removed. An objective's or a contract's `label` and `title` are words shown to
 * the player (and may be reworded or translated); what the player must achieve
 * is its id, the measured quantity and the limit, or the buoy's place and
 * radius. Changing a rule changes the id; rewording one does not.
 */
const gameplayIdentity = (river: RiverContent) => {
  const { objective, contract, ...rest } = river;
  return {
    ...rest,
    objective: { id: objective.id, metric: objective.metric, min: objective.min, max: objective.max },
    contract: contract ? { id: contract.id, goal: contract.goal, marker: contract.marker } : null,
  };
};

/**
 * The id of the voyage a version of the generator makes for a date:
 * `fv<version>-<date>-<fingerprint of the river>`. It is made by running the
 * generator, so a client agrees with the server only when it generates the same river.
 */
export const voyageIdFor = (dateKey: string, version: number = VOYAGE_VERSION): string => getDailyVoyage(dateKey, version).id;

// ------------------------------------------------------------------ the catalog

export type SegmentKind =
  | 'harbor'
  | 'wide-river'
  | 'curved-passage'
  | 'narrow-channel'
  | 'obstacle-section'
  | 'hazard-section'
  | 'docking-approach';

/** Where an obstacle may stand in a segment: `at` is 0..1 along it, `lateral` is a fraction of the half-width. */
export type Socket = { at: number; lateral: number; kind: 'rock' | 'pier'; radius: number };

export type HazardSpec =
  | { type: 'current'; mode: 'cross'; force: number }
  | { type: 'storm'; radius: number; height: number };

export type SegmentDef = {
  id: string;
  kind: SegmentKind;
  label: string;
  length: number;
  /** Size of the bend, radians. A plan gives it a direction. 0 for a straight piece. */
  turn: number;
  /** Corridor half-width where the piece begins and ends, m: the entry and exit that pieces must agree on. */
  halfWidthStart: number;
  halfWidthEnd: number;
  sockets: readonly Socket[];
  hazard?: HazardSpec;
};

/** Open water is 10 m either side of the centre line, a narrow channel 5.5 m. */
const OPEN = 10;
const NARROW = 5.5;

const seg = (def: SegmentDef): [string, SegmentDef] => [def.id, def];

export const SEGMENT_CATALOG: Readonly<Record<string, SegmentDef>> = Object.fromEntries([
  seg({ id: 'harbor', kind: 'harbor', label: 'Harbour mouth', length: 24, turn: 0, halfWidthStart: OPEN, halfWidthEnd: OPEN, sockets: [] }),
  seg({ id: 'wide-river', kind: 'wide-river', label: 'Open river', length: 60, turn: 0, halfWidthStart: OPEN, halfWidthEnd: OPEN, sockets: [] }),
  seg({ id: 'wide-bend', kind: 'curved-passage', label: 'River bend', length: 56, turn: 0.7, halfWidthStart: OPEN, halfWidthEnd: OPEN, sockets: [] }),
  seg({ id: 'narrows', kind: 'narrow-channel', label: 'Narrows', length: 28, turn: 0, halfWidthStart: OPEN, halfWidthEnd: NARROW, sockets: [] }),
  seg({ id: 'narrow-channel', kind: 'narrow-channel', label: 'Narrow channel', length: 56, turn: 0, halfWidthStart: NARROW, halfWidthEnd: NARROW, sockets: [] }),
  seg({ id: 'narrow-bend', kind: 'narrow-channel', label: 'Narrow bend', length: 44, turn: 0.6, halfWidthStart: NARROW, halfWidthEnd: NARROW, sockets: [] }),
  seg({ id: 'widens', kind: 'narrow-channel', label: 'The channel opens', length: 28, turn: 0, halfWidthStart: NARROW, halfWidthEnd: OPEN, sockets: [] }),
  seg({
    id: 'reef',
    kind: 'obstacle-section',
    label: 'Rocky reach',
    length: 64,
    turn: 0,
    halfWidthStart: OPEN,
    halfWidthEnd: OPEN,
    sockets: [
      { at: 0.25, lateral: -0.45, kind: 'rock', radius: 1.6 },
      { at: 0.5, lateral: 0.4, kind: 'rock', radius: 1.8 },
      { at: 0.75, lateral: -0.3, kind: 'rock', radius: 1.5 },
    ],
  }),
  seg({
    id: 'bridge',
    kind: 'hazard-section',
    label: 'Narrow bridge',
    length: 36,
    turn: 0,
    halfWidthStart: OPEN,
    halfWidthEnd: OPEN,
    sockets: [
      { at: 0.5, lateral: -0.52, kind: 'pier', radius: 2.5 },
      { at: 0.5, lateral: 0.52, kind: 'pier', radius: 2.5 },
    ],
  }),
  seg({
    id: 'current-reach',
    kind: 'hazard-section',
    label: 'Crosscurrent',
    length: 64,
    turn: 0,
    halfWidthStart: OPEN,
    halfWidthEnd: OPEN,
    sockets: [],
    hazard: { type: 'current', mode: 'cross', force: 700 },
  }),
  seg({
    id: 'storm-reach',
    kind: 'hazard-section',
    label: 'Storm',
    length: 72,
    turn: 0,
    halfWidthStart: OPEN,
    halfWidthEnd: OPEN,
    sockets: [],
    hazard: { type: 'storm', radius: 24, height: 0.14 },
  }),
  seg({ id: 'docking-approach', kind: 'docking-approach', label: 'Docking approach', length: 40, turn: 0, halfWidthStart: OPEN, halfWidthEnd: 7.5, sockets: [] }),
]);

const def = (id: string): SegmentDef => {
  const found = SEGMENT_CATALOG[id];
  if (!found) throw new RangeError(`No such segment: ${id}`);
  return found;
};

/** May `next` follow `prev`? The banks must meet, a harbour only starts a voyage and a docking approach only ends one. */
export const compatible = (prev: SegmentDef, next: SegmentDef): boolean =>
  Math.abs(prev.halfWidthEnd - next.halfWidthStart) <= 0.5 && prev.kind !== 'docking-approach' && next.kind !== 'harbor';

// ------------------------------------------------------------------ validation

/** The tightest bend the ferry can follow: her turning circle at cruise is about 5 m, so 18 m leaves margin. */
export const MIN_BEND_RADIUS = 18;
/** Empty water kept in front of Port A and in front of the quay, m. */
export const HARBOUR_CLEAR = 16;
export const BERTH_CLEAR = 22;

const SOLVE_RADIUS = FERRY_RADIUS + CLEARANCE;
/** Sideways spacing of the solver's grid, m. */
export const SOLVE_LATERAL_STEP = 0.5;
const LATERAL_STEP = SOLVE_LATERAL_STEP;
const MAX_STEP_SHIFT = 0.75;

export type SolvedPath = { s: number; lateral: number; x: number; z: number };
export type Solved = { solvable: boolean; path: readonly SolvedPath[] };

/**
 * Is there a way through? A dynamic program over (distance along the river,
 * sideways offset): a cell is open if it is inside the banks and clear of every
 * obstacle by the ferry's radius plus a margin, and she may shift sideways at a
 * bounded slope between cells. It returns the straightest such path as a guide
 * (the bots steer by it). It ignores currents, which only push. With `via`
 * (a grid row and sideways cell) the path is forced through that cell, which
 * proves the cell can be reached and is clear of every obstacle.
 */
/** The solver's grid: `n` rows `ds` metres apart along the river. */
export const solveGrid = (route: Route): { n: number; ds: number } => {
  const n = Math.max(2, Math.round(route.length / 2));
  return { n, ds: route.length / n };
};

export const solveRoute = (world: VoyageSimConfig, via?: { row: number; k: number }): Solved => {
  const { route } = world;
  const { n, ds } = solveGrid(route);
  const halfSteps = (hw: number): number => Math.max(0, Math.floor((hw - SOLVE_RADIUS) / LATERAL_STEP + 1e-9));
  const maxK = Math.max(...Array.from({ length: n + 1 }, (_, i) => halfSteps(routePoint(route, i * ds).halfWidth)));
  const width = 2 * maxK + 1;
  const shift = Math.floor(MAX_STEP_SHIFT / LATERAL_STEP);
  const open = (i: number, k: number): boolean => {
    const s = i * ds;
    const hw = routePoint(route, s).halfWidth;
    if (Math.abs(k) > halfSteps(hw)) return false;
    // A forced waypoint: in its row only its own cell is open, so any path found passes through it.
    if (via && i === via.row && k !== via.k) return false;
    const p = offsetPoint(route, s, k * LATERAL_STEP);
    return world.obstacles.every((o) => Math.hypot(p.x - o.x, p.z - o.z) >= o.radius + SOLVE_RADIUS);
  };
  const INF = Number.POSITIVE_INFINITY;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(width).fill(INF));
  const from: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(width).fill(-1));
  const cell = (row: number[][], i: number, k: number): number => row[i]?.[k + maxK] ?? INF;
  const set = (row: number[][], i: number, k: number, v: number): void => {
    const r = row[i];
    if (r) r[k + maxK] = v;
  };
  if (open(0, 0)) set(cost, 0, 0, 0);
  for (let i = 1; i <= n; i++) {
    for (let k = -maxK; k <= maxK; k++) {
      if (!open(i, k)) continue;
      let best = INF;
      let bestFrom = 0;
      for (let j = -shift; j <= shift; j++) {
        const prev = cell(cost, i - 1, k + j);
        if (prev === INF) continue;
        const c = prev + Math.abs(k) * 0.05 + Math.abs(j) * 0.3;
        if (c < best) {
          best = c;
          bestFrom = k + j;
        }
      }
      if (best < INF) {
        set(cost, i, k, best);
        set(from, i, k, bestFrom);
      }
    }
  }
  // The path must end near the middle of the berth (the quay is wider than the berth).
  let end = 0;
  let endCost = INF;
  for (let k = -1; k <= 1; k++) {
    const c = cell(cost, n, k);
    if (c < endCost) {
      endCost = c;
      end = k;
    }
  }
  if (endCost === INF) return { solvable: false, path: [] };
  const path: SolvedPath[] = [];
  let k = end;
  for (let i = n; i >= 0; i--) {
    const at = offsetPoint(route, i * ds, k * LATERAL_STEP);
    path.push({ s: i * ds, lateral: k * LATERAL_STEP, x: at.x, z: at.z });
    if (i > 0) k = cell(from, i, k);
  }
  path.reverse();
  return { solvable: true, path };
};

export type Validation = { problems: string[] };

/** Everything a route must satisfy to be offered to players. An empty list means it may be played. */
export const validateVoyage = (world: VoyageSimConfig, segments: readonly SegmentShape[]): Validation => {
  const problems: string[] = [];
  const { route } = world;
  segments.forEach((s, i) => {
    const prev = segments[i - 1];
    if (prev && Math.abs(prev.halfWidthEnd - s.halfWidthStart) > 0.5) {
      problems.push(`The banks do not meet between ${prev.id} and ${s.id}`);
    }
    if (Math.abs(s.turn) > 0 && s.length / Math.abs(s.turn) < MIN_BEND_RADIUS) {
      problems.push(`The bend ${s.id} is tighter than the ferry can turn`);
    }
  });
  for (const o of world.obstacles) {
    const p = projectToRoute(route, o.x, o.z);
    if (Math.abs(p.lateral) > p.halfWidth) problems.push(`An obstacle at ${o.x.toFixed(0)}, ${o.z.toFixed(0)} is outside the river`);
    if (p.s - o.radius < HARBOUR_CLEAR) problems.push(`An obstacle crowds the harbour mouth at ${p.s.toFixed(0)} m`);
    if (p.s + o.radius > route.length - BERTH_CLEAR) problems.push(`An obstacle crowds the berth at ${p.s.toFixed(0)} m`);
  }
  for (const z of world.currents) {
    if (z.from < 0 || z.to > route.length || z.to <= z.from) problems.push('A current runs off the end of the river');
  }
  for (const st of world.storms) {
    const p = projectToRoute(route, st.x, st.z);
    if (p.s - st.radius < HARBOUR_CLEAR || p.s + st.radius > route.length - BERTH_CLEAR) {
      problems.push('A storm reaches the harbour or the berth');
    }
  }
  if (problems.length === 0 && !solveRoute(world).solvable) problems.push('There is no way through the river');
  return { problems };
};

// ------------------------------------------------------------------ objectives

export type ObjectiveMetric = 'collisions' | 'hullPercent' | 'peakSailTiltDeg' | 'dockQuality';
export type Objective = { id: string; label: string; metric: ObjectiveMetric; min?: number; max?: number };

/** Was the day's objective met? A lost run never meets one. */
export const evaluateObjective = (objective: Objective, m: Pick<RunMeasurements, 'success' | 'voyage'>): boolean => {
  if (!m.success || !m.voyage) return false;
  const v = m.voyage[objective.metric];
  if (typeof v !== 'number' || !Number.isFinite(v)) return false;
  if (objective.min !== undefined && v < objective.min) return false;
  if (objective.max !== undefined && v > objective.max) return false;
  return true;
};

// ------------------------------------------------------------------ contracts

/** One kind of contract a day may offer, with its limit where it has one. */
export type ContractSpec =
  | { id: 'clean-captain' }
  | { id: 'steady-hands'; maxTiltDeg: number }
  | { id: 'precision-pilot'; minDockQuality: number }
  | { id: 'explorer' };

const CONTRACT_NAMES: Readonly<Record<ContractId, string>> = {
  'clean-captain': 'Clean Captain',
  'steady-hands': 'Steady Hands',
  'precision-pilot': 'Precision Pilot',
  explorer: 'Explorer',
};

/** Where a day's Explorer buoy may sit along the river, as fractions of its length. */
const EXPLORER_FROM = 0.3;
const EXPLORER_SPAN = 0.4;
/** Keep the buoy out of a storm's edge by this much, m. */
const EXPLORER_STORM_MARGIN = 6;
/** The buoy lies at least this far beyond its catch radius from the plain route, m. */
const EXPLORER_DETOUR = 1;

/**
 * The Explorer buoy: off the plain route (so reaching it takes a detour), inside
 * the banks and clear of every obstacle and storm. It sits on a solver cell, and the solver is run with that
 * cell forced, so a way through the river that passes the buoy exists (the
 * bots in voyageContract.test.ts sail it). Null when no spot qualifies.
 */
const explorerMarker = (world: VoyageSimConfig, seed: number): Contract['marker'] => {
  const rand = mulberry32(hashSeed(`ferry-tilt-contract-buoy:${seed}`));
  const { route } = world;
  const { n, ds } = solveGrid(route);
  const plain = solveRoute(world).path;
  for (let attempt = 0; attempt < 24; attempt++) {
    const row = Math.round((EXPLORER_FROM + rand() * EXPLORER_SPAN) * n);
    const s = row * ds;
    const room = Math.floor((routePoint(route, s).halfWidth - SOLVE_RADIUS) / LATERAL_STEP + 1e-9);
    const side = rand() < 0.5 ? -1 : 1;
    const reach = Math.floor(0.7 * room) - 3;
    const k = reach >= 1 ? side * (4 + Math.floor(rand() * reach)) : 0;
    const at = offsetPoint(route, s, k * LATERAL_STEP);
    if (world.storms.some((st) => Math.hypot(at.x - st.x, at.z - st.z) < st.radius + EXPLORER_STORM_MARGIN)) continue;
    // A buoy the ordinary straight route already passes would be free: it must take a detour.
    if (plain.some((q) => Math.hypot(q.x - at.x, q.z - at.z) <= EXPLORER_RADIUS + EXPLORER_DETOUR)) continue;
    if (!solveRoute(world, { row, k }).solvable) continue;
    return { s, lateral: k * LATERAL_STEP, x: at.x, z: at.z, radius: EXPLORER_RADIUS };
  }
  return null;
};

export const contractFor = (spec: ContractSpec, world: VoyageSimConfig, seed: number): Contract | null => {
  const title = CONTRACT_NAMES[spec.id];
  switch (spec.id) {
    case 'clean-captain':
      return { id: spec.id, title, label: 'Reach the quay without a collision', goal: { metric: 'collisions', max: 0 }, marker: null };
    case 'steady-hands':
      return { id: spec.id, title, label: `Keep the tilt under ${spec.maxTiltDeg} degrees`, goal: { metric: 'peakSailTiltDeg', max: spec.maxTiltDeg }, marker: null };
    case 'precision-pilot':
      return {
        id: spec.id,
        title,
        label: `Dock with a quality of ${Math.round(spec.minDockQuality * 100)}% or better`,
        goal: { metric: 'dockQuality', min: spec.minDockQuality },
        marker: null,
      };
    case 'explorer': {
      const marker = explorerMarker(world, seed);
      return marker ? { id: spec.id, title, label: 'Sail past the contract buoy', goal: null, marker } : null;
    }
  }
};

/**
 * The day's contract: one of the day's eligible kinds, picked by the seed. The
 * first kind that can be built is used, so a day always has a contract.
 */
const chooseContract = (specs: readonly ContractSpec[], world: VoyageSimConfig, seed: number): Contract | null => {
  if (specs.length === 0) return null;
  const start = Math.floor(mulberry32(hashSeed(`ferry-tilt-contract-pick:${seed}`))() * specs.length);
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[(start + i) % specs.length];
    const contract = spec ? contractFor(spec, world, seed) : null;
    if (contract) return contract;
  }
  return null;
};

// ------------------------------------------------------------------ plans

export type Archetype = 'cargo-delivery' | 'narrow-passage' | 'crosscurrent' | 'storm-crossing' | 'precision-docking';
export const ARCHETYPES: readonly Archetype[] = [
  'cargo-delivery',
  'narrow-passage',
  'crosscurrent',
  'storm-crossing',
  'precision-docking',
];

type Plan = {
  /** Segment ids from Port A to the berth. A bend gets its direction from the seed. */
  pieces: readonly string[];
};

export type Difficulty = { level: 1 | 2 | 3; label: 'Gentle' | 'Choppy' | 'Rough' };
const LABELS: Record<1 | 2 | 3, Difficulty['label']> = { 1: 'Gentle', 2: 'Choppy', 3: 'Rough' };

type DayTheme = {
  theme: string;
  archetype: Archetype;
  level: 1 | 2 | 3;
  plan: Plan;
  /** Items this day is built around (always on the manifest). */
  featured: readonly CargoId[];
  mission: string;
  objective: Objective;
  /**
   * The contracts this day may offer. None measures what the day's objective
   * already measures, and each limit sits where a pilot bot beat it on every
   * day sampled (see docs/CONTRACTS.md).
   */
  contracts: readonly ContractSpec[];
  /** Seeded variants may reshuffle the plan's bends and obstacle spots, never its pieces. */
  note: string;
};

/**
 * The weekly rhythm, keyed by UTC weekday (0 = Sunday). Saturday is a precision
 * docking day and Sunday a long trial (reef, bridge, narrow channel and storm, but
 * no crosscurrent): neither is a rescue or a
 * multi-stage mission, because the game has no second stage or rescue to offer.
 */
export const WEEK_RHYTHM: Readonly<Record<number, DayTheme>> = {
  1: {
    theme: 'Cargo Rush',
    archetype: 'cargo-delivery',
    level: 1,
    plan: { pieces: ['harbor', 'wide-river', 'wide-bend', 'wide-river', 'wide-bend', 'docking-approach'] },
    featured: [],
    mission: 'A simple run down an open river. Load carefully, keep her level and bring everything in.',
    objective: { id: 'sound-hull', label: 'Arrive with a sound hull (80% or better)', metric: 'hullPercent', min: 80 },
    contracts: [{ id: 'clean-captain' }, { id: 'steady-hands', maxTiltDeg: 8 }, { id: 'precision-pilot', minDockQuality: 0.85 }, { id: 'explorer' }],
    note: 'Open river with two bends.',
  },
  2: {
    theme: 'Narrow Passage',
    archetype: 'narrow-passage',
    level: 2,
    plan: { pieces: ['harbor', 'wide-river', 'narrows', 'narrow-channel', 'narrow-bend', 'narrow-channel', 'widens', 'docking-approach'] },
    featured: [],
    mission: 'The river squeezes into a narrow channel. There is room for her and not much more.',
    objective: { id: 'clean', label: 'Reach the quay without touching a bank', metric: 'collisions', max: 0 },
    contracts: [{ id: 'steady-hands', maxTiltDeg: 8 }, { id: 'precision-pilot', minDockQuality: 0.85 }, { id: 'explorer' }],
    note: 'A long narrow channel with a bend.',
  },
  3: {
    theme: 'Crosswind',
    archetype: 'crosscurrent',
    level: 2,
    plan: { pieces: ['harbor', 'wide-river', 'current-reach', 'wide-bend', 'current-reach', 'docking-approach'] },
    featured: ['ballast'],
    mission: 'Two strong crosscurrents shove her toward the bank. Steer into them and keep the ballast low.',
    objective: { id: 'steady', label: 'Keep the tilt under 7 degrees', metric: 'peakSailTiltDeg', max: 7 },
    contracts: [{ id: 'clean-captain' }, { id: 'precision-pilot', minDockQuality: 0.75 }, { id: 'explorer' }],
    note: 'Two crosscurrents either side of a bend.',
  },
  4: {
    theme: 'Fragile Freight',
    archetype: 'cargo-delivery',
    level: 2,
    plan: { pieces: ['harbor', 'wide-river', 'reef', 'wide-bend', 'wide-river', 'docking-approach'] },
    featured: ['vase'],
    mission: 'A fragile vase rides with the rest. A rocky reach and a bend mean every knock matters.',
    objective: { id: 'clean', label: 'Reach the quay without a collision', metric: 'collisions', max: 0 },
    contracts: [{ id: 'steady-hands', maxTiltDeg: 6 }, { id: 'precision-pilot', minDockQuality: 0.8 }, { id: 'explorer' }],
    note: 'A rocky reach with a vase aboard.',
  },
  5: {
    theme: 'Storm Voyage',
    archetype: 'storm-crossing',
    level: 3,
    plan: { pieces: ['harbor', 'wide-river', 'storm-reach', 'wide-bend', 'wide-river', 'docking-approach'] },
    featured: ['ballast', 'keg'],
    mission: 'A storm sits across the river. Waves will roll her. Slow down in it and watch the barrel.',
    // A storm rolls her well past what open water does: measured bot runs peaked at 7.6 to 18 degrees, so 12 is hard but reachable.
    objective: { id: 'steady', label: 'Keep the tilt under 12 degrees', metric: 'peakSailTiltDeg', max: 12 },
    contracts: [{ id: 'clean-captain' }, { id: 'precision-pilot', minDockQuality: 0.85 }, { id: 'explorer' }],
    note: 'A storm cell on the open river.',
  },
  6: {
    theme: 'Harbour Master',
    archetype: 'precision-docking',
    level: 2,
    plan: { pieces: ['harbor', 'wide-river', 'reef', 'wide-bend', 'docking-approach'] },
    featured: ['tall'],
    mission: 'Easy water, hard last metres. The berth is small, and the tall container hates a hard stop.',
    objective: { id: 'dock-well', label: 'Dock with a quality of 70% or better', metric: 'dockQuality', min: 0.7 },
    contracts: [{ id: 'clean-captain' }, { id: 'steady-hands', maxTiltDeg: 8 }, { id: 'explorer' }],
    note: 'A short river and a precise berth.',
  },
  0: {
    theme: "Captain's Trial",
    archetype: 'precision-docking',
    level: 3,
    plan: {
      pieces: ['harbor', 'wide-river', 'reef', 'bridge', 'narrows', 'narrow-channel', 'widens', 'storm-reach', 'docking-approach'],
    },
    featured: ['ballast', 'vase'],
    mission: 'One long river with a reef, a narrow bridge, a narrow channel and a storm. Bring the vase home.',
    objective: { id: 'dock-well', label: 'Reach the quay without a collision', metric: 'collisions', max: 0 },
    contracts: [{ id: 'steady-hands', maxTiltDeg: 12 }, { id: 'precision-pilot', minDockQuality: 0.8 }, { id: 'explorer' }],
    note: 'A reef, a bridge, a narrow channel and a storm on one river.',
  },
};

/** Weekday of a validated date key, 0 = Sunday, in UTC. */
const weekdayOf = (dateKey: string): number => {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay();
};

// ------------------------------------------------------------------ building

const PORTS: readonly string[] = [
  'Alderquay',
  'Brightwater',
  'Copper Landing',
  'Dunmere',
  'Eastholm',
  'Fernwick',
  'Greyhaven',
  'Harrow Dock',
  'Ironbridge',
  'Kestrel Point',
  'Lindenmouth',
  'Marrow Cove',
];

export type PlayableVoyage = {
  id: string;
  name: string;
  mission: string;
  archetype: Archetype;
  difficulty: Difficulty;
  ports: { from: string; to: string };
  cargoIds: CargoId[];
  objective: Objective;
  /** The day's optional extra goal (null for a practice voyage). It never changes the score. */
  contract: Contract | null;
  segments: SegmentShape[];
  world: VoyageSimConfig;
  /** True when the seeded layout failed validation and the curated one was used. */
  fallback: boolean;
  voyagePhysicsVersion: string;
  physicsVersion: string;
  scoringVersion: string;
};

export type DailyVoyage = PlayableVoyage & {
  version: number;
  dateKey: string;
  dayNumber: number;
  seed: number;
  /** The weekday's theme, e.g. "Cargo Rush". */
  theme: string;
};

type Built = { segments: SegmentShape[]; world: VoyageSimConfig };

/** Lay the plan's pieces out and place their obstacles, currents and storm. `rand` decides bend directions and small shifts. */
const build = (pieces: readonly string[], rand: (() => number) | null): Built => {
  const defs = pieces.map(def);
  defs.forEach((d, i) => {
    const prev = defs[i - 1];
    if (i === 0 ? d.kind !== 'harbor' : !prev || !compatible(prev, d)) throw new RangeError(`The piece ${d.id} cannot go there`);
  });
  if (defs[defs.length - 1]?.kind !== 'docking-approach') throw new RangeError('A voyage must end at a docking approach');
  const segments: SegmentShape[] = defs.map((d, i) => {
    const sign = rand ? (rand() < 0.5 ? -1 : 1) : i % 2 === 0 ? 1 : -1;
    return { id: `${d.id}-${i}`, length: d.length, turn: d.turn * sign, halfWidthStart: d.halfWidthStart, halfWidthEnd: d.halfWidthEnd };
  });
  const route = buildRoute(segments);
  const obstacles: Obstacle[] = [];
  const currents: CurrentZone[] = [];
  const storms: StormZone[] = [];
  defs.forEach((d, i) => {
    const span = route.spans[i];
    if (!span) return;
    for (const k of d.sockets) {
      const shake = rand ? (rand() - 0.5) * 0.16 : 0;
      const s = span.from + (k.at + (rand ? (rand() - 0.5) * 0.06 : 0)) * d.length;
      const hw = routePoint(route, s).halfWidth;
      const at = offsetPoint(route, s, Math.max(-0.9, Math.min(0.9, k.lateral + (k.kind === 'pier' ? 0 : shake))) * hw);
      obstacles.push({ kind: k.kind === 'pier' ? 'pier' : 'rock', x: at.x, z: at.z, radius: k.radius });
    }
    if (d.hazard?.type === 'current') {
      const side: 1 | -1 = rand ? (rand() < 0.5 ? -1 : 1) : i % 2 === 0 ? 1 : -1;
      currents.push({ from: span.from + 6, to: span.to - 6, ramp: 8, force: d.hazard.force, mode: d.hazard.mode, side });
    }
    if (d.hazard?.type === 'storm') {
      const mid = routePoint(route, (span.from + span.to) / 2);
      storms.push({
        x: mid.x,
        z: mid.z,
        radius: d.hazard.radius,
        height: d.hazard.height,
        heading: mid.heading + Math.PI / 2,
        wavelength: 9,
        period: 3.2,
      });
    }
  });
  return { segments, world: { route, obstacles, currents, storms } };
};

const CLASSIC: readonly CargoId[] = CARGO_IDS.filter((id) => getCargoDef(id).traits === undefined);

const shuffle = <T>(rand: () => number, items: readonly T[]): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const a = out[i];
    const b = out[j];
    if (a !== undefined && b !== undefined) {
      out[i] = b;
      out[j] = a;
    }
  }
  return out;
};

const manifest = (featured: readonly CargoId[], rand: () => number): CargoId[] => {
  for (let attempt = 0; attempt < 64; attempt++) {
    const ids = [...featured, ...shuffle(rand, CLASSIC).slice(0, RULES.cargoCount - featured.length)];
    if (fitsLimits(ids)) return shuffle(rand, ids);
  }
  const light = [...CLASSIC].sort((a, b) => getCargoDef(a).mass - getCargoDef(b).mass);
  return shuffle(rand, [...featured, ...light.slice(0, RULES.cargoCount - featured.length)]);
};

const portsFor = (rand: () => number): { from: string; to: string } => {
  const [from, to] = shuffle(rand, PORTS);
  return { from: from ?? 'Alderquay', to: to ?? 'Brightwater' };
};

/**
 * Everything that defines a day's voyage, derived only from the UTC date and
 * the generator version. Identical for every player on that date. If the seeded
 * layout fails validation (the sweep test says it never does) the curated one
 * for the same weekday is used instead, and `fallback` says so.
 */
export const getDailyVoyage = (dateKey: string, version: number = VOYAGE_VERSION): DailyVoyage => {
  const day = dayNumber(dateKey);
  const theme = WEEK_RHYTHM[weekdayOf(dateKey)];
  if (!theme) throw new Error(`No theme for ${dateKey}`);
  const seed = hashSeed(`ferry-tilt-voyage:${version}:${VOYAGE_PHYSICS_VERSION}:${PHYSICS_VERSION}:${dateKey}`);
  const rand = mulberry32(seed);
  const ports = portsFor(rand);
  const cargoIds = manifest(theme.featured, rand);
  let built = build(theme.plan.pieces, rand);
  let fallback = false;
  if (validateVoyage(built.world, built.segments).problems.length > 0) {
    built = build(theme.plan.pieces, null);
    fallback = true;
  }
  const contract = chooseContract(theme.contracts, built.world, seed);
  return {
    id: `fv${version}-${dateKey}-${riverFingerprint({ seed, fallback, ports, cargoIds, objective: theme.objective, contract, segments: built.segments, obstacles: built.world.obstacles, currents: built.world.currents, storms: built.world.storms, voyagePhysicsVersion: VOYAGE_PHYSICS_VERSION, physicsVersion: PHYSICS_VERSION, scoringVersion: VOYAGE_SCORING_VERSION })}`,
    version,
    dateKey,
    dayNumber: day,
    seed,
    theme: theme.theme,
    name: theme.theme,
    mission: theme.mission,
    archetype: theme.archetype,
    difficulty: { level: theme.level, label: LABELS[theme.level] },
    ports,
    cargoIds,
    objective: theme.objective,
    contract,
    segments: built.segments,
    world: built.world,
    fallback,
    voyagePhysicsVersion: VOYAGE_PHYSICS_VERSION,
    physicsVersion: PHYSICS_VERSION,
    scoringVersion: VOYAGE_SCORING_VERSION,
  };
};

// ------------------------------------------------------------------ practice

/** Bump when a practice template's pieces or cargo change, so saved bests are never mixed. */
export const PRACTICE_VOYAGE_VERSION = 1;

const practice = (
  key: string,
  name: string,
  mission: string,
  archetype: Archetype,
  level: 1 | 2 | 3,
  pieces: readonly string[],
  cargoIds: readonly CargoId[],
  objective: Objective
): PlayableVoyage => {
  const built = build(pieces, null);
  return {
    id: `pv${PRACTICE_VOYAGE_VERSION}-${key}`,
    name,
    mission,
    archetype,
    difficulty: { level, label: LABELS[level] },
    ports: { from: 'Home Quay', to: 'Far Quay' },
    cargoIds: [...cargoIds],
    objective,
    contract: null,
    segments: built.segments,
    world: built.world,
    fallback: false,
    voyagePhysicsVersion: VOYAGE_PHYSICS_VERSION,
    physicsVersion: PHYSICS_VERSION,
    scoringVersion: VOYAGE_SCORING_VERSION,
  };
};

/** The three route templates, always the same, and never scored as the daily voyage. */
export const PRACTICE_VOYAGES: readonly PlayableVoyage[] = [
  practice(
    'calm-river',
    'Calm River',
    'A wide, gentle river with two bends. Learn how she steers and how a load leans her.',
    'cargo-delivery',
    1,
    ['harbor', 'wide-river', 'wide-bend', 'wide-river', 'docking-approach'],
    ['fridge', 'chest', 'barrel', 'crate', 'plank', 'watermelon', 'duck'],
    { id: 'sound-hull', label: 'Arrive with a sound hull (80% or better)', metric: 'hullPercent', min: 80 }
  ),
  practice(
    'rocky-passage',
    'Rocky Passage',
    'A rocky reach, a narrow bridge and a bend. Pick your line and keep clear of the rocks.',
    'narrow-passage',
    2,
    ['harbor', 'wide-river', 'reef', 'bridge', 'wide-bend', 'docking-approach'],
    ['ballast', 'chest', 'keg', 'crate', 'vase', 'watermelon', 'duck'],
    { id: 'clean', label: 'Reach the quay without a collision', metric: 'collisions', max: 0 }
  ),
  practice(
    'storm-crossing',
    'Storm Crossing',
    'A storm cell on an open river. The waves roll her; ease off and keep her heading.',
    'storm-crossing',
    3,
    ['harbor', 'wide-river', 'storm-reach', 'wide-bend', 'docking-approach'],
    ['safe', 'chest', 'keg', 'crate', 'plank', 'watermelon', 'duck'],
    { id: 'steady', label: 'Keep the tilt under 12 degrees', metric: 'peakSailTiltDeg', max: 12 }
  ),
];

export const getPracticeVoyage = (id: string): PlayableVoyage | null => PRACTICE_VOYAGES.find((p) => p.id === id) ?? null;

/** Simulation options for a voyage: the same for live play, tests and replay. */
export const voyageSimOptions = (voyage: Pick<PlayableVoyage, 'world'>): SimOptions => ({ voyage: voyage.world });

// ------------------------------------------------------------------ hazard markers

export type HazardKind = 'storm' | 'current' | 'bridge' | 'rocks' | 'narrows';
/** A stretch of the river (distances along it, m) with something to watch for. */
export type HazardMarker = { kind: HazardKind; label: string; from: number; to: number };

const HAZARD_LABEL: Record<HazardKind, string> = {
  storm: 'Storm',
  current: 'Crosscurrent',
  bridge: 'Narrow bridge',
  rocks: 'Rocks',
  narrows: 'Narrow channel',
};

/** Group sorted positions into runs no more than `gap` apart. */
const clusters = (values: readonly number[], gap: number): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && v - last[1] <= gap) last[1] = v;
    else out.push([v, v]);
  }
  return out;
};

/** Everything worth a warning along the river, in order. Used by the briefing, the route bar and the warning strip. */
export const hazardMarkers = (world: VoyageSimConfig): HazardMarker[] => {
  const { route } = world;
  const out: HazardMarker[] = [];
  const clamp = (v: number): number => Math.min(route.length, Math.max(0, v));
  const add = (kind: HazardKind, from: number, to: number): void => {
    const a = clamp(from);
    const b = clamp(to);
    if (b > a) out.push({ kind, label: HAZARD_LABEL[kind], from: a, to: b });
  };
  for (const st of world.storms) {
    const s = projectToRoute(route, st.x, st.z).s;
    add('storm', s - st.radius, s + st.radius);
  }
  for (const c of world.currents) add('current', c.from, c.to);
  const at = (kind: Obstacle['kind'] | 'rock') => world.obstacles.filter((o) => o.kind === kind).map((o) => projectToRoute(route, o.x, o.z).s);
  for (const [a, b] of clusters(at('pier'), 12)) add('bridge', a - 8, b + 8);
  for (const [a, b] of clusters(at('rock'), 30)) add('rocks', a - 8, b + 8);
  let from: number | null = null;
  for (const n of route.nodes) {
    const narrow = n.halfWidth <= 6.5;
    if (narrow && from === null) from = n.s;
    if (!narrow && from !== null) {
      add('narrows', from, n.s);
      from = null;
    }
  }
  if (from !== null) add('narrows', from, route.length);
  return out.sort((a, b) => a.from - b.from);
};

/** The hazards as words for the home card; a river with none is "Open river". */
export const hazardLabels = (world: VoyageSimConfig): string[] => {
  const labels = [...new Set(hazardMarkers(world).map((h) => h.label))];
  return labels.length > 0 ? labels : ['Open river'];
};
