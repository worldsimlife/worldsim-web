import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, buildPrompt, applySettlement, advanceDay,
  buildChatPrompt, residueOf, sanitizeResidueTrace,
} from '../index.js';

const seed = {
  pack: { id: 'westworld', reception: { character: 'Angela' }, theme: {} },
  characters: [
    { name: 'Angela', identity: '迎宾员', tier: '脚本', publicArchive: 'A' },
    { name: 'Dolores', identity: '农场主之女', tier: '漂移', publicArchive: 'D' },
    { name: 'Maeve', identity: '酒馆老板娘', tier: '觉醒', publicArchive: 'M' },
    { name: 'Ford', identity: '造物主', tier: null, publicArchive: 'F' },
  ],
  regions: [{ name: 'Sweetwater', publicArchive: '镇' }],
  interlocks: [],
};

const state = (overrides = {}) => {
  const s = createInitialState(seed, { playerName: 'Guest' });
  return {
    ...s, phase: 'journey', location: 'Sweetwater', timeOfDay: '夜晚',
    turn: 10, day: 3, present: ['Angela', 'Dolores'],
    characters: {
      ...s.characters,
      Angela: { ...s.characters.Angela, present: true },
      Dolores: { ...s.characters.Dolores, present: true },
    },
    memories: [
      { turn: 5, day: 2, text: '旧日原始记忆：Guest 在车站给了 Dolores 一把钥匙', characters: ['Dolores'] },
      { turn: 9, day: 3, text: '今日原始记忆：Guest 陪 Angela 看了日落', characters: ['Angela'] },
    ],
    ...overrides,
  };
};

const crossDay = (overrides = {}) => ({
  narration: '夜深了，镇子沉进黑暗，新的一天在远处醒来。',
  options: ['睡下', '守夜', '散步'],
  advanceDay: true,
  ...overrides,
});

test('residue: cross-day settlement writes one entry per looping character who shared today', () => {
  const { state: next, applied } = applySettlement(state(), crossDay({
    residueUpdates: [
      { character: 'Angela', residueFragment: '一个客人陪她看了日落，好像答应过什么。', residueTrace: '记不清了，只剩暖意。' },
      { character: 'Ford', residueFragment: '不该写', residueTrace: '不该写' },
    ],
  }), { seed });
  assert.equal(residueOf(next, 'Angela').length, 1);
  assert.equal(residueOf(next, 'Angela')[0].day, 3);
  assert.equal(residueOf(next, 'Angela')[0].trace, '记不清了，只剩暖意。');
  // Dolores shared today (present) but the model omitted her: fallback.
  assert.equal(residueOf(next, 'Dolores').length, 1);
  // Non-looping and absent awakened characters get nothing.
  assert.equal(residueOf(next, 'Ford').length, 0);
  assert.equal(residueOf(next, 'Maeve').length, 0);
  assert.ok(applied.includes('residue:Angela'));
  // Raw memories untouched.
  assert.equal(next.memories.length, 2);
  const rolled = advanceDay(next);
  assert.equal(rolled.day, 4);
  assert.equal(residueOf(rolled, 'Angela').length, 1);
});

test('residue: no cross-day, no residue', () => {
  const { state: next } = applySettlement(state(), {
    narration: '正午。', options: ['a', 'b', 'c'],
    residueUpdates: [{ character: 'Angela', residueFragment: 'x', residueTrace: 'y' }],
  }, { seed });
  assert.equal(residueOf(next, 'Angela').length, 0);
});

test('residue trace gate: backwards tiers fall back to generic trace', () => {
  const fragment = '一个客人陪她看了日落。';
  // Trace longer than fragment (written backwards).
  assert.equal(
    sanitizeResidueTrace('她清楚记得那个客人在黄昏陪她看了很久的日落，还说了许多话', fragment, ['Angela', 'Guest']),
    '记不清了，只剩一点模糊的熟悉感。',
  );
  // Trace over 40 chars.
  assert.equal(sanitizeResidueTrace('记'.repeat(41), fragment.repeat(10), []),
    '记不清了，只剩一点模糊的熟悉感。');
  // Trace naming a person.
  assert.equal(sanitizeResidueTrace('记得 Guest 的脸', fragment, ['Guest']),
    '记不清了，只剩一点模糊的熟悉感。');
  // Proper trace passes.
  assert.equal(sanitizeResidueTrace('记不清了，只剩暖意。', fragment, ['Guest']),
    '记不清了，只剩暖意。');
  // End to end: model writes them backwards, ledger stores generic.
  const { state: next } = applySettlement(state(), crossDay({
    residueUpdates: [{
      character: 'Angela',
      residueFragment: '暖意。',
      residueTrace: '她清楚记得 Guest 在黄昏陪她看了日落并许下承诺',
    }],
  }), { seed });
  assert.equal(residueOf(next, 'Angela')[0].trace, '记不清了，只剩一点模糊的熟悉感。');
});

