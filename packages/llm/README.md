# @worldsim-web/llm

LLM 适配层：零依赖（Node ≥ 20，ESM，用全局 `fetch`）。引擎只依赖一个接口：

```js
import { createLLM } from '@worldsim-web/llm';

const llm = createLLM(process.env);          // { complete, provider, model }
const settlement = await llm.complete(prompt, SETTLEMENT_SCHEMA);
```

`complete(messages, schema)` 的 `messages` 接受引擎的 `{ system, user }`
形状或 `[{ role, content }, ...]` 数组，返回已解析、已按 schema 校验的
JSON 对象。校验失败（解析失败、必填缺失、类型/枚举/数组长度不符）时带
具体错误信息自动修复重试一次，仍失败则抛错。

## 配置（环境变量）

| 变量 | 说明 |
| --- | --- |
| `LLM_PROVIDER` | `openai-compatible`（缺省）/ `anthropic` / `mock`；`openai`、`deepseek` 是兼容协议的别名 |
| `LLM_BASE_URL` | 兼容协议端点，缺省 `https://api.openai.com/v1` |
| `LLM_MODEL` | 模型名，如 `deepseek-chat`、`gpt-4o-mini` |
| `LLM_API_KEY` | Bearer key；base URL 为 localhost 时可省略 |
| `LLM_TIMEOUT_MS` | 可选，请求超时，缺省 120000 |

示例：

```sh
# DeepSeek
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_MODEL=deepseek-chat
LLM_API_KEY=sk-...

# 本地 Ollama / vLLM（OpenAI 兼容端点）
LLM_PROVIDER=openai-compatible
LLM_BASE_URL=http://localhost:11434/v1
LLM_MODEL=qwen2.5
# 无需 LLM_API_KEY

# Anthropic
LLM_PROVIDER=anthropic
LLM_MODEL=claude-sonnet-4-5
LLM_API_KEY=<redacted>

# 冒烟测试
LLM_PROVIDER=mock
```

## 适配器

- **OpenAI 兼容**：`POST {LLM_BASE_URL}/chat/completions`。优先用
  `response_format: json_schema`；DeepSeek（base URL 或模型名含 deepseek）
  以及返回 400 拒绝 json_schema 的端点，自动改用 `json_object` 并把
  schema 注入 system 提示。一家覆盖 OpenAI、DeepSeek、Moonshot、
  本地 vLLM/Ollama 等。
- **mock**：确定性、无网络。读引擎提示词的机读头（phase/turn/location/
  receptionCharacter/present 等），接待首幕迎宾并许诺、下一幕登车转场、
  旅程幕给出小镇场景与承诺，恒返回 schema 合法的 settlement，供冒烟测试。
- **Anthropic**：Messages API（`POST {LLM_BASE_URL}/v1/messages`，缺省
  `https://api.anthropic.com`），结构化输出走强制 tool use：settlement
  schema 作工具 `input_schema`、`tool_choice` 钉住调用，返回的 tool input
  同样过 schema 校验 + 一次修复重试。`LLM_MAX_TOKENS` 缺省 8192。
  **未实测**：构建环境无 Anthropic key，请求构造与响应解析由 mock-fetch
  单测覆盖，真实调用的字段完整率待自带 key 验证（见根 README 自测步骤）。

`createLLM(env, deps)` 的 `deps.fetch` 可注入 fetch 实现（测试用）。
另导出 `validateAgainstSchema(value, schema)` 轻量校验器（必填、类型含
可空类型数组、枚举、字符串 minLength、数组 min/maxItems 与 items、
嵌套 properties），返回错误字符串数组，空数组即合法。

## 生图适配器

`createImageProvider(env, deps)` 默认从叙事 LLM 配置推导：
OpenAI 兼容 LLM 加一行 `IMAGE_MODEL` 即同端点同 key 生图
（`openai-images` 协议）；没加、或 DeepSeek/Anthropic/mock 这类
无生图接口的配置，静默返回 null 无占位。显式设 `IMAGE_PROVIDER`
是高级路径（另配生图 API）：`openai-images`（别名
`openai`/`openai-compatible`）、`generations-image` 火山方舟/百炼
千问兼容、`siliconflow`、`gemini` Interactions API、`mock`；
`none` 强制关闭。`IMAGE_BASE_URL`/`IMAGE_API_KEY` 缺省继承 LLM 的。
配置表、参考图上限、水印默认与示例模型见根 README「高级设置」。

返回 `{ provider, model, capabilities, supportsReferences,
generate(prompt, { size, references }) }`；`capabilities` 为
`{ supportsReferences, maxReferences, sizeMode }` 描述符，调用方按
`maxReferences` 截断参考图（角色优先、场景图最后）。参考图被
400/404/405/422 拒绝时自动回落纯文本重试一次并打服务端日志，
其余错误直接抛。`IMAGE_EXTRA_BODY`（JSON）合并进请求体作逃生舱。
真实 provider 只有假 fetch 单测覆盖，未带 key 实测。

## 测试

```sh
node --test test/*.test.js
```

含跨包冒烟：引擎 `buildPrompt` + `SETTLEMENT_SCHEMA` 经 mock 适配器
走完接待 → 登车 → 旅程，并过引擎闸门落账。
