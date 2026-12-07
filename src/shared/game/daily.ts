import { CARGO_IDS, getCargoDef, weightClass, type CargoId } from './cargo';
import { FERRY, PHYSICS_VERSION, RULES, WATER, type FerryParams, type WaterParams } from '../sim/config';
import type { SeaCondition } from '../sim/environment';
import type { SimOptions } from '../sim/ferrySim';
import { SCORING_VERSION } from './scoring';

/** Day #1 of Ferry Tilt. */
export const EPOCH_DATE_KEY = '2026-12-01';

/**
 * Version of the daily generator. Bump it whenever the templates, the cargo
 * pool or the sea strengths change: the same date then yields a new challenge
 * with a new id, and results saved under the old id are never mixed with it.
 */
export const CHALLENGE_VERSION = 2;

export type DifficultyLevel = 1 | 2 | 3;

export type Difficulty = {
  level: DifficultyLevel;
  label: 'Gentle' | 'Choppy' | 'Rough';
};

/** What a run is played on: a daily challenge or a practice set. */
export type PlayableChallenge = {
  /** Identifies this exact puzzle. Results are saved against it. */
  id: string;
  /** e.g. "Crosscurrent Crossing". */
  name: string;
  /** One or two sentences: what makes it hard. */
  mission: string;
  /** The seven items, in manifest order (the player may load them in any order). */
  cargoIds: CargoId[];
  /** The single sea condition. */
  sea: SeaCondition;
  difficulty: Difficulty;
  ferry: FerryParams;
  water: WaterParams;
};

export type DailyChallenge = PlayableChallenge & {
  /** Generator version plus date, e.g. "ft2-2026-12-04". */
  id: string;
  version: number;
  dateKey: string;
  dayNumber: number;
  seed: number;
  physicsVersion: string;
  scoringVersion: string;
};

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

