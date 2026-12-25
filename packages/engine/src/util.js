// Small pure helpers shared by the gates.

export const isPlainObject = (v) =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/**
 * Stats live on integer scales (affinity -100..100, deviation/stamina/heat
 * 0..100, money, reputation). Models sometimes emit fractional deltas;
 * accumulating them verbatim grows float tails (0.17000000000000004) that
 * surface in the UI and prompts. Round at the settlement gate — the schema
 * stays `number` so a fractional delta never rejects a whole turn.
 */
export const roundInt = (n) => Math.round(n) + 0; // +0 normalizes -0

export const asStringArray = (v) =>
  Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()) : [];

/** Collapse whitespace so a quoted basis can be found inside narration. */
export const squash = (s) => String(s ?? '').replace(/\s+/g, '');

/**
 * A basis citation counts only if it is a non-trivial quote that actually
 * appears in this turn's narration.
 */
export function basisInNarration(basis, narration) {
  if (typeof basis !== 'string' || squash(basis).length < 2) return false;
  return squash(narration).includes(squash(basis));
}

// Lexical near-duplicate detection for promises / desire threads.
// This is deliberately not semantic embedding: it catches rewordings that
// share most of their characters, plus a few common synonym swaps.
const SYNONYMS = [
  [/明日|翌日/g, '明天'],
  [/明早/g, '明天早上'],
  [/今晚|今夜/g, '今晚'],
  [/进镇|入镇|去镇上|到镇上|回镇上/g, '进镇'],
  [/一定|必定|肯定/g, '一定'],
  [/等你|等着你/g, '等你'],
  [/带你|领你/g, '带你'],
  [/答应|承诺|保证/g, '答应'],
];

export function normalizeText(s) {
  let t = String(s ?? '').toLowerCase();
  for (const [re, rep] of SYNONYMS) t = t.replace(re, rep);
  return t.replace(/[\s\p{P}\p{S}]/gu, '');
}

function bigrams(s) {
  const out = new Map();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Dice coefficient over character bigrams of the normalized texts, 0..1. */
export function textSimilarity(a, b) {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) return na === nb ? 1 : 0;
  const ba = bigrams(na);
  const bb = bigrams(nb);
  let hit = 0;
  for (const [g, count] of ba) hit += Math.min(count, bb.get(g) ?? 0);
  return (2 * hit) / (na.length - 1 + (nb.length - 1));
}

export const isNearDuplicate = (a, b, threshold = 0.72) =>
  textSimilarity(a, b) >= threshold;

/** All names a character answers to: canonical name, pack aliases, first name. */
export function aliasesOf(seedChar) {
  if (!seedChar?.name) return [];
  const out = [seedChar.name, ...(Array.isArray(seedChar.aliases) ? seedChar.aliases : [])];
  const first = seedChar.name.split(/\s+/)[0];
  if (first && first !== seedChar.name) out.push(first);
  return [...new Set(out.filter((a) => typeof a === 'string' && a.trim()))];
}

/**
 * Resolve a model-written name to the canonical character name: exact name,
 * pack alias （安吉拉 -> Angela), or unique first name (Dolores -> Dolores
 * Abernathy). Returns null when nothing matches — unknown people are never
 * invented. Without a seed, only exact state keys resolve (caller passes
 * knownNames).
 */
export function canonicalName(seed, raw, knownNames) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const name = raw.trim();
  const chars = seed?.characters ?? [];
  for (const c of chars) if (c.name === name) return c.name;
  for (const c of chars) if (aliasesOf(c).includes(name)) return c.name;
  if (knownNames?.includes(name)) return name;
  return null;
}

const SEPARATION_AFTER =
  /离开|走远|远去|消失|不见了|被带走|被带回|冲散|走散|分开走|转身离|退回|撤离|逃出|逃走|拐向|拐进|冲向|消失在|冲过|逃过/;
const REENTRY_AFTER = /回来|回到|走进|进入|推门进来|重新出现/;

/**
 * Did the narration write this person out of the scene? Name followed (same
 * sentence) by a separation verb, with no later re-entry and no sign of
 * moving together with the player. Simplified port of the original space's
 * departedIn gate: stale presence must not keep feeding a departed
 * character's full archive into every following turn.
 */
