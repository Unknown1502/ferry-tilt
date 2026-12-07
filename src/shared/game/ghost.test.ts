import { describe, expect, it } from 'vitest';
import {
  GHOST_MAX_SAMPLES,
  GHOST_STRIDE,
  GHOST_VERSION,
  GhostRecorder,
  ghostAt,
  ghostGap,
  makeGhost,
  parseGhostTrack,
  type GhostTrack,
} from './ghost';
import { getPracticeVoyage } from './voyageDaily';
import { offsetPoint, routePoint, type Route } from '../sim/voyage';

const voyage = getPracticeVoyage('pv1-calm-river');
if (!voyage) throw new Error('The calm river practice voyage is missing');
const route: Route = voyage.world.route;
const ID = voyage.id;

/** A believable run: down the centre line at a steady pace, `lateral` metres off it, finishing near the quay. */
const sail = (lateral = 0, speed = 2.5): { pose: (step: number) => { x: number; z: number; yaw: number; roll: number }; steps: number } => {
  const end = route.length - 3;
  const steps = Math.ceil((end / speed) * 60);
  return {
    steps,
    pose: (step) => {
      const s = Math.min(end, (step / 60) * speed);
      const p = routePoint(route, s);
      const o = offsetPoint(route, s, lateral);
      return { x: o.x, z: o.z, yaw: p.heading, roll: 0 };
    },
  };
};

const record = (lateral = 0, score = 700, speed = 2.5): GhostTrack => {
  const run = sail(lateral, speed);
  const rec = new GhostRecorder();
  for (let step = 0; step <= run.steps; step++) rec.sample(step, run.pose(step));
  const track = rec.finish(ID, score, run.steps);
  if (!track) throw new Error('the recorder refused a good run');
  return track;
};

describe('GhostRecorder', () => {
  it('samples a few times a second and closes with the final pose', () => {
    const t = record();
    const n = t.pts.length / 4;
    expect(t.v).toBe(GHOST_VERSION);
    expect(n).toBe(Math.ceil(t.steps / GHOST_STRIDE) + 1);
    expect(t.id).toBe(ID);
    expect(t.score).toBe(700);
  });

  it('stores whole numbers only, so a track is small and exact', () => {
    expect(record().pts.every((v) => Number.isInteger(v))).toBe(true);
  });

  it('keeps a whole voyage well under the storage limit', () => {
    expect(JSON.stringify(record()).length).toBeLessThan(20_000);
  });

  it('refuses a run with a non-finite pose rather than storing garbage', () => {
    const rec = new GhostRecorder();
    rec.sample(0, { x: 0, z: 0, yaw: 0, roll: 0 });
    rec.sample(GHOST_STRIDE, { x: Number.NaN, z: 0, yaw: 0, roll: 0 });
    expect(rec.finish(ID, 500, GHOST_STRIDE)).toBeNull();
    const inf = new GhostRecorder();
    inf.sample(0, { x: Number.POSITIVE_INFINITY, z: 0, yaw: 0, roll: 0 });
    expect(inf.finish(ID, 500, 10)).toBeNull();
  });

  it('refuses a run too long to store and a run with no score', () => {
    const rec = new GhostRecorder();
    for (let i = 0; i <= GHOST_MAX_SAMPLES + 2; i++) rec.sample(i * GHOST_STRIDE, { x: i * 0.01, z: 0, yaw: 0, roll: 0 });
    expect(rec.finish(ID, 500, (GHOST_MAX_SAMPLES + 2) * GHOST_STRIDE)).toBeNull();
    const short = new GhostRecorder();
    short.sample(0, { x: 0, z: 0, yaw: 0, roll: 0 });
    expect(short.finish(ID, 0, 1)).toBeNull();
  });

  it('refuses a run that never sailed', () => {
    expect(new GhostRecorder().finish(ID, 500, 0)).toBeNull();
  });
});

