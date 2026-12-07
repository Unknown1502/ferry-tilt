import { describe, expect, it } from 'vitest';
import { HelmInput } from './helmInput';

describe('HelmInput', () => {
  it('starts with the helm centred and no brake', () => {
    expect(new HelmInput().read()).toEqual({ steer: 0, brake: false });
  });

  it('steers right on D or the right arrow, left on A or the left arrow', () => {
    const h = new HelmInput();
    h.key('d', true);
    expect(h.read().steer).toBe(1);
    h.key('d', false);
    h.key('ArrowLeft', true);
    expect(h.read().steer).toBe(-1);
    h.key('ArrowLeft', false);
    h.key('a', true);
    expect(h.read().steer).toBe(-1);
    h.key('ArrowRight', true);
    h.key('a', false);
    expect(h.read().steer).toBe(1);
  });

  it('centres when both directions are held, and goes to the last one when one is released', () => {
    const h = new HelmInput();
    h.key('a', true);
    h.key('d', true);
    expect(h.read().steer).toBe(0);
    h.key('d', false);
    expect(h.read().steer).toBe(-1);
  });

  it('brakes while Space is held', () => {
    const h = new HelmInput();
    h.key(' ', true);
    expect(h.read().brake).toBe(true);
    h.key(' ', false);
    expect(h.read().brake).toBe(false);
  });

  it('ignores keys it does not use, and claims only the keys it does', () => {
    const h = new HelmInput();
    expect(h.key('x', true)).toBe(false);
    expect(h.key('a', true)).toBe(true);
    expect(h.read()).toEqual({ steer: -1, brake: false });
  });

  it('follows a touch on each on-screen button, and each pointer separately', () => {
    const h = new HelmInput();
    h.press('right', 1);
    expect(h.read().steer).toBe(1);
    h.press('brake', 2);
    expect(h.read()).toEqual({ steer: 1, brake: true });
    h.release(1);
    expect(h.read()).toEqual({ steer: 0, brake: true });
    h.release(2);
    expect(h.read()).toEqual({ steer: 0, brake: false });
  });

  it('lets go of everything on a cancelled touch, a lost window or a hidden tab (no stuck helm)', () => {
    const h = new HelmInput();
    h.key('d', true);
    h.press('brake', 5);
    h.reset();
    expect(h.read()).toEqual({ steer: 0, brake: false });
    // A key-up that arrives after the reset changes nothing.
    h.key('d', false);
    h.release(5);
    expect(h.read()).toEqual({ steer: 0, brake: false });
  });

  it('does not let a repeated key-down or a stray release unbalance it', () => {
    const h = new HelmInput();
    h.key('d', true);
    h.key('d', true);
    h.key('d', false);
    expect(h.read().steer).toBe(0);
    h.release(99);
    expect(h.read().steer).toBe(0);
  });

  it('reports a change so the app can mark the helm dirty', () => {
    const h = new HelmInput();
    const before = h.version;
    h.key('d', true);
    expect(h.version).toBeGreaterThan(before);
  });
});
