import { describe, expect, it } from 'vitest';
import * as CANNON from 'cannon-es';
import { FerrySim } from './ferrySim';
import { RunDriver } from './runDriver';
import { flatSurface } from './buoyancy';
import { SIM } from './config';
import { bottomOffset, CARGO_IDS, getCargoDef, hasTrait, topOffset, weightClass, type CargoId } from '../game/cargo';

const stepsFor = (seconds: number) => Math.round(seconds / SIM.dt);
const run = (sim: FerrySim, seconds: number, each?: () => void) => {
  for (let i = 0; i < stepsFor(seconds); i++) {
    sim.step();
    each?.();
  }
};

/** Hold the ferry still (no buoyancy, no swell), so only the deck angle acts on cargo. */
const stillDeck = (sim: FerrySim) => {
  const f = sim.ferry;
  f.type = CANNON.Body.KINEMATIC;
  f.mass = 0;
  f.updateMassProperties();
  f.velocity.set(0, 0, 0);
  f.angularVelocity.set(0, 0, 0);
  f.quaternion.set(0, 0, 0, 1);
};
const tiltAboutX = (sim: FerrySim, deg: number) => sim.ferry.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), (deg * Math.PI) / 180);
const worldSteps = (sim: FerrySim, seconds: number) => {
  for (let i = 0; i < stepsFor(seconds); i++) sim.world.step(SIM.dt);
};

/** Place an item on a still deck, let it settle, then tilt the deck to `deg`; metres moved in `seconds`. */
const driftOnSlope = (id: CargoId, quarterTurns: number, deg: number, seconds: number) => {
  const sim = new FerrySim();
  stillDeck(sim);
  const item = sim.spawnCargo(id, 0, 0, quarterTurns);
  worldSteps(sim, 2);
  // Tilting a held deck in one step jolts what sits on it; measure from after the jolt.
  tiltAboutX(sim, deg);
  worldSteps(sim, 0.25);
  const start = item.body.position.clone();
  worldSteps(sim, seconds);
  return item.body.position.vsub(start).length();
};

/**
 * Deck angle at which an item standing mid-deck has rotated 10° from the deck,
 * while the held deck rolls smoothly at 3°/s (the tools/tune.tune.ts method).
 */
const tipAngle = (id: CargoId): number => {
  const sim = new FerrySim();
  stillDeck(sim);
  const item = sim.spawnCargo(id, 0, 0, 0);
  worldSteps(sim, 4);
  const up = new CANNON.Vec3(0, 1, 0);
  sim.ferry.angularVelocity.set((3 * Math.PI) / 180, 0, 0);
  for (let i = 0; i < 60 * 20; i++) {
    sim.world.step(SIM.dt);
    const itemUp = item.body.quaternion.vmult(up);
    const deckUp = sim.ferry.quaternion.vmult(up);
    if ((Math.acos(Math.min(1, itemUp.dot(deckUp))) * 180) / Math.PI > 10) {
      return (2 * Math.acos(Math.min(1, Math.abs(sim.ferry.quaternion.w))) * 180) / Math.PI;
    }
  }
  return 60;
};

describe('cargo personalities: registry', () => {
  it('adds the four personality items with explicit, distinct traits', () => {
    const traits = (['keg', 'vase', 'ballast', 'tall'] as const).map((id) => getCargoDef(id).traits);
    expect(traits).toEqual([['rolls'], ['fragile'], ['ballast'], ['tall']]);
  });

  it('leaves the ten original items without traits, fragility or a special hang height', () => {
    for (const id of CARGO_IDS.slice(0, 10)) {
      const def = getCargoDef(id);
      expect(def.traits).toBeUndefined();
      expect(def.breakSpeed).toBeUndefined();
      expect(def.hangClearance).toBeUndefined();
    }
  });
});