describe('parseGhostTrack (stored data is untrusted)', () => {
  const good = record();
  const parsed = (value: unknown, id = ID) => parseGhostTrack(value, id);

  it('accepts exactly what the recorder wrote, after a JSON round trip', () => {
    expect(parsed(JSON.parse(JSON.stringify(good)))).toEqual(good);
  });

  it('refuses a track made for another voyage, even for the same day (the id carries the river fingerprint)', () => {
    expect(parsed(good, 'fv1-2026-12-04-00000000')).toBeNull();
    expect(parsed({ ...good, id: 'fv1-2026-12-04-00000000' })).toBeNull();
  });

  it('refuses a voyage id the store would not keep (empty, or longer than 60)', () => {
    const long = `fv1-${'x'.repeat(70)}`;
    expect(parseGhostTrack({ ...good, id: long }, long)).toBeNull();
    expect(parseGhostTrack({ ...good, id: '' }, '')).toBeNull();
  });

  it('reads only fields the object owns, so nothing is inherited from a polluted prototype', () => {
    const { v: _v, ...withoutVersion } = good;
    Object.defineProperty(Object.prototype, 'v', { value: GHOST_VERSION, configurable: true });
    try {
      expect(parseGhostTrack(withoutVersion, ID)).toBeNull();
    } finally {
      Reflect.deleteProperty(Object.prototype, 'v');
    }
  });

  it('refuses another schema version', () => {
    expect(parsed({ ...good, v: GHOST_VERSION + 1 })).toBeNull();
    expect(parsed({ ...good, v: 0 })).toBeNull();
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'ghost'],
    ['a number', 7],
    ['an empty object', {}],
  ])('refuses %s', (_label, value) => {
    expect(parsed(value)).toBeNull();
  });

  it('refuses a score outside 1..1000 or not whole', () => {
    for (const score of [0, -1, 1001, 99.5, Number.NaN, '700']) expect(parsed({ ...good, score })).toBeNull();
  });

  it('refuses a step count that does not match the samples', () => {
    expect(parsed({ ...good, steps: good.steps + 5 * GHOST_STRIDE })).toBeNull();
    expect(parsed({ ...good, steps: 0 })).toBeNull();
    expect(parsed({ ...good, steps: -3 })).toBeNull();
    expect(parsed({ ...good, steps: 1e9 })).toBeNull();
  });

  it('refuses samples that are not whole numbers, are NaN or Infinity, or are the wrong count', () => {
    const at = (i: number, v: unknown) => ({ ...good, pts: good.pts.map((p, j) => (j === i ? v : p)) });
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, '3', null]) expect(parsed(at(2, bad))).toBeNull();
    expect(parsed({ ...good, pts: good.pts.slice(0, -1) })).toBeNull();
    expect(parsed({ ...good, pts: good.pts.slice(0, -4) })).toBeNull();
    expect(parsed({ ...good, pts: 'x' })).toBeNull();
  });

  it('refuses angles and positions beyond what a ferry can have', () => {
    const at = (i: number, v: number) => ({ ...good, pts: good.pts.map((p, j) => (j === i ? v : p)) });
    expect(parsed(at(2, 9000))).toBeNull(); // yaw beyond pi
    expect(parsed(at(3, 5000))).toBeNull(); // roll beyond 90 degrees
    expect(parsed(at(0, 99_999_999))).toBeNull(); // 1000 km away
  });

  it('refuses a track with too many samples before it looks at any of them', () => {
    const n = GHOST_MAX_SAMPLES + 1;
    const pts = new Array<number>(n * 4).fill(0);
    expect(parsed({ v: GHOST_VERSION, id: ID, score: 500, steps: (n - 1) * GHOST_STRIDE, pts })).toBeNull();
  });
});

