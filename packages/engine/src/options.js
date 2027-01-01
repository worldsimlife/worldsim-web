// Suggested options carry a chat watermark. Options are written at
// scene settlement, but close-up chat keeps moving the relationship
// afterwards — promises made, moods changed — so options written
// before that chat read as if it never happened. The watermark is
// one integer: the chat sequence number the options already cover.
// Every chat message is stamped with a monotonic seq from a counter
// in state (chatSeq), so checking at option load is an integer
// comparison — no timestamps, no extra queries. The counter only
// ever rises within a journey (history trimming never lowers it),
// and fork snapshots carry counter and watermark together, so a
// forked timeline compares against its own past. Regeneration
// writes options only: world time, scene and ledgers do not move.

import { fallbackOptions } from './constants.js';
import { languageOf, outputLanguageDirective } from './language.js';

export const OPTIONS_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'WorldSimOptions',
  type: 'object',
  required: ['options'],
  properties: {
    options: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: { type: 'string', minLength: 1 },
      description: '界面层的 3 条建议行动，形态不同，与台词无关；接住刚发生的交谈。',
    },
  },
};

function messagesOf(state, name) {
  const messages = state?.chat?.[name]?.messages;
  return Array.isArray(messages) ? messages : [];
}

/** Highest chat seq in state. Journeys from before seq stamps derive
 *  it as the total message count, so the next stamped message
 *  continues above every legacy one. */
export function chatSeqOf(state) {
  if (Number.isFinite(state?.chatSeq)) return state.chatSeq;
  let total = 0;
  for (const name of Object.keys(state?.chat ?? {})) {
    total += messagesOf(state, name).length;
  }
  return total;
}

/**
 * The seq the current options were written against, or null for a
 * journey from before the watermark existed. Legacy freshness is
 * derived from turn stamps instead: chat stamped before the current
 * turn was already echoed into the settlement that wrote these
 * options; chat stamped at the current turn happened after it.
 */
export function optionsChatSeq(state) {
  return Number.isFinite(state?.optionsChatSeq) ? state.optionsChatSeq : null;
}

function messageText(m) {
  if (Array.isArray(m?.segments)) return m.segments.map((s) => s.text).join('');
  return typeof m?.text === 'string' ? m.text : '';
}

/**
 * Chat past the watermark, per character: [{ character, messages:
 * [{ role, text }] }]. Watermark omitted: derive from state (stored
 * seq, else the legacy turn rule). Watermark null: everything is
 * fresh (reception sessions from before the watermark). Integer:
 * messages stamped above it; legacy unstamped messages count as
 * covered. Empty array = options current, no regeneration.
 */
export function freshChatSince(state, watermark) {
  const mark = watermark === undefined ? optionsChatSeq(state) : watermark;
  const fresh = [];
  for (const name of Object.keys(state?.chat ?? {})) {
    const messages = messagesOf(state, name);
    if (!messages.length) continue;
    let tail;
    if (Number.isFinite(mark)) {
      tail = messages.filter((m) => (m.seq ?? 0) > mark);
    } else if (mark === null && watermark !== undefined) {
      tail = messages.slice(-16);
    } else {
      tail = messages.filter((m) => (m.turn ?? -1) >= (state?.turn ?? 0));
    }
    const rendered = tail
      .map((m) => ({ role: m.role, text: messageText(m) }))
      .filter((m) => m.text);
    if (rendered.length) fresh.push({ character: name, messages: rendered });
  }
  return fresh;
}

export function optionsStale(state) {
  return freshChatSince(state).length > 0;
}

/** Exactly 3 distinct options, padded from the language fallbacks. */
export function normalizeOptions(raw, seed) {
  const list = (Array.isArray(raw) ? raw : [])
    .filter((o) => typeof o === 'string' && o.trim())
    .map((o) => o.trim());
  const options = [...new Set(list)].slice(0, 3);
  for (const fallback of fallbackOptions(languageOf(seed))) {
    if (options.length >= 3) break;
    if (!options.includes(fallback)) options.push(fallback);
  }
  return options;
}

/**
 * Prompt for regenerating options after fresh chat. Input:
 * { narration, fresh, currentOptions, reception? } — reception mode
 * passes { history, draft, impression } and the state is the
 * reception-shaped one; the scene text is the last reception reply.
 * The fresh chat is fed in full (budget-guarded like the stage
 * echo), with open promises and impressions, so options can offer
 * honouring what was just said, putting it off, or taking a third
 * road — pressure stays distributed, no manufactured dilemma.
 */
