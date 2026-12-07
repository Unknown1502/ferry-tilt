import { describe, expect, it } from 'vitest';
import {
  ARCHETYPES,
  PRACTICE_VOYAGES,
  SEGMENT_CATALOG,
  VOYAGE_VERSION,
  WEEK_RHYTHM,
  compatible,
  evaluateObjective,
  getDailyVoyage,
  getPracticeVoyage,
  hazardMarkers,
  hazardLabels,
  riverFingerprint,
  solveRoute,
  validateVoyage,
  voyageIdFor,
  type DailyVoyage,
  type RiverContent,
} from './voyageDaily';
import { dayNumber, fitsLimits } from './daily';
import type { VoyageMeasurements } from './rules';
import { RULES } from '../sim/config';
import { FERRY_RADIUS, MIN_HALF_WIDTH, buildRoute, projectToRoute, type VoyageSimConfig } from '../sim/voyage';

const dayKey = (offset: number): string => {
  const d = new Date(Date.UTC(2026, 11, 1 + offset));
  return d.toISOString().slice(0, 10);
};
const riverContent = (v: DailyVoyage): RiverContent => ({
  seed: v.seed,
  fallback: v.fallback,
  ports: v.ports,
  cargoIds: v.cargoIds,
  objective: v.objective,
  contract: v.contract,
  segments: v.segments,
  obstacles: v.world.obstacles,
  currents: v.world.currents,
  storms: v.world.storms,
  voyagePhysicsVersion: v.voyagePhysicsVersion,
  physicsVersion: v.physicsVersion,
  scoringVersion: v.scoringVersion,
});
const DAYS = Array.from({ length: 120 }, (_, i) => dayKey(i));
const need = <T>(v: T | null | undefined): T => {
  if (v === null || v === undefined) throw new Error('missing');
  return v;
};

