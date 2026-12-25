# @worldsim-web/server

HTTP API + SQLite 存储层。Node ≥ 22 纯 ESM，零第三方依赖
（`node:http` + 内置 `node:sqlite`）。对应 Muse 空间原来的 actions 层。

## 启动

```sh
# 仓库根目录
node packages/server/src/index.js
# 或
cd packages/server && npm start
```

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8787` | 监听端口 |
| `DATA_DIR` | `./data`（相对 cwd） | SQLite 数据目录，已被 `.gitignore` 排除 |
| `PACKS_DIR` | 仓库 `packs/` | 世界包目录 |
| `WEB_DIR` | 仓库 `packages/web/` | 前端静态目录 |
| `LLM_*` | — | 透传给 `packages/llm` 的 `createLLM(env)`（provider / baseURL / model / apiKey 等） |

冒烟自测（临时 `DATA_DIR` + `LLM_PROVIDER=mock`，优先用真实 engine/llm/pack，
缺失时用 `test/stubs.js` 的契约 stub 并明示）：

```sh
node packages/server/test/smoke.js
```

## API

所有响应 JSON；错误形如 `{ error: { code, message } }`。
**只下发可见层**：响应经 `engine.projectVisibleState` 投影后，再过
`src/visible.js` 的兜底过滤——`engineArchive`、引擎层字段、欲望线索评估、
已兑现承诺、互锁日志绝不出现在响应里。关系自主度数值（档位/偏离/压力/防御）
是用户可感知的，照常下发。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | `{ ok, provider, model, engine, llm, packs, time }` |
| GET | `/api/packs` | 列 `packs/*/pack.json` 清单（仅公开字段 + `themeUrl`） |
| POST | `/api/journeys` | `{ packId, playerName? }` 建旅程，进入接待 phase，201 |
| GET | `/api/journeys/:id` | 可见层投影 + 最近幕次（`?turns=N`，默认 20，上限 200）+ `pending` 恢复状态 + `opening` |
| POST | `/api/journeys/:id/act` | `{ action, clientTurnId? }` 推进一幕，见下 |
| GET | `/api/journeys/:id/chronicle` | 全部幕次 + 按天分章 `chapters` |
| POST | `/api/journeys/:id/saves` | `{ name? }` 存档，201 |
| GET | `/api/journeys/:id/saves` | 存档列表 |
| POST | `/api/journeys/:id/load` | `{ saveId }` 读档：恢复状态并回滚其后幕次 |
| GET | `/packs/:id/theme.json`、`/packs/:id/assets/*` | pack 主题/素材只读托管；`seed.json` 与引擎档案永不下发 |
| GET | `/*` | `packages/web` 静态托管 |

旅程响应形如
`{ id, packId, phase, playerName, visibleState, state, opening, turns, pending, themeUrl, createdAt, updatedAt }`
（`state` 是 `visibleState` 的别名，永远是可见层，不是原始 state）。

`act` 响应形如
`{ journeyId, clientTurnId, idempotent, turn, narration, options, visibleState, state, phase, pending }`。

## 一幕的推进与幂等

`act` 流程：落 `pending_turns`（processing）→ `engine.dueInterlocks` →
`engine.buildPrompt` → `llm.complete(messages, SETTLEMENT_SCHEMA)` →
`engine.applySettlement(state, settlement, ctx)`（ctx 含 `seed`、
`interlockIds`、`playerAction`、`clientTurnId`）→ 若 settlement/state 标记
`advanceDay`/`needsDayAdvance` 则 `engine.advanceDay` → 单事务落库
（更新旅程 + 写 turn + 清 pending）。

- **幂等**：客户端每幕生成 `clientTurnId`。已落账的 `clientTurnId` 重试
  直接返回记录结果（`idempotent: true`），不重复落账；同一 id 换 action 返回 409。
- **恢复**：LLM 失败或进程崩溃时 pending 行保留（`failed`/`interrupted`）。
  服务启动时把遗留的 `processing` 标记为 `interrupted`；`GET /api/journeys/:id`
  返回 `pending: { clientTurnId, action, status, recoverable }`，客户端用同一
  `clientTurnId` + action 重试即可。
- 同一旅程的 act 在进程内串行化（一期单用户、单进程）。

## 存储

SQLite 单文件 `$DATA_DIR/worldsim.sqlite`，表结构照空间现有：
`journeys` / `turns` / `saves` / `reception_sessions`，外加 `pending_turns`。
接待是旅程的 phase（`journeys.phase = 'reception'`），`reception_sessions`
保留为其记账行（每旅程一行、phase 镜像），与空间 schema 兼容；
将来接待拆独立流程无需迁移。

读档会删除存档幕次之后的 turns 并清空 pending，保证编年史与恢复后的
状态一致、幕次号不冲突。

## 与 engine / llm 的对接

按契约动态导入 `packages/engine/index.js` 与 `packages/llm/index.js`：
`createInitialState / buildPrompt / SETTLEMENT_SCHEMA / applySettlement /
projectVisibleState / dueInterlocks / advanceDay` 与
`createLLM(env) -> { complete, provider, model }`。
模块缺失时服务仍可启动（health 报告缺口，建旅程/act 返回 503），
便于并行开发时先看 packs 与前端。`createApp({ engine, llm, packsDir, dataDir })`
可注入依赖供测试。
