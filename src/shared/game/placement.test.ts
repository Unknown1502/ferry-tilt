import { describe, expect, it } from 'vitest';
import { placementRect, clampToRect } from './placement';
import { allCargoDefs, footprint } from './cargo';
import { FERRY } from '../sim/config';

const interiorX = FERRY.halfExtents[0] - FERRY.rimThickness;
const interiorZ = FERRY.halfExtents[2] - FERRY.rimThickness;

describe('placementRect', () => {
  it('keeps every item footprint inside the deck rim at every rotation', () => {
    for (const def of allCargoDefs()) {
      for (let q = 0; q < 4; q++) {
        const r = placementRect(def, q, FERRY);
        const f = footprint(def, q);
        expect(r.minX).toBeLessThanOrEqual(r.maxX);
        expect(r.minZ).toBeLessThanOrEqual(r.maxZ);
        expect(r.maxX + f.maxX).toBeLessThanOrEqual(interiorX + 1e-9);
        expect(r.minX + f.minX).toBeGreaterThanOrEqual(-interiorX - 1e-9);
        expect(r.maxZ + f.maxZ).toBeLessThanOrEqual(interiorZ + 1e-9);
        expect(r.minZ + f.minZ).toBeGreaterThanOrEqual(-interiorZ - 1e-9);
      }
    }
  });

  it('clamps out-of-bounds targets onto the nearest valid point', () => {
    const r = { minX: -1, maxX: 1, minZ: -0.5, maxZ: 0.5 };
    expect(clampToRect(r, 5, -5)).toEqual({ x: 1, z: -0.5 });
    expect(clampToRect(r, 0.2, 0.1)).toEqual({ x: 0.2, z: 0.1 });
    expect(clampToRect(r, Number.NaN, 0)).toEqual({ x: 0, z: 0 });
  });
});
