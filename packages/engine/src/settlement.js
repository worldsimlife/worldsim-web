import { TIERS, fallbackOptions, normalizeTier } from './constants.js';
import {
  ensureTension, applyTensionUpdate, tensionExcluded,
  snapshotTension, recordTensionLedger,
} from './tension.js';
import {
  correctionEnabled, ensureCorrection, dueCorrection,
  applyCorrectionOutcome, consumeCorrectionBeat, consumeScarOnTierUp,
  rearmCorrection, CORRECTION_OUTCOMES,
} from './correction.js';
import { languageOf } from './language.js';
import { dueInterlocks } from './interlocks.js';
import { migrateLedger, syncDerived, setOutfit, addCarried, removeCarried } from './items.js';
import {
  isPlainObject, clamp, roundInt, asStringArray, basisInNarration, isNearDuplicate,
  canonicalName, aliasesOf, departedIn,
} from './util.js';
import { applyResidue } from './residue.js';
import { chatSeqOf } from './options.js';

/**
 * Pressure ledger gate: a genuine player dilemma only when the player's own
 * position/commitments form a clear causal chain — and never at the
 * opening, and at least 6 turns after the previous one, so ordinary
 * observation/conversation/delay stays the norm.
 */
export function playerDilemmaAllowed(state) {
  if (!state || state.phase !== 'journey' || (state.turn ?? 0) < 1) return false;
  const last = state.pressureLedger?.lastPlayerDilemmaTurn ?? -100;
  return state.turn - last >= 6;
}

/**
 * Apply one LLM settlement to state through the code gates.
 *
 * Immutable: the input state is never modified; a cloned, updated state is
 * returned. Every sub-change is judged on its own — one rejected item does
 * not sink the rest of the turn.
 *
 * ctx: { seed, interlockIds?, markInterlocks? }
 *   When ctx.seed is given, interlocks that were due at the start of the
 *   turn (and therefore fed into the prompt) are logged as fired, unless
 *   ctx.markInterlocks === false. ctx.interlockIds overrides which nodes
 *   to log.
 *
 * Returns { state, applied: string[], rejected: [{ what, reason }] }.
 */
