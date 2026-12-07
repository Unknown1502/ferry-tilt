import * as CANNON from 'cannon-es';
import { describe, expect, it } from 'vitest';
import { MAX_REPLAY_STEPS, RunDriver, replayRun, type ReplayResult } from './runDriver';
import { FERRY, RULES, WATER } from './config';
import { getCargoDef, type CargoId } from '../game/cargo';
import { placementRect } from '../game/placement';
import { scoreRun } from '../game/scoring';
import { actionLog } from '../game/rules';
import { buildRoute, type VoyageSimConfig } from './voyage';

const SEVEN: CargoId[] = ['crate', 'fridge', 'watermelon', 'anvil', 'barrel', 'duck', 'plank'];

/** Play a careful run: drop each item near the centre once the previous one lands. */
const playCareful = (driver: RunDriver) => {
  const spots: Array<[number, number]> = [
    [-1.2, 0],
    [1.2, 0],
    [0, 0.6],
    [0, -0.6],
    [-1.4, -0.8],
    [1.4, 0.8],
    [0, 0],
  ];
  let i = 0;
  let wait = 0;
  for (let s = 0; s < 60 * 60 && !driver.rules.isOver; s++) {
    if (driver.rules.canDrop()) {
      if (wait++ > 40) {
        const [x, z] = spots[i++] ?? [0, 0];
        driver.drop(x, z, 0);
        wait = 0;
      }
    }
    driver.step();
  }
};

describe('RunDriver', () => {
  it('plays a careful run to a win', () => {
    const d = new RunDriver(SEVEN);
    playCareful(d);
    const m = d.rules.measurements();
    expect(m.reason).toBeNull();
    expect(m.success).toBe(true);
    expect(m.loadedCount).toBe(7);
    expect(m.drops).toHaveLength(7);
  });

  it('clamps an off-deck drop request onto the deck (never trusts raw coordinates)', () => {
    const d = new RunDriver(SEVEN);
    const rec = d.drop(50, -50, 0);
    expect(rec).not.toBeNull();
    const r = placementRect(getCargoDef('crate'), 0, FERRY);
    expect(rec?.x).toBe(r.maxX);
    expect(rec?.z).toBe(r.minZ);
  });

  it('rejects non-finite coordinates', () => {
    const d = new RunDriver(SEVEN);
    expect(d.drop(Number.NaN, 0, 0)).toBeNull();
    expect(d.sim.cargo).toHaveLength(0);
  });

  it('voids a run whose physics state turns non-finite, and scores it zero', () => {
    const d = new RunDriver(SEVEN);
    for (let i = 0; i < 30; i++) d.step();
    expect(d.drop(0, 0, 0)).not.toBeNull();
    for (let i = 0; i < 30; i++) d.step();
    const item = d.sim.cargo[0];
    if (!item) throw new Error('no cargo spawned');
    // NaN in z used to slip past the overboard distance check unnoticed.
    item.body.position.z = Number.NaN;
    d.step();
    const m = d.rules.measurements();
    expect(d.rules.phase).toBe('lost');
    expect(m.reason).toBe('invalid');
    expect(m.lostCount).toBe(0);
    expect(scoreRun(m).score).toBe(0);
    expect(d.drop(0, 0, 0)).toBeNull();
  });

  it('replaying the recorded actions reproduces the outcome exactly', () => {
    const d = new RunDriver(SEVEN);
    playCareful(d);
    const original = d.rules.measurements();
    const replay = valid(replayRun(SEVEN, original.drops));
    expect(replay.status).toBe('won');
    expect(replay.measurements).toEqual(original);
    expect(replay.snapshot).toEqual(d.sim.snapshot());
  });

  it('a replay rejects actions for items that are not next-available', () => {
    const d = new RunDriver(SEVEN);
    playCareful(d);
    const drops = d.rules.measurements().drops.map((r) => ({ ...r }));
    const first = drops[0];
    const second = drops[1];
    if (first && second) second.cargoId = first.cargoId; // duplicate item
    const replay = replayRun(SEVEN, drops);
    expect(replay.status).toBe('invalid');
    expect(replay.status === 'invalid' ? replay.actionIndex : null).toBe(1);
  });
});

