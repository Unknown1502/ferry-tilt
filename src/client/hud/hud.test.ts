// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunMeasurements } from '../../shared/game/rules';
import { scoreRun } from '../../shared/game/scoring';
import html from '../game.html?raw';
import { Hud, type HudHandlers } from './hud';
import { getDailyChallenge } from '../../shared/game/daily';
import { getPracticeSet, PRACTICE_SETS } from '../../shared/game/practice';
import { seaBrief } from './briefing';

const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';

const el = (id: string): HTMLElement => {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e;
};

const won: RunMeasurements = {
  success: true,
  reason: null,
  totalCount: 7,
  droppedCount: 7,
  loadedCount: 7,
  lostCount: 0,
  peakTiltDeg: 5,
  peakHoldTiltDeg: 2.5,
  rmsHoldTiltDeg: 1,
  finalTiltDeg: 1,
  holdSeconds: 5,
  steps: 900,
  drops: [],
  nearMisses: 0,
  anchorStep: null,
};
const overboard: RunMeasurements = { ...won, success: false, reason: 'overboard', loadedCount: 4, lostCount: 1, peakTiltDeg: 19 };

const make = (over: Partial<HudHandlers> = {}) => {
  const handlers: HudHandlers = {
    onSelect: vi.fn(),
    onDrop: vi.fn(),
    onRotate: vi.fn(),
    onStart: vi.fn(),
    onAgain: vi.fn(),
    onRestart: vi.fn(),
    onMute: vi.fn(),
    onAnchor: vi.fn(),
    onBriefBack: vi.fn(),
    onShare: vi.fn(),
    onPractice: vi.fn(),
    onHome: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onPauseRestart: vi.fn(),
    onPauseHome: vi.fn(),
    ...over,
  };
  return { hud: new Hud(handlers), handlers };
};

