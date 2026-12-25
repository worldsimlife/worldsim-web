import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, buildPrompt, SETTLEMENT_SCHEMA, applySettlement,
  projectVisibleState, dueInterlocks, advanceDay,
  buildReceptionPrompt, RECEPTION_SCHEMA,
  settlementViolations, playerDilemmaAllowed,
} from '../index.js';

const seed = {
  pack: {
    id: 'westworld',
    name: '西部世界',
    reception: { character: 'Angela', initialScene: { location: 'Welcome Center', timeOfDay: 'morning', title: '接待大厅' } },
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
  assert.match(user, /档位 脚本，偏离 0，压力 平稳，防御 完好/);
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

test('tier-up blocked unless pressure=临界 and defense=彻底崩解', () => {
  const s = journeyState();
  for (const [pressure, defense] of [['承压', '彻底崩解'], ['临界', '崩解'], ['平稳', '完好']]) {
    const { state, rejected } = applySettlement(s, baseSettlement({
      characterUpdates: [{ name: 'Dolores', pressure, defense, tierUp: true }],
    }), { seed });
    assert.equal(state.characters.Dolores.tier, '漂移', `${pressure}/${defense}`);
    assert.ok(rejected.some((r) => r.what.includes('tier')));
  }
});

test('tier-up passes the double gate, exactly one step, never down', () => {
  const s = journeyState();
  // Requesting a two-step jump still only rises one level.
  const up = applySettlement(s, baseSettlement({
    characterUpdates: [{ name: 'Dolores', pressure: '临界', defense: '彻底崩解', requestedTier: '变质' }],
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

test('advanceDay: deviation discounted by tier, pressure/defense baselines', () => {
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
  assert.deepEqual(
    [next.characters.Angela.deviation, next.characters.Angela.pressure, next.characters.Angela.defense],
    [0, '平稳', '完好'],
  );
  assert.deepEqual(
    [next.characters.Dolores.deviation, next.characters.Dolores.pressure, next.characters.Dolores.defense],
    [15, '轻微', '动摇'],
  );
  assert.deepEqual(
    [next.characters.Maeve.deviation, next.characters.Maeve.pressure, next.characters.Maeve.defense],
    [35, '平稳', '崩解'],
  );
  assert.deepEqual(
    [next.characters.Ford.deviation, next.characters.Ford.pressure, next.characters.Ford.defense],
    [50, '临界', '彻底崩解'],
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
      characterUpdates: [{ name: 'Robert Ford', deviationDelta: 50, tierUp: true, pressure: '临界', defense: '彻底崩解' }],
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
