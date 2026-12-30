#!/usr/bin/env node
// Smoke test: boot the server on an ephemeral port with a temp DATA_DIR and
// LLM_PROVIDER=mock, then walk the core loop:
//   create journey -> act x2 (reception) -> visible layer has no engine
//   fields -> save -> act -> load round-trip -> pending idempotent retry ->
//   restart recovery of an interrupted pending turn.
//
// Prefers the real packages/engine + packages/llm + packs/westworld when
// present; falls back to test/stubs.js only when those files do not exist
// yet, and says so loudly. A real module that exists but misbehaves fails
// the test instead of being masked by the stub.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { findForbiddenKeys } from '../src/visible.js';
import { stubEngine, stubLLM, stubSeed } from './stubs.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');

let failures = 0;
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function api(base, method, route, body) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* leave null */ }
  return { status: res.status, json, text };
}

function assertNoEngineLeak(label, payload) {
  const forbidden = findForbiddenKeys(payload);
  const serialized = JSON.stringify(payload);
  check(`${label}: no forbidden keys`, forbidden.length === 0, forbidden.join(', '));
  check(`${label}: no engineArchive text`, !serialized.includes('engineArchive'));
  check(`${label}: no engine secret`, !serialized.includes('ENGINE_ARCHIVE_SECRET'));
  check(`${label}: no desire assessment`, !serialized.includes('DESIRE_SECRET') && !serialized.includes('desireThreads'));
}

