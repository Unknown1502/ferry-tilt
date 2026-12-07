import { getCargoDef } from '../../shared/game/cargo';
import type { DailyChallenge, PlayableChallenge } from '../../shared/game/daily';
import type { DayRecord } from '../progress/history';
import { dayStatus } from '../progress/history';
import { cargoSummary, seaBrief, starsText, statusText } from './briefing';

export type MenuHandlers = {
  /** Home: play the day (the official challenge, or offline practice of it). */
  onPlayDaily: () => void;
  onOpenPractice: () => void;
  /** Leave the classic challenge for the daily voyage. */
  onVoyage: () => void;
  onPickPractice: (id: string) => void;
  onHome: () => void;
};

export type HomeView = {
  challenge: DailyChallenge;
  /** Why this is not the official challenge (offline), or null when it is. */
  note: string | null;
  record: DayRecord;
  /** Yesterday's daily result on this device, if it was played. */
  yesterday: { name: string; record: DayRecord } | null;
};

export type PracticeEntry = { set: PlayableChallenge; record: DayRecord };

const byId = <T extends HTMLElement>(id: string, type: new () => T): T => {
  const el = document.getElementById(id);
  if (!(el instanceof type)) throw new Error(`Menu element #${id} missing`);
  return el;
};

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "4 Dec 2026" for a UTC date key. */
export const formatDateKey = (dateKey: string): string => DATE.format(new Date(`${dateKey}T00:00:00Z`));

/** "Best 640 ★☆☆", "2 tries, not delivered" or "Not played": a record without the word today. */
export const bestText = (r: DayRecord): string => {
  switch (dayStatus(r)) {
    case 'new':
      return 'Not played';
    case 'attempted':
      return `${r.attempts} ${r.attempts === 1 ? 'try' : 'tries'}, not delivered`;
    case 'cleared':
      return `Best ${r.bestScore} ${starsText(r.bestStars)}`;
  }
};

/**
 * The home (daily challenge) and practice sheets. A view only: the app pushes
 * what to show and gets the player's choices back through the handlers.
 */
export class Menus {
  readonly #home = byId('home', HTMLElement);
  readonly #homeStamp = byId('home-stamp', HTMLParagraphElement);
  readonly #homeDate = byId('home-date', HTMLParagraphElement);
  readonly #homeTitle = byId('home-title', HTMLHeadingElement);
  readonly #homeSea = byId('home-sea', HTMLParagraphElement);
  readonly #homeMission = byId('home-mission', HTMLParagraphElement);
  readonly #homeCargo = byId('home-cargo', HTMLUListElement);
  readonly #homeCargoNote = byId('home-cargo-note', HTMLParagraphElement);
  readonly #homeStatus = byId('home-status', HTMLParagraphElement);
  readonly #homeYesterday = byId('home-yesterday', HTMLParagraphElement);
  readonly #homeNote = byId('home-note', HTMLParagraphElement);
  readonly #homePlay = byId('home-play', HTMLButtonElement);
  readonly #homePractice = byId('home-practice', HTMLButtonElement);
  readonly #practice = byId('practice', HTMLElement);
  readonly #practiceList = byId('practice-list', HTMLUListElement);

  constructor(handlers: MenuHandlers) {
    this.#homePlay.addEventListener('click', () => handlers.onPlayDaily());
    this.#homePractice.addEventListener('click', () => handlers.onOpenPractice());
    byId('home-voyage', HTMLButtonElement).addEventListener('click', () => handlers.onVoyage());
    byId('practice-back', HTMLButtonElement).addEventListener('click', () => handlers.onHome());
    this.#practiceList.addEventListener('click', (e) => {
      const button = e.target instanceof Element ? e.target.closest('button[data-id]') : null;
      const id = button instanceof HTMLButtonElement ? button.dataset.id : undefined;
      if (id) handlers.onPickPractice(id);
    });
  }

  showHome(v: HomeView): void {
    const c = v.challenge;
    const offline = v.note !== null;
    const sea = seaBrief(c.sea);
    this.#homeStamp.textContent = offline ? 'Offline practice' : 'Daily challenge';
    this.#homeStamp.classList.toggle('is-offline', offline);
    this.#homeDate.textContent = `Day ${c.dayNumber} · ${formatDateKey(c.dateKey)}`;
    this.#homeTitle.textContent = c.name;
    this.#homeSea.textContent = `${sea.icon} ${sea.chip} · ${c.difficulty.label}`;
    this.#homeMission.textContent = c.mission;
    this.#homeCargo.replaceChildren(
      ...c.cargoIds.map((id) => {
        const def = getCargoDef(id);
        const li = document.createElement('li');
        li.className = def.traits ? 'cargo-chip is-special' : 'cargo-chip';
        li.textContent = def.emoji;
        li.setAttribute('aria-label', `${def.name}, ${def.mass} kg${def.traits ? `, ${def.traits.join(', ')}` : ''}`);
        li.setAttribute('role', 'img');
        return li;
      })
    );
    this.#homeCargoNote.textContent = cargoSummary(c.cargoIds);
    // Offline runs are practice: never describe them as today's daily standing.
    this.#homeStatus.textContent = offline ? `Offline: ${bestText(v.record)}.` : statusText(v.record);
    this.#homeNote.textContent = v.note ?? '';
    this.#homeNote.hidden = !offline;
    const y = v.yesterday;
    this.#homeYesterday.hidden = y === null;
    if (y) {
      this.#homeYesterday.textContent =
        y.record.bestScore > 0
          ? `Yesterday, ${y.name}: ${y.record.bestScore} ${starsText(y.record.bestStars)}`
          : `Yesterday, ${y.name}: not delivered.`;
    }
    this.#homePlay.textContent = offline ? 'Play offline practice' : "Play today's challenge";
    this.#homePlay.disabled = false;
    this.#homePractice.disabled = false;
    this.#practice.hidden = true;
    this.#home.hidden = false;
    this.#homePlay.focus({ preventScroll: true });
  }

  showPractice(entries: readonly PracticeEntry[]): void {
    this.#practiceList.replaceChildren(
      ...entries.map(({ set, record }) => {
        const sea = seaBrief(set.sea);
        const li = document.createElement('li');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'practice-item';
        btn.dataset.id = set.id;
        const icon = document.createElement('span');
        icon.className = 'practice-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = sea.icon;
        const name = document.createElement('span');
        name.className = 'practice-name';
        name.textContent = set.name;
        const meta = document.createElement('span');
        meta.className = 'practice-meta';
        meta.textContent = `${sea.chip} · ${set.difficulty.label}`;
        const best = document.createElement('span');
        best.className = 'practice-best';
        best.textContent = bestText(record);
        btn.append(icon, name, meta, best);
        li.append(btn);
        return li;
      })
    );
    this.#home.hidden = true;
    this.#practice.hidden = false;
    const first = this.#practiceList.querySelector('button');
    (first ?? byId('practice-back', HTMLButtonElement)).focus({ preventScroll: true });
  }

  hide(): void {
    this.#home.hidden = true;
    this.#practice.hidden = true;
  }

  /** True when keyboard focus is inside the home or practice sheet. */
  hasFocus(): boolean {
    const active = document.activeElement;
    return active !== null && (this.#home.contains(active) || this.#practice.contains(active));
  }
}
