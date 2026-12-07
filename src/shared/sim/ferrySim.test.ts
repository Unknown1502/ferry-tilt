import { describe, expect, it } from 'vitest';
import type * as CANNON from 'cannon-es';
import { FerrySim } from './ferrySim';
import { FERRY, RULES, SIM, WATER } from './config';
import { bottomOffset, getCargoDef, type CargoId } from '../game/cargo';
import { placementRect } from '../game/placement';

const stepsFor = (seconds: number) => Math.round(seconds / SIM.dt);

const run = (sim: FerrySim, seconds: number, each?: () => void) => {
  for (let i = 0; i < stepsFor(seconds); i++) {
    sim.step();
    each?.();
  }
};

/** Average ferry height over a window, which cancels the swell's heave. */
const meanFerryY = (sim: FerrySim, seconds: number) => {
  let sum = 0;
  const n = stepsFor(seconds);
  for (let i = 0; i < n; i++) {
    sim.step();
    sum += sim.ferry.position.y;
  }
  return sum / n;
};

/** Drop an item from its normal hang height and wait for it to land and settle. */
const dropAndSettle = (sim: FerrySim, id: CargoId, x: number, z: number, quarterTurns = 0) => {
  const item = sim.spawnCargo(id, x, z, quarterTurns);
  for (let i = 0; i < stepsFor(6) && item.landedStep === null && item.lostStep === null; i++) sim.step();
  run(sim, 1.5);
  return item;
};

/** Clamp a desired (x, z) to the deck for this item: what the player controls allow. */
const onDeck = (id: CargoId, x: number, z: number, quarterTurns = 0) => {
  const r = placementRect(getCargoDef(id), quarterTurns, FERRY);
  return [Math.min(r.maxX, Math.max(r.minX, x)), Math.min(r.maxZ, Math.max(r.minZ, z))] as const;
};

describe('FerrySim: rigid bodies', () => {
  it('an object falls under gravity before it touches anything', () => {
    const sim = new FerrySim();
    const crate = sim.spawnCargoAt('crate', 0, 8, 0, 0);
    const y0 = crate.body.position.y;
    const n = stepsFor(0.4);
    run(sim, 0.4);
    const fallen = y0 - crate.body.position.y;
    // Semi-implicit Euler from rest moves g*dt^2 * n(n+1)/2 in n steps (about
    // 4% more than the continuous 1/2 g t^2 at this step count); linear damping
    // removes a little of that.
    const expected = Math.abs(SIM.gravity) * SIM.dt * SIM.dt * ((n * (n + 1)) / 2);
    expect(crate.landedStep).toBeNull();
    expect(fallen).toBeGreaterThan(expected * 0.98);
    expect(fallen).toBeLessThanOrEqual(expected * 1.0000001);
  });

  it('an object collides with the ferry, raises a landing event, and comes to rest on the deck', () => {
    const sim = new FerrySim();
    const crate = sim.spawnCargo('crate', 0, 0, 0);
    run(sim, 4);
    expect(crate.landedStep).not.toBeNull();
    const events = sim.drainEvents();
    const landed = events.find((e) => e.type === 'landed' && e.uid === crate.uid);
    expect(landed).toBeDefined();
    expect(landed && landed.type === 'landed' ? landed.impactSpeed : 0).toBeGreaterThan(1);
    // Resting on top of the deck: bottom of crate ~ deck surface, well above water.
    const crateBottom = crate.body.position.y - 0.4;
    expect(Math.abs(crateBottom - sim.deckTopY())).toBeLessThan(0.06);
    expect(crateBottom).toBeGreaterThan(0);
    expect(Math.hypot(crate.body.velocity.x, crate.body.velocity.y, crate.body.velocity.z)).toBeLessThan(0.2);
  });

  it('flags an object that misses the ferry as overboard', () => {
    const sim = new FerrySim();
    const crate = sim.spawnCargoAt('crate', 6, 2, 0, 0);
    run(sim, 3);
    expect(crate.lostStep).not.toBeNull();
    expect(crate.landedStep).toBeNull();
    expect(sim.drainEvents().some((e) => e.type === 'overboard' && e.uid === crate.uid)).toBe(true);
    // Sinking far below the surface is ordinary overboard, not an invalid state.
    expect(crate.body.position.y).toBeLessThan(RULES.overboardY);
    expect(sim.fault).toBeNull();
  });

  it('flags an item beyond the overboard radius as overboard while all values are finite', () => {
    const sim = new FerrySim();
    const crate = sim.spawnCargoAt('crate', RULES.overboardRadius + 1, 3, 0, 0);
    sim.step();
    expect(crate.body.position.y).toBeGreaterThan(RULES.overboardY);
    expect(crate.lostStep).toBe(sim.stepIndex);
    expect(sim.drainEvents().some((e) => e.type === 'overboard' && e.uid === crate.uid)).toBe(true);
    expect(sim.fault).toBeNull();
  });
});

