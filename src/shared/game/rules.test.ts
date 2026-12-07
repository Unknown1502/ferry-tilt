import { describe, expect, it } from 'vitest';
import { actionLog, NEAR_MISS_DEG, NEAR_MISS_RECOVERED_DEG, RunRules, type CargoStatus } from './rules';
import { scoreRun } from './scoring';
import { RULES, SIM } from '../sim/config';
import type { CargoId } from './cargo';

const SEVEN: CargoId[] = ['crate', 'fridge', 'watermelon', 'anvil', 'barrel', 'duck', 'plank'];
const HOLD_STEPS = Math.round(RULES.holdSeconds / SIM.dt);
const GRACE_STEPS = Math.round(RULES.capsizeGraceSeconds / SIM.dt);

/** Minimal harness: tracks per-drop landed/lost flags and feeds observations. */
const harness = () => {
  const rules = new RunRules(SEVEN);
  const status: CargoStatus[] = [];
  let step = 0;
  const observe = (tiltDeg = 0, physicsFault = false) => {
    step++;
    rules.observe({ step, physicsFault, tiltDeg, cargo: status });
  };
  const drop = () => {
    const rec = rules.drop({ x: 0, z: 0, quarterTurns: 0 }, step);
    if (rec) status.push({ landed: false, lost: false });
    return rec;
  };
  const landLast = () => {
    const last = status[status.length - 1];
    if (last) last.landed = true;
  };
  return { rules, status, observe, drop, landLast, get step() { return step; } };
};

/** Drop and land items until `count` have landed. */
const loadItems = (h: ReturnType<typeof harness>, count: number) => {
  for (let i = 0; i < count; i++) {
    expect(h.drop()).not.toBeNull();
    h.observe();
    h.landLast();
    h.observe();
  }
};

