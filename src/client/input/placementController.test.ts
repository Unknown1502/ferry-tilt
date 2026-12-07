import { describe, expect, it } from 'vitest';
import { PlacementController, type PointerSample } from './placementController';

/** Screen -> deck plane: 100 px per metre, origin at (500, 500). */
const project = (x: number, y: number) => ({ x: (x - 500) / 100, z: (y - 500) / 100 });
const RECT = { minX: -2, maxX: 2, minZ: -1, maxZ: 1 };

const ptr = (
  clientX: number,
  clientY: number,
  over: Partial<PointerSample> = {}
): PointerSample => ({
  pointerId: 1,
  pointerType: 'mouse',
  isPrimary: true,
  button: 0,
  clientX,
  clientY,
  ...over,
});

const make = () => new PlacementController(project, RECT);

describe('PlacementController', () => {
  it('mouse: dragging moves the target by the projected world delta', () => {
    const c = make();
    expect(c.pointerDown(ptr(500, 500))).toBe(true);
    c.pointerMove(ptr(550, 520));
    expect(c.target.x).toBeCloseTo(0.5);
    expect(c.target.z).toBeCloseTo(0.2);
    expect(c.pointerUp(ptr(550, 520))).toBe(true);
    expect(c.dragging).toBe(false);
  });

  it('drags relative to the grab point, so the finger need not cover the item', () => {
    const c = make();
    c.setTarget(1, 0);
    c.pointerDown(ptr(100, 900, { pointerType: 'touch' }));
    c.pointerMove(ptr(80, 900, { pointerType: 'touch' }));
    expect(c.target.x).toBeCloseTo(0.8);
    expect(c.target.z).toBeCloseTo(0);
  });

  it('touch: behaves the same as the mouse', () => {
    const c = make();
    const t = { pointerType: 'touch', pointerId: 7, button: 0 };
    expect(c.pointerDown(ptr(500, 500, t))).toBe(true);
    c.pointerMove(ptr(400, 560, t));
    expect(c.target.x).toBeCloseTo(-1);
    expect(c.target.z).toBeCloseTo(0.6);
    expect(c.pointerUp(ptr(400, 560, t))).toBe(true);
  });

  it('ignores secondary mouse buttons', () => {
    const c = make();
    expect(c.pointerDown(ptr(500, 500, { button: 2 }))).toBe(false);
    c.pointerMove(ptr(700, 500, { button: 2 }));
    expect(c.target.x).toBe(0);
  });

  it('pointer cancellation reverts to where the drag started', () => {
    const c = make();
    c.setTarget(0.5, 0.5);
    c.pointerDown(ptr(500, 500, { pointerType: 'touch' }));
    c.pointerMove(ptr(600, 500, { pointerType: 'touch' }));
    expect(c.target.x).toBeCloseTo(1.5);
    expect(c.pointerCancel(ptr(600, 500, { pointerType: 'touch' }))).toBe(true);
    expect(c.target).toEqual({ x: 0.5, z: 0.5 });
    expect(c.dragging).toBe(false);
  });

  it('clamps an invalid placement (off the deck) to the nearest valid position', () => {
    const c = make();
    c.pointerDown(ptr(500, 500));
    c.pointerMove(ptr(5000, -5000));
    expect(c.target).toEqual({ x: RECT.maxX, z: RECT.minZ });
  });

  it('ignores moves the projector cannot resolve (ray misses the deck plane)', () => {
    let miss = false;
    const c = new PlacementController((x, y) => (miss ? null : project(x, y)), RECT);
    c.pointerDown(ptr(500, 500));
    c.pointerMove(ptr(550, 500));
    miss = true;
    c.pointerMove(ptr(900, 900));
    expect(c.target.x).toBeCloseTo(0.5);
    expect(c.target.z).toBeCloseTo(0);
  });

  it('does not start a drag if the press itself misses the plane', () => {
    const c = new PlacementController(() => null, RECT);
    expect(c.pointerDown(ptr(500, 500))).toBe(false);
    expect(c.dragging).toBe(false);
  });

  it('multiple rapid inputs: a second finger cannot hijack an active drag', () => {
    const c = make();
    c.pointerDown(ptr(500, 500, { pointerId: 1, pointerType: 'touch' }));
    expect(c.pointerDown(ptr(100, 100, { pointerId: 2, pointerType: 'touch', isPrimary: false }))).toBe(false);
    c.pointerMove(ptr(100, 100, { pointerId: 2, pointerType: 'touch', isPrimary: false }));
    expect(c.target).toEqual({ x: 0, z: 0 });
    expect(c.pointerUp(ptr(100, 100, { pointerId: 2, pointerType: 'touch' }))).toBe(false);
    expect(c.dragging).toBe(true);
    c.pointerMove(ptr(520, 500, { pointerId: 1, pointerType: 'touch' }));
    expect(c.target.x).toBeCloseTo(0.2);
  });

  it('multiple rapid inputs: many quick down/up pairs leave a consistent state', () => {
    const c = make();
    for (let i = 0; i < 50; i++) {
      c.pointerDown(ptr(500 + i, 500, { pointerId: i }));
      c.pointerMove(ptr(501 + i, 500, { pointerId: i }));
      c.pointerUp(ptr(501 + i, 500, { pointerId: i }));
    }
    expect(c.dragging).toBe(false);
    expect(c.target.x).toBeCloseTo(0.5);
    expect(Number.isFinite(c.target.z)).toBe(true);
  });

  it('ignores input while disabled and ends any drag in progress', () => {
    const c = make();
    c.pointerDown(ptr(500, 500));
    c.setEnabled(false);
    expect(c.dragging).toBe(false);
    expect(c.pointerDown(ptr(500, 500))).toBe(false);
    c.pointerMove(ptr(600, 600));
    expect(c.target).toEqual({ x: 0, z: 0 });
  });

  it('re-clamps the current target when the valid area shrinks (e.g. after rotating)', () => {
    const c = make();
    c.setTarget(2, 1);
    c.setBounds({ minX: -1, maxX: 1, minZ: -0.5, maxZ: 0.5 });
    expect(c.target).toEqual({ x: 1, z: 0.5 });
  });

  it('keyboard nudges respect the bounds', () => {
    const c = make();
    for (let i = 0; i < 100; i++) c.nudge(0.1, 0);
    expect(c.target.x).toBe(RECT.maxX);
  });
});
