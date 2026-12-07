import * as CANNON from 'cannon-es';
import { describe, expect, it } from 'vitest';
import { FerrySim, type SimEvent } from './ferrySim';
import { DOCK, buildRoute, dockFor, dockFrame, projectToRoute, stormHeight, type VoyageSimConfig } from './voyage';

const river = (halfWidth = 10, length = 160, turn = 0): VoyageSimConfig => ({
  route: buildRoute([{ id: 'r', length, turn, halfWidthStart: halfWidth, halfWidthEnd: halfWidth }]),
  obstacles: [],
  currents: [],
  storms: [],
});

type Helm = (sim: FerrySim, t: number) => [-1 | 0 | 1, boolean];
const steady: Helm = () => [0, false];

/** Sail for `seconds`, setting the helm each step. Returns the worst tilt and every event. */
const sail = (sim: FerrySim, seconds: number, helm: Helm = steady) => {
  let peakTilt = 0;
  const events: SimEvent[] = [];
  const steps = Math.round(seconds / sim.simParams.dt);
  for (let i = 0; i < steps; i++) {
    const [steer, brake] = helm(sim, sim.time);
    sim.setHelm(steer, brake);
    sim.step();
    peakTilt = Math.max(peakTilt, sim.tiltDeg());
    events.push(...sim.drainEvents());
  }
  return { peakTilt, events };
};

const speedOf = (sim: FerrySim) => Math.hypot(sim.ferry.velocity.x, sim.ferry.velocity.z);
const headingOf = (sim: FerrySim) => {
  const f = sim.ferry.quaternion.vmult(new CANNON.Vec3(1, 0, 0));
  return Math.atan2(f.z, f.x);
};

const departed = (voyage: VoyageSimConfig) => {
  const sim = new FerrySim({ voyage });
  sail(sim, 1);
  expect(sim.depart()).toBe(true);
  return sim;
};

describe('a ferry at her berth', () => {
  it('stays moored at Port A until she departs', () => {
    const sim = new FerrySim({ voyage: river() });
    sim.setHelm(0, false);
    sail(sim, 6);
    expect(Math.abs(sim.ferry.position.x)).toBeLessThan(0.3);
    expect(sim.voyageStatus?.departed).toBe(false);
  });

  it('can depart once, and only a voyage can depart', () => {
    const sim = new FerrySim({ voyage: river() });
    expect(sim.depart()).toBe(true);
    expect(sim.depart()).toBe(false);
    expect(new FerrySim().depart()).toBe(false);
    expect(new FerrySim().voyageStatus).toBeNull();
  });
});

describe('sailing', () => {
  it('moves the ferry along the river to a steady cruise, in a straight line', () => {
    const sim = departed(river());
    sail(sim, 12);
    expect(sim.ferry.position.x).toBeGreaterThan(20);
    expect(speedOf(sim)).toBeGreaterThan(2.2);
    expect(speedOf(sim)).toBeLessThan(3.4);
    expect(Math.abs(sim.ferry.position.z)).toBeLessThan(0.4);
    expect(Math.abs(headingOf(sim))).toBeLessThan(0.03);
  });

  it('is the same every time (a recorded voyage replays exactly)', () => {
    const run = () => {
      const sim = departed(river());
      sail(sim, 8, (_s, t) => [t > 3 && t < 5 ? 1 : 0, false]);
      return sim.snapshot();
    };
    expect(run()).toEqual(run());
  });

  it('steers right (toward +Z) and left (toward -Z), and straightens when the helm is released', () => {
    const right = departed(river());
    sail(right, 6, (_s, t) => [t < 4 ? 1 : 0, false]);
    expect(right.ferry.position.z).toBeGreaterThan(1.5);
    expect(headingOf(right)).toBeGreaterThan(0.15);
    const left = departed(river());
    sail(left, 6, (_s, t) => [t < 4 ? -1 : 0, false]);
    expect(left.ferry.position.z).toBeLessThan(-1.5);
    expect(headingOf(left)).toBeLessThan(-0.15);
  });

  it('holds the heading she was left on when the helm is centred, so a loaded list does not walk her off', () => {
    const sim = departed(river(30, 400));
    const heading = () => {
      const f = sim.ferry.quaternion.vmult(new CANNON.Vec3(1, 0, 0));
      return Math.atan2(f.z, f.x);
    };
    sail(sim, 0.8, () => [1, false]);
    sail(sim, 4, steady);
    const settled = heading();
    expect(settled).toBeGreaterThan(0.05);
    sail(sim, 12, steady);
    expect(Math.abs(heading() - settled)).toBeLessThan(0.02);
  });

  it('turns more slowly at a crawl than at speed (the rudder needs water moving past it)', () => {
    const fast = departed(river());
    sail(fast, 10);
    const slow = departed(river());
    sail(slow, 1, () => [0, true]);
    const turnRate = (sim: FerrySim) => {
      const before = headingOf(sim);
      sail(sim, 1, () => [1, sim === slow]);
      return headingOf(sim) - before;
    };
    expect(turnRate(slow)).toBeLessThan(turnRate(fast));
  });

  it('brakes to a stop', () => {
    const sim = departed(river());
    sail(sim, 8);
    sail(sim, 6, () => [0, true]);
    expect(speedOf(sim)).toBeLessThan(0.25);
  });

  it('heels in a turn: steering hard at speed tilts a loaded deck more than sailing straight', () => {
    const loaded = () => {
      const sim = new FerrySim({ voyage: river(14) });
      for (const [id, x, z] of [
        ['safe', -0.8, 0],
        ['chest', 0.8, 0],
        ['fridge', 0, 0],
      ] as const) {
        sim.spawnCargo(id, x, z, 0);
        sail(sim, 1.5);
      }
      sail(sim, 2);
      sim.depart();
      sail(sim, 9);
      return sim;
    };
    const windowPeak = (sim: FerrySim, steer: -1 | 0 | 1) => sail(sim, 4, () => [steer, false]).peakTilt;
    // Measured in tools/voyage.tune.ts: about 4.4 degrees turning against 2.5 going straight.
    expect(windowPeak(loaded(), 1)).toBeGreaterThan(windowPeak(loaded(), 0) + 1);
  });
});