describe('cargo personalities: Rolling Barrel', () => {
  it('rolls across its length on a gentle slope while a crate on the same slope holds', () => {
    expect(driftOnSlope('keg', 0, 3, 1.5)).toBeGreaterThan(0.15);
    expect(driftOnSlope('crate', 0, 3, 1.5)).toBeLessThan(0.01);
  });

  it('cannot roll along its own axis: turned a quarter, the same slope barely moves it', () => {
    expect(driftOnSlope('keg', 1, 3, 1.5)).toBeLessThan(0.05);
  });

  it('slows down on a level deck instead of coasting at full speed (rolling resistance)', () => {
    const sim = new FerrySim();
    stillDeck(sim);
    const keg = sim.spawnCargo('keg', 0, -0.6, 0);
    worldSteps(sim, 2);
    // Already rolling across its length at 0.6 m/s, without slipping.
    keg.body.velocity.set(0, 0, 0.6);
    keg.body.angularVelocity.set(0.6 / 0.27, 0, 0);
    worldSteps(sim, 2);
    expect(keg.body.velocity.length()).toBeLessThan(0.6 * 0.75);
  });

  it('never sinks through the deck while it lands and rolls on the swell', () => {
    const sim = new FerrySim();
    const keg = sim.spawnCargo('keg', 0.5, 0.6, 0);
    const def = getCargoDef('keg');
    let worst = Infinity;
    run(sim, 8, () => {
      if (keg.landedStep === null) return;
      const p = keg.body.position;
      // Lowest point of the barrel against the deck surface right under it.
      const bottom = p.y - bottomOffset(def);
      const normal = sim.deckNormal();
      const deck = sim.deckTopY() - (normal.x * (p.x - sim.ferry.position.x) + normal.z * (p.z - sim.ferry.position.z)) / normal.y;
      worst = Math.min(worst, bottom - deck);
    });
    expect(keg.landedStep).not.toBeNull();
    expect(keg.lostStep).toBeNull();
    expect(worst).toBeGreaterThan(-0.05);
  });

  it('stops against cargo in its way instead of passing through it', () => {
    const sim = new FerrySim();
    stillDeck(sim);
    const crate = sim.spawnCargo('crate', 0, -0.9, 0);
    const keg = sim.spawnCargo('keg', 0, 0.4, 0);
    worldSteps(sim, 2);
    tiltAboutX(sim, 6); // slopes down toward -z, into the crate
    worldSteps(sim, 4);
    const gap = keg.body.position.z - crate.body.position.z;
    // Barrel radius 0.27 + crate half-width 0.4, less a little contact overlap.
    expect(gap).toBeGreaterThan(0.6);
  });
});

describe('cargo personalities: Fragile Vase', () => {
  const vase = getCargoDef('vase');
  const limit = vase.breakSpeed ?? 0;

  it('is lowered close before release, so a normal set-down lands well under its break speed', () => {
    for (let i = 0; i < 12; i++) {
      const sim = new FerrySim();
      run(sim, i * 0.35);
      const item = sim.spawnCargo('vase', -1.4 + (i % 6) * 0.55, -0.8 + (i % 4) * 0.5, 0);
      run(sim, 10);
      const landed = sim.drainEvents().find((e) => e.type === 'landed' && e.uid === item.uid);
      expect(landed?.type === 'landed' ? landed.impactSpeed : Infinity).toBeLessThan(limit - 0.4);
      expect(item.brokenStep).toBeNull();
    }
  });

  it('survives a normal set-down on the roughest wave day, whatever the moment', () => {
    for (let i = 0; i < 10; i++) {
      const sim = new FerrySim({ sea: { kind: 'waves', heading: Math.PI / 2, height: 0.24, period: 11, firstAt: 2 } });
      run(sim, i * 1.1);
      const item = sim.spawnCargo('vase', -1.2 + (i % 5) * 0.6, -0.6 + (i % 3) * 0.6, 0);
      run(sim, 12);
      expect(item.brokenStep).toBeNull();
    }
  });

  it('breaks only above its impact limit, not just below it', () => {
    const fallFor = (speed: number) => (speed * speed) / (2 * Math.abs(SIM.gravity));
    const drop = (speed: number) => {
      const sim = new FerrySim({ surface: flatSurface });
      run(sim, 3);
      const y = sim.deckTopY() + fallFor(speed) + bottomOffset(vase);
      const item = sim.spawnCargoAt('vase', 0, y, 0, 0);
      run(sim, 2);
      return item;
    };
    expect(drop(limit - 0.35).brokenStep).toBeNull();
    const smashed = drop(limit + 0.6);
    expect(smashed.brokenStep).not.toBeNull();
  });

  it('breaks when another item is dropped onto it, and reports it', () => {
    const sim = new FerrySim();
    const item = sim.spawnCargo('vase', 0, 0, 0);
    run(sim, 3);
    sim.drainEvents();
    sim.spawnCargo('crate', 0.1, 0, 0);
    run(sim, 3);
    expect(item.brokenStep).not.toBeNull();
    const broken = sim.drainEvents().find((e) => e.type === 'broken');
    expect(broken?.type === 'broken' ? broken.impactSpeed : 0).toBeGreaterThan(limit);
    expect(sim.cargoStatus()[0]).toEqual({ landed: true, lost: false, broken: true });
  });

  it('is not broken by heavy cargo landing elsewhere on deck (no false breaks from shocks)', () => {
    const sim = new FerrySim();
    const item = sim.spawnCargo('vase', -1.5, 0, 0);
    run(sim, 3);
    for (const [id, x, z] of [
      ['piano', 0.9, 0],
      ['safe', -0.2, 0.6],
      ['anvil', 0.2, -0.8],
    ] as const) {
      sim.spawnCargo(id, x, z, 0);
      run(sim, 3);
    }
    run(sim, 10);
    expect(item.brokenStep).toBeNull();
  });

  it('ends the run as broken, scoring nothing', () => {
    const d = new RunDriver(['vase', 'crate', 'duck', 'plank', 'chest', 'barrel', 'watermelon']);
    d.drop(0, 0, 0);
    for (let i = 0; i < 180; i++) d.step();
    expect(d.rules.select('crate')).toBe(true);
    d.drop(0.1, 0, 0);
    for (let i = 0; i < 180 && !d.rules.isOver; i++) d.step();
    expect(d.rules.phase).toBe('lost');
    expect(d.rules.measurements().reason).toBe('broken');
  });
});

