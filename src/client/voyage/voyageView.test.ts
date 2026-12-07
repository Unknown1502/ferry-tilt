import { describe, expect, it } from 'vitest';
import { dockView, ghostLine, hudWarning, resultView, sheetView } from './voyageView';
import { PRACTICE_VOYAGES, getDailyVoyage, hazardMarkers } from '../../shared/game/voyageDaily';
import { DOCK } from '../../shared/sim/voyage';
import type { RunMeasurements } from '../../shared/game/rules';
import { scoreVoyage } from '../../shared/game/voyageScoring';

const storm = getDailyVoyage('2026-12-11');
const markers = hazardMarkers(storm.world);

describe('hudWarning', () => {
  it('says nothing on open water', () => {
    expect(hudWarning(markers, 0, null)).toBeNull();
  });

  it('warns before the storm, says when she is in it, and stops after it', () => {
    const m = markers.find((h) => h.kind === 'storm');
    expect(m).toBeDefined();
    if (!m) return;
    expect(hudWarning(markers, m.from - 20, null)).toMatch(/storm ahead/i);
    expect(hudWarning(markers, (m.from + m.to) / 2, null)).toMatch(/in the storm/i);
    expect(hudWarning(markers, m.to + 5, null)).toBeNull();
  });

  it('names each kind of hazard, and the nearest one wins', () => {
    const trial = hazardMarkers(getDailyVoyage('2026-12-13').world);
    const seen = new Set<string>();
    for (const h of trial) seen.add(hudWarning(trial, h.from - 10, null) ?? '');
    expect([...seen].some((t) => /rocks/i.test(t))).toBe(true);
    expect([...seen].some((t) => /bridge/i.test(t))).toBe(true);
    expect([...seen].some((t) => /narrow/i.test(t))).toBe(true);
  });

  it('warns of the berth on the way in, and leaves it to the docking panel once that shows', () => {
    expect(hudWarning([], 0, { toGo: 35 })).toMatch(/berth ahead: 35 m/i);
    expect(hudWarning([], 0, { toGo: 15 })).toBeNull();
    expect(dockView({ toGo: 15, v: 0, headingErrorDeg: 0, speed: 1, hold: 0, aligned: false, docked: false, quality: 0 })).not.toBeNull();
  });
});

describe('dockView', () => {
  const base = { toGo: 0.2, v: 0.1, headingErrorDeg: 2, speed: 0.3, hold: 0.4, aligned: true, docked: false, quality: 0 };

  it('is hidden far from the quay and shows the three checks near it', () => {
    expect(dockView({ ...base, toGo: 40 })).toBeNull();
    const d = dockView(base);
    expect(d).toMatchObject({ speedOk: true, headingOk: true, positionOk: true, aligned: true, fraction: 0.4 });
  });

  it('marks what is still wrong against the published tolerances', () => {
    expect(dockView({ ...base, speed: DOCK.maxSpeed + 0.1 })?.speedOk).toBe(false);
    expect(dockView({ ...base, headingErrorDeg: DOCK.tolHeadingDeg + 1 })?.headingOk).toBe(false);
    expect(dockView({ ...base, v: DOCK.tolV + 0.2 })?.positionOk).toBe(false);
    expect(dockView({ ...base, toGo: 10 })?.positionOk).toBe(false);
  });
});

const run = (patch: Partial<RunMeasurements> = {}): RunMeasurements => ({
  success: true,
  reason: null,
  totalCount: 7,
  droppedCount: 7,
  loadedCount: 7,
  lostCount: 0,
  peakTiltDeg: 5,
  peakHoldTiltDeg: 0,
  rmsHoldTiltDeg: 0,
  finalTiltDeg: 1,
  holdSeconds: 0,
  steps: 9000,
  nearMisses: 0,
  anchorStep: null,
  drops: [],
  voyage: {
    docked: true,
    dockQuality: 0.8,
    hullPercent: 90,
    collisions: 1,
    peakSailTiltDeg: 6.4,
    rmsSailTiltDeg: 2,
    distance: 300,
    sailSteps: 60 * 143,
    departStep: 10,
    helm: [],
  },
  ...patch,
});