test('residue feeding: script reads trace, drift fragment, awakened raw + timeline', () => {
  const s = state({
    day: 4,
    residue: {
      Angela: [{ day: 3, fragment: 'ANGELA-FRAGMENT', trace: 'ANGELA-TRACE' }],
      Dolores: [{ day: 3, fragment: 'DOLORES-FRAGMENT', trace: 'DOLORES-TRACE' }],
      Maeve: [{ day: 3, fragment: 'MAEVE-FRAGMENT', trace: 'MAEVE-TRACE' }],
    },
    present: ['Angela', 'Dolores', 'Maeve'],
  });
  s.characters.Maeve.present = true;
  const { user } = buildPrompt(s, seed, '看着她们');
  assert.ok(user.includes('ANGELA-TRACE') && !user.includes('ANGELA-FRAGMENT'));
  assert.ok(user.includes('DOLORES-FRAGMENT') && !user.includes('DOLORES-TRACE'));
  assert.ok(user.includes('MAEVE-FRAGMENT'));
  // Drift no longer reads past raw memories; today's raw still fed.
  assert.ok(!user.includes('旧日原始记忆'));
  // Chat feeding follows the same gate.
  const chat = buildChatPrompt(s, seed, { character: 'Dolores', kind: 'reply', message: '你记得吗' });
  assert.ok(chat.user.includes('DOLORES-FRAGMENT'));
  assert.ok(!chat.user.includes('旧日原始记忆'));
  const chatA = buildChatPrompt(s, seed, { character: 'Angela', kind: 'reply', message: '你记得吗' });
  assert.ok(chatA.user.includes('ANGELA-TRACE') && !chatA.user.includes('ANGELA-FRAGMENT'));
});

test('residue merge: 14 fragments fold oldest 7 into head, recent 7 stay', () => {
  const ledger = Array.from({ length: 13 }, (_, i) => ({
    day: i + 1, fragment: `碎片${i + 1}号的重要事`, trace: '残痕。',
  }));
  const s = state({ day: 14, residue: { Dolores: ledger } });
  const { state: next } = applySettlement(s, crossDay({
    residueUpdates: [{
      character: 'Dolores',
      residueFragment: '第十四天的碎片，重要的人又出现了。',
      residueTrace: '记不清了。',
      mergedResidueFragment: '更早的日子融成一片，只剩一个人的影子反复出现。',
      mergedResidueTrace: '之前都记不清了。',
    }],
  }), { seed });
  const list = residueOf(next, 'Dolores');
  assert.equal(list.length, 8); // head + recent 7
  assert.equal(list[0].merged, true);
  assert.equal(list[0].throughDay, 7);
  assert.equal(list[0].fragment, '更早的日子融成一片，只剩一个人的影子反复出现。');
  assert.equal(list[0].trace, '之前都记不清了。');
  assert.deepEqual(list.slice(1).map((e) => e.day), [8, 9, 10, 11, 12, 13, 14]);
  // Raw memories never deleted by compaction.
  assert.equal(next.memories.length, 2);
});

test('residue merge: second cycle folds into existing head', () => {
  const ledger = [
    { merged: true, throughDay: 7, fragment: '旧总残痕碎片版', trace: '旧残痕。' },
    ...Array.from({ length: 13 }, (_, i) => ({
      day: i + 8, fragment: `碎片${i + 8}号`, trace: '残痕。',
    })),
  ];
  const s = state({ day: 21, residue: { Dolores: ledger } });
  const { state: next } = applySettlement(s, crossDay({
    residueUpdates: [{
      character: 'Dolores',
      residueFragment: '第二十一天的碎片，影子更清晰了。',
      residueTrace: '记不清了。',
      mergedResidueFragment: '总残痕更新：影子沉淀成一种确信。',
      mergedResidueTrace: '之前都记不清了。',
    }],
  }), { seed });
  const list = residueOf(next, 'Dolores');
  assert.equal(list.length, 8);
  assert.equal(list[0].throughDay, 14);
  assert.deepEqual(list.slice(1).map((e) => e.day), [15, 16, 17, 18, 19, 20, 21]);
});

test('residue: fork snapshot carries the ledger, branches do not cross', () => {
  const { state: next } = applySettlement(state(), crossDay({
    residueUpdates: [{
      character: 'Angela',
      residueFragment: '一个客人陪她看了日落，好像答应过什么。',
      residueTrace: '记不清了，只剩暖意。',
    }],
  }), { seed });
  // Snapshot = serialized state (server gzips this per turn).
  const snapshot = JSON.parse(JSON.stringify(advanceDay(next)));
  const fork = structuredClone(snapshot);
  fork.residue.Angela.push({ day: 4, fragment: '分叉里的事', trace: '残痕。' });
  assert.equal(residueOf(snapshot, 'Angela').length, 1);
  assert.equal(residueOf(fork, 'Angela').length, 2);
  // Legacy state without the ledger gains an empty one at rollover.
  const legacy = state(); delete legacy.residue;
  assert.deepEqual(advanceDay(legacy).residue, {});
});
