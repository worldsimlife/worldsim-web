// Residual memory （残留记忆）: what a looping character keeps of past
// days once the loop resets. One entry per character per day, written
// by the cross-day settlement itself (no extra model call): a fragment
// （重要人+重要事， precise exploitable detail blurred out) for drift
// tiers, and a fainter trace （情绪/画面残痕） for scripted tiers.
// Awakened characters read the full raw memories plus this timeline —
// they know they once had only fragments. Raw shared memories are
// never deleted; only residue fragments compact: at 14 day-fragments
// the oldest 7 merge into one head entry （总残痕）, keeping the most
// recent 7 days concrete. Non-looping characters keep no residue.

export const RESIDUE_KEEP = 7;
export const RESIDUE_MERGE_AT = 14;

const cap = (s, n) => String(s ?? '').trim().slice(0, n);

export const RESIDUE_TRACE_MAX = 40;
const GENERIC_TRACE = '记不清了，只剩一点模糊的熟悉感。';

/** Scripted-tier trace gate: the trace must stay shorter and fainter
 *  than the drift fragment — at most 40 chars, strictly shorter than
 *  the fragment, no names, no concrete facts. A model that writes the
 *  two tiers backwards gets the generic trace instead. */
export function sanitizeResidueTrace(trace, fragment, names = [], fallback = GENERIC_TRACE) {
  const t = String(trace ?? '').trim();
  if (!t || t.length > RESIDUE_TRACE_MAX) return fallback;
  if (fragment && t.length >= fragment.length) return fallback;
  if (names.some((n) => n && n.length >= 2 && t.includes(n))) return fallback;
  return t;
}

/** The character's residue ledger (array, head entry first when merged). */
export function residueOf(state, name) {
  const list = state?.residue?.[name];
  return Array.isArray(list) ? list : [];
}

const dayFragments = (list) => list.filter((e) => !e.merged);

/** Looping characters who shared today — present, in today's shared
 *  memories, or in today's close-up chat. Only they earn a residue
 *  entry at the cross-day settlement. */
export function residueCandidates(state) {
  const today = state.day;
  const names = new Set(state.present ?? []);
  for (const m of state.memories ?? []) {
    if (m.day === today) for (const n of m.characters ?? []) names.add(n);
  }
  for (const [name, rec] of Object.entries(state.chat ?? {})) {
    if ((rec?.messages ?? []).some((m) => m.day === today)) names.add(name);
  }
  return [...names].filter((n) => state.characters?.[n]?.tier);
}

/** Whether appending today's entry (or the ledger as it stands) makes
 *  a merge due: fragments reach RESIDUE_MERGE_AT. */
export function residueMergeDue(state, name, appending) {
  const count = dayFragments(residueOf(state, name)).length + (appending ? 1 : 0);
  return count >= RESIDUE_MERGE_AT;
}

/** Prompt-side task lines for the cross-day settlement: who needs an
 *  entry tonight, and whose oldest fragments must merge (with the
 *  text to merge). Director's ledger — characters perceive residue
 *  only through the tier-gated feeding below. */
export function residueTaskLines(state) {
  const candidates = residueCandidates(state);
  const mergeOnly = Object.keys(state.characters ?? {}).filter(
    (n) => state.characters[n]?.tier
      && !candidates.includes(n)
      && residueMergeDue(state, n, false),
  );
  if (!candidates.length && !mergeOnly.length) return [];
  const lines = [
    '【残留记忆结算（引擎任务）】若本幕 advanceDay 跨入新的一天，在 residueUpdates 里为下列每位循环角色写一条今日残留：residueFragment 是漂移档碎片版：重要人与重要事的碎片（一两句，精确可利用的信息——密码、具体地点细节、数字——模糊掉；好像答应过谁什么这类钩子可以留）。residueTrace 是脚本档残痕版，必须比 residueFragment 更短、更模糊：至多 40 字，只剩情绪与画面，不出现人名、不写具体的事（如「记不清了，只记得一种被注视的感觉」）。两档不可写反。非循环角色不写。',
  ];
  for (const name of candidates) {
    lines.push(`- ${name}（${state.characters[name].tier}档）`);
    if (residueMergeDue(state, name, true)) lines.push(...mergeTaskLines(state, name));
  }
  for (const name of mergeOnly) {
    lines.push(`- ${name}（${state.characters[name].tier}档，今日无新残留，只做合并）`);
    lines.push(...mergeTaskLines(state, name));
  }
  return lines;
}

