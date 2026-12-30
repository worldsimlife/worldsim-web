// refreshOptions: judged at option presentation. No fresh chat =
// no model call; fresh chat regenerates options only; failure keeps
// the old options and the old watermark.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createUiActions } from '../src/ui-actions.js';
import * as engine from '../../engine/index.js';

const seed = {
  pack: {
    id: 'westworld', language: 'zh-CN',
    reception: { character: 'Angela', initialScene: { location: 'Welcome Center', timeOfDay: 'morning', title: '接待大厅' } },
    theme: {},
  },
  characters: [
    { name: 'Angela', identity: '迎宾员', tier: '脚本', publicArchive: 'A', engineArchive: '' },
    { name: 'Dolores', identity: '农场主之女', tier: '漂移', publicArchive: 'D', engineArchive: '' },
  ],
  regions: [],
  interlocks: [],
};

function fixture(complete) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-options-'));
  const db = openDb(dir);
  const ts = new Date().toISOString();
  let state = engine.createInitialState(seed, { playerName: 'Guest' });
  state = {
    ...state, phase: 'journey', location: 'Sweetwater', timeOfDay: 'noon',
    turn: 3, present: ['Dolores'],
    options: ['和她交谈', '观察街道', '走进酒馆'],
  };
  db.prepare(
    `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at)
     VALUES ('j1', 'westworld', 'Guest', 'journey', ?, ?, ?)`,
  ).run(JSON.stringify(state), ts, ts);
  db.prepare(
    `INSERT INTO turns (id, journey_id, turn_no, action, narration, options_json,
       day, time_of_day, scene_title, location, created_at)
     VALUES ('t3', 'j1', 3, '', '正午的街道很安静。', ?, 1, 'noon', '正午', 'Sweetwater', ?)`,
  ).run(JSON.stringify(state.options), ts);
  const actions = createUiActions({
    db, engine, complete,
    loadSeed: () => seed,
    syncCommit: null,
    generateImage: null,
    loadPackAsset: () => null,
  });
  const chat = () => {
    const row = db.prepare('SELECT state_json FROM journeys WHERE id = ?').get('j1');
    const next = engine.applyChatSettlement(JSON.parse(row.state_json), 'Dolores', {
      segments: [{ emotion: 'happy', text: '明早我陪你去车站。' }],
    }, { kind: 'reply', guestText: '明早陪我去车站？', replyId: 'r1', guestId: 'g1' }).state;
    db.prepare('UPDATE journeys SET state_json = ? WHERE id = ?')
      .run(JSON.stringify(next), 'j1');
  };
  const stateOf = () => JSON.parse(
    db.prepare('SELECT state_json FROM journeys WHERE id = ?').get('j1').state_json);
  return { db, actions, chat, stateOf };
}

test('no fresh chat: no model call, options untouched', async () => {
  let calls = 0;
  const { actions } = fixture(async () => { calls += 1; return { options: [] }; });
  const out = await actions.refreshOptions({ journeyId: 'j1' });
  assert.equal(calls, 0);
  assert.equal(out.refreshed, false);
  assert.deepEqual(out.choices, ['和她交谈', '观察街道', '走进酒馆']);
});

test('fresh chat: options regenerated, watermark advanced, no repeat', async () => {
  let calls = 0;
  const { db, actions, chat, stateOf } = fixture(async (messages, schema) => {
    calls += 1;
    assert.equal(schema.title, 'WorldSimOptions');
    assert.match(messages.user, /明早我陪你去车站/);
    return { options: ['就按刚才答应的来', '先看看街道', '问她还算不算数'] };
  });
  chat();
  const detail = await actions.getJourney({ id: 'j1' });
  assert.equal(detail.optionsStale, true);
  const out = await actions.refreshOptions({ journeyId: 'j1' });
  assert.equal(out.refreshed, true);
  assert.deepEqual(out.choices, ['就按刚才答应的来', '先看看街道', '问她还算不算数']);
  const state = stateOf();
  assert.deepEqual(state.options, out.choices);
  assert.equal(state.optionsChatSeq, state.chatSeq);
  assert.equal(state.turn, 3);
  const turn = db.prepare('SELECT options_json FROM turns WHERE journey_id = ? AND turn_no = 3').get('j1');
  assert.deepEqual(JSON.parse(turn.options_json), out.choices);
  const again = await actions.refreshOptions({ journeyId: 'j1' });
  assert.equal(again.refreshed, false);
  assert.equal(calls, 1);
});

