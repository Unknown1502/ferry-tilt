import { describe, expect, it } from 'vitest';
import { createDailyInit, loadDailyChallenge, type DailyInitOptions, type InitHttpResponse } from './dailyInit';
import { CHALLENGE_VERSION, challengeIdFor, getDailyChallenge } from '../../shared/game/daily';
import { voyageIdFor } from '../../shared/game/voyageDaily';

const respond = (body: unknown, status = 200): InitHttpResponse => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(body),
});
/** What the server sends: its UTC date and the id its own generator gives that date's challenge. */
const serverBody = (dateKey: string, challengeId = challengeIdFor(dateKey)) => ({
  type: 'init',
  postId: 't3_abc',
  username: 'someone',
  dateKey,
  challengeId,
});
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** A request that only settles when aborted, like fetch against a server that never answers. */
const hang = (signal: AbortSignal): Promise<InitHttpResponse> =>
  new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));

type Request = DailyInitOptions['request'];
const counted = (request: Request) => {
  const calls: AbortSignal[] = [];
  const wrapped: Request = (signal) => {
    calls.push(signal);
    return request(signal);
  };
  return { request: wrapped, calls };
};

// The device clock is deliberately a different UTC day from the server's date.
const DEVICE_NOW = '2026-12-05T23:30:00Z';
const options = (request: Request, overrides: Partial<DailyInitOptions> = {}): DailyInitOptions => ({
  request,
  now: () => new Date(DEVICE_NOW),
  timeoutMs: 200,
  attempts: 2,
  retryDelayMs: 5,
  ...overrides,
});

