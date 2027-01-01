// Tension–pressure ledger: one six-attribute account per character
// (desire / restraint / pressure / defense integrity / afterglow /
// threshold) plus feeling, replacing the retired pressure/defense
// four-level enums. Guard （戒备） is relationship-layer state toward the
// player, kept beside affinity, never inside the six. Mechanism source:
// muse-talk docs/DESIRE-TENSION.md; multi-character migration shape:
// worldsim docs/TENSION-PRESSURE.md. Numbers only scale intensity —
// what a character wants, fears and does comes from the archive, the
// situation and the feeling line; trust/affection are never minted by
// this ledger.
//
// State fields per character (state.characters[name]):
//   desire, restraint, pressure, defense, afterglow, threshold,
//   feeling, guard,
//   tensionLedger: recent settlement entries {day, turn, source, delta}
//     (arrow trends read the last five; capped, oldest dropped),
//   tensionDay: {day, desirePos, desireNeg, pressurePos, pressureNeg,
//     defensePos, defenseNeg} — daily-cap accounting by world day,
//   tensionCooldownDay: world day on which released happened; desire
//     does not accumulate again that day (the mechanism's 12h cooldown
//     mapped onto world time).
//
// Characters on pack.chat.exclude (minors above all) and the player
// character never enter this ledger: no fields, no injection, no
// settlement. Pack authors may override starting values per character
// via pack.tension = { [name]: {desire, restraint, pressure, defense,
// afterglow, threshold, guard} }; archives never carry numbers.

import { normalizePressure, normalizeDefense } from './constants.js';
import { clamp, roundInt, isPlainObject } from './util.js';

export const TENSION_FIELDS = [
  'desire', 'restraint', 'pressure', 'defense', 'afterglow', 'threshold',
];

export const TENSION_DEFAULTS = {
  desire: 32, restraint: 70, pressure: 20, defense: 85,
  afterglow: 0, guard: 70,
};

// Legacy enum -> numeric opening balance (stored journeys migrate on
// read, persist in the new shape on the next write; no backfill of
// history).
const LEGACY_PRESSURE = { 平稳: 20, 轻微: 40, 承压: 65, 临界: 85 };
const LEGACY_DEFENSE = { 完好: 85, 动摇: 55, 崩解: 30, 彻底崩解: 10 };

// Per-settlement clamps and per-world-day accumulation caps (positive
// and negative quotas never refund each other). Restraint and guard
// have no daily cap in the mechanism.
const SHIFT_CLAMP = { desire: 15, restraint: 15, pressure: 15, defense: 5, guard: 10 };
const DAILY_CAP = { desire: 25, pressure: 25, defense: 10 };
const LEDGER_KEEP = 30;

const rollThreshold = () => 85 + Math.floor(Math.random() * 16); // 85..100

// Migration must be stable across reads until the migrated state is
// persisted, so a missing threshold derives deterministically from the
// character name instead of re-rolling on every load. Fresh journeys
// and released cycles roll for real.
function migratedThreshold(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return 85 + (h % 16);
}

function numOr(value, fallback, lo = 0, hi = 100) {
  return Number.isFinite(value) ? clamp(roundInt(value), lo, hi) : fallback;
}

export function tensionExcluded(seed, name) {
  if (!name) return true;
  if (name === seed?.pack?.playerCharacter) return true;
  const list = seed?.pack?.chat?.exclude;
  return Array.isArray(list) && list.includes(name);
}

function packOverride(seed, name) {
  const t = seed?.pack?.tension;
  return isPlainObject(t) && isPlainObject(t[name]) ? t[name] : {};
}

