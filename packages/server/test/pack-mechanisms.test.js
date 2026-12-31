// Pack-declared mechanisms: shared code carries no world's rituals.
// The hat choice and the autonomy ladder exist only where the pack
// declares them (reception.ritualChoices / autonomyTiers / tiered
// archives); other worlds get no hat, no reputation swing, no tier
// lines in prompts, and no fallback receptionist person. Legacy
// stored shapes (session ledger under `angela`, role 'angela',
// legacyAngela args) still read; writes use the generic names.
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

function fixture(packId, complete) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-mech-'));
  const db = openDb(dir);
  const packStore = createPackStore(packsDir);
  const calls = [];
  const actions = createUiActions({
    db,
    engine,
    complete: async (messages, schema) => {
      calls.push({ messages, schema });
      return complete
        ? complete(messages, schema)
        : { narration: '新的一幕。', options: ['继续'] };
    },
    loadSeed: (id) => packStore.loadSeed(id),
    loadTheme: (id) => packStore.loadTheme(id),
    defaultPackId: packId,
    syncCommit: null,
    generateImage: null,
    loadPackAsset: () => null,
  });
  return { db, actions, calls, packStore };
}

const stateOf = (db, journeyId) => JSON.parse(
  db.prepare('SELECT state_json FROM journeys WHERE id = ?').get(journeyId).state_json,
);

test('lodoss transition: no hat, no reputation swing, no tier', async () => {
  const { db, actions } = fixture('lodoss');
  const detail = await actions.startJourney({ guestName: '星回', hat: 'white' });
  assert.equal(detail.journey.hat, null);
  const state = stateOf(db, detail.journey.id);
  assert.equal('hat' in state.player, false);
  assert.ok(!state.player.outfit.some((o) => o.includes('帽')));
  // Squire template reputation 5, untouched by any hat swing.
  assert.equal(state.player.reputation, 5);
  assert.equal(state.characters.Parn.tier, null);
  const parn = detail.state.relationships.find((r) => r.name === 'Parn');
  assert.equal(parn?.autonomy ?? null, null);
});

test('malena transition: no hat in outfit, reputation untouched', async () => {
  const { db, actions } = fixture('malena');
  const detail = await actions.startJourney({ guestName: '访客', hat: 'black' });
  assert.equal(detail.journey.hat, null);
  const state = stateOf(db, detail.journey.id);
  assert.equal('hat' in state.player, false);
  assert.ok(!state.player.outfit.some((o) => o.includes('帽')));
  assert.equal(state.player.reputation, 0);
});

test('westworld hat ritual unchanged: white and black', async () => {
  const white = fixture('westworld');
  const w = await white.actions.startJourney({ guestName: '明天', hat: 'white' });
  assert.equal(w.journey.hat, 'white');
  const ws = stateOf(white.db, w.journey.id);
  assert.equal(ws.player.hat, 'white');
  assert.ok(ws.player.outfit.includes('白帽'));
  assert.equal(ws.player.reputation, 10); // gunslinger 5 + white 5

  const black = fixture('westworld');
  const b = await black.actions.startJourney({ guestName: '明天', hat: 'black' });
  assert.equal(b.journey.hat, 'black');
  const bs = stateOf(black.db, b.journey.id);
  assert.ok(bs.player.outfit.includes('黑帽'));
  assert.equal(bs.player.reputation, 0); // gunslinger 5 - black 5
});

const receptionReply = (draft) => async () => ({
  narration: '新的一幕。', options: ['继续'],
  reply: '……有事吗。',
  choices: ['停留', '追问', '离开'],
  readyToBoard: false,
  impression: '无',
  draft: {
    guestName: '', hat: 'white', identity: null, outfit: '', gear: [],
    gearExcluded: [], desireThreads: [], desire: '', desireResolved: false,
    ...draft,
  },
  receptionistUpdate: { affinityDelta: 1, deviationDelta: 5, memoryNote: '' },
});

test('lodoss reception turn: draft has no hat, prompt/schema carry no westworld mechanism', async () => {
  const { db, actions, calls } = fixture('lodoss', receptionReply());
  const result = await actions.receptionTurn({
    message: '你好', history: [], draft: {}, turnCount: 1,
  });
  assert.equal('hat' in result.draft, false);
  const { messages, schema } = calls[0];
  const prompt = `${messages.system}\n${messages.user}`;
  // 迎宾员/偏离条件 are pack-authored guidance/archive copy; the shared
  // mechanism phrases and values must not appear.
  for (const leak of ['登车', '迎宾流程', '帽子', '档位', '循环']) {
    assert.ok(!prompt.includes(leak), `prompt leaks ${leak}`);
  }
  assert.ok(!/偏离\s*\d|deviationDelta/.test(prompt), 'prompt leaks deviation mechanism');
  assert.equal('hat' in schema.properties.draft.properties, false);
  assert.equal('deviationDelta' in schema.properties.receptionistUpdate.properties, false);
  const row = db.prepare('SELECT state_json FROM reception_sessions').get();
  const stored = JSON.parse(row.state_json);
  assert.ok(stored.receptionist);
  assert.equal('angela' in stored, false);
  assert.equal(stored.receptionist.tier, null);
  assert.equal(stored.receptionist.deviation, 0);
});

