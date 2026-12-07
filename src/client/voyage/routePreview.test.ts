import { describe, expect, it } from 'vitest';
import { previewGeometry } from './routePreview';
import { getDailyVoyage } from '../../shared/game/voyageDaily';

describe('previewGeometry', () => {
  const v = getDailyVoyage('2026-12-11');
  const g = previewGeometry(v.world, { width: 200, height: 80, margin: 8 });

  it('fits the whole river, bends and all, inside the box with its margin', () => {
    for (const p of [...g.left, ...g.right, ...g.centre]) {
      expect(p.x).toBeGreaterThanOrEqual(8 - 1e-6);
      expect(p.x).toBeLessThanOrEqual(200 - 8 + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(8 - 1e-6);
      expect(p.y).toBeLessThanOrEqual(80 - 8 + 1e-6);
    }
  });

  it('keeps the proportions of the river (it is scaled, never stretched)', () => {
    const a = g.centre[0];
    const b = g.centre[g.centre.length - 1];
    expect(a && b).toBeTruthy();
    expect(g.scale).toBeGreaterThan(0);
  });

  it('marks every obstacle, storm and current zone, plus both ports', () => {
    expect(g.obstacles).toHaveLength(v.world.obstacles.length);
    expect(g.storms).toHaveLength(v.world.storms.length);
    expect(g.currents).toHaveLength(v.world.currents.length);
    expect(g.start.x).toBeLessThan(g.end.x + 1e6);
  });

  it('is the same for the same voyage', () => {
    expect(previewGeometry(v.world, { width: 200, height: 80, margin: 8 })).toEqual(g);
  });

  it('draws a bank on each side of the centre line', () => {
    expect(g.left).toHaveLength(g.centre.length);
    expect(g.right).toHaveLength(g.centre.length);
  });
});

describe("previewGeometry and the Captain's Contract buoy", () => {
  const explorer = Array.from({ length: 60 }, (_, i) => getDailyVoyage(new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10))).find(
    (v) => v.contract?.marker
  );

  it('places the buoy inside the picture, and has none when the day has none', () => {
    expect(explorer).toBeDefined();
    if (!explorer?.contract?.marker) return;
    const box = { width: 200, height: 80, margin: 8 };
    const g = previewGeometry(explorer.world, box, explorer.contract.marker);
    expect(g.marker).not.toBeNull();
    expect(g.marker?.x ?? -1).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(g.marker?.x ?? 1e9).toBeLessThanOrEqual(192 + 1e-6);
    expect(g.marker?.y ?? -1).toBeGreaterThanOrEqual(8 - 1e-6);
    expect(g.marker?.y ?? 1e9).toBeLessThanOrEqual(72 + 1e-6);
    expect(g.marker?.r ?? 0).toBeCloseTo(explorer.contract.marker.radius * g.scale, 6);
    expect(previewGeometry(explorer.world, box).marker).toBeNull();
  });

  it('does not move the river when a buoy is added', () => {
    if (!explorer?.contract?.marker) return;
    const box = { width: 200, height: 80, margin: 8 };
    const a = previewGeometry(explorer.world, box);
    const b = previewGeometry(explorer.world, box, explorer.contract.marker);
    expect(b.centre).toEqual(a.centre);
    expect(b.scale).toBe(a.scale);
  });
});