describe('resultView', () => {
  it('tells a delivery with every number the player earned, the objective and the best', () => {
    const m = run();
    const score = scoreVoyage(m, true);
    const v = resultView({ m, score, objective: { label: 'Keep the tilt under 8 degrees', met: true }, stamp: 'Daily voyage', newBest: true, best: 'Best 900', lostItem: null, shareText: 'x', canShare: true });
    expect(v.won).toBe(true);
    expect(v.title).toMatch(/delivered/i);
    expect(v.lines.map((l) => l.label)).toEqual(expect.arrayContaining(['Cargo delivered', 'Hull', 'Highest tilt', 'Collisions', 'Docking', 'Time', 'Score']));
    expect(v.lines.find((l) => l.label === 'Time')?.value).toBe('2:23');
    expect(v.lines.find((l) => l.label === 'Score')).toMatchObject({ value: String(score.score), total: true });
    expect(v.newBest).toBe(true);
  });

  it('shows a docking quality of 84.7% as 84%, never rounding up to a percentage a limit of 85% would call met', () => {
    const base = run();
    if (!base.voyage) throw new Error('fixture has no voyage measurements');
    const m = run({ voyage: { ...base.voyage, dockQuality: 0.847 } });
    const v = resultView({ m, score: scoreVoyage(m, true), objective: { label: 'x', met: true }, stamp: 's', newBest: false, best: 'b', lostItem: null, shareText: 'x', canShare: true });
    expect(v.lines.find((l) => l.label === 'Docking')?.value).toBe('84%');
  });

  it('explains each way of losing, honestly, with a score of 0', () => {
    for (const [reason, word] of [
      ['overboard', /overboard/i],
      ['capsized', /capsized/i],
      ['wrecked', /hull/i],
      ['timeout', /time|never/i],
      ['broken', /vase|broke/i],
    ] as const) {
      const m = run({ success: false, reason, loadedCount: 7, lostCount: 1 });
      const v = resultView({ m, score: scoreVoyage(m, false), objective: { label: 'x', met: false }, stamp: 's', newBest: false, best: 'b', lostItem: null, shareText: 'x', canShare: true });
      expect(v.won).toBe(false);
      expect(`${v.title} ${v.sub}`).toMatch(word);
      expect(v.stars).toBe(0);
    }
  });

  it('calls a void run void and lets nothing be shared', () => {
    const m = run({ success: false, reason: 'invalid' });
    const v = resultView({ m, score: scoreVoyage(m, false), objective: { label: 'x', met: false }, stamp: 's', newBest: false, best: 'b', lostItem: null, shareText: 'x', canShare: false });
    expect(v.title).toMatch(/void/i);
    expect(v.canShare).toBe(false);
  });
});

describe('sheetView', () => {
  it('describes the day: ports, hazards, objective and best, with the daily buttons', () => {
    const v = sheetView({
      voyage: storm,
      kind: 'daily',
      date: 'Day 11 · 11 Dec 2026',
      best: 'Not played',
      yesterday: null,
      journal: null,
      note: null,
    });
    expect(v.title).toBe('Storm Voyage');
    expect(v.route).toBe(`${storm.ports.from} → ${storm.ports.to}`);
    expect(v.hazards).toContain('Storm');
    expect(v.primary).toBe("Play today's voyage");
    expect(v.actions.map((a) => a.id)).toEqual(['practice', 'classic', 'journal']);
  });

  it('is a briefing with a back button for a practice voyage', () => {
    const v = sheetView({ voyage: storm, kind: 'practice', date: null, best: 'b', yesterday: null, journal: null, note: null });
    expect(v.primary).toBe('Start loading');
    expect(v.actions.map((a) => a.id)).toEqual(['back']);
  });
});