export function departedIn(narration, aliases) {
  const clean = String(narration ?? '');
  let lastDeparture = -1;
  let lastReentry = -1;
  for (const alias of aliases) {
    let idx = clean.indexOf(alias);
    while (idx >= 0) {
      const after = clean.slice(idx + alias.length, idx + alias.length + 36).split(/[。！？\n]/)[0] ?? '';
      const before = (clean.slice(Math.max(0, idx - 14), idx).split(/[。！？\n]/).pop() ?? '');
      const movingTogether =
        /牵着|带着|陪着|挽着|一起/.test(before) ||
        /随你|跟着你|在你身侧|走在你身侧|与你一起|陪你/.test(after);
      if (!movingTogether && SEPARATION_AFTER.test(after)) lastDeparture = Math.max(lastDeparture, idx);
      if (REENTRY_AFTER.test(after)) lastReentry = Math.max(lastReentry, idx);
      idx = clean.indexOf(alias, idx + alias.length);
    }
  }
  return lastDeparture >= 0 && lastDeparture > lastReentry;
}

/** "09:30" -> minutes since midnight; null when not a clock time. */
export function clockMinutes(value) {
  const m = String(value ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Does an interlock's timeOfDay cover the state's timeOfDay? Interlock
 * tables carry ranges ("09:30-11:00") and trigger markers （触发式）; state
 * carries a clock time or a phase label （清晨/上午/...). Ranges match clock
 * times inside them and phase labels whose span overlaps; a bare clock
 * matches the hour it falls in; equal labels match. 触发式 never fires on
 * the clock — it is driven by story events, not the timetable.
 */
const PHASE_SPANS = {
  清晨: [5 * 60, 8 * 60], 黎明: [5 * 60, 7 * 60], 上午: [8 * 60, 12 * 60],
  正午: [11 * 60, 13 * 60], 中午: [11 * 60, 13 * 60], 下午: [13 * 60, 17 * 60],
  黄昏: [17 * 60, 20 * 60], 傍晚: [17 * 60, 20 * 60], 夜晚: [20 * 60, 24 * 60],
  晚上: [20 * 60, 24 * 60], 深夜: [0, 5 * 60], 午夜: [0, 2 * 60],
  morning: [5 * 60, 12 * 60], noon: [11 * 60, 13 * 60],
  afternoon: [13 * 60, 17 * 60], dusk: [17 * 60, 20 * 60],
  evening: [17 * 60, 21 * 60], night: [20 * 60, 24 * 60],
};

export function timeCovers(nodeTime, stateTime) {
  const node = String(nodeTime ?? '').trim();
  const state = String(stateTime ?? '').trim();
  if (!node || !state) return false;
  if (node === state) return true;
  if (node === '触发式') return false;
  const range = node.match(/^(\d{1,2}:\d{2})\s*[-–—~]\s*(\d{1,2}:\d{2})$/);
  const stateClock = clockMinutes(state);
  if (range) {
    const from = clockMinutes(range[1]);
    const to = clockMinutes(range[2]);
    if (stateClock != null) return stateClock >= from && stateClock <= to;
    const span = PHASE_SPANS[state];
    return span ? span[0] < to && from < span[1] : false;
  }
  const nodeClock = clockMinutes(node);
  if (nodeClock != null) {
    if (stateClock != null) return Math.abs(stateClock - nodeClock) < 60;
    const span = PHASE_SPANS[state];
    return span ? nodeClock >= span[0] && nodeClock < span[1] : false;
  }
  return false;
}

/**
 * Loose location match: interlock/region names are canonical ("Mariposa",
 * "Sweetwater Main Street") while narration locations are prose
 * ("Mariposa 酒馆大厅", "甜水镇主街"). Match when either contains the other
 * or they share a distinctive token. Null node location means the table
 * did not pin a place — the event may surface wherever its people are.
 */
export function locationMatches(nodeLocation, stateLocation) {
  if (nodeLocation == null || nodeLocation === '') return true;
  const a = String(nodeLocation).trim().toLowerCase();
  const b = String(stateLocation ?? '').trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b || b.includes(a) || a.includes(b)) return true;
  const tokens = a.split(/[\s/·、，-]+/).filter((t) => t.length >= 3);
  return tokens.some((t) => b.includes(t));
}
