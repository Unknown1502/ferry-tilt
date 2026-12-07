// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoyageUi, type ResultView, type VoyageHandlers } from './voyageUi';

const handlers = (): VoyageHandlers => ({
  onPlay: vi.fn(),
  onPractice: vi.fn(),
  onClassic: vi.fn(),
  onJournal: vi.fn(),
  onPickPractice: vi.fn(),
  onHome: vi.fn(),
  onCastOff: vi.fn(),
  onAgain: vi.fn(),
  onShare: vi.fn(),
  onGhostToggle: vi.fn(),
  onHelmPress: vi.fn(),
  onHelmRelease: vi.fn(),
});

const result = (over: Partial<ResultView> = {}): ResultView => ({
  stamp: 'Daily voyage · Day 9',
  stars: 2,
  won: true,
  title: 'Delivered',
  sub: 'She berthed with every item aboard.',
  newBest: false,
  lines: [
    { label: 'Hull', value: '100%' },
    { label: 'Score', value: '741', total: true },
  ],
  objective: { label: 'Keep the tilt under 7 degrees', met: false },
  contract: { title: 'Precision Pilot', label: 'Dock with a quality of 75% or better', met: true },
  tip: 'Stability is the biggest prize.',
  best: 'Best 741',
  shareText: 'x',
  canShare: true,
  ...over,
});

const texts = (selector: string): string[] => [...document.querySelectorAll(selector)].map((e) => e.textContent ?? '');

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => vi.restoreAllMocks());

describe('VoyageUi result sheet', () => {
  it('says whether the objective and the Captain\'s Contract were met in words, not colour alone', () => {
    const h = handlers();
    new VoyageUi(h).showResult(result());
    const cards = [...document.querySelectorAll('.result-card')];
    expect(cards).toHaveLength(2);
    expect(cards[0]?.textContent).toMatch(/Objective.*Missed/);
    expect(cards[0]?.classList.contains('is-missed')).toBe(true);
    expect(cards[1]?.textContent).toMatch(/Captain's contract.*Met.*Precision Pilot/);
    expect(cards[1]?.classList.contains('is-met')).toBe(true);
    // The marks are decoration: the state word carries the meaning.
    expect(document.querySelector('.result-card-mark')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('repeats the score above the fold, taken from the total line, and leaves the list intact', () => {
    new VoyageUi(handlers()).showResult(result());
    expect(texts('.ticket-score')).toEqual(['Score741']);
    expect(texts('.ticket-line')).toEqual(['Hull100%', 'Score741']);
    document.body.innerHTML = '';
    new VoyageUi(handlers()).showResult(result({ lines: [{ label: 'Hull', value: '100%' }] }));
    expect(document.querySelector('.ticket-score')).toBeNull();
  });

  it('shows no contract card where the voyage has no contract to report', () => {
    new VoyageUi(handlers()).showResult(result({ contract: null }));
    expect(document.querySelectorAll('.result-card')).toHaveLength(1);
  });

  it('shows the personal best badge only for a new best', () => {
    const ui = new VoyageUi(handlers());
    ui.showResult(result({ newBest: true }));
    expect(texts('.ticket-badge')).toEqual(['★ New personal best']);
    ui.showResult(result({ newBest: false }));
    expect(document.querySelector('.ticket-badge')).toBeNull();
  });

  it('keeps Try again, Share, Journal and Home, wired to their handlers', () => {
    const h = handlers();
    new VoyageUi(h).showResult(result({ won: false, title: 'Capsized' }));
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.result-actions button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Try again', 'Share', 'Journal', 'Home']);
    for (const b of buttons) b.click();
    expect(h.onAgain).toHaveBeenCalledTimes(1);
    expect(h.onShare).toHaveBeenCalledTimes(1);
    expect(h.onJournal).toHaveBeenCalledTimes(1);
    expect(h.onHome).toHaveBeenCalledTimes(1);
  });

  it('marks a delivery and a failure differently, and focuses the primary action', () => {
    const ui = new VoyageUi(handlers());
    ui.showResult(result());
    const sheet = document.querySelector('.voyage-sheet.is-win');
    expect(sheet).not.toBeNull();
    expect(document.activeElement?.textContent).toBe('Sail again');
    ui.showResult(result({ won: false }));
    expect(document.querySelector('.voyage-sheet.is-loss')).not.toBeNull();
    expect(document.querySelector('.voyage-sheet.is-win')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Try again');
  });

  it('disables Share when there is nothing valid to share', () => {
    new VoyageUi(handlers()).showResult(result({ canShare: false }));
    const share = [...document.querySelectorAll<HTMLButtonElement>('.result-actions button')].find((b) => b.textContent === 'Share');
    expect(share?.disabled).toBe(true);
  });
});

describe('VoyageUi personal best ghost button', () => {
  it('is named Personal best, and says what it does to a screen reader', () => {
    const ui = new VoyageUi(handlers());
    ui.setGhost({ available: true, on: true, gap: '12 m behind your personal best' });
    const btn = document.querySelector<HTMLButtonElement>('.voyage-ghost-btn');
    expect(btn?.hidden).toBe(false);
    expect(btn?.textContent).toBe('Personal best: on');
    expect(btn?.getAttribute('aria-pressed')).toBe('true');
    expect(btn?.getAttribute('aria-label')).toMatch(/hide your personal best/i);
    expect(texts('.voyage-ghost-gap')).toEqual(['12 m behind your personal best']);
    ui.setGhost({ available: true, on: false, gap: null });
    expect(btn?.textContent).toBe('Personal best: off');
    expect(document.querySelector<HTMLElement>('.voyage-ghost-gap')?.hidden).toBe(true);
  });
});
