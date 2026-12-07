import { getCargoDef, TRAIT_LABELS, TRAIT_WARNINGS, weightClass, WEIGHT_LABELS, type CargoId } from '../../shared/game/cargo';
import type { PlayableChallenge } from '../../shared/game/daily';
import type { RunMeasurements } from '../../shared/game/rules';
import { STAR_THRESHOLDS, type ScoreBreakdown } from '../../shared/game/scoring';
import { RULES } from '../../shared/sim/config';
import type { Danger } from '../feedback/danger';
import type { DayRecord } from '../progress/history';
import type { ShareOutcome } from '../share/share';
import { anchorBrief, seaBrief, traitWarnings, type SeaBrief } from './briefing';
import { resultTip } from './resultTip';

export type TagState = 'waiting' | 'selected' | 'falling' | 'loaded' | 'lost';
export type ManifestEntry = { id: CargoId; state: TagState };

export type HudHandlers = {
  onSelect: (id: CargoId) => void;
  onDrop: () => void;
  onRotate: () => void;
  onStart: () => void;
  onAgain: () => void;
  /** Called only on the second tap of the restart button. */
  onRestart: () => void;
  onMute: (muted: boolean) => void;
  onAnchor: () => void;
  /** Briefing: back to the screen it was opened from. */
  onBriefBack: () => void;
  onShare: () => void;
  onPractice: () => void;
  onHome: () => void;
  /** The pause button, and the buttons of the pause sheet (Restart and Leave ask for a second tap first). */
  onPause: () => void;
  onResume: () => void;
  onPauseRestart: () => void;
  onPauseHome: () => void;
};

export type UiState = 'idle' | 'loading' | 'ready' | 'sailing' | 'paused' | 'result';

/** What a run is, for the result sheet: its kind, a stamp naming it, and the text Share sends. */
export type ResultContext = { mode: 'daily' | 'practice' | 'offline'; stamp: string; shareText: string };

/** The Drop Anchor button: before a run, ready, holding, or spent. */
export type AnchorState =
  | { kind: 'off' }
  | { kind: 'ready' }
  | { kind: 'active'; secondsLeft: number; fraction: number }
  | { kind: 'used' };

/** How long the restart button stays armed after the first tap. */
const RESTART_ARM_MS = 2500;

const byId = <T extends HTMLElement>(id: string, type: new () => T): T => {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`HUD element #${id} missing`);
  return el;
};

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Gauge bands follow the star limits: green = 3-star tilt, amber = 2-star. */
const AMBER_DEG = STAR_THRESHOLDS.three;
const RED_DEG = STAR_THRESHOLDS.two;
/** Circumference of the countdown ring (r = 44). */
const RING = 2 * Math.PI * 44;

/**
 * DOM heads-up display. Everything here is a view: it never reads the
 * simulation, the app pushes state in. Text updates are skipped when nothing
 * changed so per-frame calls stay cheap.
 */