/** Narrow a replay to a valid outcome, failing the test with its reason otherwise. */
const valid = (r: ReplayResult) => {
  if (!('measurements' in r)) throw new Error(`expected a valid replay, got ${r.status}: ${r.reason}`);
  return r;
};

/** Drop everything at the far rail: reliably ends in a loss before all seven are aboard. */
const playReckless = (driver: RunDriver) => {
  let wait = 0;
  for (let s = 0; s < 60 * 60 && !driver.rules.isOver; s++) {
    if (driver.rules.canDrop() && wait++ > 40) {
      driver.drop(0, 99, 0);
      wait = 0;
    }
    driver.step();
  }
};

describe('replayRun validation', () => {
  const winRun = new RunDriver(SEVEN);
  playCareful(winRun);
  const win = winRun.rules.measurements();
  const lossRun = new RunDriver(SEVEN);
  playReckless(lossRun);
  const loss = lossRun.rules.measurements();
  // Comfortably past the end of the recorded win, far below the default budget.
  const BUDGET = win.steps + 600;

  const withDrop = (index: number, patch: Record<string, unknown>): unknown[] =>
    win.drops.map((d, i) => (i === index ? { ...d, ...patch } : d));
  const expectInvalid = (r: ReplayResult, actionIndex: number | null) => {
    expect(r.status).toBe('invalid');
    expect(r.status === 'invalid' ? r.actionIndex : 'n/a').toBe(actionIndex);
    // Only valid outcomes carry measurements, so an invalid replay cannot be scored.
    expect('measurements' in r).toBe(false);
  };

  it('fixtures: the careful run wins and the reckless run loses early', () => {
    expect(win.success).toBe(true);
    expect(win.drops).toHaveLength(7);
    expect(loss.success).toBe(false);
    expect(loss.drops.length).toBeLessThan(7);
    // An ordinary loss with finite physics stays an overboard, never 'invalid'.
    expect(loss.reason).toBe('overboard');
  });

  it('a valid complete win replays as won with identical measurements', () => {
    const r = valid(replayRun(SEVEN, win.drops, {}, BUDGET));
    expect(r.status).toBe('won');
    expect(r.measurements).toEqual(win);
    expect(r.diagnostics).toEqual({ steps: winRun.sim.stepIndex, actionsApplied: 7, actionsRecorded: 7, phase: 'won' });
  });

  it('a valid complete loss replays as lost with identical measurements', () => {
    const r = valid(replayRun(SEVEN, loss.drops, {}, BUDGET));
    expect(r.status).toBe('lost');
    expect(r.measurements).toEqual(loss);
    expect(r.measurements.reason).toBe('overboard');
  });

  it.each([
    ['an object', {}],
    ['null', null],
    ['a string', 'drops'],
    ['a number', 7],
  ])('rejects a log that is %s instead of a list, without throwing', (_label, log) => {
    const r = replayRun(SEVEN, log, {}, BUDGET);
    expectInvalid(r, null);
    expect(r.diagnostics.actionsRecorded).toBe(0);
  });

  it('rejects a sparse log at its first hole', () => {
    const sparse: unknown[] = new Array<unknown>(win.drops.length);
    win.drops.forEach((d, i) => {
      if (i !== 2) sparse[i] = d;
    });
    expect(2 in sparse).toBe(false);
    expectInvalid(replayRun(SEVEN, sparse, {}, BUDGET), 2);
  });

  it('rejects an extra drop after a win', () => {
    const extra = { cargoId: 'safe', x: 0, z: 0, quarterTurns: 0, step: win.steps + 10 };
    expectInvalid(replayRun(SEVEN, [...win.drops, extra], {}, BUDGET), 7);
  });

  it('rejects an extra drop after a loss', () => {
    const unused = SEVEN.find((id) => !loss.drops.some((d) => d.cargoId === id));
    const lastStep = lossRun.sim.stepIndex;
    const extra = { cargoId: unused, x: 0, z: 0, quarterTurns: 0, step: lastStep + 30 };
    const r = replayRun(SEVEN, [...loss.drops, extra], {}, BUDGET);
    expectInvalid(r, loss.drops.length);
    expect(r.status === 'invalid' ? r.reason : '').toMatch(/after the run ended/);
  });

  it('reports a log with a missing drop as incomplete, never as a result', () => {
    const r = replayRun(SEVEN, win.drops.slice(0, 6), {}, BUDGET);
    expect(r.status).toBe('incomplete');
    expect('measurements' in r).toBe(false);
    expect(r.diagnostics.actionsApplied).toBe(6);
  });

  it('reports an empty log as incomplete', () => {
    expect(replayRun(SEVEN, [], {}, 120).status).toBe('incomplete');
  });

  it('rejects a duplicated action', () => {
    const first = win.drops[0];
    expectInvalid(replayRun(SEVEN, [first, first, ...win.drops.slice(1)], {}, BUDGET), 1);
  });

  it('rejects actions that are out of order', () => {
    const [a, b, ...rest] = win.drops;
    expectInvalid(replayRun(SEVEN, [b, a, ...rest], {}, BUDGET), 1);
  });

  it('rejects a drop recorded while the previous item was still falling', () => {
    const prev = win.drops[0];
    expectInvalid(replayRun(SEVEN, withDrop(1, { step: (prev?.step ?? 0) + 2 }), {}, BUDGET), 1);
  });

  it.each([
    ['negative', -1],
    ['fractional', 10.5],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a string', '40'],
    ['missing', undefined],
  ])('rejects a %s step index', (_label, step) => {
    expectInvalid(replayRun(SEVEN, withDrop(0, { step }), {}, BUDGET), 0);
  });

  it.each([
    ['x = NaN', { x: Number.NaN }],
    ['x = Infinity', { x: Number.POSITIVE_INFINITY }],
    ['z = -Infinity', { z: Number.NEGATIVE_INFINITY }],
    ['z = NaN', { z: Number.NaN }],
    ['quarterTurns = NaN', { quarterTurns: Number.NaN }],
    ['quarterTurns = 5', { quarterTurns: 5 }],
    ['quarterTurns = 1.5', { quarterTurns: 1.5 }],
  ])('rejects non-finite or out-of-range action data: %s', (_label, patch) => {
    expectInvalid(replayRun(SEVEN, withDrop(2, patch), {}, BUDGET), 2);
  });

  it.each([
    ['null', null],
    ['a number', 42],
    ['an empty object', {}],
    ['an unknown cargo id', { cargoId: 'boat', x: 0, z: 0, quarterTurns: 0, step: 50 }],
    ['cargo outside this challenge', { cargoId: 'safe', x: 0, z: 0, quarterTurns: 0, step: 50 }],
  ])('rejects a malformed action: %s', (_label, action) => {
    expectInvalid(replayRun(SEVEN, [action], {}, BUDGET), 0);
  });

  it('rejects a drop position the player could not have chosen', () => {
    expectInvalid(replayRun(SEVEN, withDrop(0, { x: 50 }), {}, BUDGET), 0);
  });

  it('rejects more actions than there are items', () => {
    const r = replayRun(SEVEN, [...win.drops, ...win.drops.slice(0, 1)], {}, BUDGET);
    expectInvalid(r, 7);
  });

  it('a zero-step budget simulates nothing and reports exhaustion', () => {
    const r = replayRun(SEVEN, win.drops, {}, 0);
    expect(r.status).toBe('step-budget-exhausted');
    expect(r.diagnostics.steps).toBe(0);
    expect('measurements' in r).toBe(false);
  });

  it('stops at the step budget during the hold without producing a result', () => {
    const r = replayRun(SEVEN, win.drops, {}, win.steps - 30);
    expect(r.status).toBe('step-budget-exhausted');
    expect(r.diagnostics.steps).toBe(win.steps - 30);
    expect('measurements' in r).toBe(false);
  });

  it('stops at the step budget before recorded actions are reached', () => {
    const lastDrop = win.drops[6]?.step ?? 0;
    const r = replayRun(SEVEN, win.drops, {}, lastDrop - 1);
    expect(r.status).toBe('step-budget-exhausted');
    expect(r.diagnostics.actionsApplied).toBe(6);
  });

  it('a replay whose physics turns non-finite is invalid, not a loss', () => {
    const r = replayRun(SEVEN, win.drops, { water: { ...WATER, hullDrag: Number.NaN } }, BUDGET);
    expectInvalid(r, null);
    expect(r.status === 'invalid' ? r.reason : '').toMatch(/non-finite/);
  });

  it.each([-1, 1.5, Number.NaN])('refuses a nonsensical step budget (%s)', (budget) => {
    expect(() => replayRun(SEVEN, win.drops, {}, budget)).toThrow(RangeError);
  });
});

