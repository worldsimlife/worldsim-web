import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, buildPrompt, SETTLEMENT_SCHEMA, applySettlement,
  projectVisibleState, dueInterlocks, advanceDay,
  buildReceptionPrompt, RECEPTION_SCHEMA,
  settlementViolations, playerDilemmaAllowed,
} from '../index.js';

// Assembled-seed shape: archive sections plus .pack (pack.json author
// layer, .pack.theme from theme.json), as the server's loadSeed builds it.
const seed = {
  pack: {
    id: 'westworld',
    name: '西部世界',
    reception: { character: 'Angela', ritualChoices: ['hat', 'outfit', 'weapon'], initialScene: { location: 'Welcome Center', timeOfDay: 'morning', title: '接待大厅' } },
    theme: {},
  },
  settingPublic: '一座以西部小镇为舞台的乐园。',
  characters: [
    { name: 'Angela', identity: '迎宾员', tier: '脚本', publicArchive: 'ANGELA-PUBLIC', engineArchive: 'ANGELA-ENGINE-SECRET' },
    { name: 'Dolores', identity: '农场主之女', tier: '漂移', publicArchive: 'DOLORES-PUBLIC', engineArchive: 'DOLORES-ENGINE-SECRET' },
    { name: 'Maeve', identity: '酒馆老板娘', tier: '觉醒', publicArchive: 'MAEVE-PUBLIC', engineArchive: 'MAEVE-ENGINE-SECRET' },
  ],
  regions: [
    { name: 'Welcome Center', publicArchive: '大厅公开档案', engineArchive: 'REGION-ENGINE-SECRET' },
    { name: 'Sweetwater', publicArchive: '小镇公开档案', engineArchive: 'TOWN-ENGINE-SECRET' },
  ],
  interlocks: [
    { id: 'noon-duel', timeOfDay: 'noon', location: 'Sweetwater', characters: ['Dolores'], description: '正午的对峙', public: true },
    { id: 'private-talk', timeOfDay: 'noon', location: 'Sweetwater', characters: ['Maeve'], description: '私密谈话', public: false, private: true },
  ],
};

const journeyState = (overrides = {}) => {
  const s = createInitialState(seed, { playerName: 'Guest' });
  return {
    ...s, phase: 'journey', location: 'Sweetwater', timeOfDay: 'noon', turn: 10,
    present: ['Dolores'],
    characters: {
      ...s.characters,
      Dolores: { ...s.characters.Dolores, present: true },
    },
    ...overrides,
  };
};

const baseSettlement = (overrides = {}) => ({
  narration: '正午的日光落在木板路上。Dolores 停下脚步，看着你。',
  options: ['和她交谈', '观察街道', '走进酒馆'],
  ...overrides,
});

// --- initial state & prompt partition --------------------------------------

test('createInitialState: reception phase, reception character present', () => {
  const s = createInitialState(seed, { playerName: 'Guest' });
  assert.equal(s.packId, 'westworld');
  assert.equal(s.phase, 'reception');
  assert.equal(s.location, 'Welcome Center');
  assert.deepEqual(s.present, ['Angela']);
  assert.equal(s.characters.Dolores.tier, '漂移');
  assert.equal(s.options.length, 3);
});

test('buildPrompt: focal public archive in full, engine archive never fed', () => {
  const s = createInitialState(seed);
  const { system, user } = buildPrompt(s, seed, '我四处看看');
  assert.match(user, /ANGELA-PUBLIC/);
  assert.doesNotMatch(user, /ENGINE-SECRET/);
  assert.doesNotMatch(system, /ENGINE-SECRET/);
  // Non-focal characters are a roster line, not a full archive.
  assert.doesNotMatch(user, /DOLORES-PUBLIC/);
  assert.match(user, /Dolores/);
  // Engine layer contributes only the state line.
  assert.match(user, /档位 脚本，偏离 0，对玩家好感 0，在场/);
  assert.match(user, /张力账（引擎层）：Angela渴望 32，自我调节 70，压力 20，防御完整度 85/);
  assert.match(system, /停链等待/);
});

test('SETTLEMENT_SCHEMA shape', () => {
  assert.deepEqual(SETTLEMENT_SCHEMA.required, ['narration', 'options']);
  assert.equal(SETTLEMENT_SCHEMA.properties.options.minItems, 3);
  assert.equal(SETTLEMENT_SCHEMA.properties.options.maxItems, 3);
  for (const f of ['decisions', 'characterUpdates', 'promiseUpdates', 'sceneItemUpdates',
    'playerUpdate', 'memoryNote', 'desireThreadUpdates', 'phaseTransition']) {
    assert.ok(f in SETTLEMENT_SCHEMA.properties, f);
  }
});

// --- tier double gate --------------------------------------------------------

test('tier-up blocked unless pressure >= 85 and defense <= 15', () => {
  for (const [pressure, defense] of [[84, 15], [85, 16], [20, 85]]) {
    const s = journeyState();
    Object.assign(s.characters.Dolores, { pressure, defense, desire: 100 });
    const { state, rejected } = applySettlement(s, baseSettlement({
      characterUpdates: [{ name: 'Dolores', tierUp: true }],
    }), { seed });
    // Desire at its threshold is loss of control, never tier-up.
    assert.equal(state.characters.Dolores.tier, '漂移', `${pressure}/${defense}`);
    assert.ok(rejected.some((r) => r.what.includes('tier')));
  }
});

test('tier-up passes the double gate, exactly one step, never down', () => {
  const s = journeyState();
  Object.assign(s.characters.Dolores, { pressure: 85, defense: 15 });
  // Requesting a two-step jump still only rises one level.
  const up = applySettlement(s, baseSettlement({
    characterUpdates: [{ name: 'Dolores', requestedTier: '变质' }],
  }), { seed });
  assert.equal(up.state.characters.Dolores.tier, '觉醒');
  assert.ok(up.rejected.some((r) => r.reason.includes('一次只升一级')));

  const down = applySettlement(up.state, baseSettlement({
    characterUpdates: [{ name: 'Dolores', requestedTier: '脚本' }],
  }), { seed });
  assert.equal(down.state.characters.Dolores.tier, '觉醒');
  assert.ok(down.rejected.some((r) => r.reason.includes('只升不降')));

  // Input state is immutable.
  assert.equal(s.characters.Dolores.tier, '漂移');
});

// --- options always 3 ---------------------------------------------------------

test('options are normalized to exactly 3', () => {
  const s = journeyState();
  for (const options of [[], ['只有一个'], ['一', '二', '三', '四', '五'], undefined]) {
    const { state } = applySettlement(s, baseSettlement({ options }), { seed });
    assert.equal(state.options.length, 3, JSON.stringify(options));
  }
  const exact = applySettlement(s, baseSettlement(), { seed });
  assert.deepEqual(exact.state.options, ['和她交谈', '观察街道', '走进酒馆']);
});

// --- promise ledger -------------------------------------------------------------

test('promises: near-duplicate dedupe, fulfill closes and leaves projection', () => {
  let s = journeyState();
  const add = (text) => applySettlement(s, baseSettlement({
    promiseUpdates: [{ action: 'add', from: 'Dolores', to: 'Guest', text }],
  }), { seed });

  let r = add('明天带你去镇上看看');
  s = r.state;
  assert.equal(s.promises.length, 1);

  r = add('明日带你进镇看看。'); // near-synonym rewording
  assert.equal(r.state.promises.length, 1);
  assert.ok(r.rejected.some((x) => x.what.startsWith('promise')));

  r = applySettlement(s, baseSettlement({
    promiseUpdates: [{ action: 'add', from: 'Maeve', to: 'Guest', text: '明天带你去镇上看看' }],
  }), { seed });
  s = r.state;
  assert.equal(s.promises.length, 2, 'same text from another person is a distinct promise');

  r = applySettlement(s, baseSettlement({
    promiseUpdates: [{ action: 'fulfill', text: '明天带你进镇看看' }],
  }), { seed });
  s = r.state;
  assert.equal(s.promises.filter((p) => p.status === 'fulfilled').length, 1);

  const visible = projectVisibleState(s, seed);
  assert.equal(visible.promises.length, 1);
  assert.ok(visible.promises.every((p) => p.status === 'open'));
});

// --- scene items ------------------------------------------------------------------

