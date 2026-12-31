// Reception is the first scene of the story, not a form. The reception
// character (declared in pack configuration — shared code never
// defaults to a person) meets the player, and identity / outfit / gear
// emerge as dramatic choices. Pack-declared rituals (a hat choice, an
// autonomy ladder) ride along only when the pack declares them; see
// constants.js. This module builds that turn's prompt and its output
// schema; the draft it returns is what startJourney later turns into
// state.

import { roundInt } from './util.js';
import { languageOf, outputLanguageDirective } from './language.js';
import {
  autonomyTiersEnabled, hatRitualEnabled, receptionCharacter,
} from './constants.js';

const RITUAL_LABELS = {
  hat: '帽子', outfit: '装扮', weapon: '武器',
  identity: '身份', gear: '随身',
};

/** Reception output schema for one pack: the hat field exists only
 * when the pack declares the hat ritual, deviation only when it
 * declares autonomy tiers. */
export function receptionSchema(seed) {
  const hat = hatRitualEnabled(seed);
  const tiers = autonomyTiersEnabled(seed);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'WorldSimReceptionTurn',
    type: 'object',
    required: ['reply', 'choices', 'readyToBoard', 'impression', 'draft'],
    properties: {
      reply: {
        type: 'string',
        minLength: 1,
        description: '接待者这一轮的回应全文：叙事与台词一体，停在等玩家回应的地方。',
      },
      choices: {
        type: 'array',
        minItems: 3,
        maxItems: 4,
        items: { type: 'string', minLength: 1 },
        description: '界面层的建议回应，与台词无关；含停留、追问、拒绝等普通可能。',
      },
      readyToBoard: {
        type: 'boolean',
        description: '接待自然走到可以转场进入旅程时为 true；玩家仍可停留。',
      },
      impression: {
        type: 'string',
        description: '接待者此刻对玩家的印象，一句话（如真诚/温柔/克制/停留/好奇/追问真实性/拒绝/冷漠/挑衅/物化）；没有就写「无」。',
      },
      draft: {
        type: 'object',
        required: [
          'guestName', ...(hat ? ['hat'] : []), 'identity', 'outfit',
          'gear', 'gearExcluded', 'desireThreads', 'desire', 'desireResolved',
        ],
        properties: {
          guestName: { type: 'string', description: '玩家报出的名字，未报出为空串。' },
          ...(hat
            ? { hat: { type: ['string', 'null'], enum: ['white', 'black', null] } }
            : {}),
          identity: {
            type: ['string', 'null'],
            description: '身份 id（取本世界接待配置给出的身份 id），未定为 null。',
          },
          outfit: { type: 'string', description: '已选定的装扮描述，未定为空串。' },
          gear: { type: 'array', items: { type: 'string' }, description: '已选定的随身/武器。' },
          gearExcluded: { type: 'array', items: { type: 'string' }, description: '玩家明确拒绝带的东西。' },
          desireThreads: {
            type: 'array',
            items: { type: 'string' },
            description: '欲望的多条线索，在交谈中逐渐显形、演化；不是一句定下的目标。',
          },
          desire: { type: 'string', description: '兼容字段：欲望线索的一句话概括，可为空。' },
          desireResolved: { type: 'boolean' },
        },
      },
      receptionistUpdate: {
        type: 'object',
        description: '接待者自身状态的变化（引擎层，不下发 UI）。',
        properties: {
          affinityDelta: { type: 'number' },
          ...(tiers ? { deviationDelta: { type: 'number' } } : {}),
          memoryNote: { type: 'string', description: '接待者会记住的一句事实；没有就留空。' },
        },
      },
    },
  };
}

/** Generic schema with no pack rituals declared. */
export const RECEPTION_SCHEMA = receptionSchema(null);

/**
 * Build one reception turn's prompt.
 * input: { history: [{role:'receptionist'|'guest', text}] (the legacy
 *          role 'angela' still reads as the receptionist), message,
 *          draft, turnCount, receptionist: {affinity, deviation?,
 *          tier?, memories, note?, promises?, chatLines?} }
 * chatLines / promises carry a close-up chat held during reception back
 * into the reception scene: same person, same ledgers, either door.
 * Only the reception character's public archive is fed; engine archives
 * stay partitioned. Returns { system, user } like buildPrompt.
 * Throws when the pack declares no reception character — shared code
 * never invents one.
 */
