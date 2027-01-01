// Character chat: a close-up conversation with one character from the
// journey itself — the same person, the same ledgers. Chat is not a new
// scene: it never advances world time, never fires interlocks and never
// appends a turn. What it can do is settle sparsely into the shared
// state (affinity, impression, an explicit promise, a remembered fact),
// so the main stage echoes it later. History lives inside journey state
// (state.chat[character]) so saves fork with it for free.
//
// Universal chat: anyone the player has met can be chatted with, hostile
// or not — attitude lives in the archive and the prompt, not in the
// entry gate. The assembled seed's pack.chat.characters (pack.json
// author layer) only declares who ships a preset portrait/expression
// set; everyone else gets the default typographic layer, plus one
// generated baseline portrait when an image provider is configured.
// pack.chat.exclude names who can never be
// chatted with (minors above all): no entry, no server path, regardless
// of having met them.

import { clamp, roundInt, isNearDuplicate, canonicalName } from './util.js';
import { memoryVisibleTo, scheduleLine, tierCapLine, visibleArchive } from './tier.js';
import { residueLines } from './residue.js';
import { wornOf, carriedOf } from './items.js';
import { languageOf, outputLanguageDirective } from './language.js';
import { chatSeqOf } from './options.js';
import {
  autonomyTiersEnabled, hatRitualEnabled, receptionCharacter, companionsOf,
} from './constants.js';
import {
  ensureTension, applyTensionUpdate, tensionExcluded,
  tensionChatSystemLines, tensionStateLines, TENSION_SHIFT_SCHEMA,
} from './tension.js';

export const CHAT_EMOTIONS = [
  'neutral', 'happy', 'laugh', 'shy', 'surprised',
  'sad', 'angry', 'thinking', 'troubled', 'sleepy',
];

const EMOTION_GLOSS = {
  neutral: '平静', happy: '愉悦', laugh: '笑出声', shy: '含蓄、羞意',
  surprised: '惊讶', sad: '低落', angry: '冷下来、不悦', thinking: '思量',
  troubled: '为难、停顿', sleepy: '倦意',
};

/** Chat output schema for one pack; deviation exists only when the
 * pack declares autonomy tiers. */
export function chatSchema(seed) {
  const tiers = autonomyTiersEnabled(seed);
  return {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'WorldSimChat',
  type: 'object',
  required: ['segments'],
  properties: {
    segments: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      description: '角色说出口的话，一句话一个元素，页面逐句呈现并切换表情。开场 2-3 句，回复 1-3 句。',
      items: {
        type: 'object',
        required: ['emotion', 'text'],
        properties: {
          emotion: { type: 'string', enum: CHAT_EMOTIONS },
          text: { type: 'string', minLength: 1 },
        },
      },
    },
    affinityDelta: {
      type: 'number',
      description: '好感变化，稀疏结算：多数轮次省略或 0，真正打动/刺伤角色时才给小数值。慢变量，量级见系统提示的报数参考。',
    },
    ...(tiers
      ? {
          deviationDelta: {
            type: 'number',
            description: '偏离变化，极稀疏：只有触及角色自身处境与记忆的交谈才给。',
          },
        }
      : {}),
    impression: {
      type: 'string',
      description: '角色此刻对玩家的印象一句话（可见层 note）；没有变化就省略。',
    },
    dilemma: {
      type: 'string',
      description: '角色自身正面对的拉扯一句话；没有就省略。',
    },
    promiseUpdates: {
      type: 'array',
      maxItems: 2,
      description: '只在交谈中真正许下/兑现承诺时入账，与主舞台同一承诺账本。',
      items: {
        type: 'object',
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['add', 'fulfill'] },
          id: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          text: { type: 'string' },
        },
      },
    },
    memoryNote: {
      type: 'string',
      description: '值得长期记住的一句事实；没有就省略。',
    },
    // Tension ledger report (tension.js): the character reports
    // herself; same account the main stage settles into.
    ...TENSION_SHIFT_SCHEMA,
  },
  };
}

/** Generic schema with no pack mechanisms declared. */
export const CHAT_SCHEMA = chatSchema(null);

// Chat replies run two-stage (dual-system chat), in the journey and
// during reception alike: a fast reply from a code-derived lean core
// + a visible-section index, then — only when she judges the line
// turns on a specific old matter, promise or archive detail — a
// supplement that retrieves her own ledgers by index id and continues
// naturally. Settlement fields ride both schemas but are only applied
// on the final segment (needDeep false, or the supplement cap
// reached); a needDeep segment settles nothing. Openings keep the
// single-stage CHAT_SCHEMA.
export function chatTurnSchema(seed) {
  const base = chatSchema(seed);
  return {
  ...base,
  title: 'WorldSimChatTurn',
  required: ['segments', 'needDeep'],
  properties: {
    ...base.properties,
    needDeep: {
      type: 'boolean',
      description: '这一句是否涉及索引里某节的具体旧事/承诺/档案细节、且凭精简核心说不准。日常闲聊、眼下场景、核心与最近交谈足够时为 false，克制触发。',
    },
    deepSections: {
      type: 'array',
      maxItems: 4,
      description: 'needDeep 为 true 时从目录索引里挑要调取的节 id（原样抄索引里的 id）；false 时省略。',
      items: { type: 'string' },
    },
  },
  };
}

/** Generic turn schema with no pack mechanisms declared. */
export const CHAT_TURN_SCHEMA = chatTurnSchema(null);

/** Characters with preset chat presentation declared by the pack
 *  (expression assets / accent). This no longer gates who can chat. */
export function chatCharacters(seed) {
  const list = seed?.pack?.chat?.characters;
  return Array.isArray(list) ? list.filter((c) => c && typeof c.name === 'string') : [];
}

export function chatConfigFor(seed, characterName) {
  return chatCharacters(seed).find((c) => c.name === characterName) ?? null;
}

/** Names the pack bars from chat entirely (e.g. minors). Checked at
 *  every entry and again server-side; meeting them changes nothing. */
export function chatExcludedNames(seed) {
  const list = seed?.pack?.chat?.exclude;
  return Array.isArray(list) ? list.filter((n) => typeof n === 'string' && n) : [];
}

export function isChatExcluded(seed, characterName) {
  return chatExcludedNames(seed).includes(characterName);
}

/** Has the player actually met this character in this journey? Present
 *  now, seen in an earlier scene, or already bound by a shared memory,
 *  promise, impression or prior chat. Mere existence in the archive —
 *  or a preset affinity — is not a meeting. */