test('scene items: rename interception and basis-gated transfer', () => {
  let s = journeyState();
  let r = applySettlement(s, baseSettlement({
    narration: '梳妆台上放着一枚发针。',
    sceneItemUpdates: [{ action: 'add', name: '发针', location: 'Sweetwater', spot: '梳妆台' }],
  }), { seed });
  s = r.state;
  assert.equal(s.sceneItems.length, 1);
  const id = s.sceneItems[0].id;

  // Adding the same item under a modified name is a rename: rejected.
  r = applySettlement(s, baseSettlement({
    sceneItemUpdates: [{ action: 'add', name: '珍珠发针', location: 'Sweetwater' }],
  }), { seed });
  assert.equal(r.state.sceneItems.length, 1);
  assert.ok(r.rejected.some((x) => x.reason.includes('改名')));

  // Transfer without a basis quoted from narration: rejected.
  r = applySettlement(s, baseSettlement({
    sceneItemUpdates: [{ action: 'transfer', id, holder: 'Dolores' }],
  }), { seed });
  assert.equal(r.state.sceneItems[0].holder, null);

  // Transfer under a modified name: rejected even with basis.
  r = applySettlement(s, baseSettlement({
    narration: '她拾起了那枚珍珠发针。',
    sceneItemUpdates: [{ action: 'transfer', name: '珍珠发针', holder: 'Dolores', basis: '她拾起了那枚珍珠发针' }],
  }), { seed });
  assert.equal(r.state.sceneItems[0].holder, null);

  // Legal transfer: exact original name + basis found in narration.
  r = applySettlement(s, baseSettlement({
    narration: 'Dolores 从梳妆台上拾起发针，别进发间。',
    sceneItemUpdates: [{ action: 'transfer', name: '发针', holder: 'Dolores', basis: '拾起发针，别进发间' }],
  }), { seed });
  assert.equal(r.state.sceneItems[0].holder, 'Dolores');
  assert.equal(r.state.sceneItems[0].name, '发针');
});

// --- outfit / carried items basis gate ----------------------------------------------

test('outfit changes need a basis quoted from narration', () => {
  const s = journeyState();
  const noBasis = applySettlement(s, baseSettlement({
    characterUpdates: [{ name: 'Dolores', outfitAdd: ['蓝色长裙'] }],
    playerUpdate: { outfitAdd: ['黑帽子'] },
  }), { seed });
  assert.deepEqual(noBasis.state.characters.Dolores.outfit, []);
  assert.deepEqual(noBasis.state.player.outfit, []);
  assert.equal(noBasis.rejected.filter((r) => r.reason.includes('basis')).length, 2);

  const fakeBasis = applySettlement(s, baseSettlement({
    characterUpdates: [{ name: 'Dolores', outfitAdd: ['蓝色长裙'], basis: '她换上了蓝色长裙' }],
  }), { seed });
  assert.deepEqual(fakeBasis.state.characters.Dolores.outfit, [], 'basis must appear in narration');

  const ok = applySettlement(s, baseSettlement({
    narration: 'Dolores 换上了蓝色长裙，你也戴上了黑帽子。',
    characterUpdates: [{ name: 'Dolores', outfitAdd: ['蓝色长裙'], basis: '换上了蓝色长裙' }],
    playerUpdate: { outfitAdd: ['黑帽子'], basis: '戴上了黑帽子' },
  }), { seed });
  assert.deepEqual(ok.state.characters.Dolores.outfit, ['蓝色长裙']);
  assert.deepEqual(ok.state.player.outfit, ['黑帽子']);
});

// --- interlocks ------------------------------------------------------------------------

test('interlocks: due by time×place, private nodes and cooldown suppress', () => {
  const s = journeyState(); // noon @ Sweetwater, turn 10
  assert.deepEqual(dueInterlocks(s, seed).map((n) => n.id), ['noon-duel']);

  // Wrong time or place: nothing due.
  assert.deepEqual(dueInterlocks({ ...s, timeOfDay: 'morning' }, seed), []);
  assert.deepEqual(dueInterlocks({ ...s, location: 'Welcome Center' }, seed), []);
  // Reception never fires interlocks.
  assert.deepEqual(dueInterlocks({ ...s, phase: 'reception' }, seed), []);
  // Private location: nothing fires.
  const privateSeed = {
    ...seed,
    interlocks: [{ id: 'x', timeOfDay: 'noon', location: 'Dolores的卧室', characters: ['Dolores'], description: '', public: true }],
  };
  assert.deepEqual(dueInterlocks({ ...s, location: 'Dolores的卧室' }, privateSeed), []);
  // Cooldown: fired 2 turns ago.
  assert.deepEqual(dueInterlocks({ ...s, lastInterlockTurn: 8 }, seed), []);
  assert.equal(dueInterlocks({ ...s, lastInterlockTurn: 6 }, seed).length, 1);
  // Same node, same day: already logged.
  assert.deepEqual(dueInterlocks({ ...s, interlockLog: { 'noon-duel': s.day } }, seed), []);
  assert.equal(dueInterlocks({ ...s, interlockLog: { 'noon-duel': s.day - 1 } }, seed).length, 1);
});

test('applySettlement logs due interlocks and starts the cooldown', () => {
  const s = journeyState();
  const { state } = applySettlement(s, baseSettlement(), { seed });
  assert.equal(state.interlockLog['noon-duel'], s.day);
  assert.equal(state.lastInterlockTurn, s.turn + 1);
  assert.deepEqual(dueInterlocks(state, seed), []);
});

// --- advanceDay ----------------------------------------------------------------------------

test('advanceDay: deviation discounted by tier, tension falls back per tier', () => {
  const s = journeyState();
  const set = (name, patch) => { s.characters[name] = { ...s.characters[name], ...patch }; };
  set('Angela', { tier: '脚本', deviation: 80, pressure: '临界', defense: '崩解' });
  set('Dolores', { tier: '漂移', deviation: 50, pressure: '临界', defense: '彻底崩解' });
  set('Maeve', { tier: '觉醒', deviation: 50, pressure: '临界', defense: '彻底崩解' });
  s.characters.Ford = {
    tier: '变质', deviation: 50, pressure: '临界', defense: '彻底崩解',
    affinity: 0, note: '', dilemma: '', outfit: [], items: [], present: false, lastSeenTurn: 0, condition: '',
  };

  const next = advanceDay(s);
  assert.equal(next.day, s.day + 1);
  // Legacy enums migrate on the way in （临界 85 / 崩解 30 / 彻底崩解 10),
  // then each tier falls back: 脚本 full reset, 漂移 residue caps,
  // 觉醒/变质 carry (a day of pressure decay, defense not refilled).
  assert.deepEqual(
    [next.characters.Angela.deviation, next.characters.Angela.pressure, next.characters.Angela.defense],
    [0, 20, 85],
  );
  assert.deepEqual(
    [next.characters.Dolores.deviation, next.characters.Dolores.pressure, next.characters.Dolores.defense],
    [15, 40, 40],
  );
  assert.deepEqual(
    [next.characters.Maeve.deviation, next.characters.Maeve.pressure, next.characters.Maeve.defense],
    [35, 61, 10],
  );
  assert.deepEqual(
    [next.characters.Ford.deviation, next.characters.Ford.pressure, next.characters.Ford.defense],
    [50, 61, 10],
  );
  // Tiers never fall, input untouched.
  assert.equal(next.characters.Maeve.tier, '觉醒');
  assert.equal(s.characters.Maeve.deviation, 50);
});

// --- visible projection -----------------------------------------------------------------------

