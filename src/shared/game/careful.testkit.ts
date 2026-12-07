/**
 * A careful bot player, for tests and the tuning harness only (never imported
 * by the game). It loads the biggest items first and puts each where it best
 * cancels the load's moment, keeps fragile and tall cargo near the middle,
 * counters a cross-current, drops between waves, and drops the anchor for the
 * final hold. `variant` changes its order, timing and anchor use a little, so
 * a few variants together say whether a day can be won.
 */
import { RunDriver } from '../sim/runDriver';
import { FERRY, SIM } from '../sim/config';
import { CURRENT_LEVER, waveStatus } from '../sim/environment';
import { footprint, getCargoDef, type CargoId } from './cargo';
import { placementRect } from './placement';
import { mulberry32, simOptionsFor, type PlayableChallenge } from './daily';
import type { RunMeasurements } from './rules';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Footprint area weighted by sqrt(mass): what the balancer loads first. */
export const bulk = (id: CargoId) => {
  const f = footprint(getCargoDef(id), 0);
  return (f.maxX - f.minX) * (f.maxZ - f.minZ) * Math.sqrt(getCargoDef(id).mass);
};

export const place = (d: RunDriver, id: CargoId, biasZ: number, jitter: () => number) => {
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
        let mz = def.mass * z + biasZ;
        let overlap = 0;
        for (const c of d.sim.cargo) {
          mx += c.def.mass * c.body.position.x;
          mz += c.def.mass * c.body.position.z;
          c.body.updateAABB();
          const bb = c.body.aabb;
          const ox = Math.min(bb.upperBound.x, x + f.maxX) - Math.max(bb.lowerBound.x, x + f.minX);
          const oz = Math.min(bb.upperBound.z, z + f.maxZ) - Math.max(bb.lowerBound.z, z + f.minZ);
          if (ox > 0 && oz > 0) overlap += ox * oz;
        }
        const central = def.traits ? Math.hypot(x, z) * 40 : 0;
        const cost = Math.hypot(mx, mz * 2.2) + overlap * 3000 + central + jitter();
        if (cost < best.cost) best = { x, z, q, cost };
      }
    }
  }
  return best;
};

export const carefulRun = (challenge: PlayableChallenge, variant = 0): RunMeasurements => {
  const d = new RunDriver(challenge.cargoIds, simOptionsFor(challenge));
  const rand = mulberry32(1000 + variant);
  const sea = challenge.sea;
  // Weight on the high (downstream) side cancels the current's heeling moment (kg·m).
  const biasZ =
    variant % 2 === 1 && sea.kind === 'current' ? -((sea.force * CURRENT_LEVER) / Math.abs(SIM.gravity)) * Math.sin(sea.heading) : 0;
  const order = [...challenge.cargoIds].sort((a, b) => bulk(b) - bulk(a) + (variant > 0 ? (rand() - 0.5) * bulk(a) * 0.8 : 0));
  const jitter = () => (variant === 0 ? 0 : rand() * 40);
  const think = 60 + (variant % 4) * 20;
  let wait = 0;
  while (!d.rules.isOver && d.sim.stepIndex < 60 * 120) {
    if (d.rules.canDrop() && wait++ >= think) {
      let calm = true;
      if (sea.kind === 'waves' && variant % 3 !== 0) {
        const w = waveStatus(sea, d.sim.time);
        calm = w.secondsToNext > 3.5 || w.secondsToNext > sea.period - 1;
      }
      const id = order.find((i) => d.rules.remaining().includes(i));
      if (calm && id !== undefined && d.rules.select(id)) {
        const p = place(d, id, biasZ, jitter);
        d.drop(p.x, p.z, p.q);
        wait = 0;
      }
    }
    if (variant % 2 === 0 && d.rules.phase === 'holding') d.anchor();
    d.step();
  }
  return d.rules.measurements();
};
