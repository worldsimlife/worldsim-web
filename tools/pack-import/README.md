# pack-import — 上游 WorldSim world 目录 → worldsim-web pack

上游是世界与规则的唯一事实源。pack 不手工维护档案副本：角色/区域档案、冲突种子、
互锁时刻表全部由本导入器从上游 `worlds/<name>/` 生成，上游升版时重新导入即可。
pack 与上游的差异只允许出现在清单（`pack.json`）与素材层（`assets/`、主题）。

## 用法

```bash
node tools/pack-import/import.js <上游world目录> <输出pack目录> [--pack-id westworld]
```

例（生成首发 pack）：

```bash
node tools/pack-import/import.js ~/workspace/custom-skills/worldsim/worlds/westworld \
  packs/westworld --pack-id westworld
```

可选参数：`--pack-name`、`--upstream "worldsim v0.36.0"`、`--reception-character`、
`--initial-scene`、`--initial-time`。`--pack-id westworld` 时接待配置与主题用西部世界
实例（Angela / Welcome Center / 07:30 / 帽子·服饰·武器 / 登上 Train No. 39）；
其他 pack 需用参数给出接待角色与初始场景，主题为中性默认。

零依赖，Node ≥ 20（ESM）。输出目录与上游目录重叠时拒绝执行（防清理时误删上游）。

## 生成物

```
packs/<id>/
  pack.json            作者层配置：名称、接待、聊天、引擎法则、别名、主题引用、素材、计数
  seed.json            档案打包（只有档案节，契约见下）
  theme.json           主题令牌 + ui 文案（单一源头，web 与服务端都读本体）
  NOTICE.md            声明（westworld：非官方粉丝项目、与 HBO 无关、档案 MIT、图片 AI 生成）
  SETTING.public.md    公开世界常识（原文复制）
  characters/          CHAR_<名>.md 公开档案 + _engine/ 引擎层档案（原文复制）
  regions/             嵌套区域树，REGION.md（引擎版）+ REGION.public.md（公开版）（原文复制）
  story_architecture/  冲突种子 / 暗线矩阵 / 互锁时刻表（原文复制）
  assets/              素材层，手工维护，重新导入不触碰（导入器不生成）
```

重新导入只清理上表中的生成路径，`assets/` 原样保留；同一上游重复导入产物逐字节一致。作者层（`pack.json` 的 reception/chat/engineLaws/aliases 等）与整个 `theme.json` 在重新导入时保留合并、绝不复制进 seed——它们是各自的单一源头，改完即生效，不需要为改配置重跑导入；重跑导入只更新 `seed.json` 的档案节。运行时由服务端组装完整 seed（档案节 + `pack.json` 作者层 + `theme.json` 本体）。

### 不复制的内容及理由

- `states/`、`snaps/`：运行状态与快照（角色状态 YAML、冲突/方向/故事线状态），
  仓库只带种子与空库初始化，运行数据永不进 pack。
- `scenes/`：上游场景目录是**运行态**而非静态场景定义——`scene_state.yaml`、
  `pending_actions.yaml`、`narrative.md` 是推进中的状态，`scene_card.md` /
  `start_snapshot.md` 虽含开场定义，但混有冻结时间、开场心理态、ACTIVE 状态等
  本轮运行信息。整目录不复制；开场要素（接待角色 Angela、初始场景 Welcome Center、
  初始时刻 07:30）已沉淀为 `pack.json` 的 `reception` 配置。
- `SETTING.md`（引擎版世界设定）不在此列：它与角色/区域引擎档案同层，原文复制并进
  `seed.settingEngine`，永不下发 UI；上游缺此文件时 `settingEngine` 为 null。

## 校验规则

口径借上游 `scripts/worldctl.py validate`：**硬错误 exit 1 且不落盘**（先校验后写入，
失败时输出目录不产生任何文件），**内容警告只报告不阻断**（exit 0）。

硬错误：

- `SETTING.public.md` 缺失或为空；
- `characters/` 缺失、无 `CHAR_*.md`、档案为空、角色名重复；
- 公开档案与 `characters/_engine/` 同名引擎档案不一一对应（缺失或孤儿都报）；
- `regions/` 缺失、无成对区域节点；区域有 `REGION.public.md` 却缺 `REGION.md`，或档案为空；
- 引擎档案缺「循环注册」，或自主性初始值不在枚举 `脚本/漂移/觉醒/变质` 内，
  或非循环角色却带档位（档案自相矛盾）；
- 接待角色不在角色档案中。

警告（不阻断）：

- 区域只有 `REGION.md` 无公开版——按**容器节点**处理（上游 `regions/` 根与
  `Westworld Park 1` 即此类：世界容器，非可进入舞台）。原文照抄，单列
  `seed.regionContainers`，不进 `seed.regions`。
- 角色身份未提取到（`identity` 留空）；初始场景未在区域节点中找到；
- `story_architecture/LOOPS.md` 缺失或互锁表解析为 0 行；
- interlock 事件描述未含已知地点词，`location: null`（不推测补全）。

## seed.json 形状（档案节契约）

`seed.json` 只含档案节。引擎消费的完整 seed 由服务端运行时组装：档案节 +
`pack.json` 作者层（作为 `.pack`，含 reception/chat/engineLaws/playerCharacter/
aliases）+ `theme.json` 本体（作为 `.pack.theme`，替换 pack.json 里的
`{file,name,periods}` 引用节）。旧 pack 的 seed 若还带历史 `.pack` 副本，
本体优先、副本只作缺失回落。

