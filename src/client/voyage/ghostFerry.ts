import * as THREE from 'three';
import type { FerryParams } from '../../shared/sim/config';
import { GhostRecorder, ghostAt, ghostGap, makeGhost, type Ghost, type GhostPose } from '../../shared/game/ghost';
import type { Route } from '../../shared/sim/voyage';
import type { PlayableVoyage } from '../../shared/game/voyageDaily';
import { buildGhostFerry } from '../render/ghostMesh';
import { GhostStore, type GhostMode } from '../progress/ghostStore';

/** How the HUD describes the gap to the best run (null: nothing to say). */
export const gapText = (metres: number): string => {
  const m = Math.round(Math.abs(metres));
  if (m < 2) return 'Level with your personal best';
  return `${m} m ${metres > 0 ? 'behind' : 'ahead of'} your personal best`;
};

/** What the briefing says about the ghost. */
export const ghostBrief = (has: boolean, visible: boolean): string =>
  has
    ? visible
      ? 'Personal best: your best run on this device sails along as a cyan ghost ferry. Hide it from the helm any time.'
      : 'Personal best: your best run on this device is saved. The ghost ferry is hidden; show it from the helm.'
    : 'Personal best: none yet. Finish this voyage and your best run will sail beside you next time. It is kept on this device only.';

/**
 * The personal ghost ferry for one voyage at a time. It records the run being
 * sailed, keeps the best one per voyage and mode in this browser profile, and
 * draws the saved best as a translucent ferry. Rendering only: it never feeds
 * anything back into the simulation.
 */
export class GhostFerry {
  readonly #store: GhostStore;
  readonly #mesh: THREE.Group;
  #ghost: Ghost | null = null;
  #rec: GhostRecorder | null = null;
  #mode: GhostMode = 'daily';
  #id = '';
  #route: Route | null = null;
  readonly #euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(scene: THREE.Scene, ferry: FerryParams, store: GhostStore) {
    this.#store = store;
    this.#mesh = buildGhostFerry(ferry);
    scene.add(this.#mesh);
  }

  /** Get ready for a new run of `voyage`: load its ghost if this device has a valid one for exactly this river. */
  arm(mode: GhostMode, voyage: Pick<PlayableVoyage, 'id' | 'world'>): void {
    this.#mode = mode;
    this.#id = voyage.id;
    this.#route = voyage.world.route;
    this.#rec = null;
    this.#mesh.visible = false;
    const track = this.#store.load(mode, voyage.id);
    this.#ghost = track ? makeGhost(track, voyage.world.route) : null;
  }

  /** Drop everything (a classic run, or leaving the voyage). */
  clear(): void {
    this.#ghost = null;
    this.#rec = null;
    this.#id = '';
    this.#route = null;
    this.#mesh.visible = false;
  }

  has(): boolean {
    return this.#ghost !== null;
  }

  visible(): boolean {
    return this.#store.visible();
  }

  setVisible(on: boolean): void {
    this.#store.setVisible(on);
    if (!on) this.#mesh.visible = false;
  }

  /** Steps the saved best run took, or null. */
  bestSteps(): number | null {
    return this.#ghost?.track.steps ?? null;
  }

  /** Start recording: the ferry has just cast off. */
  begin(pose: GhostPose): void {
    this.#rec = new GhostRecorder();
    this.#rec.sample(0, pose);
  }

  /** One simulation step under way. `sailStep` counts from cast-off. */
  sample(sailStep: number, pose: GhostPose): void {
    this.#rec?.sample(sailStep, pose);
  }

  /**
   * Put the ghost where the best run was `steps` steps after cast-off and say
   * how far ahead of the live ferry (at `liveS` m along the river) it is.
   * `surface` gives the water height so the ghost rides the same swell.
   */
  place(steps: number, liveS: number, live: { x: number; y: number; z: number }, surface: (x: number, z: number) => number): number | null {
    const g = this.#ghost;
    if (!g || !this.visible()) {
      this.#mesh.visible = false;
      return null;
    }
    const at = ghostAt(g, steps);
    this.#euler.set(at.roll, -at.yaw, 0);
    this.#mesh.quaternion.setFromEuler(this.#euler);
    this.#mesh.position.set(at.x, live.y + surface(at.x, at.z) - surface(live.x, live.z), at.z);
    this.#mesh.visible = true;
    return ghostGap(g, steps, liveS);
  }

  hide(): void {
    this.#mesh.visible = false;
  }

  /**
   * The run is over. Keep it as the new ghost if it counts and beats the saved
   * best. Returns the steps of the best run it was measured against (before
   * this run), so the result can say faster or slower.
   */
  finish(counted: boolean, score: number, sailSteps: number): { against: number | null; saved: boolean } {
    const against = this.bestSteps();
    const rec = this.#rec;
    this.#rec = null;
    if (!counted || !rec || score < 1) return { against, saved: false };
    const track = rec.finish(this.#id, score, sailSteps);
    // A track that could not be drawn on this river is never kept: it would block every later run.
    if (!track || !this.#route || makeGhost(track, this.#route) === null) return { against, saved: false };
    return { against, saved: this.#store.save(this.#mode, track) };
  }
}