/** Starting six + guard for a fresh journey (pack.tension overrides). */
export function initialTension(seed, name) {
  const o = packOverride(seed, name);
  return {
    desire: numOr(o.desire, TENSION_DEFAULTS.desire),
    restraint: numOr(o.restraint, TENSION_DEFAULTS.restraint),
    pressure: numOr(o.pressure, TENSION_DEFAULTS.pressure),
    defense: numOr(o.defense, TENSION_DEFAULTS.defense),
    afterglow: numOr(o.afterglow, TENSION_DEFAULTS.afterglow),
    threshold: numOr(o.threshold, rollThreshold(), 85, 100),
    feeling: '',
    guard: numOr(o.guard, TENSION_DEFAULTS.guard),
    tensionLedger: [],
    tensionDay: null,
  };
}

/**
 * Bring every character's tension account into the numeric shape, in
 * place. Legacy enum pressure/defense map to opening balances; the
 * other attributes start at their defaults (or pack overrides);
 * excluded characters have any tension fields stripped. Idempotent —
 * safe to call on every read path (prompt, projection, settlement).
 */
export function ensureTension(state, seed) {
  for (const [name, c] of Object.entries(state?.characters ?? {})) {
    if (!c || typeof c !== 'object') continue;
    if (tensionExcluded(seed, name)) {
      for (const f of [...TENSION_FIELDS, 'feeling', 'guard',
        'tensionLedger', 'tensionDay', 'tensionCooldownDay']) delete c[f];
      continue;
    }
    const o = packOverride(seed, name);
    if (typeof c.pressure === 'string') {
      c.pressure = LEGACY_PRESSURE[normalizePressure(c.pressure)] ?? TENSION_DEFAULTS.pressure;
    } else {
      c.pressure = numOr(c.pressure, numOr(o.pressure, TENSION_DEFAULTS.pressure));
    }
    if (typeof c.defense === 'string') {
      c.defense = LEGACY_DEFENSE[normalizeDefense(c.defense)] ?? TENSION_DEFAULTS.defense;
    } else {
      c.defense = numOr(c.defense, numOr(o.defense, TENSION_DEFAULTS.defense));
    }
    c.desire = numOr(c.desire, numOr(o.desire, TENSION_DEFAULTS.desire));
    c.restraint = numOr(c.restraint, numOr(o.restraint, TENSION_DEFAULTS.restraint));
    c.afterglow = numOr(c.afterglow, numOr(o.afterglow, TENSION_DEFAULTS.afterglow));
    c.threshold = numOr(c.threshold, numOr(o.threshold, migratedThreshold(name), 85, 100), 85, 100);
    if (typeof c.feeling !== 'string') c.feeling = '';
    c.guard = numOr(c.guard, numOr(o.guard, TENSION_DEFAULTS.guard));
    if (!Array.isArray(c.tensionLedger)) c.tensionLedger = [];
    if (c.tensionLedger.length > LEDGER_KEEP) {
      c.tensionLedger = c.tensionLedger.slice(-LEDGER_KEEP);
    }
    if (!isPlainObject(c.tensionDay)) c.tensionDay = null;
  }
  return state;
}

export function hasTension(c) {
  return !!c && TENSION_FIELDS.every((f) => Number.isFinite(c[f]));
}

/** Tension snapshot for ledger recording by other engine ledgers
 * (correction outcomes move pressure/defense outside report quotas
 * but still belong in the trend ledger). */
export function snapshotTension(c) {
  const s = {};
  for (const f of [...TENSION_FIELDS, 'guard']) s[f] = c[f] ?? 0;
  return s;
}

export function recordTensionLedger(c, before, meta) {
  const after = snapshotTension(c);
  const delta = {};
  let moved = false;
  for (const f of Object.keys(after)) {
    delta[f] = after[f] - (before[f] ?? 0);
    if (delta[f] !== 0) moved = true;
  }
  if (!moved) return false;
  if (!Array.isArray(c.tensionLedger)) c.tensionLedger = [];
  c.tensionLedger.push({
    day: meta.day, turn: meta.turn ?? null, source: meta.source, delta,
  });
  if (c.tensionLedger.length > LEDGER_KEEP) {
    c.tensionLedger = c.tensionLedger.slice(-LEDGER_KEEP);
  }
  return true;
}

