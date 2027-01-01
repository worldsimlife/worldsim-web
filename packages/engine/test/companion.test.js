// Companion declaration tests: a pack may declare a character who
// enters the world beside the player (pack.companions) instead of
// waiting in it. Generic mechanism — no character is named in code.
// Run: node --test packages/engine/test/companion.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, advanceDay, applySettlement, buildPrompt,
  buildReceptionPrompt, companionsOf, chatEligible, settlementViolations,
  projectVisibleState, receptionPresentNames, receptionChatTargets,
  buildChatPrompt, buildChatFastPrompt, applyChatSettlement,
} from '../index.js';

function seedWith(packExtra = {}) {
  return {
    pack: {
      id: 't', name: 't', autonomyTiers: true,
      reception: { character: '甲', initialScene: '大厅' },
      companions: [{ name: '乙', affinity: 85, note: '同行而来，彼此最重要。' }],
      tension: { 乙: { guard: 10 } },
      chat: { characters: [{ name: '乙', expressions: { neutral: 'b.webp' } }], exclude: [] },
      ...packExtra,
    },
    settingPublic: '',
    characters: [
      { name: '甲', identity: '接待者', tier: '脚本', aliases: [], publicArchive: '甲的档案。', engineArchive: '' },
      { name: '乙', identity: '同行旅伴', tier: null, aliases: ['小乙'], publicArchive: '乙的档案：傲娇，嘴硬心软。', engineArchive: '' },
      { name: '丙', identity: '镇上人', tier: '脚本', aliases: [], publicArchive: '丙的档案。', engineArchive: '' },
    ],
    regions: [],
    interlocks: [],
  };
}

test('companionsOf normalizes declarations, undeclared packs have none', () => {
  assert.deepEqual(companionsOf(seedWith()), [
    { name: '乙', affinity: 85, note: '同行而来，彼此最重要。' },
  ]);
  assert.deepEqual(companionsOf(seedWith({ companions: ['乙'] })), [
    { name: '乙', affinity: null, note: '' },
  ]);
  assert.deepEqual(companionsOf(seedWith({ companions: undefined })), []);
  assert.deepEqual(companionsOf(null), []);
});

test('companion starts present with declared relationship, both phases', () => {
  const seed = seedWith();
  for (const phase of ['reception', 'journey']) {
    const state = createInitialState(seed, { phase, playerName: 'Guest' });
    assert.equal(state.characters['乙'].present, true, phase);
    assert.ok(state.present.includes('乙'), phase);
    assert.equal(state.characters['乙'].affinity, 85);
    assert.equal(state.characters['乙'].note, '同行而来，彼此最重要。');
    assert.equal(state.characters['乙'].guard, 10);
    assert.equal(state.characters['乙'].tier, null);
    // Everyone else still starts as a stranger.
    assert.equal(state.characters['丙'].present, false);
    assert.equal(state.characters['丙'].affinity, 0);
  }
  // Receptionist present only in reception, as before.
  const journey = createInitialState(seed, { phase: 'journey' });
  assert.equal(journey.characters['甲'].present, false);
});

test('undeclared pack: starting state unchanged', () => {
  const state = createInitialState(seedWith({ companions: undefined }), { phase: 'journey' });
  assert.deepEqual(state.present, []);
  assert.equal(state.characters['乙'].affinity, 0);
  assert.equal(state.characters['乙'].note, '');
});

test('main prompt: companion is focal with archive and state line', () => {
  const seed = seedWith();
  const state = createInitialState(seed, { phase: 'journey', playerName: 'Guest' });
  state.location = '列车';
  const { user } = buildPrompt(state, seed, '穿过转场门，登上列车');
  assert.match(user, /present: 乙/);
  assert.match(user, /【焦内角色：乙（同行旅伴）】/);
  assert.match(user, /乙的档案：傲娇，嘴硬心软。/);
  assert.match(user, /非循环角色，记忆完整跨循环/);
  assert.match(user, /对玩家好感 85，在场/);
});

