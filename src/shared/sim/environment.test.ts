import { describe, expect, it } from 'vitest';
import * as CANNON from 'cannon-es';
import { FerrySim } from './ferrySim';
import { RunDriver, replayRun } from './runDriver';
import { flatSurface } from './buoyancy';
import { SIM } from './config';
import {
  ANCHOR,
  waveArrival,
  waveHeight,
  waveStatus,
  WAVE_WARNING_SECONDS,
  type SeaCondition,
} from './environment';
import { actionLog } from '../game/rules';
import type { CargoId } from '../game/cargo';
import { SEA_STRENGTH } from '../game/daily';

const stepsFor = (seconds: number) => Math.round(seconds / SIM.dt);
const run = (sim: FerrySim, seconds: number, each?: () => void) => {
  for (let i = 0; i < stepsFor(seconds); i++) {
    sim.step();
    each?.();
  }
};
const meanTilt = (sim: FerrySim, seconds: number) => {
  let sum = 0;
  run(sim, seconds, () => (sum += sim.tiltDeg()));
  return sum / stepsFor(seconds);
};
const peakTilt = (sim: FerrySim, until: number) => {
  let peak = 0;
  while (sim.time < until) {
    sim.step();
    peak = Math.max(peak, sim.tiltDeg());
  }
  return peak;
};

const current = (heading: number, force: number): SeaCondition => ({ kind: 'current', heading, force });
const WAVES: Extract<SeaCondition, { kind: 'waves' }> = { kind: 'waves', heading: Math.PI / 2, height: 0.24, period: 11, firstAt: 6 };

describe('sea: cross-current', () => {
  it('holds her at a steady list toward the side the water comes from, growing with its strength', () => {
    const lean = (heading: number, force: number) => {
      const sim = new FerrySim({ sea: current(heading, force), surface: flatSurface });
      run(sim, 8);
      return { tilt: meanTilt(sim, 2), normalZ: sim.deckNormal().z };
    };
    const calm = lean(Math.PI / 2, 0);
    const toward = lean(Math.PI / 2, 450);
    const away = lean(-Math.PI / 2, 450);
    expect(calm.tilt).toBeLessThan(0.1);
    // Water flowing toward +z leans the deck down toward -z, and the reverse.
    expect(toward.normalZ).toBeLessThan(-0.02);
    expect(away.normalZ).toBeGreaterThan(0.02);
    expect(toward.tilt).toBeGreaterThan(1.5);
    expect(lean(Math.PI / 2, 250).tilt).toBeLessThan(toward.tilt);
  });

  it('can be counteracted by placement: cargo on the high (downstream) side levels her, on the low side makes it worse', () => {
    const withChest = (z: number) => {
      const sim = new FerrySim({ sea: current(Math.PI / 2, 350), surface: flatSurface });
      sim.spawnCargo('chest', 0, z, 0);
      run(sim, 8);
      return meanTilt(sim, 2);
    };
    expect(withChest(0.8)).toBeLessThan(withChest(0));
    expect(withChest(-0.8)).toBeGreaterThan(withChest(0));
  });

  it('is deterministic: two simulations of the same current match bit for bit', () => {
    const a = new FerrySim({ sea: current(-Math.PI / 2, 350) });
    const b = new FerrySim({ sea: current(-Math.PI / 2, 350) });
    for (const sim of [a, b]) {
      sim.spawnCargo('safe', 0.5, 0.5, 0);
      run(sim, 6);
    }
    expect(a.snapshot()).toEqual(b.snapshot());
  });
});