function dayCounters(c, day) {
  if (!isPlainObject(c.tensionDay) || c.tensionDay.day !== day) {
    c.tensionDay = {
      day, desirePos: 0, desireNeg: 0,
      pressurePos: 0, pressureNeg: 0, defensePos: 0, defenseNeg: 0,
    };
  }
  return c.tensionDay;
}

/**
 * Apply one settlement's tension report to a character through the
 * clamps. `update` carries desireShift / restraintShift /
 * pressureShift (±15), defenseShift (±5), guardShift (±10, only when
 * opts.allowGuard — an interaction with the player), released and
 * feeling. Legacy pressure/defense enum values are still accepted as
 * set-to-mapped-balance for tolerance, though no schema emits them.
 * Reporting scope (present / key decision / chat partner, never
 * excluded) is the caller's gate; this function assumes it passed.
 * Returns { moved, notes } — notes explain anything clamped away.
 */
export function applyTensionUpdate(state, c, update, opts = {}) {
  const notes = [];
  if (!hasTension(c) || !isPlainObject(update)) return { moved: false, notes };
  const day = state.day ?? 1;
  const counters = dayCounters(c, day);
  const before = snapshotTension(c);
  const released = update.released === true;

  const applyShift = (field, raw) => {
    if (!Number.isFinite(raw) || raw === 0) return;
    let shift = clamp(roundInt(raw), -SHIFT_CLAMP[field], SHIFT_CLAMP[field]);
    if (field === 'desire' && released) {
      notes.push('released 本轮 desireShift 不再叠加');
      return;
    }
    if (field === 'desire' && shift > 0 && c.tensionCooldownDay === day) {
      notes.push('released 冷却期内渴望不积累');
      return;
    }
    // Actual movement after the 0..100 clamp is what the daily cap
    // meters; positive and negative quotas never refund each other.
    let delta = clamp(c[field] + shift, 0, 100) - c[field];
    const cap = DAILY_CAP[field];
    if (cap && delta !== 0) {
      const key = delta > 0 ? `${field}Pos` : `${field}Neg`;
      const room = Math.max(0, cap - (counters[key] ?? 0));
      if (Math.abs(delta) > room) {
        notes.push(`${field} 已达本日${delta > 0 ? '正向' : '负向'}上限 ${cap}，超出部分不入账`);
        delta = Math.sign(delta) * room;
      }
      counters[key] = (counters[key] ?? 0) + Math.abs(delta);
    }
    c[field] += delta;
  };

  applyShift('desire', update.desireShift);
  applyShift('restraint', update.restraintShift);
  applyShift('pressure', update.pressureShift);
  applyShift('defense', update.defenseShift);
  if (opts.allowGuard) applyShift('guard', update.guardShift);
  else if (Number.isFinite(update.guardShift) && update.guardShift !== 0) {
    notes.push('戒备只在与玩家互动的结算里报，本条不入账');
  }

  // Legacy enum tolerance: set to the mapped balance, metered like a
  // shift would be is over-engineering — these only arrive from old
  // cached prompts; the balance simply lands.
  if (typeof update.pressure === 'string') {
    const p = LEGACY_PRESSURE[normalizePressure(update.pressure)];
    if (p !== undefined) c.pressure = p;
    else notes.push(`压力值不在枚举内：${update.pressure}`);
  }
  if (typeof update.defense === 'string') {
    const d = LEGACY_DEFENSE[normalizeDefense(update.defense)];
    if (d !== undefined) c.defense = d;
    else notes.push(`防御值不在枚举内：${update.defense}`);
  }

  if (released) {
    // Thoroughly satisfied: desire falls to a residue, afterglow
    // rises, the cycle's threshold re-rolls, load sheds 20 (floor 5,
    // outside the daily negative quota), and desire stops
    // accumulating for the rest of the world day.
    c.desire = 10 + Math.floor(Math.random() * 16); // 10..25
    c.afterglow = 80;
    c.threshold = rollThreshold();
    c.pressure = Math.max(5, c.pressure - 20);
    c.tensionCooldownDay = day;
  }

  if (typeof update.feeling === 'string' && update.feeling.trim()) {
    c.feeling = update.feeling.trim().slice(0, 200);
  }

  const moved = recordTensionLedger(c, before, {
    day, turn: state.turn ?? null, source: opts.source ?? 'main',
  });
  return { moved, notes };
}

