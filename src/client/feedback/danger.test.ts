import { describe, expect, it } from 'vitest';
import { RULES } from '../../shared/sim/config';
import { DANGER_DEG, dangerFor, isSliding, slipVelocity, UNEASY_DEG, type DeckItem } from './danger';

describe('dangerFor', () => {
  it('is calm while the tilt is inside the two-star band', () => {
    expect(dangerFor(0)).toEqual({ level: 'calm', vignette: 0 });
    expect(dangerFor(UNEASY_DEG - 0.1).level).toBe('calm');
  });

  it('goes uneasy at the two-star limit, then danger at 15°, and ramps the vignette with tilt', () => {
    expect(UNEASY_DEG).toBe(10);
    expect(DANGER_DEG).toBe(15);
    expect(dangerFor(10).level).toBe('uneasy');
    expect(dangerFor(14.9).level).toBe('uneasy');
    expect(dangerFor(15).level).toBe('danger');
    expect(dangerFor(20).vignette).toBeGreaterThan(dangerFor(12).vignette);
    expect(dangerFor(RULES.capsizeTiltDeg).level).toBe('danger');
    expect(dangerFor(RULES.capsizeTiltDeg).vignette).toBeLessThanOrEqual(1);
  });

  it('reports capsizing beyond the capsize angle', () => {
    expect(dangerFor(RULES.capsizeTiltDeg + 0.1)).toEqual({ level: 'capsizing', vignette: 1 });
  });

  it('stays calm on a non-finite tilt instead of flashing a broken state', () => {
    expect(dangerFor(Number.NaN)).toEqual({ level: 'calm', vignette: 0 });
    expect(dangerFor(Number.POSITIVE_INFINITY)).toEqual({ level: 'calm', vignette: 0 });
  });
});

describe('slipVelocity', () => {
  const zero = { x: 0, y: 0, z: 0 };

  it('is zero for cargo carried along by a rolling ferry, even far from its centre', () => {
    // Rolling about z at 1 rad/s: a point 1 m above the centre moves at -1 m/s in x.
    const ferry = { position: zero, velocity: zero, angularVelocity: { x: 0, y: 0, z: 1 } };
    const item = { position: { x: 0, y: 1, z: 0 }, velocity: { x: -1, y: 0, z: 0 } };
    const slip = slipVelocity(item, ferry);
    expect(slip.vx).toBeCloseTo(0, 9);
    expect(slip.vz).toBeCloseTo(0, 9);
    // The ferry's centre velocity alone would have called this a 1 m/s slide.
    expect(isSliding([{ landedSteps: 120, lost: false, ...slip }])).toBe(false);
  });

  it('measures cargo moving across a drifting deck', () => {
    const ferry = { position: zero, velocity: { x: 0.3, y: 0, z: 0 }, angularVelocity: zero };
    const item = { position: { x: 1, y: 0.5, z: 0.5 }, velocity: { x: 0.3, y: 0, z: 0.8 } };
    const slip = slipVelocity(item, ferry);
    expect(slip.vx).toBeCloseTo(0, 9);
    expect(slip.vz).toBeCloseTo(0.8, 9);
  });
});

describe('isSliding', () => {
  const still: DeckItem = { landedSteps: 120, lost: false, vx: 0, vz: 0 };

  it('is false when cargo stays put on the deck', () => {
    expect(isSliding([still])).toBe(false);
    expect(isSliding([{ ...still, vx: 0.3 }])).toBe(false);
  });

  it('is true when settled cargo moves across the deck', () => {
    expect(isSliding([still, { ...still, vz: 0.8 }])).toBe(true);
  });

  it('ignores the bounce right after landing, cargo still in the air, and lost cargo', () => {
    expect(isSliding([{ landedSteps: 5, lost: false, vx: 1, vz: 0 }])).toBe(false);
    expect(isSliding([{ landedSteps: null, lost: false, vx: 3, vz: 0 }])).toBe(false);
    expect(isSliding([{ landedSteps: 200, lost: true, vx: 3, vz: 0 }])).toBe(false);
  });

  it('ignores non-finite velocities, including infinite ones', () => {
    expect(isSliding([{ ...still, vx: Number.NaN }])).toBe(false);
    expect(isSliding([{ ...still, vx: Number.POSITIVE_INFINITY }])).toBe(false);
    expect(isSliding([{ ...still, vz: Number.NEGATIVE_INFINITY }])).toBe(false);
  });
});
