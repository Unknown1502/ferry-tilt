import type { LossReason, RunMeasurements } from '../../shared/game/rules';
import { dockPercent, type VoyageScore } from '../../shared/game/voyageScoring';
import { hazardLabels, type HazardMarker, type PlayableVoyage } from '../../shared/game/voyageDaily';
import type { CargoId } from '../../shared/game/cargo';
import { getCargoDef } from '../../shared/game/cargo';
import { DOCK } from '../../shared/sim/voyage';
import type { VoyageStatus } from '../../shared/sim/ferrySim';
import type { DockView, ResultView, SheetView } from './voyageUi';

/** How far ahead a hazard is announced, m. */
export const WARN_AHEAD = 45;
/** The docking panel appears this far from the stop point, m. */
export const DOCK_PANEL_AT = 22;

const AHEAD: Record<HazardMarker['kind'], string> = {
  storm: 'Storm ahead: slow down',
  current: 'Crosscurrent ahead: steer into it',
  bridge: 'Narrow bridge ahead: line up',
  rocks: 'Rocks ahead',
  narrows: 'Narrow channel ahead',
};
const INSIDE: Record<HazardMarker['kind'], string> = {
  storm: 'In the storm: ease off',
  current: 'Crosscurrent: steer into it',
  bridge: 'Under the bridge',
  rocks: 'Rocky water',
  narrows: 'In the narrows',
};

/**
 * The one line the warning strip shows: what she is in, else what is nearest
 * ahead, else how far the berth is. Null on clear water.
 */
export const hudWarning = (markers: readonly HazardMarker[], s: number, dock: { toGo: number } | null): string | null => {
  const inside = markers.find((h) => s >= h.from && s <= h.to);
  if (inside) return INSIDE[inside.kind];
  const next = markers.find((h) => h.from > s && h.from - s <= WARN_AHEAD);
  if (next) return AHEAD[next.kind];
  if (dock && dock.toGo > DOCK_PANEL_AT && dock.toGo <= 40) return `Berth ahead: ${Math.round(dock.toGo)} m`;
  return null;
};

/** The docking panel's state, or null while she is far from the quay. */
export const dockView = (d: VoyageStatus['dock']): DockView | null => {
  if (d.toGo > DOCK_PANEL_AT) return null;
  return {
    toGo: d.toGo,
    speedOk: d.speed <= DOCK.maxSpeed,
    headingOk: d.headingErrorDeg <= DOCK.tolHeadingDeg,
    positionOk: Math.abs(d.toGo) <= DOCK.tolU && Math.abs(d.v) <= DOCK.tolV,
    fraction: d.hold,
    aligned: d.aligned,
  };
};

const clock = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const LOSS: Record<LossReason, { title: string; sub: string; tip: string }> = {
  overboard: {
    title: 'Cargo overboard',
    sub: 'Something went over the side before she reached the quay.',
    tip: 'Heavy cargo low and central rides best. Ease off the helm in a turn: hard steering heels her.',
  },
  capsized: {
    title: 'Capsized',
    sub: 'She heeled over and did not come back.',
    tip: 'Turn gently at speed, and slow down in the storm. Brake before a tight bend.',
  },
  broken: {
    title: 'The vase broke',
    sub: 'The fragile item was smashed.',
    tip: 'Load the vase last and keep heavy items clear of it. Rough steering can slide cargo into it.',
  },
  wrecked: {
    title: 'Hull wrecked',
    sub: 'Too many hard knocks: the hull gave way.',
    tip: 'Lines through rocks cost the hull. Brake early, and aim between the rocks and the bank.',
  },
  timeout: {
    title: 'Never reached the quay',
    sub: 'Time ran out before she berthed.',
    tip: 'Do not brake for long. She needs to keep moving to steer.',
  },
  invalid: {
    title: 'Void run',
    sub: 'The simulation faulted, so this run does not count. Try again.',
    tip: '',
  },
};

export type ResultInput = {
  m: RunMeasurements;
  score: VoyageScore;
  objective: { label: string; met: boolean };
  stamp: string;
  newBest: boolean;
  best: string;
  lostItem: CargoId | null;
  shareText: string;
  canShare: boolean;
  /** How this run compared with the saved best run (a counted delivery only). */
  ghost?: { againstSteps: number | null; saved: boolean; steps: number } | null;
  /** The Captain's Contract and whether this run met it (null where the voyage has none). */
  contract?: { title: string; label: string; met: boolean } | null;
};

/** What the result says about the ghost: the run it was set against, and whether this run is now the ghost. */
export const ghostLine = (g: { againstSteps: number | null; saved: boolean; steps: number }): { label: string; value: string } => {
  if (g.againstSteps === null) return { label: 'Personal best', value: g.saved ? 'Your first one is saved' : 'Not saved on this device' };
  // The difference of the exact times, rounded once (rounding each time first could show a second that is not there).
  const diff = Math.round((g.steps - g.againstSteps) / 60);
  const pace = diff === 0 ? 'the same time' : `${Math.abs(diff)} s ${diff < 0 ? 'faster' : 'slower'}`;
  return { label: 'Vs personal best', value: `${pace}${g.saved ? ' · higher score, new ghost' : ''}` };
};