beforeEach(() => {
  document.body.innerHTML = body;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('Hud result sheet', () => {
  it('shows stars, score, attempts and a new best after a win', () => {
    const { hud } = make();
    hud.showResult(won, scoreRun(won), null, { record: { attempts: 2, wins: 1, bestScore: scoreRun(won).score, bestStars: 3 }, newBest: true });
    expect(el('result').hidden).toBe(false);
    expect(el('result-stars').textContent).toBe('★★★');
    expect(el('result-stars').getAttribute('aria-label')).toBe('3 of 3 stars');
    expect(el('result-lines').textContent).toContain(String(scoreRun(won).score));
    expect(el('result-badge').hidden).toBe(false);
    expect(el('result-best').textContent).toContain('Attempt 2');
    expect(el('result-tip').textContent).toMatch(/three stars/i);
  });

  it('shows a zero score and empty stars after a loss, and names the lost item', () => {
    const { hud } = make();
    hud.showResult(overboard, scoreRun(overboard), 'piano', { record: { attempts: 3, wins: 1, bestScore: 812, bestStars: 2 }, newBest: false });
    expect(el('result-title').textContent).toBe('Overboard.');
    expect(el('result-sub').textContent).toContain('grand piano');
    expect(el('result-stars').textContent).toBe('☆☆☆');
    expect(el('result-stars').getAttribute('aria-label')).toBe('No stars');
    expect(el('result-lines').textContent).toMatch(/Score\s*0/);
    expect(el('result-badge').hidden).toBe(true);
    expect(el('result-best').textContent).toContain('812');
    expect(el('result-tip').textContent).toMatch(/middle/i);
  });
});

describe('Hud restart', () => {
  it('asks for a second tap before restarting, so a stray tap cannot wipe a run', () => {
    const { hud, handlers } = make();
    hud.setRestartVisible(true);
    const btn = el('restart-btn');
    expect(btn.hidden).toBe(false);
    btn.click();
    expect(handlers.onRestart).not.toHaveBeenCalled();
    expect(btn.getAttribute('aria-label')).toMatch(/again/i);
    // Announced through the status region too: a label change alone is often not read out.
    expect(el('toast').hidden).toBe(false);
    expect(el('toast').textContent).toBe('Tap again to restart');
    btn.click();
    expect(handlers.onRestart).toHaveBeenCalledTimes(1);
  });

  it('disarms after a pause, so the next single tap only arms again', () => {
    const { hud, handlers } = make();
    hud.setRestartVisible(true);
    el('restart-btn').click();
    vi.advanceTimersByTime(3000);
    el('restart-btn').click();
    expect(handlers.onRestart).not.toHaveBeenCalled();
  });

  it('is hidden when there is no run to restart', () => {
    const { hud } = make();
    hud.setRestartVisible(false);
    expect(el('restart-btn').hidden).toBe(true);
  });
});

describe('Hud sound toggle', () => {
  it('reports the new state and reflects it for assistive tech', () => {
    const { hud, handlers } = make();
    hud.setMuted(false);
    el('mute-btn').click();
    expect(handlers.onMute).toHaveBeenCalledWith(true);
    hud.setMuted(true);
    // A toggle button keeps one name; its pressed state says whether it is on.
    expect(el('mute-btn').getAttribute('aria-pressed')).toBe('true');
    expect(el('mute-btn').getAttribute('aria-label')).toBe('Mute sound');
    hud.setMuted(false);
    expect(el('mute-btn').getAttribute('aria-pressed')).toBe('false');
    expect(el('mute-btn').getAttribute('aria-label')).toBe('Mute sound');
  });
});

describe('Hud danger feedback', () => {
  it('drives the vignette and names the danger in a live region that stays rendered', () => {
    const { hud } = make();
    hud.setDanger({ level: 'danger', vignette: 0.5 }, true);
    expect(el('vignette').style.getPropertyValue('--danger')).toBe('0.50');
    expect(el('alert').textContent).toBe('Cargo sliding!');
    hud.setDanger({ level: 'capsizing', vignette: 1 }, false);
    expect(el('alert').textContent).toBe('Capsizing!');
    hud.setDanger({ level: 'calm', vignette: 0 }, false);
    expect(el('alert').textContent).toBe('');
    // Hiding the region would make screen readers miss the next announcement.
    expect(el('alert').hidden).toBe(false);
  });

  it('pulses the edge whenever the level is capsizing, even if the vignette strength is unchanged', () => {
    const { hud } = make();
    hud.setDanger({ level: 'danger', vignette: 1 }, false);
    expect(el('vignette').classList.contains('is-capsizing')).toBe(false);
    hud.setDanger({ level: 'capsizing', vignette: 1 }, false);
    expect(el('vignette').classList.contains('is-capsizing')).toBe(true);
    hud.setDanger({ level: 'danger', vignette: 1 }, false);
    expect(el('vignette').classList.contains('is-capsizing')).toBe(false);
  });

  it('announces an item going overboard', () => {
    const { hud } = make();
    hud.announceOverboard('piano');
    expect(el('toast').hidden).toBe(false);
    expect(el('toast').textContent).toBe('Grand Piano overboard!');
  });

  it('clears a toast at once when a new run starts', () => {
    const { hud } = make();
    hud.announceOverboard('piano');
    hud.clearToast();
    expect(el('toast').hidden).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(el('toast').hidden).toBe(true);
  });
});

describe('Hud focus between runs', () => {
  it('knows when focus is in a sheet and can hand it to the Drop button for the next run', () => {
    const { hud } = make();
    hud.showResult(overboard, scoreRun(overboard), 'piano', { record: { attempts: 1, wins: 0, bestScore: 0, bestStars: 0 }, newBest: false });
    expect(document.activeElement?.id).toBe('again-btn');
    expect(hud.sheetHasFocus()).toBe(true);
    hud.hideResult();
    hud.setControlsEnabled(true);
    hud.focusDrop();
    expect(document.activeElement?.id).toBe('drop');
    expect(hud.sheetHasFocus()).toBe(false);
  });
});

describe('Hud void run', () => {
  it('says a void run was not counted instead of numbering it as an attempt', () => {
    const { hud } = make();
    const invalid: RunMeasurements = { ...overboard, reason: 'invalid' };
    hud.showResult(invalid, scoreRun(invalid), null, { record: { attempts: 0, wins: 0, bestScore: 0, bestStars: 0 }, newBest: false });
    expect(el('result-title').textContent).toBe('Run void.');
    expect(el('result-best').textContent).toMatch(/not counted/i);
    expect(el('result-best').textContent).not.toMatch(/Attempt 0/);
  });
});

describe('Hud result lines', () => {
  it('labels the whole-run peak "Worst tilt", since it covers the hold too', () => {
    const { hud } = make();
    hud.showResult(won, scoreRun(won), null, { record: { attempts: 1, wins: 1, bestScore: scoreRun(won).score, bestStars: 3 }, newBest: true });
    expect(el('result-lines').textContent).toContain('Worst tilt');
    expect(el('result-lines').textContent).not.toContain('while loading');
  });
});

describe('Hud briefing', () => {
  const day = getDailyChallenge('2026-12-03'); // Rogue Rollers: waves, with the tall container

  it('briefs the condition with its strength, each item with its trait, and the anchor', () => {
    const { hud } = make();
    hud.setChallenge(day, { day: 'Day 3', stamp: 'Daily challenge · Day 3' });
    hud.showBriefing(null);
    expect(el('start').hidden).toBe(false);
    expect(el('start-day').textContent).toBe('Daily challenge · Day 3');
    expect(el('start-title').textContent).toBe('Rogue Rollers');
    expect(el('start-lede').textContent).toBe(day.mission);
    expect(el('brief-sea-title').textContent).toContain('24 cm');
    expect(el('brief-sea-detail').textContent).toContain('every 11 s');
    expect(el('start-list').textContent).toContain('Tall Container');
    expect(el('start-list').textContent).toContain('Top-heavy');
    expect(el('brief-anchor').textContent).toMatch(/once per run/i);
    expect((el('start-btn') as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement?.id).toBe('start-btn');
  });

  it('warns about fragile cargo before the run, and only when there is some', () => {
    const { hud } = make();
    const waves = getPracticeSet(PRACTICE_SETS[2]?.id ?? '');
    if (!waves) throw new Error('wave drill missing');
    hud.setChallenge(waves, { day: 'Practice', stamp: 'Practice' });
    expect(el('brief-warn').hidden).toBe(false);
    expect(el('brief-warn').textContent).toMatch(/Fragile Vase: Breaks/);
    const calm = PRACTICE_SETS[0];
    if (!calm) throw new Error('calm drill missing');
    hud.setChallenge(calm, { day: 'Practice', stamp: 'Practice' });
    expect(el('brief-warn').hidden).toBe(true);
  });

  it('shows why a day is unofficial, and has a way back', () => {
    const { hud, handlers } = make();
    hud.setChallenge(day, { day: 'Offline', stamp: 'Offline practice' });
    hud.showBriefing('This is offline practice.');
    expect(el('start-note').hidden).toBe(false);
    expect(el('start-note').textContent).toBe('This is offline practice.');
    el('brief-back').click();
    expect(handlers.onBriefBack).toHaveBeenCalledTimes(1);
  });

  it('warns about a special item when it is picked, before it is placed', () => {
    const { hud } = make();
    hud.setChallenge(day, { day: 'Day 3', stamp: 'x' });
    hud.setSelected('tall');
    expect(el('selected-weight').textContent).toContain('Top-heavy. It tips over');
    hud.setSelected('safe');
    expect(el('selected-weight').textContent).toContain('kg');
  });
});

describe('Hud play readouts', () => {
  it('counts cargo aboard and still to load', () => {
    const { hud } = make();
    hud.setTally(3, 7);
    expect(el('tally').textContent).toBe('3 aboard · 4 to go');
    hud.setTally(7, 7);
    expect(el('tally').textContent).toBe('All 7 aboard');
  });

  it("shows the run's worst tilt so far beside the live reading", () => {
    const { hud } = make();
    hud.setPeakTilt(12.34);
    expect(el('tilt-max').textContent).toBe('max 12.3°');
  });

  it('names the sea condition, with the current direction as an arrow', () => {
    const { hud } = make();
    hud.setSea(seaBrief({ kind: 'current', heading: Math.PI / 2, force: 350 }), 120);
    expect(el('sea-chip-text').textContent).toBe('Current');
    expect(el('sea-chip-arrow').hidden).toBe(false);
    expect(el('sea-chip-arrow').style.transform).toBe('rotate(120deg)');
    hud.setSea(seaBrief({ kind: 'calm' }), null);
    expect(el('sea-chip-arrow').hidden).toBe(true);
  });

  it('warns of a coming wave with a countdown, and announces it once', () => {
    const { hud } = make();
    hud.setWave({ secondsToNext: 6, warning: false });
    expect(el('wave-warn').hidden).toBe(true);
    hud.setWave({ secondsToNext: 2.3, warning: true });
    expect(el('wave-warn').hidden).toBe(false);
    expect(el('wave-warn-text').textContent).toBe('Wave incoming');
    expect(el('wave-warn-num').textContent).toBe('3');
    hud.setWave({ secondsToNext: 1.2, warning: true });
    expect(el('wave-warn-num').textContent).toBe('2');
    hud.setWave(null);
    expect(el('wave-warn').hidden).toBe(true);
    expect(el('wave-warn-text').textContent).toBe('');
  });
});

describe('Hud anchor', () => {
  it('is ready once per run, counts down while it holds, then is spent', () => {
    const { hud, handlers } = make();
    const btn = el('anchor-btn') as HTMLButtonElement;
    hud.setAnchor({ kind: 'ready' });
    expect(btn.disabled).toBe(false);
    btn.click();
    expect(handlers.onAnchor).toHaveBeenCalledTimes(1);
    hud.setAnchor({ kind: 'active', secondsLeft: 4.2, fraction: 0.3 });
    expect(btn.disabled).toBe(true);
    expect(btn.classList.contains('is-active')).toBe(true);
    expect(el('anchor-label').textContent).toBe('5 s');
    expect(btn.getAttribute('aria-label')).toBe('Anchor down, 5 seconds left');
    hud.setAnchor({ kind: 'used' });
    expect(btn.disabled).toBe(true);
    expect(el('anchor-label').textContent).toBe('Used');
    hud.setAnchor({ kind: 'off' });
    expect(btn.disabled).toBe(true);
    expect(el('anchor-label').textContent).toBe('Anchor');
  });
});

describe('Hud results with context', () => {
  const daily = { mode: 'daily' as const, stamp: 'Daily challenge · 3 Dec 2026 · Rogue Rollers', shareText: 'FERRY TILT\nDAILY CHALLENGE — 2026-12-03' };

  it('stamps the date and challenge, and reports delivered, worst tilt and near misses', () => {
    const { hud } = make();
    const m: RunMeasurements = { ...won, nearMisses: 2 };
    hud.showResult(m, scoreRun(m), null, { record: { attempts: 1, wins: 1, bestScore: scoreRun(m).score, bestStars: 3 }, newBest: true }, daily);
    expect(el('result-stamp').textContent).toBe(daily.stamp);
    const lines = el('result-lines').textContent ?? '';
    expect(lines).toMatch(/Delivered\s*7 of 7/);
    expect(lines).toContain('Worst tilt');
    expect(lines).toMatch(/Near misses\s*2/);
    expect(el('share-text').hidden).toBe(true);
  });

  it('names a broken vase as the reason a run ended', () => {
    const { hud } = make();
    const broken: RunMeasurements = { ...overboard, reason: 'broken', lostCount: 0, loadedCount: 5 };
    hud.showResult(broken, scoreRun(broken), null, { record: { attempts: 1, wins: 0, bestScore: 0, bestStars: 0 }, newBest: false }, daily);
    expect(el('result-title').textContent).toBe('Broken.');
    expect(el('result-sub').textContent).toMatch(/vase/i);
  });

  it('keeps practice results apart in its wording', () => {
    const { hud } = make();
    hud.showResult(won, scoreRun(won), null, { record: { attempts: 4, wins: 2, bestScore: 900, bestStars: 3 }, newBest: true }, { mode: 'practice', stamp: 'Practice · Wave Drill', shareText: 'x' });
    expect(el('result-badge').textContent).toBe('New practice best');
    expect(el('result-best').textContent).toContain('Practice attempt 4');
    expect(el('result-best').textContent).not.toContain('today');
  });

  it('wires Share, Practice and Home, and shows the text to copy when sharing falls back to manual', () => {
    const { hud, handlers } = make();
    hud.showResult(won, scoreRun(won), null, { record: { attempts: 1, wins: 1, bestScore: 900, bestStars: 3 }, newBest: false }, daily);
    el('share-btn').click();
    el('result-practice-btn').click();
    el('result-home-btn').click();
    expect(handlers.onShare).toHaveBeenCalledTimes(1);
    expect(handlers.onPractice).toHaveBeenCalledTimes(1);
    expect(handlers.onHome).toHaveBeenCalledTimes(1);
    hud.setShareOutcome('clipboard');
    expect(el('share-note').textContent).toMatch(/copied/i);
    expect(el('share-text').hidden).toBe(true);
    hud.setShareOutcome('manual');
    expect(el('share-text').hidden).toBe(false);
    expect((el('share-text') as HTMLTextAreaElement).value).toBe(daily.shareText);
    expect(el('share-note').textContent).toMatch(/copy the text/i);
  });

  it('clears the last share status when a new result is shown', () => {
    const { hud } = make();
    hud.showResult(won, scoreRun(won), null, { record: { attempts: 1, wins: 1, bestScore: 900, bestStars: 3 }, newBest: false }, daily);
    hud.setShareOutcome('manual');
    hud.showResult(won, scoreRun(won), null, { record: { attempts: 2, wins: 2, bestScore: 900, bestStars: 3 }, newBest: false }, daily);
    expect(el('share-note').textContent).toBe('');
    expect(el('share-text').hidden).toBe(true);
  });
});

describe('Hud pause', () => {
  it('shows the pause button only while a run is live', () => {
    const { hud, handlers } = make();
    hud.setPauseVisible(false);
    expect(el('pause-btn').hidden).toBe(true);
    hud.setPauseVisible(true);
    expect(el('pause-btn').hidden).toBe(false);
    el('pause-btn').click();
    expect(handlers.onPause).toHaveBeenCalledTimes(1);
  });

  it('opens a labelled dialog with Resume focused, and makes the game behind it unreachable', () => {
    const { hud } = make();
    hud.showPause();
    const sheet = el('pause');
    expect(sheet.hidden).toBe(false);
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(sheet.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(el('pause-resume'));
    expect(el('hud').inert).toBe(true);
    expect(hud.pauseShown).toBe(true);
    hud.hidePause();
    expect(sheet.hidden).toBe(true);
    expect(el('hud').inert).toBe(false);
  });

  it('puts focus back on the pause button after Resume, and not when the run is being left', () => {
    const { hud } = make();
    hud.setPauseVisible(true);
    hud.showPause();
    hud.hidePause(true);
    expect(document.activeElement).toBe(el('pause-btn'));
    el('pause-btn').blur();
    hud.showPause();
    hud.hidePause();
    expect(document.activeElement).not.toBe(el('pause-btn'));
  });

  it('sends Resume at once and asks for a second tap before restarting or leaving', () => {
    const { hud, handlers } = make();
    hud.showPause();
    el('pause-resume').click();
    expect(handlers.onResume).toHaveBeenCalledTimes(1);
    el('pause-restart').click();
    expect(handlers.onPauseRestart).not.toHaveBeenCalled();
    expect(el('pause-restart').textContent).toBe('Restart this run?');
    expect(el('pause-note').textContent).toMatch(/tap again/i);
    el('pause-restart').click();
    expect(handlers.onPauseRestart).toHaveBeenCalledTimes(1);
    expect(el('pause-restart').textContent).toBe('Restart run');
    el('pause-home').click();
    expect(handlers.onPauseHome).not.toHaveBeenCalled();
    el('pause-home').click();
    expect(handlers.onPauseHome).toHaveBeenCalledTimes(1);
  });

  it('arms one confirmation at a time: arming Leave cancels an armed Restart, and its timer cannot wipe Leave\'s prompt', () => {
    const { hud, handlers } = make();
    hud.showPause();
    el('pause-restart').click();
    vi.advanceTimersByTime(1500);
    el('pause-home').click();
    expect(el('pause-restart').textContent).toBe('Restart run');
    expect(el('pause-note').textContent).toMatch(/leave this run/i);
    // Restart's old 2.5 s window would have ended here.
    vi.advanceTimersByTime(1200);
    expect(el('pause-note').textContent).toMatch(/leave this run/i);
    el('pause-restart').click();
    expect(handlers.onPauseRestart).not.toHaveBeenCalled();
    expect(el('pause-restart').textContent).toBe('Restart this run?');
    expect(el('pause-home').textContent).toBe('Leave to home');
    expect(handlers.onPauseHome).not.toHaveBeenCalled();
  });

  it('disarms a first tap after a pause, and when the sheet closes', () => {
    const { hud, handlers } = make();
    hud.showPause();
    el('pause-home').click();
    vi.advanceTimersByTime(3000);
    el('pause-home').click();
    expect(handlers.onPauseHome).not.toHaveBeenCalled();
    hud.hidePause();
    expect(el('pause-home').textContent).toBe('Leave to home');
    expect(el('pause-note').textContent).toBe('');
  });
});

describe('Hud bottom bar state', () => {
  it('names what the bottom of the screen is for as data-ui', () => {
    const { hud } = make();
    for (const state of ['idle', 'loading', 'ready', 'sailing', 'paused', 'result'] as const) {
      hud.setUiState(state);
      expect(document.body.dataset.ui).toBe(state);
    }
  });

  it('hides the anchor button where there is no anchor (a voyage)', () => {
    const { hud } = make();
    hud.setAnchorAvailable(false);
    expect(el('anchor-btn').hidden).toBe(true);
    hud.setAnchorAvailable(true);
    expect(el('anchor-btn').hidden).toBe(false);
  });
});