describe('the daily voyage is a pure function of the UTC date', () => {
  it('gives every player the same voyage, field for field, for the same date', () => {
    expect(getDailyVoyage('2026-12-04')).toEqual(getDailyVoyage('2026-12-04'));
  });

  it('versions its id and numbers the day from the epoch', () => {
    const v = getDailyVoyage('2026-12-04');
    expect(v.id).toBe(voyageIdFor('2026-12-04'));
    expect(v.id).toMatch(new RegExp(`^fv${VOYAGE_VERSION}-2026-12-04-[0-9a-f]{8}$`));
    expect(v.dayNumber).toBe(dayNumber('2026-12-04'));
    expect(v.dateKey).toBe('2026-12-04');
  });

  it('names the river, not just the day: the id changes with anything that changes what is sailed', () => {
    // Sunday's river has obstacles and a storm (no crosscurrent), so Wednesday's, which has currents, is checked too.
    const v = getDailyVoyage('2026-12-06');
    expect(v.theme).toBe("Captain's Trial");
    expect(v.world.obstacles.length).toBeGreaterThan(1);
    expect(v.world.storms.length).toBeGreaterThan(0);
    const base = riverContent(v);
    const id = riverFingerprint(base);
    expect(v.id.endsWith(`-${id}`)).toBe(true);
    expect(riverFingerprint({ ...base })).toBe(id);
    const changed: Record<string, RiverContent> = {
      fallback: { ...base, fallback: !base.fallback },
      seed: { ...base, seed: base.seed + 1 },
      physics: { ...base, physicsVersion: `${base.physicsVersion}x` },
      voyagePhysics: { ...base, voyagePhysicsVersion: `${base.voyagePhysicsVersion}x` },
      scoring: { ...base, scoringVersion: `${base.scoringVersion}x` },
      cargo: { ...base, cargoIds: [...base.cargoIds].reverse() },
      ports: { ...base, ports: { from: base.ports.to, to: base.ports.from } },
      objective: { ...base, objective: { ...base.objective, id: `${base.objective.id}x` } },
      contract: { ...base, contract: null },
      segment: { ...base, segments: base.segments.map((g, i) => (i === 0 ? { ...g, length: g.length + 1 } : g)) },
      obstacle: { ...base, obstacles: base.obstacles.slice(1) },
      storm: { ...base, storms: [] },
    };
    for (const [what, content] of Object.entries(changed)) {
      expect(riverFingerprint(content), what).not.toBe(id);
    }
    const crosswind = riverContent(getDailyVoyage('2026-12-02'));
    expect(crosswind.currents.length).toBeGreaterThan(0);
    expect(riverFingerprint({ ...crosswind, currents: [] })).not.toBe(riverFingerprint(crosswind));
  });

  describe('gameplay identity versus display wording', () => {
    // Thursday 2026-12-10 has a limit-based contract; Monday-Sunday explorer days are found by search.
    const limitDay = DAYS.map((d) => getDailyVoyage(d)).find((v) => v.contract?.goal?.max !== undefined);
    const explorerDay = DAYS.map((d) => getDailyVoyage(d)).find((v) => v.contract?.marker);

    it('does not change when only the wording of the objective or the contract changes', () => {
      for (const v of [limitDay, explorerDay]) {
        if (!v?.contract) throw new Error('fixture day missing');
        const base = riverContent(v);
        const id = riverFingerprint(base);
        const reworded: RiverContent = {
          ...base,
          objective: { ...base.objective, label: 'Une phrase différente — texte traduit' },
          contract: { ...v.contract, title: 'Capitaine Propre', label: 'Atteindre le quai sans collision' },
        };
        expect(riverFingerprint(reworded), v.dateKey).toBe(id);
      }
    });

    it('changes when a contract rule changes: its kind, its limit, its measured quantity or its buoy', () => {
      if (!limitDay?.contract?.goal || !explorerDay?.contract?.marker) throw new Error('fixture day missing');
      const lim = riverContent(limitDay);
      const goal = limitDay.contract.goal;
      const limId = riverFingerprint(lim);
      const withGoal = (g: typeof goal): RiverContent => ({ ...lim, contract: { ...need(limitDay.contract), goal: g } });
      expect(riverFingerprint(withGoal({ ...goal, max: (goal.max ?? 0) + 1 }))).not.toBe(limId);
      expect(riverFingerprint(withGoal({ ...goal, metric: goal.metric === 'collisions' ? 'dockQuality' : 'collisions' }))).not.toBe(limId);
      expect(riverFingerprint({ ...lim, contract: { ...need(limitDay.contract), id: 'explorer' } })).not.toBe(limId);

      const exp = riverContent(explorerDay);
      const marker = explorerDay.contract.marker;
      const expId = riverFingerprint(exp);
      const withMarker = (m: typeof marker): RiverContent => ({ ...exp, contract: { ...need(explorerDay.contract), marker: m } });
      expect(riverFingerprint(withMarker({ ...marker, x: marker.x + 1 }))).not.toBe(expId);
      expect(riverFingerprint(withMarker({ ...marker, radius: marker.radius + 1 }))).not.toBe(expId);
    });

    it('changes when an objective rule changes (its id, measured quantity or limit)', () => {
      const base = riverContent(getDailyVoyage('2026-12-06'));
      const id = riverFingerprint(base);
      const o = base.objective;
      const limit = o.max !== undefined ? { max: o.max + 1 } : { min: (o.min ?? 0) + 1 };
      expect(riverFingerprint({ ...base, objective: { id: o.id, label: o.label, metric: o.metric, ...limit } })).not.toBe(id);
      expect(riverFingerprint({ ...base, objective: { ...o, metric: o.metric === 'collisions' ? 'dockQuality' : 'collisions' } })).not.toBe(id);
    });

    it('keeps the daily id deterministic: the same date rebuilds the same id', () => {
      for (const d of DAYS.slice(0, 20)) expect(getDailyVoyage(d).id).toBe(voyageIdFor(d));
    });
  });

  it('gives every day of the sweep its own id', () => {
    expect(new Set(DAYS.map((d) => voyageIdFor(d))).size).toBe(DAYS.length);
  });

  it('is blind to differences below a millimetre, so a last digit on another engine cannot split one river in two', () => {
    const base = riverContent(getDailyVoyage('2026-12-04'));
    const nudged = { ...base, segments: base.segments.map((g) => ({ ...g, length: g.length + 1e-9 })) };
    expect(riverFingerprint(nudged)).toBe(riverFingerprint(base));
  });

  it('does not collide with the classic challenge id for the same day', () => {
    expect(getDailyVoyage('2026-12-04').id).not.toBe('ft2-2026-12-04');
  });

  it('makes a different voyage from a different version of the generator', () => {
    expect(voyageIdFor('2026-12-04', 2)).not.toBe(voyageIdFor('2026-12-04', 1));
    expect(getDailyVoyage('2026-12-04', 2).seed).not.toBe(getDailyVoyage('2026-12-04', 1).seed);
  });

  it('rolls over at UTC midnight: the last second of a day and the first of the next differ and never share an id', () => {
    const before = getDailyVoyage('2026-12-31');
    const after = getDailyVoyage('2027-01-01');
    expect(before.id).not.toBe(after.id);
    expect(after.dayNumber).toBe(before.dayNumber + 1);
  });

  it('refuses a date that is not a real calendar day', () => {
    for (const bad of ['2026-13-01', '2026-02-31', 'today', '', '2026-1-1']) {
      expect(() => getDailyVoyage(bad)).toThrow();
    }
  });
});

