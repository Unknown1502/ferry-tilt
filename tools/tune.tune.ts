/**
 * Gameplay tuning harness (not part of the unit test run).
 *
 *   npm run tune
 *
 * Plays many daily challenges headlessly with simple bot policies and prints
 * outcome rates, tilt distributions and per-step cost. Star thresholds and
 * physics constants are chosen from these numbers, not guessed.
 */
import { it } from 'vitest';
import * as CANNON from 'cannon-es';
import { RunDriver } from '../src/shared/sim/runDriver';
import { FerrySim } from '../src/shared/sim/ferrySim';
import { dateKeyUTC, getDailyChallenge, mulberry32 } from '../src/shared/game/daily';
import { carefulRun } from '../src/shared/game/careful.testkit';
import {
  CARGO_IDS,
  footprint,
  getCargoDef,
  type CargoId,
} from '../src/shared/game/cargo';
import { placementRect } from '../src/shared/game/placement';
import { scoreRun } from '../src/shared/game/scoring';
import { FERRY, RULES, SIM } from '../src/shared/sim/config';
import type { RunMeasurements } from '../src/shared/game/rules';

type Policy = (
  driver: RunDriver,
  rand: () => number
) => { x: number; z: number; q: number };

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

const must = <T>(value: T | null | undefined, what: string): T => {
  if (value === null || value === undefined) throw new Error(`tune: ${what}`);
  return value;
};

/** The spot on clear deck that best cancels the current load moment. */
const placeToBalance = (d: RunDriver, id: CargoId) => {
  const def = getCargoDef(id);
  let best = { x: 0, z: 0, q: 0, cost: Infinity };
  for (const q of [0, 1]) {
    const r = placementRect(def, q, FERRY);
    const f = footprint(def, q);
    for (let i = 0; i <= 10; i++) {
      for (let j = 0; j <= 8; j++) {
        const x = lerp(r.minX, r.maxX, i / 10);
        const z = lerp(r.minZ, r.maxZ, j / 8);
        let mx = def.mass * x;
        let mz = def.mass * z;
        let overlap = 0;
        for (const c of d.sim.cargo) {
          mx += c.def.mass * c.body.position.x;
          mz += c.def.mass * c.body.position.z;
          c.body.updateAABB();
          const bb = c.body.aabb;
          const ox =
            Math.min(bb.upperBound.x, x + f.maxX) -
            Math.max(bb.lowerBound.x, x + f.minX);
          const oz =
            Math.min(bb.upperBound.z, z + f.maxZ) -
            Math.max(bb.lowerBound.z, z + f.minZ);
          if (ox > 0 && oz > 0) overlap += ox * oz;
        }
        const cost = Math.hypot(mx, mz * 2.2) + overlap * 3000;
        if (cost < best.cost) best = { x, z, q, cost };
      }
    }
  }
  return best;
};

const area = (id: CargoId) => {
  const f = footprint(getCargoDef(id), 0);
  return (
    (f.maxX - f.minX) * (f.maxZ - f.minZ) * Math.sqrt(getCargoDef(id).mass)
  );
};

/** Select `pick`'s choice, then place it with the balancing search. */
const choosing =
  (pick: (d: RunDriver) => CargoId | undefined): Policy =>
  (d) => {
    const id = must(pick(d), 'policy found nothing to load');
    d.rules.select(id);
    return placeToBalance(d, id);
  };

const byMass = (sign: 1 | -1) => (d: RunDriver) =>
  [...d.rules.remaining()].sort(
    (a, b) => sign * (getCargoDef(b).mass - getCargoDef(a).mass)
  )[0];

const policies = {
  // A thoughtful player: big items first, onto clear deck, placed to cancel
  // the current load moment.
  balancer: choosing(
    (d) => [...d.rules.remaining()].sort((a, b) => area(b) - area(a))[0]
  ),
  random: (d, rand) => {
    const id = must(d.rules.selected, 'random policy has no selected item');
    const q = Math.floor(rand() * 2);
    const r = placementRect(getCargoDef(id), q, FERRY);
    return {
      x: lerp(r.minX, r.maxX, rand()),
      z: lerp(r.minZ, r.maxZ, rand()),
      q,
    };
  },
  centre: () => ({ x: 0, z: 0, q: 0 }),
  reckless: () => ({ x: 0, z: 99, q: 0 }),
} satisfies Record<string, Policy>;

const EDGE_TEST_IDS: CargoId[] = [
  'duck',
  'crate',
  'barrel',
  'chest',
  'fridge',
  'anvil',
  'safe',
  'piano',
];

