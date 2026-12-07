import { describe, expect, it } from 'vitest';
import { readInitChallenge } from './api';

describe('readInitChallenge', () => {
  it('returns the date key and challenge id from a well-formed init response', () => {
    const body: unknown = { type: 'init', postId: 't3_abc', username: 'someone', dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03' };
    expect(readInitChallenge(body)).toEqual({ dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03' });
  });

  it('carries the voyage id when the server names one, and omits it when it does not', () => {
    const body: unknown = { type: 'init', dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03', voyageId: 'fv1-2026-12-03' };
    expect(readInitChallenge(body)).toEqual({ dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03', voyageId: 'fv1-2026-12-03' });
    const older: unknown = { type: 'init', dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03' };
    expect(readInitChallenge(older)).toEqual({ dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03' });
    expect('voyageId' in (readInitChallenge(older) ?? {})).toBe(false);
  });

  it('rejects an init response whose voyage id is present but not a string', () => {
    for (const voyageId of [null, 2, {}, []]) {
      expect(readInitChallenge({ type: 'init', dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03', voyageId })).toBeNull();
    }
  });

  it('rejects bodies that are not an init response', () => {
    for (const body of [
      null,
      undefined,
      '2026-12-03',
      42,
      [],
      {},
      { status: 'error', message: 'Initialization failed' },
      { type: 'other', dateKey: '2026-12-03', challengeId: 'ft2-2026-12-03' },
      { type: 'init' },
      { type: 'init', dateKey: 20261203, challengeId: 'ft2-2026-12-03' },
      { type: 'init', dateKey: null, challengeId: 'ft2-2026-12-03' },
    ]) {
      expect(readInitChallenge(body)).toBeNull();
    }
  });

  it('rejects an init response without a string challenge id (an older or broken server)', () => {
    for (const challengeId of [undefined, null, 2, {}]) {
      expect(readInitChallenge({ type: 'init', dateKey: '2026-12-03', challengeId })).toBeNull();
    }
    expect(readInitChallenge({ type: 'init', dateKey: '2026-12-03' })).toBeNull();
  });
});