describe('RunRules', () => {
  it('requires exactly seven cargo items', () => {
    expect(() => new RunRules(SEVEN.slice(0, 6))).toThrow();
    expect(() => new RunRules([...SEVEN, 'safe'])).toThrow();
    expect(() => new RunRules(SEVEN)).not.toThrow();
  });

  it('starts aiming with all seven items remaining and the first one selected', () => {
    const { rules } = harness();
    expect(rules.phase).toBe('aiming');
    expect(rules.remaining()).toEqual(SEVEN);
    expect(rules.selected).toBe('crate');
  });

  it('lets the player pick any remaining item, but not one already dropped', () => {
    const h = harness();
    expect(h.rules.select('anvil')).toBe(true);
    expect(h.rules.selected).toBe('anvil');
    h.drop();
    h.observe();
    h.landLast();
    h.observe();
    expect(h.rules.select('anvil')).toBe(false);
    expect(h.rules.remaining()).not.toContain('anvil');
  });

  it('rejects a second drop while an item is still falling (rapid inputs)', () => {
    const h = harness();
    expect(h.drop()).not.toBeNull();
    expect(h.drop()).toBeNull();
    expect(h.drop()).toBeNull();
    expect(h.rules.dropped().length).toBe(1);
    expect(h.rules.phase).toBe('falling');
  });

  it('starts the survival timer only when the final item lands', () => {
    const h = harness();
    loadItems(h, 6);
    expect(h.rules.holdStartStep).toBeNull();
    h.drop();
    for (let i = 0; i < 200; i++) h.observe();
    expect(h.rules.phase).toBe('falling');
    expect(h.rules.holdStartStep).toBeNull();
    h.landLast();
    h.observe();
    expect(h.rules.phase).toBe('holding');
    expect(h.rules.holdStartStep).toBe(h.step);
  });

  it('wins after surviving five seconds once all seven have landed', () => {
    const h = harness();
    loadItems(h, 7);
    expect(h.rules.phase).toBe('holding');
    for (let i = 0; i < HOLD_STEPS - 1; i++) h.observe(3);
    expect(h.rules.phase).toBe('holding');
    h.observe(3);
    expect(h.rules.phase).toBe('won');
    const m = h.rules.measurements();
    expect(m.success).toBe(true);
    expect(m.loadedCount).toBe(7);
    expect(m.peakHoldTiltDeg).toBeCloseTo(3, 6);
    expect(m.holdSeconds).toBeCloseTo(RULES.holdSeconds, 6);
  });

  it('loses to a capsize when tilt stays past the threshold for the grace period', () => {
    const h = harness();
    loadItems(h, 2);
    for (let i = 0; i < GRACE_STEPS - 1; i++) h.observe(RULES.capsizeTiltDeg + 5);
    expect(h.rules.phase).toBe('aiming');
    h.observe(RULES.capsizeTiltDeg + 5);
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('capsized');
  });

  it('forgives a brief excursion past the capsize threshold', () => {
    const h = harness();
    loadItems(h, 2);
    for (let i = 0; i < GRACE_STEPS - 5; i++) h.observe(RULES.capsizeTiltDeg + 5);
    h.observe(10);
    for (let i = 0; i < GRACE_STEPS - 5; i++) h.observe(RULES.capsizeTiltDeg + 5);
    expect(h.rules.phase).toBe('aiming');
  });

  it('loses immediately past the instant-capsize tilt', () => {
    const h = harness();
    loadItems(h, 1);
    h.observe(RULES.capsizeInstantTiltDeg + 1);
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('capsized');
  });

  it('never counts an item that went overboard as loaded, and loses the run', () => {
    const h = harness();
    loadItems(h, 3);
    const second = h.status[1];
    if (second) second.lost = true;
    h.observe();
    expect(h.rules.phase).toBe('lost');
    const m = h.rules.measurements();
    expect(m.reason).toBe('overboard');
    expect(m.loadedCount).toBe(2);
    expect(m.lostCount).toBe(1);
    expect(m.success).toBe(false);
  });

  it('calls it a capsize when cargo falls off a ferry already past the capsize angle', () => {
    const h = harness();
    loadItems(h, 3);
    h.observe(RULES.capsizeTiltDeg + 5);
    const first = h.status[0];
    if (first) first.lost = true;
    h.observe(RULES.capsizeTiltDeg + 12);
    expect(h.rules.phase).toBe('lost');
    const m = h.rules.measurements();
    expect(m.reason).toBe('capsized');
    expect(m.lostCount).toBe(1);
    expect(scoreRun(m).score).toBe(0);
  });

  it('still calls it overboard when cargo falls off at or below the capsize angle', () => {
    const h = harness();
    loadItems(h, 3);
    const first = h.status[0];
    if (first) first.lost = true;
    h.observe(RULES.capsizeTiltDeg);
    expect(h.rules.measurements().reason).toBe('overboard');
  });

  it('calls it overboard when cargo is thrown off during a one-step lurch past the capsize angle', () => {
    const h = harness();
    loadItems(h, 3);
    h.observe(12);
    const first = h.status[0];
    if (first) first.lost = true;
    h.observe(RULES.capsizeTiltDeg + 2);
    expect(h.rules.measurements().reason).toBe('overboard');
  });

  it('calls it a capsize when cargo is lost past the instant-capsize angle, even on the first step over', () => {
    const h = harness();
    loadItems(h, 3);
    const first = h.status[0];
    if (first) first.lost = true;
    h.observe(RULES.capsizeInstantTiltDeg + 1);
    expect(h.rules.measurements().reason).toBe('capsized');
  });

  it('voids the run when the physics state is invalid, before any measurement uses it', () => {
    const h = harness();
    loadItems(h, 7);
    h.observe(2);
    const before = h.rules.measurements();
    h.observe(Number.NaN, true);
    expect(h.rules.phase).toBe('lost');
    const m = h.rules.measurements();
    expect(m.reason).toBe('invalid');
    expect(m.success).toBe(false);
    expect(m.peakTiltDeg).toBe(before.peakTiltDeg);
    expect(m.peakHoldTiltDeg).toBe(before.peakHoldTiltDeg);
    expect(m.finalTiltDeg).toBe(before.finalTiltDeg);
    expect(scoreRun(m)).toEqual({ score: 0, stars: 0, holdPoints: 0, loadPoints: 0 });
  });

  it('an invalid physics state on the winning step still voids the run', () => {
    const h = harness();
    loadItems(h, 7);
    for (let i = 0; i < HOLD_STEPS - 1; i++) h.observe(1);
    h.observe(1, true);
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('invalid');
    h.observe(1);
    expect(h.rules.phase).toBe('lost');
  });

  it('ignores drops and observations after the run has ended', () => {
    const h = harness();
    loadItems(h, 1);
    h.observe(RULES.capsizeInstantTiltDeg + 1);
    expect(h.drop()).toBeNull();
    h.observe(0);
    expect(h.rules.phase).toBe('lost');
  });

  it('restart resets the complete run state', () => {
    const h = harness();
    h.rules.select('fridge');
    loadItems(h, 4);
    h.observe(20);
    h.rules.reset();
    expect(h.rules.phase).toBe('aiming');
    expect(h.rules.remaining()).toEqual(SEVEN);
    expect(h.rules.selected).toBe('crate');
    expect(h.rules.dropped()).toEqual([]);
    expect(h.rules.holdStartStep).toBeNull();
    const m = h.rules.measurements();
    expect(m.peakTiltDeg).toBe(0);
    expect(m.loadedCount).toBe(0);
    expect(m.success).toBe(false);
    expect(m.reason).toBeNull();
  });

  it('records each drop as a replayable action', () => {
    const h = harness();
    h.rules.select('barrel');
    const rec = h.rules.drop({ x: 0.5, z: -0.25, quarterTurns: 1 }, 42);
    expect(rec).toEqual({ cargoId: 'barrel', x: 0.5, z: -0.25, quarterTurns: 1, step: 42 });
    expect(h.rules.dropped()).toEqual([rec]);
  });
});

