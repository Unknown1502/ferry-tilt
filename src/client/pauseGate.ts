export type PauseReason = 'hidden' | 'contextLost' | 'user';

/**
 * The game pauses while any reason holds (tab hidden, WebGL context lost, the
 * player's own Pause) and
 * resumes only when none does, so one recovering cannot restart the loop while
 * the other still applies. set() reports the transition to act on, if any.
 */
export class PauseGate {
  readonly #reasons = new Set<PauseReason>();

  get paused(): boolean {
    return this.#reasons.size > 0;
  }

  has(reason: PauseReason): boolean {
    return this.#reasons.has(reason);
  }

  set(reason: PauseReason, active: boolean): 'pause' | 'resume' | null {
    const was = this.paused;
    if (active) this.#reasons.add(reason);
    else this.#reasons.delete(reason);
    if (was === this.paused) return null;
    return this.paused ? 'pause' : 'resume';
  }
}