```jsonc
{
  "settingPublic": "…SETTING.public.md 全文…",
  "settingEngine": "…SETTING.md 全文（缺失为 null）…",
  "characters": [
    {
      "name": "Angela",                          // 文件名 CHAR_ 之后部分
      "identity": "Welcome Center 迎宾接待员 / 园区第一张脸",  // 档案「简介：」行
      "tier": "脚本",                             // 引擎档案循环注册·自主性初始值；非循环为 null
      "publicArchive": "…公开档案全文（角色可见）…",
      "engineArchive": "…引擎/作者档案全文（角色不可见）…"
    }
  ],
  "regions": [
    {
      "name": "Welcome Center",                  // 目录名
      "path": "regions/Westworld Park 1/Mesa Hub/Welcome Center",
      "publicArchive": "…REGION.public.md 全文…",
      "engineArchive": "…REGION.md 全文…"
    }
  ],
  "regionContainers": [ /* 同 regions 形状，publicArchive 为空串 */ ],
  "interlocks": [
    {
      "id": "IL-05",
      "timeOfDay": "09:30-11:00",                // LOOPS.md 时刻单元格原文，可为 "触发式"
      "location": "Mariposa",                    // 描述命中已知地点词才填，否则 null
      "characters": ["Hector Escaton", "…"],     // 归一为角色全名
      "description": "Hector 团伙抢劫 Mariposa…",
      "public": false                            // 互锁表是引擎协调索引，角色不预知
    }
  ],
  "conflicts": [ /* CONFLICTS_SEED.md 解析的冲突种子 */ ]
}
```

提取口径：

- **name**：上游档案标题与「姓名：」行均为英文名，中文只出现在身份描述里
  （如黑衣人的「黑衣客」），不是可靠的中文名来源。故 `name` 取文件名，
  与「姓名：」行一致（Guest 例外：姓名行是「未知（首次启动时询问用户）」）。
  区域同理取目录名，标题里的中文名（如 Sweetwater / 甜水镇）留在档案原文。
- **identity**：公开档案「简介：」行；缺失退到标题「—」之后部分；再缺失留空+警告。
- **tier**：引擎档案「世界法则·循环注册」的角色类型 + 自主性初始值。
  循环角色取 `脚本/漂移/觉醒/变质`；管理者/外部者（自主性初始值=不适用）为 `null`。
  westworld 现状：脚本 10、漂移 1（Dolores Abernathy）、觉醒 1（Maeve Millay）、
  非循环 6（Robert Ford、Arnold Weber、Ashley Stubbs、Bernard Lowe、
  The Man in Black、Guest）。
- **interlocks**：只解析 `story_architecture/LOOPS.md`「跨角色互锁时刻表」表格
  （上游唯一结构化互锁表）。`CROSS_NARRATIVES.md` 是散文暗线矩阵，不做结构化
  解析，避免编造——原文随 `story_architecture/` 复制，引擎按需喂入。
  人物在「涉及角色」单元格按全名/名别名匹配归一（Teddy→Teddy Flood、
  Sheriff→Sheriff Pickett、Ford→Robert Ford…），非角色词（Mesa、现场对抗方、
  系统监测）自然落选。地点只从事件描述命中已知地点词才填：westworld 11 条中
  5 条命中、6 条为 `null`（描述本身没写地点，如 Bernard 与 Ford 会面）。
  地点是启发式提取（如 IL-09 的 Mesa 是回收去向而非事件发生地），消费方
  应把它当提示而非硬坐标。`public` 恒为 `false`：时刻表是引擎协调索引，
  事件在场景中是否可见由叙事决定。
- **公开/引擎分区**：`publicArchive` 与 `engineArchive` 严格分开，喂 prompt 时
  不得混喂——公开层是角色可见常识，引擎层含循环注册、命运层等作者信息。

## theme.json

主题的单一源头：界面直接消费，服务端组装 seed 时把本体放进 `.pack.theme`
（场景图/相册读 `ui` 节）。改完即生效，不用重跑导入。设计令牌层（设计文档
「pack 主题层」第一级）：`fonts`（系统字体栈，不依赖外链字体）、
`radius`、`spacing`，以及四档时段配色 `periods`——`reception` 纯白大厅、
`day` 沙色日光、`dusk` 黄昏橙红、`night` 夜晚深色，每档一组 CSS 变量
（`--bg/--surface/--surface-muted/--text/--muted/--border/--accent/--on-accent/--shadow`）。
web 端把当前档的 `cssVariables` 写入 `:root` 即可。档位选择：`scenePeriods`
场景直达映射优先（Welcome Center / Train No. 39 → reception），其余按
`hourPeriods` 世界内时刻落档。

## 上游升版重新导入流程

1. 更新上游 WorldSim 到目标版本，确认 `worlds/<name>/` 档案已是新版。
2. 重新运行导入器，`--upstream` 标注新版本：
   `node tools/pack-import/import.js <上游world目录> packs/westworld --pack-id westworld --upstream "worldsim vX.Y.Z"`
3. 看校验输出：硬错误说明上游结构变了（如循环注册改名、分区规则变化），
   先修导入器口径再导入，不要手工改 pack 档案绕过。
4. `git diff packs/westworld` 审阅档案变更与计数变化（角色/区域/interlocks），
   确认 `assets/` 未被触碰。
5. 引擎提示词中蒸馏自上游规则的部分不自动同步（蒸馏含人工判断），
   按设计文档第 9 节人工对照更新。
