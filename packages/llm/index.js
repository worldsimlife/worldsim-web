import { validateAgainstSchema } from './src/validate.js';
import { mockComplete } from './src/mock.js';
import { createAnthropicAdapter } from './src/anthropic.js';

export { validateAgainstSchema };
export { createImageProvider } from './src/image.js';

/**
 * Create an LLM adapter from environment-style config.
 *
 * env:
 *   LLM_PROVIDER  'openai-compatible' (default) | 'anthropic' | 'mock'
 *                 anthropic uses the Messages API with forced tool use;
 *                 LLM_BASE_URL defaults to https://api.anthropic.com,
 *                 LLM_MAX_TOKENS defaults to 8192
 *                 Aliases 'openai' and 'deepseek' mean openai-compatible.
 *   LLM_BASE_URL  OpenAI-compatible base, e.g. https://api.deepseek.com/v1
 *                 (default https://api.openai.com/v1)
 *   LLM_MODEL     model name, e.g. deepseek-chat / gpt-4o-mini
 *   LLM_API_KEY   bearer key (may be empty for a localhost base URL)
 *   LLM_TIMEOUT_MS optional request timeout, default 120000
 *
 * deps.fetch may inject a fetch implementation (used by tests).
 *
 * Returns { complete(messages, schema) -> Promise<object>, provider, model }.
 * `messages` is either [{ role, content }, ...] or the engine's
 * { system, user } shape. The resolved object is parsed JSON validated
 * against `schema`; on a parse/validation failure the adapter retries once
 * with the errors fed back for repair, then throws.
 */
export function createLLM(env = process.env, deps = {}) {
  const rawProvider = (env.LLM_PROVIDER ?? 'openai-compatible').toLowerCase();
  const provider =
    rawProvider === 'openai' || rawProvider === 'deepseek'
      ? 'openai-compatible'
      : rawProvider;
  const model = env.LLM_MODEL ?? (provider === 'mock' ? 'mock-1' : '');

  if (provider === 'mock') {
    return {
      provider,
      model,
      async complete(messages, schema) {
        const result = mockComplete(normalizeMessages(messages), schema);
        assertValid(result, schema, 'mock');
        return result;
      },
    };
  }

  if (provider === 'anthropic') {
    return createAnthropicAdapter(env, deps, {
      normalizeMessages, tryParse, validateAgainstSchema,
    });
  }

  if (provider !== 'openai-compatible') {
    throw new Error(
      `Unknown LLM_PROVIDER "${env.LLM_PROVIDER}"; expected openai-compatible, anthropic or mock`,
    );
  }

  const baseURL = (env.LLM_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
  const apiKey = env.LLM_API_KEY ?? '';
  if (!model) throw new Error('LLM_MODEL is required for the openai-compatible provider');
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(baseURL);
  if (!apiKey && !isLocal) {
    throw new Error('LLM_API_KEY is required (only a localhost LLM_BASE_URL may omit it)');
  }
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const timeoutMs = Number(env.LLM_TIMEOUT_MS) || 120000;
  // DeepSeek's compatible endpoint accepts json_object but not json_schema.
  const jsonObjectOnly = /deepseek/i.test(baseURL) || /^deepseek/i.test(model);

  async function callOnce(messages, schema, useJsonSchema) {
    const wireMessages = useJsonSchema
      ? messages
      : injectSchema(messages, schema);
    const body = {
      model,
      messages: wireMessages,
      response_format: useJsonSchema
        ? {
            type: 'json_schema',
            json_schema: { name: 'settlement', schema, strict: false },
          }
        : { type: 'json_object' },
    };
    const response = await fetchImpl(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) {
      const err = new Error(
        `LLM request failed: HTTP ${response.status} ${text.slice(0, 300)}`,
      );
      err.status = response.status;
      err.body = text;
      throw err;
    }
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(`LLM response is not JSON: ${text.slice(0, 300)}`);
    }
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('LLM response has no message content');
    }
    return content;
  }

  async function attempt(messages, schema) {
    if (!jsonObjectOnly && schema) {
      try {
        return await callOnce(messages, schema, true);
      } catch (err) {
        // Some compatible endpoints reject json_schema; fall back once to
        // json_object with the schema injected into the prompt.
        if (err.status === 400 && /response_format|json_schema/i.test(err.body ?? '')) {
          return callOnce(messages, schema, false);
        }
        throw err;
      }
    }
    return callOnce(messages, schema, false);
  }

  return {
    provider,
    model,
    async complete(messages, schema) {
      const normalized = normalizeMessages(messages);
      let content = await attempt(normalized, schema);
      let parsed = tryParse(content);
      let errors = parsed.error ? [parsed.error] : validateAgainstSchema(parsed.value, schema);
      if (errors.length === 0) return parsed.value;

      // One repair retry with the concrete errors fed back.
      const repairMessages = [
        ...normalized,
        { role: 'assistant', content },
        {
          role: 'user',
          content:
            `上面的输出未通过校验：\n${errors.map((e) => `- ${e}`).join('\n')}\n` +
            '请只输出修正后的完整 JSON 对象，不要输出解释或代码围栏。' +
            (schema ? `\nJSON Schema：\n${JSON.stringify(schema)}` : ''),
        },
      ];
      content = await attempt(repairMessages, schema);
      parsed = tryParse(content);
      errors = parsed.error ? [parsed.error] : validateAgainstSchema(parsed.value, schema);
      if (errors.length > 0) {
        throw new Error(`LLM output failed schema validation after repair retry: ${errors.join('; ')}`);
      }
      return parsed.value;
    },
  };
}

function normalizeMessages(messages) {
  if (Array.isArray(messages)) return messages;
  if (messages && typeof messages === 'object') {
    const out = [];
    if (messages.system) out.push({ role: 'system', content: messages.system });
    if (messages.user) out.push({ role: 'user', content: messages.user });
    if (out.length) return out;
  }
  throw new Error('messages must be an array of {role, content} or a {system, user} object');
}

function injectSchema(messages, schema) {
  if (!schema) return messages;
  const note =
    '\n\n只输出一个 JSON 对象，不要输出解释或代码围栏。JSON 必须符合以下 Schema：\n' +
    JSON.stringify(schema);
  const out = messages.map((m) => ({ ...m }));
  const system = out.find((m) => m.role === 'system');
  if (system) system.content += note;
  else out.unshift({ role: 'system', content: note.trim() });
  return out;
}

function tryParse(content) {
  const cleaned = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return { value: JSON.parse(cleaned) };
  } catch (err) {
    return { error: `输出不是合法 JSON：${err.message}` };
  }
}

function assertValid(value, schema, who) {
  const errors = validateAgainstSchema(value, schema);
  if (errors.length) {
    throw new Error(`${who} output failed schema validation: ${errors.join('; ')}`);
  }
}
