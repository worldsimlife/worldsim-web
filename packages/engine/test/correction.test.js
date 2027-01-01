// Correction-event mechanism tests （升档事件机制设计验收节）.
// Run: node --test packages/engine/test/correction.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, advanceDay, applySettlement, buildPrompt,
  settlementSchema, projectVisibleState, dueCorrection,
  correctionThresholds, complianceFactor, applyTensionUpdate,
} from '../index.js';
import { sanitizeVisible, findForbiddenKeys } from '../../server/src/visible.js';

const CORRECTION = {
  agent: '园区运维方',
  internal: '头痛、既视感、作息召唤',
  external: '维修与行为调整、被叫去检查',
  compliance: '回到岗位，日子照常',
};

function seedWith(packExtra = {}, characters = null) {
  return {
    pack: { id: 't', name: 't', autonomyTiers: true, correction: CORRECTION, ...packExtra },
    settingPublic: '',
    characters: characters ?? [
      { name: '甲', identity: '', tier: '脚本', publicArchive: '甲的档案。', engineArchive: '' },
      { name: '乙', identity: '', tier: null, publicArchive: '乙的档案。', engineArchive: '' },
    ],
    regions: [],
    interlocks: [],
  };
}

function journeyState(seed, tweak = () => {}) {
  const state = createInitialState(seed, { phase: 'journey', playerName: 'Guest' });
  state.location = '酒馆';
  state.timeOfDay = '上午';
  state.present = ['甲'];
  state.characters['甲'].present = true;
  tweak(state);
  return state;
}

const OPTS = ['观察', '交谈', '等待'];
function settle(state, seed, characterUpdates, narration = '她按了按太阳穴，回到吧台后。') {
  return applySettlement(
    state,
    { narration, options: OPTS, characterUpdates },
    { seed },
  );
}

test('干预拍在公开场所触发，顺从后偏离大跌、痕+3、次日基线只动3点痕', () => {
  const seed = seedWith();
  const state = journeyState(seed, (s) => {
    s.characters['甲'].deviation = 60;
    s.characters['甲'].pressure = 50;
  });
  const beat = dueCorrection(state, seed);
  assert.equal(beat.stage, 'intervene');
  assert.equal(beat.character, '甲');
  const { state: next, applied } = settle(state, seed, [
    { name: '甲', correctionOutcome: '顺从', basis: '回到吧台后' },
  ]);
  assert.ok(applied.some((a) => a.startsWith('correction:甲:intervene:顺从')));
  const c = next.characters['甲'];
  assert.equal(c.deviation, 24); // 60 × 0.4
  assert.equal(c.correctionScar, 3);
  assert.equal(c.pressure, 20); // 回基线 20+3/2 向下取整侧 min
  const day2 = advanceDay(next, {}, seed);
  assert.equal(day2.characters['甲'].pressure, 22); // 20 + 3/2
  assert.equal(day2.characters['甲'].defense, 82); // 85 − 3
  assert.equal(day2.characters['甲'].deviation, 0); // 脚本重置
});

test('连续抵抗：双门槛此前不可达，第六天可达且同幕先抵抗后升档', () => {
  const seed = seedWith();
  let state = journeyState(seed);
  for (let day = 1; day <= 6; day += 1) {
    const c = state.characters['甲'];
    c.deviation = 65; // 她今天又被推离原轨
    c.present = true;
    state.present = ['甲'];
    state.location = '酒馆';
    // 日常报数拉满：压力 +25（15+10）、防御 −10（−5−5），走真实额度闸门
    applyTensionUpdate(state, c, { pressureShift: 15, defenseShift: -5 }, { source: 'main' });
    applyTensionUpdate(state, c, { pressureShift: 10, defenseShift: -5 }, { source: 'main' });
    const beat = dueCorrection(state, seed);
    assert.equal(beat?.stage, 'intervene', `day ${day} beat`);
    const lastDay = day === 6;
    const result = settle(
      state, seed,
      [{ name: '甲', correctionOutcome: '抵抗', basis: '她推开检查员的手', ...(lastDay ? { tierUp: true } : {}) }],
      '她推开检查员的手，站在原地没动。',
    );
    const after = result.state.characters['甲'];
    if (!lastDay) {
      assert.ok(
        !(after.pressure >= 85 && after.defense <= 15),
        `day ${day} 双门槛应不可达（压力=${after.pressure} 防御=${after.defense}）`,
      );
      assert.equal(after.tier, '脚本');
      state = advanceDay(result.state, {}, seed);
      state.turn += 4; // 拍间隔
    } else {
      assert.equal(after.tier, '漂移');
      const ci = result.applied.findIndex((a) => a.startsWith('correction:甲:intervene:抵抗'));
      const ti = result.applied.findIndex((a) => a.includes('tier->'));
      assert.ok(ci >= 0 && ti > ci, '校正落账在升档裁决之前');
      assert.equal(after.correctionScar, 30); // 60 减半
      assert.equal(after.pressure, 55);
      assert.equal(after.deviation, 33); // 65 减半
    }
  }
});

