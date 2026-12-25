import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLLM, validateAgainstSchema } from '../index.js';
// Cross-package smoke: engine prompt + schema through the mock adapter.
import {
  createInitialState, buildPrompt, SETTLEMENT_SCHEMA, applySettlement,
} from '../../engine/index.js';

const seed = {
  pack: { id: 'westworld', name: '西部世界', reception: { character: 'Angela', initialScene: { location: 'Welcome Center', timeOfDay: 'morning' } } },
  settingPublic: '',
  characters: [
    { name: 'Angela', identity: '迎宾员', tier: '脚本', publicArchive: '公开', engineArchive: '引擎' },
    { name: 'Dolores', identity: '农场主之女', tier: '漂移', publicArchive: '公开', engineArchive: '引擎' },
  ],
  regions: [],
  interlocks: [],
};

test('mock: reception greeting, boarding, then journey — deterministic and schema-valid', async () => {
  const llm = createLLM({ LLM_PROVIDER: 'mock' });
  assert.equal(llm.provider, 'mock');

  let state = createInitialState(seed, { playerName: 'Guest' });
  let settlement = await llm.complete(buildPrompt(state, seed, null), SETTLEMENT_SCHEMA);
  assert.match(settlement.narration, /Angela/);
  assert.equal(settlement.options.length, 3);
  assert.equal(settlement.promiseUpdates[0].action, 'add');
  assert.deepEqual(validateAgainstSchema(settlement, SETTLEMENT_SCHEMA), []);

  // Same input, same output.
  const again = await llm.complete(buildPrompt(state, seed, null), SETTLEMENT_SCHEMA);
  assert.deepEqual(again, settlement);

  state = applySettlement(state, settlement, { seed }).state;
  assert.equal(state.promises.filter((p) => p.status === 'open').length, 1);

  settlement = await llm.complete(buildPrompt(state, seed, '我准备好了'), SETTLEMENT_SCHEMA);
  assert.equal(settlement.phaseTransition.to, 'journey');
  state = applySettlement(state, settlement, { seed }).state;
  assert.equal(state.phase, 'journey');
  assert.deepEqual(state.player.outfit, ['合衬的帽子'], 'mock basis quote passes the outfit gate');
  assert.equal(state.promises.filter((p) => p.status === 'open').length, 0, 'hat promise fulfilled on boarding');

  state = { ...state, location: 'Sweetwater', present: ['Dolores'] };
  state.characters.Dolores.present = true;
  settlement = await llm.complete(buildPrompt(state, seed, '四处看看'), SETTLEMENT_SCHEMA);
  assert.match(settlement.narration, /Dolores/);
  assert.equal(settlement.promiseUpdates[0].from, 'Dolores');
  assert.deepEqual(validateAgainstSchema(settlement, SETTLEMENT_SCHEMA), []);
});

test('anthropic: forced tool use carries schema, tool input parsed and validated', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        content: [{
          type: 'tool_use', name: 'settlement',
          input: { narration: '大厅里光线柔和。', options: ['a', 'b', 'c'] },
        }],
        stop_reason: 'tool_use',
      }),
    };
  };
  const llm = createLLM(
    { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-sonnet-x', LLM_API_KEY: 'test-key' },
    { fetch },
  );
  const out = await llm.complete({ system: 'SYS', user: 'USER' }, SETTLEMENT_SCHEMA);
  assert.equal(out.narration, '大厅里光线柔和。');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(calls[0].init.headers['x-api-key'], 'test-key');
  assert.equal(calls[0].init.headers['anthropic-version'], '2023-06-01');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'claude-sonnet-x');
  assert.equal(body.system, 'SYS');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'USER' }]);
  assert.equal(body.tool_choice.name, 'settlement');
  assert.deepEqual(body.tools[0].input_schema.required, ['narration', 'options']);
});