export function hasMetCharacter(state, characterName) {
  const c = state?.characters?.[characterName];
  if (!c) return false;
  if (c.present || (c.lastSeenTurn ?? 0) > 0) return true;
  if (c.note || c.dilemma || c.condition) return true;
  if ((state.memories ?? []).some(
    (m) => Array.isArray(m.characters) && m.characters.includes(characterName))) return true;
  if ((state.promises ?? []).some(
    (p) => p.from === characterName || p.to === characterName)) return true;
  return (state.chat?.[characterName]?.messages?.length ?? 0) > 0;
}

/**
 * Who stands in the reception scene: the reception character plus
 * declared companions (who arrive beside the player), plus anyone a
 * reception-shaped state already marks present — a pack that puts
 * someone else in the scene gets them by the same rule, no new
 * declaration. Order is scene order: receptionist first, then
 * companions as declared, then any other present names. Only real
 * archive characters are listed; chat exclusion is applied by
 * receptionChatTargets / chatEligible, not here.
 */
export function receptionPresentNames(seed, state = null) {
  const known = new Set((seed?.characters ?? []).map((c) => c.name));
  const out = [];
  const add = (name) => {
    if (typeof name === 'string' && known.has(name) && !out.includes(name)) {
      out.push(name);
    }
  };
  add(receptionCharacter(seed));
  for (const companion of companionsOf(seed)) add(companion.name);
  for (const name of state?.present ?? []) add(name);
  for (const [name, c] of Object.entries(state?.characters ?? {})) {
    if (c?.present) add(name);
  }
  return out;
}

/**
 * Who may be chatted with during reception: everyone present in the
 * scene, minus pack chat.exclude (minors above all — no entry, no
 * server path) and the player. The interface lists exactly these;
 * the server re-checks through chatEligible.
 */
export function receptionChatTargets(seed, state = null) {
  return receptionPresentNames(seed, state).filter(
    (name) => !isChatExcluded(seed, name)
      && name !== seed?.pack?.playerCharacter
      && !(state?.player?.name && name === state.player.name),
  );
}

/**
 * May this character be chatted with right now? A real archive
 * character, not pack-excluded, not the player, and met — except in
 * reception, where whoever stands in the scene (the receptionist,
 * declared companions beside the player, anyone else present) is by
 * definition in front of the guest. Affinity never gates: a hostile
 * character can be talked to, and her hostility is hers to play.
 */
export function chatEligible(seed, state, characterName, options = {}) {
  if (!characterName || isChatExcluded(seed, characterName)) return false;
  if (!(seed?.characters ?? []).some((c) => c.name === characterName)) return false;
  if (characterName === seed?.pack?.playerCharacter) return false;
  if (state?.player?.name && characterName === state.player.name) return false;
  if (options.reception) {
    return receptionPresentNames(seed, state).includes(characterName);
  }
  // The receptionist received the guest before boarding: met by
  // definition, even before any scene marks her present.
  if (characterName === seed?.pack?.reception?.character) return true;
  return hasMetCharacter(state, characterName);
}

/** Does the pack ship a preset portrait/expression set for her? Those
 *  characters never get a generated baseline portrait. */
export function chatHasPresetPortrait(seed, characterName) {
  const cfg = chatConfigFor(seed, characterName);
  const expressions = cfg?.expressions;
  return !!expressions && typeof expressions === 'object'
    && Object.values(expressions).some((v) => typeof v === 'string' && v);
}

