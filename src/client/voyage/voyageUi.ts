import { getCargoDef, type CargoId } from '../../shared/game/cargo';
import type { ContractMarker } from '../../shared/game/contract';
import type { Stars } from '../../shared/game/scoring';
import type { VoyageSimConfig } from '../../shared/sim/voyage';
import { starsText } from '../hud/briefing';
import type { ShareOutcome } from '../share/share';
import type { HelmButton } from './helmInput';
import { drawPreview, previewGeometry } from './routePreview';
import type { JournalEntry, JournalSummary } from './voyageJournal';

export type VoyageHandlers = {
  onPlay: () => void;
  onPractice: () => void;
  onClassic: () => void;
  onJournal: () => void;
  onPickPractice: (id: string) => void;
  /** The back button of a practice, journal or briefing sheet. */
  onHome: () => void;
  onCastOff: () => void;
  onAgain: () => void;
  onShare: () => void;
  onGhostToggle: () => void;
  onHelmPress: (button: HelmButton, pointerId: number) => void;
  onHelmRelease: (pointerId: number) => void;
};

/** What the home and briefing sheet show. */
export type SheetView = {
  stamp: string;
  stampKind: 'daily' | 'practice' | 'offline';
  date: string | null;
  title: string;
  route: string;
  mission: string;
  world: VoyageSimConfig;
  hazards: string[];
  difficulty: string;
  cargoIds: readonly CargoId[];
  objective: string;
  best: string;
  yesterday: string | null;
  journal: string | null;
  note: string | null;
  /** The personal-best ghost, in one sentence (null where none applies). */
  ghost: string | null;
  /** The day's Captain's Contract, shown with the objective (null for a practice voyage). */
  contract: ContractView | null;
  /** Primary button, and which buttons to show under it. */
  primary: string;
  actions: ReadonlyArray<{ id: 'practice' | 'classic' | 'journal' | 'back'; label: string }>;
};

/** What the briefing says about a Captain's Contract, and where its buoy is for the route picture. */
export type ContractView = { title: string; label: string; marker: ContractMarker | null };

export type PracticeView = { id: string; name: string; meta: string; best: string };

export type ResultView = {
  stamp: string;
  stars: Stars;
  won: boolean;
  title: string;
  sub: string;
  newBest: boolean;
  /** Score lines (label, value). */
  lines: ReadonlyArray<{ label: string; value: string; total?: boolean }>;
  objective: { label: string; met: boolean };
  /** The Captain's Contract result, kept apart from the voyage's own result (null where there is none to show). */
  contract: { title: string; label: string; met: boolean } | null;
  tip: string;
  best: string;
  shareText: string;
  canShare: boolean;
};

export type DockView = {
  /** Metres from the berth's stop point (negative once past it). */
  toGo: number;
  speedOk: boolean;
  headingOk: boolean;
  positionOk: boolean;
  fraction: number;
  aligned: boolean;
};

/** The contract chip on the helm: what is asked and how it stands. */
export type ContractHud = { text: string; state: 'open' | 'done' | 'failed' };

/** The ghost's chip and toggle on the helm. */
export type GhostHud = { available: boolean; on: boolean; gap: string | null };

export type HudView = {
  /** 0..1 along the river. */
  progress: number;
  toGoMetres: number;
  speed: number;
  hullPercent: number;
  /** Marks on the progress bar, 0..1 (hazards) with a kind for colour. */
  warning: string | null;
  dock: DockView | null;
  brakeOn: boolean;
  steer: -1 | 0 | 1;
};

const SVG = 'http://www.w3.org/2000/svg';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const button = (className: string, label: string, aria?: string): HTMLButtonElement => {
  const b = el('button', className, label);
  b.type = 'button';
  if (aria) b.setAttribute('aria-label', aria);
  return b;
};