export class Hud {
  readonly #manifest = byId('manifest', HTMLOListElement);
  readonly #day = byId('day', HTMLSpanElement);
  readonly #clino = byId('clino', HTMLDivElement);
  readonly #tiltRead = byId('tilt-read', HTMLOutputElement);
  readonly #needle = document.getElementById('clino-needle');
  readonly #sel = byId('selected', HTMLDivElement);
  readonly #selEmoji = byId('selected-emoji', HTMLSpanElement);
  readonly #selName = byId('selected-name', HTMLSpanElement);
  readonly #selWeight = byId('selected-weight', HTMLSpanElement);
  readonly #drop = byId('drop', HTMLButtonElement);
  readonly #rotate = byId('rotate', HTMLButtonElement);
  readonly #hint = byId('hint', HTMLParagraphElement);
  readonly #toast = byId('toast', HTMLParagraphElement);
  readonly #countdown = byId('countdown', HTMLDivElement);
  readonly #countNum = byId('countdown-num', HTMLSpanElement);
  readonly #countFill = document.getElementById('countdown-fill');
  readonly #start = byId('start', HTMLElement);
  readonly #startDay = byId('start-day', HTMLParagraphElement);
  readonly #startTitle = byId('start-title', HTMLHeadingElement);
  readonly #startLede = byId('start-lede', HTMLParagraphElement);
  readonly #startList = byId('start-list', HTMLUListElement);
  readonly #startBtn = byId('start-btn', HTMLButtonElement);
  readonly #startNote = byId('start-note', HTMLParagraphElement);
  readonly #briefSeaTitle = byId('brief-sea-title', HTMLParagraphElement);
  readonly #briefSeaDetail = byId('brief-sea-detail', HTMLParagraphElement);
  readonly #briefWarn = byId('brief-warn', HTMLUListElement);
  readonly #tally = byId('tally', HTMLParagraphElement);
  readonly #tiltMax = byId('tilt-max', HTMLSpanElement);
  readonly #tiltState = byId('tilt-state', HTMLSpanElement);
  readonly #peakLeft = document.getElementById('clino-peak-left');
  readonly #peakRight = document.getElementById('clino-peak-right');
  readonly #seaIcon = byId('sea-chip-icon', HTMLSpanElement);
  readonly #seaText = byId('sea-chip-text', HTMLSpanElement);
  readonly #seaArrow = byId('sea-chip-arrow', HTMLSpanElement);
  readonly #wave = byId('wave-warn', HTMLParagraphElement);
  readonly #waveText = byId('wave-warn-text', HTMLSpanElement);
  readonly #waveNum = byId('wave-warn-num', HTMLSpanElement);
  readonly #anchor = byId('anchor-btn', HTMLButtonElement);
  readonly #anchorLabel = byId('anchor-label', HTMLSpanElement);
  readonly #anchorMeter = byId('anchor-meter', HTMLSpanElement);
  readonly #resultStamp = byId('result-stamp', HTMLParagraphElement);
  readonly #shareNote = byId('share-note', HTMLParagraphElement);
  readonly #shareText = byId('share-text', HTMLTextAreaElement);
  readonly #result = byId('result', HTMLElement);
  readonly #resultStars = byId('result-stars', HTMLParagraphElement);
  readonly #resultTitle = byId('result-title', HTMLHeadingElement);
  readonly #resultSub = byId('result-sub', HTMLParagraphElement);
  readonly #resultLines = byId('result-lines', HTMLUListElement);
  readonly #resultBadge = byId('result-badge', HTMLParagraphElement);
  readonly #resultTip = byId('result-tip', HTMLParagraphElement);
  readonly #resultBest = byId('result-best', HTMLParagraphElement);
  readonly #vignette = byId('vignette', HTMLDivElement);
  readonly #alert = byId('alert', HTMLParagraphElement);
  readonly #mute = byId('mute-btn', HTMLButtonElement);
  readonly #restart = byId('restart-btn', HTMLButtonElement);
  readonly #restartLabel = byId('restart-label', HTMLSpanElement);
  readonly #pauseBtn = byId('pause-btn', HTMLButtonElement);
  readonly #pauseSheet = byId('pause', HTMLElement);
  readonly #pauseResume = byId('pause-resume', HTMLButtonElement);
  readonly #pauseNote = byId('pause-note', HTMLParagraphElement);
  readonly #pauseConfirms: Array<{ button: HTMLButtonElement; label: string; armed: boolean; timer: number }> = [];
  readonly #tags = new Map<CargoId, HTMLButtonElement>();
  #selectedId: CargoId | null | undefined = undefined;
  #tiltText = '';
  #tiltBand = '';
  #countText = '';
  #toastTimer = 0;
  #muted = false;
  #restartTimer = 0;
  #restartArmed = false;
  #dangerText = '';
  #vignetteValue = '';
  #tallyText = '';
  #maxText = '';
  #waveNumText = '';
  #anchorKey = '';