function mergeTaskLines(state, name) {
  const list = residueOf(state, name);
  const head = list.find((e) => e.merged);
  const oldest = dayFragments(list).slice(0, RESIDUE_KEEP);
  const lines = [
    `  合并：${name} 的残留将满 ${RESIDUE_MERGE_AT} 条，把${head ? '已有总残痕与' : ''}最旧 ${oldest.length} 条合并，在同一条 residueUpdates 里给出 mergedResidueFragment 与 mergedResidueTrace（同样 trace 更短更模糊、无人名无具体事）（更早的事融成一片，之前都记不清了，只剩沉淀下来的情绪与重要的人影）：`,
  ];
  if (head) lines.push(`  · 总残痕（至第${head.throughDay}天）：${head.fragment}`);
  for (const e of oldest) lines.push(`  · 第${e.day}天：${e.fragment}`);
  return lines;
}

/** Fallback fragment when the model omits an entry: today's shared
 *  memories involving the character, digits scrubbed, capped. The
 *  mechanism must not depend on the model remembering the field. */
function fallbackEntry(state, name) {
  const texts = (state.memories ?? [])
    .filter((m) => m.day === state.day && (m.characters ?? []).includes(name))
    .map((m) => m.text);
  const fragment = cap(texts.join('；').replace(/\d+/g, '……'), 160)
    || '这一天好像发生过什么，细节散了。';
  return { fragment, trace: '记不清了，只剩一点模糊的熟悉感。' };
}

/**
 * Apply the cross-day residue settlement to a cloned state (mutates
 * `next`, which applySettlement already cloned). Runs only when the
 * settlement crosses into a new day; `next.day` is still the ending
 * day here. Returns applied tags.
 */
export function applyResidue(next, settlement, canon) {
  const applied = [];
  if (!next.residue || typeof next.residue !== 'object') next.residue = {};
  const updates = new Map();
  for (const u of Array.isArray(settlement.residueUpdates) ? settlement.residueUpdates : []) {
    if (!u || typeof u !== 'object' || !u.character) continue;
    const name = canon(u.character);
    if (next.characters?.[name]?.tier) updates.set(name, u);
  }
  const candidates = new Set(residueCandidates(next));
  const names = new Set([...candidates, ...updates.keys()]);
  // Merge-due ledgers compact even when the character shared nothing
  // today and the model sent no update.
  for (const name of Object.keys(next.characters ?? {})) {
    if (next.characters[name]?.tier && residueMergeDue(next, name, false)) {
      names.add(name);
    }
  }

  const knownNames = [...Object.keys(next.characters ?? {}), next.player?.name];
  for (const name of names) {
    const list = residueOf(next, name).slice();
    const update = updates.get(name);
    if (candidates.has(name) && !list.some((e) => !e.merged && e.day === next.day)) {
      const fallback = fallbackEntry(next, name);
      const fragment = cap(update?.residueFragment, 200) || fallback.fragment;
      const trace = sanitizeResidueTrace(update?.residueTrace, fragment, knownNames);
      list.push({ day: next.day, fragment, trace });
      applied.push(`residue:${name}`);
    }
    // Batch compaction: oldest 7 fragments fold into the head entry.
    let mergedText = {
      fragment: cap(update?.mergedResidueFragment, 200),
      trace: cap(update?.mergedResidueTrace, RESIDUE_TRACE_MAX + 1),
    };
    while (dayFragments(list).length >= RESIDUE_MERGE_AT) {
      const head = list.find((e) => e.merged);
      const oldest = dayFragments(list).slice(0, RESIDUE_KEEP);
      const rest = dayFragments(list).slice(RESIDUE_KEEP);
      const fragment = mergedText.fragment
        || cap([head?.fragment, ...oldest.map((e) => e.fragment)].filter(Boolean).join('；'), 200);
      const trace = sanitizeResidueTrace(mergedText.trace, fragment, knownNames, '之前的事都记不清了，只剩一片模糊的残痕。');
      list.length = 0;
      list.push(
        { merged: true, throughDay: oldest[oldest.length - 1].day, fragment, trace },
        ...rest,
      );
      mergedText = { fragment: '', trace: '' };
      applied.push(`residue-merge:${name}`);
    }
    next.residue[name] = list;
  }
  return applied;
}

/** Tier-gated residue lines for prompt feeding. Scripted reads traces,
 *  drift reads fragments, awakened reads the fragment timeline (raw
 *  memories are fed separately, in full). Non-looping: none. */
export function residueLines(state, name) {
  const tier = state.characters?.[name]?.tier;
  if (!tier) return [];
  const list = residueOf(state, name);
  if (!list.length) return [];
  const field = tier === '脚本' ? 'trace' : 'fragment';
  const label = tier === '脚本'
    ? '残留残痕（记不清的熟悉感，不成事实）'
    : tier === '漂移'
      ? '残留记忆碎片（梦与既视感，不成串）'
      : '残留记忆时间线（她曾经只有这些碎片）';
  const lines = [`【${name} 的${label}】`];
  for (const e of list) {
    const text = e[field] || e.fragment || e.trace;
    if (!text) continue;
    lines.push(e.merged ? `- 更早之前：${text}` : `- 第${e.day}天：${text}`);
  }
  return lines.length > 1 ? lines : [];
}
