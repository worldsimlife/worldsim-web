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
  autonomyTiersEnabled, hatRitualEnabled, receptionCharacter, companionsOf,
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
        description: '这一轮场景演出的全文：叙事与在场人物台词一体，谁主要开口由 speaker 标明；停在等玩家回应的地方。玩家的话不是对接待者说的时，接待者可以不接话，演出如实呈现收话人的回应或玩家的行动。',
      },
      choices: {
        type: 'array',
        minItems: 3,
        maxItems: 4,
        items: { type: 'string', minLength: 1 },
        description: '界面层的建议言行，与台词无关；可以对在场任何人说话，也可以是行动，含停留、追问、拒绝等普通可能。',
      },
      readyToBoard: {
        type: 'boolean',
        description: '接待自然走到可以转场进入旅程时为 true；玩家仍可停留。',
      },
      impression: {
        type: 'string',
        description: '接待者此刻对玩家的印象，一句话（如真诚/温柔/克制/停留/好奇/追问真实性/拒绝/冷漠/挑衅/物化）；玩家这句不是对她说的时印象通常不变，照她此刻的看法写，不要因为没被搭话就写「无」；真的没有才写「无」。',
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
      speaker: {
        type: ['string', 'null'],
        description: '这一轮主要开口的人：在场者名单里的 canonical name（接待者或同行者）；纯叙事/行动演出、无人主要开口时为 null。',
      },
      receptionistUpdate: {
        type: 'object',
        description: '接待者自身状态的变化（引擎层，不下发 UI）；玩家与同行者的交谈本身不改变她，只有真正触动她时才写。', 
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
 * input: { history: [{role:'receptionist'|'guest', text, speaker?}]
 *          (the legacy role 'angela' still reads as the receptionist;
 *          speaker names who actually spoke a scene-side line — the
 *          receptionist, or a companion the player turned to), message,
 *          draft, turnCount, receptionist: {affinity, deviation?,
 *          tier?, memories, note?, promises?, chatLines?} }
 * chatLines / promises carry a close-up chat held during reception back
 * into the reception scene: same person, same ledgers, either door.
 * Only the reception character's public archive is fed; engine archives
 * stay partitioned. Declared companions stand beside the player in the
 * reception scene too, so their public archives are fed as well and
 * the receptionist meets them as part of the arriving party. The
 * player's input is in-world speech and action, not an answer form:
 * it may address the receptionist, a companion, everyone, or no one
 * (an action), and the scene plays whoever it was actually for.
 * input.companions ([{ name, affinity, note, memories, chatLines }])
 * carries each companion's own ledger the same way, so when she
 * interjects she remembers what she herself said up close and what
 * was promised to her — her lines are hers, not the receptionist's.
 * Returns { system, user } like buildPrompt.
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
    '- 玩家的输入是世界内的言行，不是对接待者问题的答卷：可能对接待者说，可能对在场同行者说，可能对所有人说，也可能只是行动、自言自语。收话人由称呼、语境与上一句谁在问推断；演出如实呈现收话人的回应，或行动本身与在场者的反应。不要把每句输入都当作对接待者问题的回答。',
    `- 在场的人各按自己的档案行动：玩家转向同行者说话时，同行者自然接话，${characterName} 可以在旁等候、做自己的事、适时插一句，也可以不接——不抢话、不强行把话题拉回接待问题。玩家对 ${characterName} 说话时她照常回应；纯行动输入就演出行动，不必有人开口。`,
    '- 当在场任何人向玩家提问或把选择摆到玩家面前，回应就停在那里，把话头留给玩家。界面层的建议选项与台词无关，台词自然收尾，选项另行给出。',
    '- 成人之间的欲望与亲密以文学化的感官、心理与关系张力真实呈现，亲密的程度由档案、彼此的关系阶段与共同经历决定，不越过这个人此刻会走到的那一步；欲望线索从交谈与选择里逐渐显形，记入欲望线索。',
    `- draft 记录已经在整个场景的言行中真正定下的东西：${draftFields.join('、')}——对同行者说的话、行动里显形的东西同样算数；没定下的保持原样，不替玩家决定。接待流程由场景自然推进判定：玩家没回答接待者的话不卡死、不重复追问同一问题，身份装扮与欲望在言行中继续显形。readyToBoard 只在接待自然走到转场门口时为 true。`,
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
  const companions = companionsOf(seed)
    .map((c) => (seed?.characters ?? []).find((x) => x.name === c.name))
    .filter((c) => c && c.name !== characterName);
  const companionLedgers = new Map(
    (Array.isArray(input?.companions) ? input.companions : [])
      .filter((c) => c && typeof c.name === 'string')
      .map((c) => [c.name, c]),
  );
  for (const companion of companions) {
    lines.push(
      `【同行者 ${companion.name} 的公开档案】`,
      `${companion.name} 与玩家同行而来，此刻就站在玩家身边，按自己的档案行动，可以插话、吐槽、替玩家别扭；玩家转向她说话时她自然接话，没被搭话时不抢这场戏。`,
    );
    if (companion.publicArchive) lines.push(companion.publicArchive);
    const own = companionLedgers.get(companion.name);
    if (own) {
      const bits = [`好感 ${roundInt(own.affinity ?? 0)}`];
      if (own.note) bits.push(`对玩家的印象：${own.note}`);
      lines.push(`${companion.name} 的状态（引擎层）：${bits.join('，')}`);
      if (Array.isArray(own.memories) && own.memories.length) {
        lines.push(`${companion.name} 记住的事：${own.memories.slice(-10).join('；')}`);
      }
      if (Array.isArray(own.chatLines) && own.chatLines.length) {
        lines.push(`【刚才 ${companion.name} 与玩家近距离交谈里说过的话】`);
        for (const line of own.chatLines.slice(-8)) lines.push(line);
      }
    }
    lines.push('');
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
  lines.push(`在场：${[characterName, ...companions.map((c) => c.name)].join('、')}（speaker 取这里的 canonical name）`);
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
    const who = m.role === 'guest'
      ? '玩家'
      : (typeof m.speaker === 'string' && m.speaker ? m.speaker : characterName);
    lines.push(`${who}：${m.text}`);
  }
  lines.push('', '【玩家这一次言行】', String(input?.message ?? ''));
  return { system, user: lines.join('\n') };
}
