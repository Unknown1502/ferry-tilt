import * as CANNON from 'cannon-es';
import { describe, expect, it } from 'vitest';
import { computeBuoyancy, makeHullSpec, flatSurface, makeSwell } from './buoyancy';
import { FERRY, WATER, SIM } from './config';

const G = Math.abs(SIM.gravity);
const hull = makeHullSpec(FERRY);
const HALF_H = FERRY.halfExtents[1];
const COM_Y = FERRY.centerOfMass[1];
const AREA = 4 * FERRY.halfExtents[0] * FERRY.halfExtents[2];

/** Body whose hull bottom sits `draft` metres below y = 0. */
const bodyAtDraft = (draft: number): CANNON.Body => {
  const b = new CANNON.Body({ mass: FERRY.mass });
  // The body origin is the centre of mass, which sits COM_Y above the hull
  // centre; the hull bottom is HALF_H below the hull centre. So
  // bottom = origin - COM_Y - HALF_H, and we solve for bottom = -draft.
  b.position.set(0, -draft + HALF_H + COM_Y, 0);
  return b;
};

describe('buoyancy', () => {
  it('produces no force when the hull is entirely above the water', () => {
    const r = computeBuoyancy(bodyAtDraft(-0.5), hull, WATER, flatSurface, 0, G);
    expect(r.totalLift).toBe(0);
    expect(r.submergedFraction).toBe(0);
  });

  it('matches Archimedes (rho * g * A * d) for a level hull at rest', () => {
    const d = 0.2;
    const r = computeBuoyancy(bodyAtDraft(d), hull, WATER, flatSurface, 0, G);
    const expected = WATER.density * G * AREA * d;
    expect(r.totalLift).toBeCloseTo(expected, 3);
    expect(r.submergedFraction).toBe(1);
  });

  it('pushes the lower side up harder when the hull is rolled, creating a restoring torque', () => {
    const b = bodyAtDraft(0.25);
    // Roll +10 degrees about +X. A hull-bottom point at local z = +1.5 maps to
    // y' = y cos(t) - z sin(t): the +Z side goes down.
    b.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), (10 * Math.PI) / 180);
    const r = computeBuoyancy(b, hull, WATER, flatSurface, 0, G);
    let torqueX = 0;
    let liftPosZ = 0;
    let liftNegZ = 0;
    for (const p of r.points) {
      // torque = r x F with F = (0, f, 0)  =>  torque.x = -r.z * f
      torqueX += -p.relPoint.z * p.force;
      if (p.relPoint.z > 0.01) liftPosZ += p.force;
      if (p.relPoint.z < -0.01) liftNegZ += p.force;
    }
    expect(liftPosZ).toBeGreaterThan(liftNegZ);
    // A negative torque about +X rotates the +Z side back up: it opposes the roll.
    expect(torqueX).toBeLessThan(0);
  });

  it('caps submersion at the hull height so forces stay bounded when fully under water', () => {
    const deep = computeBuoyancy(bodyAtDraft(50), hull, WATER, flatSurface, 0, G);
    const maxStatic = WATER.density * G * AREA * 2 * HALF_H;
    expect(deep.totalLift).toBeLessThanOrEqual(maxStatic * 2 + 1e-6);
    expect(Number.isFinite(deep.totalLift)).toBe(true);
  });

  it('damps vertical motion: sinking adds lift, rising removes it', () => {
    const still = computeBuoyancy(bodyAtDraft(0.2), hull, WATER, flatSurface, 0, G).totalLift;
    const sinkingBody = bodyAtDraft(0.2);
    sinkingBody.velocity.set(0, -0.5, 0);
    const sinking = computeBuoyancy(sinkingBody, hull, WATER, flatSurface, 0, G).totalLift;
    const risingBody = bodyAtDraft(0.2);
    risingBody.velocity.set(0, 0.5, 0);
    const rising = computeBuoyancy(risingBody, hull, WATER, flatSurface, 0, G).totalLift;
    expect(sinking).toBeGreaterThan(still);
    expect(rising).toBeLessThan(still);
    expect(rising).toBeGreaterThanOrEqual(0);
  });

  it('keeps every point force finite and non-negative under extreme velocities', () => {
    const b = bodyAtDraft(0.3);
    b.velocity.set(0, 1e6, 0);
    b.angularVelocity.set(1e4, -1e4, 1e4);
    const r = computeBuoyancy(b, hull, WATER, flatSurface, 0, G);
    for (const p of r.points) {
      expect(Number.isFinite(p.force)).toBe(true);
      expect(p.force).toBeGreaterThanOrEqual(0);
    }
  });

  it('uses at least four sample points spread over the hull bottom', () => {
    expect(hull.points.length).toBeGreaterThanOrEqual(4);
    const xs = hull.points.map((p) => p.x);
    const zs = hull.points.map((p) => p.z);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(2);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(1.5);
  });

  it('swell is deterministic, bounded and moves over time', () => {
    const s = makeSwell(WATER);
    expect(s(1, 2, 3)).toBe(s(1, 2, 3));
    for (let t = 0; t < 10; t += 0.37) {
      expect(Math.abs(s(0, 0, t))).toBeLessThanOrEqual(WATER.swellAmplitude + 1e-12);
    }
    expect(s(0, 0, 0)).not.toBe(s(0, 0, 1));
  });
});
