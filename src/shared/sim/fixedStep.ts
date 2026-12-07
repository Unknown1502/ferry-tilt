/**
 * Accumulator-based fixed timestep.
 *
 * Render frames arrive with variable deltas; the simulation always advances in
 * exact `dt` increments. Frame deltas are clamped and the number of catch-up
 * steps per frame is capped so a slow device (or a backgrounded tab) can never
 * trigger an unbounded "spiral of death". Time that cannot be simulated within
 * the cap is dropped, and the caller is told how much, so the game clock slows
 * down instead of the physics exploding.
 */

export type StepperOptions = {
  dt: number;
  maxSubSteps: number;
  maxFrameDelta: number;
};

export type AdvanceResult = {
  /** Physics steps run for this frame. */
  steps: number;
  /** Leftover fraction of a step in [0, 1): use it to interpolate visuals. */
  alpha: number;
  /** Seconds of frame time discarded by clamping. */
  droppedSeconds: number;
};

export class FixedStepper {
  readonly #dt: number;
  readonly #maxSubSteps: number;
  readonly #maxFrameDelta: number;
  #accumulator = 0;

  constructor(options: StepperOptions) {
    this.#dt = options.dt;
    this.#maxSubSteps = options.maxSubSteps;
    this.#maxFrameDelta = options.maxFrameDelta;
  }

  get accumulator(): number {
    return this.#accumulator;
  }

  reset(): void {
    this.#accumulator = 0;
  }

  advance(frameDelta: number, step: () => void): AdvanceResult {
    let dropped = 0;
    let delta = frameDelta;
    if (!Number.isFinite(delta) || delta <= 0) {
      if (delta === Number.POSITIVE_INFINITY) {
        delta = this.#maxFrameDelta;
      } else {
        return { steps: 0, alpha: this.#accumulator / this.#dt, droppedSeconds: 0 };
      }
    }
    if (delta > this.#maxFrameDelta) {
      dropped += delta - this.#maxFrameDelta;
      delta = this.#maxFrameDelta;
    }

    this.#accumulator += delta;
    let steps = 0;
    // A tiny epsilon keeps exact multiples of dt from leaving a sliver behind.
    const epsilon = this.#dt * 1e-9;
    while (this.#accumulator + epsilon >= this.#dt && steps < this.#maxSubSteps) {
      step();
      this.#accumulator -= this.#dt;
      steps++;
    }
    if (this.#accumulator < 0) this.#accumulator = 0;

    if (this.#accumulator >= this.#dt) {
      // Over budget: drop whole steps we could not afford, keep the fraction.
      const backlog = Math.floor(this.#accumulator / this.#dt) * this.#dt;
      dropped += backlog;
      this.#accumulator -= backlog;
    }

    return { steps, alpha: this.#accumulator / this.#dt, droppedSeconds: dropped };
  }
}
