import { getCargoDef, TRAIT_WARNINGS, type CargoId, type CargoTrait } from '../../shared/game/cargo';
import type { Stars } from '../../shared/game/scoring';
import { ANCHOR, WAVE_WARNING_SECONDS, type SeaCondition } from '../../shared/sim/environment';
import type { DailyInit } from '../init/dailyInit';
import { dayStatus, type DayRecord } from '../progress/history';

/** Words for the day's sea condition: a HUD chip and a briefing paragraph. */
export type SeaBrief = { icon: string; chip: string; title: string; detail: string };

/**
 * Measured deck angle (degrees) at which a crate starts to slide, by deck
 * friction (docs/PHYSICS.md, "Sea conditions"). Dry decks hold past 45°.
 */
const SLIDE_LOW = [0.0008, 10.8] as const;
const SLIDE_MID = [0.0012, 15.0] as const;
const SLIDE_HIGH = [0.0018, 21.4] as const;

/** Crate slide angle for a deck friction, interpolated (and extrapolated) from the measured points. */
export const slideAngleDeg = (friction: number): number => {
  const [[f0, a0], [f1, a1]] = friction <= SLIDE_MID[0] ? [SLIDE_LOW, SLIDE_MID] : [SLIDE_MID, SLIDE_HIGH];
  return a0 + ((friction - f0) / (f1 - f0)) * (a1 - a0);
};

/** Measured steady list of the empty ferry per newton of current: 0.95° at 200 N, 1.8° at 400 N (docs/PHYSICS.md). */
const LIST_DEG_PER_N = 0.0045;

export const seaBrief = (sea: SeaCondition): SeaBrief => {
  switch (sea.kind) {
    case 'calm':
      return {
        icon: '☀️',
        chip: 'Calm',
        title: 'Calm water',
        detail: 'No current and no big waves: only the load can tip her.',
      };
    case 'current': {
      // Water flowing toward the camera (+Z) heels the deck down on the far side.
      const away = Math.sin(sea.heading) > 0;
      return {
        icon: '〰️',
        chip: 'Current',
        title: `Cross-current, ${sea.force} N`,
        detail: `The current pushes her hull and leans her ${away ? 'away from you' : 'toward you'}: about ${(sea.force * LIST_DEG_PER_N).toFixed(1)}° empty, more once loaded. Weight on the ${away ? 'near' : 'far'} side levels her.`,
      };
    }
    case 'waves':
      return {
        icon: '🌊',
        chip: 'Waves',
        title: `Waves, ${Math.round(sea.height * 100)} cm crests`,
        detail: `A big crest rolls under her every ${sea.period} s, the first at ${sea.firstAt} s. You get ${WAVE_WARNING_SECONDS} s of warning: drop between waves, and hold on when one hits.`,
      };
    case 'slippery':
      return {
        icon: '🌧️',
        chip: 'Wet deck',
        title: 'Wet deck',
        detail: `Rain has made the deck slick: a crate starts to slide at about ${Math.round(slideAngleDeg(sea.deckFriction))}° instead of 45°. Keep her level.`,
      };
  }
};

const TRAIT_WORDS: Record<CargoTrait, string> = { rolls: 'rolls', fragile: 'fragile', ballast: 'ballast', tall: 'top-heavy' };
/** Warnings are listed in this order: what can end a run outright first. */
const TRAIT_ORDER: readonly CargoTrait[] = ['fragile', 'tall', 'rolls', 'ballast'];

/** "7 items, 212 kg. Special: Rolling Barrel (rolls), Fragile Vase (fragile)." */
export const cargoSummary = (ids: readonly CargoId[]): string => {
  const kg = ids.reduce((sum, id) => sum + getCargoDef(id).mass, 0);
  const special = ids.flatMap((id) => {
    const def = getCargoDef(id);
    return def.traits ? [`${def.name} (${def.traits.map((t) => TRAIT_WORDS[t]).join(', ')})`] : [];
  });
  return `${ids.length} items, ${kg} kg. ${special.length ? `Special: ${special.join(', ')}.` : 'No special cargo today.'}`;
};

/** One warning per special item, shown before it is placed. */
export const traitWarnings = (ids: readonly CargoId[]): string[] =>
  TRAIT_ORDER.flatMap((trait) =>
    ids.flatMap((id) => {
      const def = getCargoDef(id);
      return def.traits?.[0] === trait ? [`${def.name}: ${TRAIT_WARNINGS[trait]}`] : [];
    })
  );

export const anchorBrief = `Drop Anchor, once per run: it steadies her rocking for ${ANCHOR.seconds} s. It won't right a badly placed load.`;

export const starsText = (stars: Stars): string => '★'.repeat(stars) + '☆'.repeat(3 - stars);

const tries = (n: number) => `${n} ${n === 1 ? 'try' : 'tries'}`;

/** Where the player stands on a challenge today. */
export const statusText = (r: DayRecord): string => {
  switch (dayStatus(r)) {
    case 'new':
      return 'New today: not played yet.';
    case 'attempted':
      return `In progress: ${tries(r.attempts)}, not delivered yet.`;
    case 'cleared':
      return `Completed: best ${r.bestScore} ${starsText(r.bestStars)} in ${tries(r.attempts)}.`;
  }
};

/** Why this is not the official daily challenge, or null when it is. */
export const initNote = (daily: DailyInit): string | null => {
  if (daily.source === 'server') return null;
  if (daily.failure === 'version') {
    return "This copy of Ferry Tilt is out of date for today's challenge. Reload the post to play the official one. Until then this is offline practice and won't count.";
  }
  return `Couldn't get today's date from Reddit, so this is offline practice: the ${daily.challenge.dateKey} (UTC) puzzle from this device's clock. It won't count as the daily challenge.`;
};

/** Why the daily voyage is not official, or null when it is. The classic challenge has its own note. */
export const voyageNote = (daily: DailyInit): string | null => {
  if (daily.source !== 'server') return initNote(daily);
  if (daily.voyageOfficial) return null;
  return "Couldn't confirm today's voyage with Reddit, so this is an offline voyage and won't count. The classic challenge is not affected.";
};