export const resultView = (i: ResultInput): ResultView => {
  const { m, score } = i;
  const v = m.voyage;
  const won = m.success && v !== undefined;
  const lines: Array<{ label: string; value: string; total?: boolean }> = [
    { label: 'Cargo delivered', value: `${m.success ? m.totalCount : Math.max(0, m.loadedCount - m.lostCount)}/${m.totalCount}` },
    { label: 'Hull', value: `${Math.round(v?.hullPercent ?? 100)}%` },
    { label: 'Highest tilt', value: `${(v?.peakSailTiltDeg ?? m.peakTiltDeg).toFixed(1)}°` },
    { label: 'Collisions', value: String(v?.collisions ?? 0) },
    { label: 'Docking', value: won && v ? `${dockPercent(v.dockQuality)}%` : '–' },
    { label: 'Time', value: clock(((v?.sailSteps ?? 0) / 60) | 0) },
  ];
  if (won) {
    const p = score.parts;
    lines.push(
      { label: 'Cargo + hull points', value: `${p.cargo + p.hull}` },
      { label: 'Stability points', value: `${p.stability}` },
      { label: 'Docking points', value: `${p.docking}` },
      { label: 'Objective points', value: `${p.objective}` }
    );
  }
  if (won && i.ghost) lines.push(ghostLine(i.ghost));
  lines.push({ label: 'Score', value: String(score.score), total: true });
  const loss = m.reason ? LOSS[m.reason] : LOSS.overboard;
  const overboard = m.reason === 'overboard' && i.lostItem ? `${getCargoDef(i.lostItem).name} went over the side.` : loss.sub;
  const weakest = won && v ? weakestPart(score) : '';
  return {
    stamp: i.stamp,
    stars: score.stars,
    won,
    title: won ? 'Delivered' : loss.title,
    sub: won ? `She berthed with every item aboard.` : overboard,
    newBest: i.newBest && won,
    lines,
    objective: i.objective,
    contract: won && i.contract ? i.contract : null,
    tip: won ? weakest : loss.tip,
    best: i.best,
    shareText: i.shareText,
    canShare: i.canShare && m.reason !== 'invalid',
  };
};

const weakestPart = (score: VoyageScore): string => {
  const p = score.parts;
  const loss: Array<[number, string]> = [
    [100 - p.hull, 'Rocks and banks cost hull points. A wider line is worth the extra seconds.'],
    [250 - p.stability, 'Stability is the biggest prize: steer in gentle arcs and slow for storms.'],
    [150 - p.docking, 'Berth slowly and straight: the docking panel shows what is still off.'],
    [100 - p.objective, "Today's objective is worth 100 points. Read it on the home card."],
  ];
  loss.sort((a, b) => b[0] - a[0]);
  return (loss[0]?.[0] ?? 0) > 0 ? (loss[0]?.[1] ?? '') : 'A perfect voyage. Can you do it again?';
};

export type SheetInput = {
  voyage: PlayableVoyage;
  kind: 'daily' | 'practice' | 'offline';
  date: string | null;
  best: string;
  yesterday: string | null;
  journal: string | null;
  note: string | null;
  /** What to say about the personal-best ghost (null where no ghost applies). */
  ghost?: string | null;
};

export const sheetView = (i: SheetInput): SheetView => ({
  stamp: i.kind === 'daily' ? 'Daily voyage' : i.kind === 'offline' ? 'Offline voyage' : 'Practice voyage',
  stampKind: i.kind,
  date: i.date,
  title: i.voyage.name,
  route: `${i.voyage.ports.from} → ${i.voyage.ports.to}`,
  mission: i.voyage.mission,
  world: i.voyage.world,
  hazards: hazardLabels(i.voyage.world),
  difficulty: i.voyage.difficulty.label,
  cargoIds: i.voyage.cargoIds,
  objective: i.voyage.objective.label,
  best: i.best,
  yesterday: i.yesterday,
  journal: i.journal,
  note: i.note,
  ghost: i.ghost ?? null,
  contract: i.voyage.contract ? { title: i.voyage.contract.title, label: i.voyage.contract.label, marker: i.voyage.contract.marker } : null,
  primary: i.kind === 'practice' ? 'Start loading' : i.kind === 'offline' ? 'Play offline voyage' : "Play today's voyage",
  actions:
    i.kind === 'practice'
      ? [{ id: 'back', label: 'Back' }]
      : [
          { id: 'practice', label: 'Practice mode' },
          { id: 'classic', label: 'Classic challenge' },
          { id: 'journal', label: 'Voyage journal' },
        ],
});
