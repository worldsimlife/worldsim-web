// Correction events （升档事件机制）: deviation is how far a looping
// character has left her track; the further she goes, the harder the
// world pulls her back. The pull has an owner — the pack-declared
// correction agent （西部世界： 园区运维方， whose nightly reset of every
// host is the routine form of the same hand). Daytime beats are the
// agent noticing and intervening; the nightly reset adjudicates what
// the day left behind. Complying returns her to the track; evading or
// resisting leaves a scar （校正痕） — the part of her the reset cannot
// wipe — which moves her cross-day pressure/defense baselines until
// the tier-up double gate （压力 ≥85 且防御 ≤15) becomes reachable.
// Events never tier her up directly; deviation never does either.
//
// Pack declaration (engine knows stages and outcomes only):
//   pack.correction = { agent, internal, external, compliance }
// Undeclared packs, packs without autonomy tiers, non-looping
// characters and the metamorphosed tier never enter this mechanism.
// A character archive entry may override the forms per character via
// seed character.correction = { internal, external, compliance }.
//
// State per character (engine layer, never projected to the client):
//   correctionScar: 0..60
//   correctionState: {
//     fired: { notice, intervene, rupture },  // band edge latches
//     beatsDay, beatsToday, lastBeatTurn,     // rhythm caps
//     scarDay,                                // scar grows once a day
//     outcomeDay, outcome,                    // today's external outcome
//     complyStreak, lastComplyDay,            // wipe adjudication
//     markedDay,                              // notice threshold lowered
//     blankDay,                               // deep-adjustment blank
//   }
// Stored journeys without these fields start scar at 0; nothing is
// backfilled.

import { autonomyTiersEnabled, normalizeTier, PRIVATE_LOCATION_MARKERS } from './constants.js';
import { dueInterlocks } from './interlocks.js';
import { clamp, roundInt, isPlainObject } from './util.js';

export const CORRECTION_STAGES = ['notice', 'intervene', 'rupture'];
export const CORRECTION_OUTCOMES = ['顺从', '躲过', '抵抗'];
export const SCAR_MAX = 60;

const CORRECTABLE_TIERS = new Set(['脚本', '漂移', '觉醒']);
const BEATS_PER_DAY = 2;
const BEAT_INTERVAL_TURNS = 4;

export function correctionConfig(seed) {
  const c = seed?.pack?.correction;
  if (!isPlainObject(c)) return null;
  if (typeof c.agent !== 'string' || !c.agent.trim()) return null;
  return c;
}

export function correctionEnabled(seed) {
  return autonomyTiersEnabled(seed) && correctionConfig(seed) !== null;
}

export function scarOf(c) {
  return Number.isFinite(c?.correctionScar)
    ? clamp(roundInt(c.correctionScar), 0, SCAR_MAX)
    : 0;
}

function freshState() {
  return {
    fired: { notice: false, intervene: false, rupture: false },
    beatsDay: null,
    beatsToday: 0,
    lastBeatTurn: null,
    scarDay: null,
    outcomeDay: null,
    outcome: null,
    complyStreak: 0,
    lastComplyDay: null,
    markedDay: null,
    blankDay: null,
  };
}

/**
 * Bring correction fields into shape in place (idempotent, safe on
 * every read path like ensureTension). Only correctable characters in
 * a correction-declared pack gain fields; everyone else is untouched
 * (dormant fields from another pack shape are left as stored).
 */
export function ensureCorrection(state, seed) {
  if (!correctionEnabled(seed)) return state;
  for (const c of Object.values(state?.characters ?? {})) {
    if (!c || typeof c !== 'object') continue;
    if (!CORRECTABLE_TIERS.has(normalizeTier(c.tier))) continue;
    c.correctionScar = scarOf(c);
    if (!isPlainObject(c.correctionState)) c.correctionState = freshState();
    const s = c.correctionState;
    if (!isPlainObject(s.fired)) s.fired = freshState().fired;
    for (const stage of CORRECTION_STAGES) s.fired[stage] = s.fired[stage] === true;
  }
  return state;
}