describe('loadDailyChallenge', () => {
  it('uses the server date when the API responds immediately', async () => {
    const r = counted(() => Promise.resolve(respond(serverBody('2026-12-03'))));
    const init = await loadDailyChallenge(options(r.request));
    expect(init).toEqual({ source: 'server', challenge: getDailyChallenge('2026-12-03'), voyageOfficial: false });
    expect(r.calls).toHaveLength(1);
  });

  it('waits for a slow API that answers within the timeout', async () => {
    const r = counted(async () => {
      await wait(30);
      return respond(serverBody('2026-12-03'));
    });
    const init = await loadDailyChallenge(options(r.request));
    expect(init.source).toBe('server');
    expect(init.challenge.dateKey).toBe('2026-12-03');
  });

  it('prefers the server date over a device clock on another day', async () => {
    const init = await loadDailyChallenge(options(() => Promise.resolve(respond(serverBody('2026-12-03')))));
    expect(init.challenge.dateKey).toBe('2026-12-03');
    expect(init.challenge.dateKey).not.toBe(DEVICE_NOW.slice(0, 10));
  });

  it('times out every attempt, aborts each request, then falls back to the device UTC date', async () => {
    const r = counted(hang);
    const init = await loadDailyChallenge(options(r.request, { timeoutMs: 30 }));
    expect(init).toEqual({ source: 'device-clock', failure: 'timeout', challenge: getDailyChallenge('2026-12-05') });
    expect(r.calls).toHaveLength(2);
    expect(r.calls.every((s) => s.aborted)).toBe(true);
  });

  it('retries a network failure, then falls back', async () => {
    const r = counted(() => Promise.reject(new TypeError('Failed to fetch')));
    const init = await loadDailyChallenge(options(r.request));
    expect(init).toEqual({ source: 'device-clock', failure: 'network', challenge: getDailyChallenge('2026-12-05') });
    expect(r.calls).toHaveLength(2);
  });

  it('a retry that succeeds uses the server date', async () => {
    let n = 0;
    const r = counted(() => Promise.resolve(n++ === 0 ? respond({ status: 'error' }, 503) : respond(serverBody('2026-12-03'))));
    const init = await loadDailyChallenge(options(r.request));
    expect(init.source).toBe('server');
    expect(init.challenge.dateKey).toBe('2026-12-03');
    expect(r.calls).toHaveLength(2);
  });

  it('never retries more than the configured attempts', async () => {
    const r = counted(() => Promise.resolve(respond({}, 500)));
    await loadDailyChallenge(options(r.request, { attempts: 3 }));
    expect(r.calls).toHaveLength(3);
  });

  it('does not retry a client error (the request itself is wrong)', async () => {
    const r = counted(() => Promise.resolve(respond({ status: 'error', message: 'postId is required' }, 400)));
    const init = await loadDailyChallenge(options(r.request));
    expect(init).toEqual({ source: 'device-clock', failure: 'http', challenge: getDailyChallenge('2026-12-05') });
    expect(r.calls).toHaveLength(1);
  });

  it.each([
    ['a non-string date key', { type: 'init', dateKey: 20261203 }],
    ['an impossible date', serverBody('2026-13-45')],
    ['a date key with extra text', serverBody('2026-12-03T00:00:00Z')],
    ['an error body with status 200', { status: 'error', message: 'nope' }],
    ['null', null],
    ['a body without a challenge id', { type: 'init', postId: 't3_abc', username: 'someone', dateKey: '2026-12-03' }],
    ['a non-string challenge id', { ...serverBody('2026-12-03'), challengeId: 2 }],
  ])('treats %s as malformed and falls back without retrying', async (_label, body) => {
    const r = counted(() => Promise.resolve(respond(body)));
    const init = await loadDailyChallenge(options(r.request));
    expect(init).toEqual({ source: 'device-clock', failure: 'malformed', challenge: getDailyChallenge('2026-12-05') });
    expect(r.calls).toHaveLength(1);
  });

  it('refuses a server on another challenge version: plays unofficial local practice, never a different "official" day', async () => {
    const r = counted(() => Promise.resolve(respond(serverBody('2026-12-03', challengeIdFor('2026-12-03', CHALLENGE_VERSION + 1)))));
    const init = await loadDailyChallenge(options(r.request));
    expect(init).toEqual({ source: 'device-clock', failure: 'version', challenge: getDailyChallenge('2026-12-05') });
    // Retrying cannot fix a version mismatch.
    expect(r.calls).toHaveLength(1);
  });

  it('makes the voyage official only when the server names exactly the river this build generates', async () => {
    const withVoyage = { ...serverBody('2026-12-03'), voyageId: voyageIdFor('2026-12-03') };
    const init = await loadDailyChallenge(options(() => Promise.resolve(respond(withVoyage))));
    expect(init).toEqual({ source: 'server', challenge: getDailyChallenge('2026-12-03'), voyageOfficial: true });
  });

  it('keeps the classic challenge official but not the voyage when the server names no voyage (an older server)', async () => {
    const init = await loadDailyChallenge(options(() => Promise.resolve(respond(serverBody('2026-12-03')))));
    expect(init).toEqual({ source: 'server', challenge: getDailyChallenge('2026-12-03'), voyageOfficial: false });
  });

  it('keeps the classic challenge official but not the voyage on another voyage version', async () => {
    const stale = { ...serverBody('2026-12-03'), voyageId: voyageIdFor('2026-12-03', 99) };
    const r = counted(() => Promise.resolve(respond(stale)));
    const init = await loadDailyChallenge(options(r.request));
    expect(init).toEqual({ source: 'server', challenge: getDailyChallenge('2026-12-03'), voyageOfficial: false });
    expect(r.calls).toHaveLength(1);
  });

  it('does not accept the old version-and-date id: it names a river, not a day', async () => {
    const legacy = { ...serverBody('2026-12-03'), voyageId: 'fv1-2026-12-03' };
    const init = await loadDailyChallenge(options(() => Promise.resolve(respond(legacy))));
    expect(init.source === 'server' ? init.voyageOfficial : null).toBe(false);
  });

  it('does not accept the voyage id of another day for this date', async () => {
    const other = { ...serverBody('2026-12-03'), voyageId: voyageIdFor('2026-12-04') };
    const init = await loadDailyChallenge(options(() => Promise.resolve(respond(other))));
    expect(init.source === 'server' ? init.voyageOfficial : null).toBe(false);
  });

  it('refuses a server whose challenge id names another day', async () => {
    const init = await loadDailyChallenge(options(() => Promise.resolve(respond(serverBody('2026-12-03', challengeIdFor('2026-12-04'))))));
    expect(init.source === 'device-clock' ? init.failure : null).toBe('version');
  });

  it('treats an unparseable JSON body as malformed', async () => {
    const r = counted(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token <')) })
    );
    const init = await loadDailyChallenge(options(r.request));
    expect(init.source).toBe('device-clock');
    expect(init.source === 'device-clock' ? init.failure : null).toBe('malformed');
  });

  it('retries when the body fails to download after the headers arrived', async () => {
    let n = 0;
    const r = counted(() =>
      Promise.resolve(
        n++ === 0
          ? { ok: true, status: 200, json: () => Promise.reject(new TypeError('network error')) }
          : respond(serverBody('2026-12-03'))
      )
    );
    const init = await loadDailyChallenge(options(r.request));
    expect(init.source).toBe('server');
    expect(init.challenge.dateKey).toBe('2026-12-03');
    expect(r.calls).toHaveLength(2);
  });

  it('treats a body that never finishes as a timeout, and retries it', async () => {
    const r = counted((signal) => Promise.resolve({ ok: true, status: 200, json: () => hang(signal) }));
    const init = await loadDailyChallenge(options(r.request, { timeoutMs: 30 }));
    expect(init.source === 'device-clock' ? init.failure : null).toBe('timeout');
    expect(r.calls).toHaveLength(2);
    expect(r.calls.every((s) => s.aborted)).toBe(true);
  });

  it('survives a request function that throws synchronously', async () => {
    const init = await loadDailyChallenge(
      options(() => {
        throw new Error('fetch is not available');
      })
    );
    expect(init.source).toBe('device-clock');
  });

  it('falls back to the UTC date, not the local calendar date', async () => {
    // 23:30 on Dec 5 at UTC-8 is already Dec 6 in UTC.
    const init = await loadDailyChallenge(
      options(() => Promise.reject(new TypeError('offline')), { now: () => new Date('2026-12-05T23:30:00-08:00') })
    );
    expect(init.challenge.dateKey).toBe('2026-12-06');
  });

  it('rejects only when the device clock itself is unusable (the boot screen reports it)', async () => {
    await expect(
      loadDailyChallenge(options(() => Promise.reject(new TypeError('offline')), { now: () => new Date(Number.NaN) }))
    ).rejects.toThrow(RangeError);
  });

  it('is deterministic: the same server answer after a refresh gives the same challenge', async () => {
    const request = () => Promise.resolve(respond(serverBody('2026-12-03')));
    const first = await loadDailyChallenge(options(request));
    const afterRefresh = await loadDailyChallenge(options(request));
    expect(afterRefresh).toEqual(first);
  });
});

describe('createDailyInit', () => {
  it('shares one request between duplicate callers', async () => {
    const r = counted(async () => {
      await wait(10);
      return respond(serverBody('2026-12-03'));
    });
    const init = createDailyInit(options(r.request));
    const a = init();
    const b = init();
    expect(b).toBe(a);
    const [ra, rb] = await Promise.all([a, b]);
    expect(rb).toBe(ra);
    expect(r.calls).toHaveLength(1);
  });

  it('keeps the first result: later calls never switch the day', async () => {
    let day = '2026-12-03';
    const init = createDailyInit(options(() => Promise.resolve(respond(serverBody(day)))));
    const first = await init();
    day = '2026-12-04';
    const again = await init();
    expect(again.challenge.dateKey).toBe('2026-12-03');
    expect(again).toBe(first);
  });
});
