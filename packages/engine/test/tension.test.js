// Tension–pressure ledger (docs/TENSION-PRESSURE.md acceptance list):
// legacy migration, reporting scope, clamps/daily caps/released,
// trust boundary, world-day decay/repair + loop-tier fallback,
// numeric tier gate, exclusion, prompt injection scope, trend arrows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, buildPrompt, applySettlement, applyChatSettlement,
  buildChatPrompt, projectVisibleState, advanceDay, tensionView, guardStageWord,
} from '../index.js';

const seed = {
  pack: {
    id: 'lodoss', name: '罗德岛战记', playerCharacter: 'Guest',
    reception: { character: 'Parn', initialScene: '港口', initialTime: '黄昏' },
    chat: { exclude: ['Guest', 'Kid'] },
    tension: { Karla: { desire: 70, pressure: 60 } },
  },
  settingPublic: '',
  regions: [{ name: '港口' }],
  interlocks: [],
  characters: [
    { name: 'Parn', identity: '骑士', tier: null, publicArchive: '帕恩档案' },
    { name: 'Deedlit', identity: '精灵', tier: null, publicArchive: '蒂朵档案' },
    { name: 'Karla', identity: '灰色魔女', tier: null, publicArchive: '卡拉档案' },
    { name: 'Kid', identity: '孩子', tier: null, publicArchive: '孩子档案' },
    { name: 'Angela', identity: '接待员', tier: '脚本', publicArchive: '安吉拉档案' },
    { name: 'Dolores', identity: '农场主女儿', tier: '漂移', publicArchive: '多洛丽丝档案' },
    { name: 'Maeve', identity: '酒馆老板', tier: '觉醒', publicArchive: '梅芙档案' },
    { name: 'Ford', identity: '创造者', tier: '变质', publicArchive: '福特档案' },
  ],
};

const settle = (state, characterUpdates, extra = {}) => applySettlement(state, {
  narration: '港口的风带着盐味，帕恩回头看你。',
  options: ['a', 'b', 'c'],
  present: ['Parn'],
  characterUpdates,
  ...extra,
}, { seed });

const journey = () => {
  const s = createInitialState(seed, { phase: 'journey', playerName: '星回' });
  s.characters.Parn.present = true;
  s.present = ['Parn'];
  return s;
};

test('initial account: defaults, pack.tension overrides, excluded has none', () => {
  const s = journey();
  assert.equal(s.characters.Parn.desire, 32);
  assert.equal(s.characters.Parn.restraint, 70);
  assert.equal(s.characters.Parn.pressure, 20);
  assert.equal(s.characters.Parn.defense, 85);
  assert.equal(s.characters.Parn.guard, 70);
  assert.ok(s.characters.Parn.threshold >= 85 && s.characters.Parn.threshold <= 100);
  assert.equal(s.characters.Karla.desire, 70);
  assert.equal(s.characters.Karla.pressure, 60);
  assert.equal(s.characters.Kid.desire, undefined);
});

test('legacy enum journey migrates on read, stable threshold, data untouched', () => {
  const legacy = journey();
  for (const c of Object.values(legacy.characters)) {
    delete c.desire; delete c.restraint; delete c.afterglow; delete c.threshold;
    delete c.feeling; delete c.guard; delete c.tensionLedger; delete c.tensionDay;
  }
  legacy.characters.Parn.pressure = '临界';
  legacy.characters.Parn.defense = '彻底崩解';
  legacy.characters.Parn.affinity = 42;
  legacy.turn = 7;
  const vis1 = projectVisibleState(structuredClone(legacy), seed);
  const vis2 = projectVisibleState(structuredClone(legacy), seed);
  const parn = vis1.characters.find((c) => c.name === 'Parn');
  assert.equal(parn.tension.pressure, 85);
  assert.equal(parn.tension.defense, 10);
  assert.equal(parn.tension.desire, 32);
  assert.equal(parn.tension.guard, 70);
  assert.equal(
    parn.tension.threshold,
    vis2.characters.find((c) => c.name === 'Parn').tension.threshold,
  );
  assert.equal(vis1.characters.find((c) => c.name === 'Kid').tension, null);
  assert.equal(legacy.turn, 7);
});

