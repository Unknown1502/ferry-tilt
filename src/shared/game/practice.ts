import type { CargoId } from './cargo';
import { FERRY, WATER } from '../sim/config';
import type { SeaCondition } from '../sim/environment';
import { DIFFICULTY_LABELS, FIRST_WAVE_SECONDS, SEA_STRENGTH, type DifficultyLevel, type PlayableChallenge } from './daily';

/**
 * Version of the practice sets. Bump it when a set's cargo or sea changes (or
 * the physics does), so best scores saved for the old set are not mixed in.
 */
export const PRACTICE_VERSION = 1;

/**
 * Fixed practice drills: the same cargo and sea every time, one per sea
 * condition, at the middle daily strength. Scores here never count toward the
 * daily challenge.
 */
const SETS: ReadonlyArray<{
  key: 'calm' | 'current' | 'waves' | 'slippery';
  name: string;
  mission: string;
  cargoIds: readonly CargoId[];
  level: DifficultyLevel;
  sea: SeaCondition;
}> = [
  {
    key: 'calm',
    name: 'Harbour Practice',
    mission: 'Calm water and classic cargo. Learn how weight off-centre leans her.',
    cargoIds: ['fridge', 'chest', 'barrel', 'crate', 'plank', 'watermelon', 'duck'],
    level: 1,
    sea: { kind: 'calm' },
  },
  {
    key: 'current',
    name: 'Current Drill',
    mission: 'A steady current leans her away from you. Set the ballast and heavy cargo against it.',
    cargoIds: ['ballast', 'fridge', 'chest', 'barrel', 'crate', 'plank', 'duck'],
    level: 2,
    sea: { kind: 'current', heading: Math.PI / 2, force: SEA_STRENGTH.current[2] },
  },
  {
    key: 'waves',
    name: 'Wave Drill',
    mission: 'Waves roll in on a fixed beat. Drop between them, and keep the vase clear.',
    cargoIds: ['safe', 'chest', 'keg', 'crate', 'vase', 'watermelon', 'duck'],
    level: 2,
    sea: {
      kind: 'waves',
      heading: Math.PI / 2,
      height: SEA_STRENGTH.waveHeight[2],
      period: SEA_STRENGTH.wavePeriod[2],
      firstAt: FIRST_WAVE_SECONDS,
    },
  },
  {
    key: 'slippery',
    name: 'Wet Deck Drill',
    mission: 'A wet deck: cargo slides on gentle slopes. Keep her level, and pack the barrel tight.',
    cargoIds: ['anvil', 'chest', 'tall', 'keg', 'crate', 'plank', 'duck'],
    level: 2,
    sea: { kind: 'slippery', deckFriction: SEA_STRENGTH.deckFriction[2] },
  },
];

export type PracticeKey = (typeof SETS)[number]['key'];

export const practiceIdFor = (key: PracticeKey): string => `p${PRACTICE_VERSION}-${key}`;

/** Every practice set, in menu order. */
export const PRACTICE_SETS: readonly PlayableChallenge[] = SETS.map((s) => ({
  id: practiceIdFor(s.key),
  name: s.name,
  mission: s.mission,
  cargoIds: [...s.cargoIds],
  sea: s.sea,
  difficulty: { level: s.level, label: DIFFICULTY_LABELS[s.level] },
  ferry: FERRY,
  water: WATER,
}));

/** The practice set with this id, or null. */
export const getPracticeSet = (id: string): PlayableChallenge | null => PRACTICE_SETS.find((s) => s.id === id) ?? null;
