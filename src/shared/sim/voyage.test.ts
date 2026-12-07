import { describe, expect, it } from 'vitest';
import {
  buildRoute,
  currentAt,
  dockFor,
  dockFrame,
  offsetPoint,
  projectToRoute,
  routePoint,
  stormHeight,
  stormWarning,
  withStorms,
  zoneWindow,
  type CurrentZone,
  type StormZone,
} from './voyage';

const STRAIGHT = buildRoute([{ id: 'a', length: 40, turn: 0, halfWidthStart: 8, halfWidthEnd: 8 }]);
const BEND = buildRoute([
  { id: 'a', length: 20, turn: 0, halfWidthStart: 8, halfWidthEnd: 8 },
  { id: 'b', length: 30, turn: 0.9, halfWidthStart: 8, halfWidthEnd: 6 },
  { id: 'c', length: 20, turn: 0, halfWidthStart: 6, halfWidthEnd: 6 },
]);

describe('buildRoute', () => {
  it('lays a straight segment along +X from the origin', () => {
    expect(STRAIGHT.length).toBeCloseTo(40, 6);
    expect(STRAIGHT.nodes[0]).toMatchObject({ s: 0, x: 0, z: 0, heading: 0, halfWidth: 8 });
    const end = routePoint(STRAIGHT, 40);
    expect(end.x).toBeCloseTo(40, 6);
    expect(end.z).toBeCloseTo(0, 6);
  });

  it('turns right (toward +Z) for a positive turn and ends at the summed heading', () => {
    const end = routePoint(BEND, BEND.length);
    expect(BEND.length).toBeCloseTo(70, 6);
    expect(end.heading).toBeCloseTo(0.9, 6);
    expect(end.z).toBeGreaterThan(5);
  });

  it('interpolates the corridor half-width along a narrowing segment', () => {
    expect(routePoint(BEND, 20).halfWidth).toBeCloseTo(8, 6);
    expect(routePoint(BEND, 35).halfWidth).toBeCloseTo(7, 1);
    expect(routePoint(BEND, 50).halfWidth).toBeCloseTo(6, 6);
  });

  it('records where each segment starts and ends', () => {
    expect(BEND.spans.map((s) => [s.id, s.from, s.to])).toEqual([
      ['a', 0, 20],
      ['b', 20, 50],
      ['c', 50, 70],
    ]);
  });

  it('is a pure function of its input', () => {
    expect(buildRoute([{ id: 'a', length: 30, turn: -0.4, halfWidthStart: 7, halfWidthEnd: 7 }])).toEqual(
      buildRoute([{ id: 'a', length: 30, turn: -0.4, halfWidthStart: 7, halfWidthEnd: 7 }])
    );
  });

  it.each([
    ['no segments', []],
    ['a zero-length segment', [{ id: 'a', length: 0, turn: 0, halfWidthStart: 8, halfWidthEnd: 8 }]],
    ['a non-finite turn', [{ id: 'a', length: 10, turn: Number.NaN, halfWidthStart: 8, halfWidthEnd: 8 }]],
    ['a corridor narrower than the ferry', [{ id: 'a', length: 10, turn: 0, halfWidthStart: 1, halfWidthEnd: 8 }]],
  ])('refuses %s', (_label, segments) => {
    expect(() => buildRoute(segments)).toThrow(RangeError);
  });
});

describe('projectToRoute', () => {
  it('measures distance along the route and signed lateral offset (right is positive)', () => {
    const p = projectToRoute(STRAIGHT, 12, 3);
    expect(p.s).toBeCloseTo(12, 6);
    expect(p.lateral).toBeCloseTo(3, 6);
    expect(projectToRoute(STRAIGHT, 12, -2).lateral).toBeCloseTo(-2, 6);
  });

  it('clamps to the ends of the route', () => {
    expect(projectToRoute(STRAIGHT, -10, 0).s).toBe(0);
    expect(projectToRoute(STRAIGHT, 90, 0).s).toBeCloseTo(40, 6);
  });

  it('round-trips with offsetPoint around a bend', () => {
    for (const [s, lat] of [
      [10, 0],
      [30, 2.5],
      [45, -3],
      [60, 1],
    ] as const) {
      const at = offsetPoint(BEND, s, lat);
      const p = projectToRoute(BEND, at.x, at.z);
      expect(p.s).toBeCloseTo(s, 0);
      expect(p.lateral).toBeCloseTo(lat, 1);
    }
  });
});

