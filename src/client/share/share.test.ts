import { describe, expect, it } from 'vitest';
import { shareResult, shareText, type ShareDeps, type ShareInput } from './share';

const daily: ShareInput = {
  mode: 'daily',
  dateKey: '2026-12-03',
  name: 'Crosscurrent Crossing',
  success: true,
  delivered: 7,
  total: 7,
  stars: 3,
  peakTiltDeg: 12.4,
  nearMisses: 1,
};

describe('shareText', () => {
  it('writes the daily result in the published format', () => {
    expect(shareText(daily)).toBe(
      [
        'FERRY TILT',
        'DAILY CHALLENGE — 2026-12-03',
        'MISSION: CROSSCURRENT CROSSING',
        '',
        'CARGO DELIVERED: 7/7',
        'STARS: 3/3',
        'MAXIMUM TILT: 12°',
        'NEAR MISSES: 1',
        '',
        '★★★',
        '',
        "I survived today's Ferry Tilt challenge!",
      ].join('\n')
    );
  });

  it('fills exactly as many stars as were earned', () => {
    expect(shareText({ ...daily, stars: 2 })).toContain('\n★★☆\n');
    expect(shareText({ ...daily, stars: 1 })).toContain('\n★☆☆\n');
    expect(shareText({ ...daily, stars: 0 })).toContain('\n☆☆☆\n');
    expect(shareText({ ...daily, stars: 2 })).toContain('STARS: 2/3');
  });

  it('owns up to a lost run, with what was delivered', () => {
    const text = shareText({ ...daily, success: false, delivered: 4, stars: 0, peakTiltDeg: 41.6, nearMisses: 0 });
    expect(text).toContain('CARGO DELIVERED: 4/7');
    expect(text).toContain('MAXIMUM TILT: 42°');
    expect(text).not.toContain('I survived');
    expect(text.split('\n').at(-1)).toBe("The sea won today's Ferry Tilt challenge. Can you beat it?");
  });

  it('labels practice as practice, never as the daily challenge', () => {
    const text = shareText({ ...daily, mode: 'practice', dateKey: null, name: 'Wave Drill' });
    expect(text).toContain('PRACTICE RUN');
    expect(text).toContain('MISSION: WAVE DRILL');
    expect(text).not.toContain('DAILY CHALLENGE');
    expect(text).not.toContain('today');
  });

  it('labels an offline run as unofficial', () => {
    const text = shareText({ ...daily, mode: 'offline' });
    expect(text).toContain('UNOFFICIAL (OFFLINE) RUN — 2026-12-03');
    expect(text).not.toContain('DAILY CHALLENGE');
    expect(text).not.toContain("today's Ferry Tilt challenge");
  });
});

/** Records what each share route was asked to do. */
const deps = (outcomes: { sheet?: Error; clipboard?: Error | 'missing' }) => {
  const calls: string[] = [];
  const d: ShareDeps = {
    shareSheet: (opts) => {
      calls.push(`sheet:${opts.title}`);
      return outcomes.sheet ? Promise.reject(outcomes.sheet) : Promise.resolve();
    },
    clipboard:
      outcomes.clipboard === 'missing'
        ? null
        : (text) => {
            calls.push(`clipboard:${text.length}`);
            return outcomes.clipboard ? Promise.reject(outcomes.clipboard) : Promise.resolve();
          },
    toast: (text) => void calls.push(`toast:${text}`),
  };
  return { d, calls };
};

describe('shareResult', () => {
  it("uses Reddit's share sheet when it is available", async () => {
    const { d, calls } = deps({});
    expect(await shareResult('hello', d)).toBe('share-sheet');
    expect(calls).toEqual(['sheet:Ferry Tilt']);
  });

  it('copies the text to the clipboard, and says so, when the share sheet fails (outside Reddit)', async () => {
    const { d, calls } = deps({ sheet: new Error('A post must be specified') });
    expect(await shareResult('hello', d)).toBe('clipboard');
    expect(calls).toEqual(['sheet:Ferry Tilt', 'clipboard:5', 'toast:Result copied. Paste it anywhere.']);
  });

  it('leaves the text on screen to copy by hand when both fail', async () => {
    for (const clipboard of [new Error('NotAllowedError'), 'missing' as const]) {
      const { d } = deps({ sheet: new Error('no post'), clipboard });
      expect(await shareResult('hello', d)).toBe('manual');
    }
  });

  it('survives a share sheet that throws instead of rejecting', async () => {
    const { d } = deps({});
    d.shareSheet = () => {
      throw new ReferenceError('devvit is not defined');
    };
    expect(await shareResult('hello', d)).toBe('clipboard');
  });
});

describe('shareResult never rejects and never loses a copy (audit aud_EnztT8lADU)', () => {
  it('survives a clipboard adapter whose lookup throws', async () => {
    const { d } = deps({ sheet: new Error('no post') });
    Object.defineProperty(d, 'clipboard', {
      get: () => {
        throw new Error('adapter is gone');
      },
    });
    expect(await shareResult('hello', d)).toBe('manual');
  });

  it('still reports a successful copy as a copy when the confirmation toast throws', async () => {
    const { d, calls } = deps({ sheet: new Error('no post') });
    d.toast = () => {
      throw new Error('toast channel closed');
    };
    expect(await shareResult('hello', d)).toBe('clipboard');
    expect(calls).toEqual(['sheet:Ferry Tilt', 'clipboard:5']);
  });
});