describe('RunRules: construction', () => {
  // Replay validation relies on every item of a challenge being distinct
  // (each may be dropped once), so the rules refuse anything else.
  it('refuses a challenge that lists the same item twice', () => {
    const repeated: CargoId[] = ['crate', 'crate', 'watermelon', 'anvil', 'barrel', 'duck', 'plank'];
    expect(() => new RunRules(repeated)).toThrow(/more than once/);
  });
});

describe('RunRules: near misses', () => {
  it('counts a lean past the near-miss angle that she recovers from', () => {
    const h = harness();
    loadItems(h, 2);
    for (const t of [10, 20, NEAR_MISS_DEG + 2, 30, 20, NEAR_MISS_RECOVERED_DEG - 1, 5]) h.observe(t);
    expect(h.rules.measurements().nearMisses).toBe(1);
    for (const t of [NEAR_MISS_DEG, 16, 26, NEAR_MISS_RECOVERED_DEG - 0.5]) h.observe(t);
    expect(h.rules.measurements().nearMisses).toBe(2);
  });

  it('does not count a lean that never reached the angle, or one she has not recovered from yet', () => {
    const h = harness();
    loadItems(h, 1);
    for (const t of [NEAR_MISS_DEG - 0.5, 3, NEAR_MISS_DEG + 1, 20]) h.observe(t);
    expect(h.rules.measurements().nearMisses).toBe(0);
  });

  it('starts every run at zero', () => {
    const h = harness();
    loadItems(h, 1);
    for (const t of [30, 5]) h.observe(t);
    h.rules.reset();
    expect(h.rules.measurements().nearMisses).toBe(0);
  });
});

describe('RunRules: broken cargo', () => {
  it('loses the run the moment fragile cargo breaks, even with the ferry level', () => {
    const h = harness();
    loadItems(h, 2);
    const first = h.status[0];
    if (first) first.broken = true;
    h.observe(1);
    expect(h.rules.phase).toBe('lost');
    expect(h.rules.measurements().reason).toBe('broken');
    expect(scoreRun(h.rules.measurements()).score).toBe(0);
  });

  it('does not count a broken item as loaded (the result sheet and share text report it)', () => {
    const h = harness();
    loadItems(h, 2);
    const first = h.status[0];
    if (first) first.broken = true;
    h.observe(1);
    expect(h.rules.measurements().loadedCount).toBe(1);
  });
});

describe('RunRules: anchor', () => {
  it('allows one anchor per run, records its step, and none once the run is over', () => {
    const h = harness();
    h.observe();
    expect(h.rules.canAnchor()).toBe(true);
    expect(h.rules.anchor(1)).toEqual({ action: 'anchor', step: 1 });
    expect(h.rules.anchor(2)).toBeNull();
    expect(h.rules.measurements().anchorStep).toBe(1);
    h.rules.reset();
    expect(h.rules.measurements().anchorStep).toBeNull();
    h.observe(RULES.capsizeInstantTiltDeg + 1);
    expect(h.rules.isOver).toBe(true);
    expect(h.rules.anchor(9)).toBeNull();
  });

  it('puts the anchor into the action log in step order', () => {
    const drops = [
      { cargoId: 'crate' as const, x: 0, z: 0, quarterTurns: 0, step: 10 },
      { cargoId: 'duck' as const, x: 0, z: 0, quarterTurns: 0, step: 50 },
    ];
    expect(actionLog({ drops, anchorStep: 30 }).map((a) => a.step)).toEqual([10, 30, 50]);
    expect(actionLog({ drops, anchorStep: 10 }).map((a) => ('action' in a ? 'anchor' : a.cargoId))).toEqual(['crate', 'anchor', 'duck']);
    expect(actionLog({ drops, anchorStep: null })).toEqual(drops);
  });
});
