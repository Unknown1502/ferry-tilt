import type { Stars } from '../../shared/game/scoring';
import { dockPercent } from '../../shared/game/voyageScoring';

/** A finished voyage, as the share text reports it. */
export type VoyageShareInput = {
  mode: 'daily' | 'practice' | 'offline';
  dateKey: string | null;
  theme: string;
  from: string;
  to: string;
  success: boolean;
  delivered: number;
  total: number;
  stars: Stars;
  score: number;
  peakTiltDeg: number;
  collisions: number;
  seconds: number;
  dockQuality: number;
  objective: string;
  objectiveMet: boolean;
  /** The Captain's Contract, when the voyage has one. It is reported beside the objective and never in the score. */
  contract?: { title: string; met: boolean } | null;
};

const starLine = (stars: Stars) => '★'.repeat(stars) + '☆'.repeat(3 - stars);

const header = (i: VoyageShareInput): string => {
  switch (i.mode) {
    case 'daily':
      return `DAILY VOYAGE — ${i.dateKey ?? ''}`;
    case 'offline':
      return `UNOFFICIAL (OFFLINE) VOYAGE — ${i.dateKey ?? ''}`;
    case 'practice':
      return 'PRACTICE VOYAGE';
  }
};

const clock = (seconds: number): string => {
  const s = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Plain text, no links, no rank (there is no global leaderboard) and no emoji
 * beyond the stars, so it pastes cleanly anywhere. Shared through the same
 * routes as the classic result (share.ts shareResult).
 */
export const voyageShareText = (i: VoyageShareInput): string =>
  [
    'FERRY TILT',
    header(i),
    i.theme.toUpperCase(),
    `${i.from} → ${i.to}`,
    '',
    `CARGO DELIVERED: ${i.delivered}/${i.total}`,
    `SCORE: ${Math.round(i.score)}`,
    `STARS: ${i.stars}/3`,
    `MAXIMUM TILT: ${Math.round(i.peakTiltDeg)}°`,
    `COLLISIONS: ${i.collisions}`,
    `DOCKING: ${dockPercent(i.dockQuality)}%`,
    `TIME: ${clock(i.seconds)}`,
    `OBJECTIVE: ${i.objectiveMet ? 'met' : 'missed'} (${i.objective})`,
    ...(i.contract ? [`CONTRACT: ${i.contract.met ? 'met' : 'missed'} (${i.contract.title})`] : []),
    '',
    starLine(i.stars),
  ].join('\n');