const parseDateKey = (key: string): number => {
  const m = DATE_KEY.exec(key);
  if (!m) throw new Error(`Invalid date key: ${key}`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  // Reject keys that do not round-trip (e.g. 2026-13-01, 2026-02-31).
  if (dateKeyUTC(new Date(ms)) !== key) throw new Error(`Invalid date key: ${key}`);
  return ms;
};

export const dateKeyUTC = (date: Date): string => date.toISOString().slice(0, 10);

/** True for a real calendar day written YYYY-MM-DD. */
export const isDateKey = (key: unknown): key is string => {
  if (typeof key !== 'string') return false;
  try {
    parseDateKey(key);
    return true;
  } catch {
    return false;
  }
};

/** The UTC day before `dateKey`. */
export const previousDateKey = (dateKey: string): string => dateKeyUTC(new Date(parseDateKey(dateKey) - 86_400_000));

export const dayNumber = (dateKey: string): number =>
  Math.round((parseDateKey(dateKey) - parseDateKey(EPOCH_DATE_KEY)) / 86_400_000) + 1;

/** The id of the challenge this generator version makes for a date. */
export const challengeIdFor = (dateKey: string, version: number = CHALLENGE_VERSION): string => `ft${version}-${dateKey}`;

/** FNV-1a 32-bit string hash. */
export const hashSeed = (text: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
};

/** mulberry32: small, fast, deterministic PRNG returning floats in [0, 1). */
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const pick = <T>(rand: () => number, items: readonly T[]): T => {
  const item = items[Math.floor(rand() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
};

const shuffle = <T>(rand: () => number, items: readonly T[]): T[] => {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const a = out[i];
    const b = out[j];
    if (a !== undefined && b !== undefined) {
      out[i] = b;
      out[j] = a;
    }
  }
  return out;
};

// ------------------------------------------------------------------ sea strengths

/**
 * Sea strengths per difficulty, measured with tools/tune.tune.ts and
 * docs/PHYSICS.md ("Sea conditions"):
 *   current  250 / 350 / 450 N: a steady list of about 1.2 / 1.6 / 2 degrees
 *            empty and about twice that loaded, so three stars (under 4 degrees)
 *            needs the load set against it on the hardest days.
 *   waves    crests of 0.16 / 0.20 / 0.24 m every 13 / 12 / 11 s, rolling a
 *            loaded ferry to about 6 / 8 / 9 degrees. The gap between crests
 *            leaves time to drop and hold between them.
 *   slippery deck friction 0.0018 / 0.0012 / 0.0008 instead of 0.85. These
 *            look tiny because cannon-es clamps each friction impulse (N·s) to
 *            mu·m·g (a force), so friction is about 60x stronger than mu says;
 *            on a dry deck a crate holds past 45 degrees. At these values crates
 *            and chests start to slide at about 20 / 14 / 10 degrees.
 */
export const SEA_STRENGTH = {
  current: { 1: 250, 2: 350, 3: 450 },
  waveHeight: { 1: 0.16, 2: 0.2, 3: 0.24 },
  wavePeriod: { 1: 13, 2: 12, 3: 11 },
  deckFriction: { 1: 0.0018, 2: 0.0012, 3: 0.0008 },
} as const;

/** Seconds before the first crest: time to read the deck and drop the first items. */
export const FIRST_WAVE_SECONDS = 9;

/** Water flowing toward the camera (+Z) leans her away from it, and vice versa. */
const ACROSS: readonly number[] = [Math.PI / 2, -Math.PI / 2];

export const seaFor = (kind: SeaCondition['kind'], level: DifficultyLevel, rand: () => number): SeaCondition => {
  switch (kind) {
    case 'current':
      return { kind, heading: pick(rand, ACROSS), force: SEA_STRENGTH.current[level] };
    case 'waves': {
      // Crests come from the far side toward the camera, so they are seen coming;
      // up to 20 degrees off square for variety.
      const skew = ((rand() * 2 - 1) * 20 * Math.PI) / 180;
      return {
        kind,
        heading: Math.PI / 2 + skew,
        height: SEA_STRENGTH.waveHeight[level],
        period: SEA_STRENGTH.wavePeriod[level],
        firstAt: FIRST_WAVE_SECONDS,
      };
    }
    case 'slippery':
      return { kind, deckFriction: SEA_STRENGTH.deckFriction[level] };
    case 'calm':
      return { kind };
  }
};

// ------------------------------------------------------------------ templates

type Template = {
  name: string;
  sea: 'current' | 'waves' | 'slippery';
  level: DifficultyLevel;
  /** Personality cargo this day is built around (always on the manifest). */
  featured: readonly CargoId[];
  mission: (sea: SeaCondition) => string;
};

const leanWords = (sea: SeaCondition): string =>
  sea.kind === 'current' && Math.sin(sea.heading) > 0 ? 'away from you' : 'toward you';

/** Curated days. Each was checked with the tuning bots (docs/PHYSICS.md "Daily templates"). */
export const TEMPLATES: readonly Template[] = [
  {
    name: 'Crosscurrent Crossing',
    sea: 'current',
    level: 2,
    featured: ['ballast'],
    mission: (s) => `A steady current leans her ${leanWords(s)}. Set the ballast and the heavy cargo against it.`,
  },
  {
    name: 'Barrel Run',
    sea: 'current',
    level: 1,
    featured: ['keg'],
    mission: (s) => `The current leans her ${leanWords(s)}, and the barrel rolls downhill. Wedge it in.`,
  },
  {
    name: 'Riptide',
    sea: 'current',
    level: 3,
    featured: ['tall', 'ballast'],
    mission: (s) => `A strong current leans her ${leanWords(s)}. The tall container tips first.`,
  },
  {
    name: 'Swell Warning',
    sea: 'waves',
    level: 2,
    featured: ['vase'],
    mission: () => 'Big waves roll in at regular intervals. Set the vase where nothing can fall on it.',
  },
  {
    name: 'Rogue Rollers',
    sea: 'waves',
    level: 3,
    featured: ['tall'],
    mission: () => 'Heavy waves keep coming. Drop between them, and keep the tall container central.',
  },
  {
    name: 'Long Swell',
    sea: 'waves',
    level: 1,
    featured: ['keg'],
    mission: () => 'Gentle waves rock her now and then. The barrel will roll with every one.',
  },
  {
    name: 'Wet Deck',
    sea: 'slippery',
    level: 2,
    featured: ['ballast'],
    mission: () => 'Rain on the deck: cargo slides on gentler slopes. Use the ballast to keep her level.',
  },
  {
    name: 'Glass and Rain',
    sea: 'slippery',
    level: 1,
    featured: ['vase'],
    mission: () => 'A slick deck and a fragile vase. Anything that slides into it, breaks it.',
  },
  {
    name: 'Black Ice',
    sea: 'slippery',
    level: 3,
    featured: ['keg', 'tall'],
    mission: () => 'An icy deck. The barrel rolls and the container tips. Pack them tight.',
  },
];

export const DIFFICULTY_LABELS: Record<DifficultyLevel, Difficulty['label']> = { 1: 'Gentle', 2: 'Choppy', 3: 'Rough' };

/** Cargo that is not a personality item: the classic ten. */
const CLASSIC: readonly CargoId[] = CARGO_IDS.filter((id) => getCargoDef(id).traits === undefined);

/** Manifest limits that keep a day loadable: never more than two massive items, total mass capped. */
export const MANIFEST_LIMITS = { maxMassive: 2, maxTotalKg: 600 } as const;

export const fitsLimits = (ids: readonly CargoId[]): boolean => {
  const masses = ids.map((id) => getCargoDef(id).mass);
  return (
    masses.filter((m) => weightClass(m) === 5).length <= MANIFEST_LIMITS.maxMassive &&
    masses.reduce((a, b) => a + b, 0) <= MANIFEST_LIMITS.maxTotalKg
  );
};

const manifestFor = (template: Template, rand: () => number): CargoId[] => {
  // Seeded draws from the classic pool until the manifest fits the limits.
  // The featured items alone always fit, so this ends; 64 tries is far more
  // than any seed has needed (daily.test.ts checks a year of days).
  for (let attempt = 0; attempt < 64; attempt++) {
    const fill = shuffle(rand, CLASSIC).slice(0, RULES.cargoCount - template.featured.length);
    const ids = [...template.featured, ...fill];
    if (fitsLimits(ids)) return shuffle(rand, ids);
  }
  // Lightest classics: always within the limits.
  const light = [...CLASSIC].sort((a, b) => getCargoDef(a).mass - getCargoDef(b).mass);
  return shuffle(rand, [...template.featured, ...light.slice(0, RULES.cargoCount - template.featured.length)]);
};

/**
 * Everything that defines a day's puzzle, derived only from the UTC date and
 * the generator version. Identical for every player on that date. `version`
 * exists so tests can show a version bump changes every day; the game always
 * uses CHALLENGE_VERSION.
 */
export const getDailyChallenge = (dateKey: string, version: number = CHALLENGE_VERSION): DailyChallenge => {
  const day = dayNumber(dateKey);
  const seed = hashSeed(`ferry-tilt:${version}:${PHYSICS_VERSION}:${dateKey}`);
  const rand = mulberry32(seed);
  const template = pick(rand, TEMPLATES);
  const sea = seaFor(template.sea, template.level, rand);
  return {
    id: challengeIdFor(dateKey, version),
    version,
    dateKey,
    dayNumber: day,
    seed,
    name: template.name,
    mission: template.mission(sea),
    cargoIds: manifestFor(template, rand),
    sea,
    difficulty: { level: template.level, label: DIFFICULTY_LABELS[template.level] },
    physicsVersion: PHYSICS_VERSION,
    scoringVersion: SCORING_VERSION,
    ferry: FERRY,
    water: WATER,
  };
};

/** Simulation options for a challenge: the same for live play, tests and replay. */
export const simOptionsFor = (challenge: Pick<DailyChallenge, 'ferry' | 'water' | 'sea'>): SimOptions => ({
  ferry: challenge.ferry,
  water: challenge.water,
  sea: challenge.sea,
});