/** Play one run to its end; keeps the driver and the tilt of every step. */
const playTracked = (cargo: CargoId[], policy: Policy, seed: number) => {
  const d = new RunDriver(cargo);
  const rand = mulberry32(seed);
  const tilts: number[] = [];
  let wait = 0;
  const thinkSteps = Math.round(1.0 / SIM.dt);
  while (!d.rules.isOver && d.sim.stepIndex < 60 * 90) {
    if (d.rules.canDrop() && wait++ >= thinkSteps) {
      const p = policy(d, rand);
      d.drop(p.x, p.z, p.q);
      wait = 0;
    }
    d.step();
    tilts.push(d.sim.tiltDeg());
  }
  return { d, tilts };
};

const play = (
  cargo: CargoId[],
  policy: Policy,
  seed: number
): RunMeasurements => playTracked(cargo, policy, seed).d.rules.measurements();

const pct = (xs: number[], p: number) => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? NaN;
};
const f1 = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : '-');

it('single-item static tilt', () => {
  const rows: string[] = [];
  for (const id of EDGE_TEST_IDS) {
    const out: string[] = [];
    for (const [tx, tz] of [
      [0, 99],
      [99, 0],
    ] as const) {
      const d = new RunDriver([
        'crate',
        'fridge',
        'watermelon',
        'anvil',
        'barrel',
        'duck',
        'plank',
      ]);
      d.sim.spawnCargo(
        id,
        ...((): [number, number, number] => {
          const r = placementRect(getCargoDef(id), 0, FERRY);
          return [Math.min(r.maxX, tx), Math.min(r.maxZ, tz), 0];
        })()
      );
      let peak = 0;
      for (let i = 0; i < 240; i++) {
        d.sim.step();
        peak = Math.max(peak, d.sim.tiltDeg());
      }
      let sum = 0;
      for (let i = 0; i < 252; i++) {
        d.sim.step();
        sum += d.sim.tiltDeg();
      }
      out.push(
        `${tz === 99 ? 'side' : 'end '} rest ${f1(sum / 252)}° peak ${f1(peak)}°`
      );
    }
    rows.push(`${id.padEnd(8)} ${out.join(' | ')}`);
  }
  console.log(
    `\nSingle item at deck edge (side = beam edge, end = bow edge)\n${rows.join('\n')}`
  );
});

it('bot policies over 60 daily challenges', () => {
  const days: string[] = [];
  const start = Date.UTC(2026, 11, 1);
  for (let i = 0; i < 60; i++)
    days.push(new Date(start + i * 86_400_000).toISOString().slice(0, 10));

  const lines: string[] = [];
  for (const [name, policy] of Object.entries(policies)) {
    const results = days.map((k, i) =>
      play(getDailyChallenge(k).cargoIds, policy, 1000 + i)
    );
    const wins = results.filter((m) => m.success);
    const capsized = results.filter((m) => m.reason === 'capsized').length;
    const overboard = results.filter((m) => m.reason === 'overboard').length;
    const hold = wins.map((m) => m.peakHoldTiltDeg);
    const peak = wins.map((m) => m.peakTiltDeg);
    const allPeak = results.map((m) => m.peakTiltDeg);
    const scores = wins.map((m) => scoreRun(m).score);
    const stars = [0, 0, 0, 0];
    for (const m of results)
      stars[scoreRun(m).stars] = (stars[scoreRun(m).stars] ?? 0) + 1;
    lines.push(
      `${name.padEnd(9)} win ${String(wins.length).padStart(2)}/60  capsized ${String(capsized).padStart(2)}  overboard ${String(overboard).padStart(2)}  ` +
        `holdTilt p10/p50/p90 ${f1(pct(hold, 0.1))}/${f1(pct(hold, 0.5))}/${f1(pct(hold, 0.9))}  ` +
        `peakTilt(all) p50/p90 ${f1(pct(allPeak, 0.5))}/${f1(pct(allPeak, 0.9))}  winPeak p50 ${f1(pct(peak, 0.5))}  ` +
        `score p50 ${f1(pct(scores, 0.5))}  stars[0..3] ${stars.join('/')}`
    );
  }
  console.log(`\nBot outcomes (60 days each)\n${lines.join('\n')}`);
});

it('step cost with seven items aboard', () => {
  const d = new RunDriver(getDailyChallenge('2026-12-03').cargoIds);
  const p: Policy = policies.balancer;
  const rand = mulberry32(7);
  let wait = 0;
  while (d.sim.cargo.length < 7 && d.sim.stepIndex < 60 * 60) {
    if (d.rules.canDrop() && wait++ > 30) {
      const s = p(d, rand);
      d.drop(s.x, s.z, s.q);
      wait = 0;
    }
    d.step();
  }
  const n = 600;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) d.sim.step();
  const ms = (performance.now() - t0) / n;
  console.log(
    `\nStep cost (Node, desktop CPU): ${ms.toFixed(3)} ms/step with ${d.sim.cargo.length} items = ${(ms * 60).toFixed(1)} ms per simulated second`
  );
});

