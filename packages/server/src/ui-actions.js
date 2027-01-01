// UI action contract: the exact surface the shared React interface
// (packages/web/src) calls. The Muse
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

// Framework copy the server composes for the player (errors, album
// captions, save summaries). Pack-authored copy (theme ui, identity
// labels, archives) is never translated here. Dictionaries are keyed
// by primary language subtag; unknown languages fall back to zh.
export const SERVER_STRINGS = {
  zh: {
    sceneFailed: '这一幕没能成立，请再试一次。',
    sceneFrozen: '世界在你眼前凝固了一瞬，这一幕没能成立。请再试一次。',
    sayAction: '说说你想做什么，或者点一个行动。',
    journeyNotFound: '这段旅程找不到了。',
    turnIdTaken: '这一幕的编号已被另一个行动占用。',
    cannotChat: '这个人还不能这样交谈。',
    noImageGen: '这个世界没有配文生图，留不下剧照。',
    sceneNotFound: '这一幕找不到了。',
    noStillHere: '这一幕不留剧照。',
    presetUndeletable: '预设图不能删。',
    imageNotFound: '这张图找不到了。',
    sayReception: '说点什么——回答、追问，或者拒绝。',
    noReceptionCharacter: '这个世界没有声明接待者。',
    receptionInterrupted: '话卡在半途，接待中断了。点「再说一次」对方会接着听。',
    noForkPoint: '这一幕没有留下分叉点。',
    saveNotFound: '这个存档已不在了。',
    notYetMet: '她还没来到你面前。',
    chatNoReply: '她一时没有开口，再试一次。',
    sayChat: '说点什么再送出去。',
    chatUndelivered: '这句话没能递到她面前。点「再说一次」她会接着听，不必重打。',
    unnamedSave: '未命名存档',
    enterWorld: '进入这个世界',
    guest: '游客',
    accessTokenRequired: '需要访问令牌（WORLDSIM_ACCESS_TOKEN）',
    hatWhite: '白帽',
    hatBlack: '黑帽',
    albumThreshold: '门槛',
    albumReception: '接待',
    albumScene: '场景',
    albumPreset: '设定图',
    albumBaseline: '基准图',
    heldBy: (name) => `在 ${name} 手里`,
    dayPhase: (day, phase, location) => `第${day}天 · ${phase} · ${location}`,
    saveSummary: (name, day, phase, location, title) =>
      `${name} · 第${day}天 · ${phase} · ${location}《${title}》`,
    phases: {
      '清晨': '清晨', '黎明': '黎明', '上午': '上午', '正午': '正午',
      '中午': '中午', '下午': '下午', '黄昏': '黄昏', '傍晚': '傍晚',
      '夜晚': '夜晚', '晚上': '晚上', '深夜': '深夜', '午夜': '午夜',
    },
  },
  en: {
    sceneFailed: 'That scene could not take shape. Please try again.',
    sceneFrozen: 'The world froze for a moment and that scene could not take shape. Please try again.',
    sayAction: 'Say what you want to do, or pick an action.',
    noReceptionCharacter: 'This world declares no reception character.',
    journeyNotFound: 'That journey could not be found.',
    turnIdTaken: 'That scene number was already taken by another action.',
    cannotChat: 'You cannot talk with this person that way yet.',
    noImageGen: 'This world has no image generation configured, so no still can be kept.',
    sceneNotFound: 'That scene could not be found.',
    noStillHere: 'No still is kept for this scene.',
    presetUndeletable: 'Preset images cannot be deleted.',
    imageNotFound: 'That image could not be found.',
    sayReception: 'Say something — answer, ask back, or refuse.',
    receptionInterrupted: 'The words caught halfway and the reception broke off. Tap "Say it again" and they will pick up where you left off.',
    noForkPoint: 'This scene left no fork point behind.',
    saveNotFound: 'That save is gone.',
    notYetMet: 'They have not come before you yet.',
    chatNoReply: 'They did not speak just then. Please try again.',
    sayChat: 'Say something before sending.',
    chatUndelivered: 'That line never reached them. Tap "Say it again" and they will pick up where you left off — no need to retype.',
    unnamedSave: 'Untitled save',
    enterWorld: 'Enter this world',
    guest: 'Guest',
    accessTokenRequired: 'Access token required (WORLDSIM_ACCESS_TOKEN)',
    hatWhite: 'white hat',
    hatBlack: 'black hat',
    albumThreshold: 'Threshold',
    albumReception: 'Reception',
    albumScene: 'Scene',
    albumPreset: 'Character sheet',
    albumBaseline: 'Baseline portrait',
    heldBy: (name) => `in ${name}'s hands`,
    dayPhase: (day, phase, location) => `Day ${day} · ${phase} · ${location}`,
    saveSummary: (name, day, phase, location, title) =>
      `${name} · Day ${day} · ${phase} · ${location} — ${title}`,
    phases: {
      '清晨': 'early morning', '黎明': 'dawn', '上午': 'morning',
      '正午': 'noon', '中午': 'midday', '下午': 'afternoon',
      '黄昏': 'dusk', '傍晚': 'evening', '夜晚': 'night',
      '晚上': 'night', '深夜': 'late night', '午夜': 'midnight',
    },
  },
};

export function serverStrings(language) {
  const primary = String(language ?? '').trim().toLowerCase().split('-')[0];
  return SERVER_STRINGS[primary] ?? SERVER_STRINGS.zh;
}

/** Canonical phase label -> display label in the configured language.
 *  The canonical value stays in state and theme matching; only the
 *  rendered word changes. */