describe('FerrySim: buoyancy', () => {
  it('floats without cargo: stays afloat, level, and bounded for 10 s', () => {
    const sim = new FerrySim();
    run(sim, 2);
    let minY = Infinity;
    let maxY = -Infinity;
    let maxTilt = 0;
    run(sim, 10, () => {
      minY = Math.min(minY, sim.ferry.position.y);
      maxY = Math.max(maxY, sim.ferry.position.y);
      maxTilt = Math.max(maxTilt, sim.tiltDeg());
    });
    expect(Number.isFinite(minY) && Number.isFinite(maxY)).toBe(true);
    expect(maxY - minY).toBeLessThan(0.15);
    expect(maxTilt).toBeLessThan(1.5);
    // Afloat: deck above water, hull bottom below it.
    expect(sim.deckTopY()).toBeGreaterThan(0.2);
    expect(sim.ferry.position.y + FERRY.centerOfMass[1] * -1 - FERRY.halfExtents[1]).toBeLessThan(0);
  });

  it('additional load increases the draft by about m / (rho * A)', () => {
    const empty = new FerrySim();
    run(empty, 4);
    const yEmpty = meanFerryY(empty, 8.4);

    const loaded = new FerrySim();
    dropAndSettle(loaded, 'safe', 0, 0);
    run(loaded, 2.5);
    const yLoaded = meanFerryY(loaded, 8.4);

    const area = 4 * FERRY.halfExtents[0] * FERRY.halfExtents[2];
    const expected = getCargoDef('safe').mass / (WATER.density * area);
    const sink = yEmpty - yLoaded;
    expect(sink).toBeGreaterThan(expected * 0.75);
    expect(sink).toBeLessThan(expected * 1.25);
  });

  it('a centred load keeps the ferry level; the same load at the edge tilts it toward that edge', () => {
    const centred = new FerrySim();
    dropAndSettle(centred, 'safe', 0, 0);
    run(centred, 2);
    let centredTilt = 0;
    run(centred, 4, () => (centredTilt = Math.max(centredTilt, centred.tiltDeg())));
    expect(centredTilt).toBeLessThan(1.5);

    const edge = new FerrySim();
    const [x, z] = onDeck('safe', 0, 99);
    dropAndSettle(edge, 'safe', x, z);
    run(edge, 3);
    expect(edge.tiltDeg()).toBeGreaterThan(2.5);
    // The deck normal leans toward +Z when the +Z side is lower.
    expect(edge.deckNormal().z).toBeGreaterThan(0);
  });

  it('damping reduces heave oscillation after a disturbance', () => {
    const sim = new FerrySim();
    run(sim, 4);
    const eq = meanFerryY(sim, 8.4);
    sim.ferry.position.y += 0.3;
    let early = 0;
    run(sim, 1, () => (early = Math.max(early, Math.abs(sim.ferry.position.y - eq))));
    run(sim, 2);
    let late = 0;
    run(sim, 1, () => (late = Math.max(late, Math.abs(sim.ferry.position.y - eq))));
    expect(late).toBeLessThan(early * 0.25);
  });

  it('recovers from a small roll disturbance', () => {
    const sim = new FerrySim();
    run(sim, 3);
    sim.ferry.angularVelocity.set(0.6, 0, 0.3);
    let peak = 0;
    run(sim, 1, () => (peak = Math.max(peak, sim.tiltDeg())));
    expect(peak).toBeGreaterThan(2);
    run(sim, 5);
    expect(sim.tiltDeg()).toBeLessThan(1.5);
  });

  it('a reckless one-sided heavy stack capsizes the ferry', () => {
    const sim = new FerrySim();
    let maxTilt = 0;
    for (const id of ['safe', 'piano', 'anvil', 'fridge', 'chest'] as const) {
      const [x, z] = onDeck(id, 0, 99);
      const item = sim.spawnCargo(id, x, z, 0);
      for (let i = 0; i < stepsFor(6) && item.landedStep === null && item.lostStep === null; i++) {
        sim.step();
        maxTilt = Math.max(maxTilt, sim.tiltDeg());
      }
      run(sim, 1.5, () => (maxTilt = Math.max(maxTilt, sim.tiltDeg())));
      if (maxTilt > RULES.capsizeTiltDeg) break;
    }
    expect(maxTilt).toBeGreaterThan(RULES.capsizeTiltDeg);
  });

  it('keeps every body finite when all ten items are piled on chaotically', () => {
    const sim = new FerrySim();
    const ids: CargoId[] = ['piano', 'duck', 'safe', 'watermelon', 'plank', 'barrel', 'anvil', 'fridge', 'crate', 'chest'];
    ids.forEach((id, i) => {
      const [x, z] = onDeck(id, ((i * 37) % 7) - 3, ((i * 53) % 5) - 2, i);
      sim.spawnCargo(id, x, z, i % 4);
      run(sim, 0.35);
    });
    run(sim, 15);
    for (const b of [sim.ferry, ...sim.cargo.map((c) => c.body)]) {
      expect(Number.isFinite(b.position.x + b.position.y + b.position.z)).toBe(true);
      expect(Number.isFinite(b.quaternion.x + b.quaternion.y + b.quaternion.z + b.quaternion.w)).toBe(true);
    }
    expect(sim.fault).toBeNull();
  });
});

