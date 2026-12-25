// Anthropic Messages API adapter: structured output via forced tool use.
// The settlement schema becomes the tool's input_schema and tool_choice
// pins the call, so the model returns the settlement as tool input rather
// than free text. The result still goes through the same schema validation
// + one repair retry as the OpenAI-compatible adapter.
//
// No live call has been made from this repo (no API key in the build
// environment); request construction and response parsing are covered by
// mock-fetch unit tests. See README 未实测项.

export function createAnthropicAdapter(env, deps, { normalizeMessages, tryParse, validateAgainstSchema }) {
  const model = env.LLM_MODEL ?? '';
  if (!model) throw new Error('LLM_MODEL is required for the anthropic provider');
  const baseURL = (env.LLM_BASE_URL ?? 'https://api.anthropic.com').replace(/\/+$/, '');
  const apiKey = env.LLM_API_KEY ?? '';
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(baseURL);
  if (!apiKey && !isLocal) {
    throw new Error('LLM_API_KEY is required (only a localhost LLM_BASE_URL may omit it)');
  }
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const timeoutMs = Number(env.LLM_TIMEOUT_MS) || 120000;
  const maxTokens = Number(env.LLM_MAX_TOKENS) || 8192;

  function buildBody(messages, schema) {
    const system = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n');
    const turns = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      }));
    if (!turns.length || turns[0].role !== 'user') {
      turns.unshift({ role: 'user', content: '开始。' });
    }
    const body = { model, max_tokens: maxTokens, messages: turns };
    if (system) body.system = system;
    if (schema) {
      body.tools = [
        {
          name: 'settlement',
          description: '提交本幕结算对象。只通过这个工具输出，不输出解释文字。',
          input_schema: schema,
        },
      ];
      body.tool_choice = { type: 'tool', name: 'settlement' };
    }
    return body;
  }

  async function callOnce(messages, schema) {
    const response = await fetchImpl(`${baseURL}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(apiKey ? { 'x-api-key': apiKey } : {}),
      },
      body: JSON.stringify(buildBody(messages, schema)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    if (!response.ok) {
      const err = new Error(`LLM request failed: HTTP ${response.status} ${text.slice(0, 300)}`);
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
    const blocks = Array.isArray(payload?.content) ? payload.content : [];
    const toolUse = blocks.find((b) => b?.type === 'tool_use' && b.name === 'settlement');
    if (toolUse && toolUse.input && typeof toolUse.input === 'object') {
      return { value: toolUse.input, raw: JSON.stringify(toolUse.input) };
    }
    const textBlock = blocks.find((b) => b?.type === 'text' && typeof b.text === 'string');
    if (textBlock) {
      const parsed = tryParse(textBlock.text);
      return parsed.error
        ? { value: null, raw: textBlock.text, error: parsed.error }
        : { value: parsed.value, raw: textBlock.text };
    }
    throw new Error('LLM response has no tool_use or text content');
  }

  return {
    provider: 'anthropic',
    model,
    async complete(messages, schema) {
      const normalized = normalizeMessages(messages);
      let result = await callOnce(normalized, schema);
      let errors = result.error
        ? [result.error]
        : validateAgainstSchema(result.value, schema);
      if (errors.length === 0) return result.value;

      const repairMessages = [
        ...normalized,
        { role: 'assistant', content: result.raw },
        {
          role: 'user',
          content:
            `上面的输出未通过校验：\n${errors.map((e) => `- ${e}`).join('\n')}\n` +
            '请通过 settlement 工具重新提交修正后的完整结算对象。',
        },
      ];
      result = await callOnce(repairMessages, schema);
      errors = result.error
        ? [result.error]
        : validateAgainstSchema(result.value, schema);
      if (errors.length > 0) {
        throw new Error(
          `LLM output failed schema validation after repair retry: ${errors.join('; ')}`,
        );
      }
      return result.value;
    },
  };
}