export function phaseDisplay(phase, language) {
  return serverStrings(language).phases[phase] ?? phase;
}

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
// Same-kind gear replacement keys are pack configuration
// (reception.gearKinds): which items count as the same kind of thing
// is a fact about the world, not shared code.
export function mergeGear(template, chosen, excluded, kinds = []) {
  const itemKey = (name) => kinds.find((k) => name.includes(k)) ?? null;
  const sameItem = (a, b) => {
    const ka = itemKey(a); const kb = itemKey(b);
    return (ka && ka === kb) || a.includes(b) || b.includes(a);
  };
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

function normalizeDraft(raw, { hatRitual = false } = {}) {
  const d = raw && typeof raw === 'object' ? raw : {};
  return {
    guestName: typeof d.guestName === 'string' ? d.guestName : '',
    // The hat field exists only for packs that declare the hat ritual.
    ...(hatRitual
      ? { hat: d.hat === 'white' || d.hat === 'black' ? d.hat : null }
      : {}),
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


// Reception session state: the relationships of everyone present in
// the reception scene plus, once the player steps into a close-up
// chat during reception, that chat's record and the shared promise
// ledger. Transition carries all of it into the journey, so each
// person of the reception scene, of the chat and of the journey is
// one person. Stored sessions from before the rename keep the
// receptionist ledger under `angela`; reads accept it, writes use
// `receptionist`. Tier/deviation exist only for autonomy-tier packs —
// a stored tier from a leaked default never tiers another world.
function normalizeReceptionLedger(a, legacyReception, { autonomyTiers = false, defaultTier = '脚本' } = {}) {
  const src = a && typeof a === 'object' ? a : {};
  return {
    affinity: Number(src.affinity ?? legacyReception?.affinity ?? 0) || 0,
    deviation: autonomyTiers
      ? (Number(src.deviation ?? legacyReception?.deviation ?? 0) || 0) : 0,
    tier: autonomyTiers ? (src.tier ?? legacyReception?.tier ?? defaultTier) : null,
    memories: Array.isArray(src.memories) ? src.memories.filter((x) => typeof x === 'string')
      : (legacyReception?.memories ?? []),
    note: typeof src.note === 'string' ? src.note : '',
    dilemma: typeof src.dilemma === 'string' ? src.dilemma : '',
    tension: src.tension && typeof src.tension === 'object' ? src.tension : null,
  };
}

// The receptionist keeps the long-standing fields; every other
// character present in the reception scene (declared companions
// beside the player, anyone else the scene holds) keeps a ledger
// and a close-up chat record in the keyed maps once a chat touches
// them. Promises, turn results and the chat-seq counters are shared
// by the whole scene. Stored single-ledger sessions read unchanged.
function normalizeSessionState(raw, legacyReception, { autonomyTiers = false, receptionName = null } = {}) {
  const st = raw && typeof raw === 'object' ? raw : {};
  const characters = {};
  for (const [name, ledger] of Object.entries(st.characters ?? {})) {
    if (name === receptionName || !ledger || typeof ledger !== 'object') continue;
    // A companion's tier is whatever her archive says (often none);
    // a missing stored tier stays missing, never defaults to 脚本.
    characters[name] = normalizeReceptionLedger(ledger, null, { autonomyTiers, defaultTier: null });
  }
  const chats = {};
  for (const [name, record] of Object.entries(st.chats ?? {})) {
    if (name === receptionName || !record || !Array.isArray(record.messages)) continue;
    chats[name] = record;
  }
  return {
    receptionist: normalizeReceptionLedger(
      (st.receptionist && typeof st.receptionist === 'object' ? st.receptionist : null)
        ?? (st.angela && typeof st.angela === 'object' ? st.angela : null),
      legacyReception, { autonomyTiers }),
    ...(Object.keys(characters).length ? { characters } : {}),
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
    ...(Object.keys(chats).length ? { chats } : {}),
    promises: Array.isArray(st.promises) ? st.promises : [],
    results: st.results && typeof st.results === 'object' ? st.results : {},
    // Chat seq counter + the seq the current reception choices cover
    // (engine options.js); dropping them would re-stale every load.
    ...(Number.isFinite(st.chatSeq) ? { chatSeq: st.chatSeq } : {}),
    ...(Number.isFinite(st.choicesChatSeq) ? { choicesChatSeq: st.choicesChatSeq } : {}),
  };
}

// Tension-ledger account fields (engine tension.js) ride the
// reception session like affinity/impression, and transition with them.
const TENSION_STATE_FIELDS = [
  'desire', 'restraint', 'pressure', 'defense', 'afterglow',
  'threshold', 'feeling', 'guard', 'tensionLedger', 'tensionDay',
  'tensionCooldownDay',
];
function tensionFieldsOf(c) {
  if (!c || typeof c.desire !== 'number') return null;
  const out = {};
  for (const f of TENSION_STATE_FIELDS) {
    if (c[f] !== undefined) out[f] = structuredClone(c[f]);
  }
  return out;
}
function applyTensionFields(c, tension) {
  if (!c || !tension) return;
  for (const f of TENSION_STATE_FIELDS) {
    if (tension[f] !== undefined) c[f] = structuredClone(tension[f]);
  }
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
function userFacingError(err, language) {
  const message = String(err?.message ?? err ?? '');
  // Errors thrown through fail() are written for the player in the
  // configured language and pass through verbatim.
  if (err?.userFacing) return message;
  if (/[一-鿿]/.test(message) && !/SQLITE|constraint|UNIQUE/i.test(message)) {
    return message;
  }
  return serverStrings(language).sceneFrozen;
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
 *         language? (deployment override, WORLDSIM_LANGUAGE),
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
  // Effective language: deployment override (deps.language, from
  // WORLDSIM_LANGUAGE) over the pack's declared language over zh-CN.
  const language = () => (typeof engine.languageOf === 'function'
    ? engine.languageOf(seed(), deps.language)
    : (deps.language ?? seed()?.pack?.language ?? 'zh-CN'));
  const S = () => serverStrings(language());
  const fail = (key) => {
    const err = new Error(S()[key]);
    err.userFacing = true;
    return err;
  };
  const receptionCfg = () => seed()?.pack?.reception ?? {};
  // Pack-declared mechanism switches (engine constants); fallbacks keep
  // older engine stubs working without inventing a person or a ritual.
  const hatRitual = () => (engine.hatRitualEnabled
    ? engine.hatRitualEnabled(seed())
    : (receptionCfg().ritualChoices ?? []).includes('hat'));
  const autonomyTiers = () => (engine.autonomyTiersEnabled
    ? engine.autonomyTiersEnabled(seed())
    : (seed()?.characters ?? []).some((c) => c?.tier));
  const receptionName = () => {
    const name = receptionCfg().character;
    return typeof name === 'string' && name.trim() ? name : null;
  };
  const legacyOf = (holder) => holder?.legacyReception ?? holder?.legacyAngela;
  const normalizeSession = (raw, holder) => normalizeSessionState(
    raw, legacyOf(holder), { autonomyTiers: autonomyTiers(), receptionName: receptionName() });
  const identityLabels = () => receptionCfg().identityLabels ?? FALLBACK_IDENTITY_LABELS;
  const identityAliases = () => receptionCfg().identityAliases ?? null;
  const canonIdentity = (identity) => canonicalIdentity(identity, identityAliases());
  // Every draft entering or leaving reception settles its identity to
  // the canonical id, so an alias never reaches a prompt or a save.
  const draftOf = (raw) => {
    const draft = normalizeDraft(raw, { hatRitual: hatRitual() });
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

  // The ledger / chat record a present character keeps in the
  // session: the receptionist's under the long-standing fields,
  // everyone else's in the keyed maps. Reads fall back to the
  // declared starting state (createInitialState) until a chat first
  // touches them.
  const receptionLedgerOf = (sessionState, name) => (name === receptionName()
    ? sessionState.receptionist
    : sessionState.characters?.[name]);
  const receptionChatRecordOf = (sessionState, name) => (name === receptionName()
    ? (sessionState.chat ?? null)
    : (sessionState.chats?.[name] ?? null));

  function applyReceptionLedger(c, ledger) {
    c.affinity = Math.round(ledger.affinity ?? 0) + 0;
    if (autonomyTiers()) {
      c.deviation = Math.round(ledger.deviation ?? 0) + 0;
      if (ledger.tier) c.tier = ledger.tier;
    }
    c.note = ledger.note ?? '';
    c.dilemma = ledger.dilemma ?? '';
    applyTensionFields(c, ledger.tension);
  }

  // A journey-shaped state for the reception scene, so the chat
  // engine (prompt + settlement gates) works unchanged before
  // transition. Everyone present in the scene stands in it with
  // their own ledger: the receptionist, declared companions beside
  // the player (declared starting relationship until a chat touches
  // them), anyone else the scene holds. `character` is who is being
  // chatted with; the state itself is the whole scene either way, so
  // switching chat partners loses nothing and the options watermark
  // sees every chat.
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
    if (draft.hat && hatRitual()) state.player.hat = draft.hat;
    state.desireThreads = draft.desireThreads.map((text) => ({ text, status: 'active' }));
    // createInitialState already stands the receptionist and declared
    // companions in the scene; apply each stored ledger over the
    // declared starting values.
    const memories = [];
    for (const name of state.present ?? []) {
      const c = state.characters[name];
      const ledger = receptionLedgerOf(sessionState, name);
      if (c && ledger) applyReceptionLedger(c, ledger);
      for (const text of ledger?.memories ?? []) {
        memories.push({ turn: 0, text, characters: [name] });
      }
    }
    // The scene is who it is: a chat target who is not present stays
    // absent here, so the caller's eligibility check can refuse them.
    void character;
    state.memories = memories;
    state.promises = structuredClone(sessionState.promises ?? []);
    const chat = {};
    for (const [name, record] of Object.entries(sessionState.chats ?? {})) {
      chat[name] = structuredClone(record);
    }
    const host = receptionName();
    if (host && sessionState.chat) chat[host] = structuredClone(sessionState.chat);
    state.chat = chat;
    if (Number.isFinite(sessionState.chatSeq)) state.chatSeq = sessionState.chatSeq;
    return state;
  }

  // Write the scene state back into the session: every present
  // character's ledger and chat record, the shared promise ledger
  // and the chat seq counter. Memories split back by their
  // character tag, so one person's remembered fact never lands in
  // another's ledger.
  function persistReceptionChat(sessionState, state, character) {
    // Only the scene's own people: a stored ledger for someone no
    // longer present is left exactly as stored, never overwritten
    // from starting values.
    const names = new Set([...(state.present ?? []), character]);
    const allMemories = state.memories ?? [];
    for (const name of names) {
      const c = state.characters[name];
      if (!c) continue;
      const previous = receptionLedgerOf(sessionState, name);
      const ledger = {
        affinity: Math.round(c.affinity ?? 0) + 0,
        deviation: autonomyTiers() ? Math.round(c.deviation ?? 0) + 0 : 0,
        tier: typeof c.tier === 'string' && c.tier ? c.tier : (previous?.tier ?? null),
        memories: allMemories
          .filter((m) => (m.characters ?? []).includes(name))
          .map((m) => m.text),
        note: typeof c.note === 'string' ? c.note : '',
        dilemma: typeof c.dilemma === 'string' ? c.dilemma : '',
        tension: tensionFieldsOf(c),
      };
      if (name === receptionName()) {
        sessionState.receptionist = ledger;
      } else {
        sessionState.characters = { ...(sessionState.characters ?? {}), [name]: ledger };
      }
    }
    sessionState.promises = state.promises ?? [];
    for (const [name, record] of Object.entries(state.chat ?? {})) {
      if (!record || !Array.isArray(record.messages)) continue;
      if (name === receptionName()) {
        sessionState.chat = record;
      } else {
        sessionState.chats = { ...(sessionState.chats ?? {}), [name]: record };
      }
    }
    if (Number.isFinite(state.chatSeq)) sessionState.chatSeq = state.chatSeq;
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
  // Dual-system supplement marker as the client sees it: which turn is
  // awaiting a supplement and which supplement number comes next.
  function pendingDeepView(state, character) {
    const pending = engine.chatPendingDeep?.(state, character);
    if (!pending) return null;
    return {
      turnId: pending.turnId,
      supplementNo: (pending.supplementsDone ?? 0) + 1,
    };
  }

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
  // whether the quiet placeholder may show. Chronicle batches pass a
  // still id only (no image bytes, no placeholder offer): the reading
  // page fetches each still lazily as its scene nears the viewport.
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
          autonomy: autonomyTiers() && seedChar?.tier
            ? { tier: c.tier, deviation: c.deviation }
            : null,
          tension: c.tension ?? null,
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
        hat: hatRitual() ? (state.player?.hat === 'black' ? 'black' : 'white') : null,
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
      // Chat past the options watermark: the client asks
      // refreshOptions when the options are presented.
      optionsStale: engine.optionsStale ? engine.optionsStale(state) : false,
      page: { total },
      state: {
        relationships,
        conflicts,
        memories: (state.memories ?? []).map((m) => m.text),
        outfit: (state.player?.outfit ?? []).join('、'),
        inventory: vis.player?.inventory ?? state.player?.inventory ?? [],
        sceneItems: (vis.sceneItems ?? []).map((i) => ({
          name: i.name,
          location: i.location ?? (i.holder ? S().heldBy(i.holder) : ''),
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
    let settlement = await complete(messages,
      engine.settlementSchema ? engine.settlementSchema(s) : engine.SETTLEMENT_SCHEMA);
    if (!settlement || typeof settlement.narration !== 'string') {
      throw fail('sceneFailed');
    }
    // Hard-error gates (stop-chain / pressure ledger / companion vanishing):
    // one local repair rewrite, settlement fields otherwise preserved.
    // Companions under the vanishing gate: the receptionist
    // travelling with the player (the original case) plus any
    // pack-declared companion currently present — a fellow traveller
    // may stay silent in a scene, but may not vanish from it
    // without story.
    const companionNames = new Set();
    if (receptionName()) companionNames.add(receptionName());
    for (const c of engine.companionsOf ? engine.companionsOf(s) : []) {
      companionNames.add(c.name);
    }
    const companions = state.phase === 'journey'
      ? [...companionNames].filter((name) => (state.present ?? []).includes(name))
      : [];
    const violations = engine.settlementViolations(state, settlement, {
      seed: s, playerAction: action, companions,
    });
    if (violations.length > 0) {
      const repair = {
        system:
          '你是 WorldSim 叙事修正器。只修正指出的问题，保留原稿的事实链、人物决定与文风；先修正关键人物的裁定，再一体重写叙事，输出完整的结算对象。'
          + (typeof engine.outputLanguageDirective === 'function'
            && engine.outputLanguageDirective(language())
            ? `\n\n${engine.outputLanguageDirective(language())}` : ''),
        user: [
          '【闸门局部修正】只改下列问题，其余事实、人物决定与叙事走向保留。',
          violations.map((v, i) => `${i + 1}. ${v}`).join('\n'),
          `【玩家行动】「${action}」`,
          `【原叙事】\n${settlement.narration}`,
          '先修正关键人物的裁定，再一体重写叙事；叙事以肯定陈述推进，停在自然落点。',
        ].join('\n\n'),
      };
      const rewritten = await complete(repair,
        engine.settlementSchema ? engine.settlementSchema(s) : engine.SETTLEMENT_SCHEMA);
      if (!rewritten || typeof rewritten.narration !== 'string') {
        throw fail('sceneFailed');
      }
      const remaining = engine.settlementViolations(state, rewritten, {
        seed: s, playerAction: action, companions,
      });
      if (remaining.length > 0) {
        throw fail('sceneFrozen');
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
      newState = engine.advanceDay(newState, {}, s);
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

function gapText(lastAtIso, now, timezone, language) {
  if (!lastAtIso) return '';
  const last = new Date(lastAtIso);
  const minutes = Math.max(0, Math.round((now.getTime() - last.getTime()) / 60_000));
  const lp = localParts(last, timezone);
  const np = localParts(now, timezone);
  const days = lp && np
    ? Math.round((Date.UTC(np.year, np.month - 1, np.day)
        - Date.UTC(lp.year, lp.month - 1, lp.day)) / 86_400_000)
    : null;
  const en = String(language ?? '').toLowerCase().startsWith('en');
  let gap;
  if (days === 1) gap = en ? ' — that was yesterday' : '也就是昨天';
  else if (days === 2) gap = en ? ' — that was the day before yesterday' : '也就是前天';
  else if (minutes < 2) gap = en ? ' a minute or two ago' : '距今一两分钟';
  else if (minutes < 60) gap = en ? ` about ${minutes} minutes ago` : `距今约${minutes}分钟`;
  else if (minutes < 24 * 60) {
    const h = Math.round(minutes / 60);
    gap = en ? ` about ${h} hour${h === 1 ? '' : 's'} ago` : `距今约${h}小时`;
  } else if (days != null && days < 7) gap = en ? ` about ${days} days ago` : `距今约${days}天`;
  else if (days != null && days < 14) gap = en ? ' about a week ago' : '距今约一周';
  else if (days != null && days < 30) {
    const w = Math.round(days / 7);
    gap = en ? ` about ${w} weeks ago` : `距今约${w}周`;
  } else {
    const d = Math.max(1, Math.round(minutes / (24 * 60)));
    gap = en ? ` about ${d} days ago` : `距今约${d}天`;
  }
  return en ? `You last talked like this${gap}` : `上次这样交谈${gap}`;
}

function nowText(now, timezone, language) {
  const np = localParts(now, timezone);
  if (!np) return '';
  const clock = `${String(np.hour).padStart(2, '0')}:${String(np.minute).padStart(2, '0')}`;
  if (String(language ?? '').toLowerCase().startsWith('en')) {
    const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][np.weekday];
    return `The player's local time is ${weekday}, ${np.year}-${String(np.month).padStart(2, '0')}-${String(np.day).padStart(2, '0')} ${clock}`;
  }
  return `玩家那边现在是${np.year}年${np.month}月${np.day}日星期${'日一二三四五六'[np.weekday]} ${clock}`;
}

  async function advanceOnce(args, action) {
    if (!action) throw fail('sayAction');
    const row = journeyRow(args.journeyId);
    if (!row) throw fail('journeyNotFound');
    const done = args.turnId
      ? db.prepare('SELECT * FROM turns WHERE journey_id = ? AND client_turn_id = ?')
          .get(args.journeyId, args.turnId)
      : null;
    if (done) {
      if (done.action !== action) throw fail('turnIdTaken');
      return detail(row);
    }
    const state = JSON.parse(row.state_json);
    const ts = now();
    if (args.turnId) {
      const existingPending = db
        .prepare('SELECT * FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
        .get(args.journeyId, args.turnId);
      if (existingPending && existingPending.action !== action) {
        throw fail('turnIdTaken');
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
      throw Object.assign(new Error(userFacingError(err, language())), { userFacing: true });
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
    if (!row) throw fail('journeyNotFound');
    const state = JSON.parse(row.state_json);
    if (!engine.chatEligible?.(seed(), state, character)) {
      throw fail('cannotChat');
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
    if (!generateImage) throw fail('noImageGen');
    const row = journeyRow(args.journeyId);
    if (!row) throw fail('journeyNotFound');
    const turnNo = Number(args.turnNo);
    const turn = db.prepare(
      'SELECT * FROM turns WHERE journey_id = ? AND turn_no = ?',
    ).get(args.journeyId, turnNo);
    if (!turn) throw fail('sceneNotFound');
    const current = db.prepare(
      'SELECT id, mime, data FROM turn_images WHERE journey_id = ? AND turn_no = ? AND is_current = 1',
    ).get(args.journeyId, turnNo);
    if (current && !args.regenerate) {
      return { still: { id: current.id, turnNo, dataUrl: dataUrlOf(current.mime, current.data) } };
    }
    if (!current) {
      const ctx = stillContexts(args.journeyId, [turn]).get(turnNo);
      if (!ctx?.stillOffer) throw fail('noStillHere');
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
    if (!row) throw fail('journeyNotFound');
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
    addPreset(ui.threshold?.heroAsset, ui.threshold?.heroAlt, S().albumThreshold);
    addPreset(ui.reception?.heroAsset, ui.reception?.heroAlt, S().albumReception);
    for (const v of ui.sceneVisuals ?? []) {
      if (!v?.asset) continue;
      const reached = v.locationPattern
        ? [...visited].some((loc) => {
          try { return new RegExp(v.locationPattern).test(loc); } catch { return false; }
        })
        : turnCount > 0;
      if (reached) addPreset(v.asset, v.alt, S().albumScene);
    }
    for (const c of engine.chatCharacters ? engine.chatCharacters(s) : []) {
      const neutral = c.expressions?.neutral;
      if (!neutral || engine.isChatExcluded?.(s, c.name)) continue;
      const met = c.name === s?.pack?.reception?.character
        || engine.hasMetCharacter?.(state, c.name);
      if (met) addPreset(neutral, c.name, S().albumPreset);
    }
    for (const img of db.prepare(
      'SELECT character, mime, data, created_at FROM chat_images WHERE journey_id = ? ORDER BY created_at ASC',
    ).all(args.journeyId)) {
      items.push({
        id: `baseline:${img.character}`, kind: 'baseline',
        character: img.character, title: img.character, subtitle: S().albumBaseline,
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
          ? S().dayPhase(t.day ?? 1, phaseDisplay(phaseLabel(t.time_of_day), language()), t.location ?? '')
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
    if (!row) throw fail('journeyNotFound');
    if (args.kind === 'preset') throw fail('presetUndeletable');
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
    throw fail('imageNotFound');
  }

  // Chronicle paging: the reading page fetches one batch at a time by
  // scene cursor instead of receiving the whole journey up front.
  // Cursors are turn_no (idx): beforeIdx / afterIdx fetch the adjacent
  // batch, aroundIdx / day fetch a batch centred on a jump target, and
  // no cursor means the latest batch (current progress). Every reply
  // carries total + a light day index so the jump select and totals
  // line work without holding every scene in memory.
  const CHRONICLE_COLS = 'id, turn_no, client_turn_id, action, narration, options_json, day, time_of_day, scene_title, location, created_at, (state_gz IS NOT NULL) AS has_snapshot';
  const clampLimit = (value, dflt, max) => {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : dflt;
  };

  // Prologue: the reception dialogue verbatim, sent by the client at
  // transition (startJourney prologueMessages) and stored on the
  // journey row. The chronicle reads it as the chapter before day 1
  // (day 0); it is not a scene — never counted in totals, never
  // forkable. Journeys started before this existed have none and show
  // no chapter. Roles are 'receptionist'/'guest'; stored prologues
  // from before the rename carry 'angela' and normalize on read.
  // Reception display name: theme ui speakerName, falling back to
  // the pack's reception character.
  function receptionDisplayName() {
    const speakerName = deps.loadTheme?.(packId)?.ui?.reception?.speakerName;
    if (typeof speakerName === 'string' && speakerName.trim()) return speakerName;
    return receptionName() ?? '';
  }

  // Display label for a reception-scene speaker: the receptionist
  // keeps the theme speakerName, anyone else their chat displayName
  // (theme ui.chat.characters) or canonical name. Null speaker (pure
  // narration/action) has no label.
  function receptionSpeakerLabel(speaker) {
    if (!speaker) return null;
    if (speaker === receptionName()) return receptionDisplayName();
    const displayName = deps.loadTheme?.(packId)?.ui?.chat?.characters?.[speaker]?.displayName;
    return typeof displayName === 'string' && displayName.trim() ? displayName : speaker;
  }

  // A model-reported reception speaker, settled to a canonical name
  // of someone actually present (aliases resolve), or null when the
  // turn was narration/action or the name is not in the scene.
  function canonicalReceptionSpeaker(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const name = raw.trim();
    // Present, not chat-eligible: someone barred from close-up chat
    // can still speak in the scene.
    const present = engine.receptionPresentNames
      ? engine.receptionPresentNames(seed())
      : [receptionName()].filter(Boolean);
    if (present.includes(name)) return name;
    const byAlias = (seed()?.characters ?? []).find(
      (c) => present.includes(c.name) && Array.isArray(c.aliases) && c.aliases.includes(name));
    return byAlias?.name ?? null;
  }

  function sanitizePrologueMessages(input) {
    if (!Array.isArray(input)) return null;
    const messages = [];
    for (const m of input.slice(0, 500)) {
      if (!m || (m.role !== 'receptionist' && m.role !== 'angela' && m.role !== 'guest')) continue;
      const text = typeof m.text === 'string' ? m.text.slice(0, 8000) : '';
      if (!text.trim()) continue;
      // Who actually spoke a scene-side line (canonical name), or
      // null for pure narration/action. Absent on prologues stored
      // before companions could be addressed at reception: those
      // lines are the receptionist's.
      messages.push({
        role: m.role === 'guest' ? 'guest' : 'receptionist',
        text,
        ...(m.speaker === null || typeof m.speaker === 'string'
          ? { speaker: canonicalReceptionSpeaker(m.speaker) }
          : {}),
      });
    }
    return messages.length ? messages : null;
  }

  function prologueOf(journeyId) {
    const row = db
      .prepare('SELECT player_name, prologue_json FROM journeys WHERE id = ?')
      .get(journeyId);
    if (!row?.prologue_json) return null;
    let messages = null;
    try { messages = sanitizePrologueMessages(JSON.parse(row.prologue_json)); } catch { /* keep null */ }
    if (!messages) return null;
    return {
      messages: messages.map((m) => ({
        ...m,
        speakerLabel: m.role === 'guest'
          ? null
          : m.speaker === undefined
            ? receptionDisplayName()
            : receptionSpeakerLabel(m.speaker),
      })),
      receptionName: receptionDisplayName(),
      playerName: row.player_name ?? 'Guest',
    };
  }

  function chronicleMeta(journeyId) {
    const total = db
      .prepare('SELECT COUNT(*) AS n FROM turns WHERE journey_id = ?')
      .get(journeyId).n;
    const days = db
      .prepare('SELECT day, COUNT(*) AS n, MIN(turn_no) AS first_idx FROM turns WHERE journey_id = ? GROUP BY day ORDER BY day ASC')
      .all(journeyId)
      .map((d) => ({ day: d.day ?? 1, count: d.n, firstIdx: d.first_idx }));
    return { total, days };
  }

  function chronicleBatch(journeyId, args) {
    const limit = clampLimit(args.limit, 12, 50);
    let rows;
    if (Number.isFinite(args.beforeIdx)) {
      rows = db
        .prepare(`SELECT ${CHRONICLE_COLS} FROM turns WHERE journey_id = ? AND turn_no < ? ORDER BY turn_no DESC LIMIT ?`)
        .all(journeyId, args.beforeIdx, limit)
        .reverse();
    } else if (Number.isFinite(args.afterIdx)) {
      rows = db
        .prepare(`SELECT ${CHRONICLE_COLS} FROM turns WHERE journey_id = ? AND turn_no > ? ORDER BY turn_no ASC LIMIT ?`)
        .all(journeyId, args.afterIdx, limit);
    } else {
      let centre = null;
      if (Number.isFinite(args.aroundIdx)) {
        centre = args.aroundIdx;
      } else if (Number.isFinite(args.day)) {
        // Day 0 is the prologue chapter: land on the first scene, the
        // prologue rides along with that batch (see below).
        if (args.day === 0) {
          centre = 0;
        } else {
          const first = db
            .prepare('SELECT MIN(turn_no) AS idx FROM turns WHERE journey_id = ? AND day = ?')
            .get(journeyId, args.day);
          centre = first?.idx ?? null;
        }
      }
      if (centre === null) {
        rows = db
          .prepare(`SELECT ${CHRONICLE_COLS} FROM turns WHERE journey_id = ? ORDER BY turn_no DESC LIMIT ?`)
          .all(journeyId, limit)
          .reverse();
      } else {
        // Two scenes of run-up before the target, then forward; near
        // the end of the journey the batch slides back so it stays full.
        const start = Math.max(0, centre - 2);
        rows = db
          .prepare(`SELECT ${CHRONICLE_COLS} FROM turns WHERE journey_id = ? AND turn_no >= ? ORDER BY turn_no ASC LIMIT ?`)
          .all(journeyId, start, limit);
        if (rows.length < limit && start > 0) {
          const head = db
            .prepare(`SELECT ${CHRONICLE_COLS} FROM turns WHERE journey_id = ? AND turn_no < ? ORDER BY turn_no DESC LIMIT ?`)
            .all(journeyId, start, limit - rows.length)
            .reverse();
          rows = [...head, ...rows];
        }
      }
    }
    const { total, days } = chronicleMeta(journeyId);
    const firstIdx = rows[0]?.turn_no ?? null;
    const lastIdx = rows[rows.length - 1]?.turn_no ?? null;
    // Stills travel with their scene as an id only: the reading page
    // fetches each image separately (getTurnStill) when it nears the
    // viewport, so text arrives first and image bytes never block it.
    const stillIds = new Map();
    if (rows.length) {
      const marks = rows.map(() => '?').join(', ');
      for (const img of db
        .prepare(`SELECT id, turn_no FROM turn_images WHERE journey_id = ? AND is_current = 1 AND turn_no IN (${marks})`)
        .all(journeyId, ...rows.map((r) => r.turn_no))) {
        stillIds.set(img.turn_no, img.id);
      }
    }
    // Day/phase of the scene just before the batch, so chapter and
    // phase headings render correctly mid-day without fetching it.
    let prev = null;
    if (firstIdx !== null && firstIdx > 0) {
      const p = db
        .prepare('SELECT day, time_of_day FROM turns WHERE journey_id = ? AND turn_no = ?')
        .get(journeyId, firstIdx - 1);
      if (p) prev = { day: p.day ?? 1, phase: phaseLabel(p.time_of_day) };
    }
    const prologue = prologueOf(journeyId);
    return {
      turns: rows.map((t) => turnView(t, {
        still: stillIds.has(t.turn_no) ? { id: stillIds.get(t.turn_no) } : null,
        stillOffer: false,
      })),
      total,
      days,
      prev,
      hasEarlier: firstIdx !== null && firstIdx > 0,
      hasLater: lastIdx !== null && lastIdx < total - 1,
      hasPrologue: !!prologue,
      // The prologue text itself only travels with a batch that reaches
      // the first scene; the client renders it once, at the window head.
      prologue: firstIdx === 0 || (rows.length === 0 && args.day === 0) ? prologue : null,
    };
  }

  // Server-side chronicle search: returns hit scenes with a snippet,
  // never the full text. Matches narration / player action / scene
  // title / location, plus "第N天" / "day N" and phase names.
  const PHASE_HOURS = {
    '清晨': [5, 8], '上午': [8, 12], '正午': [12, 13],
    '下午': [13, 17], '黄昏': [17, 20], '夜晚': [20, 24], '深夜': [0, 5],
  };

  function snippetAround(fields, query) {
    for (const field of fields) {
      const flat = String(field ?? '').replace(/\s+/g, ' ');
      const idx = flat.indexOf(query);
      if (idx >= 0) {
        const start = Math.max(0, idx - 22);
        const end = Math.min(flat.length, idx + query.length + 34);
        return {
          before: `${start > 0 ? '…' : ''}${flat.slice(start, idx)}`,
          hit: query,
          after: `${flat.slice(idx + query.length, end)}${end < flat.length ? '…' : ''}`,
        };
      }
    }
    const flat = String(fields[0] ?? '').replace(/\s+/g, ' ').trim();
    return { before: flat.length > 72 ? `${flat.slice(0, 72)}…` : flat, hit: '', after: '' };
  }

  function searchChronicleHits(journeyId, args) {
    const query = String(args.query ?? '').trim();
    if (!query) return { hits: [], total: 0 };
    const limit = clampLimit(args.limit, 30, 100);
    const offset = Math.max(0, Math.floor(Number(args.offset)) || 0);
    const like = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const clauses = [
      "narration LIKE ? ESCAPE '\\'",
      "action LIKE ? ESCAPE '\\'",
      "scene_title LIKE ? ESCAPE '\\'",
      "location LIKE ? ESCAPE '\\'",
    ];
    const params = [journeyId, like, like, like, like];
    const dayMatch = query.match(/^(?:第\s*(\d+)\s*天|day\s*(\d+))$/i);
    if (dayMatch) {
      clauses.push('day = ?');
      params.push(Number(dayMatch[1] ?? dayMatch[2]));
    }
    const phaseHours = PHASE_HOURS[query];
    if (phaseHours) {
      // time_of_day may be a clock ("07:30") or a phase word ("清晨"):
      // hour-range matching only applies to clock values, phase words
      // match directly. (CAST of a word is 0, which would otherwise
      // dump every text-timed scene into 深夜.)
      clauses.push("(time_of_day = ? OR (time_of_day GLOB '[0-9]*:[0-9]*' AND CAST(substr(time_of_day, 1, instr(time_of_day, ':') - 1) AS INTEGER) >= ? AND CAST(substr(time_of_day, 1, instr(time_of_day, ':') - 1) AS INTEGER) < ?))");
      params.push(query, phaseHours[0], phaseHours[1]);
    }
    const where = `journey_id = ? AND (${clauses.join(' OR ')})`;
    const sceneTotal = db.prepare(`SELECT COUNT(*) AS n FROM turns WHERE ${where}`).get(...params).n;
    // The prologue is searchable too: one hit (idx -1, day 0) ahead of
    // the scenes, snippeted from the first matching line.
    const prologue = prologueOf(journeyId);
    const prologueLine = prologue?.messages.find(
      (m) => m.text.toLowerCase().includes(query.toLowerCase()),
    );
    const prologueHit = prologueLine ? {
      id: 'prologue',
      idx: -1,
      day: 0,
      phase: '',
      location: '',
      sceneTitle: '',
      snippet: snippetAround([prologueLine.text], query),
    } : null;
    const total = sceneTotal + (prologueHit ? 1 : 0);
    const sceneOffset = prologueHit ? Math.max(0, offset - 1) : offset;
    const sceneLimit = prologueHit && offset === 0 ? Math.max(0, limit - 1) : limit;
    const rows = sceneLimit > 0 ? db
      .prepare(`SELECT id, turn_no, action, narration, day, time_of_day, scene_title, location FROM turns WHERE ${where} ORDER BY turn_no ASC LIMIT ? OFFSET ?`)
      .all(...params, sceneLimit, sceneOffset) : [];
    return {
      total,
      hits: [
        ...(prologueHit && offset === 0 ? [prologueHit] : []),
        ...rows.map((row) => ({
          id: row.id,
          idx: row.turn_no,
          day: row.day ?? 1,
          phase: phaseLabel(row.time_of_day),
          location: row.location ?? '',
          sceneTitle: row.scene_title ?? '',
          snippet: snippetAround([row.narration, row.action, row.scene_title, row.location], query),
        })),
      ],
    };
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
            hat: hatRitual() ? (state.player?.hat === 'black' ? 'black' : 'white') : null,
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
            name: row.name ?? S().unnamedSave,
            summary: S().saveSummary(
              state.player?.name ?? 'Guest', state.day ?? 1,
              phaseDisplay(phaseLabel(state.timeOfDay), language()),
              state.location ?? '', state.sceneTitle ?? ''),
            updatedAt: row.created_at,
          };
        });
      return {
        packId,
        language: language(),
        packUi: deps.loadTheme?.(packId)?.ui ?? null,
        journeys,
        saves,
        reception: {
          guestName: journeys[0]?.guestName && journeys[0].guestName !== 'Guest' ? journeys[0].guestName : null,
          // Who stands in the reception scene and may be chatted
          // with there (receptionist + declared companions, minus
          // chat.exclude): the reception top bar offers them.
          chatTargets: engine.receptionChatTargets
            ? engine.receptionChatTargets(seed())
            : [receptionName()].filter(Boolean),
        },
        upstream: {
          sourceUrl: 'https://github.com/worldsimlife/worldsim',
          version: '0.36.0',
          license: 'MIT License · Copyright (c) 2026 WorldSim.Life',
        },
      };
    },

    async receptionTurn(args) {
      const message = String(args.message ?? '').trim();
      if (!message) throw fail('sayReception');
      const session = receptionSessionRow(args.sessionId);
      const sessionState = normalizeSession(
        session?.state_json ? JSON.parse(session.state_json) : null, args);
      if (args.turnId && sessionState.results?.[args.turnId]) {
        return sessionState.results[args.turnId];
      }
      const draft = draftOf(args.draft);
      const name = receptionName();
      if (!name) throw fail('noReceptionCharacter');
      // The whole reception scene as state: everyone's ledger as it
      // stands (declared starting values until a chat touches them).
      const sceneState = receptionChatState(sessionState, draft, name);
      const messages = engine.buildReceptionPrompt(seed(), {
        message,
        history: Array.isArray(args.history) ? args.history : [],
        draft,
        turnCount: args.turnCount ?? 0,
        // A close-up chat held during reception echoes back here: the
        // receptionist remembers what was said up close, and the
        // promises made there. Companions beside the player carry
        // their own ledgers and lines the same way, so an
        // interjection remembers what she herself said and was
        // promised.
        receptionist: {
          ...sessionState.receptionist,
          promises: (sessionState.promises ?? []).filter((x) => x.status === 'open'),
          chatLines: chatLinesOf(
            sessionState.chat, name, draft.guestName || 'Guest'),
        },
        companions: (engine.companionsOf ? engine.companionsOf(seed()) : [])
          .map((companion) => companion.name)
          .filter((companionName) => companionName !== name)
          .map((companionName) => {
            const c = sceneState.characters[companionName];
            const ledger = receptionLedgerOf(sessionState, companionName);
            return {
              name: companionName,
              affinity: c?.affinity ?? ledger?.affinity ?? 0,
              note: c?.note ?? ledger?.note ?? '',
              memories: ledger?.memories ?? [],
              chatLines: chatLinesOf(
                receptionChatRecordOf(sessionState, companionName),
                companionName, draft.guestName || 'Guest'),
            };
          }),
      });
      const out = await complete(messages,
        engine.receptionSchema ? engine.receptionSchema(seed()) : engine.RECEPTION_SCHEMA);
      if (!out || typeof out.reply !== 'string' || !out.reply.trim()) {
        throw fail('receptionInterrupted');
      }
      const upd = out.receptionistUpdate ?? out.angelaUpdate ?? {};
      // Integer scales: round at accumulation so fractional model deltas
      // never grow float tails (好感 0.17000000000000004) in UI/prompts.
      sessionState.receptionist.affinity = Math.round(
        sessionState.receptionist.affinity + (Number(upd.affinityDelta) || 0)) + 0;
      if (autonomyTiers()) {
        sessionState.receptionist.deviation = Math.round(Math.max(
          0, sessionState.receptionist.deviation + (Number(upd.deviationDelta) || 0))) + 0;
      }
      if (typeof upd.memoryNote === 'string' && upd.memoryNote.trim()) {
        sessionState.receptionist.memories.push(upd.memoryNote.trim());
      }
      const sessionId = session?.id ?? randomUUID();
      // These choices were written with the reception chat echoed in;
      // only chat after this seq makes them stale at presentation.
      sessionState.choicesChatSeq = engine.chatSeqOf
        ? engine.chatSeqOf(sceneState)
        : sessionState.choicesChatSeq;
      // Who actually spoke this turn (canonical, present-checked);
      // null is pure narration/action, labelled by nobody.
      const speaker = canonicalReceptionSpeaker(out.speaker);
      const result = {
        reply: out.reply,
        choices: (Array.isArray(out.choices) ? out.choices : []).slice(0, 4),
        readyToBoard: out.readyToBoard === true,
        impression: typeof out.impression === 'string' ? out.impression : '无',
        draft: draftOf(out.draft),
        sessionId,
        speaker,
        speakerLabel: receptionSpeakerLabel(speaker),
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
      // The hat ritual (choice, outfit piece, reputation swing) exists
      // only for packs that declare it in reception.ritualChoices.
      const ritual = hatRitual();
      const hat = ritual ? (args.hat === 'black' ? 'black' : 'white') : null;
      const outfitText = args.outfit ? String(args.outfit) : (template?.outfit ?? '');
      const outfit = splitOutfit(outfitText);
      if (ritual && !outfitText.includes('帽') && !/\bhat\b/i.test(outfitText)) {
        outfit.unshift(hat === 'black' ? S().hatBlack : S().hatWhite);
      }
      const state = engine.createInitialState(s, {
        playerName: guestName,
        identity: label,
        outfit,
        inventory: mergeGear(template?.gear, Array.isArray(args.gear) ? args.gear : [],
          args.gearExcluded, cfg.gearKinds ?? []),
        money: template?.money,
        reputation: template
          ? template.reputation + (ritual ? (hat === 'white' ? 5 : -5) : 0)
          : undefined,
        phase: 'journey',
        location: transition.location ?? cfg.initialScene ?? '',
        sceneTitle: transition.sceneTitle ?? '',
        timeOfDay: transition.timeOfDay ?? '清晨',
      });
      state.packId = state.packId || packId;
      if (ritual) state.player.hat = hat;
      state.player.identityLabel = label;
      state.desireThreads = (Array.isArray(args.desireThreads) ? args.desireThreads : [])
        .filter((t) => typeof t === 'string' && t.trim())
        .map((text) => ({ text, status: 'active' }));

      // Carry the reception relationship into the journey — including a
      // close-up chat held during reception: its history, promises,
      // impression and memories transition with the receptionist.
      let ledger = null;
      let receptionLedgers = {};
      let receptionChats = {};
      let receptionPromises = [];
      let receptionChatSeq = null;
      if (args.receptionSessionId) {
        const session = receptionSessionRow(args.receptionSessionId);
        if (session?.state_json) {
          const sessionState = normalizeSession(JSON.parse(session.state_json), null);
          ledger = sessionState.receptionist;
          receptionLedgers = sessionState.characters ?? {};
          receptionChats = { ...(sessionState.chats ?? {}) };
          const host = receptionName();
          if (host && sessionState.chat) receptionChats[host] = sessionState.chat;
          receptionPromises = sessionState.promises;
          receptionChatSeq = sessionState.chatSeq ?? null;
        }
      }
      const legacyAffinity = args.receptionistAffinity ?? args.angelaAffinity;
      if (!ledger && (legacyAffinity != null || args.receptionMemories?.length)) {
        ledger = {
          affinity: legacyAffinity ?? 0,
          deviation: args.receptionistDeviation ?? args.angelaDeviation ?? 0,
          tier: args.receptionistTier ?? args.angelaTier ?? null,
          memories: args.receptionMemories ?? [],
        };
      }
      const name = receptionName();
      const boardLedger = (personName, personLedger) => {
        const c = state.characters[personName];
        if (!c) return;
        // The receptionist's stored note/dilemma only overwrite when
        // set (long-standing behaviour); a companion's empty stored
        // note must not erase her declared starting impression.
        const keepNote = personName === name ? c.note : null;
        const keepDilemma = personName === name ? c.dilemma : null;
        applyReceptionLedger(c, personLedger);
        if (!personLedger.note) {
          if (keepNote) {
            c.note = keepNote;
          } else if (personName !== name) {
            const declared = (engine.companionsOf ? engine.companionsOf(s) : [])
              .find((companion) => companion.name === personName);
            if (declared?.note) c.note = declared.note;
          }
        }
        if (!personLedger.dilemma && keepDilemma) c.dilemma = keepDilemma;
        for (const text of personLedger.memories ?? []) {
          state.memories.push({ turn: 0, text, characters: [personName] });
        }
      };
      if (ledger && name) boardLedger(name, ledger);
      for (const [personName, personLedger] of Object.entries(receptionLedgers)) {
        if (personName !== name) boardLedger(personName, personLedger);
      }
      const boardedChats = Object.fromEntries(
        Object.entries(receptionChats).filter(([, record]) => record?.messages?.length));
      if (Object.keys(boardedChats).length) {
        state.chat = structuredClone(boardedChats);
      }
      // The chat seq counter transitions too: reception messages carry
      // seqs from it, and a counter reset below them would leave
      // the options watermark permanently behind (stale forever).
      if (Number.isFinite(receptionChatSeq)) {
        state.chatSeq = Math.max(state.chatSeq ?? 0, receptionChatSeq);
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
        state, transition.action ?? S().enterWorld, null);
      // The transition scene is turn 0; later advances count from 1.
      newState.turn = 0;
      const id = randomUUID();
      const ts = now();
      // The reception dialogue verbatim transitions too, as the chronicle's
      // prologue chapter; the close-up chat keeps its own record and
      // is not folded in here.
      const prologueMessages = sanitizePrologueMessages(args.prologueMessages);
      db.prepare(
        `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, prologue_json, created_at, updated_at)
         VALUES (?, ?, ?, 'journey', ?, ?, ?, ?)`,
      ).run(id, packId, guestName, JSON.stringify(newState),
        prologueMessages ? JSON.stringify(prologueMessages) : null, ts, ts);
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
      if (!row) throw fail('journeyNotFound');
      return detail(row);
    },

    async advance(args) {
      const action = String(args.action ?? '').trim();
      if (!args.turnId) return advanceOnce(args, action);
      const key = `${args.journeyId}:${args.turnId}`;
      const inFlight = inFlightAdvances.get(key);
      if (inFlight) {
        if (inFlight.action !== action) {
          throw fail('turnIdTaken');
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
      if (!row) throw fail('journeyNotFound');
      return chronicleBatch(args.journeyId, args);
    },

    async searchChronicle(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw fail('journeyNotFound');
      return searchChronicleHits(args.journeyId, args);
    },

    // One scene's current still, fetched by the chronicle reading page
    // as the scene nears the viewport (lazy, after the text).
    async getTurnStill(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw fail('journeyNotFound');
      const img = db
        .prepare('SELECT id, mime, data FROM turn_images WHERE journey_id = ? AND turn_no = ? AND is_current = 1')
        .get(args.journeyId, args.turnNo);
      return { still: img ? { id: img.id, dataUrl: dataUrlOf(img.mime, img.data) } : null };
    },

    async saveGame(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw fail('journeyNotFound');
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
      if (!row) throw fail('journeyNotFound');
      const turn = db
        .prepare('SELECT turn_no, state_gz FROM turns WHERE journey_id = ? AND turn_no = ?')
        .get(args.journeyId, args.turnNo);
      if (!turn?.state_gz) throw fail('noForkPoint');
      const stateJson = gunzipSync(turn.state_gz).toString('utf8');
      const state = JSON.parse(stateJson);
      const id = randomUUID();
      const ts = now();
      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, prologue_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, packId, state.player?.name ?? null, state.phase ?? 'journey', stateJson,
          row.prologue_json ?? null, ts, ts);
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
      if (!save) throw fail('saveNotFound');
      // Loading forks a new timeline from the saved moment.
      const state = JSON.parse(save.state_json);
      const id = randomUUID();
      const ts = now();
      const sourcePrologue = db
        .prepare('SELECT prologue_json FROM journeys WHERE id = ?')
        .get(save.journey_id)?.prologue_json ?? null;
      db.prepare(
        `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, prologue_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, packId, state.player?.name ?? null, state.phase ?? 'journey', save.state_json,
        sourcePrologue, ts, ts);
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
        throw fail('cannotChat');
      }
      // Reception chat: before transition there is no journey yet — the
      // chat binds to the reception session instead, and everything it
      // settles (history, promises, impression, memories) carries into
      // the journey at transition. Anyone standing in the reception
      // scene may chat (the receptionist, companions beside the
      // player); anyone else has not come before the guest yet.
      // chat.exclude was refused above, before any of this.
      if (args.reception) {
        const session = receptionSessionRow(args.reception.sessionId);
        const sessionState = normalizeSession(
          session?.state_json ? JSON.parse(session.state_json) : null, args.reception);
        const sessionId = session?.id ?? randomUUID();
        const draft = draftOf(args.reception.draft);
        const state = receptionChatState(sessionState, draft, character);
        if (!engine.chatEligible?.(seed(), state, character, { reception: true })) {
          throw fail('notYetMet');
        }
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
        // A supplement is still owed: no fresh opening on top of it.
        if (engine.chatPendingDeep?.(state, character)) {
          return {
            character, present: true, scene, sessionId,
            messages: rec.messages, opening: null,
            portrait: portraitState(null, character),
            identity: (seed()?.characters ?? []).find((c) => c.name === character)?.identity ?? '',
            pendingDeep: pendingDeepView(state, character),
          };
        }
        if (!engine.chatOpeningDue(state, character,
          { ...scene, storyMark, sessionTag: sessionId }, nowDate.getTime())) {
          return {
            character, present: true, scene, sessionId,
            messages: rec.messages, opening: null,
            portrait: portraitState(null, character),
            identity: (seed()?.characters ?? []).find((c) => c.name === character)?.identity ?? '',
            pendingDeep: pendingDeepView(state, character),
          };
        }
        const messages = engine.buildChatPrompt(state, seed(), {
          character, kind: 'opening', phaseLabel: scene.phase,
          gapText: gapText(rec.lastChatAt, nowDate, args.timezone, language()),
          nowText: nowText(nowDate, args.timezone, language()),
          reception: {
            draft,
            history: Array.isArray(args.reception.history) ? args.reception.history : [],
            impression: args.reception.impression ?? '',
          },
        });
        const out = await complete(messages,
          engine.chatSchema ? engine.chatSchema(seed()) : engine.CHAT_SCHEMA);
        const result = engine.applyChatSettlement(state, character, out, {
          kind: 'opening', seed: seed(), replyId: randomUUID(), at: nowDate.toISOString(),
          phaseLabel: scene.phase, storyMark, sessionTag: sessionId,
        });
        if (!result.reply) throw fail('chatNoReply');
        persistReceptionChat(sessionState, result.state, character);
        saveReceptionSession(sessionId, sessionState, !!session);
        return {
          character, present: true, scene, sessionId,
          messages: engine.chatRecord(result.state, character).messages,
          opening: result.reply.segments,
          portrait: portraitState(null, character),
          identity: (seed()?.characters ?? []).find((c) => c.name === character)?.identity ?? '',
          pendingDeep: pendingDeepView(result.state, character),
        };
      }
      const row = journeyRow(args.journeyId);
      if (!row) throw fail('journeyNotFound');
      const state = JSON.parse(row.state_json);
      if (!engine.chatEligible?.(seed(), state, character)) {
        throw fail('cannotChat');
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
        pendingDeep: pendingDeepView(opening ? opening.state : state, character),
      });
      const now = new Date();
      const storyMark = state.turn ?? 0;
      // A supplement is still owed: no fresh opening on top of it —
      // the client finishes the pending turn first, exactly once.
      if (engine.chatPendingDeep?.(state, character)) return view(null);
      if (!engine.chatOpeningDue(state, character,
        { ...scene, storyMark }, now.getTime())) {
        return view(null);
      }
      const mark = engine.chatStoryMark(rec);
      const messages = engine.buildChatPrompt(state, seed(), {
        character, kind: 'opening', phaseLabel: scene.phase,
        gapText: gapText(rec.lastChatAt, now, args.timezone, language()),
        nowText: nowText(now, args.timezone, language()),
        storyAdvanced: mark !== null && storyMark > mark,
        lastEncounter: lastEncounter(args.journeyId, state, character),
      });
      const out = await complete(messages,
          engine.chatSchema ? engine.chatSchema(seed()) : engine.CHAT_SCHEMA);
      const result = engine.applyChatSettlement(state, character, out, {
        kind: 'opening', seed: seed(), replyId: randomUUID(), at: now.toISOString(),
        phaseLabel: scene.phase, storyMark,
      });
      if (!result.reply) throw fail('chatNoReply');
      db.prepare('UPDATE journeys SET state_json = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(result.state), now.toISOString(), args.journeyId);
      return view(result);
    },

    async chatTurn(args) {
      const character = String(args.character ?? '').trim();
      const message = String(args.message ?? '').trim();
      if (!message) throw fail('sayChat');
      if (engine.isChatExcluded?.(seed(), character)) {
        throw fail('cannotChat');
      }
      if (args.reception) {
        const runReception = async () => {
          const session = receptionSessionRow(args.reception.sessionId);
          const sessionState = normalizeSession(
          session?.state_json ? JSON.parse(session.state_json) : null, args.reception);
          const sessionId = session?.id ?? randomUUID();
          const draft = draftOf(args.reception.draft);
          const state = receptionChatState(sessionState, draft, character);
          if (!engine.chatEligible?.(seed(), state, character, { reception: true })) {
            throw fail('notYetMet');
          }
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
                return {
                  character, segments: reply.segments, scene, sessionId,
                  pendingDeep: pendingDeepView(state, character),
                };
              }
            }
          }
          // One turn at a time, same as the journey: a supplement
          // still owed for an earlier line finishes first.
          const owed = engine.chatPendingDeep?.(state, character);
          if (owed && owed.turnId !== args.turnId) throw fail('chatUndelivered');
          const nowDate = new Date();
          // Dual-system fast segment, the journey's own: lean core +
          // index, reception context riding along. needDeep owes a
          // supplement (chatSupplement with the reception arg) and
          // settles nothing yet.
          const messages = engine.buildChatFastPrompt(state, seed(), {
            character, message, phaseLabel: scene.phase,
            gapText: gapText(rec.lastChatAt, nowDate, args.timezone, language()),
            nowText: nowText(nowDate, args.timezone, language()),
            reception: {
              draft,
              history: Array.isArray(args.reception.history) ? args.reception.history : [],
              impression: args.reception.impression ?? '',
            },
          });
          let out;
          try {
            out = await complete(messages,
              engine.chatTurnSchema ? engine.chatTurnSchema(seed()) : engine.CHAT_TURN_SCHEMA);
          } catch (err) {
            throw Object.assign(new Error(userFacingError(err, language())), { userFacing: true });
          }
          const turnId = args.turnId ?? randomUUID();
          const needDeep = out?.needDeep === true;
          const result = engine.applyChatSettlement(state, character, out, {
            kind: 'reply', seed: seed(), guestText: message,
            guestId: turnId, replyId: randomUUID(),
            at: nowDate.toISOString(), phaseLabel: scene.phase,
            storyMark: receptionStoryMark(args.reception),
            sessionTag: sessionId,
            settle: !needDeep,
            ...(needDeep
              ? {
                pendingDeep: {
                  turnId,
                  deepSections: Array.isArray(out.deepSections) ? out.deepSections : [],
                  supplementsDone: 0,
                  guestText: message,
                },
              }
              : { clearPendingDeep: true }),
          });
          if (!result.reply) {
            throw fail('chatUndelivered');
          }
          persistReceptionChat(sessionState, result.state, character);
          saveReceptionSession(sessionId, sessionState, !!session);
          return {
            character, segments: result.reply.segments, scene, sessionId,
            pendingDeep: pendingDeepView(result.state, character),
          };
        };
        if (!args.turnId) return runReception();
        const key = `chat:reception:${args.reception.sessionId ?? 'new'}:${character}:${args.turnId}`;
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
        if (!row) throw fail('journeyNotFound');
        const state = JSON.parse(row.state_json);
        if (!engine.chatEligible?.(seed(), state, character)) {
          throw fail('cannotChat');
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
                pendingDeep: pendingDeepView(state, character),
                scene: {
                  day: state.day ?? 1, phase: phaseLabel(state.timeOfDay),
                  location: state.location ?? '', sceneTitle: state.sceneTitle ?? '',
                },
              };
            }
          }
        }
        // One turn at a time: a supplement still owed for an earlier
        // line finishes before a new line starts, so segments never
        // land out of order.
        const owed = engine.chatPendingDeep?.(state, character);
        if (owed && owed.turnId !== args.turnId) throw fail('chatUndelivered');
        const scene = {
          day: state.day ?? 1,
          phase: phaseLabel(state.timeOfDay),
          location: state.location ?? '',
          sceneTitle: state.sceneTitle ?? '',
        };
        const now = new Date();
        // Dual-system fast segment: lean core + index, natural first
        // reaction. needDeep owes a supplement (chatSupplement) and
        // settles nothing yet; otherwise this segment is final and
        // settles into the shared ledgers as before.
        const messages = engine.buildChatFastPrompt(state, seed(), {
          character, message, phaseLabel: scene.phase,
          gapText: gapText(rec.lastChatAt, now, args.timezone, language()),
          nowText: nowText(now, args.timezone, language()),
          lastEncounter: lastEncounter(args.journeyId, state, character),
        });
        let out;
        try {
          out = await complete(messages,
            engine.chatTurnSchema ? engine.chatTurnSchema(seed()) : engine.CHAT_TURN_SCHEMA);
        } catch (err) {
          throw Object.assign(new Error(userFacingError(err, language())), { userFacing: true });
        }
        const turnId = args.turnId ?? randomUUID();
        const needDeep = out?.needDeep === true;
        const result = engine.applyChatSettlement(state, character, out, {
          kind: 'reply', seed: seed(), guestText: message,
          guestId: turnId, replyId: randomUUID(),
          at: now.toISOString(), phaseLabel: scene.phase,
          storyMark: state.turn ?? 0,
          settle: !needDeep,
          ...(needDeep
            ? {
              pendingDeep: {
                turnId,
                deepSections: Array.isArray(out.deepSections) ? out.deepSections : [],
                supplementsDone: 0,
                guestText: message,
              },
            }
            : { clearPendingDeep: true }),
        });
        if (!result.reply) {
          throw fail('chatUndelivered');
        }
        db.prepare('UPDATE journeys SET state_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(result.state), now.toISOString(), args.journeyId);
        return {
          character, segments: result.reply.segments, scene, sessionId: null,
          pendingDeep: pendingDeepView(result.state, character),
        };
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

    // Dual-system supplement: retrieves the indexed sections the fast
    // segment picked and continues naturally — in the journey, or
    // during reception (reception arg, bound to the reception
    // session). Idempotent by turnId+supplementNo — a refresh
    // mid-supplement re-asks and gets the landed supplement, never a
    // second one. Settlement lands only on the final segment; the
    // cap is MAX_CHAT_SUPPLEMENTS.
    async chatSupplement(args) {
      const character = String(args.character ?? '').trim();
      const turnId = String(args.turnId ?? '');
      const supplementNo = Number(args.supplementNo) || 1;
      if (engine.isChatExcluded?.(seed(), character)) {
        throw fail('cannotChat');
      }
      if (!args.reception && !args.journeyId) throw fail('journeyNotFound');
      const run = async () => {
        // One supplement path for both doors: load the scene state
        // (journey row, or the reception session shaped as one),
        // settle into it, save it back where it came from.
        let state;
        let sessionId = null;
        let storyMark;
        let save;
        let receptionInput;
        if (args.reception) {
          const session = receptionSessionRow(args.reception.sessionId);
          const sessionState = normalizeSession(
            session?.state_json ? JSON.parse(session.state_json) : null, args.reception);
          sessionId = session?.id ?? randomUUID();
          const draft = draftOf(args.reception.draft);
          state = receptionChatState(sessionState, draft, character);
          if (!engine.chatEligible?.(seed(), state, character, { reception: true })) {
            throw fail('notYetMet');
          }
          storyMark = receptionStoryMark(args.reception);
          receptionInput = {
            draft,
            history: Array.isArray(args.reception.history) ? args.reception.history : [],
            impression: args.reception.impression ?? '',
          };
          save = (next) => {
            persistReceptionChat(sessionState, next, character);
            saveReceptionSession(sessionId, sessionState, !!session);
          };
        } else {
          const row = journeyRow(args.journeyId);
          if (!row) throw fail('journeyNotFound');
          state = JSON.parse(row.state_json);
          if (!engine.chatEligible?.(seed(), state, character)) {
            throw fail('cannotChat');
          }
          storyMark = state.turn ?? 0;
          save = (next, at) => {
            db.prepare('UPDATE journeys SET state_json = ?, updated_at = ? WHERE id = ?')
              .run(JSON.stringify(next), at.toISOString(), args.journeyId);
          };
        }
        const scene = {
          day: state.day ?? 1,
          phase: phaseLabel(state.timeOfDay),
          location: state.location ?? '',
          sceneTitle: state.sceneTitle ?? '',
        };
        const rec = engine.chatRecord(state, character);
        const view = (segments, viewState) => ({
          character, segments, scene, sessionId,
          pendingDeep: pendingDeepView(viewState, character),
        });
        const landed = rec.messages.find(
          (m) => m.supplementOf === turnId && m.supplementNo === supplementNo,
        );
        if (landed) return view(landed.segments, state);
        const pending = engine.chatPendingDeep?.(state, character);
        if (!pending || pending.turnId !== turnId
            || (pending.supplementsDone ?? 0) + 1 !== supplementNo) {
          return view([], state);
        }
        const guestIdx = rec.messages.findIndex((m) => m.id === turnId);
        const priorSegments = rec.messages.slice(guestIdx + 1)
          .filter((m) => m.role === 'character')
          .flatMap((m) => m.segments ?? []);
        const now = new Date();
        const finalSupplement = supplementNo >= (engine.MAX_CHAT_SUPPLEMENTS ?? 2);
        const messages = engine.buildChatDeepPrompt(state, seed(), {
          character, message: pending.guestText ?? '', phaseLabel: scene.phase,
          gapText: gapText(rec.lastChatAt, now, args.timezone, language()),
          nowText: nowText(now, args.timezone, language()),
          ...(receptionInput
            ? { reception: receptionInput }
            : { lastEncounter: lastEncounter(args.journeyId, state, character) }),
          deepSections: pending.deepSections ?? [],
          priorSegments, turnId, finalSupplement,
        });
        let out;
        try {
          out = await complete(messages,
            engine.chatTurnSchema ? engine.chatTurnSchema(seed()) : engine.CHAT_TURN_SCHEMA);
        } catch (err) {
          throw Object.assign(new Error(userFacingError(err, language())), { userFacing: true });
        }
        const needDeep = out?.needDeep === true && !finalSupplement;
        const result = engine.applyChatSettlement(state, character, out, {
          kind: 'reply', seed: seed(), replyId: randomUUID(),
          at: now.toISOString(), phaseLabel: scene.phase,
          storyMark,
          ...(sessionId ? { sessionTag: sessionId } : {}),
          settle: !needDeep,
          supplementOf: turnId, supplementNo,
          ...(needDeep
            ? {
              pendingDeep: {
                turnId,
                deepSections: Array.isArray(out.deepSections) && out.deepSections.length
                  ? out.deepSections : (pending.deepSections ?? []),
                supplementsDone: supplementNo,
                guestText: pending.guestText ?? '',
              },
            }
            : { clearPendingDeep: true }),
        });
        if (!result.reply) {
          throw fail('chatUndelivered');
        }
        save(result.state, now);
        return view(result.reply.segments, result.state);
      };
      const key = args.reception
        ? `chatSupplement:reception:${args.reception.sessionId ?? 'new'}:${character}:${turnId}:${supplementNo}`
        : `chatSupplement:${args.journeyId}:${turnId}:${supplementNo}`;
      const inFlight = inFlightAdvances.get(key);
      if (inFlight) return inFlight.promise;
      const promise = run().finally(() => {
        if (inFlightAdvances.get(key)?.promise === promise) {
          inFlightAdvances.delete(key);
        }
      });
      inFlightAdvances.set(key, { action: 'chatSupplement', promise });
      return promise;
    },

    // Options are judged where they are presented: the client asks
    // on entering the stage / reception and on closing chat, from
    // whichever door. The watermark check is one integer comparison;
    // no fresh chat means no model call. Regeneration writes options
    // only — time, scene and ledgers do not move — and failure keeps
    // the old options silently.
    async refreshOptions(args) {
      if (!engine.freshChatSince || !engine.buildOptionsPrompt) {
        return { refreshed: false, choices: [] };
      }
      if (args.reception) {
        // The scene state carries every present character's chat, so
        // fresh chat with anyone present stales the choices; the
        // named character only anchors the state build.
        const character = receptionName()
          ?? (engine.receptionChatTargets ? engine.receptionChatTargets(seed())[0] : null)
          ?? null;
        const session = receptionSessionRow(args.reception.sessionId);
        const current = (Array.isArray(args.reception.choices) ? args.reception.choices : [])
          .filter((c) => typeof c === 'string');
        if (!character || !session) return { refreshed: false, choices: current };
        const sessionState = normalizeSession(
          session.state_json ? JSON.parse(session.state_json) : null, args.reception);
        const draft = draftOf(args.reception.draft);
        const state = receptionChatState(sessionState, draft, character);
        const mark = Number.isFinite(sessionState.choicesChatSeq)
          ? sessionState.choicesChatSeq : null;
        const fresh = engine.freshChatSince(state, mark);
        if (!fresh.length) return { refreshed: false, choices: current };
        const coveredSeq = engine.chatSeqOf(state);
        const key = `options:reception:${session.id}`;
        let promise = inFlightAdvances.get(key)?.promise;
        if (!promise) {
          promise = (async () => {
            let out;
            try {
              out = await complete(engine.buildOptionsPrompt(state, seed(), {
                fresh,
                currentOptions: current,
                reception: {
                  draft,
                  history: Array.isArray(args.reception.history) ? args.reception.history : [],
                  impression: args.reception.impression ?? '',
                },
              }), engine.OPTIONS_SCHEMA);
            } catch { return { refreshed: false, choices: current }; }
            const choices = engine.normalizeOptions(out?.options, seed());
            if (!choices.length) return { refreshed: false, choices: current };
            // Re-read: a reception turn or newer refresh may have
            // landed while generating; never overwrite fresher state.
            const rowNow = receptionSessionRow(session.id);
            const stateNow = normalizeSession(
              rowNow?.state_json ? JSON.parse(rowNow.state_json) : null, null);
            if (Number.isFinite(stateNow.choicesChatSeq)
                && stateNow.choicesChatSeq >= coveredSeq) {
              return { refreshed: false, choices: current };
            }
            stateNow.choicesChatSeq = coveredSeq;
            saveReceptionSession(session.id, stateNow, true);
            return { refreshed: true, choices };
          })().finally(() => {
            if (inFlightAdvances.get(key)?.promise === promise) {
              inFlightAdvances.delete(key);
            }
          });
          inFlightAdvances.set(key, { action: 'options', promise });
        }
        return promise;
      }
      const row = journeyRow(args.journeyId);
      if (!row) throw fail('journeyNotFound');
      const state = JSON.parse(row.state_json);
      const current = (state.options ?? []).filter((c) => typeof c === 'string');
      const fresh = engine.freshChatSince(state);
      if (!fresh.length) {
        return { refreshed: false, choices: current, turnNo: state.turn ?? 0 };
      }
      const coveredSeq = engine.chatSeqOf(state);
      const turnNo = state.turn ?? 0;
      const key = `options:${args.journeyId}`;
      let promise = inFlightAdvances.get(key)?.promise;
      if (!promise) {
        promise = (async () => {
          const latest = db.prepare(
            'SELECT narration FROM turns WHERE journey_id = ? AND turn_no = ?',
          ).get(args.journeyId, turnNo);
          let out;
          try {
            out = await complete(engine.buildOptionsPrompt(state, seed(), {
              fresh,
              currentOptions: current,
              narration: latest?.narration ?? state.lastNarration ?? '',
            }), engine.OPTIONS_SCHEMA);
          } catch {
            return { refreshed: false, choices: current, turnNo };
          }
          const choices = engine.normalizeOptions(out?.options, seed());
          if (!choices.length) return { refreshed: false, choices: current, turnNo };
          // The player may have acted (new scene, new options) or
          // chatted more while generating: only land on the same
          // turn, and cover only the chat that was fed — newer chat
          // stays fresh for the next presentation.
          const rowNow = journeyRow(args.journeyId);
          if (!rowNow) return { refreshed: false, choices: current, turnNo };
          const stateNow = JSON.parse(rowNow.state_json);
          if ((stateNow.turn ?? 0) !== turnNo
              || (Number.isFinite(stateNow.optionsChatSeq)
                && stateNow.optionsChatSeq >= coveredSeq)) {
            return {
              refreshed: false,
              choices: (stateNow.options ?? []).filter((c) => typeof c === 'string'),
              turnNo: stateNow.turn ?? 0,
            };
          }
          stateNow.options = choices;
          stateNow.optionsChatSeq = coveredSeq;
          db.exec('BEGIN');
          try {
            db.prepare('UPDATE journeys SET state_json = ?, updated_at = ? WHERE id = ?')
              .run(JSON.stringify(stateNow), now(), args.journeyId);
            db.prepare(
              'UPDATE turns SET options_json = ? WHERE journey_id = ? AND turn_no = ?',
            ).run(JSON.stringify(choices), args.journeyId, turnNo);
            db.exec('COMMIT');
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
          return { refreshed: true, choices, turnNo };
        })().catch(() => ({ refreshed: false, choices: current, turnNo }))
          .finally(() => {
            if (inFlightAdvances.get(key)?.promise === promise) {
              inFlightAdvances.delete(key);
            }
          });
        inFlightAdvances.set(key, { action: 'options', promise });
      }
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