test('anthropic: invalid tool input triggers one repair retry; HTTP errors surface', async () => {
  let n = 0;
  const fetch = async () => {
    n += 1;
    const input = n === 1
      ? { narration: '缺选项' }
      : { narration: '补齐了。', options: ['a', 'b', 'c'] };
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({ content: [{ type: 'tool_use', name: 'settlement', input }] }),
    };
  };
  const llm = createLLM(
    { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-x', LLM_API_KEY: 'k' },
    { fetch },
  );
  const out = await llm.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA);
  assert.equal(out.options.length, 3);
  assert.equal(n, 2);

  const failing = createLLM(
    { LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-x', LLM_API_KEY: 'k' },
    { fetch: async () => ({ ok: false, status: 401, text: async () => 'bad key' }) },
  );
  await assert.rejects(
    () => failing.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA),
    /HTTP 401/,
  );
  assert.throws(
    () => createLLM({ LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-x' }),
    /LLM_API_KEY/,
  );
});

test('unknown provider and missing config fail fast', () => {
  assert.throws(() => createLLM({ LLM_PROVIDER: 'nope' }), /Unknown LLM_PROVIDER/);
  assert.throws(() => createLLM({ LLM_PROVIDER: 'openai-compatible' }), /LLM_MODEL/);
  assert.throws(
    () => createLLM({ LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm' }),
    /LLM_API_KEY/,
  );
});

function fakeFetch(responses, calls) {
  return async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const next = responses.shift();
    return {
      ok: next.status < 400,
      status: next.status,
      text: async () => (typeof next.body === 'string' ? next.body : JSON.stringify(next.body)),
    };
  };
}
const chatReply = (content) => ({
  status: 200,
  body: { choices: [{ message: { content } }] },
});
const validSettlement = JSON.stringify({
  narration: '一幕叙事。', options: ['一', '二', '三'],
});

test('openai-compatible: json_schema first, bearer auth, parsed result', async () => {
  const calls = [];
  const llm = createLLM(
    { LLM_PROVIDER: 'openai-compatible', LLM_BASE_URL: 'https://example.test/v1/', LLM_MODEL: 'm1', LLM_API_KEY: 'k' },
    { fetch: fakeFetch([chatReply(validSettlement)], calls) },
  );
  const out = await llm.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA);
  assert.equal(out.narration, '一幕叙事。');
  assert.equal(calls[0].url, 'https://example.test/v1/chat/completions');
  assert.equal(calls[0].headers.authorization, 'Bearer k');
  assert.equal(calls[0].body.response_format.type, 'json_schema');
});

test('deepseek: json_object with schema injected into the prompt', async () => {
  const calls = [];
  const llm = createLLM(
    { LLM_PROVIDER: 'deepseek', LLM_BASE_URL: 'https://api.deepseek.com/v1', LLM_MODEL: 'deepseek-chat', LLM_API_KEY: 'k' },
    { fetch: fakeFetch([chatReply(validSettlement)], calls) },
  );
  await llm.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA);
  assert.equal(calls[0].body.response_format.type, 'json_object');
  assert.match(calls[0].body.messages[0].content, /WorldSimSettlement|narration/);
});

test('validation failure triggers exactly one repair retry with errors fed back', async () => {
  const calls = [];
  const llm = createLLM(
    { LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm1', LLM_API_KEY: 'k' },
    {
      fetch: fakeFetch([
        chatReply(JSON.stringify({ narration: '缺选项' })),
        chatReply('```json\n' + validSettlement + '\n```'),
      ], calls),
    },
  );
  const out = await llm.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA);
  assert.equal(out.options.length, 3);
  assert.equal(calls.length, 2);
  const repair = calls[1].body.messages.at(-1).content;
  assert.match(repair, /options/);
});

test('still invalid after repair: throws; HTTP errors surface status', async () => {
  const bad = createLLM(
    { LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm1', LLM_API_KEY: 'k' },
    { fetch: fakeFetch([chatReply('不是 JSON'), chatReply('还不是')], []) },
  );
  await assert.rejects(() => bad.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA), /repair retry/);

  const http = createLLM(
    { LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm1', LLM_API_KEY: 'k' },
    { fetch: fakeFetch([{ status: 500, body: 'boom' }], []) },
  );
  await assert.rejects(() => http.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA), /HTTP 500/);
});

test('json_schema rejection falls back to json_object', async () => {
  const calls = [];
  const llm = createLLM(
    { LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm1', LLM_API_KEY: 'k' },
    {
      fetch: fakeFetch([
        { status: 400, body: 'response_format json_schema unsupported' },
        chatReply(validSettlement),
      ], calls),
    },
  );
  const out = await llm.complete({ system: 's', user: 'u' }, SETTLEMENT_SCHEMA);
  assert.equal(out.narration, '一幕叙事。');
  assert.equal(calls[1].body.response_format.type, 'json_object');
});

test('validateAgainstSchema: required, type, enum, array bounds, nullable', () => {
  assert.deepEqual(validateAgainstSchema({ a: 1 }, { type: 'object', required: ['a'] }), []);
  assert.match(validateAgainstSchema({}, { type: 'object', required: ['a'] })[0], /必填/);
  assert.match(validateAgainstSchema('x', { type: 'number' })[0], /期望类型/);
  assert.match(validateAgainstSchema('x', { enum: ['y'] })[0], /枚举/);
  assert.match(validateAgainstSchema([1], { type: 'array', minItems: 3 })[0], /minItems/);
  assert.deepEqual(validateAgainstSchema(null, { type: ['object', 'null'] }), []);
});