test('westworld reception turn: hat ritual and ladder present, wording generic', async () => {
  const { actions, calls } = fixture('westworld', receptionReply());
  const result = await actions.receptionTurn({
    message: '白帽', history: [], draft: {}, turnCount: 1,
  });
  assert.equal(result.draft.hat, 'white');
  const { messages, schema } = calls[0];
  const prompt = `${messages.system}\n${messages.user}`;
  assert.ok(prompt.includes('帽子'));
  assert.ok(prompt.includes('双关')); // pack guidance, not shared code
  assert.ok(prompt.includes('档位'));
  assert.ok(!prompt.includes('登车'));
  // 迎宾流程 appears only inside Angela's archive (pack-authored copy).
  assert.ok('hat' in schema.properties.draft.properties);
  assert.ok('deviationDelta' in schema.properties.receptionistUpdate.properties);
});

test('legacy session shapes still read; writes use generic names', async () => {
  const { db, actions } = fixture('lodoss', receptionReply());
  const ts = new Date().toISOString();
  db.prepare(
    `INSERT INTO reception_sessions (id, journey_id, phase, state_json, created_at, updated_at)
     VALUES ('old-session', NULL, 'reception', ?, ?, ?)`,
  ).run(JSON.stringify({
    angela: { affinity: 7, deviation: 40, tier: '脚本', memories: ['旧事一桩'], note: '', dilemma: '' },
    promises: [],
  }), ts, ts);
  const result = await actions.receptionTurn({
    message: '又见面了',
    history: [{ role: 'angela', text: '……' }],
    draft: {},
    turnCount: 2,
    sessionId: 'old-session',
    legacyAngela: { affinity: 99, deviation: 99, tier: '觉醒', memories: [] },
  });
  assert.ok(result.sessionId);
  const stored = JSON.parse(
    db.prepare('SELECT state_json FROM reception_sessions WHERE id = ?').get('old-session').state_json,
  );
  assert.equal('angela' in stored, false);
  assert.equal(stored.receptionist.affinity, 8); // 7 carried + 1 delta
  assert.deepEqual(stored.receptionist.memories, ['旧事一桩']);
  // The leaked stored tier does not tier this world.
  assert.equal(stored.receptionist.tier, null);
  assert.equal(stored.receptionist.deviation, 0);

  const detail = await actions.startJourney({
    guestName: '星回', receptionSessionId: 'old-session',
  });
  const state = stateOf(db, detail.journey.id);
  assert.equal(state.characters.Parn.affinity, 8);
  assert.equal(state.characters.Parn.tier, null);
});

test('no declared reception character: explicit error, no invented person', async () => {
  const { packStore } = fixture('lodoss');
  const seed = packStore.loadSeed('lodoss');
  const bare = { ...seed, pack: { ...seed.pack, reception: {} } };
  assert.throws(
    () => engine.buildReceptionPrompt(bare, { message: 'hi', history: [], draft: {} }),
    /reception\.character is not declared/,
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-mech-'));
  const actions = createUiActions({
    db: openDb(dir),
    engine,
    complete: async () => ({}),
    loadSeed: () => bare,
    loadTheme: () => null,
    defaultPackId: 'lodoss',
    syncCommit: null,
    generateImage: null,
    loadPackAsset: () => null,
  });
  await assert.rejects(
    () => actions.receptionTurn({ message: 'hi', history: [], draft: {} }),
    /没有声明接待者/,
  );
});

test('prompts across packs: mechanism wording only where declared', () => {
  const { packStore } = fixture('lodoss');
  for (const packId of ['lodoss', 'malena', 'westworld']) {
    const seed = packStore.loadSeed(packId);
    const state = engine.createInitialState(seed, { playerName: '星回' });
    const receptionist = seed.pack.reception.character;
    const prompts = [
      engine.buildPrompt(state, seed, '环顾四周'),
      engine.buildReceptionPrompt(seed, {
        message: '你好', history: [], draft: {}, turnCount: 1,
        receptionist: { affinity: 0, deviation: 0, tier: '脚本', memories: [] },
      }),
      engine.buildChatPrompt(state, seed, {
        character: receptionist, kind: 'opening', phaseLabel: '黄昏',
        reception: { draft: {}, history: [], impression: '无' },
      }),
      engine.buildOptionsPrompt(state, seed, {
        fresh: [],
        reception: { draft: {}, history: [], impression: '无' },
      }),
    ];
    const text = prompts.map((p) => `${p.system}\n${p.user}`).join('\n');
    assert.ok(!text.includes('登车'), `${packId} prompt leaks 登车`);
    if (packId === 'westworld') {
      assert.ok(text.includes('帽子'));
      assert.ok(text.includes('档位'));
      // 迎宾流程 here is Angela archive copy (pack-authored), allowed.
    } else {
      // 迎宾 alone may appear in pack-authored guidance; the shared
      // framing phrase must not. 偏离条件 is archive copy; deviation
      // mechanism values must not appear.
      for (const leak of ['迎宾流程', '帽子', '档位', '循环', '非循环']) {
        assert.ok(!text.includes(leak), `${packId} prompt leaks ${leak}`);
      }
      assert.ok(!/偏离\s*\d|deviationDelta/.test(text), `${packId} prompt leaks deviation mechanism`);
    }
  }
});