test('私密场所只有察觉拍；公开场所偏离90是裂口', () => {
  const seed = seedWith();
  const priv = journeyState(seed, (s) => {
    s.location = '她的卧室';
    s.characters['甲'].deviation = 90;
  });
  assert.equal(dueCorrection(priv, seed).stage, 'notice');
  const pub = journeyState(seed, (s) => { s.characters['甲'].deviation = 90; });
  assert.equal(dueCorrection(pub, seed).stage, 'rupture');
});

test('不触发：接待、变质、非循环、未声明校正的包、互锁同幕顺延', () => {
  const seed = seedWith();
  const reception = journeyState(seed, (s) => {
    s.phase = 'reception';
    s.characters['甲'].deviation = 90;
  });
  assert.equal(dueCorrection(reception, seed), null);

  const metamorphosed = journeyState(seed, (s) => {
    s.characters['甲'].tier = '变质';
    s.characters['甲'].deviation = 90;
  });
  assert.equal(dueCorrection(metamorphosed, seed), null);

  const nonLooping = journeyState(seed, (s) => {
    s.present = ['乙'];
    s.characters['甲'].present = false;
    s.characters['乙'].present = true;
    s.characters['乙'].deviation = 90;
  });
  assert.equal(dueCorrection(nonLooping, seed), null);

  const undeclared = seedWith({ correction: undefined });
  const s2 = journeyState(undeclared, (s) => { s.characters['甲'].deviation = 90; });
  assert.equal(dueCorrection(s2, undeclared), null);
  assert.equal(
    settlementSchema(undeclared).properties.characterUpdates.items.properties.correctionOutcome,
    undefined,
  );
  assert.deepEqual(
    settlementSchema(seed).properties.characterUpdates.items.properties.correctionOutcome.enum,
    ['顺从', '躲过', '抵抗'],
  );

  const withInterlock = seedWith();
  withInterlock.interlocks = [{
    id: 'n1', timeOfDay: '09:30-11:00', location: '酒馆',
    characters: ['乙'], description: '乙进门。', public: true,
  }];
  const s3 = journeyState(withInterlock, (s) => { s.characters['甲'].deviation = 90; });
  assert.equal(dueCorrection(s3, withInterlock), null); // 互锁优先，校正顺延
});

test('边沿触发不重复、间隔四幕、每天至多两拍', () => {
  const seed = seedWith();
  let state = journeyState(seed, (s) => { s.characters['甲'].deviation = 40; });
  assert.equal(dueCorrection(state, seed).stage, 'notice');
  let r = settle(state, seed, [
    { name: '甲', correctionOutcome: '抵抗', basis: '她按了按太阳穴' },
  ]);
  state = r.state;
  assert.equal(state.characters['甲'].correctionScar, 0); // 察觉拍不涨痕
  state.turn += 10;
  assert.equal(dueCorrection(state, seed), null); // 停留高位不重复
  // 偏离跌回带下再跨上来，重新触发
  r = settle(state, seed, [{ name: '甲', deviationDelta: -20 }]);
  state = r.state;
  state.turn += 10;
  r = settle(state, seed, [{ name: '甲', deviationDelta: 25 }]);
  state = r.state;
  assert.equal(dueCorrection(state, seed)?.stage, 'notice');
  // 间隔：上一拍刚打过
  state.characters['甲'].correctionState.lastBeatTurn = state.turn;
  assert.equal(dueCorrection(state, seed), null);
  // 每天至多两拍
  state.characters['甲'].correctionState.lastBeatTurn = null;
  state.characters['甲'].correctionState.beatsDay = state.day;
  state.characters['甲'].correctionState.beatsToday = 2;
  assert.equal(dueCorrection(state, seed), null);
});

