import { dictionaryKey } from './language.js';

// Canonical enum values used across state, settlement and projection.

/** Autonomy tiers, ascending. Tier only ever moves up, one step at a time. */
export const TIERS = ['脚本', '漂移', '觉醒', '变质'];

/** Legacy pressure levels, ascending. Retired as state (pressure is a
 * 0..100 tension-ledger number now — see tension.js); kept only so
 * stored journeys migrate by name and old prompts stay readable. */
export const PRESSURE_LEVELS = ['平稳', '轻微', '承压', '临界'];

/** Legacy defense levels, descending integrity. Retired as state;
 * kept for migration only, like PRESSURE_LEVELS. */
export const DEFENSE_LEVELS = ['完好', '动摇', '崩解', '彻底崩解'];

/** Fraction of deviation kept when a day rolls over, per tier. */
export const DEVIATION_CARRY = { 脚本: 0, 漂移: 0.3, 觉醒: 0.7, 变质: 1 };

/** Pack-declared mechanism switches. Shared code never assumes a
 * world's rituals or autonomy ladder: a pack opts in through its own
 * configuration (reception.ritualChoices, autonomyTiers, or tiered
 * characters in its archives), and undeclared packs run without them. */
export function receptionCharacter(seed) {
  const name = seed?.pack?.reception?.character;
  return typeof name === 'string' && name.trim() ? name : null;
}
export function hatRitualEnabled(seed) {
  const choices = seed?.pack?.reception?.ritualChoices;
  return Array.isArray(choices) && choices.includes('hat');
}
export function autonomyTiersEnabled(seed) {
  if (seed?.pack?.autonomyTiers === true) return true;
  if (seed?.pack?.autonomyTiers === false) return false;
  return (seed?.characters ?? []).some((c) => normalizeTier(c?.tier));
}

/** Pack-declared companions: characters who enter the world beside the
 *  player instead of waiting in it — a fellow traveller with a
 *  pre-existing relationship, declared in pack configuration as
 *  `companions: [{ name, affinity?, note? }]` (a bare name string also
 *  reads). A companion is an ordinary character in every other way:
 *  archive-driven, present from the first scene, same ledgers. What
 *  the declaration adds is only the starting position — beside the
 *  player at reception and at the transition, with the relationship
 *  the pack states instead of a stranger's zero. Undeclared packs
 *  have none and run exactly as before. */
export function companionsOf(seed) {
  const list = seed?.pack?.companions;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    const name = typeof entry === 'string' ? entry : entry?.name;
    if (typeof name !== 'string' || !name.trim()) continue;
    out.push({
      name,
      affinity: Number.isFinite(entry?.affinity) ? entry.affinity : null,
      note: typeof entry?.note === 'string' ? entry.note : '',
    });
  }
  return out;
}

/** Turns that must pass after an interlock fires before another may fire. */
export const INTERLOCK_COOLDOWN_TURNS = 4;

const TIER_ALIASES = {
  script: '脚本', scripted: '脚本', looping: '脚本', loop: '脚本',
  drift: '漂移', drifting: '漂移',
  awakened: '觉醒', awakening: '觉醒', awake: '觉醒',
  metamorphosed: '变质', metamorphosis: '变质', transformed: '变质',
};

const PRESSURE_ALIASES = {
  calm: '平稳', stable: '平稳', none: '平稳',
  mild: '轻微', light: '轻微', slight: '轻微',
  strained: '承压', pressured: '承压', high: '承压',
  critical: '临界', breaking: '临界',
};

const DEFENSE_ALIASES = {
  intact: '完好', solid: '完好',
  shaken: '动摇', wavering: '动摇', cracked: '动摇',
  collapsed: '崩解', broken: '崩解',
  'fully-collapsed': '彻底崩解', fully_collapsed: '彻底崩解',
  '已彻底崩解': '彻底崩解', '完全崩解': '彻底崩解',
};

function normalizeEnum(value, levels, aliases) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (levels.includes(v)) return v;
  return aliases[v] ?? aliases[v.toLowerCase()] ?? null;
}

export const normalizeTier = (v) => normalizeEnum(v, TIERS, TIER_ALIASES);
export const normalizePressure = (v) => normalizeEnum(v, PRESSURE_LEVELS, PRESSURE_ALIASES);
export const normalizeDefense = (v) => normalizeEnum(v, DEFENSE_LEVELS, DEFENSE_ALIASES);

/** Locations whose name marks them private: interlocks never fire there. */
export const PRIVATE_LOCATION_MARKERS = [
  '私密', '卧室', '浴室', '更衣', '密室', 'private', 'bedroom', 'bathroom',
];

export const FALLBACK_OPTIONS = [
  '先观察周围，不急着开口',
  '继续和眼前的人交谈',
  '稍作停留，看看接下来会发生什么',
  '换个位置，留意其他人的动静',
];

// Player-visible fallback copy follows the configured language; the
// dictionaries live here so adding a language is adding one entry.
const FALLBACK_OPTIONS_BY_LANGUAGE = {
  zh: FALLBACK_OPTIONS,
  en: [
    'Look around first, without speaking yet',
    'Keep talking with the person in front of you',
    'Stay a while and see what happens next',
    'Move somewhere else and watch the others',
  ],
};

export function fallbackOptions(language) {
  return FALLBACK_OPTIONS_BY_LANGUAGE[dictionaryKey(language)]
    ?? FALLBACK_OPTIONS;
}