test('projectVisibleState: no engine layer, no desire threads, no fulfilled promises', () => {
  let s = journeyState();
  s.desireThreads = [{ text: 'DESIRE-SECRET', status: 'active' }];
  s.promises = [
    { id: 'p1', from: 'Dolores', to: 'Guest', text: '未了的事', status: 'open', turn: 1 },
    { id: 'p2', from: 'Dolores', to: 'Guest', text: '已兑现的事', status: 'fulfilled', turn: 1 },
  ];
  s.memories = [{ turn: 9, text: '一起看过日落', characters: ['Dolores'] }];
  s.characters.Dolores = {
    ...s.characters.Dolores, affinity: 30, note: '觉得你不像其他客人',
    dilemma: '想离开农场，又放不下父亲', outfit: ['蓝色长裙'], items: ['发针'],
  };

  const visible = projectVisibleState(s, seed);
  const serialized = JSON.stringify(visible);
  assert.doesNotMatch(serialized, /ENGINE-SECRET|DESIRE-SECRET|已兑现的事|desireThreads/);
  const dolores = visible.characters.find((c) => c.name === 'Dolores');
  assert.equal(dolores.tier, '漂移');
  assert.equal(dolores.attitude, '亲近');
  assert.equal(dolores.note, '觉得你不像其他客人');
  assert.equal(dolores.promises.length, 1);
  assert.equal(dolores.memories[0].text, '一起看过日落');
  assert.deepEqual(dolores.outfit, ['蓝色长裙']);
  assert.equal(visible.player.name, 'Guest');
});

// --- phase transition & misc gates ---------------------------------------------------------------

test('phaseTransition moves reception -> journey and never back', () => {
  const s = createInitialState(seed);
  const boarded = applySettlement(s, baseSettlement({
    narration: '列车缓缓启动。',
    phaseTransition: { to: 'journey', location: '列车' },
  }), { seed });
  assert.equal(boarded.state.phase, 'journey');
  assert.equal(boarded.state.location, '列车');

  const back = applySettlement(boarded.state, baseSettlement({
    phaseTransition: { to: 'reception' },
  }), { seed });
  assert.equal(back.state.phase, 'journey');
  assert.ok(back.rejected.some((r) => r.what === 'phaseTransition'));
});

test('empty narration rejects the whole settlement; unknown characters are not invented', () => {
  const s = journeyState();
  const empty = applySettlement(s, { narration: '  ', options: [] }, { seed });
  assert.equal(empty.state, s);
  assert.equal(empty.rejected.length, 1);

  const unknown = applySettlement(s, baseSettlement({
    characterUpdates: [{ name: '陌生人', affinityDelta: 5 }],
    present: ['Dolores', '陌生人'],
  }), { seed });
  assert.ok(!('陌生人' in unknown.state.characters));
  assert.deepEqual(unknown.state.present, ['Dolores']);
});

test('conflict lines land by title and project to the visible layer', () => {
  const s = journeyState();
  const r1 = applySettlement(s, baseSettlement({
    conflictUpdates: [{ title: '地契催缴', gist: '催缴信压在牧场头上。', involved: ['Dolores'] }],
  }), { seed });
  assert.equal(r1.state.conflicts.length, 1);
  const r2 = applySettlement(r1.state, baseSettlement({
    conflictUpdates: [{ title: '地契催缴', gist: '期限只剩三天。', involved: ['Maeve'] }],
  }), { seed });
  assert.equal(r2.state.conflicts.length, 1);
  assert.equal(r2.state.conflicts[0].gist, '期限只剩三天。');
  assert.deepEqual(r2.state.conflicts[0].involved, ['Dolores', 'Maeve']);
  const visible = projectVisibleState(r2.state, seed);
  assert.equal(visible.conflicts[0].title, '地契催缴');
});

test('reception prompt feeds only the public archive and carries the draft', () => {
  const { system, user } = buildReceptionPrompt(seed, {
    message: '我想看看自己能变成什么样',
    history: [{ role: 'angela', text: 'Welcome to Westworld.' }],
    draft: { guestName: '', hat: null },
    turnCount: 1,
    angela: { affinity: 3, deviation: 0, tier: '脚本', memories: [] },
  });
  assert.ok(user.includes('ANGELA-PUBLIC'));
  assert.ok(!user.includes('ANGELA-ENGINE-SECRET'));
  assert.ok(user.includes('我想看看自己能变成什么样'));
  assert.ok(system.includes('多条可演化的线索'));
  assert.deepEqual(RECEPTION_SCHEMA.required, ['reply', 'choices', 'readyToBoard', 'impression', 'draft']);
});

test('reception guidance replaces the host framing for non-host characters', () => {
  const guided = {
    ...seed,
    pack: { reception: { character: 'Angela', guidance: '她不是迎宾员，不会主动和陌生人说话。' } },
  };
  const { system } = buildReceptionPrompt(guided, { message: '抱歉', history: [], draft: {}, angela: {} });
  assert.ok(system.includes('她不是迎宾员'));
  assert.ok(!system.includes('探看他的欲望'));
  assert.ok(!system.includes('带到多远'));
});


// --- parity with the original space (2026-12-24 audit) ----------------------

test('interlocks: timetable ranges, phase labels, loose locations, public:false fires', () => {
  const s = journeyState();
  const tableSeed = {
    ...seed,
    interlocks: [
      { id: 'IL-05', timeOfDay: '09:30-11:00', location: 'Mariposa', characters: ['Maeve'], description: '抢劫', public: false },
      { id: 'IL-03', timeOfDay: '08:30-08:45', location: null, characters: ['Dolores'], description: '纠缠', public: false },
      { id: 'IL-11', timeOfDay: '触发式', location: 'Welcome Center', characters: ['Angela'], description: '迎宾', public: false },
    ],
  };
  // Phase label 上午 overlaps 09:30-11:00; prose location contains Mariposa.
  const due = dueInterlocks({ ...s, timeOfDay: '上午', location: 'Mariposa 酒馆大厅' }, tableSeed);
  assert.deepEqual(due.map((n) => n.id), ['IL-03']); // earliest overlapping node, one per turn
  // Clock time inside the range; null location surfaces anywhere.
  const due2 = dueInterlocks({ ...s, timeOfDay: '08:40', location: '甜水镇主街' }, tableSeed);
  assert.deepEqual(due2.map((n) => n.id), ['IL-03']);
  // 触发式 never fires on the clock.
  assert.deepEqual(
    dueInterlocks({ ...s, timeOfDay: '上午', location: 'Welcome Center', interlockLog: { 'IL-03': s.day, 'IL-05': s.day } }, tableSeed)
      .map((n) => n.id),
    [],
  );
});

test('non-looping characters keep tier null and skip deviation/tier settlement', () => {
  const fordSeed = {
    ...seed,
    characters: [...seed.characters,
      { name: 'Robert Ford', identity: '创造者', tier: null, publicArchive: 'FORD', engineArchive: '' }],
  };
  const s = createInitialState(fordSeed, { playerName: 'Guest' });
  assert.equal(s.characters['Robert Ford'].tier, null);
  const { state, rejected } = applySettlement(
    { ...s, phase: 'journey', turn: 3 },
    baseSettlement({
      characterUpdates: [{ name: 'Robert Ford', deviationDelta: 50, tierUp: true }],
    }),
    { seed: fordSeed },
  );
  assert.equal(state.characters['Robert Ford'].tier, null);
  assert.equal(state.characters['Robert Ford'].deviation, 0);
  assert.ok(rejected.some((r) => r.what.includes('tier')));
  const { user } = buildPrompt({ ...state, present: ['Robert Ford'] }, fordSeed, '看着福特');
  assert.ok(user.includes('非循环角色'));
});

test('aliases resolve: 安吉拉 and first names land on canonical characters', () => {
  const aliasSeed = {
    ...seed,
    characters: seed.characters.map((c) =>
      c.name === 'Angela' ? { ...c, aliases: ['安吉拉'] } : c),
  };
  const s = journeyState();
  const { state } = applySettlement(s, baseSettlement({
    present: ['安吉拉', 'Dolores'],
    characterUpdates: [{ name: '安吉拉', affinityDelta: 5 }],
    promiseUpdates: [{ action: 'add', from: '安吉拉', to: 'Guest', text: '为你留一顶帽子' }],
  }), { seed: aliasSeed });
  assert.equal(state.characters.Angela.affinity, 5);
  assert.deepEqual(state.present.sort(), ['Angela', 'Dolores']);
  assert.equal(state.promises[0].from, 'Angela');
  // Naming her in the action brings her full archive into focus.
  const { user } = buildPrompt(s, aliasSeed, '我问安吉拉一句话');
  assert.ok(user.includes('ANGELA-PUBLIC'));
});