  constructor(handlers: HudHandlers) {
    this.#drop.addEventListener('click', () => handlers.onDrop());
    this.#rotate.addEventListener('click', () => handlers.onRotate());
    this.#startBtn.addEventListener('click', () => handlers.onStart());
    byId('again-btn', HTMLButtonElement).addEventListener('click', () => handlers.onAgain());
    byId('brief-back', HTMLButtonElement).addEventListener('click', () => handlers.onBriefBack());
    byId('share-btn', HTMLButtonElement).addEventListener('click', () => handlers.onShare());
    byId('result-practice-btn', HTMLButtonElement).addEventListener('click', () => handlers.onPractice());
    byId('result-home-btn', HTMLButtonElement).addEventListener('click', () => handlers.onHome());
    this.#anchor.addEventListener('click', () => handlers.onAnchor());
    byId('brief-anchor', HTMLParagraphElement).textContent = `⚓ ${anchorBrief}`;
    this.#mute.addEventListener('click', () => handlers.onMute(!this.#muted));
    this.#restart.addEventListener('click', () => {
      if (this.#restartArmed) {
        this.#disarmRestart();
        handlers.onRestart();
        return;
      }
      this.#restartArmed = true;
      this.#restart.classList.add('is-armed');
      this.#restart.setAttribute('aria-label', 'Tap again to restart');
      this.#restartLabel.textContent = 'Tap again';
      // The toast is a status region: a label change alone is often not read out.
      this.toast('Tap again to restart', RESTART_ARM_MS);
      this.#restartTimer = window.setTimeout(() => this.#disarmRestart(), RESTART_ARM_MS);
    });
    this.#pauseBtn.addEventListener('click', () => handlers.onPause());
    this.#pauseResume.addEventListener('click', () => handlers.onResume());
    this.#confirmOnSecondTap('pause-restart', 'Restart this run?', handlers.onPauseRestart);
    this.#confirmOnSecondTap('pause-home', 'Leave this run?', handlers.onPauseHome);
    this.#manifest.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target.closest('button[data-id]') : null;
      const id = target instanceof HTMLButtonElement ? target.dataset.id : undefined;
      const entry = id ? [...this.#tags.keys()].find((k) => k === id) : undefined;
      if (entry) handlers.onSelect(entry);
    });
    this.#buildTicks();
  }

  /**
   * Show a challenge: the manifest tags for play and the mission briefing.
   * `day` labels the HUD brand; `stamp` heads the briefing.
   */
  setChallenge(challenge: PlayableChallenge, labels: { day: string; stamp: string }): void {
    this.#day.textContent = labels.day;
    this.#startDay.textContent = labels.stamp;
    this.#startTitle.textContent = challenge.name;
    this.#startLede.textContent = challenge.mission;
    const sea = seaBrief(challenge.sea);
    this.#briefSeaTitle.textContent = `${sea.icon} ${sea.title} · ${challenge.difficulty.label}`;
    this.#briefSeaDetail.textContent = sea.detail;
    this.#manifest.replaceChildren();
    this.#tags.clear();
    for (const id of challenge.cargoIds) {
      const def = getCargoDef(id);
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tag';
      btn.dataset.id = id;
      const trait = def.traits?.[0];
      btn.dataset.label = `${def.name}, ${def.mass} kg${trait ? `, ${TRAIT_LABELS[trait]}` : ''}`;
      btn.setAttribute('aria-label', btn.dataset.label);
      btn.title = btn.dataset.label;
      const emoji = document.createElement('span');
      emoji.className = 'tag-emoji';
      emoji.textContent = def.emoji;
      const pips = document.createElement('span');
      pips.className = 'tag-pips';
      const w = weightClass(def.mass);
      for (let i = 1; i <= 5; i++) {
        const pip = document.createElement('span');
        pip.className = i <= w ? 'tag-pip is-on' : 'tag-pip';
        pips.append(pip);
      }
      btn.append(emoji, pips);
      if (trait) btn.dataset.trait = trait;
      li.append(btn);
      this.#manifest.append(li);
      this.#tags.set(id, btn);
    }

    this.#startList.replaceChildren(
      ...challenge.cargoIds.map((id) => {
        const def = getCargoDef(id);
        const trait = def.traits?.[0];
        return this.#line(def.emoji, trait ? `${def.name} · ${TRAIT_LABELS[trait]}` : def.name, `${def.mass} kg`);
      }),
      this.#line(
        '',
        'Total',
        `${challenge.cargoIds.reduce((sum, id) => sum + getCargoDef(id).mass, 0)} kg`,
        true
      )
    );
    const warnings = traitWarnings(challenge.cargoIds);
    this.#briefWarn.replaceChildren(
      ...warnings.map((text) => {
        const li = document.createElement('li');
        li.textContent = text;
        return li;
      })
    );
    this.#briefWarn.hidden = warnings.length === 0;
    this.#selectedId = undefined;
  }

  /** Open the mission briefing. `note` says why the run is unofficial (offline), if it is. */
  showBriefing(note: string | null): void {
    this.#startNote.textContent = note ?? '';
    this.#startNote.hidden = note === null;
    this.#startBtn.disabled = false;
    this.#start.hidden = false;
    this.#result.hidden = true;
    this.#startBtn.focus({ preventScroll: true });
  }

  setManifest(entries: readonly ManifestEntry[]): void {
    for (const { id, state } of entries) {
      const tag = this.#tags.get(id);
      if (!tag) continue;
      const cls = `tag is-${state}`;
      if (tag.className !== cls) {
        tag.className = cls;
        tag.disabled = state !== 'waiting' && state !== 'selected';
        tag.setAttribute('aria-pressed', String(state === 'selected'));
        // Say where the item is, not only what it is, to a screen reader.
        const where = state === 'loaded' ? 'on deck' : state === 'falling' ? 'dropping' : state === 'lost' ? 'lost overboard' : state === 'selected' ? 'selected' : 'waiting';
        tag.setAttribute('aria-label', `${tag.dataset.label ?? ''}, ${where}`);
      }
    }
  }

  setSelected(id: CargoId | null): void {
    if (id === this.#selectedId) return;
    this.#selectedId = id;
    this.#sel.classList.toggle('is-empty', !id);
    if (!id) {
      this.#selEmoji.textContent = '';
      this.#selName.textContent = '';
      this.#selWeight.textContent = '';
      return;
    }
    const def = getCargoDef(id);
    this.#selEmoji.textContent = def.emoji;
    this.#selName.textContent = def.name;
    const trait = def.traits?.[0];
    // Special cargo shows its warning here, before it is placed.
    this.#selWeight.textContent = `${WEIGHT_LABELS[weightClass(def.mass)]}, ${def.mass} kg. ${trait ? TRAIT_WARNINGS[trait] : def.blurb}`;
  }

  setControlsEnabled(enabled: boolean): void {
    this.#drop.disabled = !enabled;
    this.#rotate.disabled = !enabled;
  }

  /** `lean` is the signed on-screen lean in degrees (+ = right side down). */
  setTilt(tiltDeg: number, lean: number): void {
    const band = tiltDeg >= RED_DEG ? 'is-red' : tiltDeg >= AMBER_DEG ? 'is-amber' : '';
    const word = band === 'is-red' ? 'Danger' : band === 'is-amber' ? 'Rocking' : 'Calm';
    const text = `${tiltDeg.toFixed(1)}°`;
    if (text !== this.#tiltText) {
      this.#tiltText = text;
      this.#tiltRead.textContent = text;
      this.#clino.setAttribute('aria-valuenow', tiltDeg.toFixed(1));
      this.#clino.setAttribute('aria-valuetext', `${text}, ${word.toLowerCase()}`);
    }
    if (band !== this.#tiltBand) {
      this.#tiltBand = band;
      this.#clino.className = band ? `clino ${band}` : 'clino';
      // A word as well as a colour, so the state never rests on colour alone.
      this.#tiltState.textContent = word;
    }
    // SVG rotation is clockwise-positive, which swings a hanging needle left.
    const swing = Math.max(-46, Math.min(46, -Math.sign(lean || 1) * tiltDeg));
    this.#needle?.setAttribute('transform', `rotate(${swing.toFixed(2)} 60 6)`);
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    // A toggle keeps one name ("Mute sound"); aria-pressed says whether it is on.
    this.#mute.setAttribute('aria-pressed', String(muted));
    this.#mute.classList.toggle('is-muted', muted);
  }

  setTally(aboard: number, total: number): void {
    const text = aboard >= total ? `All ${total} aboard` : `${aboard} aboard · ${total - aboard} to go`;
    if (text === this.#tallyText) return;
    this.#tallyText = text;
    this.#tally.textContent = text;
  }

  /** The worst tilt of the run so far, as text and as marks on the dial. */
  setPeakTilt(peakDeg: number): void {
    const text = `max ${peakDeg.toFixed(1)}°`;
    if (text === this.#maxText) return;
    this.#maxText = text;
    this.#tiltMax.textContent = text;
    const a = Math.min(46, peakDeg);
    this.#peakLeft?.setAttribute('transform', `rotate(${a.toFixed(1)} 60 6)`);
    this.#peakRight?.setAttribute('transform', `rotate(${(-a).toFixed(1)} 60 6)`);
  }

  /** The sea condition chip; `arrowDeg` turns an arrow to the current's on-screen direction. */
  setSea(sea: SeaBrief, arrowDeg: number | null): void {
    this.#seaIcon.textContent = sea.icon;
    this.#seaText.textContent = sea.chip;
    this.#seaArrow.hidden = arrowDeg === null;
    this.#seaArrow.style.transform = arrowDeg === null ? '' : `rotate(${Math.round(arrowDeg)}deg)`;
  }

  /** Wave warning banner. The live region is announced once per wave; the count is visual. */
  setWave(state: { secondsToNext: number; warning: boolean } | null): void {
    if (state === null || !state.warning) {
      if (!this.#wave.hidden) {
        this.#wave.hidden = true;
        this.#waveText.textContent = '';
        this.#waveNumText = '';
      }
      return;
    }
    if (this.#wave.hidden) {
      this.#wave.hidden = false;
      this.#waveText.textContent = 'Wave incoming';
    }
    const num = String(Math.max(1, Math.ceil(state.secondsToNext)));
    if (num !== this.#waveNumText) {
      this.#waveNumText = num;
      this.#waveNum.textContent = num;
    }
  }

  setAnchor(state: AnchorState): void {
    const secs = state.kind === 'active' ? Math.max(1, Math.ceil(state.secondsLeft)) : 0;
    const key = `${state.kind}:${secs}:${state.kind === 'active' ? state.fraction.toFixed(2) : ''}`;
    if (key === this.#anchorKey) return;
    this.#anchorKey = key;
    this.#anchor.disabled = state.kind !== 'ready';
    this.#anchor.classList.toggle('is-active', state.kind === 'active');
    this.#anchor.classList.toggle('is-used', state.kind === 'used');
    this.#anchorMeter.style.setProperty('--left', state.kind === 'active' ? String(1 - state.fraction) : '0');
    switch (state.kind) {
      case 'active':
        this.#anchorLabel.textContent = `${secs} s`;
        this.#anchor.setAttribute('aria-label', `Anchor down, ${secs} seconds left`);
        break;
      case 'used':
        this.#anchorLabel.textContent = 'Used';
        this.#anchor.setAttribute('aria-label', 'Anchor already used this run');
        break;
      default:
        this.#anchorLabel.textContent = 'Anchor';
        this.#anchor.setAttribute('aria-label', 'Drop anchor (once per run)');
    }
  }

  /** Only offered while a run is in progress: a restart button with nothing to restart would be dead. */
  setRestartVisible(visible: boolean): void {
    if (this.#restart.hidden === !visible) return;
    this.#restart.hidden = !visible;
    if (!visible) this.#disarmRestart();
  }

  /** The anchor exists on a classic run only (a voyage has none), so its button is not shown on one. */
  setAnchorAvailable(available: boolean): void {
    this.#anchor.hidden = !available;
  }

  /**
   * What the bottom of the screen is for right now, as `data-ui` on the page:
   * idle, loading, ready, sailing, paused or result. The stylesheet shows only
   * the controls that belong to that state.
   */
  setUiState(state: UiState): void {
    if (document.body.dataset.ui !== state) document.body.dataset.ui = state;
  }

  /** The pause button is offered only while a run is live: pausing nothing would be a dead control. */
  setPauseVisible(visible: boolean): void {
    this.#pauseBtn.hidden = !visible;
  }

  get pauseShown(): boolean {
    return !this.#pauseSheet.hidden;
  }

  /** The game behind the pause sheet cannot be reached by Tab or a screen reader while it is up. */
  #setBehindInert(inert: boolean): void {
    for (const el of document.querySelectorAll<HTMLElement>('.hud, .voyage-hud')) el.inert = inert;
  }

  showPause(): void {
    this.#setBehindInert(true);
    this.#pauseSheet.hidden = false;
    this.#pauseResume.focus({ preventScroll: true });
  }

  /** `refocus`: put focus back on the pause button (a Resume), not when the run is being left. */
  hidePause(refocus = false): void {
    if (this.#pauseSheet.hidden) return;
    this.#pauseSheet.hidden = true;
    this.#setBehindInert(false);
    for (const c of this.#pauseConfirms) this.#disarm(c);
    if (refocus && !this.#pauseBtn.hidden) this.#pauseBtn.focus({ preventScroll: true });
  }

  /** A sheet button that only acts on its second tap within a short time, so a stray tap cannot throw a run away. */
  #confirmOnSecondTap(id: string, armedLabel: string, action: () => void): void {
    const button = byId(id, HTMLButtonElement);
    const c = { button, label: button.textContent ?? '', armed: false, timer: 0 };
    this.#pauseConfirms.push(c);
    button.addEventListener('click', () => {
      if (c.armed) {
        this.#disarm(c);
        action();
        return;
      }
      // One confirmation at a time: arming this one cancels the other, and with it the other's timer and prompt.
      for (const other of this.#pauseConfirms) if (other !== c && other.armed) this.#disarm(other);
      c.armed = true;
      button.textContent = armedLabel;
      button.classList.add('is-armed');
      this.#pauseNote.textContent = `${armedLabel} Tap again to confirm.`;
      c.timer = window.setTimeout(() => this.#disarm(c), RESTART_ARM_MS);
    });
  }

  #disarm(c: { button: HTMLButtonElement; label: string; armed: boolean; timer: number }): void {
    window.clearTimeout(c.timer);
    c.armed = false;
    c.button.textContent = c.label;
    c.button.classList.remove('is-armed');
    this.#pauseNote.textContent = '';
  }

  /** Red edge vignette that grows with tilt, plus a banner for the two urgent states. */
  setDanger(danger: Danger, sliding: boolean): void {
    const v = danger.vignette.toFixed(2);
    if (v !== this.#vignetteValue) {
      this.#vignetteValue = v;
      this.#vignette.style.setProperty('--danger', v);
    }
    const capsizing = danger.level === 'capsizing';
    if (capsizing !== this.#vignette.classList.contains('is-capsizing')) {
      this.#vignette.classList.toggle('is-capsizing', capsizing);
    }
    const text = capsizing ? 'Capsizing!' : sliding ? 'Cargo sliding!' : '';
    if (text === this.#dangerText) return;
    this.#dangerText = text;
    // The live region is never hidden (CSS draws it only with text), so screen
    // readers keep listening to it.
    this.#alert.textContent = text;
  }

  announceOverboard(id: CargoId): void {
    this.toast(`${getCargoDef(id).name} overboard!`, 1800, 'alert');
  }

  showHint(show: boolean): void {
    this.#hint.hidden = !show;
  }

  toast(message: string, ms = 1400, tone: 'info' | 'alert' = 'info'): void {
    this.#toast.textContent = message;
    this.#toast.classList.toggle('is-alert', tone === 'alert');
    this.#toast.hidden = false;
    window.clearTimeout(this.#toastTimer);
    this.#toastTimer = window.setTimeout(() => (this.#toast.hidden = true), ms);
  }

  /** Remove any toast now (a new run starts; the last run's message no longer applies). */
  clearToast(): void {
    window.clearTimeout(this.#toastTimer);
    this.#toast.hidden = true;
  }

  showCountdown(secondsLeft: number, fraction: number): void {
    this.#countdown.hidden = false;
    const text = String(Math.max(1, Math.ceil(secondsLeft)));
    if (text !== this.#countText) {
      this.#countText = text;
      this.#countNum.textContent = text;
    }
    this.#countFill?.setAttribute('stroke-dashoffset', String(RING * Math.min(1, Math.max(0, fraction))));
  }

  hideCountdown(): void {
    this.#countdown.hidden = true;
    this.#countText = '';
  }

  hideStart(): void {
    this.#start.hidden = true;
  }

  showResult(
    m: RunMeasurements,
    score: ScoreBreakdown,
    lostItem: CargoId | null,
    history: { record: DayRecord; newBest: boolean },
    context: ResultContext = { mode: 'daily', stamp: '', shareText: '' }
  ): void {
    const lines: HTMLLIElement[] = [];
    this.#resultStamp.textContent = context.stamp;
    this.#resultStamp.hidden = context.stamp === '';
    this.#shareText.value = context.shareText;
    this.#shareText.hidden = true;
    this.#shareNote.textContent = '';
    this.#resultBadge.textContent = context.mode === 'daily' ? 'New best today' : 'New practice best';
    // Stars are always shown, so a loss reads as "no stars", not as a missing row.
    this.#resultStars.textContent = '★'.repeat(score.stars) + '☆'.repeat(3 - score.stars);
    this.#resultStars.setAttribute('aria-label', score.stars === 0 ? 'No stars' : `${score.stars} of 3 stars`);
    this.#result.classList.toggle('is-win', m.success);
    this.#resultBadge.hidden = !history.newBest;
    if (m.success) {
      this.#resultTitle.textContent = 'Delivered.';
      this.#resultSub.textContent = 'All seven aboard and she held steady.';
      lines.push(
        this.#line('', 'Delivered', `${m.loadedCount} of ${m.totalCount}`),
        this.#line('', 'Tilt while holding', `${m.peakHoldTiltDeg.toFixed(1)}°`),
        this.#line('', 'Worst tilt', `${m.peakTiltDeg.toFixed(1)}°`),
        this.#line('', 'Near misses', String(m.nearMisses)),
        this.#line('', 'Steadiness points', String(score.holdPoints)),
        this.#line('', 'Loading points', String(score.loadPoints)),
        this.#line('', 'Score', String(score.score), true)
      );
    } else {
      if (m.reason === 'overboard') {
        const name = lostItem ? getCargoDef(lostItem).name : 'Some cargo';
        this.#resultTitle.textContent = 'Overboard.';
        this.#resultSub.textContent = `The ${name.toLowerCase()} went for a swim. Everything has to stay on deck.`;
      } else if (m.reason === 'broken') {
        this.#resultTitle.textContent = 'Broken.';
        this.#resultSub.textContent = 'The vase was hit too hard and shattered. Everything has to arrive in one piece.';
      } else if (m.reason === 'invalid') {
        this.#resultTitle.textContent = 'Run void.';
        this.#resultSub.textContent = 'The physics simulation produced an invalid value, so this run does not count. Start again.';
      } else {
        this.#resultTitle.textContent = 'Capsized.';
        this.#resultSub.textContent = `She leaned past ${RULES.capsizeTiltDeg}° and kept going. Spread the heavy cargo out.`;
      }
      lines.push(
        this.#line('', 'Loaded', `${m.loadedCount} of ${m.totalCount}`),
        this.#line('', 'Worst tilt', `${m.peakTiltDeg.toFixed(1)}°`),
        this.#line('', 'Near misses', String(m.nearMisses)),
        this.#line('', 'Score', '0', true)
      );
    }
    this.#resultLines.replaceChildren(...lines);
    this.#resultTip.textContent = resultTip(m, score, lostItem);
    const r = history.record;
    const attempt =
      m.reason === 'invalid'
        ? 'Not counted.'
        : context.mode === 'daily'
          ? `Attempt ${r.attempts} today.`
          : `${context.mode === 'practice' ? 'Practice' : 'Offline'} attempt ${r.attempts}.`;
    this.#resultBest.textContent =
      r.bestScore > 0
        ? `${attempt} Best so far: ${r.bestScore} (${'★'.repeat(r.bestStars)}).`
        : `${attempt} No delivery yet.`;
    this.#result.hidden = false;
    byId('again-btn', HTMLButtonElement).focus({ preventScroll: true });
  }

  hideResult(): void {
    this.#result.hidden = true;
  }

  /** Say how the result was shared; if nothing else worked, show the text to copy by hand. */
  setShareOutcome(outcome: ShareOutcome): void {
    this.#shareNote.textContent =
      outcome === 'share-sheet' ? 'Share sheet opened.' : outcome === 'clipboard' ? 'Copied. Paste it anywhere.' : 'Copy the text below to share it.';
    this.#shareText.hidden = outcome !== 'manual';
    if (outcome === 'manual') {
      this.#shareText.focus({ preventScroll: true });
      this.#shareText.select();
    }
  }

  /** True when keyboard focus is inside the start or result sheet. */
  sheetHasFocus(): boolean {
    const active = document.activeElement;
    return active !== null && (this.#start.contains(active) || this.#result.contains(active));
  }

  /** Put keyboard focus on Drop (call after enabling the controls). */
  focusDrop(): void {
    this.#drop.focus({ preventScroll: true });
  }

  #disarmRestart(): void {
    window.clearTimeout(this.#restartTimer);
    this.#restartArmed = false;
    this.#restart.classList.remove('is-armed');
    this.#restart.setAttribute('aria-label', 'Restart this run');
    this.#restartLabel.textContent = 'Restart';
  }

  #line(emoji: string, name: string, value: string, total = false): HTMLLIElement {
    const li = document.createElement('li');
    li.className = total ? 'ticket-line is-total' : 'ticket-line';
    const e = document.createElement('span');
    e.className = 'ticket-line-emoji';
    e.textContent = emoji;
    const n = document.createElement('span');
    n.className = 'ticket-line-name';
    n.textContent = name;
    const v = document.createElement('span');
    v.className = 'ticket-line-value';
    v.textContent = value;
    if (emoji) li.append(e);
    li.append(n, v);
    return li;
  }

  #buildTicks(): void {
    // Colour bands: green/amber/red edges are the 3-star and 2-star limits.
    const bands = document.getElementById('clino-bands');
    const point = (deg: number) => {
      const a = (deg * Math.PI) / 180;
      return `${(60 + 56 * Math.sin(a)).toFixed(2)} ${(6 + 56 * Math.cos(a)).toFixed(2)}`;
    };
    const edges: Array<[number, number, string]> = [
      [-45, -RED_DEG, 'clino-red'],
      [-RED_DEG, -AMBER_DEG, 'clino-amber'],
      [-AMBER_DEG, AMBER_DEG, 'clino-green'],
      [AMBER_DEG, RED_DEG, 'clino-amber'],
      [RED_DEG, 45, 'clino-red'],
    ];
    for (const [from, to, cls] of edges) {
      const path = document.createElementNS(SVG_NS, 'path');
      // Angles grow anticlockwise on screen here, so sweep-flag 0.
      path.setAttribute('d', `M ${point(from)} A 56 56 0 0 0 ${point(to)}`);
      path.setAttribute('class', `clino-band ${cls}`);
      bands?.append(path);
    }

    const g = document.getElementById('clino-ticks');
    if (!g) return;
    for (let deg = -40; deg <= 40; deg += 5) {
      const major = deg % 10 === 0;
      const a = (deg * Math.PI) / 180;
      const r0 = major ? 44 : 47;
      const r1 = 51;
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', (60 + r0 * Math.sin(a)).toFixed(2));
      line.setAttribute('y1', (6 + r0 * Math.cos(a)).toFixed(2));
      line.setAttribute('x2', (60 + r1 * Math.sin(a)).toFixed(2));
      line.setAttribute('y2', (6 + r1 * Math.cos(a)).toFixed(2));
      line.setAttribute('class', major ? 'clino-tick is-major' : 'clino-tick');
      g.append(line);
    }
  }
}
