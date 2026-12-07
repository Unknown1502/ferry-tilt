import { describe, expect, it } from 'vitest';
import { PauseGate } from './pauseGate';

describe('PauseGate', () => {
  it('pauses on the first reason and resumes only when every reason has cleared', () => {
    const gate = new PauseGate();
    expect(gate.set('hidden', true)).toBe('pause');
    expect(gate.set('contextLost', true)).toBeNull();
    // The tab is visible again, but the WebGL context is still gone: stay paused.
    expect(gate.set('hidden', false)).toBeNull();
    expect(gate.paused).toBe(true);
    expect(gate.set('contextLost', false)).toBe('resume');
    expect(gate.paused).toBe(false);
  });

  it('ignores repeats of a state it is already in', () => {
    const gate = new PauseGate();
    expect(gate.set('hidden', false)).toBeNull();
    expect(gate.set('contextLost', true)).toBe('pause');
    expect(gate.set('contextLost', true)).toBeNull();
    expect(gate.set('contextLost', false)).toBe('resume');
    expect(gate.set('contextLost', false)).toBeNull();
  });

  it("holds a player's own pause through a hidden tab and back, and resumes only on their resume", () => {
    const gate = new PauseGate();
    expect(gate.set('user', true)).toBe('pause');
    expect(gate.has('user')).toBe(true);
    expect(gate.set('hidden', true)).toBeNull();
    // The tab comes back: still paused, the player has not resumed.
    expect(gate.set('hidden', false)).toBeNull();
    expect(gate.paused).toBe(true);
    expect(gate.set('user', false)).toBe('resume');
    expect(gate.has('user')).toBe(false);
  });

  it('does not let a returning tab end a pause the player did not make', () => {
    const gate = new PauseGate();
    gate.set('hidden', true);
    expect(gate.has('user')).toBe(false);
    expect(gate.set('hidden', false)).toBe('resume');
  });
});