export function applySettlement(state, settlement, ctx = {}) {
  const applied = [];
  const rejected = [];
  const reject = (what, reason) => rejected.push({ what, reason });

  if (!isPlainObject(settlement) || typeof settlement.narration !== 'string' || !settlement.narration.trim()) {
    return {
      state,
      applied,
      rejected: [{ what: 'settlement', reason: 'narration 缺失或为空，整幕不落账' }],
    };
  }

  const next = structuredClone(state);
  migrateLedger(next);
  ensureTension(next, ctx.seed ?? null);
  ensureCorrection(next, ctx.seed ?? null);
  const narration = settlement.narration;
  const seed = ctx.seed ?? null;
  // Correction beat due at the start of the turn (the one fed into the
  // prompt); judged on pre-turn state, booked before the tier-up gate.
  const correctionBeat = dueCorrection(state, seed);
  let correctionBooked = false;
  const knownNames = Object.keys(next.characters);
  const canon = (raw) => canonicalName(seed, raw, knownNames) ?? (typeof raw === 'string' ? raw.trim() : raw);
  const playerCharacter = seed?.pack?.playerCharacter ?? null;
  next.turn = (next.turn ?? 0) + 1;
  next.lastNarration = narration;
  applied.push('narration');

  for (const field of ['sceneTitle', 'location', 'timeOfDay']) {
    if (typeof settlement[field] === 'string' && settlement[field].trim()) {
      next[field] = settlement[field].trim();
      applied.push(field);
    }
  }

  // --- options: interface layer, always exactly 3 -------------------------
  const rawOptions = asStringArray(settlement.options);
  const options = [...new Set(rawOptions)].slice(0, 3);
  for (const fallback of fallbackOptions(languageOf(seed))) {
    if (options.length >= 3) break;
    if (!options.includes(fallback)) options.push(fallback);
  }
  if (rawOptions.length !== 3 || options.some((o, i) => o !== rawOptions[i])) {
    reject('options', `建议选项须恒为 3 条，收到 ${rawOptions.length} 条，已${rawOptions.length > 3 ? '截断' : '补齐'}`);
  }
  next.options = options;
  // Options cover all chat up to here (it was echoed into this
  // turn's prompt); chat after this seq makes them stale at load.
  next.optionsChatSeq = chatSeqOf(next);
  applied.push('options');

  // --- pressure ledger -----------------------------------------------------
  if (settlement.playerDilemma === true) {
    if (playerDilemmaAllowed(state)) {
      next.pressureLedger = { ...(next.pressureLedger ?? {}), lastPlayerDilemmaTurn: next.turn };
      applied.push('playerDilemma');
    } else {
      reject('playerDilemma', '压力账本未许可：开场不制造两难，两次玩家两难之间至少隔六幕日常');
    }
  }

  // --- sparse decisions (informational; capped, never roll-call) ----------
  const decisions = Array.isArray(settlement.decisions) ? settlement.decisions : [];
  decisions.forEach((d, i) => {
    if (!isPlainObject(d) || !d.character || !d.decision) {
      reject('decisions', '裁定条目缺少 character 或 decision');
    } else if (i >= 3) {
      reject(`decisions:${d.character}`, '稀疏裁定每幕至多 3 人，超出部分不采纳');
    } else {
      applied.push(`decision:${d.character}`);
    }
  });

  // --- presence ------------------------------------------------------------
  if (Array.isArray(settlement.present)) {
    const known = new Set(Object.keys(next.characters));
    for (const name of Object.keys(next.characters)) next.characters[name].present = false;
    for (const raw of asStringArray(settlement.present)) {
      const name = canon(raw);
      if (name === playerCharacter || raw === next.player?.name) continue;
      if (known.has(name)) next.characters[name].present = true;
      else reject(`present:${raw}`, '未知角色，不能凭空入场');
    }
    applied.push('present');
  }

  // --- character updates ----------------------------------------------------
  // Tension reporting scope: present characters, plus whoever made a
  // key decision this turn (decisions). Everyone else's tension
  // fields are dropped at the gate; guard only moves in present
  // interaction with the player.
  const decisionNames = new Set(
    decisions
      .filter((d) => isPlainObject(d) && d.character)
      .slice(0, 3)
      .map((d) => canon(d.character)),
  );
  for (const update of Array.isArray(settlement.characterUpdates) ? settlement.characterUpdates : []) {
    if (!isPlainObject(update) || !update.name) {
      reject('characterUpdates', '条目缺少 name');
      continue;
    }
    update.name = canon(update.name);
    const c = next.characters[update.name];
    if (!c) {
      reject(`character:${update.name}`, '未知角色，不凭空建档');
      continue;
    }
    if (typeof update.present === 'boolean') c.present = update.present;
    if (Number.isFinite(update.affinityDelta)) {
      // Same per-turn clamp the chat settlement applies (±5).
      const delta = clamp(roundInt(update.affinityDelta), -5, 5);
      c.affinity = roundInt(clamp((c.affinity ?? 0) + delta, -100, 100));
    }
    if (Number.isFinite(update.deviationDelta) && c.tier) {
      // Non-looping characters are exempt from deviation/tier settlement;
      // a model-filled delta for them is cleared, not accumulated.
      c.deviation = roundInt(clamp((c.deviation ?? 0) + update.deviationDelta, 0, 100));
    }
    // Tension ledger (same account chat settles into).
    const tensionFields = [
      'desireShift', 'restraintShift', 'pressureShift', 'defenseShift',
      'guardShift', 'released', 'feeling', 'pressure', 'defense',
    ];
    if (tensionFields.some((f) => update[f] !== undefined)) {
      if (tensionExcluded(seed, update.name)) {
        reject(`character:${update.name}.tension`, '该角色不进张力账（chat.exclude / 玩家位），不报数');
      } else if (!c.present && !decisionNames.has(update.name)) {
        reject(
          `character:${update.name}.tension`,
          '不在场且本幕未做关键决定，张力字段不入账',
        );
      } else {
        const { moved, notes } = applyTensionUpdate(next, c, update, {
          source: 'main',
          allowGuard: !!c.present,
        });
        if (moved) applied.push(`character:${update.name}.tension`);
        for (const note of notes) {
          reject(`character:${update.name}.tension`, note);
        }
      }
    }
    for (const field of ['note', 'dilemma', 'condition']) {
      if (typeof update[field] === 'string') c[field] = update[field];
    }

    // Outfit / carried items are freely mixable, but a change needs a
    //剧情依据 quoted from this turn's narration.
    const outfitAdd = asStringArray(update.outfitAdd);
    const outfitRemove = asStringArray(update.outfitRemove);
    const outfitFull = Array.isArray(update.outfit) ? asStringArray(update.outfit) : null;
    const itemsAdd = asStringArray(update.itemsAdd);
    const itemsRemove = asStringArray(update.itemsRemove);
    if (outfitFull || outfitAdd.length || outfitRemove.length || itemsAdd.length || itemsRemove.length) {
      if (basisInNarration(update.basis, narration)) {
        if (outfitFull) setOutfit(next, update.name, outfitFull);
        else {
          addCarried(next, update.name, outfitAdd);
          for (const n of outfitAdd) {
            const it = next.sceneItems.find((i) => i.name === n && i.holder === update.name);
            if (it) it.worn = true;
          }
          removeCarried(next, update.name, outfitRemove);
        }
        addCarried(next, update.name, itemsAdd);
        removeCarried(next, update.name, itemsRemove);
        applied.push(`character:${update.name}.outfit/items`);
      } else {
        reject(
          `character:${update.name}.outfit/items`,
          '服饰/随身变化缺少能在 narration 中找到的 basis 引文，拒绝落账',
        );
      }
    }

    // Correction outcome: code-side ledger, exempt from daily report
    // quotas, booked before the tier-up double gate so the same turn
    // can resist first and tier up after. Only the due beat's
    // character may report it, with a narration quote as basis.
    if (update.correctionOutcome !== undefined) {
      if (!correctionBeat || correctionBeat.character !== update.name) {
        reject(
          `character:${update.name}.correction`,
          '本幕没有对该角色到期的校正拍，correctionOutcome 不入账',
        );
      } else if (!CORRECTION_OUTCOMES.includes(update.correctionOutcome)) {
        reject(
          `character:${update.name}.correction`,
          `correctionOutcome 不在枚举内：${update.correctionOutcome}`,
        );
        consumeCorrectionBeat(next, c, correctionBeat.stage);
        correctionBooked = true;
      } else if (!basisInNarration(update.basis, narration)) {
        reject(
          `character:${update.name}.correction`,
          '校正结果缺少能在 narration 中找到的 basis 引文，拒绝落账',
        );
        consumeCorrectionBeat(next, c, correctionBeat.stage);
        correctionBooked = true;
      } else {
        const before = snapshotTension(c);
        applyCorrectionOutcome(next, c, correctionBeat.stage, update.correctionOutcome);
        recordTensionLedger(c, before, {
          day: next.day, turn: next.turn, source: 'correction',
        });
        applied.push(
          `correction:${update.name}:${correctionBeat.stage}:${update.correctionOutcome}`,
        );
        correctionBooked = true;
      }
    }

    // Tier-up: the only entrance is the numeric double gate, checked
    // against post-update pressure/defense integrity. One step, never
    // down. Desire at its threshold is loss of control, not tier-up.
    const requested = normalizeTier(update.requestedTier ?? update.tier);
    if (!c.tier && (update.tierUp === true || requested)) {
      reject(`character:${update.name}.tier`, '非循环角色不参与自主性档位结算');
    } else if (update.tierUp === true || (requested && requested !== c.tier)) {
      const currentIdx = TIERS.indexOf(c.tier);
      if (requested && TIERS.indexOf(requested) < currentIdx) {
        reject(`character:${update.name}.tier`, '档位只升不降');
      } else if (currentIdx >= TIERS.length - 1) {
        reject(`character:${update.name}.tier`, '已是最高档位');
      } else if (!(c.pressure >= 85 && c.defense <= 15)) {
        reject(
          `character:${update.name}.tier`,
          `双门槛未满足（压力=${c.pressure}，防御完整度=${c.defense}；须压力≥85且防御完整度≤15）`,
        );
      } else {
        c.tier = TIERS[currentIdx + 1];
        applied.push(`character:${update.name}.tier->${c.tier}`);
        if (correctionEnabled(seed)) {
          // Not corrected back — the pulling tore the structure open:
          // scar halves, pressure lands at 55, deviation halves.
          const before = snapshotTension(c);
          consumeScarOnTierUp(c);
          recordTensionLedger(c, before, {
            day: next.day, turn: next.turn, source: 'correction',
          });
          applied.push(`correction:${update.name}:tierUpConsume`);
        }
        if (requested && TIERS.indexOf(requested) > currentIdx + 1) {
          reject(`character:${update.name}.tier`, '一次只升一级，超出部分不采纳');
        }
      }
    }
    applied.push(`character:${update.name}`);
  }

  // A due correction beat the settlement never reported still
  // happened in the world; consume it without moving the ledger.
  if (correctionBeat && !correctionBooked) {
    const c = next.characters[correctionBeat.character];
    if (c) {
      consumeCorrectionBeat(next, c, correctionBeat.stage);
      reject(
        `character:${correctionBeat.character}.correction`,
        '到期校正拍未回报 correctionOutcome，本拍消耗、账本不动',
      );
    }
  }
  // Band latches re-arm wherever deviation fell back below the band.
  if (correctionEnabled(seed)) {
    for (const c of Object.values(next.characters)) {
      if (c?.tier) rearmCorrection(c, next.day);
    }
  }

  // --- player update ---------------------------------------------------------
  if (isPlainObject(settlement.playerUpdate)) {
    const u = settlement.playerUpdate;
    const p = next.player;
    if (typeof u.name === 'string' && u.name.trim()) p.name = u.name.trim();
    if (typeof u.identity === 'string') p.identity = u.identity;
    if (Number.isFinite(u.moneyDelta)) p.money = roundInt(Math.max(0, (p.money ?? 0) + u.moneyDelta));
    if (Number.isFinite(u.staminaDelta)) p.stamina = roundInt(clamp((p.stamina ?? 100) + u.staminaDelta, 0, 100));
    if (Number.isFinite(u.reputationDelta)) p.reputation = roundInt((p.reputation ?? 0) + u.reputationDelta);

    const outfitAdd = asStringArray(u.outfitAdd);
    const outfitRemove = asStringArray(u.outfitRemove);
    const outfitFull = Array.isArray(u.outfit) ? asStringArray(u.outfit) : null;
    const invAdd = asStringArray(u.inventoryAdd);
    const invRemove = asStringArray(u.inventoryRemove);
    if (outfitFull || outfitAdd.length || outfitRemove.length || invAdd.length || invRemove.length) {
      if (basisInNarration(u.basis, narration)) {
        if (outfitFull) setOutfit(next, p.name, outfitFull);
        else {
          addCarried(next, p.name, outfitAdd);
          for (const n of outfitAdd) {
            const it = next.sceneItems.find((i) => i.name === n && i.holder === p.name);
            if (it) it.worn = true;
          }
          removeCarried(next, p.name, outfitRemove);
        }
        addCarried(next, p.name, invAdd);
        removeCarried(next, p.name, invRemove);
        applied.push('player.outfit/inventory');
      } else {
        reject('player.outfit/inventory', '服饰/随身变化缺少能在 narration 中找到的 basis 引文，拒绝落账');
      }
    }
    applied.push('player');
  }

  // --- promise ledger ---------------------------------------------------------
  for (const update of Array.isArray(settlement.promiseUpdates) ? settlement.promiseUpdates : []) {
    if (!isPlainObject(update)) continue;
    if (update.action === 'add') {
      const from = canon(update.from);
      const to = canon(update.to);
      const { text } = update;
      if (!from || !to || typeof text !== 'string' || !text.trim()) {
        reject('promise:add', '承诺缺少 from/to/text');
        continue;
      }
      const dupe = next.promises.find(
        (p) => p.status === 'open' && p.from === from && p.to === to && isNearDuplicate(p.text, text),
      );
      if (dupe) {
        reject(`promise:${text}`, `与已有未了承诺近义重复（${dupe.id}），不重复入账`);
        continue;
      }
      const id = `promise-${next.turn}-${next.promises.length + 1}`;
      next.promises.push({ id, from, to, text: text.trim(), status: 'open', turn: next.turn });
      applied.push(`promise:add:${id}`);
    } else if (update.action === 'fulfill') {
      const target =
        next.promises.find((p) => update.id && p.id === update.id) ??
        next.promises.find(
          (p) => p.status === 'open' && update.text && isNearDuplicate(p.text, update.text),
        );
      if (!target) {
        reject('promise:fulfill', '找不到对应的未了承诺');
      } else if (target.status !== 'open') {
        reject(`promise:${target.id}`, '承诺已关闭，不能重复兑现');
      } else {
        target.status = 'fulfilled';
        applied.push(`promise:fulfill:${target.id}`);
      }
    } else {
      reject('promiseUpdates', `未知 action：${update.action}`);
    }
  }

  // --- scene item ledger -------------------------------------------------------
  for (const update of Array.isArray(settlement.sceneItemUpdates) ? settlement.sceneItemUpdates : []) {
    if (!isPlainObject(update)) continue;
    applySceneItemUpdate(next, update, narration, applied, reject);
  }

  // --- desire threads (engine-internal, evolve by near-duplicate upsert) -------
  for (const update of Array.isArray(settlement.desireThreadUpdates) ? settlement.desireThreadUpdates : []) {
    if (!isPlainObject(update) || typeof update.text !== 'string' || !update.text.trim()) continue;
    const status = update.status === 'resolved' ? 'resolved' : 'active';
    const existing = next.desireThreads.find(
      (t) => t.status === 'active' && isNearDuplicate(t.text, update.text, 0.6),
    );
    if (existing) {
      existing.text = update.text.trim();
      existing.status = status;
    } else if (status === 'active') {
      next.desireThreads.push({ text: update.text.trim(), status });
    }
    applied.push('desireThread');
  }

  // --- conflict lines (visible layer, keyed by title) ---------------------------
  // The prompt renders ledger lines decorated (code + 《title》); the
  // model echoes that decoration back as the title. Normalize before
  // keying or every echo mints a duplicate line.
  const normTitle = (t) => String(t ?? '')
    .replace(/^\s*[A-Za-z]{1,4}-\d+\s*/, '')
    .replace(/[《》〈〉\s]/g, '');
  if (Array.isArray(next.conflicts)) {
    const merged = [];
    for (const c of next.conflicts) {
      const key = normTitle(c.title);
      const hit = merged.find((m) => normTitle(m.title) === key);
      if (!hit) { merged.push(c); continue; }
      if (!hit.gist && c.gist) hit.gist = c.gist;
      if (!hit.detail && c.detail) hit.detail = c.detail;
      if (c.heat != null) hit.heat = c.heat;
      hit.involved = [...new Set([...(hit.involved ?? []), ...(c.involved ?? [])])];
      hit.lastTurn = Math.max(hit.lastTurn ?? 0, c.lastTurn ?? 0);
    }
    next.conflicts = merged;
  }
  if (Array.isArray(settlement.conflictUpdates)) {
    if (!Array.isArray(next.conflicts)) next.conflicts = [];
    for (const update of settlement.conflictUpdates) {
      if (!isPlainObject(update) || typeof update.title !== 'string' || !update.title.trim()) continue;
      const title = update.title.trim().replace(/^\s*[A-Za-z]{1,4}-\d+\s*/, '').replace(/^[《〈\s]+|[》〉\s]+$/g, '');
      let line = next.conflicts.find((c) => normTitle(c.title) === normTitle(title));
      if (!line) {
        line = { title, gist: '', involved: [], lastTurn: next.turn };
        next.conflicts.push(line);
      }
      if (typeof update.gist === 'string' && update.gist.trim()) line.gist = update.gist.trim();
      if (typeof update.detail === 'string' && update.detail.trim()) line.detail = update.detail.trim();
      if (Number.isFinite(update.heat)) line.heat = roundInt(clamp(update.heat, 0, 100));
      if (Array.isArray(update.involved)) {
        line.involved = [...new Set([...(line.involved ?? []), ...asStringArray(update.involved).map(canon)])];
      }
      line.lastTurn = next.turn;
      applied.push('conflict');
    }
  }

  // --- storylines (engine ledger, low-frequency maintenance) -----------------
  if (Array.isArray(settlement.storylineUpdates)) {
    if (!Array.isArray(next.storylines)) next.storylines = [];
    for (const update of settlement.storylineUpdates.slice(0, 3)) {
      if (!isPlainObject(update) || typeof update.title !== 'string' || !update.title.trim()) continue;
      const title = update.title.trim();
      let line = next.storylines.find((l) => l.title === title);
      if (!line) {
        line = { title, beat: '', question: '' };
        next.storylines.push(line);
      }
      if (typeof update.beat === 'string' && update.beat.trim()) line.beat = update.beat.trim();
      if (typeof update.question === 'string' && update.question.trim()) line.question = update.question.trim();
      applied.push('storyline');
    }
  }

  // --- phase transition (forward only) -----------------------------------------
  const transition = isPlainObject(settlement.phaseTransition)
    ? settlement.phaseTransition
    : typeof settlement.phaseTransition === 'string'
      ? { to: settlement.phaseTransition }
      : null;
  if (transition?.to) {
    const order = { reception: 0, journey: 1 };
    if (!(transition.to in order)) {
      reject('phaseTransition', `未知阶段：${transition.to}`);
    } else if (order[transition.to] < order[next.phase]) {
      reject('phaseTransition', '阶段只向前转场，不回退');
    } else {
      next.phase = transition.to;
      if (typeof transition.location === 'string' && transition.location.trim()) {
        next.location = transition.location.trim();
      }
      if (typeof transition.timeOfDay === 'string' && transition.timeOfDay.trim()) {
        next.timeOfDay = transition.timeOfDay.trim();
      }
      if (typeof transition.sceneTitle === 'string' && transition.sceneTitle.trim()) {
        next.sceneTitle = transition.sceneTitle.trim();
      }
      applied.push(`phase->${transition.to}`);
    }
  }

  // --- memory -------------------------------------------------------------------
  if (typeof settlement.memoryNote === 'string' && settlement.memoryNote.trim()) {
    next.memories.push({
      turn: next.turn,
      day: next.day,
      text: settlement.memoryNote.trim(),
      characters: Object.keys(next.characters).filter((n) => next.characters[n].present),
    });
    applied.push('memoryNote');
  }

  // --- interlock firing log -------------------------------------------------------
  if (ctx.markInterlocks !== false && (ctx.seed || ctx.interlockIds)) {
    const ids = ctx.interlockIds ?? dueInterlocks(state, ctx.seed).map((n) => n.id);
    for (const id of ids) {
      next.interlockLog[id] = next.day;
      next.lastInterlockTurn = next.turn;
      applied.push(`interlock:${id}`);
    }
  }

  // --- day advance flag (server invokes advanceDay atomically) ----------------------
  if (settlement.advanceDay === true) {
    // Residue settles with the ending day, before the rollover: one
    // fragment+trace per looping character who shared today, batch
    // compaction when a ledger fills. Raw memories stay untouched.
    applied.push(...applyResidue(next, settlement, canon));
    next.needsDayAdvance = true;
    applied.push('advanceDay');
  }

  // --- presence sync ----------------------------------------------------------------
  // Someone the narration wrote out of the scene is not present, whatever
  // the settlement's present list says — stale presence would keep feeding
  // their full archive into every following turn.
  const seedByName = new Map((seed?.characters ?? []).map((c) => [c.name, c]));
  for (const [name, c] of Object.entries(next.characters)) {
    if (c.present && departedIn(narration, aliasesOf(seedByName.get(name) ?? { name }))) {
      c.present = false;
      applied.push(`departed:${name}`);
    }
  }
  next.present = Object.keys(next.characters).filter((n) => next.characters[n].present);

  // --- continuity tail ---------------------------------------------------------------
  next.recentTurns = [
    ...(Array.isArray(next.recentTurns) ? next.recentTurns : []),
    {
      turn: next.turn, day: next.day, timeOfDay: next.timeOfDay,
      location: next.location, sceneTitle: next.sceneTitle,
      playerAction: typeof ctx.playerAction === 'string' ? ctx.playerAction : '',
      narration,
    },
  ].slice(-3);
  for (const name of next.present) next.characters[name].lastSeenTurn = next.turn;

  syncDerived(next);
  return { state: next, applied, rejected };
}

