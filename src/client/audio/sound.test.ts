import { describe, expect, it } from 'vitest';
import { canSchedule, impactVoice, needsResume, Sound, splashVoice } from './sound';

describe('audio context states', () => {
  it('resumes any state but running and closed, including iOS "interrupted"', () => {
    expect(needsResume('suspended')).toBe(true);
    expect(needsResume('interrupted')).toBe(true);
    expect(needsResume('running')).toBe(false);
    expect(needsResume('closed')).toBe(false);
  });

  it('schedules sounds only on a running context, so nothing queues up and bursts on resume', () => {
    expect(canSchedule('running')).toBe(true);
    for (const state of ['suspended', 'interrupted', 'closed']) expect(canSchedule(state)).toBe(false);
  });
});

describe('impactVoice', () => {
  it('makes heavier, faster landings louder and lower', () => {
    const duck = impactVoice(3, 3);
    const piano = impactVoice(150, 3);
    expect(piano.gain).toBeGreaterThan(duck.gain);
    expect(piano.freq).toBeLessThan(duck.freq);
    expect(impactVoice(60, 5).gain).toBeGreaterThan(impactVoice(60, 1).gain);
  });

  it('stays within safe limits for any input', () => {
    for (const [mass, speed] of [
      [0, 0],
      [1e6, 1e6],
      [Number.NaN, 2],
      [50, Number.POSITIVE_INFINITY],
      [-5, -5],
    ]) {
      const v = impactVoice(mass ?? 0, speed ?? 0);
      expect(v.gain).toBeGreaterThanOrEqual(0);
      expect(v.gain).toBeLessThanOrEqual(0.9);
      expect(v.freq).toBeGreaterThanOrEqual(40);
      expect(v.freq).toBeLessThanOrEqual(260);
      expect(v.decay).toBeGreaterThan(0);
      expect(v.decay).toBeLessThanOrEqual(0.6);
    }
  });
});

describe('splashVoice', () => {
  it('is louder for faster entries and clamped', () => {
    expect(splashVoice(6).gain).toBeGreaterThan(splashVoice(1).gain);
    for (const s of [0, 1e9, Number.NaN, -1]) {
      const v = splashVoice(s);
      expect(v.gain).toBeGreaterThanOrEqual(0);
      expect(v.gain).toBeLessThanOrEqual(0.7);
    }
  });
});

describe('Sound without Web Audio', () => {
  it('is a silent no-op when no audio context can be created', () => {
    const s = new Sound(() => null, null);
    expect(s.available).toBe(false);
    expect(() => {
      s.unlock();
      s.select();
      s.rotate();
      s.release();
      s.impact(150, 4);
      s.splash(5);
      s.creak();
      s.alarm();
      s.tick(false);
      s.tick(true);
      s.overboard();
      s.win(3);
      s.lose();
      s.waveWarning();
      s.waveHit(0.24);
      s.shatter();
      s.anchor();
      s.nearMiss();
    }).not.toThrow();
  });

  it('creates the audio context only from unlock(), never from resume()', () => {
    let created = 0;
    const s = new Sound(() => {
      created++;
      return null;
    }, null);
    // A tab coming back into view is not a user gesture: no context may start.
    s.resume();
    s.suspend();
    s.resume();
    expect(created).toBe(0);
    s.unlock();
    expect(created).toBe(1);
  });

  it('keeps the mute choice across page loads when storage works', () => {
    const data = new Map<string, string>();
    const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const first = new Sound(() => null, store);
    expect(first.muted).toBe(false);
    first.setMuted(true);
    expect(new Sound(() => null, store).muted).toBe(true);
  });
});
