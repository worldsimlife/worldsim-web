# worldsim-web

WorldSim 的 Web 运行时：把 [WorldSim](https://github.com/worldsimlife/worldsim) 的世界做成可玩的互动叙事应用，世界以可替换的 **world pack** 形式存在，引擎与题材解耦。首发 pack 为西部世界，第二个 pack 为西西里的美丽传说（malena）。

引擎机制源自 Muse 里的「西部世界」空间实现（对上游 WorldSim v0.36.0 的等价模拟：公开/引擎分区、单 prompt 稀疏裁定、停链等待、压力分布与压力账本、双门槛升档、承诺/场景物品/服饰账、互锁时刻表、冲突/故事线台账、硬错误闸门修正）。与原空间的逐项对照见 `packages/engine/PARITY.md`。它不直接运行上游 `worldctl.py` 与 YAML 文件体系；世界档案从上游 `worlds/<name>/` 导入生成，不手工维护第二份。

## 快速开始

需要 Node ≥ 22。服务端零第三方依赖（内置 `node:sqlite`）；前端是 React + Tailwind，首次运行前构建一次。

```sh
# 用 DeepSeek（OpenAI 兼容协议）
LLM_PROVIDER=openai-compatible \
LLM_BASE_URL=https://api.deepseek.com/v1 \
LLM_MODEL=deepseek-chat \
LLM_API_KEY=<你的 key> \
npm run build-web   # 首次：安装前端依赖并构建（之后改前端才需重跑）
npm start
# 打开 http://localhost:8787
```

原生运行，无需 Docker；数据是 `data/` 下单个 SQLite 文件，配置走环境变量或 `.env`（见 `.env.example`，`.env` 不进仓库）。前端放弃零依赖是明确取舍：界面完全重用 Muse「西部世界」空间的 React 界面（门槛场景、独立接待、主舞台、世界抽屉五页签），同一份 `packages/web/src` 同步进 Muse 空间，两边长相一致；世界专属文案、字标、场景主题与素材映射全部在 pack 配置里（见下），骨架只读配置。

切换世界：`WORLDSIM_PACK=malena npm start`（默认 `westworld`）。

无 key 冒烟（mock 模型，确定性假叙事，只验管线）：

```sh
LLM_PROVIDER=mock npm start
```

## 部署与安全

单用户、无账号。默认只建议本机使用：**把服务暴露到公网前必须设置访问令牌**——能访问 `/api` 的人能读你的旅程、并消耗你的 LLM key。

```sh
WORLDSIM_ACCESS_TOKEN=<一段长随机字符串> npm start
# 浏览器打开 http://<host>:8787/?token=<同一字符串> 一次，令牌存入
# localStorage 并从地址栏抹掉；API 客户端也可直接带 Authorization: Bearer
```

CORS 默认同源（不发跨源头）；前端单独托管时用 `CORS_ORIGIN=https://你的前端域名` 精确放行。字体只用本地系统栈，不拉外部字体。运行数据（旅程/存档/记忆）只存在本地 `data/`，永不进仓库。

## LLM 配置

引擎只依赖一个接口 `complete(messages, schema) -> structured output`。配置走环境变量：

| 变量 | 说明 |
|---|---|
| `LLM_PROVIDER` | `openai-compatible`（默认）/ `anthropic` / `mock` |
| `LLM_BASE_URL` | 端点（兼容协议或 Anthropic，缺省分别为 OpenAI / Anthropic 官方） |
| `LLM_MODEL` | 模型名 |
| `LLM_API_KEY` | 你的 key，只存本地环境，不进仓库 |
| `LLM_TIMEOUT_MS` | 可选，请求超时，缺省 120000 |
| `LLM_MAX_TOKENS` | 可选（Anthropic），缺省 8192 |

示例：

```sh
# DeepSeek
LLM_PROVIDER=openai-compatible LLM_BASE_URL=https://api.deepseek.com/v1 LLM_MODEL=deepseek-chat
# OpenAI
LLM_PROVIDER=openai-compatible LLM_BASE_URL=https://api.openai.com/v1 LLM_MODEL=gpt-4o
# Moonshot
LLM_PROVIDER=openai-compatible LLM_BASE_URL=https://api.moonshot.cn/v1 LLM_MODEL=moonshot-v1-32k
# 本地 Ollama / vLLM
LLM_PROVIDER=openai-compatible LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=qwen2.5:32b
# Anthropic（Messages API，强制 tool use 结构化输出）
LLM_PROVIDER=anthropic LLM_MODEL=claude-sonnet-4-5
```

结构化输出可靠性分三层：schema 约束（兼容协议 json_schema/json_object、Anthropic tool use）→ 校验失败带错误信息修复重试一次 → 引擎代码闸门兜底（停链、压力账本、双门槛升档、物品/承诺落账依据不依赖模型自觉）。

**成本量级**：每幕一次调用，输入含焦内角色完整公开档案与状态，约 2–5 万 token 输入、1–2 千 token 输出（随在场人数浮动）。按 DeepSeek 量级价格，每幕约几分钱人民币；用前沿模型则高一到两个数量级。

**模型下限**：叙事质量与结构化输出稳定性依赖模型。建议 32B 以上或同等能力的模型；更弱的模型字段完整率下降，闸门能兜住落账，但叙事会明显变差。

**未实测项（如实标注）**：本仓库的开发环境没有真实 LLM key，DeepSeek/OpenAI/Anthropic 的真实调用**尚未实测**——适配器的请求构造、响应解析、校验与修复重试由 mock-fetch 单测覆盖，结构化输出完整率与叙事质量未经真实模型验证。自测步骤：填入任一家 key 启动，从门槛走完接待到登车（或 malena 走进广场），再推进 5–10 幕，核对停链等待、3 选项、关系/冲突页、存档读档；若频繁出现「这一幕没能成立」，多半是模型结构化输出不达标，换更强的模型。

## 结构

```
packages/engine   引擎核心（纯逻辑：提示词组装、稀疏结算、闸门、互锁、升档、账本）
packages/server   HTTP API + SQLite + 待处理轮次恢复 + 访问令牌/CORS
packages/web      前端：原空间 React 界面骨架，世界文案/主题全读 pack 配置
packages/web-neutral  无主题 pack 的中性默认界面（原生 JS，无构建）
packages/llm      LLM 适配层（OpenAI 兼容 / Anthropic / mock）
packs/westworld   首发世界包（档案、种子、主题层、场景图）
packs/malena      第二个世界包（无素材，主题令牌呈现）
tools/pack-import 上游 world 目录 → pack 导入器
tools/space-sync  仓库 → Muse 空间同步打包
```

## 世界包（pack）制作

一个 pack = 上游档案（导入生成）+ 作者层（手工维护，重新导入保留）：

```
packs/<id>/
  pack.json     清单 + 作者层：reception（接待角色/转场/身份标签）、
                aliases（中文别名）、engineLaws（蒸馏法则）、playerCharacter
  theme.json    设计令牌 + ui：门槛文案/字标、接待开场与选项、场景主题、
                地点→素材映射、调色板。界面骨架只读它，pack 不能注入代码
  seed.json     导入器编译的引擎种子（公开/引擎分区，永不下发前端）
  characters/ regions/ story_architecture/   上游档案原文
  assets/       场景图（AI 生成，README/NOTICE 注明），手工维护
  NOTICE.md     声明（粉丝项目/IP 隔离/素材来源）
```

导入新世界（上游升版后重新导入即可，作者层与素材不被覆盖）：

```sh
node tools/pack-import/import.js <上游world目录> packs/<name> --pack-id <name> \
  --reception-character <接待角色> --initial-scene <初始场景> --initial-time <HH:MM>
```

单层世界（无 `characters/_engine/`、无 `SETTING.public.md`、区域只有
`REGION.md`，如 malena）也可导入：引擎层为空、角色非循环，公开常识由
档案与作者层 `engineLaws` 承载。没有 `theme.json` ui 的 pack 用中性
默认界面打开游玩。细节见 `tools/pack-import/README.md`。

## 开发

```sh
npm test       # 引擎 + LLM 单测
npm run smoke  # server 冒烟（mock LLM，含 malena 可替换与令牌/CORS）
```

改动纪律：先落本地仓库提交，再用 `tools/space-sync` 同步进 Muse 空间验证；空间记录同步的仓库 commit。push 到 GitHub 由维护者决定时机。

## 许可与声明

代码与 pack 档案文本 MIT（见 LICENSE），与上游 WorldSim 一致。引擎提示词中蒸馏自上游 `SKILL.md` 与 references 的部分，来源与版本见各文件头注。

西部世界 pack 为非官方粉丝项目，与 HBO 无关；malena pack 为非官方粉丝项目，与电影出品方无关。角色名与世界观元素归其权利方，IP 隔离在 pack 内，引擎与题材解耦。pack 内图片素材为 AI 生成（西部世界三张场景图，见 `packs/westworld/NOTICE.md`）。