test('reporting scope: present and key decisions settle, absent/excluded do not', () => {
  const { state, rejected } = settle(journey(), [
    { name: 'Parn', desireShift: 10, pressureShift: 8, defenseShift: -3, guardShift: -6, feeling: '他回头时我心跳漏了一拍' },
    { name: 'Deedlit', desireShift: 10, guardShift: -10 },
    { name: 'Karla', desireShift: 5, guardShift: -10 },
    { name: 'Kid', desireShift: 10 },
  ], { decisions: [{ character: 'Karla', decision: '在暗处落子', reason: '平衡' }] });
  assert.equal(state.characters.Parn.desire, 42);
  assert.equal(state.characters.Parn.pressure, 28);
  assert.equal(state.characters.Parn.defense, 82);
  assert.equal(state.characters.Parn.guard, 64);
  assert.equal(state.characters.Parn.feeling, '他回头时我心跳漏了一拍');
  assert.equal(state.characters.Deedlit.desire, 32, 'absent untouched');
  assert.equal(state.characters.Karla.desire, 75, 'key decision settles');
  assert.equal(state.characters.Karla.guard, 70, 'guard needs present interaction');
  assert.equal(state.characters.Kid.desire, undefined);
  assert.ok(rejected.some((r) => r.what === 'character:Deedlit.tension'));
  assert.ok(rejected.some((r) => r.what === 'character:Kid.tension'));
});

test('clamps and daily caps; trust lowers guard, never defense', () => {
  let s = journey();
  for (let i = 0; i < 3; i += 1) {
    s = settle(s, [{ name: 'Parn', desireShift: 15, defenseShift: -5 }]).state;
  }
  assert.equal(s.characters.Parn.desire, 32 + 25, 'daily desire cap 25');
  assert.equal(s.characters.Parn.defense, 85 - 10, 'daily defense cap 10');
  const trust = settle(s, [{
    name: 'Parn', guardShift: -10, restraintShift: -8,
    pressureShift: -6, defenseShift: 2, feeling: '在他面前不用绷着',
  }]).state;
  assert.equal(trust.characters.Parn.guard, 60);
  assert.ok(trust.characters.Parn.defense >= s.characters.Parn.defense);
});

test('released: desire residue, afterglow, pressure shed, same-day cooldown', () => {
  let s = journey();
  s.characters.Parn.desire = 90;
  s.characters.Parn.pressure = 70;
  s = settle(s, [{ name: 'Parn', released: true, desireShift: 10, feeling: '终于被稳稳接住' }]).state;
  assert.ok(s.characters.Parn.desire >= 10 && s.characters.Parn.desire <= 25);
  assert.equal(s.characters.Parn.afterglow, 80);
  assert.equal(s.characters.Parn.pressure, 50);
  const after = s.characters.Parn.desire;
  s = settle(s, [{ name: 'Parn', desireShift: 10 }]).state;
  assert.equal(s.characters.Parn.desire, after, 'cooldown blocks accumulation');
});

test('chat settles the same ledger and never advances world time', () => {
  const s = journey();
  const { state } = applyChatSettlement(s, 'Deedlit', {
    segments: [{ emotion: 'neutral', text: '……有事吗。' }],
    desireShift: 4, guardShift: -5, feeling: '他没有催我回答',
  }, { kind: 'reply', replyId: 'r1', seed });
  assert.equal(state.characters.Deedlit.desire, 36);
  assert.equal(state.characters.Deedlit.guard, 65);
  assert.equal(state.day, s.day);
  assert.equal(state.turn, s.turn);
  const cp = buildChatPrompt(state, seed, { character: 'Deedlit', kind: 'reply', message: '在吗' });
  assert.match(cp.user, /你渴望 36/);
  assert.match(cp.system, /三条比较线/);
  assert.match(cp.system, /自我调节也缓冲压力：调节高时压力显形慢、防御磨得慢，调节低时同样的压力直接变成应激、防御掉得快/);
});

test('prompt injection: present numbers only on the main stage', () => {
  const s = journey();
  s.characters.Deedlit.desire = 99;
  const { system, user } = buildPrompt(s, seed, '看看蒂德莉特');
  assert.match(user, /Parn渴望 32/);
  assert.doesNotMatch(user, /渴望 99/);
  assert.match(system, /guardShift 只报本幕与玩家当面互动的人/);
});