test('departed characters leave presence even if settlement lists them', () => {
  const s = journeyState();
  const { state } = applySettlement(s, baseSettlement({
    narration: 'Dolores 转身离开了主街，往牧场走去。你站在原地看着她的背影。',
    present: ['Dolores'],
  }), { seed });
  assert.equal(state.characters.Dolores.present, false);
  assert.deepEqual(state.present, []);
  // Moving together is not departure.
  const { state: together } = applySettlement(s, baseSettlement({
    narration: '你牵着 Dolores 一起离开主街，往牧场走去。',
    present: ['Dolores'],
  }), { seed });
  assert.equal(together.characters.Dolores.present, true);
});

test('pressure ledger: player dilemma gated, recorded, violation-checked', () => {
  const s = journeyState(); // turn 10
  assert.equal(playerDilemmaAllowed({ ...s, turn: 0 }), false);
  assert.equal(playerDilemmaAllowed(s), true);
  const { state } = applySettlement(s, baseSettlement({ playerDilemma: true }), { seed });
  assert.equal(state.pressureLedger.lastPlayerDilemmaTurn, 11);
  assert.equal(playerDilemmaAllowed(state), false);
  const { rejected } = applySettlement(state, baseSettlement({ playerDilemma: true }), { seed });
  assert.ok(rejected.some((r) => r.what === 'playerDilemma'));
  const v = settlementViolations(state, baseSettlement({
    narration: '她看着你。「要么跟我走，要么留下，你只能选一个。」',
  }), { seed, playerAction: '我看着她' });
  assert.ok(v.some((x) => x.startsWith('压力账本修正')));
});

test('settlementViolations: stop-chain and companion vanishing', () => {
  const s = journeyState();
  const silence = settlementViolations(s, baseSettlement({
    narration: '「你愿意吗？」她问。你没有回答。镇上的钟敲了三下，街上的人散去，酒馆的门开了又关，' +
      '她转身走进人群，再没有回头，夕阳把主街染成一片橙红，远处传来马蹄声。',
  }), { seed, playerAction: '我站在她面前' });
  assert.ok(silence.some((x) => x.startsWith('停链修正')));
  const vanished = settlementViolations(s, baseSettlement({
    narration: '主街上人来人往，你独自走过杂货店，听见远处有钢琴声。',
  }), { seed, playerAction: '往前走', companions: ['Angela'] });
  assert.ok(vanished.some((x) => x.startsWith('同行连续性修正')));
  const clean = settlementViolations(s, baseSettlement({
    narration: 'Angela 立在你身侧，望着主街。「走吧。」她说。',
  }), { seed, playerAction: '往前走', companions: ['Angela'] });
  assert.deepEqual(clean, []);
});

test('prompt carries recent turns, conflict ledger, engine laws, registration excerpt', () => {
  const richSeed = {
    ...seed,
    pack: { ...seed.pack, engineLaws: 'LAWS-SECRET-LINE' },
    conflicts: [{ code: 'CT-01', title: '田园诗的裂缝', detail: '裂缝在扩大', involved: ['Dolores'], heat: 40 }],
    characters: seed.characters.map((c) => c.name === 'Dolores'
      ? { ...c, engineArchive: '### 世界法则·循环注册\n- 自主性初始值：漂移\n\n### 命运层\nFATE-SECRET' }
      : c),
  };
  let s = createInitialState(richSeed, { playerName: 'Guest' });
  s = { ...s, phase: 'journey', location: 'Sweetwater 主街', timeOfDay: '上午', turn: 5, present: ['Dolores'] };
  s.characters.Dolores.present = true;
  const { state } = applySettlement(s, baseSettlement({
    narration: 'Dolores 在主街停下，罐头滚到你脚边。',
  }), { seed: richSeed, playerAction: '弯腰捡起罐头' });
  const { user } = buildPrompt(state, richSeed, '把罐头递还给她');
  assert.ok(user.includes('【最近剧情】'));
  assert.ok(user.includes('罐头滚到你脚边'));
  assert.ok(user.includes('弯腰捡起罐头'));
  assert.ok(user.includes('CT-01'));
  assert.ok(user.includes('LAWS-SECRET-LINE'));
  assert.ok(user.includes('循环注册'));
  assert.ok(!user.includes('FATE-SECRET'));
  // Region fuzzy match: Sweetwater 主街 finds the Sweetwater archive.
  assert.ok(user.includes('小镇公开档案'));
});

test('fractional deltas round to integer stats, no float tails anywhere', () => {
  // The Angela case: reception deltas like 0.1 + 0.07 accumulated to
  // 0.17000000000000004 and showed verbatim in the relations list.
  const s = journeyState();
  s.characters.Angela.affinity = 0.17000000000000004;
  s.characters.Dolores.deviation = 2.6000000000000001;
  const { state } = applySettlement(s, baseSettlement({
    characterUpdates: [
      { name: 'Angela', affinityDelta: 0.1 },
      { name: 'Dolores', affinityDelta: 2.6, deviationDelta: 0.4 },
    ],
    playerUpdate: { moneyDelta: -0.4, staminaDelta: -3.6, reputationDelta: 1.5 },
    conflictUpdates: [{ title: '镇口对峙', heat: 33.333333333333336 }],
  }), { seed });
  assert.equal(state.characters.Angela.affinity, 0);
  assert.equal(state.characters.Dolores.affinity, 3);
  assert.equal(state.characters.Dolores.deviation, 3);
  assert.equal(state.player.money, Math.max(0, Math.round(s.player.money - 0.4)));
  assert.equal(state.player.stamina, Math.round(s.player.stamina - 3.6));
  assert.equal(state.player.reputation, Math.round(s.player.reputation + 1.5));
  assert.equal(state.conflicts.find((c) => c.title === '镇口对峙').heat, 33);
  // Legacy fractional state (pre-rounding saves) projects and prompts clean.
  const vis = projectVisibleState(s, seed);
  assert.equal(vis.characters.find((c) => c.name === 'Angela').affinity, 0);
  const { user } = buildPrompt(s, seed, '观察');
  assert.ok(!user.includes('0.17000000000000004'));
  assert.ok(user.includes('对玩家好感 0'));
});

// --- character chat ---------------------------------------------------------

import {
  buildChatPrompt, applyChatSettlement, chatOpeningDue, chatConfigFor,
} from '../index.js';

const chatSeed = {
  ...seed,
  pack: {
    ...seed.pack,
    chat: { characters: [{ name: 'Angela', expressions: { neutral: 'angela-chat/neutral.webp' } }] },
  },
};

test('chat: pack config gates who can be chatted with', () => {
  assert.ok(chatConfigFor(chatSeed, 'Angela'));
  assert.equal(chatConfigFor(chatSeed, 'Dolores'), null);
  assert.equal(chatConfigFor(seed, 'Angela'), null);
});

test('chat: prompt feeds full public archive + shared ledgers, no engine archive', () => {
  const s = journeyState({
    present: ['Angela'],
    promises: [{ id: 'p1', from: 'Angela', to: 'Guest', text: '明早在车站等他', status: 'open', turn: 9 }],
    memories: [{ turn: 9, text: '她在客房里睡着了', characters: ['Angela'] }],
  });
  s.characters.Angela = { ...s.characters.Angela, present: true, affinity: 100, tier: '觉醒', deviation: 100 };
  const { system, user } = buildChatPrompt(s, chatSeed, {
    character: 'Angela', kind: 'opening', phaseLabel: '深夜',
  });
  assert.ok(user.includes('ANGELA-PUBLIC'));
  assert.ok(!user.includes('ANGELA-ENGINE-SECRET'));
  assert.ok(user.includes('明早在车站等他'));
  assert.ok(user.includes('她在客房里睡着了'));
  assert.ok(user.includes('档位 觉醒'));
  assert.ok(system.includes('同一个人'));
});