describe('sea: wave events', () => {
  it('raises a crest of the given height under the ferry exactly when it arrives', () => {
    for (let i = 0; i < 4; i++) {
      const at = waveArrival(WAVES, i);
      expect(waveHeight(WAVES, 0, 0, at)).toBeCloseTo(WAVES.height, 10);
      expect(waveHeight(WAVES, 0, 0, at + WAVES.period / 2)).toBeLessThan(1e-4);
    }
  });

  it('follows the same schedule every time, with a warning before every crest', () => {
    for (let i = 0; i < 5; i++) {
      const at = waveArrival(WAVES, i);
      expect(at).toBe(WAVES.firstAt + i * WAVES.period);
      expect(waveStatus(WAVES, at - WAVE_WARNING_SECONDS + 0.1)).toMatchObject({ warning: true, arrival: at });
      expect(waveStatus(WAVES, at - WAVE_WARNING_SECONDS - 0.5).warning).toBe(false);
    }
    // The warning leaves time to react: the first crest comes well after the run starts.
    expect(WAVES.firstAt).toBeGreaterThan(WAVE_WARNING_SECONDS);
  });

  it('visibly rocks the ferry as a crest passes under her', () => {
    const calm = new FerrySim();
    const waves = new FerrySim({ sea: WAVES });
    run(calm, 4);
    run(waves, 4);
    expect(peakTilt(waves, WAVES.firstAt + 2)).toBeGreaterThan(3 * peakTilt(calm, WAVES.firstAt + 2));
  });

  it('is deterministic: the same waves give identical runs', () => {
    const trace = () => {
      const sim = new FerrySim({ sea: WAVES });
      sim.spawnCargo('fridge', -0.6, 0.3, 0);
      const tilts: number[] = [];
      run(sim, 10, () => tilts.push(sim.tiltDeg()));
      return tilts;
    };
    expect(trace()).toEqual(trace());
  });
});

describe('sea: slippery deck', () => {
  /** Deck angle at which a crate standing mid-deck starts to slide (moved 5 cm), rolling the deck at 3°/s. */
  const slideAngle = (sea?: SeaCondition) => {
    const sim = new FerrySim(sea ? { sea } : {});
    const f = sim.ferry;
    f.type = CANNON.Body.KINEMATIC;
    f.mass = 0;
    f.updateMassProperties();
    f.velocity.set(0, 0, 0);
    f.angularVelocity.set(0, 0, 0);
    f.quaternion.set(0, 0, 0, 1);
    const crate = sim.spawnCargo('crate', 0, 0, 0);
    for (let i = 0; i < 240; i++) sim.world.step(SIM.dt);
    // Measured in the deck's frame while the held deck rolls smoothly at 3°/s
    // (the method of tools/tune.tune.ts), so contacts see a moving surface.
    const toDeck = (p: CANNON.Vec3) => f.quaternion.conjugate().vmult(p.vsub(f.position));
    const start = toDeck(crate.body.position);
    f.angularVelocity.set((3 * Math.PI) / 180, 0, 0);
    for (let i = 0; i < 60 * 20; i++) {
      sim.world.step(SIM.dt);
      const p = toDeck(crate.body.position);
      if (Math.hypot(p.x - start.x, p.z - start.z) > 0.05) return (2 * Math.acos(Math.min(1, Math.abs(f.quaternion.w))) * 180) / Math.PI;
    }
    return 60;
  };

  it('lets cargo slide on a gentler slope than the dry deck', () => {
    const wet = slideAngle({ kind: 'slippery', deckFriction: SEA_STRENGTH.deckFriction[3] });
    expect(wet).toBeLessThan(15);
    expect(wet).toBeLessThan(slideAngle() - 20);
  });

  const load = (sea: SeaCondition | null, layout: ReadonlyArray<readonly [CargoId, number, number]>) => {
    const sim = new FerrySim(sea ? { sea } : {});
    const items = layout.map(([id, x, z]) => {
      const item = sim.spawnCargo(id, x, z, 0);
      run(sim, 2.5);
      return item;
    });
    const before = items.map((c) => c.body.position.clone());
    run(sim, 10);
    return { sim, items, moved: items.map((c, i) => (before[i] ? c.body.position.vsub(before[i]).length() : Infinity)) };
  };
  const wet: SeaCondition = { kind: 'slippery', deckFriction: SEA_STRENGTH.deckFriction[3] };

  it('stays controllable: a balanced load on the wettest deck stays where it was put', () => {
    const { items, moved } = load(wet, [
      ['ballast', 0, 0],
      ['safe', -1.1, 0],
      ['chest', 1.1, 0],
      ['crate', 0, 0.9],
      ['fridge', 0, -0.9],
    ]);
    expect(items.every((c) => c.lostStep === null)).toBe(true);
    for (const m of moved) expect(m).toBeLessThan(0.1);
  });

  it('punishes a listing load that a dry deck would hold', () => {
    const lopsided: ReadonlyArray<readonly [CargoId, number, number]> = [
      ['crate', -1.6, 0.6],
      ['safe', -0.8, -0.6],
      ['chest', 0, 0.6],
      ['ballast', 0.8, -0.6],
      ['fridge', 1.6, 0.6],
    ];
    expect(load(null, lopsided).items.every((c) => c.lostStep === null)).toBe(true);
    expect(load(wet, lopsided).items.some((c) => c.lostStep !== null)).toBe(true);
  });
});