test('躲过落账且痕每天至多涨一次（第二拍外部结果不重复涨）', () => {
  const seed = seedWith();
  let state = journeyState(seed, (s) => {
    s.characters['甲'].deviation = 65;
    s.characters['甲'].pressure = 30;
  });
  let r = settle(state, seed, [
    { name: '甲', correctionOutcome: '躲过', basis: '她笑着应了' },
  ], '她笑着应了，转身却没回岗位。');
  state = r.state;
  assert.equal(state.characters['甲'].deviation, 55);
  assert.equal(state.characters['甲'].pressure, 42);
  assert.equal(state.characters['甲'].correctionScar, 10);
  state.turn += 4;
  state.characters['甲'].deviation = 85;
  assert.equal(dueCorrection(state, seed).stage, 'rupture');
  r = settle(state, seed, [
    { name: '甲', correctionOutcome: '抵抗', basis: '她挣脱了' },
  ], '她挣脱了，站在街心。');
  assert.equal(r.state.characters['甲'].correctionScar, 10); // 不重复涨
  assert.equal(r.state.characters['甲'].pressure, 60); // 42+18
});

test('basis 缺失拒绝落账但消耗本拍；无拍回报拒绝', () => {
  const seed = seedWith();
  const state = journeyState(seed, (s) => { s.characters['甲'].deviation = 65; });
  const r = settle(state, seed, [
    { name: '甲', correctionOutcome: '抵抗', basis: '不存在的引文' },
  ], '她站在街心。');
  assert.equal(r.state.characters['甲'].correctionScar, 0);
  assert.ok(r.rejected.some((x) => x.what.includes('correction')));
  const calm = journeyState(seed, (s) => { s.characters['甲'].deviation = 10; });
  const r2 = settle(calm, seed, [
    { name: '甲', correctionOutcome: '抵抗', basis: '她站在街心' },
  ], '她站在街心。');
  assert.equal(r2.state.characters['甲'].correctionScar, 0);
  assert.ok(r2.rejected.some((x) => x.what.includes('correction')));
});

test('夜里重置：标记降察觉阈值、深度调整留空白、痕不重复涨', () => {
  const seed = seedWith();
  let state = journeyState(seed, (s) => { s.characters['甲'].deviation = 65; });
  const r = settle(state, seed, [
    { name: '甲', correctionOutcome: '抵抗', basis: '她推开检查员的手' },
  ], '她推开检查员的手。');
  state = advanceDay(r.state, {}, seed);
  const c = state.characters['甲'];
  assert.equal(c.correctionScar, 12); // 只涨一次
  assert.equal(c.correctionState.blankDay, state.day);
  assert.equal(correctionThresholds(c, state.day).notice, 25);
  c.deviation = 26;
  c.present = true;
  state.turn += 4; // 拍间隔已过
  state.present = ['甲'];
  assert.equal(dueCorrection(state, seed)?.stage, 'notice'); // 标记后 26 也察觉
  const { user } = buildPrompt(state, seed, '观察');
  assert.ok(user.includes('深度调整'));
  assert.ok(user.includes('校正拍'));
});

