import type { InitResponse } from '../../shared/api';
import { dateKeyUTC, getDailyChallenge } from '../../shared/game/daily';
import { voyageIdFor } from '../../shared/game/voyageDaily';

/**
 * The /api/init body. The clock is read once, so the date and the challenge
 * id always name the same UTC day, even a moment before midnight.
 */
export const initResponse = (postId: string, username: string | undefined, now: Date): InitResponse => {
  const dateKey = dateKeyUTC(now);
  return {
    type: 'init',
    postId,
    username: username ?? 'anonymous',
    dateKey,
    challengeId: getDailyChallenge(dateKey).id,
    voyageId: voyageIdFor(dateKey),
  };
};