describe('Drop Anchor', () => {
  it('cuts the rocking from a passing crest', () => {
    const peak = (anchored: boolean) => {
      const sim = new FerrySim({ sea: WAVES });
      for (const [id, x, z] of [
        ['safe', -1, 0],
        ['chest', 1, 0.3],
        ['fridge', 0.3, -0.6],
      ] as const) {
        sim.spawnCargo(id, x, z, 0);
        run(sim, 1.5);
      }
      if (anchored) sim.dropAnchor();
      return peakTilt(sim, WAVES.firstAt + 1.5);
    };
    expect(peak(true)).toBeLessThan(0.7 * peak(false));
  });

  it('does not right a bad placement: a listing load lists just as far with the anchor down', () => {
    const list = (anchored: boolean) => {
      const sim = new FerrySim({ surface: flatSurface });
      sim.spawnCargo('safe', 0, 1.0, 0);
      run(sim, 6);
      if (anchored) sim.dropAnchor();
      run(sim, 2);
      return meanTilt(sim, 2);
    };
    expect(Math.abs(list(true) - list(false))).toBeLessThan(0.1);
  });

  it('holds for a fixed time and only once per run', () => {
    const d = new RunDriver(['crate', 'fridge', 'watermelon', 'anvil', 'barrel', 'duck', 'plank']);
    for (let i = 0; i < 30; i++) d.step();
    expect(d.anchor()).toEqual({ action: 'anchor', step: 30 });
    expect(d.anchor()).toBeNull();
    expect(d.sim.anchorActive).toBe(true);
    for (let i = 0; i < stepsFor(ANCHOR.seconds) - 1; i++) d.step();
    expect(d.sim.anchorActive).toBe(true);
    d.step();
    expect(d.sim.anchorActive).toBe(false);
    expect(d.rules.measurements().anchorStep).toBe(30);
  });

  it('is part of the replayable action log, and a replay reproduces it exactly', () => {
    const cargo: CargoId[] = ['crate', 'fridge', 'watermelon', 'anvil', 'barrel', 'duck', 'plank'];
    const d = new RunDriver(cargo, { sea: WAVES });
    const spots: Array<[number, number]> = [[-1.2, 0], [1.2, 0], [0, 0.6], [0, -0.6], [-1.4, -0.8], [1.4, 0.8], [0, 0]];
    let i = 0;
    let wait = 0;
    while (!d.rules.isOver && d.sim.stepIndex < 60 * 90) {
      if (d.rules.canDrop() && wait++ > 40) {
        const [x, z] = spots[i++] ?? [0, 0];
        d.drop(x, z, 0);
        wait = 0;
      }
      if (d.rules.phase === 'holding') d.anchor();
      d.step();
    }
    const m = d.rules.measurements();
    expect(m.anchorStep).not.toBeNull();
    const log = actionLog(m);
    expect(log.filter((a) => 'action' in a)).toHaveLength(1);
    const r = replayRun(cargo, log, { sea: WAVES });
    expect(r.status === 'won' || r.status === 'lost' ? r.measurements : null).toEqual(m);
    // The same drops without the anchor play out differently.
    const without = replayRun(cargo, m.drops, { sea: WAVES });
    expect(without.status === 'won' || without.status === 'lost' ? without.snapshot : null).not.toEqual(r.snapshot);
  });

  it('refuses a log that drops the anchor twice or after the run ended', () => {
    const cargo: CargoId[] = ['crate', 'fridge', 'watermelon', 'anvil', 'barrel', 'duck', 'plank'];
    const twice = replayRun(cargo, [{ action: 'anchor', step: 3 }, { action: 'anchor', step: 9 }], {}, 600);
    expect(twice.status).toBe('invalid');
    expect(twice.status === 'invalid' ? twice.actionIndex : null).toBe(1);
    const malformed = replayRun(cargo, [{ action: 'anchor', step: -1 }], {}, 600);
    expect(malformed.status).toBe('invalid');
  });
});
