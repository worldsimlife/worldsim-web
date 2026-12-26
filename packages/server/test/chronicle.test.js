// Chronicle paging: a 300-scene journey must open with one batch,
// page by cursor in both directions, jump by day / around a scene,
// search server-side, and carry still ids (not image bytes) with
// each batch — the image itself is fetched per scene on demand.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDb } from '../src/db.js';
import { createUiActions } from '../src/ui-actions.js';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-chronicle-'));
  const db = openDb(dir);
  const ts = new Date().toISOString();
  db.prepare(
    `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at)
     VALUES ('j1', 'westworld', 'Guest', 'journey', '{}', ?, ?)`,
  ).run(ts, ts);
  const insert = db.prepare(
    `INSERT INTO turns (id, journey_id, turn_no, client_turn_id, action, narration,
       options_json, day, time_of_day, scene_title, location, created_at, state_gz)
     VALUES (?, 'j1', ?, NULL, ?, ?, '[]', ?, ?, ?, ?, ?, ?)`,
  );
  for (let i = 0; i < 300; i += 1) {
    const day = Math.floor(i / 20) + 1;
    insert.run(
      `t${i}`, i,
      i === 42 ? '把黄铜钥匙交给 Angela' : `第${i}幕的行动`,
      i === 42
        ? 'Angela 接过黄铜钥匙，笑意藏不住。'
        : `第${i}幕的叙事，镇上的风照常吹。`,
      day,
      i < 10 ? '清晨' : i % 20 < 10 ? '07:30' : '21:15',
      `第${i}幕`,
      i % 2 ? 'Mariposa 酒馆' : '甜水镇主街',
      ts,
      i % 3 === 0 ? Buffer.from('snap') : null,
    );
  }
  // Current stills on two scenes; an older replaced one must not show.
  const img = db.prepare(
    `INSERT INTO turn_images (id, journey_id, turn_no, mime, data, prompt, is_current, created_at)
     VALUES (?, 'j1', ?, 'image/webp', ?, '', ?, ?)`,
  );
  img.run('still-old', 295, Buffer.from('old'), 0, ts);
  img.run('still-295', 295, Buffer.from('webp-bytes-295'), 1, ts);
  img.run('still-10', 10, Buffer.from('webp-bytes-10'), 1, ts);

  const actions = createUiActions({
    db,
    engine: {},
    complete: async () => ({}),
    loadSeed: () => ({ pack: { language: 'zh-CN', reception: {} } }),
    syncCommit: null,
    generateImage: null,
    loadPackAsset: () => null,
  });
  return { db, actions, dir };
}

test('chronicle opens with the latest batch only', async () => {
  const { actions } = fixture();
  const batch = await actions.getChronicleTurns({ journeyId: 'j1', limit: 12 });
  assert.equal(batch.total, 300);
  assert.equal(batch.turns.length, 12);
  assert.equal(batch.turns[0].idx, 288);
  assert.equal(batch.turns[11].idx, 299);
  assert.equal(batch.hasEarlier, true);
  assert.equal(batch.hasLater, false);
  assert.equal(batch.days.length, 15);
  assert.deepEqual(batch.days[0], { day: 1, count: 20, firstIdx: 0 });
  assert.equal(batch.prev.day, 15);
});

test('chronicle pages by cursor in both directions', async () => {
  const { actions } = fixture();
  const earlier = await actions.getChronicleTurns({ journeyId: 'j1', beforeIdx: 288, limit: 12 });
  assert.deepEqual(earlier.turns.map((t) => t.idx), [276, 277, 278, 279, 280, 281, 282, 283, 284, 285, 286, 287]);
  const later = await actions.getChronicleTurns({ journeyId: 'j1', afterIdx: 287, limit: 12 });
  assert.equal(later.turns[0].idx, 288);
  assert.equal(later.turns.length, 12);
  const head = await actions.getChronicleTurns({ journeyId: 'j1', beforeIdx: 5, limit: 12 });
  assert.deepEqual(head.turns.map((t) => t.idx), [0, 1, 2, 3, 4]);
  assert.equal(head.hasEarlier, false);
  assert.equal(head.prev, null);
});

test('chronicle jumps around a scene and by day', async () => {
  const { actions } = fixture();
  const around = await actions.getChronicleTurns({ journeyId: 'j1', aroundIdx: 42, limit: 12 });
  assert.equal(around.turns[0].idx, 40);
  assert.ok(around.turns.some((t) => t.idx === 42));
  const byDay = await actions.getChronicleTurns({ journeyId: 'j1', day: 3, limit: 12 });
  assert.equal(byDay.turns[0].idx, 38);
  assert.ok(byDay.turns.some((t) => t.day === 3));
  const tail = await actions.getChronicleTurns({ journeyId: 'j1', aroundIdx: 299, limit: 12 });
  assert.equal(tail.turns.length, 12);
  assert.equal(tail.turns[11].idx, 299);
});

test('chronicle search runs server-side with snippets', async () => {
  const { actions } = fixture();
  const hits = await actions.searchChronicle({ journeyId: 'j1', query: '黄铜钥匙' });
  assert.equal(hits.total, 1);
  assert.equal(hits.hits[0].idx, 42);
  assert.equal(hits.hits[0].snippet.hit, '黄铜钥匙');
  const byDay = await actions.searchChronicle({ journeyId: 'j1', query: '第3天', limit: 5 });
  assert.equal(byDay.total, 20);
  assert.equal(byDay.hits.length, 5);
  const paged = await actions.searchChronicle({ journeyId: 'j1', query: '第3天', limit: 5, offset: 5 });
  assert.equal(paged.hits[0].idx, byDay.hits[0].idx + 5);
  const phase = await actions.searchChronicle({ journeyId: 'j1', query: '清晨', limit: 3 });
  // 140 clock-timed morning scenes + 10 word-timed ones; word-timed
  // scenes must not leak into 深夜 via CAST(word) = 0.
  assert.equal(phase.total, 150);
  const night = await actions.searchChronicle({ journeyId: 'j1', query: '深夜', limit: 3 });
  assert.equal(night.total, 0);
  assert.ok(phase.hits.every((h) => h.phase === '清晨'));
});

test('stills ride along as ids; image bytes fetch per scene', async () => {
  const { actions } = fixture();
  const batch = await actions.getChronicleTurns({ journeyId: 'j1', limit: 12 });
  const withStill = batch.turns.find((t) => t.idx === 295);
  assert.deepEqual(withStill.still, { id: 'still-295' });
  assert.equal(withStill.stillOffer, false);
  assert.equal(batch.turns.find((t) => t.idx === 296).still, null);
  assert.ok(!JSON.stringify(batch).includes('dataUrl'));
  const fetched = await actions.getTurnStill({ journeyId: 'j1', turnNo: 295 });
  assert.equal(fetched.still.id, 'still-295');
  assert.ok(fetched.still.dataUrl.startsWith('data:image/webp;base64,'));
  const none = await actions.getTurnStill({ journeyId: 'j1', turnNo: 296 });
  assert.equal(none.still, null);
});