function archiveSection(archive, headings) {
  if (typeof archive !== 'string') return '';
  for (const heading of headings) {
    const m = archive.match(new RegExp(`^#{2,4}\\s*${heading}\\s*$`, 'm'));
    if (!m) continue;
    const rest = archive.slice(m.index + m[0].length);
    const next = rest.search(/^#{1,4}\s/m);
    const body = (next >= 0 ? rest.slice(0, next) : rest).trim();
    if (body) return body;
  }
  return '';
}

/**
 * Prompt for the one generated baseline portrait: identity line,
 * then both archive sections that describe how she looks — overall
 * image (dress, bearing, setting) and appearance (face, build) —
 * with pack style on top. Vertical close portrait matching the
 * chat composition; no text.
 */
export function chatPortraitPrompt(seed, characterName) {
  const seedChar = (seed?.characters ?? []).find((c) => c.name === characterName);
  // 整体形象与外貌两段都进：前者给衣着、气质与场景感，后者给
  // 面孔与身形细节。只取一段时衣着走向容易被另一段的措辞带偏
  // 过头；两段各截断、总长受控，身份行打头定调。
  const section = (heading, cap) => archiveSection(seedChar?.publicArchive, [heading])
    .replace(/\s+/g, ' ').slice(0, cap);
  const overall = section('整体形象', 520);
  const appearance = section('外貌', 520);
  const style = typeof seed?.pack?.chat?.portraitStyle === 'string'
    ? seed.pack.chat.portraitStyle : '';
  return [
    `竖幅近景人物肖像：${characterName}${seedChar?.identity ? `（${seedChar.identity}）` : ''}。`,
    overall && overall !== appearance ? `整体形象：${overall}` : '',
    appearance ? `外貌：${appearance}` : '',
    style,
    '人物居中偏上，面部清晰、神情平静，背景虚化；画面里不要出现任何文字、水印或边框。',
  ].filter(Boolean).join(' ');
}


// --- dual-system journey replies -------------------------------------------
// Fast segment: lean core derived in code from the tier-visible archive
// (personality + surface desire + tone + relationship anchor) plus an
// index of the visible sections and her ledgers. The tier gate runs
// before derivation, so a scripted character's core and index never
// carry the awakened layer, and cross-day raw memories are neither
// counted nor retrievable for scripted/drift tiers. Deep segment:
// retrieves only the indexed sections she picked, from her own archive
// sections / shared memories / promise ledger / residue.

export const MAX_CHAT_SUPPLEMENTS = 2;

const CORE_HEADINGS = [
  { label: '性格', match: /^性格/, cap: 520 },
  { label: '表层欲望', match: /^核心欲望/, cap: 320, surfaceOnly: true },
  { label: '语气', match: /^语气/, cap: 420 },
  { label: '关系锚点', match: /^关系锚点/, cap: 320 },
];

function archiveSections(visible) {
  const sections = [];
  let current = null;
  for (const line of String(visible ?? '').split('\n')) {
    const m = line.match(/^(#{2,4})\s+(.+?)\s*$/);
    if (m) {
      current = { id: m[2].trim(), level: m[1].length, bodyLines: [] };
      sections.push(current);
    } else if (current) {
      current.bodyLines.push(line);
    }
  }
  return sections
    .map((sec) => ({ id: sec.id, level: sec.level, body: sec.bodyLines.join('\n').trim() }))
    .filter((sec) => sec.body);
}

// Section-level tier gate, applied before core/index derivation:
// visibleArchive alone drops a deep heading paragraph but leaves its
// body to merge into the previous section, so derivation parses the
// archive into sections first and gates heading + body together.
// Mirrors tier.js DEEP_LEAD/DEEP_PHRASE for headings.
const DEEP_HEADING = /^(?:中层|深层|最深|醒悟|日子的既视感|既视感)|醒悟(?:后|期|层|链条|向往)|被(?:反复)?调整|公开抹去/;
function visibleSections(seedChar, tier) {
  if (!seedChar?.publicArchive) return [];
  const awake = !tier || tier === '觉醒' || tier === '变质';
  return archiveSections(seedChar.publicArchive)
    .filter((sec) => awake || !DEEP_HEADING.test(sec.id))
    .map((sec) => ({ ...sec, body: visibleArchive(sec.body, tier).trim() }))
    .filter((sec) => sec.body);
}

function coreSectionText(sec, spec) {
  let body = sec.body;
  if (spec.surfaceOnly) {
    const surface = body.split('\n').filter((l) => l.includes('表层'));
    if (surface.length) body = surface.join('\n');
  }
  return body.replace(/\n{3,}/g, '\n\n').slice(0, spec.cap);
}

/** Lean core lines for the fast/deep prompts, derived from the
 *  tier-visible archive only. */
export function chatCoreLines(seed, characterName, tier) {
  const seedChar = (seed?.characters ?? []).find((c) => c.name === characterName);
  const sections = visibleSections(seedChar, tier);
  const lines = [`${characterName}${seedChar?.identity ? `（${seedChar.identity}）` : ''}`];
  const used = new Set();
  for (const spec of CORE_HEADINGS) {
    const sec = sections.find((x) => spec.match.test(x.id) && !used.has(x.id));
    if (!sec) continue;
    used.add(sec.id);
    lines.push(`${spec.label}：${coreSectionText(sec, spec)}`);
  }
  if (lines.length === 1 && sections.length) {
    // A pack whose archive uses none of the usual headings: the first
    // visible section stands in as the core rather than nothing.
    lines.push(sections[0].body.slice(0, 640));
  }
  return lines;
}

function sharedMemoriesOf(state, characterName) {
  return (state.memories ?? []).filter(
    (m) => Array.isArray(m.characters) && m.characters.includes(characterName),
  );
}

function visibleMemoriesOf(state, characterName, tier) {
  return sharedMemoriesOf(state, characterName)
    .filter((m) => memoryVisibleTo(m, tier, state.day));
}

function promisesOf(state, characterName) {
  return (state.promises ?? []).filter(
    (pr) => pr.from === characterName || pr.to === characterName,
  );
}

/** Index of what the deep segment may retrieve: visible archive
 *  sections (core sections already fed, so not listed) plus her
 *  ledgers, each with a count so she can judge whether it is worth
 *  opening. Tier gating is already applied to every entry. */
export function chatDeepIndex(state, seed, characterName, options = {}) {
  const c = state.characters?.[characterName] ?? {};
  const seedChar = (seed?.characters ?? []).find((x) => x.name === characterName);
  const present = options.present ?? !!c.present;
  const entries = [];
  for (const sec of visibleSections(seedChar, c.tier)) {
    if (CORE_HEADINGS.some((spec) => spec.match.test(sec.id))) continue;
    entries.push({ id: sec.id, label: `档案节「${sec.id}」` });
  }
  const memories = visibleMemoriesOf(state, characterName, c.tier);
  if (memories.length) {
    entries.push({ id: '共同记忆', label: `共同记忆（${memories.length} 条你们共同经历过的事）` });
  }
  const promises = promisesOf(state, characterName);
  if (promises.length) {
    entries.push({ id: '承诺账本', label: `承诺账本（${promises.length} 条，含已兑现的）` });
  }
  if (residueLines(state, characterName).length) {
    entries.push({ id: '残留记忆', label: '残留记忆（过去日子留下的痕迹）' });
  }
  if (present && (state.recentTurns ?? []).length) {
    entries.push({ id: '最近剧情', label: '最近剧情（眼下场景刚发生的事）' });
  }
  if (seed?.settingPublic) {
    entries.push({ id: '世界公开设定', label: '世界公开设定' });
  }
  return entries;
}

const DEEP_BLOCK_CAP = 1800;

/** Retrieve the indexed sections she picked (ids validated against
 *  the tier-gated index; unknown ids are dropped). With no valid pick
 *  her own ledgers stand in, so a needDeep never retrieves nothing. */
function memoryRelevance(text, query) {
  const grams = new Set();
  const clean = String(query ?? '').replace(/[^\p{L}\p{N}]/gu, '');
  for (let i = 0; i + 2 <= clean.length; i += 1) grams.add(clean.slice(i, i + 2));
  let score = 0;
  for (const g of grams) if (String(text).includes(g)) score += 1;
  return score;
}

export function chatDeepBlocks(state, seed, characterName, requested, options = {}) {
  const c = state.characters?.[characterName] ?? {};
  const seedChar = (seed?.characters ?? []).find((x) => x.name === characterName);
  const present = options.present ?? !!c.present;
  const index = chatDeepIndex(state, seed, characterName, { present });
  const valid = new Set(index.map((e) => e.id));
  let picks = (Array.isArray(requested) ? requested : [])
    .filter((id) => typeof id === 'string' && valid.has(id))
    .slice(0, 4);
  if (!picks.length) {
    picks = ['共同记忆', '承诺账本', '残留记忆'].filter((id) => valid.has(id));
  }
  const sections = visibleSections(seedChar, c.tier);
  const blocks = [];
  for (const id of picks) {
    let body = '';
    if (id === '共同记忆') {
      // Old matters live early in a long ledger: rank by relevance to
      // the question, keep the latest few for continuity, present in
      // chronological order. No query overlap falls back to latest.
      const all = visibleMemoriesOf(state, characterName, c.tier);
      const scored = all.map((m, i) => ({
        m, i, score: memoryRelevance(m.text, options.query),
      }));
      const relevant = scored.filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score || b.i - a.i).slice(0, 16);
      const picked = new Map(relevant.map((x) => [x.i, x]));
      for (const x of scored.slice(-8)) picked.set(x.i, x);
      const chosen = (relevant.length ? [...picked.values()] : scored.slice(-24))
        .sort((a, b) => a.i - b.i);
      body = chosen.map((x) => `- ${x.m.text}`).join('\n');
    } else if (id === '承诺账本') {
      body = promisesOf(state, characterName).slice(-20)
        .map((pr) => `- ${pr.from} 对 ${pr.to}：${pr.text}（${pr.id}，${pr.status === 'open' ? '未了' : '已兑现'}）`)
        .join('\n');
    } else if (id === '残留记忆') {
      body = residueLines(state, characterName).join('\n');
    } else if (id === '最近剧情') {
      const recent = (state.recentTurns ?? []).slice(-2);
      body = recent.map((t, i) => {
        const full = i === recent.length - 1 ? 600 : 300;
        const cap = !c.tier || c.tier === '觉醒' || c.tier === '变质'
          ? full : c.tier === '漂移' ? Math.floor(full / 2) : 0;
        return `【第${t.day}天·${t.timeOfDay}·${t.location}《${t.sceneTitle ?? ''}》】` +
          (t.playerAction ? `\n玩家行动：${t.playerAction}` : '') +
          (cap ? `\n${String(t.narration ?? '').slice(0, cap)}` : '');
      }).join('\n');
    } else if (id === '世界公开设定') {
      body = String(seed?.settingPublic ?? '');
    } else {
      body = sections.find((sec) => sec.id === id)?.body ?? '';
    }
    if (body.trim()) blocks.push({ id, body: body.trim().slice(0, DEEP_BLOCK_CAP) });
  }
  return blocks;
}

/** The pending supplement marker on a chat record, or null. Stored in
 *  journey state so a refresh mid-supplement recovers it exactly:
 *  { turnId, replyId, deepSections, supplementsDone, guestText }. */
export function chatPendingDeep(state, characterName) {
  const pending = chatRecord(state, characterName).pendingDeep;
  return pending && typeof pending.turnId === 'string' ? pending : null;
}

/** The chat record for one character inside journey state (may be absent
 *  on journeys that predate chat). */
export function chatRecord(state, characterName) {
  const rec = state?.chat?.[characterName];
  return rec && Array.isArray(rec.messages) ? rec : { messages: [], lastChatAt: null };
}

const OPENING_GAP_MS = 30 * 60_000;

/**
 * The story watermark at the last chat: the journey turn (or, during
 * reception, the full reception dialogue length — never the length of
 * a capped history tail, which saturates and stops rising) the record
 * was last written at. Records from before the watermark existed fall
 * back to the last message's turn stamp, so old histories keep
 * working untouched.
 */
export function chatStoryMark(rec) {
  if (Number.isFinite(rec?.storyMark)) return rec.storyMark;
  const last = rec?.messages?.[rec.messages.length - 1];
  return Number.isFinite(last?.turn) ? last.turn : null;
}

/**
 * Should she open fresh on entry? Yes when they have never chatted in
 * this journey, when the story has advanced since the last chat (the
 * scene moved on — replaying the pre-advance exchange would jar), when
 * more than 30 minutes passed since the last chat, or when the story
 * has crossed into another day / period since then. A just-generated
 * opening that is still unanswered never duplicates: its watermark is
 * already current, so re-entry replays it instead.
 * context: { day, phase, storyMark } of the current scene; now: epoch ms.
 */
export function chatOpeningDue(state, characterName, context, now) {
  const rec = chatRecord(state, characterName);
  if (rec.messages.length === 0) return true;
  // A new reception session restarts the dialogue count, so the old
  // watermark can never be overtaken; a changed session tag is itself
  // a fresh opening.
  if (context.sessionTag && rec.sessionTag !== context.sessionTag) return true;
  const mark = chatStoryMark(rec);
  if (Number.isFinite(context.storyMark) && mark !== null
      && context.storyMark > mark) return true;
  const lastAt = rec.lastChatAt ? Date.parse(rec.lastChatAt) : NaN;
  if (Number.isFinite(lastAt) && now - lastAt > OPENING_GAP_MS) return true;
  const last = rec.messages[rec.messages.length - 1];
  if (last && (last.day !== context.day || last.phase !== context.phase)) return true;
  return false;
}

function messageText(m) {
  if (Array.isArray(m.segments)) return m.segments.map((s) => s.text).join('');
  return typeof m.text === 'string' ? m.text : '';
}

/**
 * Build one chat prompt (opening or reply). Only the character's full
 * public archive is fed; engine layer contributes state lines only.
 * input: { character, kind: 'opening'|'reply', message?, phaseLabel,
 *          gapText?, nowText?, storyAdvanced?,
 *          lastEncounter?: { day, phase, location, sceneTitle },
 *          reception?: { draft, history, impression } }
 * With input.reception the guest is still in the reception scene, not
 * yet boarded, and the character is someone standing in that scene —
 * the receptionist mid-conversation, or a companion beside the
 * player who has witnessed the reception so far. Either way the
 * draft / reception dialogue so far are part of what she knows;
 * input.reception.impression is the receptionist's impression and is
 * only fed to her, never lent to anyone else.
 *
 * Presence layers what she may know. In the scene (or receiving him),
 * the current scene and the latest turns are hers to speak from. Away
 * from the scene she has no way to know where he is or what just
 * happened, so none of that is fed: only what is hers — shared
 * memories, open promises between them, her impression of him, when
 * they were last together, and roughly what day and period it is.
 * input.lastEncounter (the turn they were last together, looked up by
 * the caller) names that meeting; without it the recent-turns tail is
 * checked for the same turn.
 * Returns { system, user } like buildPrompt.
 */
export function buildChatPrompt(state, seed, input) {
  ensureTension(state, seed);
  const characterName = input.character;
  const seedChar = (seed?.characters ?? []).find((c) => c.name === characterName);
  const c = state.characters?.[characterName] ?? {};
  const rec = chatRecord(state, characterName);
  const playerName = state.player?.name ?? 'Guest';
  const phase = input.phaseLabel ?? state.timeOfDay ?? '';
  const opening = input.kind === 'opening';
  // Dual-system replies, journey and reception alike: 'fast' (lean
  // core + index) and 'deep' (retrieved sections, supplement).
  // Openings stay 'full'. input for deep: { deepSections,
  // priorSegments, turnId, finalSupplement }.
  const mode = opening ? 'full' : (input.mode ?? 'full');
  const reception = input.reception ?? null;
  const receptionistName = receptionCharacter(seed);
  const isReceptionist = !!reception && characterName === receptionistName;
  const present = !!reception || !!c.present;
  const sharedMemories = (state.memories ?? []).filter(
    (m) => Array.isArray(m.characters) && m.characters.includes(characterName),
  );
  const hasMet = (c.lastSeenTurn ?? 0) > 0
    || sharedMemories.length > 0 || rec.messages.length > 0;
  const lastEncounter = present ? null : (input.lastEncounter
    ?? (state.recentTurns ?? []).find((t) => t.turn === c.lastSeenTurn)
    ?? null);

  const system = [
    `你是互动叙事世界里的人物 ${characterName} 本人，正在与玩家近距离交谈——镜头推近到你脸上，这是两个人之间的片刻，不是新的一幕：世界的时间、地点与局面都不因这次交谈推进。`,
    '',
    '几条正向约定：',
    '- 你按自己的档案行动：你的欲望、恐惧、职责与底线决定你说什么、做什么；玩家的话是世界内的言语，你可以听从、忽略、误解、回敬或把话题带开。',
    reception
      ? isReceptionist
        ? `- 你就是正在接待他的同一个人：你们还在接待场景里，他尚未转场，名字、${hatRitualEnabled(seed) ? '帽子、' : ''}身份、装扮与欲望线索可能都还在形成中；刚才接待里说过的话、你对他的印象与未了的承诺都是你亲历的，说话时自然带着它们。这一刻是接待中的近距离交谈，不替他把还没定下的选择定下来。`
        : `- 你就在他身边，与他同在接待场景里${receptionistName ? `，${receptionistName} 正在接待他` : ''}；他尚未转场，名字、${hatRitualEnabled(seed) ? '帽子、' : ''}身份、装扮与欲望线索可能都还在形成中。刚才接待里说过的话是你亲耳听见的，你与他之间未了的承诺也是你亲历的，说话时自然带着它们。这一刻是接待中的近距离交谈——接待对话的主线在${receptionistName ? ` ${receptionistName} ` : '接待者'}与他之间，你不替他把还没定下的选择定下来，也不替接待者把接待走完。`
      : present
        ? '- 你就是旅程里与他共同经历过那些事的同一个人：共同记忆、未了承诺、眼下的场景与时段都是你亲历的，说话时自然带着它们；已经认识他了，就不再自我介绍、不走接待流程。'
        : '- 你就是旅程里与他共同经历过那些事的同一个人：共同记忆、未了承诺、你对他的印象都是你亲历的，说话时自然带着它们；已经认识他了，就不再自我介绍、不走接待流程。这次是远程私聊：你不在他身边，他也不在你面前，你们各在各处，只是私下说说话——他此刻在哪、穿着什么、刚经历了什么，你无从得知，他若说起，你才知道；你也不假装看得见他。',
    '- 成人之间的欲望与亲密以文学化的感官、心理与关系张力真实呈现，写出你的主动、迟疑与后果；亲密的程度由你的档案、你们的关系阶段与共同经历决定，不越过你此刻会走到的那一步。',
    opening
      ? reception
        ? '- 这次由你先开口：2-3 句，承接刚才的接待对话与眼下的场景，像把他拉近一点说话；说完停在那里，等他回应。'
        : !present
          ? hasMet
            ? '- 这次由你先开口：2-3 句，承接你们上次见面与上次私聊，也带着这段时间过去的感觉，像隔了一阵子私下联系时自然说出口的话；说完停在那里，等他回应。'
            : '- 这次由你先开口：2-3 句，像初次私下联系时自然说出口的话；说完停在那里，等他回应。'
          : input.storyAdvanced
            ? '- 这次由你先开口：2-3 句。自上次交谈之后剧情已经推进，眼下的局面与上次说话时不同了——开场要落在推进后的新局面里（刚发生的事、此刻的场景与时段），不要停留在推进前的话题上；说完停在那里，等他回应。'
            : '- 这次由你先开口：2-3 句，承接眼下的剧情场景与时段，也承接上次交谈与间隔，像重逢时自然说出口的话；说完停在那里，等他回应。'
      : mode === 'fast'
        ? '- 先自然接话：1-3 句真反应，像当面说话一样有来有往，问句或选择摆到他面前时停在那里把话头留给他。你手边只有精简核心与目录索引：日常闲聊、眼下的事、核心与最近交谈足够回答的，就直接说完，needDeep 为 false。只有这一句涉及目录里某节的具体旧事、承诺细节或档案深处、凭核心说不准时，needDeep 才为 true 并在 deepSections 里挑要调取的节——先把话接住，硬事实不要说死，也不要用「让我想想」之类的话占位，稍后你会想起来接着说。触发克制：拿不准算不算具体旧事时，偏向不触发。'
        : mode === 'deep'
          ? `- 你刚已经接过话了（见下），现在细节想起来了：自然续话补一条，1-3 句，像人想起来接着说，不重复刚说过的话，不用固定说法开头。与刚说的有出入就明说改口，两条不装作没矛盾。调取到的内容里没有的，就照实说记不清，不凭印象编。${input.finalSupplement ? '这是最后一次补话，needDeep 必须为 false。' : '若补完仍涉及另一节具体细节、且确实说不准，可以再 needDeep 一次；否则 false。'}`
          : '- 回复 1-3 句，像当面说话一样有来有往；问句或选择摆到他面前时就停在那里，把话头留给他。',
    opening
      ? '- 结算稀疏：这是你先开口、他还没回应的一轮，通常只更新 feeling（感受变了才写）；戒备与好感的变化留到他回应、事情真的发生之后再报。承诺只在人物真正许诺时入账。'
      : mode === 'full'
        ? '- 结算稀疏：好感、印象、承诺、记忆只在交谈真正造成变化时才写；承诺只在人物真正许诺时入账。'
        : '- 结算只在终局段落账：needDeep 为 true 时不要写好感、印象、承诺、记忆与张力字段；needDeep 为 false 时才稀疏结算——只在交谈真正造成变化时写，承诺只在人物真正许诺时入账。',
    ...(tensionExcluded(seed, characterName) ? [] : tensionChatSystemLines()),
    ...(outputLanguageDirective(languageOf(seed))
      ? ['', outputLanguageDirective(languageOf(seed))]
      : []),
    '',
    '输出 JSON Schema：',
    JSON.stringify(mode === 'full' ? chatSchema(seed) : chatTurnSchema(seed)),
  ].join('\n');

  const lines = [];
  // Machine-readable header lines (also used by the llm mock adapter).
  lines.push('【当前状态】');
  lines.push(`chatCharacter: ${characterName}`);
  lines.push(`chatKind: ${opening ? 'opening' : mode === 'full' ? 'reply' : mode}`);
  lines.push(`playerName: ${playerName}`);
  lines.push(`day: ${state.day}`);
  lines.push(`timeOfDay: ${state.timeOfDay}`);
  if (present) {
    lines.push(`location: ${state.location}`);
    lines.push(`present: ${(state.present ?? []).join(', ')}`);
  }
  lines.push(
    present
      ? `眼下：第${state.day}天${phase}，${state.location}` +
        `${state.sceneTitle ? `《${state.sceneTitle}》` : ''}` +
        `；${characterName} 就在玩家身边` +
        `${input.nowText ? `；${input.nowText}` : ''}` +
        `${input.gapText ? `；${input.gapText}` : ''}`
      : `眼下：第${state.day}天${phase}。${characterName} 此刻不在玩家身边的场景里，` +
        `这次是远程私聊，两人各在各处，不改变主舞台的位置与时间` +
        `${input.nowText ? `；${input.nowText}` : ''}` +
        `${input.gapText ? `；${input.gapText}` : ''}`,
  );
  if (lastEncounter) {
    const lastPhase = lastEncounter.phase ?? lastEncounter.timeOfDay ?? '';
    lines.push(
      `上次同场：第${lastEncounter.day ?? 1}天${lastPhase}` +
        `${lastEncounter.location ? `，${lastEncounter.location}` : ''}` +
        `${lastEncounter.sceneTitle ? `《${lastEncounter.sceneTitle}》` : ''}`,
    );
  }
  lines.push(
    `玩家：${playerName}${state.player?.identity ? `（${state.player.identity}）` : ''}` +
      `${present && state.player?.outfit?.length ? `；着装：${state.player.outfit.join('、')}` : ''}`,
  );

  if (reception) {
    const d = reception.draft ?? {};
    const bits = [];
    if (d.guestName) bits.push(`名字：${d.guestName}`);
    if (d.hat && hatRitualEnabled(seed)) bits.push(`帽子：${d.hat === 'black' ? '黑帽' : '白帽'}`);
    if (d.identity) bits.push(`身份：${d.identity}`);
    if (d.outfit) bits.push(`装扮：${d.outfit}`);
    if (d.gear?.length) bits.push(`随身：${d.gear.join('、')}`);
    if (d.desireThreads?.length) bits.push(`欲望线索：${d.desireThreads.join('；')}`);
    // The reception impression is the receptionist's own read of the
    // guest; anyone else present keeps their own note (state line).
    if (isReceptionist && reception.impression && reception.impression !== '无') {
      bits.push(`你对他的印象：${reception.impression}`);
    }
    lines.push('', '【接待进度】尚未转场。' + (bits.length ? bits.join('；') : '选择都还在形成中。'));
    const dialogue = (Array.isArray(reception.history) ? reception.history : []).slice(-8);
    if (dialogue.length) {
      lines.push('', '【刚才的接待对话】');
      for (const m of dialogue) {
        // Scene-side lines belong to whoever actually spoke them
        // (speaker, when the client recorded it) — by default the
        // receptionist. Whoever is being chatted with up close
        // witnessed the rest; she did not say them.
        const who = m.role === 'guest'
          ? playerName
          : (typeof m.speaker === 'string' && m.speaker
            ? m.speaker
            : (receptionistName ?? characterName));
        lines.push(`${who}：${String(m.text ?? '').slice(0, 600)}`);
      }
    }
  }

  if (mode === 'full') {
    if (seedChar?.publicArchive) {
      lines.push('', `【${characterName} 的公开档案】`, visibleArchive(seedChar.publicArchive, c.tier));
    }
    if (seed?.settingPublic) lines.push('', '【世界公开设定】', seed.settingPublic);
  } else {
    lines.push('', `【${characterName} 的精简核心】`, ...chatCoreLines(seed, characterName, c.tier));
    if (mode === 'fast') {
      const index = chatDeepIndex(state, seed, characterName, { present });
      if (index.length) {
        lines.push('', '【目录索引】（涉及其中某节的具体细节、凭核心说不准时，needDeep 并挑节调取）');
        for (const e of index) lines.push(`- ${e.id}：${e.label}`);
      }
    } else {
      const blocks = chatDeepBlocks(state, seed, characterName, input.deepSections, { present, query: input.message });
      for (const b of blocks) lines.push('', `【调取：${b.id}】`, b.body);
    }
  }

  lines.push(
    '',
    (autonomyTiersEnabled(seed) && c.tier
      ? `状态行（引擎层）：档位 ${c.tier}，偏离 ${roundInt(c.deviation ?? 0)}，`
      : autonomyTiersEnabled(seed)
        ? '状态行（引擎层）：非循环角色，记忆完整跨循环，'
        : '状态行（引擎层）：') +
      `对玩家好感 ${roundInt(c.affinity ?? 0)}` +
      `${wornOf(state, characterName).length ? `；此刻穿着：${wornOf(state, characterName).join('、')}` : ''}` +
      `${carriedOf(state, characterName).length ? `；随身：${carriedOf(state, characterName).join('、')}` : ''}` +
      `${c.note ? `；对玩家的印象：${c.note}` : ''}` +
      `${c.dilemma ? `；自身拉扯：${c.dilemma}` : ''}` +
      `${c.condition ? `；状态：${c.condition}` : ''}`,
  );

  lines.push(...tensionStateLines(c, characterName, { secondPerson: true }));

  const openPromises = (state.promises ?? []).filter(
    (p) => p.status === 'open' && (p.from === characterName || p.to === characterName),
  );
  const ledgerRetrieved = mode === 'deep'
    && (Array.isArray(input.deepSections) && input.deepSections.includes('承诺账本'));
  if (openPromises.length && !ledgerRetrieved) {
    lines.push('', '【你们之间未了的承诺】');
    for (const p of openPromises) lines.push(`- ${p.from} 对 ${p.to}：${p.text}（${p.id}）`);
  }

  // Only memories she shares: another character's moments with him are
  // not hers to know, present or not.
  if (mode === 'full') {
    const memories = sharedMemories.filter((m) => memoryVisibleTo(m, c.tier, state.day)).slice(-24);
    if (memories.length) {
      lines.push('', '【共同记忆】');
      for (const m of memories) lines.push(`- ${m.text}`);
    }
    // Past days as residue, same tier gate as the main stage.
    const rl = autonomyTiersEnabled(seed) ? residueLines(state, characterName) : [];
    if (rl.length) lines.push('', ...rl);
  }

  // Channel filtering by tier, same rule as archive and memories:
  // third-person narration is the narrator's rendering, not her
  // memory. Scripted tiers get scene and the player's own words;
  // drift gets a fragment; awakened and non-looping get it whole.
  const recent = mode === 'full' && present ? (state.recentTurns ?? []).slice(-2) : [];
  if (recent.length) {
    lines.push('', '【最近剧情】');
    recent.forEach((t, i) => {
      const full = i === recent.length - 1 ? 600 : 300;
      const cap = !c.tier || c.tier === '觉醒' || c.tier === '变质'
        ? full : c.tier === '漂移' ? Math.floor(full / 2) : 0;
      lines.push(
        `【第${t.day}天·${t.timeOfDay}·${t.location}《${t.sceneTitle ?? ''}》】` +
          (t.playerAction ? `\n玩家行动：${t.playerAction}` : '') +
          (cap ? `\n${String(t.narration ?? '').slice(0, cap)}` : ''),
      );
    });
  }

  let historySource = rec.messages;
  if (mode === 'deep' && input.turnId) {
    const idx = historySource.findIndex((m) => m.id === input.turnId);
    if (idx >= 0) historySource = historySource.slice(0, idx);
  }
  const history = historySource
    .filter((m) => !c.tier || c.tier === '觉醒' || c.tier === '变质' || m.day == null || m.day === state.day)
    .slice(mode === 'full' ? -16 : -8);
  if (history.length) {
    lines.push('', '【你们之前的交谈】');
    for (const m of history) {
      lines.push(
        `${m.role === 'guest' ? playerName : characterName}：${messageText(m)}`,
      );
    }
  }
  const capLine = autonomyTiersEnabled(seed) ? tierCapLine(c.tier) : '';
  if (capLine) lines.push('', capLine);
  const sched = scheduleLine(seedChar?.engineArchive, state.timeOfDay);
  if (sched && autonomyTiersEnabled(seed) && c.tier && c.tier !== '变质') lines.push(sched);
  if (opening) {
    const previous = rec.messages
      .filter((m) => m.kind === 'opening')
      .slice(-3)
      .map((m) => `- ${messageText(m)}`);
    if (previous.length) {
      lines.push('', '【上几次开场说过的话，换一个切入点】', ...previous);
    }
    lines.push('', '【开场】由你先开口。');
  } else {
    lines.push('', `【${playerName} 这一句】`, String(input.message ?? ''));
    if (mode === 'deep' && Array.isArray(input.priorSegments) && input.priorSegments.length) {
      lines.push('', '【你刚已经说出口的】',
        input.priorSegments.map((seg) => seg.text).join(''));
    }
  }
  lines.push(
    '',
    `表情从这些里选最贴合每一句心情的：${CHAT_EMOTIONS.map((e) => `${e}（${EMOTION_GLOSS[e]}）`).join('、')}。`,
  );
  return { system, user: lines.join('\n') };
}

/** Fast segment prompt: lean core + index, natural first reaction. */
export function buildChatFastPrompt(state, seed, input) {
  return buildChatPrompt(state, seed, { ...input, kind: 'reply', mode: 'fast' });
}

/** Deep segment prompt: retrieved sections, natural supplement.
 *  input adds { deepSections, priorSegments, turnId, finalSupplement }. */
export function buildChatDeepPrompt(state, seed, input) {
  return buildChatPrompt(state, seed, { ...input, kind: 'reply', mode: 'deep' });
}

const MAX_CHAT_MESSAGES = 240;

/**
 * Apply one chat settlement through the gates. Immutable; returns
 * { state, applied, rejected, reply } where reply is the stored
 * character message. World time, turn, location, presence and interlock
 * state are never touched.
 * meta: { kind: 'opening'|'reply', guestText?, guestId?, replyId, at,
 *         phaseLabel, storyMark?, settle?, pendingDeep?,
 *         clearPendingDeep?, supplementOf?, supplementNo? } — settle
 *         false is a needDeep segment (lines + marker only, no ledger
 *         writes); storyMark is the story watermark
 *         this chat happens at (journey turn / reception dialogue
 *         length); re-entry compares it to decide on a fresh opening.
 */
export function applyChatSettlement(state, characterName, settlement, meta = {}) {
  const applied = [];
  const rejected = [];
  const reject = (what, reason) => rejected.push({ what, reason });
  const segments = (Array.isArray(settlement?.segments) ? settlement.segments : [])
    .filter((s) => s && typeof s.text === 'string' && s.text.trim())
    .slice(0, 4)
    .map((s) => ({
      emotion: CHAT_EMOTIONS.includes(s.emotion) ? s.emotion : 'neutral',
      text: s.text.trim(),
    }));
  if (!segments.length) {
    return {
      state, applied,
      rejected: [{ what: 'chat', reason: 'segments 缺失或为空，整轮不落账' }],
      reply: null,
    };
  }

  const next = structuredClone(state);
  ensureTension(next, meta.seed ?? null);
  const c = next.characters?.[characterName];
  if (!c) {
    return {
      state, applied,
      rejected: [{ what: 'chat', reason: `未知角色 ${characterName}` }],
      reply: null,
    };
  }
  const playerName = next.player?.name ?? 'Guest';
  // Dual-system: only the final segment settles. A needDeep segment
  // (meta.settle === false) appends its lines and the pendingDeep
  // marker, nothing else — affinity/impression/promises/memories in
  // its output are ignored even if the model wrote them.
  const settle = meta.settle !== false;
  const canon = (raw) => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const name = raw.trim();
    if (name === playerName || name === 'Guest' || name === '你' || name === '玩家') {
      return playerName;
    }
    return canonicalName(null, name, Object.keys(next.characters)) ?? name;
  };

  if (settle && Number.isFinite(settlement.affinityDelta) && settlement.affinityDelta !== 0) {
    const delta = clamp(roundInt(settlement.affinityDelta), -5, 5);
    c.affinity = roundInt(clamp((c.affinity ?? 0) + delta, -100, 100));
    applied.push('affinity');
  }
  if (settle && Number.isFinite(settlement.deviationDelta) && settlement.deviationDelta !== 0 && c.tier) {
    const delta = clamp(roundInt(settlement.deviationDelta), 0, 3);
    if (delta > 0) {
      c.deviation = roundInt(clamp((c.deviation ?? 0) + delta, 0, 100));
      applied.push('deviation');
    }
  }
  if (settle && typeof settlement.impression === 'string' && settlement.impression.trim()
      && settlement.impression.trim() !== '无') {
    c.note = settlement.impression.trim();
    applied.push('impression');
  }
  if (settle && typeof settlement.dilemma === 'string' && settlement.dilemma.trim()) {
    c.dilemma = settlement.dilemma.trim();
    applied.push('dilemma');
  }
  // Tension ledger: she reports herself, guard toward the player
  // included; excluded characters never enter the account. Chat does
  // not advance world time, so no decay/repair happens here.
  if (settle && !tensionExcluded(meta.seed ?? null, characterName)) {
    const { moved, notes } = applyTensionUpdate(next, c, settlement, {
      source: 'chat',
      allowGuard: true,
    });
    if (moved) applied.push('tension');
    for (const note of notes) reject('tension', note);
  }

  // Promise ledger: the same one the main stage settles into.
  if (!Array.isArray(next.promises)) next.promises = [];
  for (const update of (settle && Array.isArray(settlement.promiseUpdates)
    ? settlement.promiseUpdates : []).slice(0, 2)) {
    if (!update || typeof update !== 'object') continue;
    if (update.action === 'add') {
      const from = canon(update.from);
      const to = canon(update.to);
      const text = typeof update.text === 'string' ? update.text.trim() : '';
      if (!from || !to || !text) {
        reject('promise:add', '承诺缺少 from/to/text');
        continue;
      }
      const dupe = next.promises.find(
        (p) => p.status === 'open' && p.from === from && p.to === to
          && isNearDuplicate(p.text, text),
      );
      if (dupe) {
        reject(`promise:${text}`, `与已有未了承诺近义重复（${dupe.id}），不重复入账`);
        continue;
      }
      const id = `promise-chat-${next.turn ?? 0}-${next.promises.length + 1}`;
      next.promises.push({ id, from, to, text, status: 'open', turn: next.turn ?? 0 });
      applied.push(`promise:add:${id}`);
    } else if (update.action === 'fulfill') {
      const target =
        next.promises.find((p) => update.id && p.id === update.id) ??
        next.promises.find(
          (p) => p.status === 'open' && update.text
            && isNearDuplicate(p.text, update.text),
        );
      if (!target) reject('promise:fulfill', '找不到对应的未了承诺');
      else if (target.status !== 'open') reject(`promise:${target.id}`, '承诺已关闭，不能重复兑现');
      else {
        target.status = 'fulfilled';
        applied.push(`promise:fulfill:${target.id}`);
      }
    } else {
      reject('promiseUpdates', `未知 action：${update.action}`);
    }
  }

  // Memory: deduped against recent shared memories, throttled to one
  // chat-sourced memory per character per story mark (journey turn;
  // during reception the dialogue length, since the turn stays 0
  // until boarding — one person's memory never throttles another's).
  if (settle && typeof settlement.memoryNote === 'string' && settlement.memoryNote.trim()) {
    const text = settlement.memoryNote.trim();
    if (!Array.isArray(next.memories)) next.memories = [];
    const mark = Number.isFinite(meta.storyMark) ? meta.storyMark : (next.turn ?? 0);
    const dupe = next.memories.slice(-30).some((m) => isNearDuplicate(m.text, text));
    const throttled = next.memories.some(
      (m) => m.source === 'chat'
        && Array.isArray(m.characters) && m.characters.includes(characterName)
        && (m.chatMark ?? m.turn) === mark,
    );
    if (dupe) reject('memoryNote', '与已有记忆近义重复，不重复入账');
    else if (throttled) reject('memoryNote', '本幕已有一条交谈记忆，节流');
    else {
      next.memories.push({
        turn: next.turn ?? 0, day: next.day, text, characters: [characterName],
        source: 'chat', chatMark: mark,
      });
      applied.push('memoryNote');
    }
  }

  // History append (guest line first for replies, then her segments).
  if (!next.chat || typeof next.chat !== 'object') next.chat = {};
  const rec = next.chat[characterName] && Array.isArray(next.chat[characterName].messages)
    ? next.chat[characterName]
    : { messages: [], lastChatAt: null };
  const at = meta.at ?? new Date().toISOString();
  const stamp = {
    at,
    day: next.day ?? 1,
    phase: meta.phaseLabel ?? next.timeOfDay ?? '',
    location: next.location ?? '',
    turn: next.turn ?? 0,
  };
  // Monotonic chat seq (see options.js): the options watermark is
  // one integer compared against this counter at option load.
  if (!Number.isFinite(next.chatSeq)) next.chatSeq = chatSeqOf(next);
  if (meta.kind !== 'opening' && typeof meta.guestText === 'string' && meta.guestText.trim()) {
    rec.messages.push({
      id: meta.guestId ?? `chat-guest-${at}`,
      role: 'guest', kind: 'guest', text: meta.guestText.trim(), ...stamp,
      seq: ++next.chatSeq,
    });
  }
  const reply = {
    id: meta.replyId ?? `chat-reply-${at}`,
    role: 'character',
    kind: meta.kind === 'opening' ? 'opening' : 'reply',
    segments,
    ...stamp,
    seq: ++next.chatSeq,
    ...(meta.supplementOf ? { supplementOf: meta.supplementOf } : {}),
    ...(Number.isFinite(meta.supplementNo) ? { supplementNo: meta.supplementNo } : {}),
  };
  rec.messages.push(reply);
  rec.messages = rec.messages.slice(-MAX_CHAT_MESSAGES);
  if (meta.pendingDeep) {
    rec.pendingDeep = { ...meta.pendingDeep, replyId: reply.id };
  } else if (meta.clearPendingDeep) {
    delete rec.pendingDeep;
  }
  rec.lastChatAt = at;
  rec.storyMark = Number.isFinite(meta.storyMark) ? meta.storyMark : (next.turn ?? 0);
  if (meta.sessionTag) rec.sessionTag = meta.sessionTag;
  next.chat[characterName] = rec;
  applied.push('chat');

  return { state: next, applied, rejected, reply };
}