describe('the weekly rhythm', () => {
  it('maps every weekday to a themed day, and the five archetypes are all used', () => {
    expect(Object.keys(WEEK_RHYTHM)).toHaveLength(7);
    const used = new Set(Object.values(WEEK_RHYTHM).map((d) => d.archetype));
    for (const a of ARCHETYPES) expect(used.has(a)).toBe(true);
  });

  it('uses the weekday of the UTC date: Monday is Cargo Rush, Friday is Storm Voyage', () => {
    // 2026-12-07 is a Monday, 2026-12-11 a Friday.
    expect(getDailyVoyage('2026-12-07').theme).toBe('Cargo Rush');
    expect(getDailyVoyage('2026-12-08').theme).toBe('Narrow Passage');
    expect(getDailyVoyage('2026-12-09').theme).toBe('Crosswind');
    expect(getDailyVoyage('2026-12-10').theme).toBe('Fragile Freight');
    expect(getDailyVoyage('2026-12-11').theme).toBe('Storm Voyage');
    expect(getDailyVoyage('2026-12-12').theme).toBe('Harbour Master');
    expect(getDailyVoyage('2026-12-13').theme).toBe("Captain's Trial");
  });

  it('does not pretend to have a rescue or a multi-stage mission', () => {
    for (const day of Object.values(WEEK_RHYTHM)) {
      expect(day.theme).not.toMatch(/rescue/i);
    }
  });
});

