import * as CANNON from 'cannon-es';
import type { FerryParams, WaterParams } from './config';

/**
 * Simplified point buoyancy (no fluid simulation).
 *
 * The hull bottom is sampled by a grid of points. Each point stands for an
 * equal patch of the waterplane (area A_i) and acts like a column of water:
 *
 *   depth_i = clamp(surface(x_i, z_i, t) - y_i, 0, hullHeight)
 *   F_i     = rho * g * A_i * depth_i              (Archimedes, per column)
 *           - c_heave * A_i * v_i,y                (only while submerged)
 *
 * F_i is applied vertically *at the point*, so pitch, roll and heave all emerge
 * from the same forces: when one side sinks deeper it pushes harder, producing
 * a restoring torque. Capping depth at the hull height bounds the force and
 * makes the restoring moment saturate once an edge is fully submerged or lifts
 * clear, which is what lets an overloaded side genuinely capsize.
 *
 * Point forces are clamped to [0, 2 * rho * g * A_i * hullHeight]: water never
 * pulls the hull down, and no velocity can produce an unbounded force.
 */

export type WaterSurface = (x: number, z: number, t: number) => number;

export const flatSurface: WaterSurface = () => 0;

/** A single travelling swell: h = A sin(k (x cos d + z sin d) - w t). */
export const makeSwell = (water: WaterParams): WaterSurface => {
  const k = (2 * Math.PI) / water.swellWavelength;
  const w = (2 * Math.PI) / water.swellPeriod;
  const dx = Math.cos(water.swellDirection);
  const dz = Math.sin(water.swellDirection);
  const a = water.swellAmplitude;
  return (x, z, t) => a * Math.sin(k * (x * dx + z * dz) - w * t);
};

export type HullSpec = {
  /** Sample points in body-local coordinates (relative to the centre of mass). */
  points: readonly CANNON.Vec3[];
  /** Waterplane area represented by each point, m^2. */
  pointArea: number;
  /** Hull height: the deepest a column can be submerged, m. */
  hullHeight: number;
};

export const makeHullSpec = (ferry: FerryParams): HullSpec => {
  const [hx, hy, hz] = ferry.halfExtents;
  const [cx, cy, cz] = ferry.centerOfMass;
  const [nx, nz] = ferry.buoyancyGrid;
  const points: CANNON.Vec3[] = [];
  // Cell-centred grid: each point sits in the middle of an equal patch.
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const x = -hx + ((i + 0.5) * 2 * hx) / nx;
      const z = -hz + ((j + 0.5) * 2 * hz) / nz;
      points.push(new CANNON.Vec3(x - cx, -hy - cy, z - cz));
    }
  }
  return { points, pointArea: (4 * hx * hz) / (nx * nz), hullHeight: 2 * hy };
};

export type PointForce = {
  /** World-oriented offset from the centre of mass where the force acts. */
  relPoint: CANNON.Vec3;
  /** Upward force, N. */
  force: number;
  /** Submersion depth of this column, m. */
  depth: number;
};

export type BuoyancyResult = {
  points: PointForce[];
  totalLift: number;
  /** Fraction of sample points that are in the water, 0..1. */
  submergedFraction: number;
};

const worldPoint = new CANNON.Vec3();
const pointVelocity = new CANNON.Vec3();

export const computeBuoyancy = (
  body: CANNON.Body,
  hull: HullSpec,
  water: WaterParams,
  surface: WaterSurface,
  time: number,
  gravity: number
): BuoyancyResult => {
  const g = Math.abs(gravity);
  const columnStiffness = water.density * g * hull.pointArea;
  const maxForce = 2 * columnStiffness * hull.hullHeight;
  const damping = water.heaveDamping * hull.pointArea;

  const points: PointForce[] = [];
  let totalLift = 0;
  let submerged = 0;

  for (const local of hull.points) {
    body.pointToWorldFrame(local, worldPoint);
    const relPoint = worldPoint.vsub(body.position);
    const rawDepth = surface(worldPoint.x, worldPoint.z, time) - worldPoint.y;
    const depth = Math.min(Math.max(rawDepth, 0), hull.hullHeight);

    let force = 0;
    if (depth > 0) {
      submerged++;
      body.getVelocityAtWorldPoint(worldPoint, pointVelocity);
      force = columnStiffness * depth - damping * pointVelocity.y;
      if (!Number.isFinite(force)) force = 0;
      force = Math.min(Math.max(force, 0), maxForce);
    }
    totalLift += force;
    points.push({ relPoint, force, depth });
  }

  return { points, totalLift, submergedFraction: submerged / hull.points.length };
};

const forceVec = new CANNON.Vec3();

/** Compute and apply buoyancy to the body. Returns the same summary. */
export const applyBuoyancy = (
  body: CANNON.Body,
  hull: HullSpec,
  water: WaterParams,
  surface: WaterSurface,
  time: number,
  gravity: number
): BuoyancyResult => {
  const result = computeBuoyancy(body, hull, water, surface, time, gravity);
  for (const p of result.points) {
    if (p.force === 0) continue;
    forceVec.set(0, p.force, 0);
    body.applyForce(forceVec, p.relPoint);
  }
  return result;
};
