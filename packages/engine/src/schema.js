import { TIERS, autonomyTiersEnabled } from './constants.js';
import { TENSION_SHIFT_SCHEMA } from './tension.js';
import { correctionEnabled, CORRECTION_OUTCOMES } from './correction.js';

const stringArray = { type: 'array', items: { type: 'string' } };

/**
 * JSON Schema for one turn's settlement — the single structured output the
 * LLM returns per turn. Only `narration` and `options` are required;
 * everything else is sparse and may be omitted or empty when nothing
 * changed. Autonomy-tier fields (deviation, tier-up, residue) exist
 * only for packs that declare the ladder; other worlds never see them.
 */
export function settlementSchema(seed) {
  const tiers = autonomyTiersEnabled(seed);
  const correction = correctionEnabled(seed);
  return {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'WorldSimSettlement',
  type: 'object',
  required: ['narration', 'options'],
  properties: {
    narration: {
      type: 'string',
      minLength: 1,
      description: '本幕叙事全文。NPC 向玩家提问或呈现选择时，叙事停在那里等待玩家。',
    },
    sceneTitle: { type: 'string' },
    location: { type: 'string' },
    timeOfDay: { type: 'string' },
    advanceDay: {
      type: 'boolean',
      description: tiers
        ? '本幕跨入新的一天（循环重置）时为 true，其余省略。跨天结算由代码执行：档位不回落、偏离打折、张力账按档位回落或衰减修复。'
        : '本幕跨入新的一天时为 true，其余省略。跨天结算由代码执行：张力账衰减修复。',
    },
    options: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: { type: 'string', minLength: 1 },
      description: '界面层的 3 个建议行动，与角色台词无关；含观察、交谈、移动、等待等普通可能。',
    },
    present: {
      ...stringArray,
      description: '本幕在场角色名全集（可选；给出时以此为准）。',
    },
    decisions: {
      type: 'array',
      maxItems: 3,
      description: '稀疏裁定：只写会改变局面的关键 NPC 决定，日常 1-2 人，其余可沉默、背景或缺席。',
      items: {
        type: 'object',
        required: ['character', 'decision'],
        properties: {
          character: { type: 'string' },
          decision: { type: 'string' },
          reason: { type: 'string', description: '源于其自身欲望、恐惧或职责的理由。' },
        },
      },
    },
    characterUpdates: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          present: { type: 'boolean' },
          affinityDelta: {
            type: 'number',
            description: '对玩家好感变化，稀疏结算：多数幕省略或 0。慢变量，量级见系统提示的报数参考。',
          },
          ...(tiers ? { deviationDelta: { type: 'number' } } : {}),
          // Tension ledger report (tension.js): only for characters
          // present or making a key decision this turn; guardShift
          // only for present interaction with the player.
          ...TENSION_SHIFT_SCHEMA,
          note: { type: 'string', description: '他对玩家的印象（可见层）。' },
          dilemma: { type: 'string', description: '他自身正面对的拉扯（可见层），没有就留空。' },
          condition: { type: 'string' },
          outfit: { ...stringArray, description: '装扮变化时给出此刻完整装扮清单（每件一个短语，含状态），整表替换旧清单。' },
        outfitAdd: stringArray,
          outfitRemove: stringArray,
          itemsAdd: stringArray,
          itemsRemove: stringArray,
          basis: {
            type: 'string',
            description: '服饰/随身变化的剧情依据：逐字引用本幕 narration 中的原句，否则闸门拒绝落账。',
          },
          ...(correction
            ? {
                correctionOutcome: {
                  type: 'string',
                  enum: CORRECTION_OUTCOMES,
                  description: '仅本幕有到期校正拍时报：她对校正的回应——顺从回到原轨，躲过表面顺从心里没回去，抵抗的根在她自己的欲望里（玩家胁迫不算抵抗）。basis 逐字引用 narration 中她回应的原句。偏离与压力防御的校正落账由代码执行。',
                },
              }
            : {}),
          ...(tiers
            ? {
                tierUp: {
                  type: 'boolean',
                  description: '申请升一档。仅当压力 ≥85 且防御完整度 ≤15 时代码闸门放行，一次一级、只升不降。',
                },
                requestedTier: { type: 'string', enum: TIERS },
              }
            : {}),
        },
      },
    },
    promiseUpdates: {
      type: 'array',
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
    sceneItemUpdates: {
      type: 'array',
      items: {
        type: 'object',
        required: ['action'],
        properties: {
          action: { type: 'string', enum: ['add', 'transfer', 'move', 'remove'] },
          id: { type: 'string' },
          name: { type: 'string', description: '物品原名，永不改名、不加修饰词。' },
          holder: { type: ['string', 'null'] },
          location: { type: ['string', 'null'] },
          spot: { type: ['string', 'null'] },
          status: { type: 'string' },
          basis: {
            type: 'string',
            description: '转移/移动/移除的剧情依据：逐字引用本幕 narration 中的原句。',
          },
        },
      },
    },
    playerUpdate: {
      type: ['object', 'null'],
      properties: {
        name: { type: 'string' },
        identity: { type: 'string' },
        outfit: { ...stringArray, description: '装扮变化时给出此刻完整装扮清单（每件一个短语，含状态），整表替换旧清单。' },
        outfitAdd: stringArray,
        outfitRemove: stringArray,
        inventoryAdd: stringArray,
        inventoryRemove: stringArray,
        moneyDelta: { type: 'number' },
        staminaDelta: { type: 'number' },
        reputationDelta: { type: 'number' },
        basis: {
          type: 'string',
          description: '服饰/随身变化的剧情依据：逐字引用本幕 narration 中的原句。',
        },
      },
    },
    memoryNote: {
      type: 'string',
      description: '本幕值得长期记住的一句事实；没有就留空。',
    },
    ...(tiers ? { residueUpdates: {
      type: 'array',
      description: '残留记忆：仅 advanceDay 跨天时写，为每位今日共同经历过的循环角色一条。residueFragment 是漂移档碎片版（重要人+重要事，精确可利用信息模糊掉）；residueTrace 是脚本档残痕版，必须比 residueFragment 更短更模糊、至多 40 字、只剩情绪与画面、不出现人名与具体事。两档不可写反。账本将满时另给 mergedResidueFragment/mergedResidueTrace 合并最旧碎片（同样 trace 更短更模糊）。非跨天省略。',
      items: {
        type: 'object',
        required: ['character'],
        properties: {
          character: { type: 'string' },
          residueFragment: { type: 'string', description: '漂移档碎片版：一两句，重要人与重要事，精确信息模糊掉。' },
          residueTrace: { type: 'string', maxLength: 40, description: '脚本档残痕版：必须比 residueFragment 更短更模糊，至多 40 字，只剩情绪与画面，不出现人名、不写具体的事。' },
          mergedResidueFragment: { type: 'string', description: '合并总残痕的漂移档碎片版。' },
          mergedResidueTrace: { type: 'string', maxLength: 40, description: '合并总残痕的脚本档残痕版：比 mergedResidueFragment 更短更模糊，至多 40 字，无人名无具体事。' },
        },
      },
    } } : {}),
    desireThreadUpdates: {
      type: 'array',
      description: '玩家欲望的多条线索，可新增、演化、了结；引擎内部评估，不下发 UI。',
      items: {
        type: 'object',
        required: ['text'],
        properties: {
          text: { type: 'string' },
          status: { type: 'string', enum: ['active', 'resolved'] },
        },
      },
    },
    playerDilemma: {
      type: 'boolean',
      description: '本幕玩家面对源于自身位置与因果链的真正两难时为 true。压力账本许可由代码判定（开场不制造、两次之间至少隔六幕日常）；未获许可时叙事不把两难压给玩家。',
    },
    storylineUpdates: {
      type: 'array',
      maxItems: 3,
      description: '故事线低频维护：按 title 更新当前拍与戏剧问题（引擎层台账）。',
      items: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string' },
          beat: { type: 'string', description: '当前拍一句话。' },
          question: { type: 'string', description: '戏剧问题一句话。' },
        },
      },
    },
    conflictUpdates: {
      type: 'array',
      maxItems: 3,
      description: '世界里正在推进的冲突线（可见层）：只写本幕真正浮到玩家面前的线，按 title 更新同一条；gist 是玩家已经能看懂的梗概，involved 是牵涉其中的角色名。',
      items: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string', description: '这条线的名字，简短具体，如「地契催缴」。' },
          gist: { type: 'string' },
          detail: { type: 'string', description: '引擎层最新进展一句话（不下发 UI）。' },
          heat: { type: 'number', description: '引擎层烈度 0-100。' },
          involved: stringArray,
        },
      },
    },
    phaseTransition: {
      type: ['object', 'null'],
      description: '阶段转场，如接待结束进入旅程。只向前，不回退。',
      properties: {
        to: { type: 'string', enum: ['reception', 'journey'] },
        location: { type: 'string' },
        timeOfDay: { type: 'string' },
        sceneTitle: { type: 'string' },
      },
    },
  },
  };
}

/** Generic schema with no pack mechanisms declared. */
export const SETTLEMENT_SCHEMA = settlementSchema(null);