test('stored journey predating the companion: she is not in its cast', () => {
  const seed = seedWith();
  const state = createInitialState(seed, { phase: 'journey', playerName: 'Guest' });
  // Simulate a journey begun before 乙 joined the pack.
  delete state.characters['乙'];
  state.present = [];
  state.characters['甲'].present = true;
  state.present = ['甲'];
  const { user } = buildPrompt(state, seed, '小乙，你在吗');
  // Her name appears only in the player's own words, nowhere the
  // engine put it: no roster line, no focal archive.
  assert.doesNotMatch(user, /【焦内角色：乙/);
  assert.doesNotMatch(user, /其他人物】[^【]*乙/);
  assert.doesNotMatch(user, /乙的档案/);
  assert.equal(chatEligible(seed, state, '乙'), false);
  const vis = projectVisibleState(state, seed);
  assert.ok(!vis.characters.some((c) => c.name === '乙'));
  // Settlement cannot bring her in either.
  const { state: next, rejected } = applySettlement(state, {
    narration: '甲站在门口。', options: ['a', 'b', 'c'], present: ['甲', '乙'],
  }, { seed, playerAction: '看看' });
  assert.deepEqual(next.present, ['甲']);
  assert.ok(rejected.some((r) => r.what === 'present:乙'));
});

test('reception prompt feeds the companion archive beside the player', () => {
  const seed = seedWith();
  const { user } = buildReceptionPrompt(seed, {
    history: [], message: '我们来了', draft: {}, turnCount: 0,
    receptionist: { affinity: 0, deviation: 0, tier: '脚本', memories: [] },
  });
  assert.match(user, /【甲 的公开档案】/);
  assert.match(user, /【同行者 乙 的公开档案】/);
  assert.match(user, /乙的档案：傲娇，嘴硬心软。/);
});

test('chat eligible from boarding; relations projection carries her', () => {
  const seed = seedWith();
  const state = createInitialState(seed, { phase: 'journey', playerName: 'Guest' });
  assert.equal(chatEligible(seed, state, '乙'), true);
  const vis = projectVisibleState(state, seed);
  const rel = vis.characters.find((c) => c.name === '乙');
  assert.equal(rel.present, true);
  assert.equal(rel.affinity, 85);
  assert.equal(rel.attitude, '信赖');
  assert.ok(rel.tension, 'tension ledger present');
  assert.equal(rel.tension.guard, 10);
});

test('cross-day: non-looping companion keeps memory, note, affinity; no residue', () => {
  const seed = seedWith();
  let state = createInitialState(seed, { phase: 'journey', playerName: 'Guest' });
  state.location = '酒馆';
  state.memories.push({ turn: 1, day: 1, text: '乙替客人挡了一杯酒。', characters: ['乙'] });
  const { state: settled } = applySettlement(state, {
    narration: '夜深了，乙靠在客人肩边睡着。',
    options: ['a', 'b', 'c'],
    present: ['小乙'],
    advanceDay: true,
    residueUpdates: [{ character: '乙', residueFragment: '不该落账的残留' }],
    characterUpdates: [{ name: '小乙', affinityDelta: 3, desireShift: 5, feeling: '困，但安心。' }],
  }, { seed, playerAction: '回房休息' });
  assert.deepEqual(settled.present, ['乙'], 'alias resolves to canonical present');
  assert.equal(settled.characters['乙'].affinity, 88);
  assert.ok(!settled.residue?.['乙']?.length, 'residue never applies to non-looping');
  const nextDay = advanceDay(settled, {}, seed);
  assert.equal(nextDay.day, 2);
  assert.equal(nextDay.characters['乙'].affinity, 88);
  assert.equal(nextDay.characters['乙'].note, '同行而来，彼此最重要。');
  assert.equal(nextDay.characters['乙'].tier, null);
  assert.ok(nextDay.memories.some((m) => m.text.includes('挡了一杯酒')));
  assert.equal(nextDay.characters['乙'].correctionScar, undefined);
});

test('vanishing gate covers a declared companion present in the scene', () => {
  const seed = seedWith();
  const state = createInitialState(seed, { phase: 'journey', playerName: 'Guest' });
  const violations = settlementViolations(state, {
    narration: '客人独自走进酒馆，点了杯威士忌。',
  }, { seed, playerAction: '进酒馆', companions: ['乙'] });
  assert.ok(violations.some((v) => v.includes('同行连续性修正') && v.includes('乙')));
  const clean = settlementViolations(state, {
    narration: '乙跟在客人身边走进酒馆，抱臂打量四周。',
  }, { seed, playerAction: '进酒馆', companions: ['乙'] });
  assert.deepEqual(clean, []);
});