test('relationship pacing anchors ride main, chat and opening prompts', () => {
  const s = journey();
  const main = buildPrompt(s, seed, '看看帕恩');
  // Structured magnitude table (prompt guidance, no code cap): seven
  // lines, each single-event / per-day / endpoint criterion.
  assert.match(main.system, /报数 量级（单次事件 \/ 一天总量 \/ 端点与极端含义）/);
  assert.match(main.system, /渴望（快变量）.*一天单向涨落寻常 5〜12，强烈的一天 15〜25/);
  assert.match(main.system, /必须现在、不计代价也要立刻行动/);
  assert.match(main.system, /自我调节：.*一天松动或收紧寻常 3〜8/);
  assert.match(main.system, /压力（快变量）.*只剩应激/);
  assert.match(main.system, /防御完整度（慢变量）.*掉 10 是结构大损/);
  assert.match(main.system, /戒备（关系层，慢变量）.*一天下降寻常 3〜5，整天经历具体的事 6〜10/);
  assert.match(main.system, /随时准备反击或离开/);
  assert.match(main.system, /好感（关系层，慢变量）.*为他改计划、改命都愿意/);
  assert.match(main.system, /余韵与忍耐极限不报数/);
  assert.match(main.system, /这是量级参考不是硬上限，报多少由你按这个人、这一天的事自己判/);
  // Old three-line wording is gone; stage bands live only in the table.
  assert.doesNotMatch(main.system, /guardShift 与 affinityDelta 是关系层的慢变量/);
  assert.doesNotMatch(main.system, /约 8 点以内是寻常节奏/);
  assert.doesNotMatch(main.system, /戒备约 70 是初识的戒备/);
  assert.match(main.system, /约 70 初识、50 熟悉、30 信任的同伴、15 亲近/);
  assert.match(main.user, /对玩家戒备 70（初识）/);
  // Conditional intimacy line, no unconditional push.
  assert.match(main.system, /亲密的程度由档案、彼此的关系阶段与共同经历决定/);
  assert.doesNotMatch(main.system, /是这个世界主题的一部分/);

  const reply = buildChatPrompt(s, seed, { character: 'Parn', kind: 'reply', message: '在吗' });
  assert.match(reply.system, /戒备（关系层，慢变量）/);
  assert.match(reply.system, /必须现在、不计代价也要立刻行动/);
  assert.match(reply.system, /亲密的程度由你的档案、你们的关系阶段与共同经历决定/);
  assert.doesNotMatch(reply.system, /是这个世界主题的一部分/);
  assert.match(reply.user, /对玩家戒备 70（初识）/);

  const opening = buildChatPrompt(s, seed, { character: 'Parn', kind: 'opening' });
  assert.match(opening.system, /你先开口、他还没回应的一轮，通常只更新 feeling/);
  assert.match(opening.system, /戒备与好感的变化留到他回应、事情真的发生之后再报/);
  assert.doesNotMatch(reply.system, /你先开口、他还没回应的一轮/);

  assert.equal(guardStageWord(70), '初识');
  assert.equal(guardStageWord(50), '熟悉');
  assert.equal(guardStageWord(30), '信任的同伴');
  assert.equal(guardStageWord(15), '亲近');
  assert.equal(guardStageWord(90), '戒备深重');
});

test('main-stage affinityDelta clamps per turn like chat (±5)', () => {
  const up = settle(journey(), [{ name: 'Parn', affinityDelta: 40 }]).state;
  assert.equal(up.characters.Parn.affinity, 5);
  const down = settle(journey(), [{ name: 'Parn', affinityDelta: -40 }]).state;
  assert.equal(down.characters.Parn.affinity, -5);
});

test('cross-day: non-looping decay/repair, loop tiers fall back per tier', () => {
  const s = journey();
  Object.assign(s.characters.Parn, { desire: 60, pressure: 70, defense: 50, afterglow: 80, feeling: 'x' });
  Object.assign(s.characters.Angela, { desire: 90, pressure: 90, defense: 20, feeling: 'y' });
  Object.assign(s.characters.Dolores, { desire: 90, pressure: 90, defense: 10, feeling: 'z' });
  Object.assign(s.characters.Maeve, { desire: 90, pressure: 90, defense: 10, feeling: 'w' });
  Object.assign(s.characters.Ford, { desire: 90, pressure: 90, defense: 10, feeling: 'v' });
  const next = advanceDay(s, {}, seed);
  assert.equal(next.day, s.day + 1);
  assert.equal(next.characters.Parn.afterglow, 16);
  assert.equal(next.characters.Parn.desire, 54, 'idle desire decays');
  assert.equal(next.characters.Parn.pressure, 22, 'high afterglow doubles pressure fall');
  assert.equal(next.characters.Parn.defense, 50, 'no repair after a high-pressure day');
  assert.deepEqual(
    [next.characters.Angela.desire, next.characters.Angela.pressure,
      next.characters.Angela.defense, next.characters.Angela.feeling],
    [32, 20, 85, ''],
    'script resets the six',
  );
  assert.ok(next.characters.Dolores.desire <= 40 && next.characters.Dolores.pressure <= 40);
  assert.equal(next.characters.Dolores.defense, 40);
  assert.equal(next.characters.Dolores.feeling, '');
  assert.equal(next.characters.Maeve.feeling, 'w');
  assert.ok(next.characters.Maeve.defense <= 12, 'awakened defense not refilled');
  assert.equal(next.characters.Ford.feeling, 'v');

  const calm = journey();
  calm.characters.Parn.pressure = 30;
  calm.characters.Parn.defense = 80;
  assert.equal(advanceDay(calm, {}, seed).characters.Parn.defense, 82, 'low-pressure repair +2');
});

test('trend arrows read the last five ledger entries, quiet when flat', () => {
  const { state } = settle(journey(), [{ name: 'Parn', desireShift: 5, pressureShift: -4 }]);
  const view = tensionView(state.characters.Parn);
  assert.equal(view.trend.desire, 'up');
  assert.equal(view.trend.pressure, 'down');
  assert.equal(view.trend.defense, null);
});
