import { STAR_THRESHOLDS } from '../../shared/game/scoring';
import { RULES } from '../../shared/sim/config';

/** The red edge starts at the two-star tilt limit. */
export const UNEASY_DEG = STAR_THRESHOLDS.two;

/**
 * "Danger" starts here. Chosen from measured play, not a formula. On a still,
 * slowly tilting deck the watermelon rolls at 4°, a turned piano tips at 28°
 * and everything else holds past 33°, yet most cargo is lost far lower: over
 * the 60-day tuning runs that lost cargo, the worst tilt in the 2 s before the
 * loss had a median of 11.9° and an upper quartile of 19.2°, and the two
 * tested rail pairs that lost an item peaked at 16–18°. 15° warns before that.
 * `npm run tune` reprints these numbers; see docs/PHYSICS.md, "Day 2 balance
 * review".
 */
export const DANGER_DEG = 15;

export type DangerLevel = 'calm' | 'uneasy' | 'danger' | 'capsizing';
export type Danger = { level: DangerLevel; vignette: number };

/** How alarmed the presentation should be at this tilt. Presentation only: the rules decide losses. */
export const dangerFor = (tiltDeg: number): Danger => {
  if (!Number.isFinite(tiltDeg) || tiltDeg < UNEASY_DEG) return { level: 'calm', vignette: 0 };
  if (tiltDeg > RULES.capsizeTiltDeg) return { level: 'capsizing', vignette: 1 };
  const vignette = Math.min(1, (tiltDeg - UNEASY_DEG) / (RULES.capsizeTiltDeg - UNEASY_DEG));
  return { level: tiltDeg >= DANGER_DEG ? 'danger' : 'uneasy', vignette };
};

type Vec = { x: number; y: number; z: number };

/**
 * Horizontal velocity of an item relative to the deck point it sits on: its
 * own velocity minus the ferry's at that point (v + ω × r). The ferry's
 * centre velocity alone would count cargo riding a fast roll as sliding.
 */
export const slipVelocity = (
  item: { position: Vec; velocity: Vec },
  ferry: { position: Vec; velocity: Vec; angularVelocity: Vec }
): { vx: number; vz: number } => {
  const w = ferry.angularVelocity;
  const rx = item.position.x - ferry.position.x;
  const ry = item.position.y - ferry.position.y;
  const rz = item.position.z - ferry.position.z;
  return {
    vx: item.velocity.x - (ferry.velocity.x + w.y * rz - w.z * ry),
    vz: item.velocity.z - (ferry.velocity.z + w.x * ry - w.y * rx),
  };
};

/** Cargo seen from the deck: steps since it landed (null while falling), and its velocity relative to the deck. */
export type DeckItem = { landedSteps: number | null; lost: boolean; vx: number; vz: number };

/** Speed (m/s) across the deck that counts as sliding rather than rocking with the ferry. */
const SLIDE_SPEED = 0.45;
/** Ignore the bounce and settle right after a landing (0.5 s at 60 Hz). */
const SETTLE_STEPS = 30;

/** True when settled cargo is moving across the deck. Non-finite velocities never count. */
export const isSliding = (items: readonly DeckItem[]): boolean =>
  items.some((c) => {
    if (c.lost || c.landedSteps === null || c.landedSteps < SETTLE_STEPS) return false;
    const speed = Math.hypot(c.vx, c.vz);
    return Number.isFinite(speed) && speed > SLIDE_SPEED;
  });