test('reception chat: everyone present may chat, absent and excluded may not', () => {
  const seed = seedWith();
  const state = createInitialState(seed, { phase: 'reception', playerName: 'Guest' });
  assert.deepEqual(receptionPresentNames(seed, state), ['甲', '乙']);
  assert.deepEqual(receptionChatTargets(seed, state), ['甲', '乙']);
  assert.equal(chatEligible(seed, state, '甲', { reception: true }), true);
  assert.equal(chatEligible(seed, state, '乙', { reception: true }), true);
  // 丙 is in the world but not in the reception scene.
  assert.equal(chatEligible(seed, state, '丙', { reception: true }), false);
  // chat.exclude is a hard gate in reception too, companion or not.
  const barred = seedWith({
    chat: { characters: [], exclude: ['乙'] },
  });
  assert.deepEqual(receptionChatTargets(barred, state), ['甲']);
  assert.equal(chatEligible(barred, state, '乙', { reception: true }), false);
  // Someone else a reception state marks present joins by the same rule.
  state.characters['丙'].present = true;
  state.present.push('丙');
  assert.deepEqual(receptionChatTargets(seed, state), ['甲', '乙', '丙']);
  assert.equal(chatEligible(seed, state, '丙', { reception: true }), true);
});

test('reception chat prompt: companion witnessed reception, did not say it', () => {
  const seed = seedWith();
  const state = createInitialState(seed, { phase: 'reception', playerName: '客人' });
  state.location = '大厅';
  const reception = {
    draft: { guestName: '客人', desireThreads: [] },
    history: [
      { role: 'receptionist', text: '欢迎来到这里。' },
      { role: 'guest', text: '我们一起来的。' },
    ],
    impression: '真诚',
  };
  const companion = buildChatPrompt(state, seed, {
    character: '乙', kind: 'opening', phaseLabel: '清晨', reception,
  });
  assert.match(companion.system, /乙|你就在他身边/);
  assert.match(companion.system, /甲 正在接待他/);
  assert.doesNotMatch(companion.system, /你就是正在接待他的同一个人/);
  // Reception lines stay attributed to the receptionist, and her
  // impression is not lent to the companion.
  assert.match(companion.user, /甲：欢迎来到这里。/);
  assert.doesNotMatch(companion.user, /乙：欢迎来到这里。/);
  assert.doesNotMatch(companion.user, /你对他的印象：真诚/);
  assert.match(companion.user, /present: 甲, 乙/);
  // The receptionist herself keeps the original framing and impression.
  const host = buildChatPrompt(state, seed, {
    character: '甲', kind: 'opening', phaseLabel: '清晨', reception,
  });
  assert.match(host.system, /你就是正在接待他的同一个人/);
  assert.match(host.user, /你对他的印象：真诚/);
  assert.match(host.user, /甲：欢迎来到这里。/);
});

test('reception chat reply runs dual-system like the journey', () => {
  const seed = seedWith();
  const state = createInitialState(seed, { phase: 'reception', playerName: '客人' });
  state.location = '大厅';
  state.promises.push({
    id: 'p1', from: '客人', to: '乙', text: '登车后陪她看日落', status: 'open', turn: 0,
  });
  const fast = buildChatFastPrompt(state, seed, {
    character: '乙', message: '还记得我答应你的事吗', phaseLabel: '清晨',
    reception: {
      draft: { guestName: '客人', desireThreads: [] },
      history: [{ role: 'receptionist', text: '欢迎。' }],
      impression: '真诚',
    },
  });
  assert.match(fast.user, /chatKind: fast/);
  assert.match(fast.user, /【乙 的精简核心】/);
  assert.match(fast.user, /【目录索引】/);
  assert.match(fast.user, /承诺账本/);
  assert.match(fast.system, /needDeep/);
  // Reception context rides the fast segment too.
  assert.match(fast.user, /【接待进度】尚未转场/);
  assert.match(fast.user, /甲：欢迎。/);
});

