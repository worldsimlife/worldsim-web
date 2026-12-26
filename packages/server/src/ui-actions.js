// UI action contract: the exact surface the shared React interface
// (packages/web/src, reused from the Westworld space) calls. The Muse
// space implements the same contract as typed actions over ctx.db /
// ctx.inference; here it runs over node:sqlite + the llm package.
// Visible layer only: everything derives from projectVisibleState +
// sanitizeVisible, never from engine archives.

import { randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { sanitizeVisible } from './visible.js';

const now = () => new Date().toISOString();
const TURN_WINDOW = 20;

// Identity labels are pack configuration (pack.json reception.identityLabels,
// read through the assembled seed's pack section); this is only the
// fallback for packs that do not declare them.
const FALLBACK_IDENTITY_LABELS = { guest: '游客' };

// Identity ids have one canonical form per pack (the identityTemplates
// key). Older saves and model output may carry a retired alias id;
// reception.identityAliases in pack config maps alias -> canonical, and
// every identity read/write resolves through it. Code never hardcodes
// an identity name.
export function canonicalIdentity(identity, aliases) {
  if (typeof identity !== 'string' || !identity) return identity ?? null;
  const target = aliases && typeof aliases === 'object' ? aliases[identity] : null;
  return typeof target === 'string' && target ? target : identity;
}

export function phaseLabel(timeOfDay) {
  const tod = String(timeOfDay ?? '').trim();
  const m = tod.match(/^(\d{1,2}):(\d{2})/);
  if (m) {
    const h = Number(m[1]);
    if (h >= 5 && h < 8) return '清晨';
    if (h >= 8 && h < 12) return '上午';
    if (h === 12) return '正午';
    if (h >= 13 && h < 17) return '下午';
    if (h >= 17 && h < 20) return '黄昏';
    if (h >= 20) return '夜晚';
    return '深夜';
  }
  for (const label of ['清晨', '黎明', '上午', '正午', '中午', '下午', '黄昏', '傍晚', '夜晚', '晚上', '深夜', '午夜']) {
    if (tod.includes(label)) return label;
  }
  return tod || '清晨';
}

function identityLabel(state, labels = FALLBACK_IDENTITY_LABELS, aliases = null) {
  if (state.player?.identityLabel) return state.player.identityLabel;
  // Old saves may store a retired alias id; resolve before labelling.
  const identity = canonicalIdentity(state.player?.identity ?? '', aliases) ?? '';
  return labels[identity] ?? FALLBACK_IDENTITY_LABELS[identity] ?? (identity || '游客');
}


// Identity templates are pack configuration: a default outfit, gear,
// money and reputation to start from. Reception choices freely mix:
// chosen gear replaces same-kind template items, refused gear is
// removed, new kinds are appended. The template never locks the guest.
const ITEM_KEYS = ['左轮', '步枪', '霰弹', '手枪', '枪套', '猎刀', '怀表', '账本', '汇票', '通缉令', '手铐', '医药箱', '吗啡', '解剖笔记', '马'];
const itemKey = (name) => ITEM_KEYS.find((k) => name.includes(k)) ?? null;
const sameItem = (a, b) => {
  const ka = itemKey(a); const kb = itemKey(b);
  return (ka && ka === kb) || a.includes(b) || b.includes(a);
};
export function mergeGear(template, chosen, excluded) {
  let gear = (template ?? []).filter((g) => !(excluded ?? []).some((x) => sameItem(g, x)));
  for (const raw of chosen ?? []) {
    const item = String(raw).trim().slice(0, 40);
    if (!item) continue;
    const at = gear.findIndex((g) => sameItem(g, item));
    if (at >= 0) gear[at] = item; else gear.push(item);
  }
  return gear.slice(0, 20);
}
const splitOutfit = (text) => String(text ?? '').split(/[、，]/).map((x) => x.trim()).filter(Boolean);

function normalizeDraft(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  return {
    guestName: typeof d.guestName === 'string' ? d.guestName : '',
    hat: d.hat === 'white' || d.hat === 'black' ? d.hat : null,
    identity: typeof d.identity === 'string' && d.identity ? d.identity : null,
    outfit: typeof d.outfit === 'string' ? d.outfit : '',
    gear: Array.isArray(d.gear) ? d.gear.filter((x) => typeof x === 'string') : [],
    gearExcluded: Array.isArray(d.gearExcluded)
      ? d.gearExcluded.filter((x) => typeof x === 'string')
      : [],
    desireThreads: Array.isArray(d.desireThreads)
      ? d.desireThreads.filter((x) => typeof x === 'string')
      : [],
    desire: typeof d.desire === 'string' ? d.desire : '',
    desireResolved: d.desireResolved === true,
  };
}


// Reception session state: the receptionist relationship plus, once the
// guest steps into the close-up chat during reception, that chat's record
// and promise ledger. Boarding carries all of it into the journey, so the
// Angela of the Welcome Center, of the chat and of the train is one person.
function normalizeSessionState(raw, legacyAngela) {
  const st = raw && typeof raw === 'object' ? raw : {};
  const a = st.angela && typeof st.angela === 'object' ? st.angela : {};
  return {
    angela: {
      affinity: Number(a.affinity ?? legacyAngela?.affinity ?? 0) || 0,
      deviation: Number(a.deviation ?? legacyAngela?.deviation ?? 0) || 0,
      tier: a.tier ?? legacyAngela?.tier ?? '脚本',
      memories: Array.isArray(a.memories) ? a.memories.filter((x) => typeof x === 'string')
        : (legacyAngela?.memories ?? []),
      note: typeof a.note === 'string' ? a.note : '',
      dilemma: typeof a.dilemma === 'string' ? a.dilemma : '',
    },
    // storyMark/sessionTag ride along: dropping them here would erase
    // the opening watermark on every load and reopen her every entry.
    chat: st.chat && Array.isArray(st.chat.messages)
      ? {
        messages: st.chat.messages,
        lastChatAt: st.chat.lastChatAt ?? null,
        ...(Number.isFinite(st.chat.storyMark) ? { storyMark: st.chat.storyMark } : {}),
        ...(st.chat.sessionTag ? { sessionTag: st.chat.sessionTag } : {}),
      }
      : null,
    promises: Array.isArray(st.promises) ? st.promises : [],
    results: st.results && typeof st.results === 'object' ? st.results : {},
  };
}

function chatLinesOf(chat, characterName, playerName) {
  return (chat?.messages ?? []).slice(-8).map((m) => {
    const text = Array.isArray(m.segments)
      ? m.segments.map((seg) => seg.text).join('')
      : (m.text ?? '');
    return `${m.role === 'guest' ? playerName : characterName}：${text}`;
  });
}

// Errors the interface may show verbatim are the ones written for the
// player (Chinese, no internals). Anything else — SQLite constraint
// text, provider failures — stays in the pending row for diagnosis and
// the player only sees that the turn did not land.
function userFacingError(err) {
  const message = String(err?.message ?? err ?? '');
  if (/[一-鿿]/.test(message) && !/SQLITE|constraint|UNIQUE/i.test(message)) {
    return message;
  }
  return '世界在你眼前凝固了一瞬，这一幕没能成立。请再试一次。';
}

// In-flight advances by `${journeyId}:${turnId}`, per database. The
// client resubmits the same turnId when the player re-enters
// mid-generation (pending recovery), so a duplicate can arrive while
// the first request is still settling; join it instead of settling
// twice and colliding on the turns unique index at persist time.
// Module-level because createUiActions itself is built per request.
const inFlightByDb = new WeakMap();
function inFlightFor(db) {
  let map = inFlightByDb.get(db);
  if (!map) {
    map = new Map();
    inFlightByDb.set(db, map);
  }
  return map;
}

/**
 * deps: { db, engine, complete(messages, schema), loadSeed(packId),
 *         loadTheme(packId), defaultPackId, syncCommit,
 *         generateImage(prompt, options?) -> { mime, data } | null,
 *         imageCapabilities { supportsReferences, maxReferences,
 *         sizeMode } | null,
 *         loadPackAsset(packId, asset) -> { mime, data } | null }
 * generateImage is optional: without it there is no baseline portrait
 * (default typographic chat layer) and no scene-still placeholder
 * anywhere. loadPackAsset feeds reference images to still generation;
 * imageCapabilities (the image provider's descriptor) caps how many
 * references are gathered — cast first, scene asset last, so
 * truncation drops scenery before likeness.
 */
export function createUiActions(deps) {
  const { db, engine, complete, loadSeed, syncCommit, generateImage, loadPackAsset } = deps;
  const imageCapabilities = deps.imageCapabilities ?? null;
  const inFlightAdvances = inFlightFor(db);
  const packId = deps.defaultPackId ?? 'westworld';
  const seed = () => loadSeed(packId);
  const receptionCfg = () => seed()?.pack?.reception ?? {};
  const identityLabels = () => receptionCfg().identityLabels ?? FALLBACK_IDENTITY_LABELS;
  const identityAliases = () => receptionCfg().identityAliases ?? null;
  const canonIdentity = (identity) => canonicalIdentity(identity, identityAliases());
  // Every draft entering or leaving reception settles its identity to
  // the canonical id, so an alias never reaches a prompt or a save.
  const draftOf = (raw) => {
    const draft = normalizeDraft(raw);
    draft.identity = canonIdentity(draft.identity);
    return draft;
  };

  const receptionSessionRow = (id) => (id
    ? db.prepare('SELECT * FROM reception_sessions WHERE id = ?').get(id) ?? null
    : null);

  function saveReceptionSession(sessionId, sessionState, exists) {
    if (exists) {
      db.prepare('UPDATE reception_sessions SET state_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(sessionState), now(), sessionId);
    } else {
      db.prepare(
        `INSERT INTO reception_sessions (id, journey_id, phase, state_json, created_at, updated_at)
         VALUES (?, NULL, 'reception', ?, ?, ?)`,
      ).run(sessionId, JSON.stringify(sessionState), now(), now());
    }
  }

  // A journey-shaped state for the reception scene, so the chat engine
  // (prompt + settlement gates) works unchanged before boarding. Only the
  // receptionist's ledgers are real here; the rest is initial state.
  function receptionChatState(sessionState, draft, character) {
    const cfg = receptionCfg();
    const state = engine.createInitialState(seed(), {
      playerName: draft.guestName || 'Guest',
      identity: draft.identity
        ? (identityLabels()[canonIdentity(draft.identity)] ?? draft.identity) : '',
      outfit: draft.outfit ? [draft.outfit] : [],
      inventory: draft.gear,
      phase: 'reception',
      location: typeof cfg.initialScene === 'string' ? cfg.initialScene : '',
      timeOfDay: cfg.initialTime ?? '07:30',
      sceneTitle: '',
    });
    state.packId = state.packId || packId;
    if (draft.hat) state.player.hat = draft.hat;
    state.desireThreads = draft.desireThreads.map((text) => ({ text, status: 'active' }));
    const c = state.characters[character];
    if (c) {
      c.affinity = Math.round(sessionState.angela.affinity ?? 0) + 0;
      c.deviation = Math.round(sessionState.angela.deviation ?? 0) + 0;
      if (sessionState.angela.tier) c.tier = sessionState.angela.tier;
      c.note = sessionState.angela.note ?? '';
      c.dilemma = sessionState.angela.dilemma ?? '';
      c.present = true;
    }
    state.present = [character];
    state.memories = sessionState.angela.memories.map((text) => ({
      turn: 0, text, characters: [character],
    }));
    state.promises = structuredClone(sessionState.promises ?? []);
    state.chat = sessionState.chat ? { [character]: structuredClone(sessionState.chat) } : {};
    return state;
  }

  function persistReceptionChat(sessionState, state, character) {
    const c = state.characters[character] ?? {};
    sessionState.angela.affinity = Math.round(c.affinity ?? 0) + 0;
    sessionState.angela.deviation = Math.round(c.deviation ?? 0) + 0;
    if (c.tier) sessionState.angela.tier = c.tier;
    sessionState.angela.note = c.note ?? '';
    sessionState.angela.dilemma = c.dilemma ?? '';
    sessionState.angela.memories = (state.memories ?? []).map((m) => m.text);
    sessionState.promises = state.promises ?? [];
    sessionState.chat = state.chat?.[character] ?? null;
  }

  // Reception opening watermark: how far the reception dialogue has
  // come. The client sends the full dialogue length alongside the
  // capped history tail it feeds the prompt — the tail's length
  // saturates at the cap, so a watermark taken from it stops rising
  // and she never reopens after the reception moves on. Older clients
  // without the field fall back to the tail length.
  function receptionStoryMark(reception) {
    const full = reception?.dialogueLength;
    if (Number.isFinite(full) && full >= 0) return Math.floor(full);
    return (Array.isArray(reception?.history) ? reception.history : []).length;
  }

  const journeyRow = (id) =>
    db.prepare('SELECT * FROM journeys WHERE id = ?').get(id) ?? null;

  // When she was last in the scene with him: the meeting an absent
  // character's chat may speak from (the engine layers what she knows
  // by presence; this only names that last time together).
  function lastEncounter(journeyId, state, character) {
    const c = state.characters?.[character];
    if (!c || c.present || !(c.lastSeenTurn > 0)) return null;
    const row = db.prepare(
      'SELECT day, time_of_day, location, scene_title FROM turns WHERE journey_id = ? AND turn_no = ?',
    ).get(journeyId, c.lastSeenTurn);
    if (!row) return null;
    return {
      day: row.day ?? 1,
      phase: phaseLabel(row.time_of_day),
      location: row.location ?? '',
      sceneTitle: row.scene_title ?? '',
      hasSnapshot: row.has_snapshot === 1,
    };
  }

  const dataUrlOf = (mime, data) =>
    `data:${mime};base64,${Buffer.from(data).toString('base64')}`;

  // Per-turn still state for a set of turn rows: current image dataUrl,
  // placeholder eligibility (scene-change / latest / deleted-still),
  // computed against the journey's full location sequence.
  function stillContexts(journeyId, rows) {
    const seq = db
      .prepare('SELECT turn_no, location FROM turns WHERE journey_id = ? ORDER BY turn_no ASC')
      .all(journeyId);
    const prevLoc = new Map();
    seq.forEach((t, i) => prevLoc.set(t.turn_no, i === 0 ? null : seq[i - 1].location));
    const latestNo = seq.length ? seq[seq.length - 1].turn_no : null;
    const images = db
      .prepare('SELECT id, turn_no, mime, data, is_current FROM turn_images WHERE journey_id = ?')
      .all(journeyId);
    const byTurn = new Map();
    for (const img of images) {
      const entry = byTurn.get(img.turn_no) ?? { current: null, any: false };
      entry.any = true;
      if (img.is_current) entry.current = img;
      byTurn.set(img.turn_no, entry);
    }
    const ctx = new Map();
    for (const row of rows) {
      const entry = byTurn.get(row.turn_no);
      const current = entry?.current ?? null;
      ctx.set(row.turn_no, {
        still: current
          ? { id: current.id, dataUrl: dataUrlOf(current.mime, current.data) }
          : null,
        stillOffer: engine.stillOffer ? engine.stillOffer({
          location: row.location,
          prevLocation: prevLoc.get(row.turn_no) ?? null,
          isLatest: row.turn_no === latestNo,
          hasStill: !!current,
          hadStill: !!entry?.any,
          imageAvailable: !!generateImage,
        }) : false,
      });
    }
    return ctx;
  }

  function visible(state) {
    return sanitizeVisible(engine.projectVisibleState(state, seed()));
  }

  // Still context for the main stage: current image (if any) and
  // whether the quiet placeholder may show. Chronicle views pass no
  // context, so no still data ever reaches the chronicle.
  function turnView(row, stillCtx = null) {
    let choices = [];
    try {
      const parsed = JSON.parse(row.options_json || '[]');
      if (Array.isArray(parsed)) choices = parsed.filter((o) => typeof o === 'string');
    } catch { /* keep empty */ }
    return {
      id: row.id,
      idx: row.turn_no,
      clientTurnId: row.client_turn_id ?? null,
      playerAction: row.action ?? '',
      narrative: row.narration ?? '',
      choices,
      day: row.day ?? 1,
      phase: phaseLabel(row.time_of_day),
      location: row.location ?? '',
      sceneTitle: row.scene_title ?? '',
      hasSnapshot: row.has_snapshot === 1,
      still: stillCtx?.still ?? null,
      stillOffer: stillCtx?.stillOffer ?? false,
    };
  }

  function detail(row) {
    const state = JSON.parse(row.state_json);
    const vis = visible(state);
    const seedChars = new Map((seed()?.characters ?? []).map((c) => [c.name, c]));
    const turnRows = db
      .prepare('SELECT id, turn_no, client_turn_id, action, narration, options_json, day, time_of_day, scene_title, location, created_at, (state_gz IS NOT NULL) AS has_snapshot FROM turns WHERE journey_id = ? ORDER BY turn_no DESC LIMIT ?')
      .all(row.id, TURN_WINDOW)
      .reverse();
    const total = db
      .prepare('SELECT COUNT(*) AS n FROM turns WHERE journey_id = ?')
      .get(row.id).n;
    const allTurns = db
      .prepare('SELECT turn_no, day, time_of_day, scene_title, location FROM turns WHERE journey_id = ?')
      .all(row.id);
    const turnMeta = new Map(allTurns.map((t) => [t.turn_no, t]));

    const relationships = (vis.characters ?? [])
      .filter((c) =>
        c.present || c.lastSeenTurn > 0 || c.affinity !== 0 || c.note || c.dilemma ||
        c.condition || (c.promises?.length ?? 0) > 0 || (c.memories?.length ?? 0) > 0)
      .sort((a, b) =>
        Number(b.present) - Number(a.present) || b.affinity - a.affinity ||
        a.name.localeCompare(b.name))
      .map((c) => {
        const seedChar = seedChars.get(c.name);
        const last = c.lastSeenTurn > 0 ? turnMeta.get(c.lastSeenTurn) : null;
        return {
          name: c.name,
          role: c.identity ?? '',
          present: !!c.present,
          attitude: c.attitude,
          affinity: c.affinity,
          // Non-looping characters (no tier in the archive) show no autonomy line.
          autonomy: seedChar?.tier
            ? { tier: c.tier, deviation: c.deviation, pressure: c.pressure, defense: c.defense }
            : null,
          lastEncounter: last
            ? { day: last.day ?? 1, phase: phaseLabel(last.time_of_day), sceneTitle: last.scene_title ?? '' }
            : null,
          nowLine: c.condition ?? '',
          outfit: (c.outfit ?? []).join('、'),
          items: c.items ?? [],
          note: c.note ?? '',
          impressions: [],
          dilemma: c.dilemma ?? '',
          unfinished: (c.promises ?? []).map((p) => `${p.from} → ${p.to}：${p.text}`),
          memories: (c.memories ?? []).map((m) => m.text),
          chat: engine.chatEligible ? engine.chatEligible(seed(), state, c.name) : !!engine.chatConfigFor?.(seed(), c.name),
        };
      });

    const conflicts = (vis.conflicts ?? []).map((c) => {
      const recent = c.lastTurn > 0 ? turnMeta.get(c.lastTurn) : null;
      const recentMemory = [...(state.memories ?? [])]
        .reverse()
        .find((m) => (c.involved ?? []).some((n) => (m.characters ?? []).includes(n)));
      return {
        title: c.title,
        gist: c.gist ?? '',
        involved: c.involved ?? [],
        recent: recent
          ? { day: recent.day ?? 1, phase: phaseLabel(recent.time_of_day), sceneTitle: recent.scene_title ?? '' }
          : null,
        recentMemory: recentMemory?.text ?? '',
      };
    });

    const playerName = state.player?.name ?? row.player_name ?? 'Guest';
    return {
      journey: {
        id: row.id,
        guestName: playerName,
        hat: state.player?.hat === 'black' ? 'black' : 'white',
        identityLabel: identityLabel(state, identityLabels(), identityAliases()),
        day: state.day ?? 1,
        phase: phaseLabel(state.timeOfDay),
        location: state.location ?? '',
        sceneTitle: state.sceneTitle ?? '',
        turnCount: total,
        money: Math.round(state.player?.money ?? 0) + 0,
        health: Math.round(state.player?.stamina ?? 100) + 0,
        reputation: Math.round(state.player?.reputation ?? 0) + 0,
      },
      turns: (() => {
        const ctx = stillContexts(row.id, turnRows);
        return turnRows.map((t) => turnView(t, ctx.get(t.turn_no)));
      })(),
      imageAvailable: !!generateImage,
      page: { total },
      state: {
        relationships,
        conflicts,
        memories: (state.memories ?? []).map((m) => m.text),
        outfit: (state.player?.outfit ?? []).join('、'),
        inventory: vis.player?.inventory ?? state.player?.inventory ?? [],
        sceneItems: (vis.sceneItems ?? []).map((i) => ({
          name: i.name,
          location: i.location ?? (i.holder ? `在 ${i.holder} 手里` : ''),
          spot: i.spot ?? '',
        })),
        guestPromises: (vis.promises ?? [])
          .filter((p) => p.from === playerName || p.from === 'Guest' || p.from === '你')
          .map((p) => `${p.from} → ${p.to}：${p.text}`),
      },
      syncCommit: syncCommit ?? null,
    };
  }

  async function runSettlement(state, action, clientTurnId) {
    const s = seed();
    const interlocks = engine.dueInterlocks(state, s);
    const messages = engine.buildPrompt(state, s, action);
    let settlement = await complete(messages, engine.SETTLEMENT_SCHEMA);
    if (!settlement || typeof settlement.narration !== 'string') {
      throw new Error('这一幕没能成立，请再试一次。');
    }
    // Hard-error gates (stop-chain / pressure ledger / companion vanishing):
    // one local repair rewrite, settlement fields otherwise preserved.
    const receptionName = s?.pack?.reception?.character;
    const companions =
      state.phase === 'journey' && receptionName && (state.present ?? []).includes(receptionName)
        ? [receptionName]
        : [];
    const violations = engine.settlementViolations(state, settlement, {
      seed: s, playerAction: action, companions,
    });
    if (violations.length > 0) {
      const repair = {
        system:
          '你是 WorldSim 叙事修正器。只修正指出的问题，保留原稿的事实链、人物决定与文风；先修正关键人物的裁定，再一体重写叙事，输出完整的结算对象。',
        user: [
          '【闸门局部修正】只改下列问题，其余事实、人物决定与叙事走向保留。',
          violations.map((v, i) => `${i + 1}. ${v}`).join('\n'),
          `【玩家行动】「${action}」`,
          `【原叙事】\n${settlement.narration}`,
          '先修正关键人物的裁定，再一体重写叙事；叙事以肯定陈述推进，停在自然落点。',
        ].join('\n\n'),
      };
      const rewritten = await complete(repair, engine.SETTLEMENT_SCHEMA);
      if (!rewritten || typeof rewritten.narration !== 'string') {
        throw new Error('这一幕没能成立，请再试一次。');
      }
      const remaining = engine.settlementViolations(state, rewritten, {
        seed: s, playerAction: action, companions,
      });
      if (remaining.length > 0) {
        throw new Error('世界在你眼前凝固了一瞬，这一幕没能成立。请再试一次。');
      }
      settlement = { ...settlement, ...rewritten };
    }
    const result = engine.applySettlement(state, settlement, {
      seed: s,
      playerAction: action,
      action,
      clientTurnId,
      interlocks,
      interlockIds: interlocks.map((n) => n.id).filter(Boolean),
    });
    let newState = result.state;
    if (settlement.advanceDay === true && typeof engine.advanceDay === 'function') {
      newState = engine.advanceDay(newState);
      delete newState.needsDayAdvance;
      delete newState.pendingDayAdvance;
    }
    return { settlement, newState };
  }

  function insertTurn(journeyId, turnNo, clientTurnId, action, settlement, state) {
    const vis = visible(state);
    db.prepare(
      `INSERT INTO turns (id, journey_id, turn_no, client_turn_id, action, narration,
         options_json, day, time_of_day, scene_title, location, created_at, state_gz)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(), journeyId, turnNo, clientTurnId, action, settlement.narration,
      JSON.stringify((vis.options ?? []).slice(0, 3)),
      state.day ?? 1, state.timeOfDay ?? null, state.sceneTitle ?? null,
      state.location ?? null, now(),
      // Fork point: gzipped state after this turn. Same string the
      // journey row already stores; ~10ms, no extra model call.
      gzipSync(JSON.stringify(state)),
    );
  }


// --- character chat -------------------------------------------------------
// Close-up conversation with a pack-configured character from the same
// journey state. Chat never advances time or appends a turn; settlement
// lands in the shared ledgers (see engine chat.js).

function localParts(at, timezone) {
  if (!timezone) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
    }).formatToParts(at);
    const get = (type) => parts.find((x) => x.type === type)?.value ?? '';
    const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[get('weekday')];
    const parsed = {
      year: Number(get('year')), month: Number(get('month')), day: Number(get('day')),
      hour: Number(get('hour')) % 24, minute: Number(get('minute')), weekday,
    };
    return Object.values(parsed).some((n) => n == null || Number.isNaN(n)) ? null : parsed;
  } catch { return null; }
}

function gapText(lastAtIso, now, timezone) {
  if (!lastAtIso) return '';
  const last = new Date(lastAtIso);
  const minutes = Math.max(0, Math.round((now.getTime() - last.getTime()) / 60_000));
  const lp = localParts(last, timezone);
  const np = localParts(now, timezone);
  const days = lp && np
    ? Math.round((Date.UTC(np.year, np.month - 1, np.day)
        - Date.UTC(lp.year, lp.month - 1, lp.day)) / 86_400_000)
    : null;
  let gap;
  if (days === 1) gap = '也就是昨天';
  else if (days === 2) gap = '也就是前天';
  else if (minutes < 2) gap = '距今一两分钟';
  else if (minutes < 60) gap = `距今约${minutes}分钟`;
  else if (minutes < 24 * 60) gap = `距今约${Math.round(minutes / 60)}小时`;
  else if (days != null && days < 7) gap = `距今约${days}天`;
  else if (days != null && days < 14) gap = '距今约一周';
  else if (days != null && days < 30) gap = `距今约${Math.round(days / 7)}周`;
  else gap = `距今约${Math.max(1, Math.round(minutes / (24 * 60)))}天`;
  return `上次这样交谈${gap}`;
}

function nowText(now, timezone) {
  const np = localParts(now, timezone);
  if (!np) return '';
  const clock = `${String(np.hour).padStart(2, '0')}:${String(np.minute).padStart(2, '0')}`;
  return `玩家那边现在是${np.year}年${np.month}月${np.day}日星期${'日一二三四五六'[np.weekday]} ${clock}`;
}

  async function advanceOnce(args, action) {
    if (!action) throw new Error('说说你想做什么，或者点一个行动。');
    const row = journeyRow(args.journeyId);
    if (!row) throw new Error('这段旅程找不到了。');
    const done = args.turnId
      ? db.prepare('SELECT * FROM turns WHERE journey_id = ? AND client_turn_id = ?')
          .get(args.journeyId, args.turnId)
      : null;
    if (done) {
      if (done.action !== action) throw new Error('这一幕的编号已被另一个行动占用。');
      return detail(row);
    }
    const state = JSON.parse(row.state_json);
    const ts = now();
    if (args.turnId) {
      const existingPending = db
        .prepare('SELECT * FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
        .get(args.journeyId, args.turnId);
      if (existingPending && existingPending.action !== action) {
        throw new Error('这一幕的编号已被另一个行动占用。');
      }
      db.prepare(
        `INSERT INTO pending_turns (id, journey_id, client_turn_id, action, status, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'processing', NULL, ?, ?)
         ON CONFLICT (journey_id, client_turn_id)
         DO UPDATE SET status = 'processing', error = NULL, updated_at = excluded.updated_at`,
      ).run(randomUUID(), args.journeyId, args.turnId, action, ts, ts);
    }
    try {
      const { settlement, newState } = await runSettlement(state, action, args.turnId);
      const turnNo = Number.isInteger(newState.turn) ? newState.turn : (state.turn ?? 0) + 1;
      newState.turn = turnNo;
      // State + turn + pending-clear land atomically: a unique-index
      // collision (a duplicate that slipped past the in-flight join,
      // e.g. another process) must not leave this request's state
      // overwriting the turn that actually landed.
      db.exec('BEGIN');
      try {
        db.prepare('UPDATE journeys SET state_json = ?, phase = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(newState), newState.phase ?? row.phase, now(), args.journeyId);
        insertTurn(args.journeyId, turnNo, args.turnId ?? null, action, settlement, newState);
        if (args.turnId) {
          db.prepare('DELETE FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
            .run(args.journeyId, args.turnId);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } catch (err) {
      // The turn may already have landed under this turnId (the
      // duplicate won the race): that is success, not an error.
      if (args.turnId) {
        const landed = db
          .prepare('SELECT * FROM turns WHERE journey_id = ? AND client_turn_id = ?')
          .get(args.journeyId, args.turnId);
        if (landed && landed.action === action) {
          db.prepare('DELETE FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
            .run(args.journeyId, args.turnId);
          return detail(journeyRow(args.journeyId));
        }
        db.prepare(
          "UPDATE pending_turns SET status = 'failed', error = ?, updated_at = ? WHERE journey_id = ? AND client_turn_id = ?",
        ).run(String(err?.message ?? err).slice(0, 500), now(), args.journeyId, args.turnId);
      }
      throw new Error(userFacingError(err));
    }
    return detail(journeyRow(args.journeyId));
  }

  // Baseline portrait state for the chat header layer: preset assets
  // win, then this journey's cached generated image, then 'pending'
  // (generation is available; the client shows a quiet placeholder
  // and only calls chatPortrait when the player clicks it), else
  // 'none' — no placeholder, the default layer stands.
  function portraitState(journeyId, character) {
    if (engine.chatHasPresetPortrait?.(seed(), character)) return { status: 'preset' };
    if (!journeyId) return { status: 'none' };
    const row = db.prepare(
      'SELECT mime, data FROM chat_images WHERE journey_id = ? AND character = ?',
    ).get(journeyId, character);
    if (row) {
      return {
        status: 'ready',
        dataUrl: `data:${row.mime};base64,${Buffer.from(row.data).toString('base64')}`,
      };
    }
    return { status: generateImage ? 'pending' : 'none' };
  }

  async function chatPortrait(args) {
    const character = String(args.character ?? '').trim();
    const row = journeyRow(args.journeyId);
    if (!row) throw new Error('这段旅程找不到了。');
    const state = JSON.parse(row.state_json);
    if (!engine.chatEligible?.(seed(), state, character)) {
      throw new Error('这个人还不能这样交谈。');
    }
    const current = portraitState(args.journeyId, character);
    if (current.status !== 'pending') return current;
    // One generation per journey+character, however many entries ask;
    // failure is silent — the default layer simply stays.
    const key = `portrait:${args.journeyId}:${character}`;
    let promise = inFlightAdvances.get(key)?.promise;
    if (!promise) {
      promise = (async () => {
        const prompt = engine.chatPortraitPrompt(seed(), character);
        const image = await generateImage(prompt);
        const data = Buffer.isBuffer(image.data)
          ? image.data : Buffer.from(image.data);
        db.prepare(
          `INSERT OR REPLACE INTO chat_images
             (journey_id, character, mime, data, prompt, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(args.journeyId, character, image.mime || 'image/png', data, prompt, now());
        return portraitState(args.journeyId, character);
      })().catch(() => ({ status: 'failed' }))
        .finally(() => {
          if (inFlightAdvances.get(key)?.promise === promise) {
            inFlightAdvances.delete(key);
          }
        });
      inFlightAdvances.set(key, { action: 'portrait', promise });
    }
    return promise;
  }

  // --- scene stills + album -------------------------------------------
  // A still is generated only when the player clicks the placeholder
  // (or the quiet regenerate entry on an existing still). Without an
  // image provider there is no placeholder and this action refuses.

  function sceneAssetFor(location) {
    const visuals = seed()?.pack?.theme?.ui?.sceneVisuals ?? [];
    let fallback = null;
    for (const v of visuals) {
      if (!v?.asset) continue;
      if (!v.locationPattern) { fallback = fallback ?? v.asset; continue; }
      try {
        if (new RegExp(v.locationPattern).test(location ?? '')) return v.asset;
      } catch { /* bad pattern in pack config: skip */ }
    }
    return fallback;
  }

  // Reference images for consistency: cast first (each member's
  // preset neutral portrait or generated baseline — likeness is
  // what drifts), the pack's scene asset last if a slot remains.
  // Capped by the provider's capability descriptor (default 4 when
  // the deployment does not declare one); missing assets drop out.
  function stillReferences(journeyId, location, cast) {
    const cap = imageCapabilities
      ? (imageCapabilities.supportsReferences
        ? Math.max(0, imageCapabilities.maxReferences ?? 4) : 0)
      : 4;
    const refs = [];
    const push = (img) => {
      if (img?.data?.length && refs.length < cap) {
        refs.push({ mime: img.mime || 'image/png', data: Buffer.from(img.data) });
      }
    };
    for (const name of cast) {
      if (refs.length >= cap) break;
      const neutral = engine.chatConfigFor?.(seed(), name)?.expressions?.neutral;
      if (neutral && loadPackAsset) {
        try { push(loadPackAsset(packId, neutral)); } catch { /* optional */ }
        continue;
      }
      const row = db.prepare(
        'SELECT mime, data FROM chat_images WHERE journey_id = ? AND character = ?',
      ).get(journeyId, name);
      if (row) push(row);
    }
    const sceneAsset = sceneAssetFor(location);
    if (sceneAsset && loadPackAsset) {
      try { push(loadPackAsset(packId, sceneAsset)); } catch { /* optional */ }
    }
    return refs;
  }

  async function generateStill(args) {
    if (!generateImage) throw new Error('这个世界没有配文生图，留不下剧照。');
    const row = journeyRow(args.journeyId);
    if (!row) throw new Error('这段旅程找不到了。');
    const turnNo = Number(args.turnNo);
    const turn = db.prepare(
      'SELECT * FROM turns WHERE journey_id = ? AND turn_no = ?',
    ).get(args.journeyId, turnNo);
    if (!turn) throw new Error('这一幕找不到了。');
    const current = db.prepare(
      'SELECT id, mime, data FROM turn_images WHERE journey_id = ? AND turn_no = ? AND is_current = 1',
    ).get(args.journeyId, turnNo);
    if (current && !args.regenerate) {
      return { still: { id: current.id, turnNo, dataUrl: dataUrlOf(current.mime, current.data) } };
    }
    if (!current) {
      const ctx = stillContexts(args.journeyId, [turn]).get(turnNo);
      if (!ctx?.stillOffer) throw new Error('这一幕不留剧照。');
    }
    const key = `still:${args.journeyId}:${turnNo}`;
    let promise = inFlightAdvances.get(key)?.promise;
    if (!promise) {
      promise = (async () => {
        // Who stood in this scene: the turn's own snapshot when it
        // exists; the live state only for the latest scene.
        let present = [];
        if (turn.state_gz) {
          try {
            present = JSON.parse(gunzipSync(turn.state_gz).toString('utf8')).present ?? [];
          } catch { present = []; }
        } else {
          const state = JSON.parse(row.state_json);
          const latest = db.prepare(
            'SELECT MAX(turn_no) AS n FROM turns WHERE journey_id = ?',
          ).get(args.journeyId).n;
          if (turnNo === latest) present = state.present ?? [];
        }
        const cast = engine.stillCast ? engine.stillCast(seed(), present) : [];
        const prompt = engine.stillPrompt(seed(), {
          location: turn.location ?? '',
          sceneTitle: turn.scene_title ?? '',
          phase: phaseLabel(turn.time_of_day),
          day: turn.day ?? 1,
          narration: turn.narration ?? '',
          present,
        });
        const references = stillReferences(args.journeyId, turn.location, cast);
        let image;
        try {
          image = await generateImage(prompt, { size: '1536x1024', references });
        } catch (err) {
          // Only a reference-rejection earns a text-only retry (the
          // repo image provider already retries internally and marks
          // referencesFallbackAttempted; this covers deployments
          // whose generateImage does not). Auth/rate-limit/5xx must
          // surface, not be masked by a second call.
          const rejected = [400, 404, 405, 422].includes(err?.status);
          if (references.length === 0 || !rejected
            || err?.referencesFallbackAttempted) throw err;
          console.warn(`[image] still references rejected (HTTP ${err.status}); `
            + 'retrying text-only');
          image = await generateImage(prompt, { size: '1536x1024', references: [] });
        }
        const data = Buffer.isBuffer(image.data) ? image.data : Buffer.from(image.data);
        const id = randomUUID();
        db.exec('BEGIN');
        try {
          db.prepare(
            'UPDATE turn_images SET is_current = 0 WHERE journey_id = ? AND turn_no = ?',
          ).run(args.journeyId, turnNo);
          db.prepare(
            `INSERT INTO turn_images (id, journey_id, turn_no, mime, data, prompt, is_current, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
          ).run(id, args.journeyId, turnNo, image.mime || 'image/png', data, prompt, now());
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return { still: { id, turnNo, dataUrl: dataUrlOf(image.mime || 'image/png', data) } };
      })().finally(() => {
        if (inFlightAdvances.get(key)?.promise === promise) {
          inFlightAdvances.delete(key);
        }
      });
      inFlightAdvances.set(key, { action: 'still', promise });
    }
    return promise;
  }

  // Album: preset scene/portrait assets the journey has actually
  // reached, generated baselines, and every still (replaced ones
  // included). Presets are never deletable; generated images are.
  function getAlbum(args) {
    const row = journeyRow(args.journeyId);
    if (!row) throw new Error('这段旅程找不到了。');
    const state = JSON.parse(row.state_json);
    const s = seed();
    const ui = s?.pack?.theme?.ui ?? {};
    const visited = new Set(
      db.prepare('SELECT DISTINCT location FROM turns WHERE journey_id = ?')
        .all(args.journeyId).map((t) => t.location).filter(Boolean),
    );
    if (state.location) visited.add(state.location);
    const turnCount = db.prepare(
      'SELECT COUNT(*) AS n FROM turns WHERE journey_id = ?',
    ).get(args.journeyId).n;

    const items = [];
    const seenAssets = new Set();
    const addPreset = (asset, title, subtitle) => {
      if (!asset || seenAssets.has(asset)) return;
      seenAssets.add(asset);
      items.push({
        id: `preset:${asset}`, kind: 'preset', asset,
        title: title || asset, subtitle: subtitle ?? '',
        deletable: false,
      });
    };
    // The door and the reception were seen before the first scene.
    addPreset(ui.threshold?.heroAsset, ui.threshold?.heroAlt, '门槛');
    addPreset(ui.reception?.heroAsset, ui.reception?.heroAlt, '接待');
    for (const v of ui.sceneVisuals ?? []) {
      if (!v?.asset) continue;
      const reached = v.locationPattern
        ? [...visited].some((loc) => {
          try { return new RegExp(v.locationPattern).test(loc); } catch { return false; }
        })
        : turnCount > 0;
      if (reached) addPreset(v.asset, v.alt, '场景');
    }
    for (const c of engine.chatCharacters ? engine.chatCharacters(s) : []) {
      const neutral = c.expressions?.neutral;
      if (!neutral || engine.isChatExcluded?.(s, c.name)) continue;
      const met = c.name === s?.pack?.reception?.character
        || engine.hasMetCharacter?.(state, c.name);
      if (met) addPreset(neutral, c.name, '设定图');
    }
    for (const img of db.prepare(
      'SELECT character, mime, data, created_at FROM chat_images WHERE journey_id = ? ORDER BY created_at ASC',
    ).all(args.journeyId)) {
      items.push({
        id: `baseline:${img.character}`, kind: 'baseline',
        character: img.character, title: img.character, subtitle: '基准图',
        dataUrl: dataUrlOf(img.mime, img.data), deletable: true,
        createdAt: img.created_at,
      });
    }
    const turnMeta = new Map(
      db.prepare('SELECT turn_no, day, time_of_day, location, scene_title FROM turns WHERE journey_id = ?')
        .all(args.journeyId).map((t) => [t.turn_no, t]),
    );
    for (const img of db.prepare(
      'SELECT id, turn_no, mime, data, is_current, created_at FROM turn_images WHERE journey_id = ? ORDER BY turn_no ASC, created_at ASC',
    ).all(args.journeyId)) {
      const t = turnMeta.get(img.turn_no);
      items.push({
        id: img.id, kind: 'still', turnNo: img.turn_no,
        title: t?.scene_title ? `《${t.scene_title}》` : (t?.location ?? ''),
        subtitle: t
          ? `第${t.day ?? 1}天 · ${phaseLabel(t.time_of_day)} · ${t.location ?? ''}`
          : '',
        current: img.is_current === 1,
        dataUrl: dataUrlOf(img.mime, img.data), deletable: true,
        createdAt: img.created_at,
      });
    }
    return { items, imageAvailable: !!generateImage };
  }

  function deleteAlbumImage(args) {
    const row = journeyRow(args.journeyId);
    if (!row) throw new Error('这段旅程找不到了。');
    if (args.kind === 'preset') throw new Error('预设图不能删。');
    if (args.kind === 'baseline') {
      const character = String(args.id ?? '').replace(/^baseline:/, '');
      db.prepare('DELETE FROM chat_images WHERE journey_id = ? AND character = ?')
        .run(args.journeyId, character);
      return { ok: true };
    }
    if (args.kind === 'still') {
      // Deleting the current still returns its scene to the
      // placeholder; older copies stay in the album untouched.
      db.prepare('DELETE FROM turn_images WHERE journey_id = ? AND id = ?')
        .run(args.journeyId, String(args.id ?? ''));
      return { ok: true };
    }
    throw new Error('这张图找不到了。');
  }

  return {
    chatPortrait,
    generateStill,
    async getAlbum(args) { return getAlbum(args); },
    async deleteAlbumImage(args) { return deleteAlbumImage(args); },
    async getHome() {
      const journeys = db
        .prepare('SELECT * FROM journeys ORDER BY updated_at DESC')
        .all()
        .map((row) => {
          const state = JSON.parse(row.state_json);
          return {
            id: row.id,
            guestName: state.player?.name ?? row.player_name ?? 'Guest',
            hat: state.player?.hat === 'black' ? 'black' : 'white',
            identityLabel: identityLabel(state, identityLabels(), identityAliases()),
            day: state.day ?? 1,
            phase: phaseLabel(state.timeOfDay),
            location: state.location ?? '',
            sceneTitle: state.sceneTitle ?? '',
            updatedAt: row.updated_at,
          };
        });
      const saves = db
        .prepare('SELECT * FROM saves ORDER BY created_at DESC')
        .all()
        .map((row) => {
          const state = JSON.parse(row.state_json);
          return {
            id: row.id,
            name: row.name ?? '未命名存档',
            summary:
              `${state.player?.name ?? 'Guest'} · 第${state.day ?? 1}天 · ` +
              `${phaseLabel(state.timeOfDay)} · ${state.location ?? ''}《${state.sceneTitle ?? ''}》`,
            updatedAt: row.created_at,
          };
        });
      return {
        packId,
        packUi: deps.loadTheme?.(packId)?.ui ?? null,
        journeys,
        saves,
        angela: { guestName: journeys[0]?.guestName && journeys[0].guestName !== 'Guest' ? journeys[0].guestName : null },
        upstream: {
          sourceUrl: 'https://github.com/worldsimlife/worldsim',
          version: '0.36.0',
          license: 'MIT License · Copyright (c) 2026 WorldSim.Life',
        },
      };
    },

    async receptionTurn(args) {
      const message = String(args.message ?? '').trim();
      if (!message) throw new Error('说点什么——回答、追问，或者拒绝。');
      const session = receptionSessionRow(args.sessionId);
      const sessionState = normalizeSessionState(
        session?.state_json ? JSON.parse(session.state_json) : null,
        args.legacyAngela,
      );
      if (args.turnId && sessionState.results?.[args.turnId]) {
        return sessionState.results[args.turnId];
      }
      const draft = draftOf(args.draft);
      const receptionName = receptionCfg().character ?? 'Angela';
      const messages = engine.buildReceptionPrompt(seed(), {
        message,
        history: Array.isArray(args.history) ? args.history : [],
        draft,
        turnCount: args.turnCount ?? 0,
        // A close-up chat held during reception echoes back here: she
        // remembers what was said up close, and the promises made there.
        angela: {
          ...sessionState.angela,
          promises: (sessionState.promises ?? []).filter((x) => x.status === 'open'),
          chatLines: chatLinesOf(
            sessionState.chat, receptionName, draft.guestName || 'Guest'),
        },
      });
      const out = await complete(messages, engine.RECEPTION_SCHEMA);
      if (!out || typeof out.reply !== 'string' || !out.reply.trim()) {
        throw new Error('话卡在半途，接待中断了。点「再说一次」对方会接着听。');
      }
      const upd = out.angelaUpdate ?? {};
      // Integer scales: round at accumulation so fractional model deltas
      // never grow float tails (好感 0.17000000000000004) in UI/prompts.
      sessionState.angela.affinity = Math.round(
        sessionState.angela.affinity + (Number(upd.affinityDelta) || 0)) + 0;
      sessionState.angela.deviation = Math.round(Math.max(
        0, sessionState.angela.deviation + (Number(upd.deviationDelta) || 0))) + 0;
      if (typeof upd.memoryNote === 'string' && upd.memoryNote.trim()) {
        sessionState.angela.memories.push(upd.memoryNote.trim());
      }
      const sessionId = session?.id ?? randomUUID();
      const result = {
        reply: out.reply,
        choices: (Array.isArray(out.choices) ? out.choices : []).slice(0, 4),
        readyToBoard: out.readyToBoard === true,
        impression: typeof out.impression === 'string' ? out.impression : '无',
        draft: draftOf(out.draft),
        sessionId,
      };
      if (args.turnId) {
        sessionState.results = sessionState.results ?? {};
        sessionState.results[args.turnId] = result;
        const keys = Object.keys(sessionState.results);
        for (const k of keys.slice(0, Math.max(0, keys.length - 20))) {
          delete sessionState.results[k];
        }
      }
      saveReceptionSession(sessionId, sessionState, !!session);
      return result;
    },

    async startJourney(args) {
      const s = seed();
      const guestName = String(args.guestName ?? '').trim() || 'Guest';
      const cfg = receptionCfg();
      const transition = typeof cfg.transition === 'object' && cfg.transition ? cfg.transition : {};
      const identity = canonIdentity(
        typeof args.identity === 'string' && args.identity
          ? args.identity
          : (cfg.defaultIdentity ?? 'guest'));
      const templates = cfg.identityTemplates ?? {};
      const template = templates[identity] ?? null;
      const label = template?.label ?? identityLabels()[identity] ?? identity;
      const hat = args.hat === 'black' ? 'black' : 'white';
      const outfitText = args.outfit ? String(args.outfit) : (template?.outfit ?? '');
      const outfit = splitOutfit(outfitText);
      if (!outfitText.includes('帽')) outfit.unshift(hat === 'black' ? '黑帽' : '白帽');
      const state = engine.createInitialState(s, {
        playerName: guestName,
        identity: label,
        outfit,
        inventory: mergeGear(template?.gear, Array.isArray(args.gear) ? args.gear : [], args.gearExcluded),
        money: template?.money,
        reputation: template ? template.reputation + (hat === 'white' ? 5 : -5) : undefined,
        phase: 'journey',
        location: transition.location ?? cfg.initialScene ?? '',
        sceneTitle: transition.sceneTitle ?? '',
        timeOfDay: transition.timeOfDay ?? '清晨',
      });
      state.packId = state.packId || packId;
      state.player.hat = hat;
      state.player.identityLabel = label;
      state.desireThreads = (Array.isArray(args.desireThreads) ? args.desireThreads : [])
        .filter((t) => typeof t === 'string' && t.trim())
        .map((text) => ({ text, status: 'active' }));

      // Carry the reception relationship into the journey — including a
      // close-up chat held in the Welcome Center: its history, promises,
      // impression and memories board the train with her.
      let angela = null;
      let receptionChat = null;
      let receptionPromises = [];
      if (args.receptionSessionId) {
        const session = receptionSessionRow(args.receptionSessionId);
        if (session?.state_json) {
          const sessionState = normalizeSessionState(JSON.parse(session.state_json));
          angela = sessionState.angela;
          receptionChat = sessionState.chat;
          receptionPromises = sessionState.promises;
        }
      }
      if (!angela && (args.angelaAffinity != null || args.receptionMemories?.length)) {
        angela = {
          affinity: args.angelaAffinity ?? 0,
          deviation: args.angelaDeviation ?? 0,
          tier: args.angelaTier ?? '脚本',
          memories: args.receptionMemories ?? [],
        };
      }
      const receptionName = s?.pack?.reception?.character;
      if (angela && receptionName && state.characters[receptionName]) {
        const c = state.characters[receptionName];
        c.affinity = Math.round(angela.affinity ?? 0) + 0;
        c.deviation = Math.round(angela.deviation ?? 0) + 0;
        if (angela.tier) c.tier = angela.tier;
        if (angela.note) c.note = angela.note;
        if (angela.dilemma) c.dilemma = angela.dilemma;
        for (const text of angela.memories ?? []) {
          state.memories.push({ turn: 0, text, characters: [receptionName] });
        }
      }
      if (receptionName && receptionChat?.messages?.length) {
        state.chat = { [receptionName]: structuredClone(receptionChat) };
      }
      if (receptionPromises.length) {
        // Promises made before the guest gave a name address 'Guest';
        // they belong to the named guest now.
        state.promises = structuredClone(receptionPromises).map((promise) => ({
          ...promise,
          from: promise.from === 'Guest' ? guestName : promise.from,
          to: promise.to === 'Guest' ? guestName : promise.to,
        }));
      }

      const { settlement, newState } = await runSettlement(
        state, transition.action ?? '进入这个世界', null);
      // The boarding scene is turn 0; later advances count from 1.
      newState.turn = 0;
      const id = randomUUID();
      const ts = now();
      db.prepare(
        `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at)
         VALUES (?, ?, ?, 'journey', ?, ?, ?)`,
      ).run(id, packId, guestName, JSON.stringify(newState), ts, ts);
      insertTurn(id, 0, null, '', settlement, newState);
      if (args.receptionSessionId) {
        db.prepare(
          "UPDATE reception_sessions SET journey_id = ?, phase = 'journey', updated_at = ? WHERE id = ?",
        ).run(id, ts, args.receptionSessionId);
      }
      return detail(journeyRow(id));
    },

    async getJourney(args) {
      const row = journeyRow(args.id);
      if (!row) throw new Error('这段旅程找不到了。');
      return detail(row);
    },

    async advance(args) {
      const action = String(args.action ?? '').trim();
      if (!args.turnId) return advanceOnce(args, action);
      const key = `${args.journeyId}:${args.turnId}`;
      const inFlight = inFlightAdvances.get(key);
      if (inFlight) {
        if (inFlight.action !== action) {
          throw new Error('这一幕的编号已被另一个行动占用。');
        }
        return inFlight.promise;
      }
      const promise = advanceOnce(args, action).finally(() => {
        if (inFlightAdvances.get(key)?.promise === promise) {
          inFlightAdvances.delete(key);
        }
      });
      inFlightAdvances.set(key, { action, promise });
      return promise;
    },

    async getEarlierTurns(args) {
      const rows = db
        .prepare(
          'SELECT id, turn_no, client_turn_id, action, narration, options_json, day, time_of_day, scene_title, location, created_at, (state_gz IS NOT NULL) AS has_snapshot FROM turns WHERE journey_id = ? AND turn_no < ? ORDER BY turn_no DESC LIMIT ?',
        )
        .all(args.journeyId, args.beforeIdx, Math.min(args.limit ?? 20, 100))
        .reverse();
      const ctx = stillContexts(args.journeyId, rows);
      return { turns: rows.map((t) => turnView(t, ctx.get(t.turn_no))) };
    },

    async getChronicleTurns(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw new Error('这段旅程找不到了。');
      const rows = db
        .prepare('SELECT id, turn_no, client_turn_id, action, narration, options_json, day, time_of_day, scene_title, location, created_at, (state_gz IS NOT NULL) AS has_snapshot FROM turns WHERE journey_id = ? ORDER BY turn_no ASC')
        .all(args.journeyId);
      const state = JSON.parse(row.state_json);
      return {
        turns: rows.map(turnView),
        total: rows.length,
        memories: (state.memories ?? []).map((m) => m.text),
      };
    },

    async saveGame(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw new Error('这段旅程找不到了。');
      const state = JSON.parse(row.state_json);
      const id = randomUUID();
      const name = String(args.name ?? '').trim() || `第${state.day ?? 1}天 · ${state.location ?? ''}`;
      db.prepare(
        'INSERT INTO saves (id, journey_id, name, turn_no, state_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(id, args.journeyId, name, state.turn ?? 0, row.state_json, now());
      return { save: { id, name } };
    },

    async forkJourney(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw new Error('这段旅程找不到了。');
      const turn = db
        .prepare('SELECT turn_no, state_gz FROM turns WHERE journey_id = ? AND turn_no = ?')
        .get(args.journeyId, args.turnNo);
      if (!turn?.state_gz) throw new Error('这一幕没有留下分叉点。');
      const stateJson = gunzipSync(turn.state_gz).toString('utf8');
      const state = JSON.parse(stateJson);
      const id = randomUUID();
      const ts = now();
      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, packId, state.player?.name ?? null, state.phase ?? 'journey', stateJson, ts, ts);
        // Copy the chronicle up to the fork turn inside the database;
        // snapshots ride along so the fork can fork again.
        db.prepare(
          `INSERT INTO turns (id, journey_id, turn_no, client_turn_id, action, narration,
             options_json, day, time_of_day, scene_title, location, created_at, state_gz)
           SELECT lower(hex(randomblob(16))), ?, turn_no, client_turn_id, action, narration,
             options_json, day, time_of_day, scene_title, location, created_at, state_gz
           FROM turns WHERE journey_id = ? AND turn_no <= ?`,
        ).run(id, args.journeyId, args.turnNo);
        // Baseline portraits fork with the journey: same faces, no
        // regeneration, and the two timelines never share a row.
        db.prepare(
          `INSERT INTO chat_images (journey_id, character, mime, data, prompt, created_at)
           SELECT ?, character, mime, data, prompt, created_at
           FROM chat_images WHERE journey_id = ?`,
        ).run(id, args.journeyId);
        // Stills up to the fork turn ride along (current and album
        // copies alike); later scenes belong to the other timeline.
        db.prepare(
          `INSERT INTO turn_images (id, journey_id, turn_no, mime, data, prompt, is_current, created_at)
           SELECT lower(hex(randomblob(16))), ?, turn_no, mime, data, prompt, is_current, created_at
           FROM turn_images WHERE journey_id = ? AND turn_no <= ?`,
        ).run(id, args.journeyId, args.turnNo);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return detail(journeyRow(id));
    },

    async loadSave(args) {
      const save = db.prepare('SELECT * FROM saves WHERE id = ?').get(args.saveId);
      if (!save) throw new Error('这个存档已不在了。');
      // Loading forks a new timeline from the saved moment.
      const state = JSON.parse(save.state_json);
      const id = randomUUID();
      const ts = now();
      db.prepare(
        `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, packId, state.player?.name ?? null, state.phase ?? 'journey', save.state_json, ts, ts);
      const turns = db
        .prepare('SELECT * FROM turns WHERE journey_id = ? AND turn_no <= ? ORDER BY turn_no ASC')
        .all(save.journey_id, save.turn_no);
      for (const t of turns) {
        db.prepare(
          `INSERT INTO turns (id, journey_id, turn_no, client_turn_id, action, narration,
             options_json, day, time_of_day, scene_title, location, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(randomUUID(), id, t.turn_no, t.client_turn_id, t.action, t.narration,
          t.options_json, t.day, t.time_of_day, t.scene_title, t.location, t.created_at);
      }
      db.prepare(
        `INSERT INTO chat_images (journey_id, character, mime, data, prompt, created_at)
         SELECT ?, character, mime, data, prompt, created_at
         FROM chat_images WHERE journey_id = ?`,
      ).run(id, save.journey_id);
      db.prepare(
        `INSERT INTO turn_images (id, journey_id, turn_no, mime, data, prompt, is_current, created_at)
         SELECT lower(hex(randomblob(16))), ?, turn_no, mime, data, prompt, is_current, created_at
         FROM turn_images WHERE journey_id = ? AND turn_no <= ?`,
      ).run(id, save.journey_id, save.turn_no);
      return detail(journeyRow(id));
    },

    async deleteSave(args) {
      db.prepare('DELETE FROM saves WHERE id = ?').run(args.saveId);
      return { ok: true };
    },


    async openChat(args) {
      const character = String(args.character ?? '').trim();
      if (engine.isChatExcluded?.(seed(), character)) {
        throw new Error('这个人还不能这样交谈。');
      }
      // Reception chat: before boarding there is no journey yet — the
      // chat binds to the reception session instead, and everything it
      // settles (history, promises, impression, memories) carries into
      // the journey at boarding. Only the receptionist is here to talk to.
      if (args.reception) {
        if (character !== (receptionCfg().character ?? character)) {
          throw new Error('她还没来到你面前。');
        }
        const session = receptionSessionRow(args.reception.sessionId);
        const sessionState = normalizeSessionState(
          session?.state_json ? JSON.parse(session.state_json) : null,
          args.reception.legacyAngela,
        );
        const sessionId = session?.id ?? randomUUID();
        const draft = draftOf(args.reception.draft);
        const state = receptionChatState(sessionState, draft, character);
        const scene = {
          day: state.day ?? 1,
          phase: phaseLabel(state.timeOfDay),
          location: state.location ?? '',
          sceneTitle: state.sceneTitle ?? '',
        };
        const rec = engine.chatRecord(state, character);
        const nowDate = new Date();
        // New reception progress since the last chat reopens fresh.
        const storyMark = receptionStoryMark(args.reception);
        if (!engine.chatOpeningDue(state, character,
          { ...scene, storyMark, sessionTag: sessionId }, nowDate.getTime())) {
          return {
            character, present: true, scene, sessionId,
            messages: rec.messages, opening: null,
            portrait: portraitState(null, character),
            identity: (seed()?.characters ?? []).find((c) => c.name === character)?.identity ?? '',
          };
        }
        const messages = engine.buildChatPrompt(state, seed(), {
          character, kind: 'opening', phaseLabel: scene.phase,
          gapText: gapText(rec.lastChatAt, nowDate, args.timezone),
          nowText: nowText(nowDate, args.timezone),
          reception: {
            draft,
            history: Array.isArray(args.reception.history) ? args.reception.history : [],
            impression: args.reception.impression ?? '',
          },
        });
        const out = await complete(messages, engine.CHAT_SCHEMA);
        const result = engine.applyChatSettlement(state, character, out, {
          kind: 'opening', replyId: randomUUID(), at: nowDate.toISOString(),
          phaseLabel: scene.phase, storyMark, sessionTag: sessionId,
        });
        if (!result.reply) throw new Error('她一时没有开口，再试一次。');
        persistReceptionChat(sessionState, result.state, character);
        saveReceptionSession(sessionId, sessionState, !!session);
        return {
          character, present: true, scene, sessionId,
          messages: engine.chatRecord(result.state, character).messages,
          opening: result.reply.segments,
          portrait: portraitState(null, character),
            identity: (seed()?.characters ?? []).find((c) => c.name === character)?.identity ?? '',
        };
      }
      const row = journeyRow(args.journeyId);
      if (!row) throw new Error('这段旅程找不到了。');
      const state = JSON.parse(row.state_json);
      if (!engine.chatEligible?.(seed(), state, character)) {
        throw new Error('这个人还不能这样交谈。');
      }
      const scene = {
        day: state.day ?? 1,
        phase: phaseLabel(state.timeOfDay),
        location: state.location ?? '',
        sceneTitle: state.sceneTitle ?? '',
      };
      const rec = engine.chatRecord(state, character);
      const view = (opening) => ({
        character,
        sessionId: null,
        present: (state.present ?? []).includes(character),
        scene,
        messages: engine.chatRecord(
          opening ? opening.state : state, character).messages,
        opening: opening ? opening.reply.segments : null,
        portrait: portraitState(args.journeyId, character),
        identity: (seed()?.characters ?? []).find((c) => c.name === character)?.identity ?? '',
      });
      const now = new Date();
      const storyMark = state.turn ?? 0;
      if (!engine.chatOpeningDue(state, character,
        { ...scene, storyMark }, now.getTime())) {
        return view(null);
      }
      const mark = engine.chatStoryMark(rec);
      const messages = engine.buildChatPrompt(state, seed(), {
        character, kind: 'opening', phaseLabel: scene.phase,
        gapText: gapText(rec.lastChatAt, now, args.timezone),
        nowText: nowText(now, args.timezone),
        storyAdvanced: mark !== null && storyMark > mark,
        lastEncounter: lastEncounter(args.journeyId, state, character),
      });
      const out = await complete(messages, engine.CHAT_SCHEMA);
      const result = engine.applyChatSettlement(state, character, out, {
        kind: 'opening', replyId: randomUUID(), at: now.toISOString(),
        phaseLabel: scene.phase, storyMark,
      });
      if (!result.reply) throw new Error('她一时没有开口，再试一次。');
      db.prepare('UPDATE journeys SET state_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(result.state), now.toISOString(), args.journeyId);
      return view(result);
    },

    async chatTurn(args) {
      const character = String(args.character ?? '').trim();
      const message = String(args.message ?? '').trim();
      if (!message) throw new Error('说点什么再送出去。');
      if (engine.isChatExcluded?.(seed(), character)) {
        throw new Error('这个人还不能这样交谈。');
      }
      if (args.reception) {
        if (character !== (receptionCfg().character ?? character)) {
          throw new Error('她还没来到你面前。');
        }
        const runReception = async () => {
          const session = receptionSessionRow(args.reception.sessionId);
          const sessionState = normalizeSessionState(
            session?.state_json ? JSON.parse(session.state_json) : null,
            args.reception.legacyAngela,
          );
          const sessionId = session?.id ?? randomUUID();
          const draft = draftOf(args.reception.draft);
          const state = receptionChatState(sessionState, draft, character);
          const scene = {
            day: state.day ?? 1,
            phase: phaseLabel(state.timeOfDay),
            location: state.location ?? '',
            sceneTitle: state.sceneTitle ?? '',
          };
          const rec = engine.chatRecord(state, character);
          if (args.turnId) {
            const idx = rec.messages.findIndex((m) => m.id === args.turnId);
            if (idx >= 0) {
              const reply = rec.messages.slice(idx + 1)
                .find((m) => m.role === 'character');
              if (reply) {
                return { character, segments: reply.segments, scene, sessionId };
              }
            }
          }
          const nowDate = new Date();
          const messages = engine.buildChatPrompt(state, seed(), {
            character, kind: 'reply', message, phaseLabel: scene.phase,
            gapText: gapText(rec.lastChatAt, nowDate, args.timezone),
            nowText: nowText(nowDate, args.timezone),
            reception: {
              draft,
              history: Array.isArray(args.reception.history) ? args.reception.history : [],
              impression: args.reception.impression ?? '',
            },
          });
          let out;
          try {
            out = await complete(messages, engine.CHAT_SCHEMA);
          } catch (err) {
            throw new Error(userFacingError(err));
          }
          const result = engine.applyChatSettlement(state, character, out, {
            kind: 'reply', guestText: message,
            guestId: args.turnId ?? randomUUID(), replyId: randomUUID(),
            at: nowDate.toISOString(), phaseLabel: scene.phase,
            storyMark: receptionStoryMark(args.reception),
            sessionTag: sessionId,
          });
          if (!result.reply) {
            throw new Error('这句话没能递到她面前。点「再说一次」她会接着听，不必重打。');
          }
          persistReceptionChat(sessionState, result.state, character);
          saveReceptionSession(sessionId, sessionState, !!session);
          return { character, segments: result.reply.segments, scene, sessionId };
        };
        if (!args.turnId) return runReception();
        const key = `chat:reception:${args.reception.sessionId ?? 'new'}:${args.turnId}`;
        const inFlight = inFlightAdvances.get(key);
        if (inFlight) return inFlight.promise;
        const promise = runReception().finally(() => {
          if (inFlightAdvances.get(key)?.promise === promise) {
            inFlightAdvances.delete(key);
          }
        });
        inFlightAdvances.set(key, { action: message, promise });
        return promise;
      }
      const run = async () => {
        const row = journeyRow(args.journeyId);
        if (!row) throw new Error('这段旅程找不到了。');
        const state = JSON.parse(row.state_json);
        if (!engine.chatEligible?.(seed(), state, character)) {
          throw new Error('这个人还不能这样交谈。');
        }
        const rec = engine.chatRecord(state, character);
        // Idempotent by turnId: the guest line carries it; a resubmit
        // returns the reply that already landed instead of settling twice.
        if (args.turnId) {
          const idx = rec.messages.findIndex((m) => m.id === args.turnId);
          if (idx >= 0) {
            const reply = rec.messages.slice(idx + 1)
              .find((m) => m.role === 'character');
            if (reply) {
              return {
                character, segments: reply.segments, sessionId: null,
                scene: {
                  day: state.day ?? 1, phase: phaseLabel(state.timeOfDay),
                  location: state.location ?? '', sceneTitle: state.sceneTitle ?? '',
                },
              };
            }
          }
        }
        const scene = {
          day: state.day ?? 1,
          phase: phaseLabel(state.timeOfDay),
          location: state.location ?? '',
          sceneTitle: state.sceneTitle ?? '',
        };
        const now = new Date();
        const messages = engine.buildChatPrompt(state, seed(), {
          character, kind: 'reply', message, phaseLabel: scene.phase,
          gapText: gapText(rec.lastChatAt, now, args.timezone),
          nowText: nowText(now, args.timezone),
          lastEncounter: lastEncounter(args.journeyId, state, character),
        });
        let out;
        try {
          out = await complete(messages, engine.CHAT_SCHEMA);
        } catch (err) {
          throw new Error(userFacingError(err));
        }
        const result = engine.applyChatSettlement(state, character, out, {
          kind: 'reply', guestText: message,
          guestId: args.turnId ?? randomUUID(), replyId: randomUUID(),
          at: now.toISOString(), phaseLabel: scene.phase,
          storyMark: state.turn ?? 0,
        });
        if (!result.reply) {
          throw new Error('这句话没能递到她面前。点「再说一次」她会接着听，不必重打。');
        }
        db.prepare('UPDATE journeys SET state_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(result.state), now.toISOString(), args.journeyId);
        return { character, segments: result.reply.segments, scene, sessionId: null };
      };
      if (!args.turnId) return run();
      const key = `chat:${args.journeyId}:${args.turnId}`;
      const inFlight = inFlightAdvances.get(key);
      if (inFlight) return inFlight.promise;
      const promise = run().finally(() => {
        if (inFlightAdvances.get(key)?.promise === promise) {
          inFlightAdvances.delete(key);
        }
      });
      inFlightAdvances.set(key, { action: message, promise });
      return promise;
    },

    async deleteJourney(args) {
      db.prepare('DELETE FROM chat_images WHERE journey_id = ?').run(args.journeyId);
      db.prepare('DELETE FROM turn_images WHERE journey_id = ?').run(args.journeyId);
      db.prepare('DELETE FROM turns WHERE journey_id = ?').run(args.journeyId);
      db.prepare('DELETE FROM pending_turns WHERE journey_id = ?').run(args.journeyId);
      db.prepare('UPDATE reception_sessions SET journey_id = NULL WHERE journey_id = ?')
        .run(args.journeyId);
      db.prepare('DELETE FROM journeys WHERE id = ?').run(args.journeyId);
      return { ok: true };
    },
  };
}
