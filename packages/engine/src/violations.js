// Hard-error gates checked after the model returns, before settlement is
// applied. Ported from the original space's engineViolations: only hard
// errors (deciding for the player, pressure-ledger breach, a companion
// vanishing without a scene) trigger one local repair rewrite; everything
// else is handled by the settlement gates. Returns human-readable
// correction instructions for the repair prompt; empty means clean.

import { playerDilemmaAllowed } from './settlement.js';
import { aliasesOf } from './util.js';

const PLAYER_DILEMMA_LANGUAGE =
  /(二选一|只能选一个|必须在[^。！？]{0,24}之间(选|抉择|决定)|要么[^。！？]{0,30}要么|救[^。！？]{0,12}还是救|选他还是选她|跟我走还是留下)/;

function stopChainViolation(narration, playerAction) {
  // Presumed silence: narration decides the player said nothing and moves on.
  const silence = narration.match(/(你(没有|没)(说话|回答|开口|回应)|你沉默(着|了)?[，。])/);
  if (silence) {
    const rest = narration.slice(silence.index + silence[0].length).trim();
    if (rest.length > 40) {
      return '停链修正：叙事停在玩家可回应的落点，玩家的沉默与表态由玩家输入给出，下一句属于玩家。';
    }
  }
  // Invented player speech: the player did not speak in their action.
  const playerSpoke =
    playerAction !== null && /说|答|点头|摇头|答应|拒绝|「|“/.test(playerAction ?? '');
  if (!playerSpoke && playerAction !== null) {
    const invented = narration.match(/你(说|答道|回答|点头|摇头)[：:「“]/);
    if (invented) {
      return '停链修正：玩家的台词与表态来自玩家输入，叙事承接玩家已经给出的部分。';
    }
  }
  // NPC asks the player a question, then narration keeps going past it.
  const questionRe = /[^。！？\n]{0,80}你[^。！？\n]{0,60}？/g;
  let match;
  let last = null;
  while ((match = questionRe.exec(narration)) !== null) last = match;
  if (last) {
    const rest = narration.slice(last.index + last[0].length).trim();
    // A short closing beat (a look, a held breath) is fine; a new scene
    // beat after the question decides the player's silence for them.
    if (rest.length > 120) {
      return '停链修正：NPC 的问话之后停在落点上，等玩家回答。';
    }
  }
  return null;
}

/**
 * ctx: { playerAction, companions: [names], seed }
 * Companions are characters travelling with the player: they may stay
 * silent in a scene, but they may not vanish from it without the
 * separation itself becoming story.
 */
export function settlementViolations(state, settlement, ctx = {}) {
  const violations = [];
  const narration = typeof settlement?.narration === 'string' ? settlement.narration : '';
  if (!narration.trim()) return violations;
  const playerAction = ctx.playerAction ?? null;

  const stop = stopChainViolation(narration, playerAction);
  if (stop) violations.push(stop);

  if (settlement.playerDilemma === true && !playerDilemmaAllowed(state)) {
    violations.push(
      '压力账本修正：本轮不许可玩家两难——拉扯回到处在分叉上的角色身上，玩家保留观察、交谈、移动、等待、沉默与第三方案。',
    );
  } else if (
    settlement.playerDilemma !== true &&
    !playerDilemmaAllowed(state) &&
    PLAYER_DILEMMA_LANGUAGE.test(narration.slice(-320))
  ) {
    violations.push(
      '压力账本修正：落点不把二选一压给玩家——普通提问、邀请、请求按日常写，玩家可以观察、拖延、沉默或走第三条路。',
    );
  }

  const seedByName = new Map((ctx.seed?.characters ?? []).map((c) => [c.name, c]));
  for (const name of ctx.companions ?? []) {
    const aliases = aliasesOf(seedByName.get(name) ?? { name });
    if (!aliases.some((a) => narration.includes(a))) {
      violations.push(
        `同行连续性修正：${name} 正与玩家同行——她这一幕里要有具体位置（可以整幕沉默），或分离本身成为剧情（去了哪里、后果是什么）。`,
      );
    }
  }

  return violations;
}
