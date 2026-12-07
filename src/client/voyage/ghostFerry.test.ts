import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GhostFerry, gapText, ghostBrief } from './ghostFerry';
import { GhostStore } from '../progress/ghostStore';
import type { StoragePort } from '../progress/history';
import { FERRY } from '../../shared/sim/config';
import { getPracticeVoyage, PRACTICE_VOYAGES, type PlayableVoyage } from '../../shared/game/voyageDaily';
import { offsetPoint, routePoint } from '../../shared/sim/voyage';

const memory = (): StoragePort & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const voyage = (): PlayableVoyage => {
  const v = getPracticeVoyage('pv1-calm-river');
  if (!v) throw new Error('missing practice voyage');
  return v;
};

/** Sail the river in `ferry`'s eyes, step by step, as the app would. */
const sail = (g: GhostFerry, v: PlayableVoyage, speed: number): number => {
  const end = v.world.route.length - 3;
  const steps = Math.ceil((end / speed) * 60);
  const pose = (step: number) => {
    const s = Math.min(end, (step / 60) * speed);
    const o = offsetPoint(v.world.route, s, 0);
    return { x: o.x, z: o.z, yaw: routePoint(v.world.route, s).heading, roll: 0 };
  };
  g.begin(pose(0));
  for (let step = 1; step <= steps; step++) g.sample(step, pose(step));
  return steps;
};

const setup = (storage: StoragePort | null = memory()) => {
  const scene = new THREE.Scene();
  const store = new GhostStore(storage);
  return { scene, store, ghost: new GhostFerry(scene, FERRY, store) };
};

