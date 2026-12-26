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

export const CHAT_EMOTIONS = [
  'neutral', 'happy', 'laugh', 'shy', 'surprised',
  'sad', 'angry', 'thinking', 'troubled', 'sleepy',
];

const EMOTION_GLOSS = {
  neutral: '平静', happy: '愉悦', laugh: '笑出声', shy: '含蓄、羞意',
  surprised: '惊讶', sad: '低落', angry: '冷下来、不悦', thinking: '思量',
  troubled: '为难、停顿', sleepy: '倦意',
};

export const CHAT_SCHEMA = {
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
      description: '好感变化，稀疏结算：多数轮次省略或 0，真正打动/刺伤角色时才给小数值。',
    },
    deviationDelta: {
      type: 'number',
      description: '偏离变化，极稀疏：只有触及角色自身处境与记忆的交谈才给。',
    },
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
  },
};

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
 * May this character be chatted with right now? A real archive
 * character, not pack-excluded, not the player, and met — except in
 * reception, where the receptionist is by definition in front of the
 * guest (and only she is). Affinity never gates: a hostile character
 * can be talked to, and her hostility is hers to play.
 */
export function chatEligible(seed, state, characterName, options = {}) {
  if (!characterName || isChatExcluded(seed, characterName)) return false;
  if (!(seed?.characters ?? []).some((c) => c.name === characterName)) return false;
  if (characterName === seed?.pack?.playerCharacter) return false;
  if (state?.player?.name && characterName === state.player.name) return false;
  if (options.reception) {
    return characterName === (seed?.pack?.reception?.character ?? characterName);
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
 * yet boarded: she is the same receptionist mid-conversation, and the
 * draft / reception dialogue so far are part of what she knows.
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
  const characterName = input.character;
  const seedChar = (seed?.characters ?? []).find((c) => c.name === characterName);
  const c = state.characters?.[characterName] ?? {};
  const rec = chatRecord(state, characterName);
  const playerName = state.player?.name ?? 'Guest';
  const phase = input.phaseLabel ?? state.timeOfDay ?? '';
  const opening = input.kind === 'opening';
  const reception = input.reception ?? null;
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
      ? '- 你就是正在接待他的同一个人：你们还在接待场景里，他尚未登车，名字、帽子、身份、装扮与欲望线索可能都还在形成中；刚才接待里说过的话、你对他的印象与未了的承诺都是你亲历的，说话时自然带着它们。这一刻是接待中的近距离交谈，不替他把还没定下的选择定下来。'
      : present
        ? '- 你就是旅程里与他共同经历过那些事的同一个人：共同记忆、未了承诺、眼下的场景与时段都是你亲历的，说话时自然带着它们；已经认识他了，就不再自我介绍、不走迎宾流程。'
        : '- 你就是旅程里与他共同经历过那些事的同一个人：共同记忆、未了承诺、你对他的印象都是你亲历的，说话时自然带着它们；已经认识他了，就不再自我介绍、不走迎宾流程。这次是远程私聊：你不在他身边，他也不在你面前，你们各在各处，只是私下说说话——他此刻在哪、穿着什么、刚经历了什么，你无从得知，他若说起，你才知道；你也不假装看得见他。',
    '- 成人之间的欲望与亲密是这个世界主题的一部分，以文学化的感官、心理与关系张力真实呈现，写出你的主动、迟疑与后果。',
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
      : '- 回复 1-3 句，像当面说话一样有来有往；问句或选择摆到他面前时就停在那里，把话头留给他。',
    '- 结算稀疏：好感、印象、承诺、记忆只在交谈真正造成变化时才写；承诺只在人物真正许诺时入账。',
    ...(outputLanguageDirective(languageOf(seed))
      ? ['', outputLanguageDirective(languageOf(seed))]
      : []),
    '',
    '输出 JSON Schema：',
    JSON.stringify(CHAT_SCHEMA),
  ].join('\n');

  const lines = [];
  // Machine-readable header lines (also used by the llm mock adapter).
  lines.push('【当前状态】');
  lines.push(`chatCharacter: ${characterName}`);
  lines.push(`chatKind: ${opening ? 'opening' : 'reply'}`);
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
    if (d.hat) bits.push(`帽子：${d.hat === 'black' ? '黑帽' : '白帽'}`);
    if (d.identity) bits.push(`身份：${d.identity}`);
    if (d.outfit) bits.push(`装扮：${d.outfit}`);
    if (d.gear?.length) bits.push(`随身：${d.gear.join('、')}`);
    if (d.desireThreads?.length) bits.push(`欲望线索：${d.desireThreads.join('；')}`);
    if (reception.impression && reception.impression !== '无') {
      bits.push(`你对他的印象：${reception.impression}`);
    }
    lines.push('', '【接待进度】尚未登车。' + (bits.length ? bits.join('；') : '选择都还在形成中。'));
    const dialogue = (Array.isArray(reception.history) ? reception.history : []).slice(-8);
    if (dialogue.length) {
      lines.push('', '【刚才的接待对话】');
      for (const m of dialogue) {
        lines.push(`${m.role === 'guest' ? playerName : characterName}：${String(m.text ?? '').slice(0, 600)}`);
      }
    }
  }

  if (seedChar?.publicArchive) {
    lines.push('', `【${characterName} 的公开档案】`, visibleArchive(seedChar.publicArchive, c.tier));
  }
  if (seed?.settingPublic) lines.push('', '【世界公开设定】', seed.settingPublic);

  lines.push(
    '',
    (c.tier
      ? `状态行（引擎层）：档位 ${c.tier}，偏离 ${roundInt(c.deviation ?? 0)}，压力 ${c.pressure}，防御 ${c.defense}，`
      : '状态行（引擎层）：非循环角色，记忆完整跨循环，') +
      `对玩家好感 ${roundInt(c.affinity ?? 0)}` +
      `${wornOf(state, characterName).length ? `；此刻穿着：${wornOf(state, characterName).join('、')}` : ''}` +
      `${carriedOf(state, characterName).length ? `；随身：${carriedOf(state, characterName).join('、')}` : ''}` +
      `${c.note ? `；对玩家的印象：${c.note}` : ''}` +
      `${c.dilemma ? `；自身拉扯：${c.dilemma}` : ''}` +
      `${c.condition ? `；状态：${c.condition}` : ''}`,
  );

  const openPromises = (state.promises ?? []).filter(
    (p) => p.status === 'open' && (p.from === characterName || p.to === characterName),
  );
  if (openPromises.length) {
    lines.push('', '【你们之间未了的承诺】');
    for (const p of openPromises) lines.push(`- ${p.from} 对 ${p.to}：${p.text}（${p.id}）`);
  }

  // Only memories she shares: another character's moments with him are
  // not hers to know, present or not.
  const memories = sharedMemories.filter((m) => memoryVisibleTo(m, c.tier, state.day)).slice(-24);
  if (memories.length) {
    lines.push('', '【共同记忆】');
    for (const m of memories) lines.push(`- ${m.text}`);
  }
  // Past days as residue, same tier gate as the main stage.
  const rl = residueLines(state, characterName);
  if (rl.length) lines.push('', ...rl);

  // Channel filtering by tier, same rule as archive and memories:
  // third-person narration is the narrator's rendering, not her
  // memory. Scripted tiers get scene and the player's own words;
  // drift gets a fragment; awakened and non-looping get it whole.
  const recent = present ? (state.recentTurns ?? []).slice(-2) : [];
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

  const history = rec.messages
    .filter((m) => !c.tier || c.tier === '觉醒' || c.tier === '变质' || m.day == null || m.day === state.day)
    .slice(-16);
  if (history.length) {
    lines.push('', '【你们之前的交谈】');
    for (const m of history) {
      lines.push(
        `${m.role === 'guest' ? playerName : characterName}：${messageText(m)}`,
      );
    }
  }
  const capLine = tierCapLine(c.tier);
  if (capLine) lines.push('', capLine);
  const sched = scheduleLine(seedChar?.engineArchive, state.timeOfDay);
  if (sched && c.tier && c.tier !== '变质') lines.push(sched);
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
  }
  lines.push(
    '',
    `表情从这些里选最贴合每一句心情的：${CHAT_EMOTIONS.map((e) => `${e}（${EMOTION_GLOSS[e]}）`).join('、')}。`,
  );
  return { system, user: lines.join('\n') };
}