describe('the river and what is in it', () => {
  it('pushes the ferry toward the bank in a cross-current', () => {
    const calm = departed(river());
    sail(calm, 10);
    const cfg = river();
    const pushed = departed({ ...cfg, currents: [{ from: 5, to: 150, ramp: 5, force: 400, mode: 'cross', side: 1 }] });
    sail(pushed, 10);
    expect(pushed.ferry.position.z).toBeGreaterThan(calm.ferry.position.z + 0.5);
    expect(pushed.voyageStatus?.current.strength).toBeGreaterThan(0);
  });

  it('stops the ferry at a rock, counts one collision, and wears down the hull', () => {
    const cfg: VoyageSimConfig = { ...river(), obstacles: [{ kind: 'rock', x: 30, z: 0, radius: 1.5 }] };
    const sim = departed(cfg);
    const { events } = sail(sim, 14);
    const hits = events.filter((e) => e.type === 'collision');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ kind: 'rock' });
    expect(sim.ferry.position.x).toBeLessThan(30 - 1.5);
    expect(sim.voyageStatus?.collisions).toBe(1);
    expect(sim.voyageStatus?.hull).toBeLessThan(100);
    expect(sim.voyageStatus?.hull).toBeGreaterThan(0);
  });

  it('keeps the ferry inside the banks and counts the first hard hit', () => {
    const cfg = river(6);
    const sim = departed(cfg);
    const { events } = sail(sim, 14, () => [1, false]);
    for (const p of [sim.ferry.position]) {
      const q = projectToRoute(cfg.route, p.x, p.z);
      expect(Math.abs(q.lateral)).toBeLessThan(q.halfWidth + 0.05);
    }
    expect(events.some((e) => e.type === 'collision' && e.kind === 'bank')).toBe(true);
  });

  it('does not count a gentle graze as a collision', () => {
    const cfg: VoyageSimConfig = { ...river(), obstacles: [{ kind: 'rock', x: 30, z: 0, radius: 1.5 }] };
    const sim = departed(cfg);
    sail(sim, 10, (s) => [0, s.ferry.position.x > 18]);
    expect(sim.voyageStatus?.collisions).toBe(0);
    expect(sim.voyageStatus?.hull).toBe(100);
  });

  it('wrecks the hull after enough hard hits', () => {
    const cfg: VoyageSimConfig = {
      ...river(),
      obstacles: [
        { kind: 'rock', x: 22, z: 0, radius: 1.5 },
        { kind: 'rock', x: 22, z: 4, radius: 1.5 },
        { kind: 'rock', x: 22, z: -4, radius: 1.5 },
      ],
    };
    const sim = departed(cfg);
    // There is no reverse, so put her back in front of the rocks at speed each time.
    for (let run = 0; run < 12 && (sim.voyageStatus?.hull ?? 0) > 0; run++) {
      sim.ferry.position.set(15, sim.ferry.position.y, 0);
      sim.ferry.velocity.set(4, 0, 0);
      sail(sim, 2);
    }
    expect(sim.voyageStatus?.hull).toBe(0);
  });

  it('lifts the water inside a storm and leaves it flat outside', () => {
    const storm = { x: 60, z: 0, radius: 20, height: 0.2, heading: Math.PI / 2, wavelength: 9, period: 3.2 };
    const sim = new FerrySim({ voyage: { ...river(), storms: [storm] } });
    const calm = new FerrySim({ voyage: river() });
    let moved = 0;
    for (let i = 0; i < 240; i += 15) {
      for (let k = 0; k < 15; k++) {
        sim.step();
        calm.step();
      }
      moved = Math.max(moved, Math.abs(stormHeight(storm, 60, 0, sim.time)));
      // Far from the storm the water is exactly what a calm voyage has.
      expect(sim.surfaceAt(0, 0)).toBe(calm.surfaceAt(0, 0));
    }
    expect(moved).toBeGreaterThan(0.05);
    expect(Math.abs(sim.surfaceAt(60, 0) - calm.surfaceAt(60, 0))).toBeGreaterThan(0.02);
  });
});

