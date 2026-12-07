import type { Stars } from '../../shared/game/scoring';

/** A finished run, as the share text reports it. */
export type ShareInput = {
  /** A daily challenge, a practice set, or a day played without the server's date. */
  mode: 'daily' | 'practice' | 'offline';
  /** The UTC day (daily and offline runs). */
  dateKey: string | null;
  name: string;
  success: boolean;
  /** Items aboard at the end. */
  delivered: number;
  total: number;
  stars: Stars;
  peakTiltDeg: number;
  nearMisses: number;
};

const starLine = (stars: Stars) => '★'.repeat(stars) + '☆'.repeat(3 - stars);

const header = (i: ShareInput): string => {
  switch (i.mode) {
    case 'daily':
      return `DAILY CHALLENGE — ${i.dateKey ?? ''}`;
    case 'offline':
      return `UNOFFICIAL (OFFLINE) RUN — ${i.dateKey ?? ''}`;
    case 'practice':
      return 'PRACTICE RUN';
  }
};

const closing = (i: ShareInput): string => {
  switch (i.mode) {
    case 'daily':
      return i.success ? "I survived today's Ferry Tilt challenge!" : "The sea won today's Ferry Tilt challenge. Can you beat it?";
    case 'offline':
      return i.success ? 'I landed every crate in Ferry Tilt (played offline).' : 'The sea won this round of Ferry Tilt (played offline).';
    case 'practice':
      return i.success ? `I cleared the ${i.name} in Ferry Tilt practice.` : `Still practising the ${i.name} in Ferry Tilt.`;
  }
};

/** Plain text, no links or emoji beyond the stars, so it pastes cleanly anywhere. */
export const shareText = (i: ShareInput): string =>
  [
    'FERRY TILT',
    header(i),
    `MISSION: ${i.name.toUpperCase()}`,
    '',
    `CARGO DELIVERED: ${i.delivered}/${i.total}`,
    `STARS: ${i.stars}/3`,
    `MAXIMUM TILT: ${Math.round(i.peakTiltDeg)}°`,
    `NEAR MISSES: ${i.nearMisses}`,
    '',
    starLine(i.stars),
    '',
    closing(i),
  ].join('\n');

/** The share routes this page can use; the app passes the real Devvit and browser ones. */
export type ShareDeps = {
  /** Devvit's showShareSheet: native share or copy, as Reddit decides. Rejects outside a Reddit post. */
  shareSheet: (opts: { title: string; text: string }) => Promise<void>;
  /** navigator.clipboard.writeText, or null where the page has no clipboard. */
  clipboard: ((text: string) => Promise<void>) | null;
  toast: (text: string) => void;
};

/** How the result was shared: `manual` means the player copies the text shown on screen. */
export type ShareOutcome = 'share-sheet' | 'clipboard' | 'manual';

/**
 * Share a result: Reddit's share sheet first (it shares the post link with
 * the text), then the clipboard, then nothing but the text left on screen.
 * Never rejects.
 */
export const shareResult = async (text: string, deps: ShareDeps): Promise<ShareOutcome> => {
  try {
    await deps.shareSheet({ title: 'Ferry Tilt', text });
    return 'share-sheet';
  } catch {
    // Outside a Reddit post (local play) the share sheet is unavailable.
  }
  try {
    const clipboard = deps.clipboard;
    if (clipboard) {
      await clipboard(text);
      try {
        deps.toast('Result copied. Paste it anywhere.');
      } catch {
        // The copy happened; a failed confirmation must not turn it into a failure.
      }
      return 'clipboard';
    }
  } catch {
    // No clipboard, or blocked by the frame's permissions.
  }
  return 'manual';
};
