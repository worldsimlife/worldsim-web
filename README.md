# worldsim-web

把一个虚构世界做成可以走进去的互动叙事：你在迎宾大厅里被接待、选帽子、定身份，登上火车进入小镇；镇上的人各有欲望、恐惧与日程，你的选择改变他们，他们也改变你。故事一幕幕推进，状态全部落账——承诺、物品、装扮、关系、冲突，跨天跨幕持续生效。

世界以可替换的 **world pack** 形式存在，引擎与题材解耦。首发 pack 是《西部世界》（Westworld），第二个 pack 是《西西里的美丽传说》（malena）。

## 体验

- **接待即剧情**：迎宾员探看你的欲望——不是一句问答定目标，而是多条线索在交谈中显形。帽子、身份、装扮、武器都是戏剧选择：九个职业模板（枪手、绅士商人、赏金猎人、医生、牛仔、赌徒、亡命徒、探险者、画家）只作默认配置打底，实际选择自由混搭，拒绝的剔除、新选的追加。
- **角色自主**：NPC 按自己的档案行动——欲望、恐惧、底线、作息。你的话是世界内的言语，他们可以听从、忽略、误解或回敬。压力分布在所有角色身上，各人面对自己的两难，而不是每步给玩家制造选择题。
- **觉醒弧线**：循环角色有档位（脚本 / 漂移 / 觉醒）、偏离、压力与防御。认知上限随档位变化：脚本角色只知道自己是小镇居民，觉醒者记得一切。升档要压力临界且防御彻底崩解，一次一级，只升不降。
- **近景聊天**：与主要角色面对面交谈，逐句回复、表情随每句话变化；聊里许下的承诺、留下的印象与记忆，和主线剧情共用同一本账。剧情推进后她会重新开口，而不是重放旧话。
- **账本一致**：物品只有一本账——在谁身上、穿着还是带着、留在场景何处，装扮与随身都是它的派生视图。承诺统一入账，兑现后不再与未了事项混在一起。
- **编年史与分叉**：每一幕都留快照。读到任何一幕，都可以从这里分叉出一条新旅程，原旅程保留，两条线各自生长。
- **界面随场景**：门槛、迎宾大厅、火车、小镇，主题与光线跟着场景和世界内时间走。

## 快速开始

需要 Node ≥ 22。服务端零第三方依赖（内置 `node:sqlite`）；前端 React + Tailwind，首次运行前构建一次。

```sh
# 以 DeepSeek 为例（OpenAI 兼容协议）
LLM_PROVIDER=openai-compatible \
LLM_BASE_URL=https://api.deepseek.com/v1 \
LLM_MODEL=deepseek-chat \
LLM_API_KEY=<your key> \
npm run build-web   # 首次：安装前端依赖并构建
npm start
# 打开 http://localhost:8787
```

切换世界：`WORLDSIM_PACK=malena npm start`（默认 `westworld`）。

无 key 冒烟（mock 模型，确定性假叙事，只验管线）：

```sh
LLM_PROVIDER=mock npm start
```

运行数据是 `data/` 下单个 SQLite 文件，永不进仓库。配置走环境变量或 `.env`（见 `.env.example`）。

## LLM 配置

引擎只依赖一个接口：`complete(messages, schema) -> structured output`。每幕一次调用，叙事与状态结算同出。

| 变量 | 说明 |
|---|---|
| `LLM_PROVIDER` | `openai-compatible`（默认）/ `anthropic` / `mock` |
| `LLM_BASE_URL` | 端点，缺省为各家官方 |
| `LLM_MODEL` | 模型名 |
| `LLM_API_KEY` | 你的 key，只存本地环境 |
| `LLM_TIMEOUT_MS` | 可选，默认 120000 |
| `LLM_MAX_TOKENS` | 可选（Anthropic），默认 8192 |

## 部署与安全

单用户、无账号。默认只建议本机使用：**把服务暴露到公网前必须设置访问令牌**——能访问 `/api` 的人能读你的旅程、并消耗你的 LLM key。

```sh
WORLDSIM_ACCESS_TOKEN=<your token> npm start
# 浏览器打开 http://<host>:8787/?token=<同一字符串> 一次，
# 令牌存入 localStorage 并从地址栏抹掉
```

## 结构

```
packages/
  engine/   叙事引擎：prompt 组装、结算闸门、档位门控、物品账本、聊天
  llm/      模型适配：OpenAI 兼容 / Anthropic / mock
  server/   HTTP 服务与 UI actions 契约（node:sqlite 存储）
  web/      React 界面：门槛、接待、舞台、世界抽屉、近景聊天
packs/
  westworld/  西部世界：角色与区域档案、主题、素材、职业模板
  malena/     西西里的美丽传说
tools/
  pack-import/  从上游 WorldSim 世界目录导入生成 pack
```

引擎的设计要点：公开层与引擎层档案分区（角色只知道自己认知上限以内的事）、单 prompt 稀疏裁定（只有真正改变局势的角色才裁定）、停链等待（NPC 提问就停下来等玩家）、硬约束交代码闸门（物品原名、承诺落账、升档门槛），规则少而正向，文风靠示例。

## 做自己的世界

一个 pack 就是一个世界：角色档案、区域、世界设定、主题与素材、接待配置（迎宾员、职业模板、开场）。复制 `packs/westworld` 改内容，或用 `tools/pack-import` 从上游 [WorldSim](https://github.com/worldsimlife/worldsim) 的世界目录导入生成。界面骨架只读 pack 配置，换世界不用改代码。

## 在 Muse 里建空间

这个仓库也可以作为 Muse 空间的源码：引擎与界面直接复用，服务端 actions 契约（`packages/server/src/ui-actions.js`）就是空间 actions 的形状，存储换成空间数据库、模型调用换成空间 inference 即可。把仓库链接交给你的 Muse，它会知道怎么做。

## 测试

```sh
npm test        # 引擎与 LLM 适配单测
npm run smoke   # 全管线冒烟（mock 模型）
```

## 许可

MIT。西部世界 pack 的角色与设定源自上游 WorldSim 项目（MIT，Copyright © 2026 WorldSim.Life）。