const DAYS = Array.from({ length: 60 }, (_, i) =>
  new Date(Date.UTC(2026, 11, 1) + i * 86_400_000).toISOString().slice(0, 10)
);

// Day 2 balance question: does choosing the order matter, or only placement?
// Every order below uses the same balancing placement search.
it('loading order over 60 daily challenges', () => {
  const orders = {
    'heavy-first': choosing(byMass(1)),
    'light-first': choosing(byMass(-1)),
    'manifest': choosing((d) => d.rules.remaining()[0]),
  } satisfies Record<string, Policy>;
  const lines = Object.entries(orders).map(([name, policy]) => {
    const results = DAYS.map((k, i) =>
      play(getDailyChallenge(k).cargoIds, policy, 1000 + i)
    );
    const wins = results.filter((m) => m.success);
    const count = (reason: string) =>
      results.filter((m) => m.reason === reason).length;
    const three = results.filter((m) => scoreRun(m).stars === 3).length;
    return `${name.padEnd(11)} win ${String(wins.length).padStart(2)}/60  overboard ${String(count('overboard')).padStart(2)}  capsized ${String(count('capsized')).padStart(2)}  3-star ${String(three).padStart(2)}  holdTilt p50 ${f1(
      pct(
        wins.map((m) => m.peakHoldTiltDeg),
        0.5
      )
    )}°`;
  });
  console.log(
    `\nLoading order, same placement search (60 days each)\n${lines.join('\n')}`
  );
});

// Day 2 balance question: what does the rail punish? A lands against the beam
// rail, then B is dropped against the same rail.
it('two items against the same rail', () => {
  const pairs: Array<[CargoId, CargoId]> = [
    ['plank', 'anvil'],
    ['crate', 'fridge'],
    ['barrel', 'safe'],
    ['chest', 'piano'],
    ['anvil', 'safe'],
    ['duck', 'piano'],
  ];
  const rows = pairs.map(([a, b]) => {
    const d = new RunDriver(
      [a, b, ...CARGO_IDS.filter((c) => c !== a && c !== b)].slice(
        0,
        RULES.cargoCount
      )
    );
    d.drop(0, 99, 0);
    let second = false;
    let peak = 0;
    for (let i = 0; i < 60 * 12 && !d.rules.isOver; i++) {
      if (!second && d.rules.canDrop()) {
        d.rules.select(b);
        d.drop(0, 99, 0);
        second = true;
      }
      d.step();
      peak = Math.max(peak, d.sim.tiltDeg());
    }
    const lost = d.sim.cargo.find((c) => c.lostStep !== null);
    const outcome = d.rules.isOver
      ? `LOST (${d.rules.measurements().reason ?? '?'}${lost ? `: ${lost.id}` : ''})`
      : 'kept';
    return `${`${a} then ${b}`.padEnd(18)} ${outcome.padEnd(24)} peak ${f1(peak)}°`;
  });
  console.log(`\nTwo items against the same beam rail\n${rows.join('\n')}`);
});

// Day 2 balance question: at what tilt does each item leave a still deck? The
// ferry is held kinematic (no waves, no buoyancy) and rolled at 3°/s about its
// long axis. "slide" = the item has moved 5 cm across the deck; "tip" = it has
// rotated 10° relative to the deck. cannon-es friction is not Coulomb (its cap
// does not scale with the normal force), so atan(friction) does not predict
// these angles.
it('slide and tip angles on a still, slowly tilting deck', () => {
  const deg = (r: number) => (r * 180) / Math.PI;
  const rows = CARGO_IDS.map((id) => {
    const out: string[] = [];
    for (const q of [0, 1]) {
      const sim = new FerrySim();
      const f = sim.ferry;
      f.type = CANNON.Body.KINEMATIC;
      f.mass = 0;
      f.updateMassProperties();
      f.velocity.set(0, 0, 0);
      f.angularVelocity.set(0, 0, 0);
      f.quaternion.set(0, 0, 0, 1);
      const c = sim.spawnCargo(id, 0, 0, q);
      for (let i = 0; i < 240; i++) sim.world.step(SIM.dt);
      const toDeck = (p: CANNON.Vec3) =>
        f.quaternion.conjugate().vmult(p.vsub(f.position));
      const deckUp = () =>
        f.quaternion
          .conjugate()
          .mult(c.body.quaternion)
          .vmult(new CANNON.Vec3(0, 1, 0));
      const start = toDeck(c.body.position);
      const up0 = deckUp();
      f.angularVelocity.set((3 * Math.PI) / 180, 0, 0);
      let slide: number | null = null;
      let tip: number | null = null;
      for (let i = 0; i < 60 * 25 && (slide === null || tip === null); i++) {
        sim.world.step(SIM.dt);
        const angle = deg(2 * Math.acos(Math.min(1, Math.abs(f.quaternion.w))));
        if (angle > 70) break;
        const p = toDeck(c.body.position);
        if (slide === null && Math.hypot(p.x - start.x, p.z - start.z) > 0.05)
          slide = angle;
        const turn = deg(Math.acos(Math.max(-1, Math.min(1, deckUp().dot(up0)))));
        if (tip === null && turn > 10) tip = angle;
      }
      out.push(
        `q${q} slide ${slide === null ? '>70' : f1(slide)}° tip ${tip === null ? '>70' : f1(tip)}°`
      );
    }
    return `${id.padEnd(11)} ${String(getCargoDef(id).mass).padStart(4)} kg  ${out.join(' | ')}`;
  });
  console.log(
    `\nStatic slide and tip angles (ferry held still, rolled at 3°/s)\n${rows.join('\n')}`
  );
});

