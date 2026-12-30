# @worldsim-web/engine

世界模拟引擎核心：纯逻辑、零依赖（Node ≥ 20，ESM）。提示词组装、稀疏结算、
代码闸门、互锁触发、双门槛升档、承诺/场景物品/服饰账、停链与选项。
不含存储、HTTP 与模型调用——那些在 server 与 llm 包里。

## 接口

```js
import {
  createInitialState, buildPrompt, SETTLEMENT_SCHEMA,
  applySettlement, projectVisibleState, dueInterlocks, advanceDay,
} from '@worldsim-web/engine';
```

一幕的典型流程：

```js
const prompt = buildPrompt(state, seed, playerAction);   // { system, user }
const settlement = await llm.complete(prompt, SETTLEMENT_SCHEMA);
const { state: next, applied, rejected } = applySettlement(state, settlement, { seed });
const visible = projectVisibleState(next, seed);          // 给 API/UI
```

- `createInitialState(seed, opts)` — 从 pack 种子建初始状态。`opts`：
  `playerName, identity, outfit, inventory, money, stamina, reputation,
  phase, day, timeOfDay, location, sceneTitle`。有接待配置时从
  `phase: 'reception'` 开始，接待角色在场。
- `buildPrompt(state, seed, playerAction)` — 返回 **`{ system, user }`**
  （不是 messages 数组；llm 包两种都接受）。`playerAction` 为空表示开场/推进。
  分区规则：焦内角色（在场、接待角色、到期互锁人物）喂公开档案全文，
  引擎层只喂状态行（档位/偏离/压力/防御/好感/着装）；引擎档案只喂焦内「循环注册」节，命运/作者层永不进提示词；
  非焦内角色只有名册一行。当前区域喂公开档案全文。提示词规则少、正向、只说一次：
  稀疏裁定、压力分布、停链等待、成人内容艺术化呈现、接待即剧情。
- `SETTLEMENT_SCHEMA` — 一幕结算的 JSON Schema。只有 `narration`、`options`
  必填，其余稀疏可空：`sceneTitle, location, timeOfDay, present, decisions`
  （至多 3 条稀疏裁定）、`characterUpdates, promiseUpdates, sceneItemUpdates,
  playerUpdate, memoryNote, desireThreadUpdates, phaseTransition`。
- `applySettlement(state, settlement, ctx)` — **不可变**：不修改入参，
  返回 `{ state, applied: string[], rejected: [{ what, reason }] }`。
  每个子变化单独过闸门，一项被拒不拖垮整幕；`narration` 为空则整幕不落账。
  `ctx.seed` 用于记录本幕到期的互锁（`ctx.interlockIds` 可覆盖，
  `ctx.markInterlocks: false` 可跳过）。
- `projectVisibleState(state, seed)` — 只含可见层：关系（态度/好感/
  档位·偏离·压力·防御直接值/印象/拉扯/未了承诺/共同记忆/着装随身）与
  玩家自身状态。不含引擎档案、欲望线索评估、已兑现承诺。
- `dueInterlocks(state, seed)` — 到期互锁节点（副本）：时段×地点确定性到期、
  公共地点、冷却 4 幕、同节点同日一次、私密地点不触发、接待阶段不触发。
  纯函数不改状态；落账记录在 `applySettlement` 里。
- `advanceDay(state, opts?, seed?)` — 跨天结算，返回新状态：档位不回落，偏离按档位
  打折（脚本×0、漂移×0.3、觉醒×0.7、变质×1），张力账按档位回落
  （脚本全复位、漂移留残、觉醒/变质全带过去），非循环角色只衰减修复。
  seed 带 pack 的张力初值覆盖与 `chat.exclude`。

## State 形状

```js
{ packId, phase: 'reception'|'journey', day, timeOfDay, location, sceneTitle, turn,
  player: { name, identity, outfit: [], inventory: [], money, stamina, reputation },
  characters: { [name]: { tier, deviation, affinity, note, dilemma,
                          // 张力账（tension.js）：六属性 + feeling + 对玩家戒备
                          desire, restraint, pressure, defense, afterglow, threshold,
                          feeling, guard, tensionLedger, tensionDay,
                          outfit: [], items: [], present, lastSeenTurn, condition } },
  present: [names],
  promises: [{ id, from, to, text, status: 'open'|'fulfilled', turn }],
  sceneItems: [{ id, name, holder, location, spot, status }],
  memories: [{ turn, text, characters: [] }],
  desireThreads: [{ text, status: 'active'|'resolved' }],
  interlockLog: { [nodeId]: day }, lastInterlockTurn,
  options: [3 条], lastNarration }   // 契约外的两个附加字段，界面每轮都要用
```

档位枚举（中文为规范值，英文别名入账时自动归一）：`脚本 → 漂移 → 觉醒 → 变质`。
压力/防御是张力账的 0〜100 数值（`docs/TENSION-PRESSURE.md`）；旧四档枚举
（平稳/轻微/承压/临界、完好/动摇/崩解/彻底崩解）只在存量旅程读时迁移用。

## Seed 形状（pack-import 产出）

```js
{ pack: { id, name, reception: { character, initialScene: { location, timeOfDay, title } }, theme },
  settingPublic,
  characters: [{ name, identity, tier, publicArchive, engineArchive }],
  regions: [{ name, publicArchive, engineArchive }],
  interlocks: [{ id, timeOfDay, location, characters, description, public }] }
```

`interlocks[].public === false`（或 `private: true`）表示私密节点，永不触发；
`pack.privateLocations` 可声明私密地点名，地点名含「卧室/浴室/更衣/密室/私密」
等标记时也不触发。`timeOfDay` 支持时刻表区间（`09:30-11:00`）对时钟/阶段标签匹配，
`location` 松散匹配（null 不钉死地点），`public:false` 只是引擎协调索引
不抑制触发，`private:true` 才抑制；一幕至多一个节拍。与原空间的逐项
对照见 PARITY.md。

## 代码闸门（不依赖模型自觉）

- **双门槛升档**：`tierUp`/`requestedTier` 仅当压力=临界 且 防御=彻底崩解
  （按本幕更新后的值判定）时放行，一次一级、只升不降。
- **选项恒 3**：不足补齐、超出截断，调整记入 `rejected`。
- **承诺统一账本**：同 from/to 的近义文本去重（规范化 + 字符 bigram 相似度
  + 常见同义词归一）；兑现只关闭，投影只给 `open`。
- **场景物品账**：原名不改——给已有物品加修饰词（如「发针」→「珍珠发针」）
  的新增/转移一律拒绝；换 holder/location/spot 须有能在 narration 中找到的
  `basis` 引文。
- **服饰/随身自由混搭**：identity 只是默认模板；玩家与角色的 outfit/items
  变化须带 `basis` 且引文能在本幕 narration 中找到，否则拒绝落账。
- **阶段只向前**：`phaseTransition` 只能 reception → journey。
- 未知角色不凭空建档、不凭空入场；稀疏裁定至多采纳 3 条。

## 测试

```sh
node --test test/*.test.js
```