/**
 * The voyage's screens, built with the DOM API (no HTML strings) and styled by
 * voyage.css in the same paper-and-ink look as the classic sheets. A view only:
 * the app pushes what to show and gets choices back through the handlers.
 */
export class VoyageUi {
  readonly #handlers: VoyageHandlers;
  readonly #home = el('section', 'sheet voyage-sheet');
  readonly #practice = el('section', 'sheet voyage-sheet');
  readonly #journal = el('section', 'sheet voyage-sheet');
  readonly #result = el('section', 'sheet voyage-sheet');
  readonly #hud = el('div', 'voyage-hud');
  readonly #bar = el('div', 'voyage-bar');
  readonly #barFill = el('div', 'voyage-bar-fill');
  readonly #barBoat = el('div', 'voyage-bar-boat');
  readonly #barText = el('p', 'voyage-bar-text');
  readonly #speed = el('p', 'voyage-chip voyage-speed');
  readonly #hull = el('p', 'voyage-chip voyage-hull');
  readonly #hullFill = el('span', 'voyage-hull-fill');
  readonly #warning = el('p', 'voyage-warning');
  readonly #dock = el('div', 'voyage-dock');
  readonly #dockRing = document.createElementNS(SVG, 'circle');
  readonly #dockText = el('p', 'voyage-dock-text');
  readonly #dockChecks = new Map<string, HTMLElement>();
  readonly #castOff = button('btn-primary voyage-castoff', 'Cast off');
  readonly #helm = el('div', 'voyage-helm');
  readonly #helmButtons = new Map<HelmButton, HTMLButtonElement>();
  readonly #hint = el('p', 'voyage-hint', 'A / D or arrows steer. Space brakes.');
  readonly #ghostBtn = button('voyage-chip voyage-ghost-btn', 'Personal best: on');
  readonly #ghostGap = el('p', 'voyage-chip voyage-ghost-gap');
  #lastGhost = '';
  readonly #contractChip = el('p', 'voyage-chip voyage-contract-chip');
  #lastContract = '';
  #shareTextArea: HTMLTextAreaElement | null = null;
  #shareNote: HTMLElement | null = null;
  #lastWarning = '';
  #lastView = '';
  #hintTimer = 0;