/**
 * Band thresholds for this character today. The agent learns: every
 * full 20 scar lowers the intervention threshold one step
 * (60 -> 50 -> 40). A character marked by last night's reset is
 * noticed earlier today (35 -> 25).
 */
export function correctionThresholds(c, day) {
  const scar = scarOf(c);
  return {
    notice: c?.correctionState?.markedDay === day ? 25 : 35,
    intervene: 60 - 10 * Math.min(2, Math.floor(scar / 20)),
    rupture: 80,
  };
}

/** Compliance pull factor: the tighter the agent watches, the harder
 * compliance pulls deviation back （×0.4, ×0.25 once scar reaches 20). */
export function complianceFactor(c) {
  return scarOf(c) >= 20 ? 0.25 : 0.4;
}

/** Pressure baseline compliance falls back to (never raises pressure). */
export function pressureBaseline(c) {
  const scar = scarOf(c);
  return normalizeTier(c?.tier) === '漂移' ? 40 + scar / 2 : 20 + scar / 2;
}

function isPrivatePlace(state, seed) {
  const declared = seed?.pack?.privateLocations;
  if (Array.isArray(declared) && declared.includes(state.location)) return true;
  const loc = String(state.location ?? '').toLowerCase();
  return PRIVATE_LOCATION_MARKERS.some((m) => loc.includes(m));
}

/** Her scheduled post right now, parsed from the engine archive's
 * daily timeline table (same table scheduleLine reads in tier.js). */
function scheduledPost(seedChar, timeOfDay) {
  const archive = seedChar?.engineArchive;
  if (!archive) return null;
  const rows = [];
  for (const m of String(archive).matchAll(
    /\|\s*(\d{1,2}):(\d{2})\s*[-–—~]\s*(\d{1,2}):(\d{2})\s*\|\s*([^|]+)\|/g,
  )) {
    rows.push({ start: +m[1] + +m[2] / 60, end: +m[3] + +m[4] / 60, place: m[5].trim() });
  }
  if (!rows.length) return null;
  const PHASE_HOUR = [
    [/深夜|午夜/, 0], [/黎明/, 6], [/清晨|早上/, 8], [/上午/, 10],
    [/正午|中午/, 12], [/下午/, 15], [/黄昏|傍晚/, 18], [/夜晚|晚上|夜里/, 21],
  ];
  const hour = PHASE_HOUR.find(([re]) => re.test(timeOfDay ?? ''))?.[1] ?? 10;
  const row =
    rows.find((r) => hour >= r.start && hour < (r.end <= r.start ? r.end + 24 : r.end)) ??
    rows.reduce((best, r) => (Math.abs(r.start - hour) < Math.abs(best.start - hour) ? r : best));
  return row.place;
}

function atPost(state, seedChar) {
  const post = scheduledPost(seedChar, state.timeOfDay);
  if (!post || !state.location) return false;
  const loc = String(state.location);
  return loc.includes(post) || post.includes(loc);
}

function formsFor(seed, seedChar) {
  const pack = correctionConfig(seed) ?? {};
  const own = isPlainObject(seedChar?.correction) ? seedChar.correction : {};
  const pick = (key) =>
    (typeof own[key] === 'string' && own[key].trim() ? own[key].trim() : null) ??
    (typeof pack[key] === 'string' && pack[key].trim() ? pack[key].trim() : '');
  return {
    agent: pack.agent.trim(),
    internal: pick('internal'),
    external: pick('external'),
    compliance: pick('compliance'),
  };
}

/**
 * The correction beat due this turn, or null. Pure: reads state, never
 * mutates (settlement logs the firing). Edge-triggered per band: a
 * band fires once per upward crossing and re-arms when deviation
 * falls back below it (rearmCorrection, run by settlement/advanceDay).
 * Rhythm: at most two beats per character per day, at least four
 * turns apart, one world beat per turn — an interlock due this turn
 * takes the slot and correction defers. Main stage only: reception
 * and close-up chat never fire (deviation still accrues there and the
 * beat waits for the main stage). The character must be present —
 * the beat is narrated in the scene she is in. Notice （内部症状） may
 * fire anywhere; intervene/rupture need a public place or her post.
 */