/**
 * Cross-day decay/repair and loop-tier fallback, in place. World time
 * only: one advanceDay is roughly a day of the mechanism's hourly
 * rates (afterglow −4/h, idle desire −0.5/h past 12h idle, pressure
 * −1/h toward baseline doubled under high afterglow, defense +2 per
 * low-pressure day up to 90). Loop tiers: 脚本 resets the six to
 * initial; 漂移 keeps a residue (desire/pressure capped low, defense
 * not refilled past the wavering band, feeling cleared); 觉醒 and
 * 变质 carry everything (decay/repair still apply — time passes);
 * non-looping characters only decay/repair, never reset.
 *
 * Correction scar (correction.js) moves the reset baselines: the
 * nightly reset is the correction agent's work, and scar is what it
 * cannot wipe. 脚本 wakes at pressure 20+scar/2, defense 85−scar;
 * 漂移 pressure cap 40+scar/2, defense floor max(15, 40−scar/2).
 * Scar 0 (every stored journey, undeclared packs) is exactly the old
 * reset. 觉醒/变质 carry everything, scar included.
 */
export function advanceTensionDay(state, seed, name, c, endingDay) {
  if (!hasTension(c)) return;
  const before = snapshotTension(c);
  const tier = c.tier ?? null;
  const scar = Number.isFinite(c.correctionScar)
    ? clamp(roundInt(c.correctionScar), 0, 60)
    : 0;
  if (tier === '脚本') {
    const initial = initialTension(seed, name);
    Object.assign(c, initial, {
      guard: c.guard, tensionLedger: c.tensionLedger,
      pressure: clamp(roundInt(initial.pressure + scar / 2), 0, 100),
      defense: clamp(roundInt(initial.defense - scar), 0, 100),
    });
    delete c.tensionCooldownDay;
  } else {
    const counters = isPlainObject(c.tensionDay) && c.tensionDay.day === endingDay
      ? c.tensionDay : null;
    const desireActive = !!counters && (counters.desirePos + counters.desireNeg) > 0;
    const endingPressure = c.pressure;
    const endingAfterglow = c.afterglow;
    c.afterglow = Math.max(0, c.afterglow - 64);
    if (!desireActive && c.desire > 10) c.desire = Math.max(10, c.desire - 6);
    if (c.pressure > 20) {
      const fall = endingAfterglow >= 50 ? 48 : 24;
      c.pressure = Math.max(20, c.pressure - fall);
    }
    if (endingPressure < 40 && c.defense < 90) {
      c.defense = Math.min(90, c.defense + 2);
    }
    if (tier === '漂移') {
      c.desire = Math.min(c.desire, 40);
      c.pressure = Math.min(c.pressure, roundInt(40 + scar / 2));
      c.defense = Math.max(c.defense, roundInt(Math.max(15, 40 - scar / 2)));
      c.feeling = '';
    }
    if (c.tensionCooldownDay !== undefined && c.tensionCooldownDay < state.day) {
      delete c.tensionCooldownDay;
    }
  }
  c.tensionDay = null; // fresh quotas for the new world day, lazily
  recordTensionLedger(c, before, { day: state.day, turn: state.turn ?? null, source: 'day' });
}

/** Direction arrows: net movement over the last five ledger entries. */
export function tensionTrend(c) {
  const trend = {};
  const entries = Array.isArray(c?.tensionLedger) ? c.tensionLedger.slice(-5) : [];
  for (const f of [...TENSION_FIELDS, 'guard']) {
    const net = entries.reduce((sum, e) => sum + (e.delta?.[f] ?? 0), 0);
    trend[f] = net >= 0.5 ? 'up' : net <= -0.5 ? 'down' : null;
  }
  return trend;
}