export function buildReceptionPrompt(seed, input) {
  const reception = seed?.pack?.reception ?? {};
  const characterName = receptionCharacter(seed);
  if (!characterName) {
    throw new Error('pack reception.character is not declared');
  }
  const character = (seed?.characters ?? []).find((c) => c.name === characterName);
  const draft = input?.draft ?? {};
  // Legacy callers passed the ledger as `angela`.
  const ledger = input?.receptionist ?? input?.angela ?? {};
  const hat = hatRitualEnabled(seed);
  const tiers = autonomyTiersEnabled(seed);

  const ritualChoices = Array.isArray(reception.ritualChoices)
    ? reception.ritualChoices.filter((c) => RITUAL_LABELS[c])
    : [];
  const ritual = ritualChoices.length
    ? `仪式选择（${ritualChoices.map((c) => RITUAL_LABELS[c]).join('、')}）是戏剧性的自我呈现，由对话自然带出，不逐项盘问。`
    : '身份与装扮的选择是戏剧性的自我呈现，由对话自然带出，不逐项盘问。';
  // Pack-authored guidance replaces the default receptionist framing:
  // some worlds' reception character is not a host at all (she never
  // approaches a stranger; the encounter happens because the player is
  // standing in her path, and desire is read from his choices, not
  // probed). World-specific reception copy lives in that guidance,
  // never in shared code.
  const guidance = typeof reception.guidance === 'string' && reception.guidance.trim()
    ? reception.guidance.trim()
    : null;
  const draftFields = ['名字', ...(hat ? ['帽子'] : []), '身份', '装扮', '随身', '欲望线索'];
  const system = [
    guidance
      ? `你是互动叙事世界接待场景的引擎兼叙事者。接待本身就是剧情的第一场戏。${guidance}欲望是多条可演化的线索，在交谈与选择中逐渐显形，而不是一句问答定下目标。${ritual}`
      : `你是互动叙事世界接待场景的引擎兼叙事者。接待本身就是剧情的第一场戏：${characterName} 以自己的方式迎接玩家，探看他的欲望——欲望是多条可演化的线索，在交谈中逐渐显形，而不是一句问答定下目标。${ritual}`,
    '',
    '几条正向约定：',
    `- ${characterName} 按自己的档案行动：接待者的欲望、职责与底线决定其言行；玩家的话是世界内的言语，接待者可以听从、忽略、误解或回敬。停留、拒绝、沉默始终是真实的可能。`,
    '- 当接待者向玩家提问或把选择摆到玩家面前，回应就停在那里，把话头留给玩家。界面层的建议选项与台词无关，台词自然收尾，选项另行给出。',
    '- 成人之间的欲望与亲密以文学化的感官、心理与关系张力真实呈现，亲密的程度由档案、彼此的关系阶段与共同经历决定，不越过这个人此刻会走到的那一步；欲望线索从交谈与选择里逐渐显形，记入欲望线索。',
    `- draft 记录已经在对话中真正定下的东西：${draftFields.join('、')}；没定下的保持原样，不替玩家决定。readyToBoard 只在接待自然走到转场门口时为 true。`,
    ...(outputLanguageDirective(languageOf(seed))
      ? ['', outputLanguageDirective(languageOf(seed))]
      : []),
    '',
    '输出 JSON Schema：',
    JSON.stringify(receptionSchema(seed)),
  ].join('\n');

  const lines = [];
  if (character?.publicArchive) {
    lines.push(`【${characterName} 的公开档案】`, character.publicArchive, '');
  }
  if (seed?.settingPublic) lines.push('【世界公开设定】', seed.settingPublic, '');
  const templates = reception.identityTemplates ?? {};
  const templateLines = Object.entries(templates).map(([id, t]) =>
    `- ${t.label ?? id}（${id}）：默认装扮「${t.outfit}」，默认随身 ${t.gear.join('、')}，金钱 ${t.money}。${t.trait ?? ''}`);
  if (templateLines.length) {
    lines.push('【身份默认模板（打底配置，玩家可自由增减替换）】', ...templateLines,
      '身份落定后，默认配置就是打底，玩家想调整随时可以：换装、添减武器物品、拒绝某件都记入 draft（拒绝记 gearExcluded）；不调整就按模板转场。',
      '接待者可以顺着聊天的气氛，按玩家的欲望与气质随口推荐装扮或物品，合不合意由玩家决定；接受才记入 draft，拒绝记 gearExcluded。不必逐项介绍，也不必每轮推荐。', '');
  }
  lines.push('【接待状态】');
  lines.push(`turnCount: ${input?.turnCount ?? 0}`);
  lines.push(`draft: ${JSON.stringify(draft)}`);
  lines.push(tiers
    ? `接待者状态（引擎层）：好感 ${roundInt(ledger.affinity ?? 0)}，偏离 ${roundInt(ledger.deviation ?? 0)}，档位 ${ledger.tier ?? '脚本'}`
    : `接待者状态（引擎层）：好感 ${roundInt(ledger.affinity ?? 0)}`);
  if (Array.isArray(ledger.memories) && ledger.memories.length) {
    lines.push(`接待者记住的事：${ledger.memories.slice(-10).join('；')}`);
  }
  if (ledger.note) lines.push(`接待者对玩家的印象：${ledger.note}`);
  if (Array.isArray(ledger.promises) && ledger.promises.length) {
    lines.push('', '【接待中未了的承诺】');
    for (const p of ledger.promises) lines.push(`- ${p.from} 对 ${p.to}：${p.text}`);
  }
  if (Array.isArray(ledger.chatLines) && ledger.chatLines.length) {
    lines.push('', '【刚才近距离交谈里说过的话】');
    for (const line of ledger.chatLines.slice(-8)) lines.push(line);
  }
  lines.push('', '【对话历史】');
  for (const m of input?.history ?? []) {
    lines.push(`${m.role === 'guest' ? '玩家' : characterName}：${m.text}`);
  }
  lines.push('', `【玩家这一句】`, String(input?.message ?? ''));
  return { system, user: lines.join('\n') };
}