test('generation failure: old options and watermark kept', async () => {
  const { actions, chat, stateOf } = fixture(async () => { throw new Error('provider down'); });
  chat();
  const out = await actions.refreshOptions({ journeyId: 'j1' });
  assert.equal(out.refreshed, false);
  assert.deepEqual(out.choices, ['和她交谈', '观察街道', '走进酒馆']);
  assert.equal(stateOf().optionsChatSeq, 0);
});

test('reception: fresh chat regenerates choices once', async () => {
  let calls = 0;
  const { db, actions } = fixture(async () => {
    calls += 1;
    return { options: ['就按刚才说的来', '先看看大厅', '再问她一句'] };
  });
  const ts = new Date().toISOString();
  const sessionState = {
    angela: { affinity: 0, deviation: 0, tier: '脚本', memories: [], note: '', dilemma: '' },
    chat: {
      messages: [
        { id: 'g1', role: 'guest', text: '陪我多留一会儿？', seq: 1 },
        { id: 'r1', role: 'character', segments: [{ emotion: 'happy', text: '好，多留一会儿。' }], seq: 2 },
      ],
      lastChatAt: ts, storyMark: 2,
    },
    promises: [], results: {}, chatSeq: 2, choicesChatSeq: 0,
  };
  db.prepare(
    `INSERT INTO reception_sessions (id, journey_id, phase, state_json, created_at, updated_at)
     VALUES ('s1', NULL, 'reception', ?, ?, ?)`,
  ).run(JSON.stringify(sessionState), ts, ts);
  const args = {
    reception: {
      sessionId: 's1', choices: ['旧选项一', '旧选项二', '旧选项三'],
      draft: {}, history: [{ role: 'angela', text: '欢迎。' }], impression: '无',
    },
  };
  const out = await actions.refreshOptions(args);
  assert.equal(out.refreshed, true);
  assert.deepEqual(out.choices, ['就按刚才说的来', '先看看大厅', '再问她一句']);
  const again = await actions.refreshOptions(args);
  assert.equal(again.refreshed, false);
  assert.equal(calls, 1);
});

test('boarding carries the reception chat seq counter into the journey', async () => {
  const { db, actions } = fixture(async () => ({
    narration: '列车缓缓启动。',
    options: ['望向窗外', '整理行装', '和邻座搭话'],
    present: [],
  }));
  const ts = new Date().toISOString();
  // Counter far above the surviving message count (history trimmed):
  // a reset counter would leave the watermark behind the seqs.
  const sessionState = {
    angela: { affinity: 0, deviation: 0, tier: '脚本', memories: [], note: '', dilemma: '' },
    chat: {
      messages: [
        { id: 'g300', role: 'guest', text: '登车吧。', seq: 299 },
        { id: 'r300', role: 'character', segments: [{ emotion: 'happy', text: '好。' }], seq: 300 },
      ],
      lastChatAt: ts, storyMark: 2,
    },
    promises: [], results: {}, chatSeq: 300, choicesChatSeq: 300,
  };
  db.prepare(
    `INSERT INTO reception_sessions (id, journey_id, phase, state_json, created_at, updated_at)
     VALUES ('s-board', NULL, 'reception', ?, ?, ?)`,
  ).run(JSON.stringify(sessionState), ts, ts);
  const detail = await actions.startJourney({
    guestName: 'Guest', hat: 'white', identity: 'gunslinger',
    receptionSessionId: 's-board',
  });
  assert.equal(detail.optionsStale, false);
  const row = db.prepare('SELECT state_json FROM journeys WHERE id = ?')
    .get(detail.journey.id);
  const state = JSON.parse(row.state_json);
  assert.equal(state.chatSeq, 300);
  assert.equal(state.optionsChatSeq, 300);
});