test('chat: absent character hears nothing of the current scene', () => {
  // Dolores is in the scene; Angela is not. Her prompt carries only
  // what is hers: shared memory, open promise, impression, the last
  // time together, and roughly the day/period — never where he is now,
  // who is with him, or what just happened there.
  const s = journeyState({
    sceneTitle: '正午的对峙',
    promises: [{ id: 'p1', from: 'Angela', to: 'Guest', text: '明早在车站等他', status: 'open', turn: 9 }],
    memories: [
      { turn: 9, day: 1, text: '她在客房里睡着了', characters: ['Angela'] },
      { turn: 10, text: 'DOLORES-ONLY-MEMORY', characters: ['Dolores'] },
    ],
    recentTurns: [{
      turn: 10, day: 1, timeOfDay: 'noon', location: 'Sweetwater',
      sceneTitle: '正午的对峙', playerAction: '拔枪',
      narration: 'RECENT-SCENE-NARRATION',
    }],
  });
  s.characters.Angela = {
    ...s.characters.Angela, present: false, lastSeenTurn: 9,
    note: '他愿意把心里话说给她听。',
  };
  const lastEncounter = {
    day: 1, phase: '清晨', location: 'Welcome Center', sceneTitle: '接待大厅',
  };
  const { system, user } = buildChatPrompt(s, chatSeed, {
    character: 'Angela', kind: 'opening', phaseLabel: '正午',
    storyAdvanced: true, lastEncounter,
  });
  // Hers to speak from.
  assert.ok(user.includes('她在客房里睡着了'));
  assert.ok(user.includes('明早在车站等他'));
  assert.ok(user.includes('他愿意把心里话说给她听'));
  assert.ok(user.includes('上次同场：第1天清晨，Welcome Center《接待大厅》'));
  assert.ok(user.includes('眼下：第1天正午'));
  assert.ok(system.includes('承接你们上次见面'));
  // Not hers: current scene, its people, its latest turns, others'
  // memories, and no instruction to land in the advanced scene.
  assert.ok(!user.includes('正午的对峙'));
  assert.ok(!user.includes('RECENT-SCENE-NARRATION'));
  assert.ok(!user.includes('DOLORES-ONLY-MEMORY'));
  assert.ok(!user.includes('location:'));
  assert.ok(!user.includes('present:'));
  assert.ok(!system.includes('剧情已经推进'));
  assert.ok(!system.includes('眼下的场景'));

  // The same state with her in the scene keeps the current scene and
  // the latest turns (and still not Dolores's memory).
  s.characters.Angela = { ...s.characters.Angela, present: true };
  const inScene = buildChatPrompt(s, chatSeed, {
    character: 'Angela', kind: 'reply', message: '你还好吗', phaseLabel: '正午',
  });
  assert.ok(inScene.user.includes('正午的对峙'));
  // Scripted tier: scene and the player's words, not the narrator's
  // third-person rendering (channel filtering by tier).
  assert.ok(!inScene.user.includes('RECENT-SCENE-NARRATION'));
  assert.ok(inScene.user.includes('拔枪'));
  assert.ok(!inScene.user.includes('DOLORES-ONLY-MEMORY'));
  assert.ok(!inScene.user.includes('上次同场'));
});

test('chat: settlement lands in shared ledgers, never advances time/turn', () => {
  const s = journeyState({ present: ['Angela'] });
  s.characters.Angela = { ...s.characters.Angela, present: true, affinity: 40 };
  const before = structuredClone(s);
  const { state, reply } = applyChatSettlement(s, 'Angela', {
    segments: [
      { emotion: 'thinking', text: '她看着你。' },
      { emotion: 'happy', text: '「好，明早我陪你去。」' },
    ],
    affinityDelta: 2.6,
    impression: '他把心里话说给她听。',
    promiseUpdates: [{ action: 'add', from: 'Angela', to: 'Guest', text: '明早陪他去车站' }],
    memoryNote: 'Angela 答应明早陪 Guest 去车站',
  }, { kind: 'reply', guestText: '答应我，明早陪我去车站', guestId: 'g1', replyId: 'r1', at: '2026-12-25T00:00:00.000Z', phaseLabel: '深夜' });
  assert.equal(state.turn, before.turn);
  assert.equal(state.day, before.day);
  assert.equal(state.timeOfDay, before.timeOfDay);
  assert.equal(state.location, before.location);
  assert.deepEqual(state.present, before.present);
  assert.deepEqual(state.interlockLog, before.interlockLog);
  assert.equal(state.characters.Angela.affinity, 43);
  assert.equal(state.characters.Angela.note, '他把心里话说给她听。');
  assert.equal(state.promises.filter((p) => p.status === 'open').length, 1);
  assert.equal(state.memories.length, 1);
  assert.equal(state.chat.Angela.messages.length, 2);
  assert.equal(reply.segments.length, 2);
  // Input untouched.
  assert.equal(s.chat.Angela, undefined);
});

test('chat: duplicate promise/memory rejected, affinity delta clamped', () => {
  const s = journeyState({
    promises: [{ id: 'p1', from: 'Angela', to: 'Guest', text: '明早陪他去车站', status: 'open', turn: 9 }],
    memories: [{ turn: 10, text: 'Angela 答应明早陪 Guest 去车站', characters: ['Angela'], source: 'chat' }],
  });
  const { state, rejected } = applyChatSettlement(s, 'Angela', {
    segments: [{ emotion: 'neutral', text: '「嗯。」' }],
    affinityDelta: 50,
    promiseUpdates: [{ action: 'add', from: 'Angela', to: 'Guest', text: '明天早上陪他去车站' }],
    memoryNote: 'Angela 答应明早陪 Guest 去车站',
  }, { kind: 'reply', guestText: '再答应一次', at: '2026-12-25T00:05:00.000Z', phaseLabel: '深夜' });
  assert.equal(state.promises.length, 1);
  assert.equal(state.memories.length, 1);
  assert.ok(rejected.length >= 2);
  assert.ok(state.characters.Angela.affinity <= 5);
});

test('chat: opening due on first chat, >30min gap, or day/period change', () => {
  const s = journeyState();
  const ctx = { day: 1, phase: '深夜' };
  const now = Date.parse('2026-12-25T01:00:00.000Z');
  assert.equal(chatOpeningDue(s, 'Angela', ctx, now), true);
  const { state } = applyChatSettlement(s, 'Angela', {
    segments: [{ emotion: 'happy', text: '「你来了。」' }],
  }, { kind: 'opening', at: '2026-12-25T00:50:00.000Z', phaseLabel: '深夜' });
  state.day = 1;
  assert.equal(chatOpeningDue(state, 'Angela', ctx, now), false);
  assert.equal(chatOpeningDue(state, 'Angela', ctx, now + 31 * 60_000), true);
  assert.equal(chatOpeningDue(state, 'Angela', { day: 1, phase: '清晨' }, now), true);
  assert.equal(chatOpeningDue(state, 'Angela', { day: 2, phase: '深夜' }, now), true);
});

test('chat: story advancing since the last chat reopens fresh, however soon', () => {
  const s = journeyState(); // turn 10
  const now = Date.parse('2026-12-25T01:00:00.000Z');
  const { state } = applyChatSettlement(s, 'Angela', {
    segments: [{ emotion: 'happy', text: '「你来了。」' }],
  }, { kind: 'opening', at: '2026-12-25T00:59:00.000Z', phaseLabel: '深夜', storyMark: 10 });
  state.day = 1;
  const ctx = { day: 1, phase: '深夜', storyMark: 10 };
  // Same scene, a minute later: replay, no duplicate opening.
  assert.equal(chatOpeningDue(state, 'Angela', ctx, now), false);
  // The story advanced one turn meanwhile: fresh opening, gap or not.
  assert.equal(chatOpeningDue(state, 'Angela', { ...ctx, storyMark: 11 }, now), true);
  // Legacy record without a watermark falls back to the message turn.
  delete state.chat.Angela.storyMark;
  assert.equal(chatOpeningDue(state, 'Angela', ctx, now), false);
  assert.equal(chatOpeningDue(state, 'Angela', { ...ctx, storyMark: 12 }, now), true);
  // Reception watermark is the dialogue length: new reception progress
  // reopens too, unchanged progress does not.
  const { state: recState } = applyChatSettlement(s, 'Angela', {
    segments: [{ emotion: 'happy', text: '「坐近一点。」' }],
  }, { kind: 'opening', at: '2026-12-25T00:59:00.000Z', phaseLabel: '深夜', storyMark: 4 });
  recState.day = 1;
  assert.equal(chatOpeningDue(recState, 'Angela', { day: 1, phase: '深夜', storyMark: 4 }, now), false);
  assert.equal(chatOpeningDue(recState, 'Angela', { day: 1, phase: '深夜', storyMark: 6 }, now), true);
  // The advanced opening prompt says so, so she lands in the new scene
  // (she is in it: an absent character never hears of the advance).
  state.characters.Angela = { ...state.characters.Angela, present: true };
  const { system } = buildChatPrompt(state, chatSeed, {
    character: 'Angela', kind: 'opening', phaseLabel: '深夜', storyAdvanced: true,
  });
  assert.ok(system.includes('剧情已经推进'));
});