  constructor(handlers: VoyageHandlers) {
    this.#handlers = handlers;
    for (const sheet of [this.#home, this.#practice, this.#journal, this.#result]) {
      sheet.hidden = true;
      sheet.setAttribute('aria-modal', 'false');
    }
    this.#buildHud();
    document.body.append(this.#home, this.#practice, this.#journal, this.#result, this.#hud);
    this.setHud(false);
  }

  // ------------------------------------------------------------ sheets

  hideSheets(): void {
    for (const sheet of [this.#home, this.#practice, this.#journal, this.#result]) sheet.hidden = true;
  }

  hasFocus(): boolean {
    const a = document.activeElement;
    return a !== null && [this.#home, this.#practice, this.#journal, this.#result].some((s) => s.contains(a));
  }

  showSheet(v: SheetView): void {
    this.hideSheets();
    const ticket = el('div', 'ticket ticket-voyage');
    const stamp = el('p', `ticket-stamp${v.stampKind === 'offline' ? ' is-offline' : v.stampKind === 'practice' ? ' ticket-stamp-practice' : ''}`, v.stamp);
    const head = el('div', 'ticket-head');
    head.append(stamp);
    if (v.date) head.append(el('p', 'ticket-date', v.date));
    const title = el('h1', 'ticket-title voyage-title', v.title);
    title.id = 'voyage-title';
    const route = el('p', 'voyage-route', v.route);
    const canvas = el('canvas', 'voyage-preview');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Route preview. ${v.hazards.join(', ')}.`);
    canvas.width = 640;
    canvas.height = 150;
    const ctx = canvas.getContext('2d');
    if (ctx) drawPreview(ctx, previewGeometry(v.world, { width: 640, height: 150, margin: 14 }, v.contract?.marker ?? null), 640, 150);
    const chips = el('ul', 'voyage-chips');
    chips.setAttribute('aria-label', 'Hazards on this river');
    for (const h of [...v.hazards, v.difficulty]) chips.append(el('li', 'voyage-tag', h));
    const cargo = el('ul', 'cargo-strip');
    cargo.setAttribute('aria-label', 'Cargo');
    for (const id of v.cargoIds) {
      const def = getCargoDef(id);
      const li = el('li', def.traits ? 'cargo-chip is-special' : 'cargo-chip', def.emoji);
      li.setAttribute('role', 'img');
      li.setAttribute('aria-label', `${def.name}, ${def.mass} kg${def.traits ? `, ${def.traits.join(', ')}` : ''}`);
      cargo.append(li);
    }
    const goal = el('p', 'voyage-goal');
    goal.append(el('strong', undefined, 'Objective: '), document.createTextNode(v.objective));
    const contract = v.contract ? this.#contractBlock(v.contract) : null;
    const status = el('div', 'home-status');
    status.append(el('p', 'home-status-text', v.best));
    if (v.yesterday) status.append(el('p', 'home-yesterday', v.yesterday));
    if (v.journal) status.append(el('p', 'home-yesterday', v.journal));
    if (v.ghost) status.append(el('p', 'home-yesterday voyage-ghost-line', v.ghost));
    // Two columns on a wide, short screen (the river on the left, the plan on the right); one column otherwise.
    const colA = el('div', 'sheet-col sheet-col-a');
    const colB = el('div', 'sheet-col sheet-col-b');
    colA.append(head, title, route, canvas, chips);
    colB.append(el('p', 'ticket-lede', v.mission), cargo, goal);
    if (contract) colB.append(contract);
    colB.append(status);
    if (v.note) {
      const note = el('p', 'ticket-note', v.note);
      note.setAttribute('role', 'status');
      colB.append(note);
    }
    const play = button('btn-primary', v.primary);
    play.addEventListener('click', () => this.#handlers.onPlay());
    // Pinned to the bottom of the sheet, so a short screen never makes the main action a scroll away.
    const playBar = el('div', 'briefing-play');
    playBar.append(play);
    colB.append(playBar);
    for (const a of v.actions) {
      const b = button('btn-secondary', a.label);
      b.addEventListener('click', () => {
        if (a.id === 'practice') this.#handlers.onPractice();
        else if (a.id === 'classic') this.#handlers.onClassic();
        else if (a.id === 'journal') this.#handlers.onJournal();
        else this.#handlers.onHome();
      });
      colB.append(b);
    }
    colB.append(el('p', 'ticket-fine', 'Scores are saved on this device only.'));
    ticket.append(colA, colB);
    this.#home.replaceChildren(ticket);
    this.#home.setAttribute('aria-labelledby', 'voyage-title');
    this.#home.hidden = false;
    play.focus({ preventScroll: true });
  }

  showPractice(entries: readonly PracticeView[]): void {
    this.hideSheets();
    const ticket = el('div', 'ticket');
    const list = el('ul', 'practice-list');
    for (const e of entries) {
      const li = el('li');
      const b = el('button', 'practice-item');
      b.type = 'button';
      b.append(el('span', 'practice-icon', '⛵'), el('span', 'practice-name', e.name), el('span', 'practice-meta', e.meta), el('span', 'practice-best', e.best));
      b.addEventListener('click', () => this.#handlers.onPickPractice(e.id));
      li.append(b);
      list.append(li);
    }
    const back = button('btn-secondary', 'Back');
    back.addEventListener('click', () => this.#handlers.onHome());
    ticket.append(
      el('p', 'ticket-stamp ticket-stamp-practice', 'Practice voyages'),
      el('h2', 'ticket-title', 'Pick a river'),
      el('p', 'ticket-lede', 'The same river and cargo every time. Practice scores are kept apart from the daily voyage and can be tried as often as you like.'),
      list,
      back
    );
    this.#practice.replaceChildren(ticket);
    this.#practice.hidden = false;
    (list.querySelector('button') ?? back).focus({ preventScroll: true });
  }

  showJournal(entries: readonly JournalEntry[], summary: JournalSummary): void {
    this.hideSheets();
    const ticket = el('div', 'ticket');
    const list = el('ul', 'ticket-lines voyage-journal');
    for (const e of entries.slice(0, 30)) {
      const li = el('li', 'ticket-line');
      li.append(
        el('span', 'ticket-line-name', `${e.dateKey} · ${e.theme}`),
        el('span', 'ticket-line-value', e.score > 0 ? `${e.score} ${starsText(e.stars)}${e.objective ? ' ✓' : ''}${e.contract ? ' ◆' : ''}` : 'not delivered')
      );
      list.append(li);
    }
    if (entries.length === 0) list.append(el('li', 'ticket-fine', 'No voyages yet. Your first one will be written here.'));
    const back = button('btn-secondary', 'Back');
    back.addEventListener('click', () => this.#handlers.onHome());
    ticket.append(
      el('p', 'ticket-stamp', 'Voyage journal'),
      el('h2', 'ticket-title', 'Days at sea'),
      el('p', 'ticket-lede', `${summary.days} ${summary.days === 1 ? 'day' : 'days'} sailed · ${summary.cleared} delivered · ${summary.objectives} objectives met · ${summary.contracts} contracts met · best ${summary.bestScore}. Missing a day takes nothing away.`),
      list,
      back
    );
    this.#journal.replaceChildren(ticket);
    this.#journal.hidden = false;
    back.focus({ preventScroll: true });
  }

  showResult(v: ResultView): void {
    this.hideSheets();
    this.#result.classList.toggle('is-win', v.won);
    this.#result.classList.toggle('is-loss', !v.won);
    const ticket = el('div', 'ticket ticket-result');
    const stars = el('p', 'ticket-stars', '★'.repeat(v.stars) + '☆'.repeat(3 - v.stars));
    stars.setAttribute('role', 'img');
    stars.setAttribute('aria-label', `${v.stars} of 3 stars`);
    const lines = el('ul', 'ticket-lines');
    for (const l of v.lines) {
      const li = el('li', l.total ? 'ticket-line is-total' : 'ticket-line');
      li.append(el('span', 'ticket-line-name', l.label), el('span', 'ticket-line-value', l.value));
      lines.append(li);
    }
    // The voyage's own objective and the Captain's Contract are two separate results, each with its state in words and a mark, not colour alone.
    const cards = el('div', 'result-cards');
    cards.append(this.#resultCard('objective', v.objective.met, 'Objective', v.objective.label));
    if (v.contract) cards.append(this.#resultCard('contract', v.contract.met, "Captain's contract", `${v.contract.title}. ${v.contract.label}.`));
    const again = button('btn-primary', v.won ? 'Sail again' : 'Try again');
    again.addEventListener('click', () => this.#handlers.onAgain());
    const row = el('div', 'result-row');
    const share = button('btn-secondary', 'Share');
    share.disabled = !v.canShare;
    share.addEventListener('click', () => this.#handlers.onShare());
    const journal = button('btn-secondary', 'Journal', 'Open the voyage journal');
    journal.addEventListener('click', () => this.#handlers.onJournal());
    const home = button('btn-secondary', 'Home');
    home.addEventListener('click', () => this.#handlers.onHome());
    row.append(share, journal, home);
    const note = el('p', 'share-note');
    note.setAttribute('role', 'status');
    const area = el('textarea', 'share-text');
    area.readOnly = true;
    area.rows = 12;
    area.hidden = true;
    area.value = v.shareText;
    area.setAttribute('aria-label', 'Your result, to copy');
    this.#shareNote = note;
    this.#shareTextArea = area;
    // Left: the outcome. Right: the numbers and what to do next. One column on a portrait phone.
    const colA = el('div', 'sheet-col sheet-col-a');
    const colB = el('div', 'sheet-col sheet-col-b');
    colA.append(el('p', 'ticket-stamp', v.stamp), stars);
    if (v.newBest) colA.append(el('p', 'ticket-badge', '★ New personal best'));
    colA.append(el('h2', 'ticket-title', v.title), el('p', 'ticket-lede', v.sub));
    // The score is the number a player looks for first; repeat it above the fold, where a phone's list would push it down.
    const total = v.lines.find((l) => l.total);
    if (total) {
      const score = el('p', 'ticket-score');
      score.append(el('span', 'ticket-score-label', total.label), el('strong', 'ticket-score-value', total.value));
      colA.append(score);
    }
    colA.append(cards);
    // The buttons stay pinned to the bottom of the sheet while the numbers scroll, so a phone never hides "Try again".
    const actions = el('div', 'result-actions');
    actions.append(note, again, row);
    colB.append(lines);
    if (v.tip) colB.append(el('p', 'ticket-tip', v.tip));
    colB.append(el('p', 'ticket-best', v.best), actions, area);
    ticket.append(colA, colB);
    this.#result.replaceChildren(ticket);
    this.#result.hidden = false;
    again.focus({ preventScroll: true });
  }

  /** A met-or-missed card: a mark, the name, the state in words, then what was asked. */
  #resultCard(kind: 'objective' | 'contract', met: boolean, heading: string, body: string): HTMLElement {
    const card = el('div', `result-card result-card-${kind} ${met ? 'is-met' : 'is-missed'}`);
    const head = el('p', 'result-card-head');
    const mark = kind === 'contract' ? (met ? '◆' : '◇') : met ? '✓' : '✕';
    const markEl = el('span', 'result-card-mark', mark);
    markEl.setAttribute('aria-hidden', 'true');
    head.append(markEl, el('span', 'result-card-title', heading), el('span', 'result-card-state', met ? 'Met' : 'Missed'));
    card.append(head, el('p', 'result-card-body', body));
    return card;
  }

  setShareOutcome(outcome: ShareOutcome): void {
    if (!this.#shareNote || !this.#shareTextArea) return;
    this.#shareNote.textContent = outcome === 'manual' ? 'Copy your result from the box.' : outcome === 'clipboard' ? 'Copied.' : 'Shared.';
    this.#shareTextArea.hidden = outcome !== 'manual';
    if (outcome === 'manual') this.#shareTextArea.select();
  }

  hideResult(): void {
    this.#result.hidden = true;
  }

  // ------------------------------------------------------------ hud

  #buildHud(): void {
    this.#hud.hidden = true;
    this.#bar.setAttribute('role', 'progressbar');
    this.#bar.setAttribute('aria-label', 'Progress along the river');
    this.#bar.setAttribute('aria-valuemin', '0');
    this.#bar.setAttribute('aria-valuemax', '100');
    this.#bar.append(this.#barFill, this.#barBoat);
    const top = el('div', 'voyage-top');
    top.append(this.#bar, this.#barText);
    this.#hull.append(el('span', 'voyage-chip-label', 'Hull'), this.#hullFill);
    const chips = el('div', 'voyage-chips-row');
    this.#ghostBtn.setAttribute('aria-pressed', 'true');
    this.#ghostBtn.hidden = true;
    this.#ghostBtn.addEventListener('click', () => this.#handlers.onGhostToggle());
    this.#ghostGap.hidden = true;
    this.#ghostGap.setAttribute('role', 'status');
    this.#contractChip.hidden = true;
    this.#contractChip.setAttribute('role', 'status');
    chips.append(this.#speed, this.#hull, this.#ghostBtn, this.#ghostGap, this.#contractChip);
    this.#warning.setAttribute('role', 'status');
    this.#warning.setAttribute('aria-live', 'polite');

    // Docking panel: what is still wrong, and the hold ring.
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('class', 'voyage-dock-ring');
    svg.setAttribute('aria-hidden', 'true');
    const track = document.createElementNS(SVG, 'circle');
    track.setAttribute('cx', '50');
    track.setAttribute('cy', '50');
    track.setAttribute('r', '44');
    track.setAttribute('class', 'voyage-dock-track');
    this.#dockRing.setAttribute('cx', '50');
    this.#dockRing.setAttribute('cy', '50');
    this.#dockRing.setAttribute('r', '44');
    this.#dockRing.setAttribute('class', 'voyage-dock-fill');
    svg.append(track, this.#dockRing);
    const checks = el('ul', 'voyage-dock-checks');
    for (const [key, label] of [
      ['speed', 'Slow'],
      ['heading', 'Straight'],
      ['position', 'On the mark'],
    ] as const) {
      const li = el('li', 'voyage-dock-check', label);
      this.#dockChecks.set(key, li);
      checks.append(li);
    }
    this.#dock.append(svg, this.#dockText, checks);
    this.#dock.hidden = true;

    this.#castOff.addEventListener('click', () => this.#handlers.onCastOff());
    this.#castOff.hidden = true;

    for (const [id, label, aria] of [
      ['left', '◀', 'Steer left'],
      ['brake', 'Brake', 'Brake'],
      ['right', '▶', 'Steer right'],
    ] as const) {
      const b = button(`voyage-helm-btn voyage-helm-${id}`, label, aria);
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          b.setPointerCapture(e.pointerId);
        } catch {
          // A pointer that is already gone cannot be captured; the press still counts until it ends.
        }
        this.#handlers.onHelmPress(id, e.pointerId);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        b.addEventListener(type, (e) => this.#handlers.onHelmRelease(e.pointerId));
      }
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      this.#helmButtons.set(id, b);
      this.#helm.append(b);
    }
    this.#hud.append(top, chips, this.#warning, this.#dock, this.#castOff, this.#hint, this.#helm);
  }

  /** Show the voyage overlay (progress, helm). `phase`: loading shows nothing; ready shows Cast off; sailing shows everything. */
  setPhase(phase: 'off' | 'loading' | 'ready' | 'sailing'): void {
    this.#hud.hidden = phase === 'off' || phase === 'loading';
    this.#castOff.hidden = phase !== 'ready';
    this.#helm.hidden = phase !== 'sailing';
    this.#hint.hidden = phase !== 'sailing';
    document.body.classList.toggle('voyage-run', phase !== 'off');
    document.body.classList.toggle('voyage-sailing', phase === 'sailing' || phase === 'ready');
    if (phase === 'ready') this.#castOff.focus({ preventScroll: true });
    // The key hint is only for the first few seconds of a sailing.
    window.clearTimeout(this.#hintTimer);
    this.#hint.classList.remove('is-faded');
    if (phase === 'sailing') this.#hintTimer = window.setTimeout(() => this.#hint.classList.add('is-faded'), 7000);
    if (phase !== 'sailing') {
      this.#dock.hidden = true;
      this.#warning.textContent = '';
      this.#lastWarning = '';
    }
  }

  setHud(visible: boolean): void {
    this.#hud.hidden = !visible;
  }

  /** The briefing's contract block: its name, what to do, and that it never touches the score. */
  #contractBlock(c: ContractView): HTMLElement {
    const p = el('p', 'voyage-goal voyage-contract');
    p.append(el('strong', undefined, "Captain's contract: "), document.createTextNode(`${c.title}. ${c.label}.`));
    p.append(el('span', 'voyage-contract-note', 'Optional. It never changes your score.'));
    return p;
  }

  /** Show the contract chip on the helm (null hides it). */
  setContract(v: ContractHud | null): void {
    const key = v ? `${v.state}|${v.text}` : '';
    if (key === this.#lastContract) return;
    this.#lastContract = key;
    this.#contractChip.hidden = v === null;
    this.#contractChip.textContent = v?.text ?? '';
    this.#contractChip.classList.toggle('is-done', v?.state === 'done');
    this.#contractChip.classList.toggle('is-failed', v?.state === 'failed');
  }

  /** Show or hide the ghost's toggle and its gap to the live ferry. */
  setGhost(v: GhostHud): void {
    const key = `${v.available}|${v.on}|${v.gap ?? ''}`;
    if (key === this.#lastGhost) return;
    this.#lastGhost = key;
    this.#ghostBtn.hidden = !v.available;
    this.#ghostBtn.textContent = v.on ? 'Personal best: on' : 'Personal best: off';
    this.#ghostBtn.setAttribute('aria-pressed', String(v.on));
    this.#ghostBtn.setAttribute('aria-label', v.on ? 'Hide your personal best ghost ferry' : 'Show your personal best ghost ferry');
    this.#ghostGap.hidden = !v.available || !v.on || v.gap === null;
    this.#ghostGap.textContent = v.gap ?? '';
  }

  updateHud(v: HudView): void {
    const pct = Math.round(Math.min(1, Math.max(0, v.progress)) * 100);
    const key = `${pct}|${Math.round(v.toGoMetres)}|${v.speed.toFixed(1)}|${Math.round(v.hullPercent)}`;
    if (key !== this.#lastView) {
      this.#lastView = key;
      this.#barFill.style.width = `${pct}%`;
      this.#barBoat.style.left = `${pct}%`;
      this.#bar.setAttribute('aria-valuenow', String(pct));
      this.#barText.textContent = v.toGoMetres > 1 ? `${Math.round(v.toGoMetres)} m to go` : 'At the quay';
      this.#speed.textContent = `${v.speed.toFixed(1)} m/s`;
      this.#hullFill.style.setProperty('--hull', `${Math.max(0, Math.min(100, v.hullPercent))}%`);
      this.#hull.setAttribute('aria-label', `Hull ${Math.round(v.hullPercent)} percent`);
      this.#hull.classList.toggle('is-low', v.hullPercent <= 40);
    }
    const w = v.warning ?? '';
    if (w !== this.#lastWarning) {
      this.#lastWarning = w;
      this.#warning.textContent = w;
      this.#warning.classList.toggle('is-on', w !== '');
    }
    const d = v.dock;
    this.#dock.hidden = d === null;
    if (d) {
      this.#dock.classList.toggle('is-aligned', d.aligned);
      this.#dockRing.setAttribute('stroke-dasharray', `${(2 * Math.PI * 44).toFixed(1)}`);
      this.#dockRing.setAttribute('stroke-dashoffset', `${((1 - Math.min(1, d.fraction)) * 2 * Math.PI * 44).toFixed(1)}`);
      this.#dockText.textContent = d.aligned ? 'Hold it…' : d.toGo > 8 ? `Berth in ${Math.round(d.toGo)} m` : d.toGo < -1 ? 'Too far in' : 'Line up';
      for (const [k, ok] of [
        ['speed', d.speedOk],
        ['heading', d.headingOk],
        ['position', d.positionOk],
      ] as const) {
        this.#dockChecks.get(k)?.classList.toggle('is-ok', ok);
      }
    }
    this.#helmButtons.get('left')?.setAttribute('aria-pressed', String(v.steer < 0));
    this.#helmButtons.get('right')?.setAttribute('aria-pressed', String(v.steer > 0));
    this.#helmButtons.get('brake')?.setAttribute('aria-pressed', String(v.brakeOn));
    for (const [id, b] of this.#helmButtons) {
      b.classList.toggle('is-down', id === 'left' ? v.steer < 0 : id === 'right' ? v.steer > 0 : v.brakeOn);
    }
  }
}