describe('FerrySim: invalid physics state', () => {
  type Setter = (body: CANNON.Body, value: number) => void;
  const FIELDS: Array<[string, Setter]> = [
    ['position.x', (b, v) => (b.position.x = v)],
    ['position.y', (b, v) => (b.position.y = v)],
    ['position.z', (b, v) => (b.position.z = v)],
    ['velocity.x', (b, v) => (b.velocity.x = v)],
    ['velocity.y', (b, v) => (b.velocity.y = v)],
    ['velocity.z', (b, v) => (b.velocity.z = v)],
    ['angularVelocity.x', (b, v) => (b.angularVelocity.x = v)],
    ['angularVelocity.y', (b, v) => (b.angularVelocity.y = v)],
    ['angularVelocity.z', (b, v) => (b.angularVelocity.z = v)],
    ['quaternion.x', (b, v) => (b.quaternion.x = v)],
    ['quaternion.y', (b, v) => (b.quaternion.y = v)],
    ['quaternion.z', (b, v) => (b.quaternion.z = v)],
    ['quaternion.w', (b, v) => (b.quaternion.w = v)],
  ];
  const CASES = FIELDS.flatMap(([field, set]) =>
    [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY].map((value) => ({ field, set, value }))
  );

  it.each(CASES)('cargo $field = $value stops the simulation instead of counting as overboard', ({ field, set, value }) => {
    const sim = new FerrySim();
    const crate = sim.spawnCargo('crate', 0, 0, 0);
    run(sim, 0.5);
    sim.drainEvents();
    const at = sim.stepIndex;
    set(crate.body, value);

    sim.step();
    expect(sim.fault).toEqual({ step: at, body: crate.uid, field });
    expect(sim.stepIndex).toBe(at);
    expect(crate.lostStep).toBeNull();
    expect(sim.drainEvents()).toEqual([]);

    // Terminal: later steps integrate, collide and measure nothing.
    const frozen = sim.snapshot();
    run(sim, 0.5);
    expect(sim.stepIndex).toBe(at);
    expect(sim.snapshot()).toEqual(frozen);
    expect(sim.drainEvents()).toEqual([]);
  });

  it.each(CASES)('ferry $field = $value stops the simulation', ({ field, set, value }) => {
    const sim = new FerrySim();
    run(sim, 0.5);
    const at = sim.stepIndex;
    set(sim.ferry, value);

    sim.step();
    expect(sim.fault).toEqual({ step: at, body: 'ferry', field });
    expect(sim.stepIndex).toBe(at);
    run(sim, 0.5);
    expect(sim.stepIndex).toBe(at);
  });

  it('catches a non-finite value produced during integration before cargo is checked', () => {
    const sim = new FerrySim();
    const crate = sim.spawnCargoAt('crate', 0, 6, 0, 0);
    run(sim, 0.2);
    sim.drainEvents();
    const at = sim.stepIndex;
    // A corrupt force passes the pre-step check and poisons the integrator.
    crate.body.force.x = Number.NaN;

    sim.step();
    expect(sim.fault).toEqual({ step: at + 1, body: crate.uid, field: 'position.x' });
    expect(crate.lostStep).toBeNull();
    expect(sim.drainEvents()).toEqual([]);
  });

  it('discards the events of a step that ends in a fault', () => {
    const sim = new FerrySim();
    // Resting a hair into the deck, so the next step reports a first contact
    // (a 'landed' event) during the same integration that the NaN force poisons.
    const y = sim.deckTopY() + bottomOffset(getCargoDef('crate')) - 0.01;
    const crate = sim.spawnCargoAt('crate', 0, y, 0, 0);
    crate.body.force.x = Number.NaN;

    sim.step();
    expect(sim.fault).not.toBeNull();
    expect(sim.drainEvents()).toEqual([]);
  });
});

describe('FerrySim: determinism', () => {
  const script = (sim: FerrySim) => {
    const plan: Array<[CargoId, number, number, number]> = [
      ['fridge', -1.2, 0.3, 0],
      ['watermelon', 0.8, -0.6, 1],
      ['safe', 0.2, 0.5, 0],
      ['duck', 1.6, 0.9, 2],
    ];
    for (const [id, x, z, q] of plan) {
      const [cx, cz] = onDeck(id, x, z, q);
      sim.spawnCargo(id, cx, cz, q);
      run(sim, 1.7);
    }
    run(sim, 3);
    return sim.snapshot();
  };

  it('replaying the same action script yields bit-identical state in the same engine', () => {
    expect(script(new FerrySim())).toEqual(script(new FerrySim()));
  });
});