describe('the ghost in the result and the briefing', () => {
  const won = (ghost: { againstSteps: number | null; saved: boolean; steps: number } | null) => {
    const m = run();
    return resultView({ m, score: scoreVoyage(m, true), objective: { label: 'x', met: true }, stamp: 's', newBest: false, best: 'b', lostItem: null, shareText: 'x', canShare: true, ghost });
  };

  it('says a first delivery saved the first ghost, and when it could not be kept', () => {
    expect(ghostLine({ againstSteps: null, saved: true, steps: 3600 })).toEqual({ label: 'Personal best', value: 'Your first one is saved' });
    expect(ghostLine({ againstSteps: null, saved: false, steps: 3600 }).value).toMatch(/not saved on this device/i);
  });

  it('compares a run with the ghost it raced, in whole seconds, and marks a new ghost', () => {
    expect(ghostLine({ againstSteps: 3600, saved: true, steps: 3480 })).toEqual({ label: 'Vs personal best', value: '2 s faster · higher score, new ghost' });
    expect(ghostLine({ againstSteps: 3600, saved: false, steps: 3720 }).value).toBe('2 s slower');
    expect(ghostLine({ againstSteps: 3600, saved: false, steps: 3600 }).value).toBe('the same time');
    // 89.53 s against 89.47 s is a fraction of a second apart: rounding each time first would show a whole second.
    expect(ghostLine({ againstSteps: 5368, saved: false, steps: 5372 }).value).toBe('the same time');
  });

  it('puts the ghost line before the score, only for a delivery that has one', () => {
    const labels = won({ againstSteps: 3600, saved: true, steps: 3480 }).lines.map((l) => l.label);
    expect(labels.indexOf('Vs personal best')).toBeGreaterThan(-1);
    expect(labels.indexOf('Vs personal best')).toBeLessThan(labels.indexOf('Score'));
    expect(won(null).lines.map((l) => l.label)).not.toContain('Vs personal best');
    const m = run({ success: false, reason: 'overboard' });
    const lost = resultView({ m, score: scoreVoyage(m, false), objective: { label: 'x', met: false }, stamp: 's', newBest: false, best: 'b', lostItem: null, shareText: 'x', canShare: true, ghost: { againstSteps: null, saved: true, steps: 1 } });
    expect(lost.lines.map((l) => l.label)).not.toContain('Personal best');
  });

  it('carries the ghost sentence onto the briefing, or nothing', () => {
    const base = { voyage: storm, kind: 'daily' as const, date: null, best: 'b', yesterday: null, journal: null, note: null };
    expect(sheetView(base).ghost).toBeNull();
    expect(sheetView({ ...base, ghost: 'Ghost on' }).ghost).toBe('Ghost on');
  });
});

describe("the Captain's Contract in the briefing and the result", () => {
  const withContract = (met: boolean, success = true) => {
    const m = run({ success, reason: success ? null : 'overboard' });
    return resultView({
      m,
      score: scoreVoyage(m, true),
      objective: { label: 'x', met: true },
      stamp: 's',
      newBest: false,
      best: 'b',
      lostItem: null,
      shareText: 'x',
      canShare: true,
      contract: { title: 'Steady Hands', label: 'Keep the tilt under 8 degrees', met },
    });
  };

  it('is kept apart from the voyage result and never touches the score', () => {
    const met = withContract(true);
    const missed = withContract(false);
    expect(met.contract).toEqual({ title: 'Steady Hands', label: 'Keep the tilt under 8 degrees', met: true });
    expect(missed.contract?.met).toBe(false);
    // The score lines are identical whether the contract was met or not.
    expect(met.lines).toEqual(missed.lines);
    expect(met.objective).toEqual(missed.objective);
  });

  it('shows no contract result for a lost run, or when the voyage has none', () => {
    expect(withContract(true, false).contract).toBeNull();
    const m = run();
    const v = resultView({ m, score: scoreVoyage(m, true), objective: { label: 'x', met: true }, stamp: 's', newBest: false, best: 'b', lostItem: null, shareText: 'x', canShare: true });
    expect(v.contract).toBeNull();
  });

  it('shows the day contract and its buoy on the briefing, and none for practice', () => {
    const day = Array.from({ length: 30 }, (_, i) => getDailyVoyage(new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10))).find((v) => v.contract?.marker);
    expect(day).toBeDefined();
    if (!day) return;
    const v = sheetView({ voyage: day, kind: 'daily', date: null, best: 'b', yesterday: null, journal: null, note: null });
    expect(v.contract).toMatchObject({ title: 'Explorer', label: 'Sail past the contract buoy' });
    expect(v.contract?.marker).not.toBeNull();
    const practice = PRACTICE_VOYAGES[0];
    expect(practice).toBeDefined();
    if (practice) expect(sheetView({ voyage: practice, kind: 'practice', date: null, best: 'b', yesterday: null, journal: null, note: null }).contract).toBeNull();
  });
});