export function buildOptionsPrompt(state, seed, input = {}) {
  const reception = input.reception ?? null;
  const fresh = input.fresh ?? freshChatSince(state);
  const playerName = state.player?.name ?? 'Guest';
  const system = [
    '你是互动叙事世界的界面选项作者。玩家刚与人物近距离交谈过，交谈已经改变了局面：请根据眼下这一幕与刚说过的话，重新给出界面层的 3 条建议行动。只写选项，不推进时间、不改场景、不替任何人物做决定。',
    '',
    '几条正向约定：',
    '- 选项接住交谈里刚发生的事：刚许下的承诺、刚说开或没说开的话、刚变了的气氛，都在选项里有回响——兑现、拖延、回避、追问、转身去做别的事，都是真实的可能。',
    '- 3 条形态不同（观察、交谈、移动、等待、亲近、离开按情境取），压力分布在所有角色身上；玩家只在他自己的位置自然产生两难时才面对两难，观察、交谈、移动、等待、沉默始终在列。',
    '- 选项是玩家可以做的事，一句一个动作；台词与选项无关，不把问题写进选项里。仍贴切的旧选项可以保留，过时的换掉。',
    ...(outputLanguageDirective(languageOf(seed))
      ? ['', outputLanguageDirective(languageOf(seed))]
      : []),
    '',
    '输出 JSON Schema：',
    JSON.stringify(OPTIONS_SCHEMA),
  ].join('\n');

  const lines = ['【当前状态】'];
  // Machine-readable header lines (also used by the llm mock adapter).
  lines.push(`optionsKind: ${reception ? 'reception' : 'journey'}`);
  lines.push(`playerName: ${playerName}`);
  lines.push(`day: ${state.day ?? 1}`);
  lines.push(`timeOfDay: ${state.timeOfDay ?? ''}`);
  lines.push(`location: ${state.location ?? ''}`);
  lines.push(`present: ${(state.present ?? []).join(', ')}`);
  lines.push(
    `眼下：第${state.day ?? 1}天${state.timeOfDay ?? ''}，${state.location ?? ''}` +
      `${state.sceneTitle ? `《${state.sceneTitle}》` : ''}` +
      `${(state.present ?? []).length ? `；在场：${state.present.join('、')}` : ''}`,
  );
  lines.push(`玩家：${playerName}${state.player?.identity ? `（${state.player.identity}）` : ''}`);

  if (reception) {
    const d = reception.draft ?? {};
    const bits = [];
    if (d.guestName) bits.push(`名字：${d.guestName}`);
    if (d.identity) bits.push(`身份：${d.identity}`);
    if (d.outfit) bits.push(`装扮：${d.outfit}`);
    if (d.gear?.length) bits.push(`随身：${d.gear.join('、')}`);
    if (d.desireThreads?.length) bits.push(`欲望线索：${d.desireThreads.join('；')}`);
    if (reception.impression && reception.impression !== '无') {
      bits.push(`接待者对他的印象：${reception.impression}`);
    }
    lines.push('', '【接待进度】尚未转场。' + (bits.length ? bits.join('；') : '选择都还在形成中。'));
    const dialogue = (Array.isArray(reception.history) ? reception.history : []).slice(-8);
    if (dialogue.length) {
      lines.push('', '【刚才的接待对话】');
      const receptionist = seed?.pack?.reception?.character ?? '';
      for (const m of dialogue) {
        const who = m.role === 'guest'
          ? playerName
          : (typeof m.speaker === 'string' && m.speaker ? m.speaker : receptionist);
        lines.push(`${who}：${String(m.text ?? '').slice(0, 600)}`);
      }
    }
  } else if (input.narration) {
    lines.push('', '【当前一幕】', String(input.narration).slice(0, 1600));
  }

  for (const { character, messages } of fresh) {
    const rendered = [];
    let budget = 12_000;
    let dropped = 0;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const line = `${messages[i].role === 'guest' ? playerName : character}：${messages[i].text.slice(0, 600)}`;
      if (line.length > budget && rendered.length) {
        dropped = i + 1;
        break;
      }
      budget -= line.length;
      rendered.unshift(line);
    }
    lines.push('', `【与 ${character} 刚说过的话（选项写下之后）】`);
    if (dropped) lines.push(`（更早的 ${dropped} 句略去）`);
    lines.push(...rendered);
    const c = state.characters?.[character];
    if (c?.note) lines.push(`${character} 此刻对玩家的印象：${c.note}`);
  }

  const openPromises = (state.promises ?? []).filter((p) => p.status === 'open');
  if (openPromises.length) {
    lines.push('', '【未了承诺】');
    for (const p of openPromises) lines.push(`- ${p.from} 对 ${p.to}：${p.text}`);
  }

  const current = (input.currentOptions ?? state.options ?? [])
    .filter((o) => typeof o === 'string' && o.trim());
  if (current.length) {
    lines.push('', '【现在的选项（交谈之前写的）】', ...current.map((o) => `- ${o}`));
  }
  lines.push('', '【重写选项】给出 3 条。');
  return { system, user: lines.join('\n') };
}