export function dueCorrection(state, seed) {
  if (!state || state.phase !== 'journey') return null;
  if (!correctionEnabled(seed)) return null;
  if (dueInterlocks(state, seed).length) return null;
  const seedByName = new Map((seed?.characters ?? []).map((c) => [c.name, c]));
  const privatePlace = isPrivatePlace(state, seed);
  const candidates = [];
  for (const [name, c] of Object.entries(state.characters ?? {})) {
    if (!c?.present) continue;
    if (!CORRECTABLE_TIERS.has(normalizeTier(c.tier))) continue;
    const s = isPlainObject(c.correctionState) ? c.correctionState : freshState();
    if (s.beatsDay === state.day && (s.beatsToday ?? 0) >= BEATS_PER_DAY) continue;
    if (s.lastBeatTurn != null && state.turn + 1 - s.lastBeatTurn < BEAT_INTERVAL_TURNS) continue;
    const deviation = roundInt(c.deviation ?? 0);
    const th = correctionThresholds(c, state.day);
    const externalAllowed = !privatePlace || atPost(state, seedByName.get(name));
    let stage = null;
    if (externalAllowed && deviation >= th.rupture && !s.fired?.rupture) stage = 'rupture';
    else if (externalAllowed && deviation >= th.intervene && !s.fired?.intervene) stage = 'intervene';
    else if (deviation >= th.notice && !s.fired?.notice) stage = 'notice';
    if (!stage) continue;
    candidates.push({
      character: name,
      stage,
      deviation,
      threshold: th[stage],
      ...formsFor(seed, seedByName.get(name)),
    });
  }
  candidates.sort(
    (a, b) =>
      CORRECTION_STAGES.indexOf(b.stage) - CORRECTION_STAGES.indexOf(a.stage) ||
      b.deviation - a.deviation ||
      a.character.localeCompare(b.character),
  );
  return candidates[0] ?? null;
}

/** Re-arm band latches whose deviation has fallen back below the
 * band, so the next upward crossing fires again. */
export function rearmCorrection(c, day) {
  if (!isPlainObject(c?.correctionState)) return;
  const th = correctionThresholds(c, day);
  const deviation = roundInt(c.deviation ?? 0);
  for (const stage of CORRECTION_STAGES) {
    if (deviation < th[stage]) c.correctionState.fired[stage] = false;
  }
}

/**
 * Book one fired beat's outcome onto the character (mutates the
 * settlement's cloned character). Code-side ledger, exempt from the
 * daily tension-report quotas:
 *   顺从： deviation ×0.4 (×0.25 under close watch), pressure falls
 *         back to baseline, scar +3.
 *   躲过： deviation −10, pressure +12, scar +10.
 *   抵抗： deviation unchanged, pressure +18, defense −8, scar +12.
 * Scar grows at most once a day, on the day's first external
 * (intervene/rupture) outcome; notice beats never grow scar. The
 * outcome itself is the character's own decision as narrated — the
 * prompt binds resistance to her own desire, so player coercion
 * settles as compliance or guard/affinity damage, never scar.
 * Returns { scarDelta }.
 */