describe('GhostFerry', () => {
  it('has no ghost on a first run, and says so', () => {
    const { ghost } = setup();
    ghost.arm('daily', voyage());
    expect(ghost.has()).toBe(false);
    expect(ghostBrief(false, true)).toMatch(/none yet/i);
    expect(ghostBrief(false, true)).toMatch(/this device only/i);
  });

  it('saves a delivered run and shows it as the ghost on the next run of the same voyage', () => {
    const storage = memory();
    const first = setup(storage);
    first.ghost.arm('daily', voyage());
    const steps = sail(first.ghost, voyage(), 2.5);
    expect(first.ghost.finish(true, 750, steps)).toEqual({ against: null, saved: true });

    const second = setup(storage);
    second.ghost.arm('daily', voyage());
    expect(second.ghost.has()).toBe(true);
    expect(second.ghost.bestSteps()).toBe(steps);
  });

  it('never saves a run that does not count (a loss, a void run, a debug-steered run)', () => {
    const { ghost } = setup();
    ghost.arm('daily', voyage());
    const steps = sail(ghost, voyage(), 2.5);
    expect(ghost.finish(false, 750, steps).saved).toBe(false);
    ghost.arm('daily', voyage());
    sail(ghost, voyage(), 2.5);
    expect(ghost.finish(true, 0, 100).saved).toBe(false);
    ghost.arm('daily', voyage());
    expect(ghost.has()).toBe(false);
  });

  it('never keeps a delivered-looking track that does not fit the river, so it cannot block a good run', () => {
    const { ghost, store } = setup();
    ghost.arm('daily', voyage());
    // Sail only part of the river, then claim a delivery with a score.
    const v = voyage();
    const half = v.world.route.length / 2;
    const steps = Math.ceil((half / 2.5) * 60);
    ghost.begin({ x: 0, z: 0, yaw: 0, roll: 0 });
    for (let step = 1; step <= steps; step++) {
      const s = Math.min(half, (step / 60) * 2.5);
      const o = offsetPoint(v.world.route, s, 0);
      ghost.sample(step, { x: o.x, z: o.z, yaw: routePoint(v.world.route, s).heading, roll: 0 });
    }
    expect(ghost.finish(true, 900, steps).saved).toBe(false);
    expect(store.load('daily', v.id)).toBeNull();
  });

  it('does not show a ghost from another voyage, another mode, or a classic run', () => {
    const storage = memory();
    const a = setup(storage);
    a.ghost.arm('daily', voyage());
    a.ghost.finish(true, 700, sail(a.ghost, voyage(), 2.5));

    const b = setup(storage);
    const other = PRACTICE_VOYAGES.find((p) => p.id !== voyage().id);
    if (!other) throw new Error('need a second practice voyage');
    b.ghost.arm('daily', other);
    expect(b.ghost.has()).toBe(false);
    b.ghost.arm('practice', voyage());
    expect(b.ghost.has()).toBe(false);
    b.ghost.arm('daily', voyage());
    expect(b.ghost.has()).toBe(true);
    b.ghost.clear();
    expect(b.ghost.has()).toBe(false);
  });

  it('refuses a stored track that does not fit the river (it is never drawn)', () => {
    const storage = memory();
    const a = setup(storage);
    a.ghost.arm('daily', voyage());
    a.ghost.finish(true, 700, sail(a.ghost, voyage(), 2.5));
    // Shift every position 80 m sideways: still a well-formed track, but not on this river.
    const raw: unknown = JSON.parse(storage.data.get('ferry-tilt:ghosts') ?? '{}');
    const text = JSON.stringify(raw).replace(/"pts":\[(-?\d+),(-?\d+)/, (_m, x: string, z: string) => `"pts":[${x},${Number(z) + 8000}`);
    storage.data.set('ferry-tilt:ghosts', text);
    const b = setup(storage);
    b.ghost.arm('daily', voyage());
    expect(b.ghost.has()).toBe(false);
  });

  it('draws the ghost behind a faster live ferry and ahead of a slower one, as a plain picture with no physics', () => {
    const storage = memory();
    const a = setup(storage);
    a.ghost.arm('daily', voyage());
    a.ghost.finish(true, 700, sail(a.ghost, voyage(), 2.5));

    const b = setup(storage);
    b.ghost.arm('daily', voyage());
    const live = { x: 0, y: 1, z: 0 };
    const flat = () => 0;
    const t = 20 * 60; // twenty seconds in: the ghost is 50 m along
    const behind = b.ghost.place(t, 80, live, flat);
    expect(behind).not.toBeNull();
    expect(behind ?? 0).toBeLessThan(-20);
    const ahead = b.ghost.place(t, 10, live, flat);
    expect(ahead ?? 0).toBeGreaterThan(20);
    const mesh = b.scene.getObjectByName('ghost-ferry');
    expect(mesh?.visible).toBe(true);
    // Nothing in a scene graph object is a physics body: the ghost has no body, so cargo cannot touch it.
    expect(Object.keys(mesh ?? {})).not.toContain('body');
  });

  it('can be hidden, and stays hidden for the next run', () => {
    const storage = memory();
    const a = setup(storage);
    a.ghost.arm('daily', voyage());
    a.ghost.finish(true, 700, sail(a.ghost, voyage(), 2.5));
    const b = setup(storage);
    b.ghost.arm('daily', voyage());
    b.ghost.setVisible(false);
    expect(b.ghost.place(600, 10, { x: 0, y: 1, z: 0 }, () => 0)).toBeNull();
    expect(b.scene.getObjectByName('ghost-ferry')?.visible).toBe(false);
    const c = setup(storage);
    c.ghost.arm('daily', voyage());
    expect(c.ghost.visible()).toBe(false);
    expect(ghostBrief(true, false)).toMatch(/hidden/i);
  });

  it('is clearly not the live ferry: translucent, tinted and not casting shadows', () => {
    const { scene } = setup();
    const mesh = scene.getObjectByName('ghost-ferry');
    let parts = 0;
    mesh?.traverse((n) => {
      if (n instanceof THREE.Mesh) {
        parts++;
        const m = n.material;
        expect(m instanceof THREE.MeshStandardMaterial && m.transparent && m.opacity < 0.5 && !m.depthWrite).toBe(true);
        expect(n.castShadow).toBe(false);
      }
    });
    expect(parts).toBeGreaterThan(3);
  });

  it('keeps its own best when storage is missing, for this page', () => {
    const { ghost } = setup(null);
    ghost.arm('daily', voyage());
    expect(ghost.finish(true, 700, sail(ghost, voyage(), 2.5)).saved).toBe(false);
    ghost.arm('daily', voyage());
    expect(ghost.has()).toBe(true);
  });
});

describe('gapText', () => {
  it('speaks in plain words', () => {
    expect(gapText(12.4)).toBe('12 m behind your personal best');
    expect(gapText(-8)).toBe('8 m ahead of your personal best');
    expect(gapText(0.4)).toBe('Level with your personal best');
    expect(gapText(-1.2)).toBe('Level with your personal best');
  });
});