test('chat: main-stage prompt echoes recent chat with a focal character', () => {
  const s = journeyState({ present: ['Angela'] });
  s.characters.Angela = { ...s.characters.Angela, present: true };
  const { state } = applyChatSettlement(s, 'Angela', {
    segments: [{ emotion: 'happy', text: '「明早见。」' }],
  }, { kind: 'reply', guestText: '明早车站见', at: '2026-12-25T00:00:00.000Z', phaseLabel: '深夜' });
  const { user } = buildPrompt(state, chatSeed, '看着她');
  assert.ok(user.includes('近距离交谈'));
  assert.ok(user.includes('明早见'));
});

test('chat: main stage carries everything said since the last action', () => {
  // Turn 10, Dolores present. Angela was chatted with after the last
  // action (stamped turn 10) though she is not in the scene: all six
  // fresh lines ride into the next scene, her older line does not.
  // Dolores only has older chat: the last four anchor continuity.
  // Maeve's older chat, not focal and not fresh, stays out.
  const line = (turn, text, role = 'character') => ({
    id: `${turn}-${text}`, role, kind: 'reply', turn,
    segments: [{ emotion: 'neutral', text }],
  });
  const s = journeyState({
    chat: {
      Angela: {
        lastChatAt: null,
        messages: [
          line(8, 'ANGELA-OLD'),
          line(10, 'FRESH-1', 'guest'), line(10, 'FRESH-2'),
          line(10, 'FRESH-3', 'guest'), line(10, 'FRESH-4'),
          line(10, 'FRESH-5', 'guest'), line(10, 'FRESH-6'),
        ],
      },
      Dolores: {
        lastChatAt: null,
        messages: [
          line(9, 'ANCHOR-0'), line(9, 'ANCHOR-1'), line(9, 'ANCHOR-2'),
          line(9, 'ANCHOR-3'), line(9, 'ANCHOR-4'),
        ],
      },
      Maeve: { lastChatAt: null, messages: [line(9, 'MAEVE-OLD')] },
    },
  });
  const { user } = buildPrompt(s, chatSeed, '看着街道');
  for (const marker of ['FRESH-1', 'FRESH-2', 'FRESH-3', 'FRESH-4', 'FRESH-5', 'FRESH-6']) {
    assert.ok(user.includes(marker), `fresh line ${marker} carried`);
  }
  assert.ok(!user.includes('ANGELA-OLD'));
  assert.ok(user.includes('上一幕之后说过的话'));
  for (const marker of ['ANCHOR-1', 'ANCHOR-2', 'ANCHOR-3', 'ANCHOR-4']) {
    assert.ok(user.includes(marker), `anchor line ${marker} carried`);
  }
  assert.ok(!user.includes('ANCHOR-0'));
  assert.ok(!user.includes('MAEVE-OLD'));
});

test('chat: reception chat prompt knows the draft and the dialogue so far', () => {
  const s = createInitialState(seed, { playerName: '明天' });
  const { system, user } = buildChatPrompt(s, chatSeed, {
    character: 'Angela', kind: 'opening', phaseLabel: '清晨',
    reception: {
      draft: {
        guestName: '明天', hat: 'black', identity: null, outfit: '',
        gear: [], gearExcluded: [], desireThreads: ['想看看自己能变成什么样'],
        desire: '', desireResolved: false,
      },
      history: [
        { role: 'angela', text: '「Welcome to Westworld.」' },
        { role: 'guest', text: '你是真的吗？' },
      ],
      impression: '这位客人在试探这个世界',
    },
  });
  assert.ok(system.includes('尚未转场'));
  assert.ok(user.includes('接待进度'));
  assert.ok(user.includes('黑帽'));
  assert.ok(user.includes('想看看自己能变成什么样'));
  assert.ok(user.includes('你是真的吗？'));
  assert.ok(user.includes('这位客人在试探这个世界'));
  assert.ok(!user.includes('ANGELA-ENGINE-SECRET'));
});

test('reception: prompt echoes a close-up chat held during reception', () => {
  const { user } = buildReceptionPrompt(seed, {
    message: '就白帽吧',
    history: [],
    draft: {
      guestName: '', hat: null, identity: null, outfit: '', gear: [],
      gearExcluded: [], desireThreads: [], desire: '', desireResolved: false,
    },
    turnCount: 3,
    angela: {
      affinity: 3, deviation: 0, tier: '脚本',
      memories: ['Angela在近距离交谈中答应明早陪Guest去车站'],
      note: '他愿意把心里话说给她听。',
      promises: [{ from: 'Angela', to: 'Guest', text: '明早陪他去车站', status: 'open' }],
      chatLines: ['Guest：答应我，明早陪我去车站', 'Angela：「好。明早，我陪你去。」'],
    },
  });
  assert.ok(user.includes('刚才近距离交谈里说过的话'));
  assert.ok(user.includes('明早陪他去车站'));
  assert.ok(user.includes('他愿意把心里话说给她听'));
});


test('tier caps: script archive hides awakened layer, awakened keeps all', async () => {
  const { visibleArchive, tierCapLine, scheduleLine, memoryVisibleTo } =
    await import('../src/tier.js');
  const arch = [
    '- **表层（日常）：** 在酒馆弹琴，让客人满意',
    '- **深层（心底的冲动）：** 不再想被任何人碰',
    '- **醒悟向往（若她醒来）：** 第一次说想要',
    '她坐在钢琴前，笑容带着一点醉意。',
  ].join('\n');
  const script = visibleArchive(arch, '脚本');
  assert.ok(script.includes('弹琴'));
  assert.ok(!script.includes('不再想被任何人碰'));
  assert.ok(!script.includes('第一次说想要'));
  assert.equal(visibleArchive(arch, '觉醒'), arch);
  assert.ok(tierCapLine('脚本').includes('正常的一天'));
  const eng = '| 08:30-10:00 | Mariposa·钢琴角落 | 坐在钢琴前弹琴 |';
  assert.ok(scheduleLine(eng, '上午').includes('钢琴角落'));
  assert.equal(memoryVisibleTo({ day: 3 }, '脚本', 4), false);
  assert.equal(memoryVisibleTo({ day: 4 }, '脚本', 4), true);
  assert.equal(memoryVisibleTo({ day: 3 }, '觉醒', 4), true);
});

import {
  chatEligible, hasMetCharacter, isChatExcluded,
  chatHasPresetPortrait, chatPortraitPrompt,
} from '../index.js';

const universalSeed = {
  pack: {
    reception: { character: 'Angela' },
    playerCharacter: 'Guest',
    chat: {
      characters: [{ name: 'Angela', expressions: { neutral: 'a.webp' } }],
      exclude: ['Kid'],
      portraitStyle: '电影感写实。',
    },
  },
  characters: [
    { name: 'Angela', identity: '迎宾员', publicArchive: '## 外貌\n白金盘发。' },
    { name: 'Hector', identity: '土匪头子', publicArchive: '## 外在特征\n### 整体形象\n黑衣黑帽，坐在角落里也像占着整间屋子。\n### 外貌\n络腮胡，左颊有疤。\n### 能力\n骑射。' },
    { name: 'Kid', identity: '少年', publicArchive: '' },
    { name: 'Guest', identity: '客人', publicArchive: '' },
  ],
};

test('chat: universal eligibility is met-based, affinity never gates', () => {
  const s = {
    player: { name: 'Guest' }, present: [], memories: [], promises: [], chat: {},
    characters: {
      Angela: { present: false, lastSeenTurn: 0, affinity: 0 },
      Hector: { present: false, lastSeenTurn: 0, affinity: -80 },
      Kid: { present: true, lastSeenTurn: 3, affinity: 50 },
      Guest: { present: true, lastSeenTurn: 3, affinity: 0 },
    },
  };
  assert.equal(chatEligible(universalSeed, s, 'Angela'), true, 'receptionist met by definition');
  assert.equal(chatEligible(universalSeed, s, 'Hector'), false, 'unmet, however preset or hostile');
  s.characters.Hector.lastSeenTurn = 2;
  assert.equal(hasMetCharacter(s, 'Hector'), true);
  assert.equal(chatEligible(universalSeed, s, 'Hector'), true, 'hostile but met: can chat');
  assert.equal(isChatExcluded(universalSeed, 'Kid'), true);
  assert.equal(chatEligible(universalSeed, s, 'Kid'), false, 'excluded even when met and present');
  assert.equal(chatEligible(universalSeed, s, 'Guest'), false, 'never the player');
  assert.equal(chatEligible(universalSeed, s, 'Nobody'), false);
  assert.equal(
    chatEligible(universalSeed, s, 'Hector', { reception: true }), false,
    'reception is the receptionist only');
});

