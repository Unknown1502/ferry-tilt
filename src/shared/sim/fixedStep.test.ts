import { describe, expect, it } from 'vitest';
import { FixedStepper } from './fixedStep';

const DT = 1 / 60;
const make = () => new FixedStepper({ dt: DT, maxSubSteps: 5, maxFrameDelta: 0.1 });

describe('FixedStepper', () => {
  it('runs exactly one step for one frame of time', () => {
    const s = make();
    let n = 0;
    const r = s.advance(DT, () => n++);
    expect(n).toBe(1);
    expect(r.steps).toBe(1);
    expect(r.alpha).toBeGreaterThanOrEqual(0);
    expect(r.alpha).toBeLessThan(1e-9 + 1e-6);
  });

  it('accumulates partial frames instead of stepping with a variable dt', () => {
    const s = make();
    let n = 0;
    expect(s.advance(DT / 2, () => n++).steps).toBe(0);
    expect(n).toBe(0);
    const r = s.advance(DT / 2, () => n++);
    expect(n).toBe(1);
    expect(r.steps).toBe(1);
  });

  it('reports the interpolation factor of the leftover time', () => {
    const s = make();
    const r = s.advance(DT * 1.25, () => undefined);
    expect(r.steps).toBe(1);
    expect(r.alpha).toBeCloseTo(0.25, 6);
  });

  it('clamps a huge frame delta and never exceeds maxSubSteps', () => {
    const s = make();
    let n = 0;
    const r = s.advance(5, () => n++);
    expect(n).toBeLessThanOrEqual(5);
    expect(r.steps).toBe(n);
    expect(r.droppedSeconds).toBeGreaterThan(4.8);
    // The accumulator must not carry an unbounded backlog into the next frame.
    expect(s.accumulator).toBeLessThan(DT);
    let next = 0;
    s.advance(DT, () => next++);
    expect(next).toBeLessThanOrEqual(2);
  });

  it('ignores negative and non-finite deltas', () => {
    const s = make();
    let n = 0;
    expect(s.advance(-1, () => n++).steps).toBe(0);
    expect(s.advance(Number.NaN, () => n++).steps).toBe(0);
    expect(s.advance(Number.POSITIVE_INFINITY, () => n++).steps).toBeLessThanOrEqual(5);
    expect(Number.isFinite(s.accumulator)).toBe(true);
  });

  it('reset clears accumulated time', () => {
    const s = make();
    s.advance(DT * 0.9, () => undefined);
    s.reset();
    let n = 0;
    s.advance(DT * 0.2, () => n++);
    expect(n).toBe(0);
  });

  it('produces the same step count for the same total time regardless of frame pacing', () => {
    const a = make();
    const b = make();
    let na = 0;
    let nb = 0;
    for (let i = 0; i < 120; i++) a.advance(1 / 60, () => na++);
    for (let i = 0; i < 288; i++) b.advance(1 / 144, () => nb++);
    expect(na).toBe(120);
    expect(Math.abs(nb - 120)).toBeLessThanOrEqual(1);
  });
});