describe('makeGhost (does this track belong on this river?)', () => {
  it('accepts a run that follows the river and gives every sample its distance along it', () => {
    const g = makeGhost(record(), route);
    expect(g).not.toBeNull();
    const s = g?.s ?? [];
    expect(s[0]).toBeLessThan(2);
    expect(s[s.length - 1]).toBeGreaterThan(route.length - 8);
    for (let i = 1; i < s.length; i++) expect(s[i] ?? 0).toBeGreaterThanOrEqual((s[i - 1] ?? 0) - 0.5);
  });

  it('accepts a run that hugs a bank inside the corridor', () => {
    expect(makeGhost(record(2), route)).not.toBeNull();
  });

  it('takes the bank as the edge of the water: at the bank is fine, two metres beyond it is not', () => {
    // The calm river is 7.5 m either side of the middle once it narrows to the quay, wider in the open.
    const narrowest = Math.min(...Array.from({ length: 60 }, (_, i) => routePoint(route, (i / 59) * route.length).halfWidth));
    expect(makeGhost(record(narrowest - 0.2), route)).not.toBeNull();
    expect(makeGhost(record(narrowest + 2.5), route)).toBeNull();
  });

  it('refuses a track that runs further along the river between samples than she can move', () => {
    const t = record();
    const pts = [...t.pts];
    // Skip a stretch: every later sample 12 m further along (a short chord each time stays small, the jump is one step).
    const i = 20;
    for (let k = i; k < pts.length / 4; k++) pts[k * 4] = (pts[k * 4] ?? 0) + 1200;
    expect(makeGhost({ ...t, pts }, route)).toBeNull();
  });

  it('refuses a track that leaves the river (a path through the bank)', () => {
    expect(makeGhost(record(60), route)).toBeNull();
  });

  it('refuses a track that jumps across the map between samples', () => {
    const t = record();
    const pts = [...t.pts];
    pts[4 * 5] = (pts[4 * 5] ?? 0) + 5000; // 50 m east in a quarter of a second
    expect(makeGhost({ ...t, pts }, route)).toBeNull();
  });

  it('refuses a track that sails backwards up the river', () => {
    const t = record();
    const n = t.pts.length / 4;
    const pts: number[] = [];
    for (let i = n - 1; i >= 0; i--) pts.push(...t.pts.slice(i * 4, i * 4 + 4));
    expect(makeGhost({ ...t, pts }, route)).toBeNull();
  });

  it('refuses a track that starts or ends far from the river\'s ends', () => {
    const t = record();
    const pts = t.pts.slice(4 * 40); // drop the first ten seconds (25 m) of samples
    const steps = t.steps - 40 * GHOST_STRIDE;
    expect(makeGhost({ ...t, pts, steps }, route)).toBeNull();
    const cut = t.pts.slice(0, t.pts.length - 4 * 40);
    expect(makeGhost({ ...t, pts: cut, steps: t.steps - 40 * GHOST_STRIDE }, route)).toBeNull();
  });
});

describe('ghostAt and ghostGap', () => {
  const track = record();
  const ghost = makeGhost(track, route);
  if (!ghost) throw new Error('the good track was refused');

  it('starts at the start and parks at the quay after the run is over', () => {
    expect(ghostAt(ghost, 0).s).toBeLessThan(2);
    const end = ghostAt(ghost, track.steps + 10_000);
    expect(end.s).toBeGreaterThan(route.length - 8);
    expect(end.done).toBe(true);
    expect(ghostAt(ghost, track.steps).done).toBe(true);
    expect(ghostAt(ghost, 10).done).toBe(false);
  });

  it('moves smoothly between samples instead of jumping', () => {
    let prev = ghostAt(ghost, 0);
    for (let step = 1; step < track.steps; step++) {
      const p = ghostAt(ghost, step);
      expect(Math.hypot(p.x - prev.x, p.z - prev.z)).toBeLessThan(0.15);
      prev = p;
    }
  });

  it('is exact on a sample and halfway between two', () => {
    const a = ghostAt(ghost, 4 * GHOST_STRIDE);
    const b = ghostAt(ghost, 5 * GHOST_STRIDE);
    const mid = ghostAt(ghost, 4 * GHOST_STRIDE + GHOST_STRIDE / 2);
    expect(mid.x).toBeCloseTo((a.x + b.x) / 2, 2);
    expect(mid.z).toBeCloseTo((a.z + b.z) / 2, 2);
  });

  it('turns the short way round when the heading wraps', () => {
    const wrap: GhostTrack = { v: GHOST_VERSION, id: ID, score: 500, steps: GHOST_STRIDE, pts: [0, 0, 3100, 0, 10, 0, -3100, 0] };
    const g = { track: wrap, s: [0, 0.1] };
    const yaw = ghostAt(g, GHOST_STRIDE / 2).yaw;
    expect(Math.abs(Math.abs(yaw) - Math.PI)).toBeLessThan(0.1);
  });

  it('reports how far ahead of or behind the best run a ferry is', () => {
    const here = ghostAt(ghost, 600).s;
    expect(ghostGap(ghost, 600, here - 10)).toBeCloseTo(10, 5);
    expect(ghostGap(ghost, 600, here + 10)).toBeCloseTo(-10, 5);
    expect(ghostGap(ghost, 600, here)).toBeCloseTo(0, 5);
  });

  it('two runs of the same pace give a gap of nothing, and a faster run is ahead', () => {
    const faster = record(0, 800, 3.2);
    const f = makeGhost(faster, route);
    expect(f).not.toBeNull();
    if (!f) return;
    expect(Math.abs(ghostGap(ghost, 900, ghostAt(ghost, 900).s))).toBeLessThan(1e-9);
    expect(ghostGap(ghost, 900, ghostAt(f, 900).s)).toBeLessThan(-5);
  });
});