test('chat: preset portrait detection and generated-portrait prompt', () => {
  assert.equal(chatHasPresetPortrait(universalSeed, 'Angela'), true);
  assert.equal(chatHasPresetPortrait(universalSeed, 'Hector'), false);
  const prompt = chatPortraitPrompt(universalSeed, 'Hector');
  assert.match(prompt, /Hector（土匪头子）/);
  assert.match(prompt, /整体形象：黑衣黑帽，坐在角落里也像占着整间屋子/);
  assert.match(prompt, /外貌：络腮胡，左颊有疤/);
  assert.ok(!prompt.includes('骑射'), 'look sections only, no abilities');
  assert.match(prompt, /电影感写实/);
  assert.match(prompt, /不要出现任何文字/);
});

import { stillOffer, stillCast, stillPrompt } from '../index.js';

test('stills: placeholder only on scene-change and latest scenes', () => {
  const base = { imageAvailable: true, hasStill: false, hadStill: false };
  assert.equal(stillOffer({ ...base, location: '酒馆', prevLocation: null, isLatest: false }), true, 'first scene');
  assert.equal(stillOffer({ ...base, location: '牧场', prevLocation: '酒馆', isLatest: false }), true, 'scene change');
  assert.equal(stillOffer({ ...base, location: '酒馆', prevLocation: '酒馆', isLatest: false }), false, 'same-scene middle');
  assert.equal(stillOffer({ ...base, location: '酒馆', prevLocation: '酒馆', isLatest: true }), true, 'latest');
  assert.equal(stillOffer({ ...base, location: '牧场', prevLocation: '酒馆', isLatest: true, hasStill: true }), false, 'still already shows');
  assert.equal(stillOffer({ ...base, location: '酒馆', prevLocation: '酒馆', isLatest: false, hadStill: true }), true, 'deleted still returns to placeholder');
  assert.equal(stillOffer({ ...base, imageAvailable: false, location: '牧场', prevLocation: null, isLatest: true }), false, 'no image provider, no placeholder');
});

test('stills: prompt carries scene and cast appearance, excluded never appear', () => {
  assert.deepEqual(stillCast(universalSeed, ['Hector', 'Kid', 'Guest', 'Nobody']), ['Hector']);
  const prompt = stillPrompt(universalSeed, {
    location: '酒馆', sceneTitle: '角落', phase: '夜晚', day: 2,
    narration: '他坐在角落里，酒杯停在半空。',
    present: ['Hector', 'Kid'],
  });
  assert.match(prompt, /横幅电影剧照：酒馆 《角落》，第2天 · 夜晚/);
  assert.match(prompt, /这一幕的瞬间：他坐在角落里/);
  assert.match(prompt, /- Hector（土匪头子）/);
  assert.match(prompt, /外貌与衣着：络腮胡，左颊有疤/);
  assert.match(prompt, /衣着补充：黑衣黑帽/);
  assert.ok(!prompt.includes('Kid'), 'excluded character not in cast');
  assert.ok(!prompt.includes('骑射'), 'look sections only');
  assert.match(prompt, /电影感写实/);
  assert.match(prompt, /只出现上面列出的人物，不要添加任何其他人物/);
  assert.match(prompt, /不要露脸/, 'player never shows a face');
});

test('stills: clothing detail past the old head-truncation is anchored per person', () => {
  // Face paragraph first, clothing after it — the shape real
  // archives take. A 260-char head cut used to lose the dress.
  const face = '白金色头发梳成复古波浪盘发，前额无刘海。脸部轮廓清晰，颧骨不高，下颌线利落。'
    + '肤色白皙细腻，细眉，蓝色眼睛，砖红色口红，唇线一丝不苟。'.repeat(3);
  const seed2 = {
    pack: { playerCharacter: 'Guest', chat: { exclude: [], portraitStyle: '电影感写实。' } },
    characters: [{
      name: 'Host', identity: '迎宾员',
      publicArchive: '## 整体形象\n她站在白色大厅中央，气场安静。'
        + '她身上有晚香玉的气味，像白色缎面滑过皮肤。\n'
        + `## 外貌\n${face}白色高领露背礼服——高领裹住脖颈，无袖，`
        + '柔软顺滑的缎面面料贴着身体，从背后看整片后背裸露。'
        + '她身上混着微温的白花香气。',
    }],
  };
  const prompt = stillPrompt(seed2, {
    location: '大厅', phase: '上午', day: 1,
    narration: '她站在大厅中央。', present: ['Host'],
  });
  assert.match(prompt, /逐人锚定/);
  assert.match(prompt, /脸型、发型与发色、衣着的颜色、领型、露背与款式、材质/);
  assert.match(prompt, /白色高领露背礼服——高领裹住脖颈，无袖/);
  assert.match(prompt, /缎面面料/);
  assert.match(prompt, /整片后背裸露/);
  assert.ok(!prompt.includes('晚香玉'), 'pure-scent sentences carry no drawable fact');
  assert.ok(!prompt.includes('白花香气'), 'scent tail of appearance section dropped');
});

// --- output language ---------------------------------------------------------

import {
  normalizeLanguage, languageOf, outputLanguageDirective, dictionaryKey,
} from '../index.js';

test('language: normalization, pack declaration, override, default', () => {
  assert.equal(normalizeLanguage('en-us'), 'en-US');
  assert.equal(normalizeLanguage('ZH_cn'), 'zh-CN');
  assert.equal(normalizeLanguage('not a language!'), null);
  assert.equal(languageOf(seed), 'zh-CN');
  assert.equal(languageOf({ pack: { language: 'en' } }), 'en');
  assert.equal(languageOf({ pack: { language: 'en' } }, 'ja'), 'ja');
  assert.equal(languageOf({ pack: { language: 'bogus tag' } }), 'zh-CN');
  assert.equal(dictionaryKey('en-GB'), 'en');
  assert.equal(dictionaryKey('fr'), 'zh');
});

test('language: default injects nothing; en directive rides all three prompts', () => {
  assert.equal(outputLanguageDirective('zh-CN'), '');
  const enSeed = { ...seed, pack: { ...seed.pack, language: 'en' } };
  const s = journeyState();
  for (const { system } of [
    buildPrompt(s, enSeed, 'look around'),
    buildReceptionPrompt(enSeed, { message: 'hello', history: [], draft: {}, angela: {} }),
    buildChatPrompt(s, enSeed, { character: 'Angela', kind: 'opening' }),
  ]) {
    assert.match(system, /Output language: write every player-visible string in English \(en\)/);
    assert.match(system, /must not be translated/);
  }
  // Default path is byte-identical to a seed with no language at all.
  const zhSeed = { ...seed, pack: { ...seed.pack, language: 'zh-CN' } };
  assert.equal(
    buildPrompt(s, zhSeed, '观察').system,
    buildPrompt(s, seed, '观察').system,
  );
});

test('language: fallback options follow the configured language', () => {
  const enSeed = { ...seed, pack: { ...seed.pack, language: 'en' } };
  const initial = createInitialState(enSeed, { playerName: 'Guest' });
  assert.ok(initial.options.every((o) => !/[一-鿿]/.test(o)));
  const settled = applySettlement(journeyState(), { narration: 'Noon.', options: [] },
    { seed: enSeed });
  assert.equal(settled.state.options.length, 3);
  assert.ok(settled.state.options.every((o) => !/[一-鿿]/.test(o)));
  const zhInitial = createInitialState(seed, { playerName: 'Guest' });
  assert.ok(zhInitial.options.every((o) => /[一-鿿]/.test(o)));
});

// --- dual-system journey chat (fast + supplement) ---------------------------