export function applyCorrectionOutcome(state, c, stage, outcome) {
  if (!isPlainObject(c.correctionState)) {
    c.correctionScar = scarOf(c);
    c.correctionState = freshState();
  }
  const s = c.correctionState;
  const day = state.day ?? 1;
  // The beat is consumed whatever the outcome: latch this band and
  // every band below it for this excursion.
  for (const st of CORRECTION_STAGES) {
    if (CORRECTION_STAGES.indexOf(st) <= CORRECTION_STAGES.indexOf(stage)) s.fired[st] = true;
  }
  s.beatsToday = s.beatsDay === day ? (s.beatsToday ?? 0) + 1 : 1;
  s.beatsDay = day;
  s.lastBeatTurn = state.turn ?? null;

  const external = stage !== 'notice';
  if (external) {
    s.outcomeDay = day;
    s.outcome = outcome;
    if (outcome === '顺从') {
      s.complyStreak =
        s.lastComplyDay === day ? (s.complyStreak ?? 1)
        : s.lastComplyDay === day - 1 ? (s.complyStreak ?? 0) + 1
        : 1;
      s.lastComplyDay = day;
    } else {
      s.complyStreak = 0;
      s.lastComplyDay = null;
    }
  }

  if (outcome === '顺从') {
    c.deviation = roundInt((c.deviation ?? 0) * complianceFactor(c));
    if (Number.isFinite(c.pressure)) {
      c.pressure = roundInt(Math.min(c.pressure, pressureBaseline(c)));
    }
  } else if (outcome === '躲过') {
    c.deviation = Math.max(0, roundInt(c.deviation ?? 0) - 10);
    if (Number.isFinite(c.pressure)) c.pressure = clamp(roundInt(c.pressure) + 12, 0, 100);
  } else if (outcome === '抵抗') {
    if (Number.isFinite(c.pressure)) c.pressure = clamp(roundInt(c.pressure) + 18, 0, 100);
    if (Number.isFinite(c.defense)) c.defense = clamp(roundInt(c.defense) - 8, 0, 100);
  }

  let scarDelta = 0;
  if (external && s.scarDay !== day) {
    scarDelta = outcome === '顺从' ? 3 : outcome === '躲过' ? 10 : 12;
    const before = scarOf(c);
    c.correctionScar = clamp(before + scarDelta, 0, SCAR_MAX);
    scarDelta = c.correctionScar - before;
    s.scarDay = day;
  }
  rearmCorrection(c, day);
  return { scarDelta };
}

/** Consume a beat whose outcome was not reported / not evidenced:
 * the world beat happened, no ledger moves. */
export function consumeCorrectionBeat(state, c, stage) {
  if (!isPlainObject(c?.correctionState)) {
    c.correctionScar = scarOf(c);
    c.correctionState = freshState();
  }
  const s = c.correctionState;
  for (const st of CORRECTION_STAGES) {
    if (CORRECTION_STAGES.indexOf(st) <= CORRECTION_STAGES.indexOf(stage)) s.fired[st] = true;
  }
  s.beatsToday = s.beatsDay === state.day ? (s.beatsToday ?? 0) + 1 : 1;
  s.beatsDay = state.day;
  s.lastBeatTurn = state.turn ?? null;
}

/**
 * Nightly reset adjudication for one character, run by advanceDay
 * before the deviation carry discount, on the ending day's deviation.
 * The reset is the correction agent's routine work, not decay:
 *   deviation ≥35: she is marked — tomorrow's notice threshold drops
 *     to 25.
 *   deviation ≥60 and she evaded/resisted an external beat today:
 *     taken for deep adjustment overnight — tomorrow she is at her
 *     post with a blank she cannot account for (blankDay); scar was
 *     already booked by the beat, never twice.
 *   scar ≥40 and two consecutive days of external compliance: deep
 *     adjustment wipes the whole stretch — scar 0, deviation 0, tier
 *     unchanged. Dragging the arc out has a price.
 * Returns { marked, deepAdjusted, wiped } for the caller (deviation
 * wipe is applied here; the carry discount runs after and keeps 0).
 */
export function correctionNight(c, endingDay) {
  const none = { marked: false, deepAdjusted: false, wiped: false };
  if (!CORRECTABLE_TIERS.has(normalizeTier(c?.tier))) return none;
  if (!isPlainObject(c.correctionState)) {
    c.correctionScar = scarOf(c);
    c.correctionState = freshState();
  }
  const s = c.correctionState;
  const deviation = roundInt(c.deviation ?? 0);
  const result = { ...none };
  if (scarOf(c) >= 40 && (s.complyStreak ?? 0) >= 2 && s.lastComplyDay === endingDay) {
    c.correctionScar = 0;
    c.deviation = 0;
    s.complyStreak = 0;
    s.lastComplyDay = null;
    s.markedDay = null;
    result.wiped = true;
    return result;
  }
  if (deviation >= 35) {
    s.markedDay = endingDay + 1;
    result.marked = true;
  }
  if (
    deviation >= 60 &&
    s.outcomeDay === endingDay &&
    (s.outcome === '躲过' || s.outcome === '抵抗')
  ) {
    s.blankDay = endingDay + 1;
    result.deepAdjusted = true;
  }
  return result;
}