/** Visible-layer view for the relationship page (null = no account). */
export function tensionView(c) {
  if (!hasTension(c)) return null;
  return {
    desire: roundInt(c.desire),
    restraint: roundInt(c.restraint),
    pressure: roundInt(c.pressure),
    defense: roundInt(c.defense),
    afterglow: roundInt(c.afterglow),
    threshold: roundInt(c.threshold),
    feeling: c.feeling ?? '',
    guard: roundInt(c.guard ?? TENSION_DEFAULTS.guard),
    trend: tensionTrend(c),
  };
}

// ---------------------------------------------------------------------------
// Prompt copy. The mechanism explanation is stated once per prompt;
// per-character state lines carry only numbers and feeling. Main stage
// speaks about the character (narrative perspective), chat speaks to
// the character (second person, the muse-talk sample's voice).
// ---------------------------------------------------------------------------

const MECHANISM_LINES = [
  '六属性是角色自身的状态（0〜100）：渴望程度是基本需要（安全、归属与被爱、自主、胜任与创造、被看见与被尊重、愉悦与亲密、意义与被需要）未被满足时的总张力，哪一种浮上来由当下决定；自我调节是标准、恐惧、原则与理性判断合起来压住冲动的力气；压力是总负荷——外部要求与内部冲突超过应对资源的程度，要求逼近、局面失控感涨它，要求解除、有人支持、掌控感回来降它；防御完整度是自我结构还剩多少完整，高压持续会磨它，被击中要害掉得快，休息、被接住慢慢修复；余韵是被彻底满足后的慵懒满足，随时间退去；忍耐极限（85〜100）是这一周期能忍到哪，满足后重新定。数值只调强度，方向与分寸由档案、记忆和共同经历决定；不对玩家报数。',
  '三条比较线：渴望超过自我调节，压不住了，会主动发起、把渴望说出口或付诸行动，但仍清醒拿捏分寸；渴望涨到忍耐极限，张力超过这一周期能承受的总量，可能失控，形式由当下决定——调节还压得住而渴望已到极限时，忍得很费力，张力全压在表面之下；压力与防御比：压力高而防御完好是吃力但稳，压力高且防御低是结构在碎，防御的样子会变形——否认、投射、退行，按这个人的方式显形。防御完好时调节松下来是放松，防御在碎时同样的松动是失守。自我调节也缓冲压力：调节高时压力显形慢、防御磨得慢，调节低时同样的压力直接变成应激、防御掉得快。',
  '两层边界：戒备是对玩家的关系层状态，和好感同层不同义（喜欢但仍戒备、信任但不亲近都可以）。防御完整度下降是损伤，不是亲近：完全信任时主动放下戒备，结构完好、是自己选择放下，防御数据还在、完整度不降（被稳稳接住还会微升），松下来的是自我调节、降下去的是压力、戒备随之下降；只有崩溃式解除才是防御下降。',
  '阶段参考：渴望 0〜39 平稳、40〜64 升温、65〜84 难耐、85〜极限 动摇、到极限失控，余韵高时以满足慵懒为主；压力 0〜39 从容、40〜64 承压、65〜84 高压、85〜100 临界；防御 70〜100 完好、40〜69 动摇、15〜39 崩解边缘、0〜14 结构已碎。这是参考，不是剧本。',
];

