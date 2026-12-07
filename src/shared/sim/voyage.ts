import type { WaterSurface } from './buoyancy';

/**
 * River routes, hazards and docking geometry for a voyage. Pure functions of
 * their inputs (no clock, no random draw): a voyage replays exactly.
 *
 * Plane coordinates are the simulation's (x, z). A heading is the direction
 * (cos h, sin h) in that plane, so the ferry at rest points along h = 0 (+X) and
 * a positive turn swings the bow toward +Z. +Z is to the ferry's right when it
 * faces +X, so "lateral" is positive to the right of the way of travel.
 */

/** Half the ferry's beam, m: the radius of the capsule used for every contact. */
export const FERRY_RADIUS = 1.5;
/** Half the length of the capsule's spine, m (hull half-length 2.2 minus the radius). */
export const CAPSULE_HALF = 0.7;
/** Extra room kept around the ferry when a route is checked for a way through, m. */
export const CLEARANCE = 0.5;
/** The narrowest corridor half-width a route may have, m. */
export const MIN_HALF_WIDTH = FERRY_RADIUS + CLEARANCE;
/** Distance between route nodes, m. */
export const NODE_SPACING = 2;

const wrapAngle = (a: number): number => {
  let x = (a + Math.PI) % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x - Math.PI;
};
export const angleDiff = (a: number, b: number): number => wrapAngle(a - b);

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const smooth = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

// --------------------------------------------------------------------------- route

/** One piece of river: a constant-curvature arc whose corridor may narrow or widen. */
export type SegmentShape = {
  id: string;
  /** Length along the centre line, m. */
  length: number;
  /** Total change of heading over the segment, radians (positive = to the right). */
  turn: number;
  halfWidthStart: number;
  halfWidthEnd: number;
};

export type RouteNode = { s: number; x: number; z: number; heading: number; halfWidth: number };
export type RouteSpan = { id: string; from: number; to: number };
export type Route = { nodes: readonly RouteNode[]; length: number; spans: readonly RouteSpan[] };

/**
 * Lay segments end to end from the origin heading +X. The corridor is the
 * band of half-width `halfWidth` around the centre line.
 */
export const buildRoute = (segments: readonly SegmentShape[], spacing: number = NODE_SPACING): Route => {
  if (segments.length === 0) throw new RangeError('A route needs at least one segment');
  const nodes: RouteNode[] = [];
  const spans: RouteSpan[] = [];
  let x = 0;
  let z = 0;
  let heading = 0;
  let s = 0;
  for (const seg of segments) {
    const ok =
      Number.isFinite(seg.length) &&
      seg.length > 0 &&
      Number.isFinite(seg.turn) &&
      Number.isFinite(seg.halfWidthStart) &&
      Number.isFinite(seg.halfWidthEnd) &&
      seg.halfWidthStart >= MIN_HALF_WIDTH &&
      seg.halfWidthEnd >= MIN_HALF_WIDTH;
    if (!ok) throw new RangeError(`Segment ${seg.id} is not a valid piece of river`);
    const n = Math.max(1, Math.ceil(seg.length / spacing));
    const ds = seg.length / n;
    const h0 = heading;
    if (nodes.length === 0) nodes.push({ s, x, z, heading, halfWidth: seg.halfWidthStart });
    for (let i = 1; i <= n; i++) {
      const mid = h0 + seg.turn * ((i - 0.5) / n);
      x += ds * Math.cos(mid);
      z += ds * Math.sin(mid);
      s += ds;
      heading = h0 + seg.turn * (i / n);
      nodes.push({ s, x, z, heading, halfWidth: seg.halfWidthStart + (seg.halfWidthEnd - seg.halfWidthStart) * (i / n) });
    }
    spans.push({ id: seg.id, from: s - seg.length, to: s });
  }
  return { nodes, length: s, spans };
};

export type RoutePoint = { x: number; z: number; heading: number; halfWidth: number };

const nodeAt = (route: Route, i: number): RouteNode => {
  const node = route.nodes[Math.min(route.nodes.length - 1, Math.max(0, i))];
  if (!node) throw new RangeError('The route has no nodes');
  return node;
};

