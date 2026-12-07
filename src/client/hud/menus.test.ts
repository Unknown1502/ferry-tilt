// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import html from '../game.html?raw';
import { Menus, type MenuHandlers } from './menus';
import { getDailyChallenge } from '../../shared/game/daily';
import { PRACTICE_SETS } from '../../shared/game/practice';
import type { DayRecord } from '../progress/history';

const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';
const el = (id: string): HTMLElement => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e;
};
const EMPTY: DayRecord = { attempts: 0, wins: 0, bestScore: 0, bestStars: 0 };
const today = getDailyChallenge('2026-12-04');

const make = () => {
  const handlers: MenuHandlers = { onPlayDaily: vi.fn(), onOpenPractice: vi.fn(), onVoyage: vi.fn(), onPickPractice: vi.fn(), onHome: vi.fn() };
  return { menus: new Menus(handlers), handlers };
};

beforeEach(() => {
  document.body.innerHTML = body;
});

describe('home screen', () => {
  it('is the first screen, shipped waiting for the day with Play disabled', () => {
    expect(el('home').hidden).toBe(false);
    expect((el('home-play') as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows today's challenge: name, date, condition, mission, cargo and status", () => {
    const { menus } = make();
    menus.showHome({ challenge: today, note: null, record: EMPTY, yesterday: null });
    expect(el('home-title').textContent).toBe('Wet Deck');
    expect(el('home-date').textContent).toBe('Day 4 · 4 Dec 2026');
    expect(el('home-sea').textContent).toContain('Wet deck');
    expect(el('home-sea').textContent).toContain('Choppy');
    expect(el('home-mission').textContent).toBe(today.mission);
    expect(el('home-cargo').children).toHaveLength(7);
    expect(el('home-cargo-note').textContent).toMatch(/^7 items/);
    expect(el('home-cargo-note').textContent).toContain('Heavy Ballast');
    expect(el('home-status').textContent).toBe('New today: not played yet.');
    expect(el('home-play').textContent).toBe("Play today's challenge");
    expect((el('home-play') as HTMLButtonElement).disabled).toBe(false);
    expect(el('home-note').hidden).toBe(true);
    expect(el('home-stamp').textContent).toBe('Daily challenge');
  });

  it("marks special cargo in the strip so its personality shows before play", () => {
    const { menus } = make();
    menus.showHome({ challenge: today, note: null, record: EMPTY, yesterday: null });
    const special = [...el('home-cargo').querySelectorAll('.is-special')];
    expect(special.map((li) => li.getAttribute('aria-label'))).toEqual(['Heavy Ballast, 120 kg, ballast']);
  });

  it("shows today's best and yesterday's result when there are some", () => {
    const { menus } = make();
    menus.showHome({
      challenge: today,
      note: null,
      record: { attempts: 3, wins: 1, bestScore: 812, bestStars: 2 },
      yesterday: { name: 'Rogue Rollers', record: { attempts: 1, wins: 1, bestScore: 700, bestStars: 1 } },
    });
    expect(el('home-status').textContent).toBe('Completed: best 812 ★★☆ in 3 tries.');
    expect(el('home-yesterday').hidden).toBe(false);
    expect(el('home-yesterday').textContent).toBe('Yesterday, Rogue Rollers: 700 ★☆☆');
  });

  it("says yesterday was played without a delivery, and hides the line when it wasn't played", () => {
    const { menus } = make();
    menus.showHome({ challenge: today, note: null, record: EMPTY, yesterday: { name: 'Rogue Rollers', record: { attempts: 2, wins: 0, bestScore: 0, bestStars: 0 } } });
    expect(el('home-yesterday').textContent).toBe('Yesterday, Rogue Rollers: not delivered.');
    menus.showHome({ challenge: today, note: null, record: EMPTY, yesterday: null });
    expect(el('home-yesterday').hidden).toBe(true);
  });

  it('labels an offline day as offline practice, never as the daily challenge', () => {
    const { menus } = make();
    menus.showHome({ challenge: today, note: "Couldn't get today's date from Reddit, so this is offline practice.", record: EMPTY, yesterday: null });
    expect(el('home-note').hidden).toBe(false);
    expect(el('home-note').textContent).toMatch(/offline practice/);
    expect(el('home-stamp').textContent).toBe('Offline practice');
    expect(el('home-play').textContent).toBe('Play offline practice');
    expect(el('home-status').textContent).not.toMatch(/today/i);
  });

  it('sends Play and Practice to their handlers', () => {
    const { menus, handlers } = make();
    menus.showHome({ challenge: today, note: null, record: EMPTY, yesterday: null });
    el('home-play').click();
    el('home-practice').click();
    expect(handlers.onPlayDaily).toHaveBeenCalledTimes(1);
    expect(handlers.onOpenPractice).toHaveBeenCalledTimes(1);
  });

  it('puts focus on Play so a keyboard player can start at once', () => {
    const { menus } = make();
    menus.showHome({ challenge: today, note: null, record: EMPTY, yesterday: null });
    expect(document.activeElement?.id).toBe('home-play');
    expect(menus.hasFocus()).toBe(true);
  });
});

describe('practice screen', () => {
  it('lists every drill with its condition and best, and opens the one picked', () => {
    const { menus, handlers } = make();
    menus.showPractice(PRACTICE_SETS.map((set, i) => ({ set, record: i === 1 ? { attempts: 2, wins: 1, bestScore: 640, bestStars: 1 } : EMPTY })));
    expect(el('home').hidden).toBe(true);
    expect(el('practice').hidden).toBe(false);
    const buttons = [...el('practice-list').querySelectorAll('button')];
    expect(buttons).toHaveLength(PRACTICE_SETS.length);
    expect(buttons[0]?.textContent).toContain('Harbour Practice');
    expect(buttons[0]?.textContent).toContain('Calm');
    expect(buttons[0]?.textContent).toContain('Not played');
    expect(buttons[1]?.textContent).toContain('Best 640 ★☆☆');
    buttons[2]?.click();
    expect(handlers.onPickPractice).toHaveBeenCalledWith(PRACTICE_SETS[2]?.id);
  });

  it('goes back home', () => {
    const { menus, handlers } = make();
    menus.showPractice([]);
    el('practice-back').click();
    expect(handlers.onHome).toHaveBeenCalledTimes(1);
  });

  it('shows one menu at a time, and hides both for play', () => {
    const { menus } = make();
    menus.showHome({ challenge: today, note: null, record: EMPTY, yesterday: null });
    menus.showPractice([]);
    expect(el('home').hidden).toBe(true);
    menus.hide();
    expect(el('practice').hidden).toBe(true);
    expect(el('home').hidden).toBe(true);
  });
});