describe('berthing', () => {
  const approach = (cfg: VoyageSimConfig, steerFor: Helm, seconds = 80) => {
    const sim = departed(cfg);
    const out = sail(sim, seconds, steerFor);
    return { sim, ...out };
  };
  const dockStatus = (sim: FerrySim) => sim.voyageStatus?.dock;

  it('eases in and berths when she is aligned, slow and in the berth for a moment, and measures how well', () => {
    const { sim } = approach(river(9, 120), steady);
    expect(dockStatus(sim)?.docked).toBe(true);
    expect(dockStatus(sim)?.quality).toBeGreaterThan(0.5);
    expect(dockStatus(sim)?.quality).toBeLessThanOrEqual(1);
  });

  it('needs the berth to be held: the first moment in the berth is not enough', () => {
    const cfg = river(9, 120);
    const sim = departed(cfg);
    let firstAligned: number | null = null;
    let dockedAt: number | null = null;
    sail(sim, 60, (s) => {
      const d = s.voyageStatus?.dock;
      if (d?.aligned && firstAligned === null) firstAligned = s.time;
      if (d?.docked && dockedAt === null) dockedAt = s.time;
      return [0, false];
    });
    expect(firstAligned).not.toBeNull();
    expect(dockedAt).not.toBeNull();
    expect((dockedAt ?? 0) - (firstAligned ?? 0)).toBeGreaterThanOrEqual(DOCK.holdSeconds - 0.1);
  });

  it('does not berth a ferry that is off the line, however long she stays at the quay', () => {
    const cfg = river(9, 120);
    const sim = departed(cfg);
    // Held 2.6 m to starboard of the berth's line (limit 1.0 m).
    sail(sim, 60, (s) => [s.voyageStatus && s.voyageStatus.lateral < 2.6 && s.time < 8 ? 1 : s.voyageStatus && s.voyageStatus.lateral > 2.6 ? -1 : 0, false]);
    expect(dockStatus(sim)?.docked).toBe(false);
  });

  it('braking holds her short of the berth; letting go carries her in', () => {
    const cfg = river(9, 120);
    const dock = dockFor(cfg.route);
    const sim = departed(cfg);
    sail(sim, 60, (s) => {
      const { u } = dockFrame(dock, s.ferry.position.x, s.ferry.position.z);
      return [0, -DOCK.stopDistance - u < 8];
    });
    expect(dockStatus(sim)?.docked).toBe(false);
    expect(speedOf(sim)).toBeLessThan(0.2);
    expect(dockStatus(sim)?.toGo).toBeGreaterThan(5);
    sail(sim, 30, steady);
    expect(dockStatus(sim)?.docked).toBe(true);
  });

  it('counts a fast arrival as a collision with the quay, not a berthing', () => {
    const cfg = river(9, 120);
    const sim = departed(cfg);
    const dock = dockFor(cfg.route);
    sim.ferry.position.set(dock.x - 2.4, sim.ferry.position.y, 0);
    sim.ferry.velocity.set(4, 0, 0);
    const { events } = sail(sim, 6, steady);
    expect(events.some((e) => e.type === 'collision' && e.kind === 'quay')).toBe(true);
    expect(sim.voyageStatus?.hull).toBeLessThan(100);
  });

  it('shows how far the berth has been held', () => {
    const sim = departed(river(9, 120));
    let peakHold = 0;
    sail(sim, 60, (s) => {
      peakHold = Math.max(peakHold, s.voyageStatus?.dock.hold ?? 0);
      return [0, false];
    });
    expect(peakHold).toBe(1);
  });
});