describe('loss classification on a real capsize', () => {
  // On the first daily of generator version 1 (2026-12-01, these seven items),
  // dropping everything at the far rail rolls her to ~72° and an item falls
  // off on the way over. Pinned here: version 2 gives that date other cargo. The rules used to check
  // lost cargo first and call that 'overboard' while the player watched a
  // capsize. The SEVEN reckless fixture above sheds cargo below the capsize
  // angle and stays 'overboard'.
  it('reports a ferry that rolls over while shedding cargo as capsized, scoring zero', () => {
    const cargo: CargoId[] = ['plank', 'piano', 'chest', 'barrel', 'duck', 'anvil', 'watermelon'];
    const d = new RunDriver(cargo);
    playReckless(d);
    const m = d.rules.measurements();
    expect(m.reason).toBe('capsized');
    expect(m.lostCount).toBeGreaterThan(0);
    expect(m.finalTiltDeg).toBeGreaterThan(RULES.capsizeTiltDeg);
    expect(scoreRun(m).score).toBe(0);
    // A replay of the recorded actions reaches the same verdict.
    expect(valid(replayRun(cargo, m.drops)).measurements).toEqual(m);
  });
});

describe('replay budget and diagnostics (audit aud_EnztT8lADU)', () => {
  const winDrops = (() => {
    const d = new RunDriver(SEVEN);
    playCareful(d);
    return { drops: d.rules.measurements().drops, steps: d.sim.stepIndex };
  })();

  it('refuses a step budget beyond the hard cap, so an untrusted caller cannot pin the CPU', () => {
    expect(MAX_REPLAY_STEPS).toBeGreaterThanOrEqual(60 * 60 * 10);
    expect(() => replayRun(SEVEN, winDrops.drops, {}, MAX_REPLAY_STEPS + 1)).toThrow(RangeError);
    expect(() => replayRun(SEVEN, winDrops.drops, {}, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });

  it('points at the unapplied action itself when an anchor recorded before the drops is never reached', () => {
    const late = { action: 'anchor', step: winDrops.steps + 50 };
    const r = replayRun(SEVEN, [late, ...winDrops.drops], {}, MAX_REPLAY_STEPS);
    expect(r.status).toBe('invalid');
    expect(r.status === 'invalid' ? r.actionIndex : -1).toBe(0);
  });
});

describe('a voyage through the driver and its replay', () => {
  const cfg = (): VoyageSimConfig => ({
    route: buildRoute([{ id: 'r', length: 100, turn: 0, halfWidthStart: 12, halfWidthEnd: 12 }]),
    obstacles: [],
    currents: [],
    storms: [],
  });
  const spots: Array<[number, number]> = [
    [-1.2, 0],
    [1.2, 0],
    [0, 0.6],
    [0, -0.6],
    [-1.4, -0.8],
    [1.4, 0.8],
    [0, 0],
  ];

  /**
   * A steady hand on the helm: steer back toward the middle of the river. A loaded
   * ferry settles a little off-centre, and the berth is only so wide, so this is
   * what a player does — the dock tolerances are not loosened to forgive it.
   */
  const centred = (d: RunDriver): -1 | 0 | 1 => {
    const f = d.sim.ferry.quaternion.vmult(new CANNON.Vec3(1, 0, 0));
    const heading = Math.atan2(f.z, f.x);
    const want = Math.max(-0.25, Math.min(0.25, -0.1 * d.sim.ferry.position.z));
    const err = want - heading;
    return err > 0.02 ? 1 : err < -0.02 ? -1 : 0;
  };

  /** Load every item carefully, then cast off and sail the straight river to the berth. */
  const sailToBerth = (steer: (d: RunDriver) => -1 | 0 | 1 = centred) => {
    const d = new RunDriver(SEVEN, { voyage: cfg() });
    let i = 0;
    let wait = 0;
    for (let s = 0; s < 60 * 60 && d.rules.phase !== 'ready' && !d.rules.isOver; s++) {
      if (d.rules.canDrop() && wait++ > 40) {
        const [x, z] = spots[i++] ?? [0, 0];
        d.drop(x, z, 0);
        wait = 0;
      }
      d.step();
    }
    expect(d.rules.phase).toBe('ready');
    expect(d.depart()).not.toBeNull();
    for (let s = 0; s < 60 * 120 && !d.rules.isOver; s++) {
      d.helm(steer(d), false);
      d.step();
    }
    return d;
  };

  it('loads, casts off, sails to the berth and wins, with the voyage measured', () => {
    const d = sailToBerth();
    const m = d.rules.measurements();
    expect(m.success).toBe(true);
    expect(m.voyage?.docked).toBe(true);
    expect(m.voyage?.distance).toBeGreaterThan(90);
    expect(m.voyage?.collisions).toBe(0);
    expect(m.voyage?.hullPercent).toBe(100);
    expect(m.voyage?.dockQuality).toBeGreaterThan(0.5);
    expect(m.voyage?.departStep).not.toBeNull();
  });

  it('records the helm changes it was given, and only the changes', () => {
    const d = sailToBerth((x) => (x.sim.time > 25 && x.sim.time < 25.5 ? 1 : centred(x)));
    const helm = d.rules.measurements().voyage?.helm ?? [];
    expect(helm.length).toBeGreaterThan(1);
    expect(helm.every((h, i) => i === 0 || h.step > (helm[i - 1]?.step ?? 0))).toBe(true);
    expect(helm.every((h, i) => i === 0 || h.steer !== helm[i - 1]?.steer || h.brake !== helm[i - 1]?.brake)).toBe(true);
  });

  it('replays a recorded voyage to the same result (drops, departure and helm together)', () => {
    const d = sailToBerth();
    const m = d.rules.measurements();
    const log = actionLog({ drops: m.drops, anchorStep: m.anchorStep, departStep: m.voyage?.departStep ?? null, helm: m.voyage?.helm ?? [] });
    const r = replayRun(SEVEN, log, { voyage: cfg() });
    expect(r.status).toBe('won');
    expect(r.status === 'won' ? r.measurements : null).toEqual(m);
  });

  it('refuses departure and helm records in a game that has no river', () => {
    const r = replayRun(SEVEN, [{ action: 'depart', step: 5 }], {}, 600);
    expect(r.status).toBe('invalid');
    expect(r.status === 'invalid' ? r.actionIndex : -1).toBe(0);
    const h = replayRun(SEVEN, [{ action: 'helm', step: 5, steer: 1, brake: false }], {}, 600);
    expect(h.status).toBe('invalid');
  });

  it('refuses a second departure, a helm out of order, and a helm before she has cast off', () => {
    const base = { voyage: cfg() };
    const second = replayRun(SEVEN, [{ action: 'depart', step: 5 }, { action: 'depart', step: 9 }], base, 600);
    expect(second.status === 'invalid' ? second.actionIndex : -1).toBe(1);
    const order = replayRun(
      SEVEN,
      [
        { action: 'helm', step: 90, steer: 1, brake: false },
        { action: 'helm', step: 40, steer: 0, brake: false },
      ],
      base,
      600
    );
    expect(order.status === 'invalid' ? order.actionIndex : -1).toBe(1);
    const early = replayRun(SEVEN, [{ action: 'helm', step: 3, steer: 1, brake: false }], base, 600);
    expect(early.status).toBe('invalid');
    expect(early.status === 'invalid' ? early.actionIndex : -1).toBe(0);
  });

  it('refuses a departure before everything is loaded', () => {
    const r = replayRun(SEVEN, [{ action: 'depart', step: 10 }], { voyage: cfg() }, 600);
    expect(r.status).toBe('invalid');
    expect(r.status === 'invalid' ? r.reason : '').toMatch(/cannot depart/);
  });

  it('reports a loaded ferry that was never sent as incomplete, never as a result', () => {
    const d = new RunDriver(SEVEN, { voyage: cfg() });
    let i = 0;
    let wait = 0;
    for (let s = 0; s < 60 * 60 && d.rules.phase !== 'ready'; s++) {
      if (d.rules.canDrop() && wait++ > 40) {
        const [x, z] = spots[i++] ?? [0, 0];
        d.drop(x, z, 0);
        wait = 0;
      }
      d.step();
    }
    const m = d.rules.measurements();
    const r = replayRun(SEVEN, m.drops, { voyage: cfg() }, 60 * 60);
    expect(r.status).toBe('incomplete');
    expect('measurements' in r).toBe(false);
  });
});