/**
 * Tier-up consumption: she was not corrected back — the pulling tore
 * the structure open. Scar halves, pressure lands at 55, deviation
 * halves. Called by settlement right after the double gate passes,
 * only for correction-declared packs.
 */
export function consumeScarOnTierUp(c) {
  c.correctionScar = Math.floor(scarOf(c) / 2);
  if (Number.isFinite(c.pressure)) c.pressure = 55;
  c.deviation = roundInt((c.deviation ?? 0) / 2);
  if (isPlainObject(c.correctionState)) {
    c.correctionState.complyStreak = 0;
    c.correctionState.lastComplyDay = null;
  }
}

/** Prompt lines for a due beat, injected as a world fact like an
 * interlock node. The model narrates her response; settlement reports
 * correctionOutcome with a narration quote as basis. */
export function correctionBeatLines(beat) {
  if (!beat) return [];
  const stageText = {
    notice: `察觉：${beat.internal || '内部症状先到'}——拉扯先从她身体里显形，把她往原轨上拽。`,
    intervene: `干预：${beat.external || '外部力量到场'}——${beat.agent}察觉异常，力量到场把她往原轨上拉。`,
    rupture: `裂口：${beat.external || '外部力量到场'}正面撞上她的抵抗，校正当场失败或被她挣脱。`,
  }[beat.stage];
  return [
    '',
    '【本幕到期的校正拍（世界事实，让它自然发生）】',
    `- ${beat.character}：${stageText}`,
    `她顺从与否由她自己按档案与欲望决定，玩家的影响经剧情进入。顺从的样子：${beat.compliance || '回到原轨，日子照常'}。躲过是表面顺从、心里没回去；抵抗的根须在她自己的欲望里——玩家胁迫造成的对峙不算她的抵抗，那种局面落点是顺从重置，或戒备与好感受损。结算时在她的 characterUpdates 里报 correctionOutcome（顺从/躲过/抵抗），basis 逐字引用本幕 narration 中写她回应的原句；偏离与压力防御的校正落账由代码执行，不用另报数值替它。`,
  ];
}

/** One system-prompt line, only for correction-declared packs. */
export function correctionSystemLine(seed) {
  const config = correctionConfig(seed);
  if (!config) return null;
  return `- 校正机制：偏离越远，${config.agent.trim()}把循环角色往原轨上拉的力越大——先是内部症状，再是外部干预，夜里例行重置是同一只手。到期校正拍以世界事实注入，角色自主决定顺从、躲过或抵抗，结算报 correctionOutcome 并附 basis 引文；事件本身不升档，升档仍只由压力与防御的双门槛裁决。`;
}

/** Morning-after lines: a character taken for deep adjustment last
 * night is at her post today with a blank she cannot account for.
 * Engine fact for the narrator; she does not know what was done. */
export function correctionBlankLines(state, seed) {
  if (!state || state.phase !== 'journey' || !correctionEnabled(seed)) return [];
  const lines = [];
  for (const [name, c] of Object.entries(state.characters ?? {})) {
    if (!c?.present) continue;
    if (c.correctionState?.blankDay !== state.day) continue;
    const agent = correctionConfig(seed).agent.trim();
    lines.push(
      `- ${name}昨夜被${agent}带去深度调整：今天照常在岗位上，但有一段说不清的空白——昨天的某些事想不起来，或记得的顺序对不上。她自己不知道发生过什么，空白以日常细节显形，不点破。`,
    );
  }
  return lines.length ? ['', '【昨夜深度调整的余痕（世界事实）】', ...lines] : [];
}
