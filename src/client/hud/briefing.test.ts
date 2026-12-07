import { describe, expect, it } from 'vitest';
import { anchorBrief, cargoSummary, initNote, seaBrief, slideAngleDeg, starsText, statusText, traitWarnings, voyageNote } from './briefing';
import { getDailyChallenge } from '../../shared/game/daily';
import { ANCHOR, WAVE_WARNING_SECONDS } from '../../shared/sim/environment';

describe('seaBrief', () => {
  it('names calm water plainly', () => {
    expect(seaBrief({ kind: 'calm' })).toMatchObject({ chip: 'Calm', title: 'Calm water' });
  });

  it('gives the current its strength, the way she leans and the side that levels her', () => {
    const toward = seaBrief({ kind: 'current', heading: Math.PI / 2, force: 350 });
    expect(toward.title).toContain('350 N');
    // Water flowing toward the camera heels the deck down on the far side; weight near levels her.
    expect(toward.detail).toContain('away from you');
    expect(toward.detail).toContain('near side');
    const away = seaBrief({ kind: 'current', heading: -Math.PI / 2, force: 250 });
    expect(away.detail).toContain('toward you');
    expect(away.detail).toContain('far side');
  });

  it('gives waves their height, their beat, the first crest and the warning time', () => {
    const b = seaBrief({ kind: 'waves', heading: Math.PI / 2, height: 0.2, period: 12, firstAt: 9 });
    expect(b.title).toContain('20 cm');
    expect(b.detail).toContain('every 12 s');
    expect(b.detail).toContain('9 s');
    expect(b.detail).toContain(`${WAVE_WARNING_SECONDS} s`);
  });

  it('gives a wet deck the measured angle at which a crate starts to slide', () => {
    expect(seaBrief({ kind: 'slippery', deckFriction: 0.0012 }).detail).toContain('15°');
    expect(slideAngleDeg(0.0018)).toBeCloseTo(21.4, 1);
    expect(slideAngleDeg(0.0008)).toBeCloseTo(10.8, 1);
    // Between and beyond the measured points it stays monotonic.
    expect(slideAngleDeg(0.0015)).toBeGreaterThan(15);
    expect(slideAngleDeg(0.0015)).toBeLessThan(21.4);
    expect(slideAngleDeg(0.0005)).toBeLessThan(10.8);
  });
});

describe('cargo briefing', () => {
  it('counts the items and names each special one with its trait', () => {
    const text = cargoSummary(['keg', 'vase', 'crate', 'chest', 'duck', 'plank', 'watermelon']);
    expect(text).toMatch(/^7 items, \d+ kg\./);
    expect(text).toContain('Rolling Barrel (rolls)');
    expect(text).toContain('Fragile Vase (fragile)');
  });

  it('says when a day has only classic cargo', () => {
    expect(cargoSummary(['crate', 'chest', 'duck', 'plank', 'watermelon', 'barrel', 'safe'])).toContain('No special cargo');
  });

  it('warns about every special item before it is placed, fragile first', () => {
    const w = traitWarnings(['tall', 'crate', 'vase']);
    expect(w[0]).toMatch(/^Fragile Vase: Breaks/);
    expect(w[1]).toMatch(/^Tall Container: /);
    expect(traitWarnings(['crate', 'duck'])).toEqual([]);
  });

  it('explains the anchor, including what it cannot do', () => {
    expect(anchorBrief).toContain(`${ANCHOR.seconds} s`);
    expect(anchorBrief).toMatch(/once per run/i);
    expect(anchorBrief).toMatch(/won.t right/i);
  });
});

describe('status and stars', () => {
  it('describes where the player stands today', () => {
    expect(statusText({ attempts: 0, wins: 0, bestScore: 0, bestStars: 0 })).toBe('New today: not played yet.');
    expect(statusText({ attempts: 2, wins: 0, bestScore: 0, bestStars: 0 })).toBe('In progress: 2 tries, not delivered yet.');
    expect(statusText({ attempts: 1, wins: 0, bestScore: 0, bestStars: 0 })).toBe('In progress: 1 try, not delivered yet.');
    expect(statusText({ attempts: 3, wins: 1, bestScore: 812, bestStars: 2 })).toBe('Completed: best 812 ★★☆ in 3 tries.');
  });

  it('fills as many stars as earned', () => {
    expect(starsText(0)).toBe('☆☆☆');
    expect(starsText(3)).toBe('★★★');
  });
});

describe('initNote', () => {
  const challenge = getDailyChallenge('2026-12-04');
  it('says nothing when the server set the day', () => {
    expect(initNote({ source: 'server', challenge, voyageOfficial: true })).toBeNull();
  });

  it('labels a day from the device clock as offline practice that does not count', () => {
    const note = initNote({ source: 'device-clock', failure: 'timeout', challenge }) ?? '';
    expect(note).toMatch(/offline practice/i);
    expect(note).toContain('2026-12-04');
    expect(note).toMatch(/won.t count/i);
  });

  it('tells an out-of-date client to reload for the official challenge', () => {
    const note = initNote({ source: 'device-clock', failure: 'version', challenge }) ?? '';
    expect(note).toMatch(/reload/i);
    expect(note).toMatch(/offline practice/i);
  });
});

describe('voyageNote', () => {
  const challenge = getDailyChallenge('2026-12-04');
  it('says nothing when the server confirmed the voyage', () => {
    expect(voyageNote({ source: 'server', challenge, voyageOfficial: true })).toBeNull();
  });

  it('says the voyage does not count when the server did not confirm it, and that the classic challenge is unaffected', () => {
    const note = voyageNote({ source: 'server', challenge, voyageOfficial: false }) ?? '';
    expect(note).toMatch(/offline voyage/i);
    expect(note).toMatch(/won.t count/i);
    expect(note).toMatch(/classic challenge is not affected/i);
  });

  it('uses the device-clock explanation when there is no server day at all', () => {
    expect(voyageNote({ source: 'device-clock', failure: 'network', challenge })).toBe(
      initNote({ source: 'device-clock', failure: 'network', challenge })
    );
  });
});