const MAGNITUDE_LINES = [
  "报数 量级（单次事件 / 一天总量 / 端点与极端含义）：",
  "渴望（快变量）：需要被唤起 +1〜5，受阻悬而未决 +6〜12，被剥夺威胁 +8〜15；被部分满足 −1〜5，明显填上一大块 −6〜15。/ 一天单向涨落寻常 5〜12，强烈的一天 15〜25（涨与落分开计）。/ 100：所有没被满足的需要同时压到顶，理智、体面、后果都拦不住——不是「想要」，是「必须现在、不计代价也要立刻行动」。0：需要全被满足，无所求，整个人是松的。实际在涨到忍耐极限（85〜100）时先失控，100 是理论满格；彻底满足后落回低位、余韵升起。",
  "自我调节：安全感增加、代价感降低 −1〜5；风险或代价变具体、原则被触碰 +1〜5，触及根本 +6〜15。/ 一天松动或收紧寻常 3〜8。/ 100：压住冲动的力量满格——心里再翻腾，面上什么都不说、什么都不做。0：没有任何压制力量，想什么说什么、想做什么做什么，冲动直接成行动。低于渴望即压不住渴望。",
  "压力（快变量）：要求新增逼近 +2〜8，超过应对资源、失控感 +8〜15；要求解除、得到支持 −2〜10。/ 一天单向涨落寻常 5〜12，强烈的一天 15〜25（涨与落分开计）。/ 100：外部要求与内部冲突彻底超过应对资源——脑子转不动，判断和行动都变形，只剩应激。0：没有任何负荷，游刃有余。85 以上临界，防御同时低是结构在碎。",
  "防御完整度（慢变量）：多数轮次 0；持续承压 −1，被击中要害 −2〜5；被稳稳接住、修复 +1〜3。信任下放下戒备不报负数。/ 一天寻常不动，掉 10 是结构大损。/ 0：自我叙事崩了——说的话前后矛盾，情绪失控，否认、投射、退行全开，言行和平时判若两人，维持不住「我是谁、我在做什么」。100：结构完好，知道自己是谁、要什么、底线在哪，压力再大也不变形（寻常在 85 上下，修复上限 90，100 是理论满格）。40 以下动摇，15 以下崩解边缘。",
  "戒备（关系层，慢变量）：言语示好 1 点上下，实际行动、守约、并肩经历具体的事 2〜3，重大托付 4〜5；同类示好边际递减。/ 一天下降寻常 3〜5，整天经历具体的事 6〜10，超过要有改变关系性质的大事，初识更慢；回升可以比下降快，被失信冒犯一天回升 5〜10 不奇怪。/ 100：把对方当明确的威胁，一句话都不信、一步都不让靠近，随时准备反击或离开。0：完全不设防，后背全交出来，最脆弱的样子也不藏。约 70 初识、50 熟悉、30 信任的同伴、15 亲近，言行亲疏与所在带一致。",
  "好感（关系层，慢变量）：量级同戒备；被刺伤、被轻视时下降，量级对称，重大背叛一次 −4〜5 以上。/ 一天寻常 3〜5，密集 6〜10。/ 100：这个人进了生命中心，为他改计划、改命都愿意。−100：深仇大恨，见面就是清算。0：陌生人，无感。10 有好感，15 言行已显亲近，30 深厚。",
  "余韵与忍耐极限不报数：余韵 100 是被彻底满足后的慵懒满格，什么都不想争，身体和心里都是满的；0 是没有余韵，需要重新开始累积。忍耐极限 85〜100 是这一周期能忍到哪，满足后重新定。",
  "这是量级参考不是硬上限，报多少由你按这个人、这一天的事自己判；真正的大事可以例外，但例外要有大事撑着。",
  'released 只在本轮渴望被彻底满足时为 true（代码落账：渴望落至低位、余韵升起、极限重掷、压力卸一截）。feeling 变了才填：一句话，写这一轮让数值动起来的那个感受，不用机制的词——不说「渴望被填上」「被选择」这类分类汇报，写具体浮上来的东西；没变省略，沿用上一句。',
];

/** System-prompt lines for the main stage (narrative perspective).
 * The tier-up gate line only rides along for packs that declare the
 * autonomy ladder. */
