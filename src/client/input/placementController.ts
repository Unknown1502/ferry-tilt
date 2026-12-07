import { clampToRect, type Rect } from '../../shared/game/placement';

/** The subset of a PointerEvent the controller needs (keeps it testable without a DOM). */
export type PointerSample = {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  button: number;
  clientX: number;
  clientY: number;
};

/** Screen point -> point on the horizontal drop plane, or null if the ray misses it. */
export type PlaneProjector = (clientX: number, clientY: number) => { x: number; z: number } | null;

type Drag = {
  pointerId: number;
  grab: { x: number; z: number };
  origin: { x: number; z: number };
};

/**
 * Turns pointer input (mouse, touch or pen; no hover needed) into a horizontal
 * aim position for the hanging cargo.
 *
 * The drag is *relative*: the item moves by the same world distance the
 * pointer moves across the drop plane, so a finger never has to cover the
 * item it is aiming. Only one pointer drives the aim at a time; a cancelled
 * gesture (e.g. the OS steals the touch) reverts to where it started.
 */
export class PlacementController {
  readonly #project: PlaneProjector;
  #bounds: Rect;
  #target = { x: 0, z: 0 };
  #drag: Drag | null = null;
  #enabled = true;

  constructor(project: PlaneProjector, bounds: Rect) {
    this.#project = project;
    this.#bounds = bounds;
    this.#target = clampToRect(bounds, 0, 0);
  }

  get target(): { x: number; z: number } {
    return { ...this.#target };
  }

  get dragging(): boolean {
    return this.#drag !== null;
  }

  get enabled(): boolean {
    return this.#enabled;
  }

  setEnabled(enabled: boolean): void {
    this.#enabled = enabled;
    if (!enabled) this.#drag = null;
  }

  setBounds(bounds: Rect): void {
    this.#bounds = bounds;
    this.#target = clampToRect(bounds, this.#target.x, this.#target.z);
  }

  setTarget(x: number, z: number): void {
    this.#target = clampToRect(this.#bounds, x, z);
  }

  nudge(dx: number, dz: number): void {
    this.setTarget(this.#target.x + dx, this.#target.z + dz);
  }

  /** Returns true if this press started a drag (the caller should capture the pointer). */
  pointerDown(e: PointerSample): boolean {
    if (!this.#enabled || this.#drag !== null) return false;
    if (e.pointerType === 'mouse' && e.button !== 0) return false;
    const grab = this.#project(e.clientX, e.clientY);
    if (!grab) return false;
    this.#drag = { pointerId: e.pointerId, grab, origin: { ...this.#target } };
    return true;
  }

  /** Returns true if the target changed. */
  pointerMove(e: PointerSample): boolean {
    const drag = this.#drag;
    if (!this.#enabled || !drag || e.pointerId !== drag.pointerId) return false;
    const at = this.#project(e.clientX, e.clientY);
    if (!at) return false;
    const before = this.#target;
    this.#target = clampToRect(this.#bounds, drag.origin.x + at.x - drag.grab.x, drag.origin.z + at.z - drag.grab.z);
    return before.x !== this.#target.x || before.z !== this.#target.z;
  }

  /** Returns true if this release ended the active drag. */
  pointerUp(e: PointerSample): boolean {
    if (!this.#drag || e.pointerId !== this.#drag.pointerId) return false;
    this.#drag = null;
    return true;
  }

  /** Returns true if the active drag was cancelled (and the target reverted). */
  pointerCancel(e: PointerSample): boolean {
    const drag = this.#drag;
    if (!drag || e.pointerId !== drag.pointerId) return false;
    this.#target = clampToRect(this.#bounds, drag.origin.x, drag.origin.z);
    this.#drag = null;
    return true;
  }
}
