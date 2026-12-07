import { footprint, type CargoDef } from './cargo';
import type { FerryParams } from '../sim/config';

export type Rect = { minX: number; maxX: number; minZ: number; maxZ: number };

/**
 * The rectangle of valid drop positions (for the item's centre of mass, in the
 * ferry's resting frame) such that the item's whole footprint is inside the
 * deck rim. Placement is clamped to this rect, so the player cannot aim an
 * item straight into the water.
 */
export const placementRect = (def: CargoDef, quarterTurns: number, ferry: FerryParams): Rect => {
  const f = footprint(def, quarterTurns);
  const ix = ferry.halfExtents[0] - ferry.rimThickness;
  const iz = ferry.halfExtents[2] - ferry.rimThickness;
  const rect = { minX: -ix - f.minX, maxX: ix - f.maxX, minZ: -iz - f.minZ, maxZ: iz - f.maxZ };
  // An item wider than the deck can only go dead centre on that axis.
  if (rect.minX > rect.maxX) rect.minX = rect.maxX = (rect.minX + rect.maxX) / 2;
  if (rect.minZ > rect.maxZ) rect.minZ = rect.maxZ = (rect.minZ + rect.maxZ) / 2;
  return rect;
};

/** Clamp a point into the rect; a non-finite coordinate snaps to the rect centre. */
export const clampToRect = (rect: Rect, x: number, z: number): { x: number; z: number } => {
  const cx = Number.isFinite(x) ? x : (rect.minX + rect.maxX) / 2;
  const cz = Number.isFinite(z) ? z : (rect.minZ + rect.maxZ) / 2;
  return {
    x: Math.min(rect.maxX, Math.max(rect.minX, cx)),
    z: Math.min(rect.maxZ, Math.max(rect.minZ, cz)),
  };
};