const MAX_CHAT_MESSAGES = 240;

/**
 * Apply one chat settlement through the gates. Immutable; returns
 * { state, applied, rejected, reply } where reply is the stored
 * character message. World time, turn, location, presence and interlock
 * state are never touched.
 * meta: { kind: 'opening'|'reply', guestText?, guestId?, replyId, at,
 *         phaseLabel, storyMark? } — storyMark is the story watermark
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
  const c = next.characters?.[characterName];
  if (!c) {
    return {
      state, applied,
      rejected: [{ what: 'chat', reason: `未知角色 ${characterName}` }],
      reply: null,
    };
  }
  const playerName = next.player?.name ?? 'Guest';
  const canon = (raw) => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const name = raw.trim();
    if (name === playerName || name === 'Guest' || name === '你' || name === '玩家') {
      return playerName;
    }
    return canonicalName(null, name, Object.keys(next.characters)) ?? name;
  };

  if (Number.isFinite(settlement.affinityDelta) && settlement.affinityDelta !== 0) {
    const delta = clamp(roundInt(settlement.affinityDelta), -5, 5);
    c.affinity = roundInt(clamp((c.affinity ?? 0) + delta, -100, 100));
    applied.push('affinity');
  }
  if (Number.isFinite(settlement.deviationDelta) && settlement.deviationDelta !== 0 && c.tier) {
    const delta = clamp(roundInt(settlement.deviationDelta), 0, 3);
    if (delta > 0) {
      c.deviation = roundInt(clamp((c.deviation ?? 0) + delta, 0, 100));
      applied.push('deviation');
    }
  }
  if (typeof settlement.impression === 'string' && settlement.impression.trim()
      && settlement.impression.trim() !== '无') {
    c.note = settlement.impression.trim();
    applied.push('impression');
  }
  if (typeof settlement.dilemma === 'string' && settlement.dilemma.trim()) {
    c.dilemma = settlement.dilemma.trim();
    applied.push('dilemma');
  }

  // Promise ledger: the same one the main stage settles into.
  if (!Array.isArray(next.promises)) next.promises = [];
  for (const update of (Array.isArray(settlement.promiseUpdates)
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
  // chat-sourced memory per story turn.
  if (typeof settlement.memoryNote === 'string' && settlement.memoryNote.trim()) {
    const text = settlement.memoryNote.trim();
    if (!Array.isArray(next.memories)) next.memories = [];
    const dupe = next.memories.slice(-30).some((m) => isNearDuplicate(m.text, text));
    const throttled = next.memories.some(
      (m) => m.source === 'chat' && m.turn === (next.turn ?? 0),
    );
    if (dupe) reject('memoryNote', '与已有记忆近义重复，不重复入账');
    else if (throttled) reject('memoryNote', '本幕已有一条交谈记忆，节流');
    else {
      next.memories.push({
        turn: next.turn ?? 0, day: next.day, text, characters: [characterName], source: 'chat',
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
  if (meta.kind !== 'opening' && typeof meta.guestText === 'string' && meta.guestText.trim()) {
    rec.messages.push({
      id: meta.guestId ?? `chat-guest-${at}`,
      role: 'guest', kind: 'guest', text: meta.guestText.trim(), ...stamp,
    });
  }
  const reply = {
    id: meta.replyId ?? `chat-reply-${at}`,
    role: 'character',
    kind: meta.kind === 'opening' ? 'opening' : 'reply',
    segments,
    ...stamp,
  };
  rec.messages.push(reply);
  rec.messages = rec.messages.slice(-MAX_CHAT_MESSAGES);
  rec.lastChatAt = at;
  rec.storyMark = Number.isFinite(meta.storyMark) ? meta.storyMark : (next.turn ?? 0);
  if (meta.sessionTag) rec.sessionTag = meta.sessionTag;
  next.chat[characterName] = rec;
  applied.push('chat');

  return { state: next, applied, rejected, reply };
}
