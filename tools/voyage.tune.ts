/**
 * Voyage tuning and measurement harness (not part of the unit test run).
 *
 *   npm run tune -- -t "voyage" --disableConsoleIntercept
 *
 * Measures what the voyage physics does to a loaded ferry, so thresholds and
 * constants are chosen from numbers (docs/VOYAGE.md), not by eye.
 */
import * as CANNON from 'cannon-es';
import { it } from 'vitest';
import { FerrySim } from '../src/shared/sim/ferrySim';
import { buildRoute, type VoyageSimConfig } from '../src/shared/sim/voyage';

const river = (halfWidth: number, length: number): VoyageSimConfig => ({
  route: buildRoute([{ id: 'r', length, turn: 0, halfWidthStart: halfWidth, halfWidthEnd: halfWidth }]),
  obstacles: [],
  currents: [],
  storms: [],
});

const rollDeg = (sim: FerrySim): number => {
  const n = sim.deckNormal();
  const f = sim.ferry.quaternion.vmult(new CANNON.Vec3(1, 0, 0));
  const h = Math.hypot(f.x, f.z) || 1;
  // Component of the deck normal along the ferry's right-hand side.
  return (Math.asin(Math.max(-1, Math.min(1, n.x * (-f.z / h) + n.z * (f.x / h)))) * 180) / Math.PI;
};

const loadedSim = (): FerrySim => {
  const sim = new FerrySim({ voyage: river(14, 200) });
  for (const [id, x, z] of [
    ['safe', -0.8, 0.0],
    ['chest', 0.8, 0.0],
    ['fridge', 0, 0.0],
  ] as const) {
    sim.spawnCargo(id, x, z, 0);
    for (let i = 0; i < 90; i++) sim.step();
  }
  for (let i = 0; i < 120; i++) sim.step();
  sim.depart();
  return sim;
};

it('voyage: heel and pitch of a loaded ferry in a steady turn', () => {
  const rows: string[] = ['t(s)  steer  speed  yawRate°/s  roll°   tilt°  lost'];
  for (const steer of [0, 1] as const) {
    const sim = loadedSim();
    for (let i = 0; i < 60 * 9; i++) {
      sim.setHelm(0, false);
      sim.step();
    }
    let peakTilt = 0;
    let peakRoll = 0;
    for (let i = 0; i < 60 * 4; i++) {
      sim.setHelm(steer, false);
      sim.step();
      peakTilt = Math.max(peakTilt, sim.tiltDeg());
      peakRoll = Math.max(peakRoll, Math.abs(rollDeg(sim)));
      if (i % 30 === 29) {
        const lost = sim.cargo.filter((c) => c.lostStep !== null).length;
        rows.push(
          `${(i / 60 + 0.5).toFixed(1).padStart(4)}  ${String(steer).padStart(5)}  ${Math.hypot(sim.ferry.velocity.x, sim.ferry.velocity.z).toFixed(2).padStart(5)}  ${(
            (-sim.ferry.angularVelocity.y * 180) /
            Math.PI
          )
            .toFixed(1)
            .padStart(10)}  ${rollDeg(sim).toFixed(2).padStart(5)}  ${sim.tiltDeg().toFixed(2).padStart(5)}  ${lost}`
        );
      }
    }
    rows.push(`steer ${steer}: peak tilt ${peakTilt.toFixed(2)}°, peak |roll| ${peakRoll.toFixed(2)}°`);
  }
  console.log(`\nVoyage: loaded ferry (safe, chest, fridge), 4 s at cruise, helm held\n${rows.join('\n')}`);
});
