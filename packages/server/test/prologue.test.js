// Prologue chapter: the reception dialogue verbatim boards with the
// journey (startJourney prologueMessages) and the chronicle reads it
// as day 0, ahead of day 1 — not counted as a scene, searchable as
// idx -1, carried by forks and save-loads, deleted with the journey.
// Journeys boarded without it show no prologue and no invented recap.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDb } from '../src/db.js';
import { createPackStore } from '../src/packs.js';
import { createUiActions } from '../src/ui-actions.js';
import * as engine from '../../engine/index.js';

const packsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packs',
);

const MESSAGES = [
  { role: 'receptionist', text: '欢迎来到西部世界。我是安吉拉，紫水晶胸针是我的记号。' },
  { role: 'guest', text: '我叫星回，想做个枪手。' },
  { role: 'receptionist', text: '枪手好啊。白帽子还是黑帽子？' },
];

// Read back, each line carries its speaker label: stored lines from
// before speaker attribution are the receptionist's; the guest's
// lines carry none.
const LABELLED = [
  { ...MESSAGES[0], speakerLabel: '安吉拉' },
  { ...MESSAGES[1], speakerLabel: null },
  { ...MESSAGES[2], speakerLabel: '安吉拉' },
];

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-prologue-'));
  const db = openDb(dir);
  const packStore = createPackStore(packsDir);
  const actions = createUiActions({
    db,
    engine,
    complete: async () => ({ narration: '列车进站，甜水镇在晨光里。', options: ['下车'] }),
    loadSeed: (packId) => packStore.loadSeed(packId),
    loadTheme: (packId) => packStore.loadTheme(packId),
    defaultPackId: 'westworld',
    syncCommit: null,
    generateImage: null,
    loadPackAsset: () => null,
  });
  return { db, actions };
}

async function board(actions, extra = {}) {
  const detail = await actions.startJourney({
    guestName: '星回',
    prologueMessages: MESSAGES,
    ...extra,
  });
  return detail.journey.id;
}

test('prologue boards with the journey and reads back at day 0', async () => {
  const { actions } = fixture();
  const journeyId = await board(actions);
  const batch = await actions.getChronicleTurns({ journeyId, day: 0, limit: 12 });
  assert.equal(batch.hasPrologue, true);
  assert.deepEqual(batch.prologue.messages, LABELLED);
  assert.equal(batch.prologue.receptionName, '安吉拉');
  assert.equal(batch.prologue.playerName, '星回');
  assert.equal(batch.turns[0].idx, 0);
  // Not a scene: totals and the day index count turns only.
  assert.equal(batch.total, 1);
  assert.deepEqual(batch.days.map((d) => d.day), [1]);
});

test('prologue text only rides batches that reach the first scene', async () => {
  const { db, actions } = fixture();
  const journeyId = await board(actions);
  const ts = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO turns (id, journey_id, turn_no, action, narration, options_json, day, time_of_day, scene_title, location, created_at)
     VALUES (?, ?, ?, '', ?, '[]', 1, '夜晚', '幕', '镇上', ?)`,
  );
  for (let i = 1; i < 30; i += 1) insert.run(`t${i}`, journeyId, i, `第${i}幕`, ts);
  const latest = await actions.getChronicleTurns({ journeyId, limit: 12 });
  assert.equal(latest.hasPrologue, true);
  assert.equal(latest.prologue, null);
  assert.equal(latest.total, 30);
  const head = await actions.getChronicleTurns({ journeyId, beforeIdx: 5, limit: 12 });
  assert.deepEqual(head.prologue.messages, LABELLED);
});

test('chronicle search hits the prologue as idx -1', async () => {
  const { actions } = fixture();
  const journeyId = await board(actions);
  const hits = await actions.searchChronicle({ journeyId, query: '紫水晶胸针' });
  assert.equal(hits.total, 1);
  assert.equal(hits.hits[0].idx, -1);
  assert.equal(hits.hits[0].day, 0);
  assert.equal(hits.hits[0].snippet.hit, '紫水晶胸针');
  const none = await actions.searchChronicle({ journeyId, query: '不存在的词' });
  assert.equal(none.total, 0);
});

test('fork and save-load carry the prologue; delete removes it', async () => {
  const { db, actions } = fixture();
  const journeyId = await board(actions);

  const fork = await actions.forkJourney({ journeyId, turnNo: 0 });
  const forkBatch = await actions.getChronicleTurns({ journeyId: fork.journey.id, day: 0 });
  assert.deepEqual(forkBatch.prologue.messages, LABELLED);

  const { save } = await actions.saveGame({ journeyId, name: '存档' });
  const loaded = await actions.loadSave({ saveId: save.id });
  const loadedBatch = await actions.getChronicleTurns({ journeyId: loaded.journey.id, day: 0 });
  assert.deepEqual(loadedBatch.prologue.messages, LABELLED);

  await actions.deleteJourney({ journeyId });
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM journeys WHERE id = ?').get(journeyId).n,
    0,
  );
  await assert.rejects(() => actions.getChronicleTurns({ journeyId, day: 0 }));
});

test('journey boarded without prologue shows none, counts unchanged', async () => {
  const { actions } = fixture();
  const detail = await actions.startJourney({ guestName: '旧客' });
  const batch = await actions.getChronicleTurns({ journeyId: detail.journey.id, day: 0 });
  assert.equal(batch.hasPrologue, false);
  assert.equal(batch.prologue, null);
  assert.equal(batch.total, 1);
  assert.equal(batch.turns[0].idx, 0);
  const hits = await actions.searchChronicle({ journeyId: detail.journey.id, query: '紫水晶' });
  assert.equal(hits.total, 0);
});

test('malformed prologue messages are dropped, verbatim kept', async () => {
  const { actions } = fixture();
  const detail = await actions.startJourney({
    guestName: '星回',
    prologueMessages: [
      { role: 'angela', text: '开场白。' },
      { role: 'narrator', text: '不该进来' },
      { role: 'guest', text: '   ' },
      { role: 'guest' },
      'junk',
      { role: 'guest', text: '好。' },
    ],
  });
  const batch = await actions.getChronicleTurns({ journeyId: detail.journey.id, day: 0 });
  // The legacy 'angela' role normalizes to 'receptionist' on read.
  assert.deepEqual(batch.prologue.messages, [
    { role: 'receptionist', text: '开场白。', speakerLabel: '安吉拉' },
    { role: 'guest', text: '好。', speakerLabel: null },
  ]);
});