test('reception chat settlement: per-character ledgers, memory throttle per person', () => {
  const seed = seedWith();
  let state = createInitialState(seed, { phase: 'reception', playerName: '客人' });
  const settle = (name, memoryNote, storyMark) => {
    const out = applyChatSettlement(state, name, {
      segments: [{ emotion: 'happy', text: '记住了。' }],
      affinityDelta: 2,
      impression: `${name}的新印象`,
      promiseUpdates: [{
        action: 'add', from: '客人', to: name, text: `答应${name}的事`,
      }],
      memoryNote,
    }, {
      kind: 'reply', seed, guestText: '答应你', guestId: `g-${name}-${storyMark}`,
      replyId: `r-${name}-${storyMark}`, storyMark, phaseLabel: '清晨',
    });
    state = out.state;
    return out;
  };
  settle('乙', '乙记得客人先看向她。', 3);
  assert.equal(state.characters['乙'].affinity, 87);
  assert.equal(state.characters['乙'].note, '乙的新印象');
  assert.equal(state.characters['甲'].affinity, 0, 'host ledger untouched');
  assert.ok(state.promises.some((p) => p.to === '乙' && p.status === 'open'));
  assert.ok(state.memories.some(
    (m) => m.text.includes('乙记得') && m.characters.includes('乙')));
  // Same reception round, the other person still gets her memory.
  settle('甲', '甲记得客人带着同行者来。', 3);
  assert.ok(state.memories.some(
    (m) => m.text.includes('甲记得') && m.characters.includes('甲')));
  // Same person, same round: throttled; next reception round: allowed.
  const throttled = settle('乙', '乙又记了一件。', 3);
  assert.ok(throttled.rejected.some((r) => r.what === 'memoryNote'));
  settle('乙', '接待推进后乙记下的。', 5);
  assert.ok(state.memories.some((m) => m.text.includes('接待推进后')));
  // Chat never advances the world.
  assert.equal(state.turn, 0);
  assert.equal(state.day, 1);
});

test('reception prompt carries companion ledger and her own chat lines', () => {
  const seed = seedWith();
  const { user } = buildReceptionPrompt(seed, {
    history: [], message: '继续吧', draft: {}, turnCount: 2,
    receptionist: { affinity: 1, deviation: 0, tier: '脚本', memories: [] },
    companions: [{
      name: '乙', affinity: 87, note: '嘴硬心软地等着',
      memories: ['乙记得客人先看向她。'],
      chatLines: ['客人：登车后陪你看日落。', '乙：记住了，不许忘。'],
    }],
  });
  assert.match(user, /乙 的状态（引擎层）：好感 87，对玩家的印象：嘴硬心软地等着/);
  assert.match(user, /乙 记住的事：乙记得客人先看向她。/);
  assert.match(user, /【刚才 乙 与玩家近距离交谈里说过的话】/);
  assert.match(user, /乙：记住了，不许忘。/);
});

test('reception input is in-world speech/action, not an answer form', () => {
  const seed = seedWith();
  const { system, user } = buildReceptionPrompt(seed, {
    history: [
      { role: 'receptionist', text: '你想成为什么样的人？' },
      { role: 'guest', text: '乙，你觉得呢？' },
      { role: 'receptionist', speaker: '乙', text: '问我干嘛，你自己选。' },
    ],
    message: '乙，走，陪我去窗边看看。',
    draft: {}, turnCount: 3,
    receptionist: { affinity: 0, deviation: 0, tier: '脚本', memories: [] },
  });
  // Addressee inferred from context; receptionist may wait aside;
  // flow judged by the scene, never forced back to her question.
  assert.match(system, /不是对接待者问题的答卷/);
  assert.match(system, /收话人由称呼、语境/);
  assert.match(system, /可以在旁等候/);
  assert.match(system, /不强行把话题拉回接待问题/);
  assert.match(system, /纯行动输入就演出行动/);
  assert.match(system, /玩家没回答接待者的话不卡死、不重复追问同一问题/);
  assert.match(system, /当在场任何人向玩家提问/);
  // History attribution: the companion's line is hers.
  assert.match(user, /甲：你想成为什么样的人？/);
  assert.match(user, /乙：问我干嘛，你自己选。/);
  assert.match(user, /在场：甲、乙（speaker 取这里的 canonical name）/);
  assert.match(user, /【玩家这一次言行】/);
});