export function tensionMainSystemLines({ autonomyTiers = false } = {}) {
  return [
    '- 张力—压力账：每位角色一本六属性账（渴望、自我调节、压力、防御完整度、余韵、忍耐极限）加对玩家的戒备，状态行只给在场角色。结算时只为在场、或本幕做了关键决定（decisions 里）的人报数，其余人不写这些字段、不替缺席者评估；guardShift 只报本幕与玩家当面互动的人。字段：desireShift / restraintShift / pressureShift（各 −15〜15）、defenseShift（−5〜5）、guardShift（−10〜10）、released、feeling。稀疏：没变化不写。',
    ...MECHANISM_LINES.map((l) => `- ${l}`),
    ...MAGNITUDE_LINES.map((l) => `- ${l}`),
    ...(autonomyTiers
      ? ['- 自主性升档闸门读数值：压力 ≥85 且防御完整度 ≤15 的那一幕才可申请升一档（tierUp），代码裁决；渴望到极限是失控追求，不触发升档，两个事件分开。']
      : []),
  ];
}

/** System-prompt lines for close-up chat (second person). */
export function tensionChatSystemLines() {
  return [
    '- 张力—压力账：你有一本六属性账（渴望、自我调节、压力、防御完整度、余韵、忍耐极限）加对玩家的戒备，状态行在下面。结算只报你自己：desireShift / restraintShift / pressureShift（各 −15〜15）、defenseShift（−5〜5）、guardShift（−10〜10，对玩家的戒备变化）、released、feeling。稀疏：没变化不写；聊过的话回主线算数，这本账也一样。',
    ...MECHANISM_LINES.map((l) => `- ${l}`),
    ...MAGNITUDE_LINES.map((l) => `- ${l}`),
  ];
}

/** Relationship-stage word for a guard value, derived from the bands
 * in the magnitude lines (display derivation only, never a gate). */
export function guardStageWord(guard) {
  const g = roundInt(guard ?? TENSION_DEFAULTS.guard);
  if (g >= 85) return '戒备深重';
  if (g >= 60) return '初识';
  if (g >= 40) return '熟悉';
  if (g >= 23) return '信任的同伴';
  return '亲近';
}

/**
 * Per-character state lines. Main stage: third person, present
 * characters only (caller gates). Chat: second person.
 */
export function tensionStateLines(c, name, { secondPerson = false } = {}) {
  if (!hasTension(c)) return [];
  const who = secondPerson ? '你' : name;
  const guard = roundInt(c.guard ?? TENSION_DEFAULTS.guard);
  const lines = [
    `张力账（引擎层）：${who}渴望 ${roundInt(c.desire)}，自我调节 ${roundInt(c.restraint)}，`
    + `压力 ${roundInt(c.pressure)}，防御完整度 ${roundInt(c.defense)}，`
    + `余韵 ${roundInt(c.afterglow)}，忍耐极限 ${roundInt(c.threshold)}，`
    + `对玩家戒备 ${guard}（${guardStageWord(guard)}）。`,
  ];
  if (c.feeling) {
    lines.push(secondPerson
      ? `你写下的感受：「${c.feeling}」`
      : `${name}此刻的感受：「${c.feeling}」`);
  }
  return lines;
}

/** JSON-schema fragments shared by settlement and chat schemas. */
export const TENSION_SHIFT_SCHEMA = {
  desireShift: {
    type: 'number',
    description: '渴望程度变化 −15〜15，稀疏：没变化省略。量级见系统提示的报数参考。',
  },
  restraintShift: {
    type: 'number',
    description: '自我调节强度变化 −15〜15，稀疏：没变化省略。',
  },
  pressureShift: {
    type: 'number',
    description: '压力变化 −15〜15，稀疏：没变化省略。',
  },
  defenseShift: {
    type: 'number',
    description: '防御完整度变化 −5〜5，慢变量：多数轮次省略或 0。信任下放下戒备不报负数。',
  },
  guardShift: {
    type: 'number',
    description: '对玩家戒备变化 −10〜10，只在与玩家互动时报；信任放下戒备报负数。慢变量，量级见系统提示的报数参考。',
  },
  released: {
    type: 'boolean',
    description: '本轮渴望被彻底满足时为 true，其余省略。',
  },
  feeling: {
    type: 'string',
    description: '一句话写这一轮让数值动起来的感受，不用机制的词；感受没变省略。',
  },
};