// Day 2 balance question: how tilted is the ferry when cargo is lost, and does
// the capsized/overboard label match what the ferry did next? Ground truth:
// keep simulating 4 s after the loss and apply the capsize rules (instant
// angle, or past the capsize angle for the grace period).
it('cargo losses: tilt before the loss and the capsize label', () => {
  const grace = Math.round(RULES.capsizeGraceSeconds / SIM.dt);
  const preLoss: number[] = [];
  const table = { capsizedTrue: 0, capsizedFalse: 0, overboardTrue: 0, overboardFalse: 0 };
  const losing = { random: policies.random, centre: policies.centre, reckless: policies.reckless };
  for (const policy of Object.values(losing)) {
    DAYS.forEach((k, i) => {
      const { d, tilts } = playTracked(getDailyChallenge(k).cargoIds, policy, 1000 + i);
      const m = d.rules.measurements();
      if (m.lostCount === 0) return;
      preLoss.push(Math.max(...tilts.slice(-Math.round(2 / SIM.dt))));
      let over = 0;
      let capsized = false;
      for (let s = 0; s < Math.round(4 / SIM.dt) && !capsized; s++) {
        d.sim.step();
        const t = d.sim.tiltDeg();
        over = t > RULES.capsizeTiltDeg ? over + 1 : 0;
        capsized = t >= RULES.capsizeInstantTiltDeg || over >= grace;
      }
      if (m.reason === 'capsized') table[capsized ? 'capsizedTrue' : 'capsizedFalse']++;
      else table[capsized ? 'overboardTrue' : 'overboardFalse']++;
    });
  }
  const p = (q: number) => f1(pct(preLoss, q));
  console.log(
    `\nCargo losses (random, centre and reckless bots, 60 days each): ${preLoss.length} runs\n` +
      `Worst tilt in the 2 s before the loss: p10 ${p(0.1)}°  p25 ${p(0.25)}°  p50 ${p(0.5)}°  p75 ${p(0.75)}°  p90 ${p(0.9)}°\n` +
      `Label vs the next 4 s: capsized & did capsize ${table.capsizedTrue}, capsized & stayed up ${table.capsizedFalse}, ` +
      `overboard & did capsize ${table.overboardTrue}, overboard & stayed up ${table.overboardFalse}`
  );
});

it('daily templates: can a careful player win each, and for how many stars', () => {
  // 120 days from the epoch. The careful bot (careful.testkit.ts) tries four
  // variants; a day none of them wins is searched with 200 variants to tell
  // "hard" from "unwinnable".
  const rows = new Map<string, { days: number; solved: number; stars: number[]; hard: string[] }>();
  for (let d = 0; d < 120; d++) {
    const key = dateKeyUTC(new Date(Date.UTC(2026, 11, 1 + d)));
    const c = getDailyChallenge(key);
    const row = rows.get(c.name) ?? { days: 0, solved: 0, stars: [], hard: [] };
    rows.set(c.name, row);
    row.days++;
    let won: RunMeasurements | null = null;
    for (let v = 0; v < 4 && !won; v++) {
      const m = carefulRun(c, v);
      if (m.success) won = m;
    }
    if (won) {
      row.solved++;
      row.stars.push(scoreRun(won).stars);
      continue;
    }
    let wins = 0;
    for (let v = 4; v < 204; v++) if (carefulRun(c, v).success) wins++;
    row.hard.push(`${key}: ${wins}/200 wide-search wins`);
  }
  const lines = [...rows.entries()].map(([name, r]) => {
    const avg = r.stars.length ? (r.stars.reduce((a, b) => a + b, 0) / r.stars.length).toFixed(2) : 'n/a';
    const hard = r.hard.length ? `\n    not solved by 4 variants: ${r.hard.join('; ')}` : '';
    return `${name.padEnd(24)} days ${String(r.days).padStart(2)}  solved ${String(r.solved).padStart(2)}  avg stars ${avg}${hard}`;
  });
  console.log(`\nDaily templates (120 days, careful bot)\n${lines.join('\n')}`);
});
