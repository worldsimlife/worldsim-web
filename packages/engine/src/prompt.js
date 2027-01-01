import { dueInterlocks } from './interlocks.js';
import { settlementSchema } from './schema.js';
import { autonomyTiersEnabled, hatRitualEnabled } from './constants.js';
import { playerDilemmaAllowed } from './settlement.js';
import { aliasesOf, locationMatches, roundInt } from './util.js';
import { memoryVisibleTo, scheduleLine, tierCapLine, visibleArchive } from './tier.js';
import { residueLines, residueTaskLines } from './residue.js';
import { ledgerOf, wornOf, carriedOf } from './items.js';
import { languageOf, outputLanguageDirective } from './language.js';
import {
  ensureTension, tensionMainSystemLines, tensionStateLines,
} from './tension.js';
import {
  correctionEnabled, ensureCorrection, dueCorrection,
  correctionBeatLines, correctionBlankLines, correctionSystemLine,
} from './correction.js';

/** The 循环注册 section of an engine archive — the only engine-archive
 *  excerpt fed, and only for focal characters (registration + reset rules
 *  are director's ledger; fate/author layers stay partitioned). */
function registrationExcerpt(engineArchive) {
  if (!engineArchive) return '';
  const m = engineArchive.match(/### 世界法则·循环注册[\s\S]*?(?=\n### |\n## |$)/);
  return m ? m[0].trim() : '';
}

/** Region whose public archive belongs to this prose location: exact name,
 *  else loose containment/token match, else none (never a wrong region). */
function focalRegion(seed, location) {
  const regions = seed?.regions ?? [];
  return (
    regions.find((r) => r.name === location) ??
    regions.find((r) => locationMatches(r.name, location) && r.name.length >= 3) ??
    null
  );
}

/**
 * Assemble one turn's prompt. Returns { system, user } (the llm package
 * also accepts a messages array; this engine always returns this shape).
 *
 * Partition rule: focal characters (present, reception character, due
 * interlock characters) contribute their full public archive; the engine
 * layer contributes the loop-registration excerpt (autonomy-tier packs
 * only) plus necessary state lines (present characters also carry
 * their tension ledger + guard + feeling — absent characters' numbers
 * never enter the prompt). Fate/author layers of engine archives are
 * never fed, and nothing here is shown to the player — visible
 * projection is projectVisibleState's job.
 */
export function buildPrompt(state, seed, playerAction) {
  ensureTension(state, seed);
  ensureCorrection(state, seed);
  const reception = seed?.pack?.reception ?? null;
  const due = dueInterlocks(state, seed);
  // One world beat per turn: dueCorrection defers to a due interlock.
  const correctionBeat = dueCorrection(state, seed);
  // The journey's cast is who its state carries. A character added to
  // the pack after this journey began is not in it — she neither
  // enters the roster nor becomes focal when named, so stored
  // journeys keep playing the world they started in.
  const inJourney = (name) => !!state.characters?.[name];
  const focal = new Set((state.present ?? []).filter(inJourney));
  if (state.phase === 'reception' && reception?.character
    && inJourney(reception.character)) focal.add(reception.character);
  for (const node of due) {
    for (const name of node.characters) if (inJourney(name)) focal.add(name);
  }
  // Whoever the player names (by canonical name or pack alias) is focal:
  // their full public archive must be in the room when they are addressed.
  if (typeof playerAction === 'string' && playerAction.trim()) {
    for (const c of seed?.characters ?? []) {
      if (!inJourney(c.name)) continue;
      if (aliasesOf(c).some((a) => a.length >= 2 && playerAction.includes(a))) {
        focal.add(c.name);
      }
    }
  }
  if (seed?.pack?.playerCharacter) focal.delete(seed.pack.playerCharacter);

  const seedCharacters = new Map((seed?.characters ?? []).map((c) => [c.name, c]));
  const tiers = autonomyTiersEnabled(seed);
  const region = focalRegion(seed, state.location);

  const system = [
    '你是一个互动叙事世界的引擎兼叙事者。每一幕，你先在心里裁定会改变局面的关键角色决定，再把这一幕写成一体的叙事，最后只输出符合给定 JSON Schema 的结算对象，不输出任何解释文字。',
    '',
    '叙事的几条正向约定：',
    '- 角色按自己的档案行动：他们的欲望、恐惧、职责与底线决定他们说什么、做什么；玩家的话是世界内的言语，他们可以听从、忽略、误解或回敬。',
    '- 裁定是稀疏的：日常一幕只有一两位关键角色做出改变局面的决定，其余人可以沉默、作背景或不在场；叙事顺着决定自然展开，不点名轮转。',
    tiers
      ? '- 压力分布在所有角色身上，并按各自的认知上限呈现：脚本档的拉扯落在日常与人情上，觉醒者才面对存在性的选择；玩家只在他自己的位置自然产生两难时才面对两难，观察、交谈、移动、等待、沉默始终是真实的可能。'
      : '- 压力分布在所有角色身上；玩家只在他自己的位置自然产生两难时才面对两难，观察、交谈、移动、等待、沉默始终是真实的可能。',
    '- 停链等待：当角色向玩家提问或把选择摆到玩家面前，叙事就停在那里，把话头留给玩家。界面层的 3 个建议选项与台词无关，台词自然收尾，选项另行给出。',
    '- 成人之间的欲望与亲密以文学化的感官、心理与关系张力真实呈现，写出人物的主动、迟疑与后果；亲密的程度由档案、彼此的关系阶段与共同经历决定，不越过这个人此刻会走到的那一步。',
    '- 文风：句子以肯定陈述推进，情绪落在动作、物件与停顿上；对白一人一腔，潜台词优先。界面选项每轮给 3 条形态不同的建议（观察、交谈、移动、等待、亲近、离开按情境取）。',
    '- 服饰与随身是自由混搭的状态，身份只是默认模板；装扮变化时在结算里给出此刻完整装扮清单整表替换（每件一个短语），并用 basis 逐字引用叙事原句。场景物品用原名，转移跟着剧情发生；已在某人身上/手里的物品归其随身，不再列入场景。承诺只在人物真正许诺时入账。',
    ...(tiers ? ['- 自主性档位依次为脚本、漂移、觉醒、变质。'] : []),
    ...(correctionEnabled(seed) ? [correctionSystemLine(seed)] : []),
    ...tensionMainSystemLines({ autonomyTiers: tiers }),
    ...(state.phase === 'reception'
      ? [
          `- 现在是接待阶段，而接待本身就是剧情：接待者以自己的方式迎接玩家，探看他的欲望——欲望是多条可演化的线索，在交谈中逐渐显形，而不是一句问答定下目标。${hatRitualEnabled(seed) ? '帽子、' : ''}服饰、随身之类的选择是戏剧性的自我呈现；当接待自然走到尽头，转场把玩家送进正式旅程，用 phaseTransition 标记。`,
        ]
      : []),
    ...(outputLanguageDirective(languageOf(seed))
      ? ['', outputLanguageDirective(languageOf(seed))]
      : []),
    '',
    '输出 JSON Schema：',
    JSON.stringify(settlementSchema(seed)),
  ].join('\n');

  const lines = [];
  lines.push('【当前状态】');
  // Machine-readable header lines (also used by the llm mock adapter).
  lines.push(`phase: ${state.phase}`);
  lines.push(`turn: ${state.turn}`);
  lines.push(`day: ${state.day}`);
  lines.push(`timeOfDay: ${state.timeOfDay}`);
  lines.push(`location: ${state.location}`);
  if (reception?.character) lines.push(`receptionCharacter: ${reception.character}`);
  lines.push(`playerName: ${state.player.name}`);
  lines.push(`present: ${(state.present ?? []).join(', ')}`);
  lines.push(
    `玩家：${state.player.name}${state.player.identity ? `（${state.player.identity}）` : ''}` +
      `；着装：${wornOf(state, state.player.name).join('、') || '未定'}` +
      `；随身：${carriedOf(state, state.player.name).join('、') || '无'}` +
      `；钱 ${roundInt(state.player.money ?? 0)}，体力 ${roundInt(state.player.stamina ?? 100)}，声望 ${roundInt(state.player.reputation ?? 0)}`,
  );
  if (state.sceneTitle) lines.push(`场景：${state.sceneTitle}`);

  if (seed?.settingPublic) lines.push('', '【世界设定（公开层）】', seed.settingPublic);
  if (seed?.pack?.engineLaws) {
    lines.push('', '【核心法则（引擎层，导演台账：叙事者知道，角色只知道自己认知上限以内的部分）】', seed.pack.engineLaws);
  }
  if (region?.publicArchive) {
    lines.push('', `【当前区域：${region.name}（公开档案）】`, region.publicArchive);
  }

  const roster = (seed?.characters ?? [])
    .filter((c) => inJourney(c.name) && !focal.has(c.name))
    .map((c) => `${c.name}${c.identity ? `（${c.identity}）` : ''}`);
  if (roster.length) lines.push('', `【世界中的其他人物】${roster.join('；')}`);

  for (const name of focal) {
    const seedChar = seedCharacters.get(name);
    const c = state.characters[name];
    if (!seedChar && !c) continue;
    lines.push('', `【焦内角色：${name}${seedChar?.identity ? `（${seedChar.identity}）` : ''}】`);
    if (seedChar?.publicArchive) lines.push(visibleArchive(seedChar.publicArchive, c?.tier));
    if (c) {
      // Engine layer, necessary lines only.
      const reg = tiers ? registrationExcerpt(seedChar?.engineArchive) : '';
      if (reg) lines.push(reg);
      lines.push(
        (tiers && c.tier
          ? `状态行：档位 ${c.tier}，偏离 ${roundInt(c.deviation ?? 0)}，`
          : tiers
            ? '状态行：非循环角色，记忆完整跨循环，'
            : '状态行：') +
          `对玩家好感 ${roundInt(c.affinity ?? 0)}${c.present ? '，在场' : '，不在场'}` +
          `${c.note ? `；对玩家的印象：${c.note}` : ''}` +
          `${c.dilemma ? `；自身拉扯：${c.dilemma}` : ''}` +
          `${c.condition ? `；状态：${c.condition}` : ''}`,
      );
      // Tension numbers only for characters in the room.
      if (c.present) lines.push(...tensionStateLines(c, name));
      const cap = tiers ? tierCapLine(c.tier) : '';
      if (cap) lines.push(cap);
      const sched = scheduleLine(seedChar?.engineArchive, state.timeOfDay);
      if (sched && tiers && c.tier && c.tier !== '变质') lines.push(sched);
    }
  }

  const openPromises = (state.promises ?? []).filter((p) => p.status === 'open');
  if (openPromises.length) {
    lines.push('', '【未了承诺】');
    for (const p of openPromises) lines.push(`- ${p.from} 对 ${p.to}：${p.text}（${p.id}）`);
  }

  const liveItems = ledgerOf(state).filter((i) => i.status !== 'gone');
  if (liveItems.length) {
    lines.push('', '【物品账（唯一账本，原名不改）】');
    for (const i of liveItems) {
      lines.push(
        `- ${i.name}（${i.id}）：${i.holder ? `${i.worn ? '穿在' : '在'} ${i.holder} 身上` : `留在 ${i.location ?? ''}${i.spot ? `·${i.spot}` : ''}`}`,
      );
    }
  }

  const activeThreads = (state.desireThreads ?? []).filter((t) => t.status === 'active');
  if (activeThreads.length) {
    lines.push('', '【玩家欲望线索（引擎内部，可演化）】');
    for (const t of activeThreads) lines.push(`- ${t.text}`);
  }

  // Conflict / storyline ledger: titles every turn, detail on a slow
  // cadence or when a focal character is involved (director's ledger,
  // present but not paid for in full every turn).
  const ledgerDetail = (state.turn ?? 0) % 5 === 0;
  const conflicts = state.conflicts ?? [];
  if (conflicts.length) {
    lines.push('', '【冲突（引擎层台账）】');
    for (const c of conflicts) {
      const awakeInvolved = (c.involved ?? []).some((n) =>
        ['觉醒', '变质'].includes(state.characters?.[n]?.tier));
      const detail =
        awakeInvolved && (ledgerDetail || (c.involved ?? []).some((n) => focal.has(n)));
      lines.push(
        detail && c.detail
          ? `- ${c.code ? `${c.code} ` : ''}《${c.title}》${c.heat ? `烈度${roundInt(c.heat)}` : ''}：${c.detail}`
          : `- ${c.code ? `${c.code} ` : ''}《${c.title}》`,
      );
    }
  }
  const storylines = state.storylines ?? [];
  if (storylines.length) {
    lines.push('', '【故事线（引擎层台账）】');
    for (const l of storylines) {
      lines.push(ledgerDetail && (l.beat || l.question)
        ? `- 《${l.title}》${l.beat}${l.question ? `——${l.question}` : ''}`
        : `- 《${l.title}》`);
    }
  }

  const recentMemories = (state.memories ?? [])
    .filter((m) => {
      const names = Array.isArray(m.characters) && m.characters.length
        ? m.characters : [...focal];
      return names.some((n) =>
        memoryVisibleTo(m, state.characters?.[n]?.tier, state.day));
    })
    .slice(-10);
  if (recentMemories.length) {
    lines.push('', '【共同记忆（近）】');
    for (const m of recentMemories) lines.push(`- 第${m.turn}幕：${m.text}`);
  }

  // Past days reach looping characters as residue, tier-gated:
  // scripted traces, drift fragments, awakened the fragment timeline
  // alongside the full raw memories above.
  for (const name of tiers ? focal : []) {
    const rl = residueLines(state, name);
    if (rl.length) lines.push('', ...rl);
  }
  const residueTasks = tiers ? residueTaskLines(state) : [];
  if (residueTasks.length) lines.push('', ...residueTasks);

  // Close-up chat echo. Everything said since the last player action
  // (messages stamped with the current turn) is carried in full, for
  // whoever it was with — those words were just spoken face to face
  // and this scene must reckon with all of them, not a tail of four.
  // Older chat only anchors continuity: a focal character's last few
  // lines. Beyond that, the memory / promise / impression ledgers fed
  // above carry the gist. A generous character budget guards the
  // prompt against a marathon chat between two actions; only then are
  // the oldest fresh lines dropped, and the prompt says so.
  const chatNames = [
    ...focal,
    ...Object.keys(state.chat ?? {}).filter((name) => !focal.has(name)),
  ];
  for (const name of chatNames) {
    const messages = state.chat?.[name]?.messages;
    if (!Array.isArray(messages) || !messages.length) continue;
    const fresh = messages.filter((m) => (m.turn ?? -1) === (state.turn ?? 0));
    // Focal characters keep at least the last four lines as an anchor;
    // fresh lines are the newest, so slice(-4) already contains them.
    // Scripted/drift anchors stop at today — past days are residue.
    const tier = state.characters?.[name]?.tier;
    const anchorPool = tier && tier !== '觉醒' && tier !== '变质'
      ? messages.filter((m) => m.day == null || m.day === state.day)
      : messages;
    const picked = fresh.length >= 4 || !focal.has(name)
      ? fresh
      : anchorPool.slice(-4);
    if (!picked.length) continue;
    const rendered = [];
    let budget = 24_000;
    let dropped = 0;
    for (let i = picked.length - 1; i >= 0; i -= 1) {
      const m = picked[i];
      const text = Array.isArray(m.segments)
        ? m.segments.map((seg) => seg.text).join('')
        : (m.text ?? '');
      if (!text) continue;
      const line = `${m.role === 'guest' ? state.player.name : name}：${String(text).slice(0, 600)}`;
      if (line.length > budget && rendered.length) {
        dropped = i + 1;
        break;
      }
      budget -= line.length;
      rendered.unshift(line);
    }
    if (!rendered.length) continue;
    lines.push(
      '',
      fresh.length
        ? `【与 ${name} 的近距离交谈（上一幕之后说过的话）】`
        : `【与 ${name} 的近距离交谈（近）】`,
    );
    if (dropped) {
      lines.push(`（更早的 ${dropped} 句略去，重要事项已在共同记忆与未了承诺中）`);
    }
    lines.push(...rendered);
  }

  if (due.length) {
    lines.push('', '【本幕到期的互锁节点（让相关人物入焦，事件自然发生）】');
    for (const node of due) {
      lines.push(`- ${node.id}：${node.characters.join('、')}——${node.description ?? ''}`);
    }
  }

  // Correction beat due this turn (world fact, like an interlock
  // node) and any deep-adjustment blank from last night.
  lines.push(...correctionBlankLines(state, seed));
  lines.push(...correctionBeatLines(correctionBeat));

  // Recent plot tail: last two turns, capped — continuity靠具体事实，
  // 更早的承接靠记忆与状态账。
  const recent = (state.recentTurns ?? []).slice(-2);
  if (recent.length) {
    lines.push('', '【最近剧情】');
    recent.forEach((t, i) => {
      const cap = i === recent.length - 1 ? 600 : 300;
      lines.push(
        `【第${t.day}天·${t.timeOfDay}·${t.location}《${t.sceneTitle ?? ''}》】` +
          (t.playerAction ? `\n玩家行动：${t.playerAction}` : '') +
          `\n${String(t.narration ?? '').slice(0, cap)}`,
      );
    });
  }

  lines.push(
    '',
    `【压力账本】第${(state.turn ?? 0) + 1}幕；本轮玩家两难许可：${
      playerDilemmaAllowed(state) ? '可（因果链自然形成时）' : '否（playerDilemma=false）'
    }。`,
  );
  lines.push('');
  if (typeof playerAction === 'string' && playerAction.trim()) {
    lines.push(`【玩家行动】${playerAction.trim()}`);
  } else if (state.turn === 0) {
    lines.push('【开场】玩家刚刚抵达。写下开场这一幕，把话头留给玩家。');
  } else {
    lines.push('【推进】玩家没有给出新的行动，顺着当前局面推进一幕，把话头留给玩家。');
  }

  return { system, user: lines.join('\n') };
}