/** The centre-line point `s` metres along the route (clamped to its ends). */
export const routePoint = (route: Route, s: number): RoutePoint => {
  const c = Math.min(route.length, Math.max(0, s));
  // Nodes are evenly spaced within a segment; a binary search keeps this cheap everywhere.
  let lo = 0;
  let hi = route.nodes.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (nodeAt(route, mid).s <= c) lo = mid;
    else hi = mid;
  }
  const a = nodeAt(route, lo);
  const b = nodeAt(route, hi);
  const t = b.s > a.s ? (c - a.s) / (b.s - a.s) : 0;
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    heading: a.heading + (b.heading - a.heading) * t,
    halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
  };
};

/** The point `lateral` metres to the right of the centre line at `s`. */
export const offsetPoint = (route: Route, s: number, lateral: number): { x: number; z: number } => {
  const p = routePoint(route, s);
  return { x: p.x - Math.sin(p.heading) * lateral, z: p.z + Math.cos(p.heading) * lateral };
};

export type RouteProjection = {
  /** Distance along the route of the nearest centre-line point, m. */
  s: number;
  /** Signed distance from the centre line, m (positive to the right). */
  lateral: number;
  /** Distance to the nearest centre-line point, m. */
  distance: number;
  heading: number;
  halfWidth: number;
};

/** The nearest point of the route to (x, z). */
export const projectToRoute = (route: Route, x: number, z: number): RouteProjection => {
  let bestD2 = Infinity;
  let bestS = 0;
  let bestT = 0;
  let bestI = 0;
  for (let i = 0; i + 1 < route.nodes.length; i++) {
    const a = nodeAt(route, i);
    const b = nodeAt(route, i + 1);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? clamp01(((x - a.x) * dx + (z - a.z) * dz) / len2) : 0;
    const px = a.x + dx * t - x;
    const pz = a.z + dz * t - z;
    const d2 = px * px + pz * pz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestI = i;
      bestT = t;
      bestS = a.s + (b.s - a.s) * t;
    }
  }
  const a = nodeAt(route, bestI);
  const b = nodeAt(route, bestI + 1);
  const heading = a.heading + (b.heading - a.heading) * bestT;
  const cx = a.x + (b.x - a.x) * bestT;
  const cz = a.z + (b.z - a.z) * bestT;
  return {
    s: bestS,
    lateral: (x - cx) * -Math.sin(heading) + (z - cz) * Math.cos(heading),
    distance: Math.sqrt(bestD2),
    heading,
    halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * bestT,
  };
};

// ----------------------------------------------------------------------- obstacles

/** Something solid in the river. Rocks and islands are natural; piers hold up a bridge. */
export type Obstacle = { kind: 'rock' | 'pier' | 'island'; x: number; z: number; radius: number };

/** A floating mark that shows the channel but is never hit (a buoy). */
export type Marker = { kind: 'buoy-red' | 'buoy-green'; x: number; z: number };

// ------------------------------------------------------------------------ currents

/**
 * A stretch of river where the water pushes the hull. The force is a function
 * of where the ferry is along the route, so it is the same for every player.
 */
export type CurrentZone = {
  from: number;
  to: number;
  /** Metres over which the push fades in and out at each end. */
  ramp: number;
  /** Peak push on the hull, N. */
  force: number;
  /** `cross` pushes sideways (toward `side`), `head` against the way of travel, `tail` with it. */
  mode: 'cross' | 'head' | 'tail';
  /** For `cross`: +1 pushes toward the right bank, -1 toward the left. */
  side: 1 | -1;
};

/** How strongly a zone acts at route distance `s`, 0 to 1. */
export const zoneWindow = (zone: Pick<CurrentZone, 'from' | 'to' | 'ramp'>, s: number): number => {
  if (s <= zone.from || s >= zone.to) return 0;
  const r = Math.max(zone.ramp, 1e-6);
  return Math.min(smooth((s - zone.from) / r), smooth((zone.to - s) / r));
};

