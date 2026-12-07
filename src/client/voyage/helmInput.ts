/** The helm as the player is holding it: which way she is steered and whether the brake is on. */
export type Helm = { steer: -1 | 0 | 1; brake: boolean };

export type HelmButton = 'left' | 'right' | 'brake';

const KEYS: Readonly<Record<string, HelmButton>> = {
  a: 'left',
  arrowleft: 'left',
  d: 'right',
  arrowright: 'right',
  ' ': 'brake',
};

/**
 * Steering input from the keyboard and the on-screen buttons. It holds only
 * what is down right now, so nothing can stay stuck: `reset()` (a cancelled
 * touch, a lost window, a hidden tab) lets go of everything. Desktop: A / D or
 * the arrows steer, Space brakes. Touch: the buttons, one pointer each.
 */
export class HelmInput {
  readonly #keys = new Set<HelmButton>();
  readonly #pointers = new Map<number, HelmButton>();
  #version = 0;

  /** Counts changes, so the app can tell the helm moved. */
  get version(): number {
    return this.#version;
  }

  /** A key went down or up. True if it is one of the helm's keys (the caller then stops it scrolling the page). */
  key(key: string, down: boolean): boolean {
    const button = KEYS[key.toLowerCase()];
    if (!button) return false;
    const had = this.#keys.has(button);
    if (down) this.#keys.add(button);
    else this.#keys.delete(button);
    if (had !== down) this.#version++;
    return true;
  }

  /** A finger or pointer went down on an on-screen button. */
  press(button: HelmButton, pointerId: number): void {
    this.#pointers.set(pointerId, button);
    this.#version++;
  }

  /** That pointer came up or was cancelled. Unknown pointers are ignored. */
  release(pointerId: number): void {
    if (this.#pointers.delete(pointerId)) this.#version++;
  }

  /** Let go of everything. */
  reset(): void {
    if (this.#keys.size > 0 || this.#pointers.size > 0) this.#version++;
    this.#keys.clear();
    this.#pointers.clear();
  }

  read(): Helm {
    const down = (b: HelmButton): boolean => this.#keys.has(b) || [...this.#pointers.values()].includes(b);
    const steer = (down('right') ? 1 : 0) - (down('left') ? 1 : 0);
    return { steer: steer > 0 ? 1 : steer < 0 ? -1 : 0, brake: down('brake') };
  }
}
