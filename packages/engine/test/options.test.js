// Options chat watermark: one integer seq, compared at option load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, applySettlement, applyChatSettlement,
  chatSeqOf, freshChatSince, optionsStale, buildOptionsPrompt,
  normalizeOptions,
} from '../index.js';

const seed = {
  pack: { id: 'westworld', reception: { character: 'Angela' }, theme: {} },
  characters: [
    { name: 'Angela', identity: '迎宾员', tier: '脚本', publicArchive: 'A', engineArchive: '' },
    { name: 'Dolores', identity: '农场主之女', tier: '漂移', publicArchive: 'D', engineArchive: '' },
  ],
  regions: [],
  interlocks: [],
};

function journey() {
  const s = createInitialState(seed, { playerName: 'Guest' });
  return {
    ...s, phase: 'journey', location: 'Sweetwater', timeOfDay: 'noon',
    turn: 3, present: ['Dolores'],
    options: ['和她交谈', '观察街道', '走进酒馆'],
  };
}

const chatReply = (text) => ({ segments: [{ emotion: 'happy', text }] });

test('no fresh chat: options current, nothing to regenerate', () => {
  const s = journey();
  assert.equal(optionsStale(s), false);
  assert.deepEqual(freshChatSince(s), []);
});

test('chat after options: stale, fresh lines carried in full', () => {
  let s = journey();
  s = applyChatSettlement(s, 'Dolores', chatReply('明早我陪你去车站。'), {
    kind: 'reply', guestText: '明早陪我去车站，好吗？', replyId: 'r1', guestId: 'g1',
  }).state;
  assert.equal(s.chatSeq, 2);
  assert.deepEqual(s.chat.Dolores.messages.map((m) => m.seq), [1, 2]);
  assert.equal(optionsStale(s), true);
  const fresh = freshChatSince(s);
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].character, 'Dolores');
  assert.deepEqual(fresh[0].messages.map((m) => m.text),
    ['明早陪我去车站，好吗？', '明早我陪你去车站。']);
});

test('watermark advanced to covered seq: same chat never re-triggers', () => {
  let s = journey();
  s = applyChatSettlement(s, 'Dolores', chatReply('好。'), {
    kind: 'reply', guestText: '陪我去？', replyId: 'r1', guestId: 'g1',
  }).state;
  // What refreshOptions stores after regenerating.
  s = { ...s, optionsChatSeq: chatSeqOf(s) };
  assert.equal(optionsStale(s), false);
  // A later chat is fresh again, and only the later part.
  s = applyChatSettlement(s, 'Angela', chatReply('你回来了。'), {
    kind: 'opening', replyId: 'r2',
  }).state;
  const fresh = freshChatSince(s);
  assert.deepEqual(fresh.map((f) => f.character), ['Angela']);
});

test('settlement options cover chat echoed into that turn', () => {
  let s = journey();
  s = applyChatSettlement(s, 'Dolores', chatReply('好。'), {
    kind: 'reply', guestText: '陪我去？', replyId: 'r1', guestId: 'g1',
  }).state;
  assert.equal(optionsStale(s), true);
  s = applySettlement(s, {
    narration: '正午的日光落在木板路上。',
    options: ['就按刚才答应的来', '观察街道', '走进酒馆'],
  }, { seed }).state;
  assert.equal(s.optionsChatSeq, 2);
  assert.equal(optionsStale(s), false);
});

test('legacy journey without watermark: current-turn chat is fresh, older is covered', () => {
  const s = journey();
  delete s.optionsChatSeq;
  delete s.chatSeq;
  s.chat = {
    Dolores: {
      messages: [
        { id: 'a', role: 'guest', text: '旧话', turn: 2 },
        { id: 'b', role: 'character', segments: [{ emotion: 'neutral', text: '旧答' }], turn: 2 },
      ],
      lastChatAt: null,
    },
  };
  assert.equal(optionsStale(s), false);
  s.chat.Dolores.messages.push(
    { id: 'c', role: 'guest', text: '新话', turn: 3 });
  assert.equal(optionsStale(s), true);
  assert.deepEqual(freshChatSince(s)[0].messages.map((m) => m.text), ['新话']);
  // First stamped message continues above the legacy count.
  const next = applyChatSettlement(s, 'Dolores', chatReply('嗯。'), {
    kind: 'opening', replyId: 'r9',
  }).state;
  assert.equal(next.chatSeq, 4);
});

test('seq only rises: trimming and fork snapshots keep the comparison sound', () => {
  let s = journey();
  for (let i = 0; i < 130; i += 1) {
    s = applyChatSettlement(s, 'Dolores', chatReply(`第${i}句。`), {
      kind: 'reply', guestText: `问${i}`, replyId: `r${i}`, guestId: `g${i}`,
    }).state;
  }
  assert.equal(s.chat.Dolores.messages.length, 240);
  assert.equal(s.chatSeq, 260);
  const fork = structuredClone(s);
  fork.optionsChatSeq = chatSeqOf(fork);
  assert.equal(optionsStale(fork), false);
  const continued = applyChatSettlement(fork, 'Dolores', chatReply('新一句。'), {
    kind: 'opening', replyId: 'r-new',
  }).state;
  assert.equal(continued.chatSeq, 261);
  assert.equal(optionsStale(continued), true);
});

test('options prompt carries scene, fresh chat, promises and old options', () => {
  let s = journey();
  s.promises = [{ id: 'p1', from: 'Dolores', to: 'Guest', text: '明早陪他去车站', status: 'open' }];
  s = applyChatSettlement(s, 'Dolores', chatReply('明早我陪你去。'), {
    kind: 'reply', guestText: '明早陪我去？', replyId: 'r1', guestId: 'g1',
  }).state;
  const { system, user } = buildOptionsPrompt(s, seed, {
    narration: '正午的街道很安静。',
    fresh: freshChatSince(s),
    currentOptions: s.options,
  });
  assert.match(system, /只写选项，不推进时间/);
  assert.match(user, /正午的街道很安静/);
  assert.match(user, /明早我陪你去/);
  assert.match(user, /明早陪他去车站/);
  assert.match(user, /和她交谈/);
});

test('normalizeOptions: exactly three distinct, padded', () => {
  assert.deepEqual(normalizeOptions(['甲', '甲', '乙'], seed).slice(0, 2), ['甲', '乙']);
  assert.equal(normalizeOptions([], seed).length, 3);
  assert.equal(normalizeOptions(['甲', '乙', '丙', '丁'], seed).length, 3);
});