/** Total push of every zone at a point of the route whose way of travel has heading `heading`. */
export const currentAt = (
  zones: readonly CurrentZone[],
  at: { s: number; heading: number }
): { fx: number; fz: number; strength: number } => {
  let fx = 0;
  let fz = 0;
  const tx = Math.cos(at.heading);
  const tz = Math.sin(at.heading);
  for (const zone of zones) {
    const f = zone.force * zoneWindow(zone, at.s);
    if (f === 0) continue;
    if (zone.mode === 'cross') {
      fx += -tz * zone.side * f;
      fz += tx * zone.side * f;
    } else {
      const d = zone.mode === 'head' ? -1 : 1;
      fx += tx * d * f;
      fz += tz * d * f;
    }
  }
  const mag = Math.hypot(fx, fz);
  return mag === 0 ? { fx: 0, fz: 0, strength: 0 } : { fx, fz, strength: Math.min(1, mag / 450) };
};

// ---------------------------------------------------------------------------- storm

/** A patch of rough water: waves that grow toward its centre and die away at its edge. */
export type StormZone = {
  x: number;
  z: number;
  radius: number;
  /** Wave height at the centre, m. */
  height: number;
  /** Direction the crests travel. */
  heading: number;
  wavelength: number;
  /** Seconds between crests at a fixed point. */
  period: number;
};

/** The storm's warning starts this far (m) before its edge. */
export const STORM_WARNING_DISTANCE = 24;

/** Height the storm adds at (x, z) at time t. */
export const stormHeight = (storm: StormZone, x: number, z: number, t: number): number => {
  const d = Math.hypot(x - storm.x, z - storm.z);
  if (d >= storm.radius) return 0;
  const q = 1 - (d / storm.radius) * (d / storm.radius);
  const along = x * Math.cos(storm.heading) + z * Math.sin(storm.heading);
  const phase = ((2 * Math.PI) / storm.wavelength) * along - ((2 * Math.PI) / storm.period) * t;
  return storm.height * q * q * Math.sin(phase);
};

/** The water surface with a voyage's storms added (a voyage with none returns it unchanged). */
export const withStorms = (surface: WaterSurface, storms: readonly StormZone[]): WaterSurface => {
  if (storms.length === 0) return surface;
  return (x, z, t) => {
    let h = surface(x, z, t);
    for (const storm of storms) h += stormHeight(storm, x, z, t);
    return h;
  };
};

export type StormWarning = { index: number; /** Metres to the storm's edge (0 inside). */ distance: number; inside: boolean };

/** The nearest storm if the ferry is inside it or about to reach it, else null. */
export const stormWarning = (storms: readonly StormZone[], x: number, z: number): StormWarning | null => {
  let best: StormWarning | null = null;
  for (const [index, storm] of storms.entries()) {
    const d = Math.hypot(x - storm.x, z - storm.z);
    const distance = Math.max(0, d - storm.radius);
    if (distance > STORM_WARNING_DISTANCE) continue;
    if (best === null || distance < best.distance) best = { index, distance, inside: d < storm.radius };
  }
  return best;
};

// ----------------------------------------------------------------------------- dock

/**
 * The berth at the end of the river. `x, z` is the middle of the quay edge; the
 * ferry arrives bow first along `heading` and stops with her nose just short of it.
 */
export type Dock = { x: number; z: number; heading: number; halfWidth: number };

/** What counts as berthed. The ferry's centre is measured against the stop point. */
export const DOCK = {
  /** Distance from the quay edge to the ferry's centre at the stop point, m (half-length plus a gap). */
  stopDistance: 2.6,
  /** How far along the approach the centre may be from the stop point, m. */
  tolU: 1.2,
  /** Sideways offset allowed, m. */
  tolV: 1.0,
  /** Heading error allowed, degrees. */
  tolHeadingDeg: 12,
  /** Speed allowed, m/s. */
  maxSpeed: 0.8,
  /** Time all of the above must hold together, s. */
  holdSeconds: 1.5,
  /** Touching the quay at or below this speed is a gentle berthing, not a collision, m/s. */
  gentleSpeed: 1.0,
} as const;

export const dockFor = (route: Route): Dock => {
  const end = routePoint(route, route.length);
  return { x: end.x, z: end.z, heading: end.heading, halfWidth: end.halfWidth };
};

