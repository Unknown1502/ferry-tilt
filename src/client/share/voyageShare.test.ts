import { describe, expect, it } from 'vitest';
import { voyageShareText } from './voyageShare';

const base = {
  mode: 'daily' as const,
  dateKey: '2026-12-11',
  theme: 'Storm Voyage',
  from: 'Alderquay',
  to: 'Greyhaven',
  success: true,
  delivered: 7,
  total: 7,
  stars: 3 as const,
  score: 905,
  peakTiltDeg: 6.4,
  collisions: 0,
  seconds: 143,
  dockQuality: 0.84,
  objective: 'Keep the tilt under 8 degrees',
  objectiveMet: true,
};

describe('voyageShareText', () => {
  it('reports a delivered voyage as plain text with no links', () => {
    const t = voyageShareText(base);
    expect(t).toContain('FERRY TILT');
    expect(t).toContain('DAILY VOYAGE — 2026-12-11');
    expect(t).toContain('STORM VOYAGE');
    expect(t).toContain('Alderquay → Greyhaven');
    expect(t).toContain('CARGO DELIVERED: 7/7');
    expect(t).toContain('SCORE: 905');
    expect(t).toContain('STARS: 3/3');
    expect(t).toContain('MAXIMUM TILT: 6°');
    expect(t).toContain('COLLISIONS: 0');
    expect(t).toContain('DOCKING: 84%');
    expect(t).toContain('OBJECTIVE: met');
    expect(t).not.toMatch(/https?:/);
  });

  it('floors the docking percentage, so it never reads as a limit it missed', () => {
    expect(voyageShareText({ ...base, dockQuality: 0.847 })).toContain('DOCKING: 84%');
  });

  it('says so honestly when the voyage was lost, and shows no rank', () => {
    const t = voyageShareText({ ...base, success: false, delivered: 4, stars: 0, score: 0, objectiveMet: false });
    expect(t).toContain('CARGO DELIVERED: 4/7');
    expect(t).toContain('OBJECTIVE: missed');
    expect(t).not.toMatch(/rank|#\d|leaderboard/i);
  });

  it('labels practice and unofficial runs so they are never mistaken for the daily', () => {
    expect(voyageShareText({ ...base, mode: 'practice', dateKey: null })).toContain('PRACTICE VOYAGE');
    expect(voyageShareText({ ...base, mode: 'offline' })).toContain('UNOFFICIAL (OFFLINE) VOYAGE');
  });

  it('formats the time as minutes and seconds', () => {
    expect(voyageShareText(base)).toContain('TIME: 2:23');
  });
});

describe("voyageShareText and the Captain's Contract", () => {
  it('reports the contract beside the objective, met or missed', () => {
    expect(voyageShareText({ ...base, contract: { title: 'Steady Hands', met: true } })).toContain('CONTRACT: met (Steady Hands)');
    expect(voyageShareText({ ...base, contract: { title: 'Explorer', met: false } })).toContain('CONTRACT: missed (Explorer)');
  });

  it('says nothing about a contract when the voyage has none, so older shares read the same', () => {
    expect(voyageShareText(base)).not.toContain('CONTRACT');
    expect(voyageShareText({ ...base, contract: null })).not.toContain('CONTRACT');
  });
});
