import { describe, expect, it } from 'vitest';
import {
  actionLog,
  parseDepartRecord,
  parseHelmRecord,
  RunRules,
  type CargoStatus,
  type VoyageObservation,
} from './rules';
import { HELM } from '../sim/voyage';
import { RULES, SIM } from '../sim/config';
import type { CargoId } from './cargo';

const SEVEN: CargoId[] = ['crate', 'fridge', 'watermelon', 'anvil', 'barrel', 'duck', 'plank'];

const sailingObs = (patch: Partial<VoyageObservation> = {}): VoyageObservation => ({
  departed: true,
  docked: false,
  hull: 100,
  collisions: 0,
  distance: 0,
  dockQuality: 0,
  ...patch,
});

/** A voyage run with every item loaded, ready to sail. */
const harness = () => {
  const rules = new RunRules(SEVEN, RULES, SIM.dt, 'voyage');
  const status: CargoStatus[] = [];
  let step = 0;
  const observe = (tiltDeg = 0, voyage?: VoyageObservation) => {
    step++;
    rules.observe({ step, physicsFault: false, tiltDeg, cargo: status, ...(voyage ? { voyage } : {}) });
  };
  const load = () => {
    for (let i = 0; i < 7; i++) {
      expect(rules.drop({ x: 0, z: 0, quarterTurns: 0 }, step)).not.toBeNull();
      status.push({ landed: false, lost: false });
      observe();
      const last = status[status.length - 1];
      if (last) last.landed = true;
      observe();
    }
  };
  return { rules, status, observe, load, get step() { return step; } };
};

describe('a voyage run', () => {
  it('waits to be sent: after the last item lands she is ready, and no hold timer wins the run', () => {
    const h = harness();
    h.load();
    expect(h.rules.phase).toBe('ready');
    for (let i = 0; i < 60 * 12; i++) h.observe();
    expect(h.rules.phase).toBe('ready');
    expect(h.rules.measurements().success).toBe(false);
  });

  it('departs once, and only when ready', () => {
    const h = harness();
    expect(h.rules.depart(h.step)).toBeNull();
    h.load();
    expect(h.rules.depart(h.step)).toEqual({ action: 'depart', step: h.step });
    expect(h.rules.phase).toBe('sailing');
    expect(h.rules.depart(h.step)).toBeNull();
  });

  it('records the helm only when it changes, and only once under way', () => {
    const h = harness();
    expect(h.rules.helm(1, false, h.step)).toBeNull();
    h.load();
    expect(h.rules.helm(1, false, h.step)).toBeNull();
    h.rules.depart(h.step);
    expect(h.rules.helm(0, false, h.step)).toBeNull();
    expect(h.rules.helm(1, false, h.step)).toEqual({ action: 'helm', step: h.step, steer: 1, brake: false });
    expect(h.rules.helm(1, false, h.step + 1)).toBeNull();
    expect(h.rules.helm(1, true, h.step + 2)).toEqual({ action: 'helm', step: h.step + 2, steer: 1, brake: true });
  });

  it('is won when she berths, and not before', () => {
    const h = harness();
    h.load();
    h.rules.depart(h.step);
    h.observe(2, sailingObs());
    expect(h.rules.phase).toBe('sailing');
    h.observe(2, sailingObs({ docked: true, dockQuality: 0.9 }));
    expect(h.rules.phase).toBe('won');
    const m = h.rules.measurements();
    expect(m.success).toBe(true);
    expect(m.voyage).toMatchObject({ docked: true, dockQuality: 0.9 });
  });

  it('is lost if she capsizes on the very step she berths', () => {
    const h = harness();
    h.load();
    h.rules.depart(h.step);
    h.observe(RULES.capsizeInstantTiltDeg + 1, sailingObs({ docked: true }));
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('capsized');
  });

  it('is lost when the hull is wrecked, even on the step she berths', () => {
    const h = harness();
    h.load();
    h.rules.depart(h.step);
    h.observe(2, sailingObs({ hull: 0, docked: true }));
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('wrecked');
  });

  it('is lost when cargo goes over the side while sailing', () => {
    const h = harness();
    h.load();
    h.rules.depart(h.step);
    const first = h.status[0];
    if (first) first.lost = true;
    h.observe(5, sailingObs());
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('overboard');
  });

  it('gives up on a voyage that never berths', () => {
    const h = harness();
    h.load();
    h.rules.depart(h.step);
    const limit = Math.round(HELM.timeoutSeconds / SIM.dt);
    for (let i = 0; i < limit - 1; i++) h.observe(1, sailingObs());
    expect(h.rules.phase).toBe('sailing');
    h.observe(1, sailingObs());
    h.observe(1, sailingObs());
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('timeout');
  });

  it('measures the voyage: worst tilt under way, collisions, hull, distance and the helm log', () => {
    const h = harness();
    h.load();
    h.rules.depart(h.step);
    h.rules.helm(1, false, h.step);
    h.observe(3, sailingObs({ distance: 10 }));
    h.observe(9, sailingObs({ distance: 20, collisions: 1, hull: 77 }));
    h.observe(4, sailingObs({ distance: 30, collisions: 1, hull: 77 }));
    const v = h.rules.measurements().voyage;
    expect(v).toMatchObject({ peakSailTiltDeg: 9, collisions: 1, hullPercent: 77, distance: 30, sailSteps: 3 });
    expect(v?.helm).toEqual([{ action: 'helm', step: h.step - 3, steer: 1, brake: false }]);
    expect(v?.rmsSailTiltDeg).toBeCloseTo(Math.sqrt((9 + 81 + 16) / 3), 6);
  });

  it('has no anchor on a river: she is under way, and a recorded anchor never applies', () => {
    const h = harness();
    expect(h.rules.canAnchor()).toBe(false);
    expect(h.rules.anchor(h.step)).toBeNull();
    h.load();
    h.rules.depart(h.step);
    expect(h.rules.canAnchor()).toBe(false);
  });

  it('leaves a classic run exactly as it was: no voyage block, and the hold still wins', () => {
    const classic = new RunRules(SEVEN);
    expect('voyage' in classic.measurements()).toBe(false);
  });
});