describe('the segment catalog', () => {
  it('has the seven kinds of river, each declaring its shape, ends and sockets', () => {
    const kinds = new Set(Object.values(SEGMENT_CATALOG).map((s) => s.kind));
    for (const k of [
      'harbor',
      'wide-river',
      'curved-passage',
      'narrow-channel',
      'obstacle-section',
      'hazard-section',
      'docking-approach',
    ]) {
      expect([...kinds]).toContain(k);
    }
    for (const [id, s] of Object.entries(SEGMENT_CATALOG)) {
      expect(s.id).toBe(id);
      expect(s.length).toBeGreaterThan(0);
      expect(s.halfWidthStart).toBeGreaterThanOrEqual(MIN_HALF_WIDTH);
      expect(s.halfWidthEnd).toBeGreaterThanOrEqual(MIN_HALF_WIDTH);
      for (const k of s.sockets) {
        expect(k.at).toBeGreaterThan(0);
        expect(k.at).toBeLessThan(1);
        expect(Math.abs(k.lateral)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('joins pieces only where the banks meet, starts at a harbour and ends at a docking approach', () => {
    const c = SEGMENT_CATALOG;
    expect(compatible(c['wide-river']!, c['wide-river']!)).toBe(true);
    expect(compatible(c['wide-river']!, c['narrow-channel']!)).toBe(false);
    expect(compatible(c['narrows']!, c['narrow-channel']!)).toBe(true);
    expect(compatible(c['docking-approach']!, c['wide-river']!)).toBe(false);
    expect(compatible(c['wide-river']!, c['harbor']!)).toBe(false);
  });
});

describe('every generated voyage is a valid, connected, solvable route', () => {
  it('passes validation for 120 consecutive days, and none needed the fallback route', () => {
    const fallbacks: string[] = [];
    for (const key of DAYS) {
      const v = getDailyVoyage(key);
      const check = validateVoyage(v.world, v.segments);
      expect(check.problems, key).toEqual([]);
      if (v.fallback) fallbacks.push(key);
    }
    // The generator is seeded and curated: if it ever needs the fallback, say so.
    expect(fallbacks).toEqual([]);
  });

  it('loads a legal manifest of seven items that fits the deck limits', () => {
    for (const key of DAYS) {
      const v = getDailyVoyage(key);
      expect(v.cargoIds, key).toHaveLength(RULES.cargoCount);
      expect(new Set(v.cargoIds).size, key).toBe(RULES.cargoCount);
      expect(fitsLimits(v.cargoIds), key).toBe(true);
    }
  });

  it('shows a way through: the solver finds a guide path inside the banks and clear of every obstacle', () => {
    for (const key of DAYS.slice(0, 30)) {
      const v = getDailyVoyage(key);
      const solved = solveRoute(v.world);
      expect(solved.solvable, key).toBe(true);
      for (const p of solved.path) {
        const at = { s: p.s, lateral: p.lateral };
        expect(Math.abs(at.lateral) + FERRY_RADIUS).toBeLessThanOrEqual(
          projectToRoute(v.world.route, p.x, p.z).halfWidth + 1e-6
        );
        for (const o of v.world.obstacles) {
          expect(Math.hypot(p.x - o.x, p.z - o.z)).toBeGreaterThanOrEqual(o.radius + FERRY_RADIUS);
        }
      }
    }
  });

  it('puts the same hazards in the same places for everyone: waves, current and storm are fixed by the date', () => {
    const a = getDailyVoyage('2026-12-11');
    const b = getDailyVoyage('2026-12-11');
    expect(a.world.storms).toEqual(b.world.storms);
    expect(a.world.currents).toEqual(b.world.currents);
    expect(a.world.obstacles).toEqual(b.world.obstacles);
  });

  it('puts the storm on Friday, a cross-current on Wednesday, a bridge in the Captain\'s Trial', () => {
    expect(getDailyVoyage('2026-12-11').world.storms.length).toBeGreaterThan(0);
    expect(getDailyVoyage('2026-12-09').world.currents.some((c) => c.mode === 'cross')).toBe(true);
    expect(getDailyVoyage('2026-12-13').world.obstacles.some((o) => o.kind === 'pier')).toBe(true);
    expect(getDailyVoyage('2026-12-07').world.storms).toEqual([]);
  });

  it('gives each voyage an objective, a destination and two ports', () => {
    const v = getDailyVoyage('2026-12-08');
    expect(v.objective.label.length).toBeGreaterThan(3);
    expect(v.ports.from).not.toBe(v.ports.to);
    expect(v.mission.length).toBeGreaterThan(10);
  });
});

describe('validation catches broken routes', () => {
  const base = getDailyVoyage('2026-12-07');

  it('flags an obstacle that blocks the whole river', () => {
    const route = buildRoute([{ id: 'r', length: 120, turn: 0, halfWidthStart: 6, halfWidthEnd: 6 }]);
    const blocked: VoyageSimConfig = {
      route,
      obstacles: [{ kind: 'island', x: 60, z: 0, radius: 6 }],
      currents: [],
      storms: [],
    };
    expect(solveRoute(blocked).solvable).toBe(false);
    const check = validateVoyage(blocked, [{ id: 'r', length: 120, turn: 0, halfWidthStart: 6, halfWidthEnd: 6 }]);
    expect(check.problems.join(' ')).toMatch(/no way through/i);
  });

  it('flags a corridor whose banks do not meet from one piece to the next', () => {
    const segs = [
      { id: 'a', length: 30, turn: 0, halfWidthStart: 9, halfWidthEnd: 9 },
      { id: 'b', length: 30, turn: 0, halfWidthStart: 5, halfWidthEnd: 5 },
    ];
    const cfg: VoyageSimConfig = { route: buildRoute(segs), obstacles: [], currents: [], storms: [] };
    expect(validateVoyage(cfg, segs).problems.join(' ')).toMatch(/banks/i);
  });

  it('flags a bend tighter than the ferry can turn', () => {
    const segs = [
      { id: 'a', length: 30, turn: 0, halfWidthStart: 9, halfWidthEnd: 9 },
      { id: 'b', length: 10, turn: 1.5, halfWidthStart: 9, halfWidthEnd: 9 },
    ];
    const cfg: VoyageSimConfig = { route: buildRoute(segs), obstacles: [], currents: [], storms: [] };
    expect(validateVoyage(cfg, segs).problems.join(' ')).toMatch(/bend/i);
  });

  it('flags an obstacle that sits on the berth or in the harbour mouth', () => {
    const cfg: VoyageSimConfig = { ...base.world, obstacles: [{ kind: 'rock', x: 0, z: 0, radius: 1.5 }] };
    expect(validateVoyage(cfg, base.segments).problems.join(' ')).toMatch(/harbour|berth/i);
  });

  it('accepts the voyage it was given', () => {
    expect(validateVoyage(base.world, base.segments).problems).toEqual([]);
  });
});

describe('objectives', () => {
  const m = (patch: Partial<VoyageMeasurements>): { success: boolean; voyage: VoyageMeasurements } => ({
    success: true,
    voyage: {
      departStep: 10,
      helm: [],
      sailSteps: 9000,
      distance: 300,
      collisions: 0,
      hullPercent: 100,
      docked: true,
      dockQuality: 0.9,
      peakSailTiltDeg: 3,
      rmsSailTiltDeg: 1,
      ...patch,
    },
  });

  it('is met or missed from the run, and never met by a lost run', () => {
    const obj: DailyVoyage['objective'] = { id: 'clean', label: 'No collisions', metric: 'collisions', max: 0 };
    expect(evaluateObjective(obj, m({ collisions: 0 }))).toBe(true);
    expect(evaluateObjective(obj, m({ collisions: 1 }))).toBe(false);
    expect(evaluateObjective(obj, { ...m({}), success: false })).toBe(false);
    const dock: DailyVoyage['objective'] = { id: 'dock', label: 'Dock well', metric: 'dockQuality', min: 0.7 };
    expect(evaluateObjective(dock, m({ dockQuality: 0.71 }))).toBe(true);
    expect(evaluateObjective(dock, m({ dockQuality: 0.4 }))).toBe(false);
  });
});

describe('practice voyages', () => {
  it('offers the three templates, each with its own versioned id, and never a daily id', () => {
    expect(PRACTICE_VOYAGES.map((p) => p.name)).toEqual(['Calm River', 'Rocky Passage', 'Storm Crossing']);
    for (const p of PRACTICE_VOYAGES) {
      expect(p.id).toMatch(/^pv\d+-/);
      expect(p.id).not.toMatch(/^fv/);
      expect(validateVoyage(p.world, p.segments).problems, p.id).toEqual([]);
      expect(solveRoute(p.world).solvable, p.id).toBe(true);
      expect(fitsLimits(p.cargoIds)).toBe(true);
    }
    expect(getPracticeVoyage(PRACTICE_VOYAGES[0]?.id ?? '')).toBe(PRACTICE_VOYAGES[0]);
    expect(getPracticeVoyage('nope')).toBeNull();
  });
});

describe('hazard markers (what the briefing and the warning strip say)', () => {
  it('lists the storm, currents, bridge, rocks and narrows of a river in order along it', () => {
    const trial = getDailyVoyage('2026-12-13');
    const kinds = hazardMarkers(trial.world).map((h) => h.kind);
    expect(kinds).toEqual(expect.arrayContaining(['rocks', 'bridge', 'narrows', 'storm']));
    const froms = hazardMarkers(trial.world).map((h) => h.from);
    expect([...froms].sort((a, b) => a - b)).toEqual(froms);
  });

  it('puts every marker inside the river, and none on a calm river', () => {
    for (const key of ['2026-12-07', '2026-12-09', '2026-12-11']) {
      const v = getDailyVoyage(key);
      for (const h of hazardMarkers(v.world)) {
        expect(h.from).toBeGreaterThanOrEqual(0);
        expect(h.to).toBeLessThanOrEqual(v.world.route.length + 1e-6);
        expect(h.to).toBeGreaterThan(h.from);
      }
    }
    const rush = getDailyVoyage('2026-12-07');
    expect(hazardMarkers(rush.world)).toEqual([]);
    expect(hazardLabels(rush.world)).toEqual(['Open river']);
  });

  it('names the hazards of the day for the home card', () => {
    expect(hazardLabels(getDailyVoyage('2026-12-11').world)).toContain('Storm');
    expect(hazardLabels(getDailyVoyage('2026-12-09').world)).toContain('Crosscurrent');
  });
});