async function main() {
  const engineFile = path.join(repoRoot, 'packages', 'engine', 'index.js');
  const llmFile = path.join(repoRoot, 'packages', 'llm', 'index.js');
  const realPackDir = path.join(repoRoot, 'packs', 'westworld');
  const haveReal =
    fs.existsSync(engineFile) &&
    fs.existsSync(llmFile) &&
    fs.existsSync(path.join(realPackDir, 'pack.json')) &&
    fs.existsSync(path.join(realPackDir, 'seed.json'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-smoke-'));
  const dataDir = path.join(tmp, 'data');
  let appOptions;

  if (haveReal) {
    console.log('[smoke] using REAL engine + llm (LLM_PROVIDER=mock) + packs/westworld');
    appOptions = {
      env: { ...process.env, LLM_PROVIDER: 'mock', IMAGE_PROVIDER: 'mock', DATA_DIR: dataDir },
      dataDir,
    };
  } else {
    console.log('[smoke] WARNING: real engine/llm/pack not all present — using test stubs');
    console.log(`[smoke]   engine: ${fs.existsSync(engineFile)}, llm: ${fs.existsSync(llmFile)}, pack: ${fs.existsSync(realPackDir)}`);
    const packsDir = path.join(tmp, 'packs');
    const packDir = path.join(packsDir, 'westworld');
    fs.mkdirSync(packDir, { recursive: true });
    fs.writeFileSync(path.join(packDir, 'pack.json'), JSON.stringify({
      id: 'westworld', name: '西部世界',
      reception: { character: 'Angela', greeting: '欢迎来到西部世界。' },
    }));
    fs.writeFileSync(path.join(packDir, 'seed.json'), JSON.stringify(stubSeed));
    fs.writeFileSync(path.join(packDir, 'theme.json'), JSON.stringify({ accent: '#b08d57' }));
    appOptions = { env: { LLM_PROVIDER: 'mock' }, dataDir, packsDir, engine: stubEngine, llm: stubLLM };
  }

  let app = await createApp(appOptions);
  let port = await app.listen(0);
  let base = `http://127.0.0.1:${port}`;
  console.log(`[smoke] server on ${base}, data ${dataDir}`);

  try {
    const health = await api(base, 'GET', '/api/health');
    check('health ok', health.status === 200 && health.json?.ok === true, health.text);
    check('health lists westworld pack', (health.json?.packs ?? []).includes('westworld'));

    const packs = await api(base, 'GET', '/api/packs');
    check('packs list', packs.status === 200 && packs.json.packs.some((p) => p.id === 'westworld'));

    const theme = await api(base, 'GET', '/packs/westworld/theme.json');
    check('theme.json served', theme.status === 200, `status ${theme.status}`);
    const seedLeak = await api(base, 'GET', '/packs/westworld/seed.json');
    check('seed.json NOT served', seedLeak.status === 404, `status ${seedLeak.status}`);

    const created = await api(base, 'POST', '/api/journeys', { packId: 'westworld', playerName: 'Smoke' });
    check('create journey 201', created.status === 201, created.text);
    const journeyId = created.json?.id;
    check('journey in reception phase', created.json?.phase === 'reception', JSON.stringify(created.json?.phase));
    assertNoEngineLeak('create journey', created.json);

    const act1 = await api(base, 'POST', `/api/journeys/${journeyId}/act`, {
      action: '走上前去，向接待员点头致意',
      clientTurnId: 'smoke-turn-1',
    });
    check('act 1 ok', act1.status === 200 && typeof act1.json?.narration === 'string' && act1.json.narration.length > 0, act1.text);
    check('act 1 returns options', Array.isArray(act1.json?.options) && act1.json.options.length > 0);
    assertNoEngineLeak('act 1', act1.json);

    const act2 = await api(base, 'POST', `/api/journeys/${journeyId}/act`, {
      action: '环顾大厅，看看都有什么',
      clientTurnId: 'smoke-turn-2',
    });
    check('act 2 ok', act2.status === 200, act2.text);
    const turnAfter2 = act2.json?.turn;
    check('turn advanced', Number.isInteger(turnAfter2) && turnAfter2 >= 2, `turn=${turnAfter2}`);

    // Idempotent retry of a landed turn: same clientTurnId + action.
    const retry = await api(base, 'POST', `/api/journeys/${journeyId}/act`, {
      action: '环顾大厅，看看都有什么',
      clientTurnId: 'smoke-turn-2',
    });
    check('idempotent retry flagged', retry.status === 200 && retry.json?.idempotent === true, retry.text);
    check('idempotent retry same turn', retry.json?.turn === turnAfter2);

    const view = await api(base, 'GET', `/api/journeys/${journeyId}`);
    check('get journey ok', view.status === 200, view.text);
    check('no double-apply after retry', view.json?.turns?.length === 2, `turns=${view.json?.turns?.length}`);
    assertNoEngineLeak('get journey', view.json);
    const promises = view.json?.visibleState?.promises ?? [];
    check(
      'fulfilled promises hidden',
      !promises.some((p) => p && typeof p === 'object' && ['fulfilled', 'done', 'completed'].includes(String(p.status ?? '').toLowerCase())),
      JSON.stringify(promises),
    );

    // Save -> act -> load round-trip.
    const saved = await api(base, 'POST', `/api/journeys/${journeyId}/saves`, { name: 'smoke-save' });
    check('create save 201', saved.status === 201 && !!saved.json?.save?.id, saved.text);
    const saveId = saved.json.save.id;
    const savedTurn = saved.json.save.turn;
    const stateAtSave = JSON.stringify(view.json.visibleState);

    const act3 = await api(base, 'POST', `/api/journeys/${journeyId}/act`, {
      action: '继续前行，走向下一扇门',
      clientTurnId: 'smoke-turn-3',
    });
    check('act 3 ok', act3.status === 200 && act3.json.turn > savedTurn, act3.text);

    const loaded = await api(base, 'POST', `/api/journeys/${journeyId}/load`, { saveId });
    check('load ok', loaded.status === 200, loaded.text);
    check('load restores visible state', JSON.stringify(loaded.json?.visibleState) === stateAtSave);
    check('load rolls chronicle back', loaded.json?.turns?.length === 2, `turns=${loaded.json?.turns?.length}`);

    const chronicle = await api(base, 'GET', `/api/journeys/${journeyId}/chronicle`);
    check('chronicle ok', chronicle.status === 200 && chronicle.json.turns.length === 2, chronicle.text);
    check('chronicle grouped by day', Array.isArray(chronicle.json?.chapters) && chronicle.json.chapters.length >= 1);
    assertNoEngineLeak('chronicle', chronicle.json);

    // Pending recovery: simulate a crash mid-act by leaving a 'processing'
    // pending row, restart the server on the same DATA_DIR, and verify the
    // pending is reported recoverable and the retry lands exactly once.
    const ts = new Date().toISOString();
    app.db.prepare(
      `INSERT INTO pending_turns (id, journey_id, client_turn_id, action, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'processing', ?, ?)`,
    ).run('smoke-pending-row', journeyId, 'smoke-turn-4', '推开那扇门', ts, ts);
    await app.close();

    app = await createApp(appOptions);
    port = await app.listen(0);
    base = `http://127.0.0.1:${port}`;

    const afterRestart = await api(base, 'GET', `/api/journeys/${journeyId}`);
    check('journey survives restart', afterRestart.status === 200, afterRestart.text);
    check(
      'interrupted pending reported recoverable',
      afterRestart.json?.pending?.clientTurnId === 'smoke-turn-4' &&
        afterRestart.json.pending.status === 'interrupted' &&
        afterRestart.json.pending.recoverable === true,
      JSON.stringify(afterRestart.json?.pending),
    );

    const resumed = await api(base, 'POST', `/api/journeys/${journeyId}/act`, {
      action: '推开那扇门',
      clientTurnId: 'smoke-turn-4',
    });
    check('pending retry lands', resumed.status === 200 && resumed.json?.idempotent === false, resumed.text);
    const resumedRetry = await api(base, 'POST', `/api/journeys/${journeyId}/act`, {
      action: '推开那扇门',
      clientTurnId: 'smoke-turn-4',
    });
    check('pending retry not double-applied', resumedRetry.json?.idempotent === true && resumedRetry.json?.turn === resumed.json?.turn);
    const finalView = await api(base, 'GET', `/api/journeys/${journeyId}`);
    check('pending cleared after landing', finalView.json?.pending === null, JSON.stringify(finalView.json?.pending));
    check('chronicle has exactly 3 turns', finalView.json?.turns?.length === 3, `turns=${finalView.json?.turns?.length}`);

    // UI action contract (the shared React interface): home -> reception
    // -> board -> advance -> drawer data -> save/fork.
    const act = (action, args) => api(base, 'POST', '/api/actions', { action, args });
    const home = await act('getHome', {});
    check('ui getHome lists journeys + upstream', home.status === 200 && home.json.result.journeys.length >= 1 && home.json.result.upstream.version === '0.36.0', home.text);
    const rec1 = await act('receptionTurn', {
      message: '我想看看自己能变成什么样', history: [], turnCount: 1, turnId: 'ui-rec-1',
      draft: { guestName: '', hat: null, identity: null, outfit: '', gear: [], gearExcluded: [], desireThreads: [], desire: '', desireResolved: false },
    });
    check('ui receptionTurn replies with choices', rec1.status === 200 && !!rec1.json.result.reply && rec1.json.result.choices.length >= 3, rec1.text);
    const recReplay = await act('receptionTurn', {
      message: '我想看看自己能变成什么样', history: [], turnCount: 1, turnId: 'ui-rec-1',
      sessionId: rec1.json.result.sessionId,
      draft: rec1.json.result.draft,
    });
    check('ui receptionTurn idempotent by turnId', recReplay.json.result.reply === rec1.json.result.reply);
    const rec2 = await act('receptionTurn', {
      message: '就白帽吧', history: [], turnCount: 3, turnId: 'ui-rec-2',
      sessionId: rec1.json.result.sessionId, draft: rec1.json.result.draft,
    });
    check('ui reception ready to board', rec2.json.result.readyToBoard === true, rec2.text);
    const boarded = await act('startJourney', {
      guestName: '测试客', hat: 'white', identity: 'gunslinger', outfit: '深色长外套',
      gear: ['左轮手枪'], gearExcluded: [], desireThreads: ['想看看自己能变成什么样'],
      receptionSessionId: rec1.json.result.sessionId,
    });
    const detail = boarded.json?.result;
    check('ui startJourney boards onto the train', boarded.status === 200 && detail.turns.length === 1 && detail.turns[0].idx === 0 && detail.journey.guestName === '测试客', boarded.text);
    assertNoEngineLeak('ui detail', detail);
    if (haveReal) {
      // Retired identity alias resolves through pack config
      // (reception.identityAliases) to the canonical template + label.
      const aliasBoarded = await act('startJourney', {
        guestName: '别名客', hat: 'black', identity: 'bounty-hunter', outfit: '',
        gear: [], gearExcluded: [], desireThreads: [],
      });
      const aliasDetail = aliasBoarded.json?.result;
      check('ui startJourney resolves identity alias to canonical template',
        aliasBoarded.status === 200
          && aliasDetail.journey.identityLabel === '赏金猎人'
          && (aliasDetail.state.inventory ?? []).includes('温彻斯特步枪'),
        aliasBoarded.text);
    }
    const uiJourneyId = detail.journey.id;
    const adv = await act('advance', { journeyId: uiJourneyId, action: '望向窗外的小镇', turnId: 'ui-turn-1' });
    check('ui advance appends a turn with choices', adv.status === 200 && adv.json.result.turns.length === 2 && adv.json.result.turns[1].choices.length === 3, adv.text);
    check('ui conflicts surface in drawer state', adv.json.result.state.conflicts.length >= 1, JSON.stringify(adv.json.result.state.conflicts));
    const advReplay = await act('advance', { journeyId: uiJourneyId, action: '望向窗外的小镇', turnId: 'ui-turn-1' });
    check('ui advance idempotent by turnId', advReplay.json.result.page.total === 2);
    // Concurrent duplicate (client re-enters mid-generation and resubmits
    // the pending turnId): both calls succeed, exactly one turn lands,
    // and no raw SQLite constraint text reaches the player.
    const [conc1, concStill2] = await Promise.all([
      act('advance', { journeyId: uiJourneyId, action: '走进杂货店', turnId: 'ui-turn-2' }),
      act('advance', { journeyId: uiJourneyId, action: '走进杂货店', turnId: 'ui-turn-2' }),
    ]);
    check('ui advance concurrent duplicate joins, one turn lands',
      conc1.status === 200 && concStill2.status === 200 &&
      conc1.json.result.page.total === 3 && concStill2.json.result.page.total === 3,
      `${conc1.text} | ${concStill2.text}`);
    // Character chat: same Angela, same ledgers, no new turn.
    const chatOpen = await act('openChat', { journeyId: uiJourneyId, character: 'Angela' });
    check('ui openChat opens with segments + scene',
      chatOpen.status === 200 && chatOpen.json.result.opening.length >= 2
        && chatOpen.json.result.messages.length === 1, chatOpen.text);
    const chatOpenAgain = await act('openChat', { journeyId: uiJourneyId, character: 'Angela' });
    check('ui openChat does not duplicate opening on re-entry',
      chatOpenAgain.json.result.opening === null
        && chatOpenAgain.json.result.messages.length === 1, chatOpenAgain.text);
    const chatTurn = await act('chatTurn', {
      journeyId: uiJourneyId, character: 'Angela',
      message: '答应我，明早陪我去车站', turnId: 'ui-chat-1',
    });
    check('ui chatTurn replies with per-sentence segments',
      chatTurn.status === 200 && chatTurn.json.result.segments.length === 2, chatTurn.text);
    const chatReplay = await act('chatTurn', {
      journeyId: uiJourneyId, character: 'Angela',
      message: '答应我，明早陪我去车站', turnId: 'ui-chat-1',
    });
    check('ui chatTurn idempotent by turnId',
      JSON.stringify(chatReplay.json.result.segments)
        === JSON.stringify(chatTurn.json.result.segments));
    const afterChat = await act('getJourney', { id: uiJourneyId });
    const angelaRel = afterChat.json.result.state.relationships
      .find((r) => r.name === 'Angela');
    check('ui chat promise lands in relationship ledger, chat entry flagged',
      !!angelaRel && angelaRel.chat === true
        && angelaRel.unfinished.some((u) => u.includes('明早陪他去车站')),
      JSON.stringify(angelaRel));
    check('ui chat does not append a turn',
      afterChat.json.result.page.total === 3,
      `total=${afterChat.json.result.page.total}`);
    const chron = await act('getChronicleTurns', { journeyId: uiJourneyId });
    check('ui chronicle full text', chron.json.result.total === 3 && chron.json.result.turns[0].narrative.length > 0);
    const uiSaved = await act('saveGame', { journeyId: uiJourneyId, name: '冒烟存档' });
    const forked = await act('loadSave', { saveId: uiSaved.json.result.save.id });
    check('ui loadSave forks a new timeline', forked.json.result.journey.id !== uiJourneyId && forked.json.result.turns.length === 3, forked.text);
    const forkedChat = await act('openChat', {
      journeyId: forked.json.result.journey.id, character: 'Angela',
    });
    check('ui chat history travels with save/load fork',
      forkedChat.json.result.messages.length === 3
        && forkedChat.json.result.opening === null, forkedChat.text);
    // Dual-system: asking after an old promise fast-replies first and
    // owes a supplement; the supplement lands once, idempotently.
    const deepTurn = await act('chatTurn', {
      journeyId: uiJourneyId, character: 'Angela',
      message: '你还记得答应过我什么吗', turnId: 'ui-chat-deep-1',
    });
    check('ui chatTurn fast segment owes a supplement on old-promise ask',
      deepTurn.status === 200
        && deepTurn.json.result.pendingDeep?.turnId === 'ui-chat-deep-1'
        && deepTurn.json.result.pendingDeep?.supplementNo === 1, deepTurn.text);
    const deepOpen = await act('openChat', { journeyId: uiJourneyId, character: 'Angela' });
    check('ui openChat surfaces pendingDeep without a fresh opening',
      deepOpen.json.result.opening === null
        && deepOpen.json.result.pendingDeep?.turnId === 'ui-chat-deep-1', deepOpen.text);
    const supplement = await act('chatSupplement', {
      journeyId: uiJourneyId, character: 'Angela',
      turnId: 'ui-chat-deep-1', supplementNo: 1,
    });
    check('ui chatSupplement continues with the recalled promise',
      supplement.status === 200 && supplement.json.result.segments.length >= 1
        && supplement.json.result.pendingDeep === null
        && JSON.stringify(supplement.json.result.segments).includes('明早陪你去车站'),
      supplement.text);
    const supplementReplay = await act('chatSupplement', {
      journeyId: uiJourneyId, character: 'Angela',
      turnId: 'ui-chat-deep-1', supplementNo: 1,
    });
    check('ui chatSupplement idempotent by turnId+supplementNo',
      JSON.stringify(supplementReplay.json.result.segments)
        === JSON.stringify(supplement.json.result.segments));
    const casualTurn = await act('chatTurn', {
      journeyId: uiJourneyId, character: 'Angela',
      message: '今天风有点凉', turnId: 'ui-chat-casual-1',
    });
    check('ui casual chatTurn settles in the fast segment, no supplement',
      casualTurn.status === 200 && casualTurn.json.result.pendingDeep === null,
      casualTurn.text);
    // Universal chat: preset presentation no longer gates entry —
    // having met does. Dolores ships expressions but is unmet here.
    const doloresOpen = await act('openChat', {
      journeyId: uiJourneyId, character: 'Dolores Abernathy',
    });
    check('ui openChat blocks a preset character not yet met',
      doloresOpen.status === 400, doloresOpen.text);
    // Mark a no-preset, hostile-leaning character met (test-only state
    // edit): he chats through the same engine, default layer first,
    // generated baseline portrait pending behind it.
    {
      const row = app.db.prepare('SELECT state_json FROM journeys WHERE id = ?')
        .get(uiJourneyId);
      const st = JSON.parse(row.state_json);
      st.characters['Hector Escaton'] = {
        ...st.characters['Hector Escaton'],
        present: true, lastSeenTurn: st.turn ?? 1, affinity: -40,
      };
      st.present = [...new Set([...(st.present ?? []), 'Hector Escaton'])];
      app.db.prepare('UPDATE journeys SET state_json = ? WHERE id = ?')
        .run(JSON.stringify(st), uiJourneyId);
    }
    const hectorOpen = await act('openChat', {
      journeyId: uiJourneyId, character: 'Hector Escaton',
    });
    check('ui openChat opens a met character with no preset portrait',
      hectorOpen.status === 200 && hectorOpen.json.result.opening.length >= 1
        && hectorOpen.json.result.portrait.status === 'pending'
        && !!hectorOpen.json.result.identity, hectorOpen.text);
    const hectorTurn = await act('chatTurn', {
      journeyId: uiJourneyId, character: 'Hector Escaton',
      message: 'Hector，我们谈谈', turnId: 'ui-hector-1',
    });
    check('ui universal chatTurn replies with segments',
      hectorTurn.status === 200 && hectorTurn.json.result.segments.length >= 1,
      hectorTurn.text);
    check('ui openChat does not auto-generate the baseline portrait',
      app.db.prepare('SELECT COUNT(*) AS n FROM chat_images WHERE journey_id = ?')
        .get(uiJourneyId).n === 0);
    const portrait1 = await act('chatPortrait', {
      journeyId: uiJourneyId, character: 'Hector Escaton',
    });
    check('ui chatPortrait generates and caches a baseline portrait',
      portrait1.status === 200 && portrait1.json.result.status === 'ready'
        && portrait1.json.result.dataUrl.startsWith('data:image/png;base64,'),
      portrait1.text);
    const hectorReopen = await act('openChat', {
      journeyId: uiJourneyId, character: 'Hector Escaton',
    });
    check('ui cached portrait rides openChat, no regeneration',
      hectorReopen.json.result.portrait.status === 'ready'
        && hectorReopen.json.result.portrait.dataUrl === portrait1.json.result.dataUrl,
      hectorReopen.text);
    const guestOpen = await act('openChat', {
      journeyId: uiJourneyId, character: 'Guest',
    });
    check('ui openChat blocks the excluded player character',
      guestOpen.status === 400, guestOpen.text);
    const hectorRel = (await act('getJourney', { id: uiJourneyId }))
      .json.result.state.relationships.find((r) => r.name === 'Hector Escaton');
    check('ui relationship entry flags universal chat for met characters',
      !!hectorRel && hectorRel.chat === true && hectorRel.present === true,
      JSON.stringify(hectorRel));
    // Scene stills + album. Pin locations: turn0 train, turn1 train
    // (same-scene middle), turn2 saloon (scene change + latest).
    app.db.prepare("UPDATE turns SET location = '列车' WHERE journey_id = ? AND turn_no IN (0, 1)").run(uiJourneyId);
    app.db.prepare("UPDATE turns SET location = 'Mariposa 酒馆' WHERE journey_id = ? AND turn_no = 2").run(uiJourneyId);
    const stillDetail = (await act('getJourney', { id: uiJourneyId })).json.result;
    check('ui still placeholder only on first/scene-change/latest scenes',
      stillDetail.imageAvailable === true
        && stillDetail.turns.map((t) => t.stillOffer).join(',') === 'true,false,true'
        && stillDetail.turns.every((t) => t.still === null),
      JSON.stringify(stillDetail.turns.map((t) => [t.idx, t.location, t.stillOffer])));
    const middleStill = await act('generateStill', { journeyId: uiJourneyId, turnNo: 1 });
    check('ui generateStill refuses a same-scene middle scene', middleStill.status === 400, middleStill.text);
    const still1 = await act('generateStill', { journeyId: uiJourneyId, turnNo: 2 });
    check('ui generateStill creates the scene still',
      still1.status === 200 && still1.json.result.still.dataUrl.startsWith('data:image/png;base64,'),
      still1.text);
    const stillAgain = await act('generateStill', { journeyId: uiJourneyId, turnNo: 2 });
    check('ui generateStill without regenerate returns the cached still',
      stillAgain.json.result.still.id === still1.json.result.still.id);
    const still2 = await act('generateStill', { journeyId: uiJourneyId, turnNo: 2, regenerate: true });
    check('ui regenerate replaces the displayed still',
      still2.status === 200 && still2.json.result.still.id !== still1.json.result.still.id);
    // Concurrent stills: two placeholders at once (turn0 first
    // generation + turn2 regenerate) plus a duplicate click on
    // turn0. Each result must land on its own turn; the duplicate
    // joins the in-flight generation instead of starting another.
    const [stillConc0, stillConc0Dup, stillConc2] = await Promise.all([
      act('generateStill', { journeyId: uiJourneyId, turnNo: 0 }),
      act('generateStill', { journeyId: uiJourneyId, turnNo: 0 }),
      act('generateStill', { journeyId: uiJourneyId, turnNo: 2, regenerate: true }),
    ]);
    check('ui concurrent still generations land on their own turns',
      stillConc0.status === 200 && stillConc2.status === 200
        && stillConc0.json.result.still.turnNo === 0
        && stillConc2.json.result.still.turnNo === 2
        && stillConc0.json.result.still.id !== stillConc2.json.result.still.id,
      JSON.stringify([stillConc0.text, stillConc2.text]));
    check('ui duplicate still click joins the in-flight generation',
      stillConc0Dup.json.result.still.id === stillConc0.json.result.still.id);
    const afterStill = (await act('getJourney', { id: uiJourneyId })).json.result;
    check('ui still shows on its scene after refresh, placeholder gone',
      afterStill.turns[2].still?.id === stillConc2.json.result.still.id
        && afterStill.turns[2].stillOffer === false
        && afterStill.turns[0].still?.id === stillConc0.json.result.still.id);
    const chronStills = (await act('getChronicleTurns', { journeyId: uiJourneyId })).json.result;
    check('ui chronicle carries still ids only, no image bytes',
      chronStills.turns.every((t) => t.stillOffer === false
        && (t.still === null || (t.still.id && !t.still.dataUrl)))
      && chronStills.turns.some((t) => t.still?.id));
    const album1 = (await act('getAlbum', { journeyId: uiJourneyId })).json.result;
    const albumStills = album1.items.filter((i) => i.kind === 'still');
    check('ui album keeps replaced still alongside current',
      albumStills.length === 4 && albumStills.filter((i) => i.current).length === 2
        && albumStills.every((i) => i.deletable),
      JSON.stringify(albumStills.map((i) => [i.turnNo, i.current])));
    check('ui album presets unlock by visited scene and met character only',
      album1.items.some((i) => i.kind === 'preset' && i.asset === 'train39.webp')
        && album1.items.some((i) => i.kind === 'preset' && i.title === 'Angela')
        && !album1.items.some((i) => i.title === 'Dolores Abernathy')
        && album1.items.filter((i) => i.kind === 'preset').every((i) => !i.deletable),
      JSON.stringify(album1.items.map((i) => [i.kind, i.title])));
    check('ui album holds the generated baseline',
      album1.items.some((i) => i.kind === 'baseline' && i.character === 'Hector Escaton' && i.deletable));
    const presetDelete = await act('deleteAlbumImage', {
      journeyId: uiJourneyId, kind: 'preset', id: 'preset:train39.webp',
    });
    check('ui preset images cannot be deleted', presetDelete.status === 400, presetDelete.text);
    const forkStills = await act('forkJourney', { journeyId: uiJourneyId, turnNo: 2 });
    const forkAlbum = (await act('getAlbum', { journeyId: forkStills.json.result.journey.id })).json.result;
    check('ui fork copies stills and baseline',
      forkAlbum.items.filter((i) => i.kind === 'still').length === 4
        && forkAlbum.items.some((i) => i.kind === 'baseline'),
      JSON.stringify(forkAlbum.items.map((i) => i.kind)));
    const delCurrent = await act('deleteAlbumImage', {
      journeyId: uiJourneyId, kind: 'still', id: stillConc2.json.result.still.id,
    });
    const afterDelete = (await act('getJourney', { id: uiJourneyId })).json.result;
    const album2 = (await act('getAlbum', { journeyId: uiJourneyId })).json.result;
    check('ui deleting current still returns scene to placeholder, old copy stays',
      delCurrent.status === 200 && afterDelete.turns[2].still === null
        && afterDelete.turns[2].stillOffer === true
        && album2.items.filter((i) => i.kind === 'still').length === 3);
    await act('deleteAlbumImage', {
      journeyId: uiJourneyId, kind: 'baseline', id: 'baseline:Hector Escaton',
    });
    const hectorAfterBaselineDelete = await act('openChat', {
      journeyId: uiJourneyId, character: 'Hector Escaton',
    });
    check('ui deleting baseline returns chat to the generate placeholder',
      hectorAfterBaselineDelete.json.result.portrait.status === 'pending');

    // Story advanced since the last chat: re-entry opens fresh at once,
    // however short the gap; without advancing it would replay.
    const forkAdv = await act('advance', {
      journeyId: forked.json.result.journey.id, action: '走出车站', turnId: 'ui-turn-3',
    });
    check('ui fork advance appends a turn', forkAdv.status === 200, forkAdv.text);
    const reopened = await act('openChat', {
      journeyId: forked.json.result.journey.id, character: 'Angela',
    });
    check('ui openChat regenerates opening after story advances',
      reopened.json.result.opening !== null
        && reopened.json.result.messages.length === 4, reopened.text);
    const reopenedAgain = await act('openChat', {
      journeyId: forked.json.result.journey.id, character: 'Angela',
    });
    check('ui advanced opening does not duplicate on refresh',
      reopenedAgain.json.result.opening === null
        && reopenedAgain.json.result.messages.length === 4, reopenedAgain.text);
    // Reception chat: before boarding, the close-up chat binds to the
    // reception session; its promise/memory/history board with her.
    const recChatOpen = await act('openChat', {
      character: 'Angela',
      reception: {
        draft: { guestName: '', hat: null, identity: null, outfit: '', gear: [], gearExcluded: [], desireThreads: ['想看看自己能变成什么样'], desire: '', desireResolved: false },
        history: [{ role: 'angela', text: '「Welcome to Westworld.」' }, { role: 'guest', text: '你是真的吗？' }],
        impression: '这位客人在试探这个世界',
      },
    });
    check('ui reception chat opens in the Welcome Center with a session',
      recChatOpen.status === 200 && !!recChatOpen.json.result.sessionId
        && recChatOpen.json.result.opening.length >= 2
        && recChatOpen.json.result.scene.location === 'Welcome Center',
      recChatOpen.text);
    const recSessionId = recChatOpen.json.result.sessionId;
    const recChatTurn = await act('chatTurn', {
      character: 'Angela', message: '答应我，明早陪我去车站', turnId: 'ui-rec-chat-1',
      reception: {
        sessionId: recSessionId,
        draft: { guestName: '', hat: null, identity: null, outfit: '', gear: [], gearExcluded: [], desireThreads: [], desire: '', desireResolved: false },
        history: [], impression: '',
      },
    });
    check('ui reception chatTurn replies and keeps the session',
      recChatTurn.status === 200 && recChatTurn.json.result.segments.length === 2
        && recChatTurn.json.result.sessionId === recSessionId, recChatTurn.text);
    const recChatReplay = await act('chatTurn', {
      character: 'Angela', message: '答应我，明早陪我去车站', turnId: 'ui-rec-chat-1',
      reception: {
        sessionId: recSessionId,
        draft: { guestName: '', hat: null, identity: null, outfit: '', gear: [], gearExcluded: [], desireThreads: [], desire: '', desireResolved: false },
        history: [], impression: '',
      },
    });
    check('ui reception chatTurn idempotent by turnId',
      JSON.stringify(recChatReplay.json.result.segments)
        === JSON.stringify(recChatTurn.json.result.segments));
    const recAfterChat = await act('receptionTurn', {
      message: '就白帽吧', history: [], turnCount: 3, turnId: 'ui-rec-chat-2',
      sessionId: recSessionId,
      draft: { guestName: '', hat: null, identity: null, outfit: '', gear: [], gearExcluded: [], desireThreads: [], desire: '', desireResolved: false },
    });
    check('ui reception continues after chat on the same session',
      recAfterChat.status === 200 && recAfterChat.json.result.sessionId === recSessionId,
      recAfterChat.text);
    // Reception dialogue past the prompt-history cap: the capped tail
    // stays 12 long while the dialogue keeps growing, so the opening
    // watermark must ride the full dialogue length — taken from the
    // tail it saturates and she never reopens after new progress.
    const cappedTail = Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 ? 'guest' : 'angela', text: `接待对话第${i + 1}句`,
    }));
    const recChatDraft = { guestName: '', hat: null, identity: null, outfit: '', gear: [], gearExcluded: [], desireThreads: [], desire: '', desireResolved: false };
    const recCappedOpen = await act('openChat', {
      character: 'Angela',
      reception: {
        sessionId: recSessionId, draft: recChatDraft,
        history: cappedTail, dialogueLength: 12, impression: '',
      },
    });
    check('ui reception chat reopens at the capped-history watermark',
      recCappedOpen.status === 200 && recCappedOpen.json.result.opening !== null,
      recCappedOpen.text);
    const recGrownOpen = await act('openChat', {
      character: 'Angela',
      reception: {
        sessionId: recSessionId, draft: recChatDraft,
        history: cappedTail, dialogueLength: 23, impression: '',
      },
    });
    check('ui reception chat reopens after dialogue grows past the cap',
      recGrownOpen.status === 200 && recGrownOpen.json.result.opening !== null,
      recGrownOpen.text);
    const recGrownAgain = await act('openChat', {
      character: 'Angela',
      reception: {
        sessionId: recSessionId, draft: recChatDraft,
        history: cappedTail, dialogueLength: 23, impression: '',
      },
    });
    check('ui reception grown opening does not duplicate on refresh',
      recGrownAgain.status === 200 && recGrownAgain.json.result.opening === null,
      recGrownAgain.text);
    const boardedFromChat = await act('startJourney', {
      guestName: '聊天客', hat: 'white', identity: 'gunslinger', outfit: '深色长外套',
      gear: [], gearExcluded: [], desireThreads: [],
      receptionSessionId: recSessionId,
    });
    const chatJourney = boardedFromChat.json?.result;
    const chatAngela = chatJourney?.state.relationships.find((r) => r.name === 'Angela');
    check('ui reception chat promise + memory board into the journey',
      boardedFromChat.status === 200 && !!chatAngela
        && chatAngela.unfinished.some((u) => u.includes('明早陪他去车站') && u.includes('聊天客'))
        && chatAngela.memories.some((m) => m.includes('近距离交谈')),
      JSON.stringify(chatAngela));
    const journeyChat = await act('openChat', {
      journeyId: chatJourney.journey.id, character: 'Angela',
    });
    check('ui reception chat history is the same chat after boarding',
      journeyChat.status === 200 && journeyChat.json.result.messages.length >= 3
        && journeyChat.json.result.messages.some((m) => m.location === 'Welcome Center'),
      journeyChat.text);

    const earlier = await act('getEarlierTurns', { journeyId: uiJourneyId, beforeIdx: 1, limit: 20 });
    check('ui getEarlierTurns pages back', earlier.json.result.turns.length === 1 && earlier.json.result.turns[0].idx === 0);
  } finally {
    await app.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // --- pack replaceability: malena (no assets, neutral-ish theme) -----------
  {
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-smoke-malena-'));
    const app2 = await createApp({
      env: { ...process.env, LLM_PROVIDER: 'mock', IMAGE_PROVIDER: 'none', WORLDSIM_PACK: 'malena' },
      dataDir: tmp2,
    });
    try {
      const port2 = await app2.listen(0);
      const base2 = `http://127.0.0.1:${port2}`;
      const act2 = (action, args = {}) =>
        api(base2, 'POST', '/api/actions', { action, args });
      const home = await act2('getHome');
      check('malena getHome packId', home.json?.result?.packId === 'malena', home.text);
      const ui = home.json?.result?.packUi;
      check('malena threshold is its own copy',
        ui?.threshold?.wordmarkLeft === 'CASTELCUTO'
          && ui?.threshold?.heroAsset === 'malena-doorway.webp',
        JSON.stringify(ui?.threshold));
      check('malena ui has no westworld copy',
        !JSON.stringify(ui).includes('Westworld') && !JSON.stringify(ui).includes('安吉拉'));
      check('malena chat is universal with preset presentation', !!ui?.chat?.characters?.Gennaro);
      const rec = await act2('receptionTurn', {
        message: '我来看看这个镇子', history: [], turnCount: 1, turnId: 'malena-1',
        draft: { guestName: '', hat: null, identity: null, outfit: '', gear: [], gearExcluded: [], desireThreads: [], desire: '', desireResolved: false },
      });
      check('malena reception turn ok', rec.status === 200 && rec.json.result.reply.length > 0, rec.text);
      const started = await act2('startJourney', {
        guestName: '旅人', hat: null, identity: null, outfit: '', gear: [],
        gearExcluded: [], desireThreads: [], receptionSessionId: rec.json.result.sessionId,
      });
      const d = started.json?.result;
      check('malena startJourney lands in the piazza',
        started.status === 200 && d.journey.location === 'Piazza del Duomo' && d.journey.identityLabel === '外来者',
        started.text);
      check('malena conflict seeds in drawer', d.state.conflicts.length >= 5,
        JSON.stringify(d.state.conflicts.length));
      const adv = await act2('advance', {
        journeyId: d.journey.id, action: '在广场边坐下，观察来往的人', turnId: 'malena-2',
      });
      check('malena advance one turn', adv.status === 200 && adv.json.result.turns.length === 2, adv.text);
      assertNoEngineLeak('malena detail', adv.json.result);
      {
        const row = app2.db.prepare('SELECT state_json FROM journeys WHERE id = ?')
          .get(d.journey.id);
        const st = JSON.parse(row.state_json);
        for (const name of ['Renato', 'Gennaro']) {
          st.characters[name] = {
            ...st.characters[name], present: true, lastSeenTurn: st.turn ?? 1,
          };
        }
        st.present = [...new Set([...(st.present ?? []), 'Renato', 'Gennaro'])];
        app2.db.prepare('UPDATE journeys SET state_json = ? WHERE id = ?')
          .run(JSON.stringify(st), d.journey.id);
      }
      const renatoOpen = await act2('openChat', {
        journeyId: d.journey.id, character: 'Renato',
      });
      check('malena excluded minor cannot chat even when met and present',
        renatoOpen.status === 400, renatoOpen.text);
      const renatoTurn = await act2('chatTurn', {
        journeyId: d.journey.id, character: 'Renato',
        message: '你好', turnId: 'malena-renato-1',
      });
      check('malena excluded minor chatTurn blocked server-side',
        renatoTurn.status === 400, renatoTurn.text);
      const gennaroOpen = await act2('openChat', {
        journeyId: d.journey.id, character: 'Gennaro',
      });
      check('malena Gennaro chats on the default layer (no image provider)',
        gennaroOpen.status === 200 && gennaroOpen.json.result.opening.length >= 1
          && gennaroOpen.json.result.portrait.status === 'none',
        gennaroOpen.text);
      const malenaDetail = (await act2('getJourney', { id: d.journey.id })).json.result;
      check('malena no image provider means no still placeholder anywhere',
        malenaDetail.imageAvailable === false
          && malenaDetail.turns.every((t) => t.stillOffer === false && t.still === null),
        JSON.stringify(malenaDetail.turns.map((t) => t.stillOffer)));
      const malenaStill = await act2('generateStill', { journeyId: d.journey.id, turnNo: 1 });
      check('malena generateStill refuses without an image provider',
        malenaStill.status === 400, malenaStill.text);
      const malenaAlbum = (await act2('getAlbum', { journeyId: d.journey.id })).json.result;
      check('malena album presets reached, minor preset absent, nothing generated',
        malenaAlbum.items.some((i) => i.kind === 'preset')
          && !malenaAlbum.items.some((i) => i.title === 'Renato')
          && malenaAlbum.items.every((i) => i.kind === 'preset' && !i.deletable),
        JSON.stringify(malenaAlbum.items.map((i) => [i.kind, i.title])));
      const malenaRels = (await act2('getJourney', { id: d.journey.id }))
        .json.result.state.relationships;
      check('malena relationship chat flags: Gennaro yes, Renato never',
        malenaRels.find((r) => r.name === 'Gennaro')?.chat === true
          && malenaRels.find((r) => r.name === 'Renato')?.chat === false,
        JSON.stringify(malenaRels.map((r) => [r.name, r.chat])));
      // Fork from the first turn's snapshot: new journey, original intact.
      const chron = await act2('getChronicleTurns', { journeyId: d.journey.id });
      const forkable = chron.json.result.turns.filter((t) => t.hasSnapshot);
      check('turns carry fork snapshots', forkable.length === 2, chron.text);
      const forked = await act2('forkJourney', { journeyId: d.journey.id, turnNo: forkable[0].idx });
      check('fork creates a new journey at that turn',
        forked.status === 200 && forked.json.result.journey.id !== d.journey.id
          && forked.json.result.turns.length === 1, forked.text);
      const orig = await act2('getJourney', { id: d.journey.id });
      check('original journey intact after fork', orig.json.result.turns.length === 2, orig.text);
    } finally {
      await app2.close().catch(() => {});
      fs.rmSync(tmp2, { recursive: true, force: true });
    }
  }

  // --- release hygiene: access token + CORS ---------------------------------
  {
    const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-smoke-auth-'));
    const app3 = await createApp({
      env: {
        ...process.env, LLM_PROVIDER: 'mock',
        WORLDSIM_ACCESS_TOKEN: 'smoke-token',
        CORS_ORIGIN: 'https://example.test',
      },
      dataDir: tmp3,
    });
    try {
      const port3 = await app3.listen(0);
      const base3 = `http://127.0.0.1:${port3}`;
      const noToken = await api(base3, 'POST', '/api/actions', { action: 'getHome', args: {} });
      check('access token required when set', noToken.status === 401, noToken.text);
      const health = await api(base3, 'GET', '/api/health');
      check('health stays open', health.status === 200);
      const withToken = await fetch(`${base3}/api/actions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer smoke-token' },
        body: JSON.stringify({ action: 'getHome', args: {} }),
      });
      check('access token accepted', withToken.status === 200);
      check('no wildcard CORS by default',
        withToken.headers.get('access-control-allow-origin') === null);
      const cors = await fetch(`${base3}/api/health`, {
        headers: { origin: 'https://example.test' },
      });
      check('allowlisted CORS origin echoed',
        cors.headers.get('access-control-allow-origin') === 'https://example.test');
      const evil = await fetch(`${base3}/api/health`, {
        headers: { origin: 'https://evil.test' },
      });
      check('non-allowlisted origin gets no CORS header',
        evil.headers.get('access-control-allow-origin') === null);
    } finally {
      await app3.close().catch(() => {});
      fs.rmSync(tmp3, { recursive: true, force: true });
    }
  }

  if (failures) {
    console.log(`[smoke] FAILED: ${failures} check(s)`);
    process.exit(1);
  }
  console.log('[smoke] all checks passed');
}

main().catch((err) => {
  console.error('[smoke] crashed:', err);
  process.exit(1);
});