/** Position relative to the quay: `u` along the approach (negative before the quay), `v` to the right. */
export const dockFrame = (dock: Dock, x: number, z: number): { u: number; v: number } => {
  const dx = x - dock.x;
  const dz = z - dock.z;
  const c = Math.cos(dock.heading);
  const s = Math.sin(dock.heading);
  return { u: dx * c + dz * s, v: -dx * s + dz * c };
};

// ---------------------------------------------------------------------- sim config

/** Everything the simulation needs to sail a route: the world, without any rules. */
export type VoyageSimConfig = {
  route: Route;
  obstacles: readonly Obstacle[];
  currents: readonly CurrentZone[];
  storms: readonly StormZone[];
};

/** Is a point of radius `radius` clear of the banks and every obstacle? Used to prove a route can be sailed. */
export const isClear = (cfg: VoyageSimConfig, x: number, z: number, radius: number): boolean => {
  const p = projectToRoute(cfg.route, x, z);
  if (Math.abs(p.lateral) + radius > p.halfWidth) return false;
  return cfg.obstacles.every((o) => Math.hypot(x - o.x, z - o.z) >= o.radius + radius);
};

// ----------------------------------------------------------------- the ferry under way

/** Version of the voyage physics below. A voyage records it so scores from other versions are never mixed. */
export const VOYAGE_PHYSICS_VERSION = 'ft-voyage-physics-1';

/**
 * How the ferry is driven once she leaves her berth. Forward thrust is
 * automatic; the player steers and brakes. Units are SI. Every value was set
 * by measurement with the tuning harness (docs/VOYAGE.md), not by eye.
 */
export const HELM = {
  /** Speed the throttle aims for on open water, m/s. */
  cruiseSpeed: 3.0,
  /**
   * Speed aimed for in the harbour approach, m/s. A little over the docking
   * limit (DOCK.maxSpeed): easing in is automatic, but holding the berth takes
   * the brake.
   */
  harborSpeed: 1.0,
  /** The harbour approach starts this far (m) before the stop point. */
  harborDistance: 18,
  /** Rudder swing per second, so steering eases on and off. */
  rudderRate: 3,
  /** Yaw rate at full rudder and full speed, rad/s. */
  yawRateMax: 0.55,
  /** Share of the rudder that still works at a standstill (a stern thruster). */
  authorityMin: 0.3,
  yawGain: 1800,
  yawTorqueMax: 1600,
  /**
   * Heading hold: with the helm centred she keeps the heading she was left on,
   * so a list or a current never needs constant correction. Turn rate per radian
   * of error (1/s), and the most it will turn back at once (rad/s).
   */
  holdGain: 1.2,
  holdRateMax: 0.25,
  /** Thrust per m/s of speed shortfall, N·s/m. */
  thrustGain: 3000,
  thrustMax: 2200,
  /** Reverse thrust when braking, N. */
  thrustBackMax: 1400,
  /** Sideways resistance of the keel, N·s/m: it makes her turn rather than skid, and heels her. */
  lateralDrag: 3500,
  /** Resistance along the hull, N·s/m (scaled by how much of her is in the water). */
  forwardDrag: 350,
  /** Where thrust acts, relative to the centre of mass (stern, low), m. */
  thrustPoint: [-2.0, -0.2, 0] as const,
  /** Where the keel's sideways resistance and the current act (below the centre of mass), m. */
  keelDepth: 0.3,
  /** Where a hit lands on the hull, below the centre of mass, m. */
  hitDepth: 0.2,
  /** Bounce off whatever she hits. */
  restitution: 0.25,
  /** Impact speed (m/s) at which a hit counts: slower contact is a graze. */
  minImpact: 0.5,
  /** Quiet time after a counted hit before the next one counts, s. */
  hitCooldown: 0.5,
  /** Hull damage of a counted hit: base + perMetre per m/s of impact speed, capped. */
  damageBase: 8,
  damagePerMetre: 10,
  damageMax: 40,
  /** A voyage that has not berthed after this long is over, s. */
  timeoutSeconds: 300,
} as const;