test('运维关注随痕收紧：干预阈值逐档降、顺从拉力增强', () => {
  const seed = seedWith();
  const mk = (scar, deviation) => journeyState(seed, (s) => {
    s.characters['甲'].correctionScar = scar;
    s.characters['甲'].deviation = deviation;
  });
  assert.equal(correctionThresholds(mk(0, 0).characters['甲'], 1).intervene, 60);
  assert.equal(correctionThresholds(mk(20, 0).characters['甲'], 1).intervene, 50);
  assert.equal(correctionThresholds(mk(45, 0).characters['甲'], 1).intervene, 40);
  assert.equal(dueCorrection(mk(20, 50), seed).stage, 'intervene');
  assert.equal(complianceFactor(mk(0, 0).characters['甲']), 0.4);
  assert.equal(complianceFactor(mk(20, 0).characters['甲']), 0.25);
});

test('痕≥40 连续两天顺从：深度调整整段擦回，档位不变', () => {
  const seed = seedWith();
  let state = journeyState(seed, (s) => {
    s.characters['甲'].correctionScar = 45;
    s.characters['甲'].deviation = 65;
  });
  let r = settle(state, seed, [
    { name: '甲', correctionOutcome: '顺从', basis: '回到吧台后' },
  ]);
  state = advanceDay(r.state, {}, seed);
  state.turn += 4;
  state.characters['甲'].deviation = 65;
  state.characters['甲'].present = true;
  state.present = ['甲'];
  r = settle(state, seed, [
    { name: '甲', correctionOutcome: '顺从', basis: '回到吧台后' },
  ]);
  state = advanceDay(r.state, {}, seed);
  const c = state.characters['甲'];
  assert.equal(c.correctionScar, 0);
  assert.equal(c.deviation, 0);
  assert.equal(c.tier, '脚本');
  assert.equal(c.pressure, 20);
  assert.equal(c.defense, 85);
});

test('漂移档跨天基线随痕移动；觉醒全携带', () => {
  const seed = seedWith();
  const drift = journeyState(seed, (s) => {
    const c = s.characters['甲'];
    c.tier = '漂移';
    c.correctionScar = 30;
    c.pressure = 90;
    c.defense = 10;
    c.deviation = 50;
  });
  const d2 = advanceDay(drift, {}, seed).characters['甲'];
  assert.equal(d2.pressure, 55); // 封顶 40+30/2
  assert.equal(d2.defense, 25); // 托底 max(15, 40−30/2)
  const awake = journeyState(seed, (s) => {
    const c = s.characters['甲'];
    c.tier = '觉醒';
    c.correctionScar = 30;
    c.pressure = 80;
    c.defense = 20;
  });
  const a2 = advanceDay(awake, {}, seed).characters['甲'];
  assert.equal(a2.correctionScar, 30);
  assert.ok(a2.pressure >= 55); // 只衰减不重置
});

test('存量旅程无痕字段按0起账，其余数据不动；可见层无痕', () => {
  const seed = seedWith();
  const state = journeyState(seed, (s) => {
    const c = s.characters['甲'];
    delete c.correctionScar;
    delete c.correctionState;
    c.affinity = 42;
    c.deviation = 30;
  });
  const next = advanceDay(state, {}, seed);
  assert.equal(next.characters['甲'].correctionScar, 0);
  assert.equal(next.characters['甲'].affinity, 42);
  const vis = sanitizeVisible(projectVisibleState(next, seed));
  assert.deepEqual(findForbiddenKeys(vis), []);
  assert.ok(!JSON.stringify(vis).includes('correctionScar'));
  assert.ok(!JSON.stringify(vis).includes('correctionState'));
});

test('提示词：系统一行、到期拍作世界事实、胁迫不算抵抗', () => {
  const seed = seedWith();
  const state = journeyState(seed, (s) => { s.characters['甲'].deviation = 65; });
  const { system, user } = buildPrompt(state, seed, '观察');
  assert.ok(system.includes('校正机制'));
  assert.ok(system.includes('园区运维方'));
  assert.ok(user.includes('【本幕到期的校正拍'));
  assert.ok(user.includes('被叫去检查'));
  assert.ok(user.includes('玩家胁迫造成的对峙不算她的抵抗'));
  assert.ok(user.includes('correctionOutcome'));
  const calm = journeyState(seed, (s) => { s.characters['甲'].deviation = 10; });
  assert.ok(!buildPrompt(calm, seed, '观察').user.includes('校正拍'));
});