function mixList(list, add, remove) {
  const out = (list ?? []).filter((x) => !remove.includes(x));
  for (const item of add) if (!out.includes(item)) out.push(item);
  return out;
}

function applySceneItemUpdate(next, update, narration, applied, reject) {
  const items = next.sceneItems;
  const live = items.filter((i) => i.status !== 'gone');

  if (update.action === 'add') {
    const name = typeof update.name === 'string' ? update.name.trim() : '';
    if (!name) return reject('sceneItem:add', '物品缺少原名');
    const exact = live.find((i) => i.name === name);
    if (exact) {
      return reject(`sceneItem:${name}`, `物品已在账上（${exact.id}），移动请用 transfer/move`);
    }
    // Rename interception: an existing item's name wearing a new modifier
    // （发针 -> 珍珠发针） is the same item being renamed, not a new item.
    const renamed = live.find((i) => name.includes(i.name) || i.name.includes(name));
    if (renamed) {
      return reject(
        `sceneItem:${name}`,
        `疑似给已有物品「${renamed.name}」改名/加修饰词，物品原名不改，拒绝入账`,
      );
    }
    const id = update.id && !items.some((i) => i.id === update.id)
      ? update.id
      : `item-${next.turn}-${items.length + 1}`;
    items.push({
      id,
      name,
      holder: update.holder ?? null,
      location: update.holder ? null : (update.location ?? next.location),
      spot: update.spot ?? null,
      worn: !!update.worn,
      status: update.status ?? 'present',
    });
    return applied.push(`sceneItem:add:${id}`);
  }

  if (!['transfer', 'move', 'remove'].includes(update.action)) {
    return reject('sceneItemUpdates', `未知 action：${update.action}`);
  }

  // Locate by id, else by exact original name. A modified name is a rename.
  let item = update.id ? items.find((i) => i.id === update.id) : undefined;
  if (!item && typeof update.name === 'string') {
    item = live.find((i) => i.name === update.name.trim());
    if (!item) {
      const renamed = live.find(
        (i) => update.name.includes(i.name) || i.name.includes(update.name.trim()),
      );
      if (renamed) {
        return reject(
          `sceneItem:${update.name}`,
          `物品原名是「${renamed.name}」，改名/加修饰词的写法拒绝落账`,
        );
      }
      return reject(`sceneItem:${update.name}`, '账上没有这件物品');
    }
  }
  if (!item) return reject('sceneItemUpdates', '缺少 id 或 name，无法定位物品');
  if (typeof update.name === 'string' && update.name.trim() && update.name.trim() !== item.name) {
    return reject(`sceneItem:${item.id}`, `物品原名「${item.name}」不改，拒绝改名为「${update.name}」`);
  }
  if (item.status === 'gone') {
    return reject(`sceneItem:${item.id}`, '物品已离场，不能再转移');
  }

  if (update.action === 'remove') {
    if (!basisInNarration(update.basis, narration)) {
      return reject(`sceneItem:${item.id}`, '物品离场缺少能在 narration 中找到的 basis 引文');
    }
    item.status = 'gone';
    item.holder = null;
    item.location = null;
    item.spot = null;
    return applied.push(`sceneItem:remove:${item.id}`);
  }

  // transfer / move: changing holder or place needs a剧情依据.
  const newHolder = update.holder !== undefined ? update.holder : item.holder;
  const newLocation = update.holder
    ? null
    : update.location !== undefined
      ? update.location
      : item.location;
  const newSpot = update.spot !== undefined ? update.spot : item.spot;
  const changed =
    newHolder !== item.holder || newLocation !== item.location || newSpot !== item.spot;
  if (changed && !basisInNarration(update.basis, narration)) {
    return reject(
      `sceneItem:${item.id}`,
      '无转移依据换位：basis 引文未能在 narration 中找到，拒绝落账',
    );
  }
  if (
    newHolder &&
    newHolder !== next.player.name &&
    !(newHolder in next.characters)
  ) {
    return reject(`sceneItem:${item.id}`, `holder「${newHolder}」不是玩家或已知角色`);
  }
  item.holder = newHolder;
  item.location = newLocation;
  item.spot = newSpot;
  if (typeof update.status === 'string' && update.status.trim()) item.status = update.status;
  if (typeof update.worn === 'boolean') item.worn = update.worn && !!item.holder;
  return applied.push(`sceneItem:${update.action}:${item.id}`);
}