describe('zones', () => {
  const zone: CurrentZone = { from: 10, to: 30, ramp: 4, force: 300, mode: 'cross', side: 1 };

  it('fades a zone in and out smoothly and keeps it off outside its span', () => {
    expect(zoneWindow(zone, 5)).toBe(0);
    expect(zoneWindow(zone, 12)).toBeGreaterThan(0);
    expect(zoneWindow(zone, 12)).toBeLessThan(1);
    expect(zoneWindow(zone, 20)).toBe(1);
    expect(zoneWindow(zone, 35)).toBe(0);
  });

  it('pushes a cross-current toward the right bank (side +1) and the left (side -1)', () => {
    const right = currentAt([zone], { s: 20, heading: 0 });
    expect(right.fz).toBeCloseTo(300, 6);
    expect(right.fx).toBeCloseTo(0, 6);
    const left = currentAt([{ ...zone, side: -1 }], { s: 20, heading: 0 });
    expect(left.fz).toBeCloseTo(-300, 6);
  });

  it('turns with the river: the cross-current stays across the channel on a bend', () => {
    const f = currentAt([zone], { s: 20, heading: Math.PI / 2 });
    expect(f.fx).toBeCloseTo(-300, 6);
    expect(Math.abs(f.fz)).toBeLessThan(1e-6);
  });

  it('pushes against (head) or with (tail) the way of travel', () => {
    expect(currentAt([{ ...zone, mode: 'head' }], { s: 20, heading: 0 }).fx).toBeCloseTo(-300, 6);
    expect(currentAt([{ ...zone, mode: 'tail' }], { s: 20, heading: 0 }).fx).toBeCloseTo(300, 6);
  });

  it('adds nothing outside every zone', () => {
    expect(currentAt([zone], { s: 2, heading: 0 })).toEqual({ fx: 0, fz: 0, strength: 0 });
  });
});

describe('storm swell', () => {
  const storm: StormZone = { x: 50, z: 0, radius: 20, height: 0.2, heading: Math.PI / 2, wavelength: 9, period: 3.2 };

  it('is zero outside the storm and bounded by its height inside', () => {
    expect(stormHeight(storm, 0, 0, 1.3)).toBe(0);
    let peak = 0;
    for (let t = 0; t < 10; t += 0.05) peak = Math.max(peak, Math.abs(stormHeight(storm, 50, 0, t)));
    expect(peak).toBeGreaterThan(0.15);
    expect(peak).toBeLessThanOrEqual(0.2 + 1e-9);
  });

  it('fades to nothing at the edge, so the water never jumps', () => {
    for (let t = 0; t < 4; t += 0.3) expect(Math.abs(stormHeight(storm, 69.999, 0, t))).toBeLessThan(1e-6);
  });

  it('adds onto an existing surface, and a calm voyage returns the surface unchanged', () => {
    const base = () => 0.5;
    expect(withStorms(base, [])).toBe(base);
    const s = withStorms(base, [storm]);
    expect(s(0, 0, 0)).toBe(0.5);
    expect(s(50, 0, 0.4)).not.toBe(0.5);
  });

  it('warns before the storm, and says when the ferry is in it', () => {
    expect(stormWarning([storm], 0, 0)).toBeNull();
    const near = stormWarning([storm], 20, 0);
    expect(near).toMatchObject({ index: 0, inside: false });
    expect(near?.distance).toBeCloseTo(10, 6);
    expect(stormWarning([storm], 50, 0)).toMatchObject({ inside: true, distance: 0 });
  });
});

describe('docking frame', () => {
  const dock = dockFor(STRAIGHT);

  it('puts the quay at the end of the route, facing along it', () => {
    expect(dock.x).toBeCloseTo(40, 6);
    expect(dock.z).toBeCloseTo(0, 6);
    expect(dock.heading).toBeCloseTo(0, 6);
  });

  it('measures u (negative before the quay) and v (right is positive)', () => {
    expect(dockFrame(dock, 35, 1.5)).toEqual({ u: -5, v: 1.5 });
    expect(dockFrame(dock, 41, 0).u).toBe(1);
  });
});
