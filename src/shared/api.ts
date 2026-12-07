/** GET /api/init */
export type InitResponse = {
  type: 'init';
  postId: string;
  username: string;
  /** Server-authoritative UTC date key, YYYY-MM-DD. */
  dateKey: string;
  /**
   * Id of the official challenge for `dateKey`, from the server's own
   * generator. A client whose generator gives that day another id (a stale
   * build) must not present its puzzle as the official one.
   */
  challengeId: string;
  /**
   * Id of the official daily voyage for `dateKey`: the version, the date and a
   * fingerprint of the river the server's generator makes (layout, hazards,
   * cargo, objective and the physics and scoring versions). A client whose
   * generator makes another river computes another id, and must not present
   * its river as the official one. A body without it names no official voyage.
   */
  voyageId: string;
};

export type ErrorResponse = {
  status: 'error';
  message: string;
};

/** The day an /api/init body names, as the server sees it. */
/** `voyageId` is absent from an older server's body. */
export type InitChallengeRef = { dateKey: string; challengeId: string; voyageId?: string };

/** The date key and challenge id from an /api/init body, or null if it is not a valid init response. */
export const readInitChallenge = (body: unknown): InitChallengeRef | null =>
  typeof body === 'object' &&
  body !== null &&
  'type' in body &&
  body.type === 'init' &&
  'dateKey' in body &&
  typeof body.dateKey === 'string' &&
  'challengeId' in body &&
  typeof body.challengeId === 'string' &&
  (!('voyageId' in body) || typeof body.voyageId === 'string')
    ? {
        dateKey: body.dateKey,
        challengeId: body.challengeId,
        ...('voyageId' in body && typeof body.voyageId === 'string' ? { voyageId: body.voyageId } : {}),
      }
    : null;