describe('cargo personalities: Heavy Ballast', () => {
  const ballast = getCargoDef('ballast');

  it('is the heaviest item for its size and the lowest of the heavy ones', () => {
    expect(weightClass(ballast.mass)).toBe(5);
    const height = (id: CargoId) => bottomOffset(getCargoDef(id)) + topOffset(getCargoDef(id));
    for (const id of CARGO_IDS) {
      if (id !== 'ballast' && getCargoDef(id).mass >= 50) expect(height('ballast')).toBeLessThan(height(id));
    }
  });

  /** Mean tilt over 2 s once settled. */
  const meanList = (sim: FerrySim) => {
    run(sim, 6);
    let sum = 0;
    run(sim, 2, () => (sum += sim.tiltDeg()));
    return sum / stepsFor(2);
  };

  it('as a counterweight a short way to the high (downstream) side, cancels most of a cross-current list', () => {
    const sea = { kind: 'current', heading: Math.PI / 2, force: 450 } as const;
    const bare = new FerrySim({ sea, surface: flatSurface });
    const countered = new FerrySim({ sea, surface: flatSurface });
    // Water flowing toward +z leans her toward -z: weight on +z cancels it.
    countered.spawnCargo('ballast', 0, 0.4, 0);
    expect(meanList(countered)).toBeLessThan(0.5 * meanList(bare));
  });

  it('rolls less than equally heavy, taller cargo in the same place (low profile)', () => {
    const peakInWave = (id: CargoId) => {
      const sim = new FerrySim({ sea: { kind: 'waves', heading: Math.PI / 2, height: 0.24, period: 30, firstAt: 8 } });
      sim.spawnCargo(id, 0, 0, 0);
      run(sim, 3);
      sim.spawnCargo('chest', 1.0, 0.4, 0);
      let peak = 0;
      while (sim.time < 12) {
        sim.step();
        peak = Math.max(peak, sim.tiltDeg());
      }
      return peak;
    };
    expect(peakInWave('ballast')).toBeLessThan(peakInWave('safe'));
  });

  it('carries the biggest tipping risk off-centre: at a rail it lists her more than a crate there', () => {
    const list = (id: CargoId) => {
      const sim = new FerrySim({ surface: flatSurface });
      sim.spawnCargo(id, 0, 1.0, 0);
      run(sim, 6);
      return sim.tiltDeg();
    };
    expect(list('ballast')).toBeGreaterThan(2 * list('crate'));
  });
});

describe('cargo personalities: Tall Container', () => {
  it('has the highest centre of mass of any item', () => {
    const tall = bottomOffset(getCargoDef('tall'));
    for (const id of CARGO_IDS) if (id !== 'tall') expect(tall).toBeGreaterThan(bottomOffset(getCargoDef(id)));
    expect(hasTrait(getCargoDef('tall'), 'tall')).toBe(true);
  });

  it('tips over at a much smaller deck angle than the fridge or a crate', () => {
    const tall = tipAngle('tall');
    expect(tall).toBeLessThan(25);
    expect(tipAngle('fridge')).toBeGreaterThan(tall + 6);
    expect(tipAngle('crate')).toBeGreaterThan(tall + 6);
  });
});
