/**
 * A pilot bot for voyages, for tests and the tuning harness only (never imported
 * by the game). It loads the cargo the way the careful bot does, casts off, and
 * steers along the guide path found by `solveRoute`, so a day that the bot can
 * sail is a day that can be won. `variant` changes its loading order, its
 * caution (whether it brakes in a storm) and how closely it hugs the guide.
 */
import * as CANNON from 'cannon-es';
import { RunDriver } from '../sim/runDriver';
import { angleDiff, projectToRoute } from '../sim/voyage';
import { bulk, place } from './careful.testkit';
import { mulberry32 } from './daily';
import type { RunMeasurements } from './rules';
import { solveRoute, voyageSimOptions, type PlayableVoyage, type Solved } from './voyageDaily';

const heading = (d: RunDriver): number => {
  const f = d.sim.ferry.quaternion.vmult(new CANNON.Vec3(1, 0, 0));
  return Math.atan2(f.z, f.x);
};

export type VoyageBotResult = { measurements: RunMeasurements; driver: RunDriver; seconds: number };

/** `onStep` sees the driver after every simulation step of the sail (never the loading). */
export const sailVoyage = (
  voyage: PlayableVoyage,
  variant = 0,
  solved: Solved = solveRoute(voyage.world),
  onStep?: (d: RunDriver) => void
): VoyageBotResult => {
  const d = new RunDriver(voyage.cargoIds, voyageSimOptions(voyage));
  const rand = mulberry32(2000 + variant);
  const order = [...voyage.cargoIds].sort((a, b) => bulk(b) - bulk(a) + (variant > 0 ? (rand() - 0.5) * bulk(a) * 0.8 : 0));
  const jitter = () => (variant === 0 ? 0 : rand() * 40);
  const think = 60 + (variant % 4) * 20;
  let wait = 0;
  while (!d.rules.isOver && d.rules.phase !== 'ready' && d.sim.stepIndex < 60 * 120) {
    if (d.rules.canDrop() && wait++ >= think) {
      const id = order.find((i) => d.rules.remaining().includes(i));
      if (id !== undefined && d.rules.select(id)) {
        const p = place(d, id, 0, jitter);
        d.drop(p.x, p.z, p.q);
        wait = 0;
      }
    }
    d.step();
  }
  if (d.rules.phase === 'ready') {
    // Let the deck settle before casting off.
    for (let i = 0; i < 60 && !d.rules.isOver; i++) d.step();
    d.depart();
  }
  const look = 8 + (variant % 3) * 2;
  const dead = 0.04 + (variant % 2) * 0.02;
  const path = solved.path;
  const length = voyage.world.route.length;
  while (!d.rules.isOver && d.sim.stepIndex < 60 * 420) {
    const p = d.sim.ferry.position;
    const here = projectToRoute(voyage.world.route, p.x, p.z);
    const target = path.find((q) => q.s >= Math.min(length, here.s + look)) ?? path[path.length - 1];
    if (target) {
      const err = angleDiff(Math.atan2(target.z - p.z, target.x - p.x), heading(d));
      d.helm(err > dead ? 1 : err < -dead ? -1 : 0, false);
    }
    d.step();
    onStep?.(d);
  }
  return { measurements: d.rules.measurements(), driver: d, seconds: d.sim.time };
};
