import { describe, expect, it } from 'vitest';
import { initResponse } from './init';
import { readInitChallenge } from '../../shared/api';
import { getDailyChallenge } from '../../shared/game/daily';
import { getDailyVoyage } from '../../shared/game/voyageDaily';

describe('initResponse (GET /api/init body)', () => {
  it('names the UTC day and the id of its official challenge', () => {
    const body = initResponse('t3_abc', 'someone', new Date('2026-12-04T10:00:00Z'));
    expect(body).toEqual({
      type: 'init',
      postId: 't3_abc',
      username: 'someone',
      dateKey: '2026-12-04',
      challengeId: getDailyChallenge('2026-12-04').id,
      voyageId: getDailyVoyage('2026-12-04').id,
    });
  });

  it('uses the UTC day, whatever the server time zone, right up to midnight', () => {
    expect(initResponse('p', 'u', new Date('2026-12-04T23:59:59.999Z')).dateKey).toBe('2026-12-04');
    expect(initResponse('p', 'u', new Date('2026-12-05T00:00:00Z')).challengeId).toBe(getDailyChallenge('2026-12-05').id);
    expect(initResponse('p', 'u', new Date('2026-12-04T20:00:00-05:00')).dateKey).toBe('2026-12-05');
  });

  it('names a logged-out viewer anonymous', () => {
    expect(initResponse('p', undefined, new Date('2026-12-04T10:00:00Z')).username).toBe('anonymous');
  });

  it('reads back through the shared contract to the id a client of the same build generates', () => {
    // The client half (accepting a match, refusing a mismatch) is in client/init/dailyInit.test.ts.
    const ref = readInitChallenge(initResponse('t3_abc', 'someone', new Date('2026-12-04T10:00:00Z')));
    expect(ref).not.toBeNull();
    expect(ref?.challengeId).toBe(getDailyChallenge(ref?.dateKey ?? '').id);
  });
});