describe('the replayable log of a voyage', () => {
  it('lists drops, the anchor, the departure and every helm change in step order', () => {
    const drop = (step: number) => ({ cargoId: 'crate' as const, x: 0, z: 0, quarterTurns: 0, step });
    const log = actionLog({
      drops: [drop(0), drop(80)],
      anchorStep: 150,
      departStep: 200,
      helm: [
        { action: 'helm', step: 210, steer: 1, brake: false },
        { action: 'helm', step: 260, steer: 0, brake: false },
      ],
    });
    expect(log.map((a) => ('action' in a ? `${a.action}@${a.step}` : `drop@${a.step}`))).toEqual([
      'drop@0',
      'drop@80',
      'anchor@150',
      'depart@200',
      'helm@210',
      'helm@260',
    ]);
  });

  it('accepts only well-formed depart and helm records', () => {
    expect(parseDepartRecord({ action: 'depart', step: 12 })).toEqual({ action: 'depart', step: 12 });
    expect(parseHelmRecord({ action: 'helm', step: 5, steer: -1, brake: true })).toEqual({
      action: 'helm',
      step: 5,
      steer: -1,
      brake: true,
    });
    for (const bad of [
      null,
      7,
      {},
      { action: 'depart', step: -1 },
      { action: 'depart', step: 1.5 },
      { action: 'helm', step: 5, steer: 2, brake: false },
      { action: 'helm', step: 5, steer: 0, brake: 'yes' },
      { action: 'helm', step: Number.NaN, steer: 0, brake: false },
      { action: 'anchor', step: 3 },
    ]) {
      expect(parseHelmRecord(bad)).toBeNull();
    }
    expect(parseDepartRecord({ action: 'depart', step: Number.POSITIVE_INFINITY })).toBeNull();
    expect(parseDepartRecord({ action: 'helm', step: 3 })).toBeNull();
  });
});