import {
  buildChatFastPrompt, buildChatDeepPrompt, chatDeepIndex, chatPendingDeep,
} from '../index.js';

const dualSeed = {
  ...chatSeed,
  characters: chatSeed.characters.map((c) => c.name === 'Angela'
    ? {
      ...c,
      publicArchive: [
        '# Angela', '',
        '### 性格', '', '温柔克制，笑意恰到好处。', '',
        '### 核心欲望 (Desire)', '',
        '- **表层（日常）：** 把每一位客人妥帖送上列车',
        '- **深层（心底的冲动）：** DEEP-DESIRE-SECRET', '',
        '### 语气特征（对话风格）', '', '轻声、留白。', '',
        '### 关系锚点 (Relationship Anchor)', '', '她亲手送上车的人。', '',
        '### 生平概要', '', 'ARCHIVE-BIO-DETAIL', '',
        '### 醒悟向往', '', 'AWAKENING-SECRET',
      ].join('\n'),
    }
    : c),
};

function dualState(tier = '脚本', present = true) {
  const s = journeyState({
    day: 4, present: present ? ['Angela'] : ['Dolores'],
    promises: [{ id: 'p1', from: 'Angela', to: 'Guest', text: '明早在车站等他', status: 'open', turn: 9 }],
    memories: [
      { turn: 9, day: 3, text: 'PAST-DAY-MEMORY', characters: ['Angela'] },
      { turn: 10, day: 4, text: 'TODAY-MEMORY', characters: ['Angela'] },
    ],
    recentTurns: [{
      turn: 10, day: 4, timeOfDay: 'noon', location: 'Sweetwater',
      sceneTitle: '正午的对峙', playerAction: '推门', narration: 'RECENT-NARRATION',
    }],
  });
  s.characters.Angela = {
    ...s.characters.Angela, present, tier, lastSeenTurn: 9, affinity: 40,
  };
  return s;
}

test('chat dual: fast prompt carries lean core + index, tier gate first', () => {
  const s = dualState('脚本');
  const { system, user } = buildChatFastPrompt(s, dualSeed, {
    character: 'Angela', message: '你还记得答应过什么吗', phaseLabel: '正午',
  });
  // Core: personality, surface desire only, tone, anchor.
  assert.ok(user.includes('温柔克制'));
  assert.ok(user.includes('把每一位客人妥帖送上列车'));
  assert.ok(user.includes('轻声、留白'));
  assert.ok(user.includes('她亲手送上车的人'));
  // Index lists visible sections + ledgers, counts tier-visible only.
  assert.ok(user.includes('- 生平概要'));
  assert.ok(user.includes('共同记忆（1 条'));
  assert.ok(user.includes('承诺账本（1 条'));
  assert.ok(user.includes('明早在车站等他')); // open promise rides fast
  // Nothing deep leaks into core or index for a scripted character.
  for (const secret of ['DEEP-DESIRE-SECRET', 'AWAKENING-SECRET', 'ARCHIVE-BIO-DETAIL',
    'PAST-DAY-MEMORY', 'TODAY-MEMORY', 'RECENT-NARRATION', 'ANGELA-ENGINE-SECRET']) {
    assert.ok(!user.includes(secret), `fast prompt leaked ${secret}`);
  }
  assert.ok(system.includes('needDeep'));
  assert.ok(system.includes('硬事实不要说死'));
});

test('chat dual: absent fast prompt feeds no current scene', () => {
  const s = dualState('脚本', false);
  const { user } = buildChatFastPrompt(s, dualSeed, {
    character: 'Angela', message: '在吗', phaseLabel: '正午',
    lastEncounter: { day: 3, phase: '清晨', location: 'Welcome Center', sceneTitle: '接待大厅' },
  });
  assert.ok(!user.includes('location:'));
  assert.ok(!user.includes('正午的对峙'));
  assert.ok(!user.includes('最近剧情'));
  assert.ok(user.includes('上次同场'));
  assert.ok(user.includes('远程私聊'));
});

test('chat dual: deep retrieval is tier-gated and index-validated', () => {
  const s = dualState('脚本');
  const { user } = buildChatDeepPrompt(s, dualSeed, {
    character: 'Angela', message: '你还记得答应过什么吗', phaseLabel: '正午',
    deepSections: ['共同记忆', '承诺账本', '生平概要', '醒悟向往', '不存在的节'],
    priorSegments: [{ emotion: 'thinking', text: '「你怕我忘了？」' }],
    turnId: 'g1',
  });
  assert.ok(user.includes('TODAY-MEMORY'));
  assert.ok(!user.includes('PAST-DAY-MEMORY')); // cross-day raw stays out
  assert.ok(user.includes('ARCHIVE-BIO-DETAIL'));
  assert.ok(!user.includes('AWAKENING-SECRET')); // not in her index at all
  assert.ok(user.includes('你怕我忘了')); // prior segment carried
  const index = chatDeepIndex(s, dualSeed, 'Angela', { present: true });
  assert.ok(!index.some((e) => e.id === '醒悟向往'));
  // Awakened: the full layer is hers again.
  const awake = dualState('觉醒');
  const deep = buildChatDeepPrompt(awake, dualSeed, {
    character: 'Angela', message: '还记得吗', phaseLabel: '正午',
    deepSections: ['共同记忆'], turnId: 'g1',
  });
  assert.ok(deep.user.includes('PAST-DAY-MEMORY'));
});

test('chat dual: settlement only on the final segment, pendingDeep marker', () => {
  const s = dualState('觉醒');
  const fast = applyChatSettlement(s, 'Angela', {
    segments: [{ emotion: 'thinking', text: '「你怕我忘了？」' }],
    needDeep: true,
    affinityDelta: 5, impression: '不该落账',
    promiseUpdates: [{ action: 'add', from: 'Angela', to: 'Guest', text: '不该落账的承诺' }],
    memoryNote: '不该落账的记忆',
  }, {
    kind: 'reply', guestText: '你还记得答应过什么吗', guestId: 'g1', replyId: 'r1',
    at: '2026-12-28T00:00:00.000Z', phaseLabel: '正午', settle: false,
    pendingDeep: { turnId: 'g1', deepSections: ['承诺账本'], supplementsDone: 0, guestText: '你还记得答应过什么吗' },
  });
  assert.equal(fast.state.characters.Angela.affinity, 40);
  assert.equal(fast.state.promises.length, 1);
  assert.equal(fast.state.memories.length, 2);
  assert.equal(chatPendingDeep(fast.state, 'Angela').turnId, 'g1');
  assert.equal(fast.state.chat.Angela.messages.length, 2);
  const seqAfterFast = fast.state.chatSeq;

  const deep = applyChatSettlement(fast.state, 'Angela', {
    segments: [{ emotion: 'happy', text: '「明早车站，我没忘。」' }],
    needDeep: false, affinityDelta: 2, impression: '他认真记着答应过的事。',
  }, {
    kind: 'reply', replyId: 'r2', at: '2026-12-28T00:00:05.000Z',
    phaseLabel: '正午', supplementOf: 'g1', supplementNo: 1,
    clearPendingDeep: true,
  });
  assert.equal(deep.state.characters.Angela.affinity, 42);
  assert.equal(chatPendingDeep(deep.state, 'Angela'), null);
  assert.equal(deep.state.chat.Angela.messages.length, 3);
  assert.equal(deep.reply.supplementOf, 'g1');
  assert.ok(deep.state.chatSeq > seqAfterFast);
  // World time never moved.
  assert.equal(deep.state.turn, s.turn);
  assert.equal(deep.state.day, s.day);
});

test('chat dual: deep memory retrieval reaches early ledger entries', () => {
  const s = dualState('觉醒');
  s.memories = [
    { turn: 1, day: 1, text: '接待大厅里她亲手替他穿上绅士外套', characters: ['Angela'] },
    ...Array.from({ length: 40 }, (_, i) => ({
      turn: 10 + i, day: 4, text: `近来第${i}件小事`, characters: ['Angela'],
    })),
  ];
  const { user } = buildChatDeepPrompt(s, dualSeed, {
    character: 'Angela', message: '接待大厅那天你亲手替我做了什么', phaseLabel: '清晨',
    deepSections: ['共同记忆'], turnId: 'g9',
  });
  assert.ok(user.includes('亲手替他穿上绅士外套'));
});
