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

import { createImageProvider } from '../index.js';

test('image: unset or none means no provider, never probed', () => {
  assert.equal(createImageProvider({}), null);
  assert.equal(createImageProvider({ IMAGE_PROVIDER: 'none' }), null);
  assert.throws(() => createImageProvider({ IMAGE_PROVIDER: 'bogus' }), /Unknown IMAGE_PROVIDER/);
  assert.throws(
    () => createImageProvider({ IMAGE_PROVIDER: 'openai' }), /IMAGE_MODEL is required/);
});

test('image: derived from LLM config with only IMAGE_MODEL added', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({
        data: [{ b64_json: Buffer.from('derived-bytes').toString('base64') }],
      }),
    };
  };
  const provider = createImageProvider({
    LLM_PROVIDER: 'openai-compatible',
    LLM_BASE_URL: 'https://api.example.com/v1',
    LLM_MODEL: 'chat-x',
    LLM_API_KEY: 'llm-key',
    IMAGE_MODEL: 'image-x',
  }, { fetch });
  assert.equal(provider.provider, 'openai-images');
  assert.equal(provider.derived, true);
  const image = await provider.generate('肖像');
  assert.equal(image.data.toString(), 'derived-bytes');
  // Same base and same key as the narrative LLM: one config set.
  assert.equal(calls[0].url, 'https://api.example.com/v1/images/generations');
  assert.equal(calls[0].init.headers.authorization, 'Bearer llm-key');
  assert.equal(JSON.parse(calls[0].init.body).model, 'image-x');
});

test('image: derivation stays silently off without IMAGE_MODEL or image API', () => {
  const llm = {
    LLM_PROVIDER: 'openai-compatible',
    LLM_BASE_URL: 'https://api.openai.com/v1',
    LLM_MODEL: 'gpt-x',
    LLM_API_KEY: 'k',
  };
  // No IMAGE_MODEL: off, no placeholder, no error.
  assert.equal(createImageProvider(llm), null);
  // DeepSeek has no image API: off even with IMAGE_MODEL named.
  assert.equal(createImageProvider({
    ...llm, LLM_BASE_URL: 'https://api.deepseek.com/v1',
    LLM_MODEL: 'deepseek-chat', IMAGE_MODEL: 'image-x',
  }), null);
  assert.equal(createImageProvider({
    LLM_PROVIDER: 'deepseek', LLM_MODEL: 'deepseek-chat',
    LLM_API_KEY: 'k', IMAGE_MODEL: 'image-x',
  }), null);
  // Anthropic / mock narrative: off; explicit opt-out wins too.
  assert.equal(createImageProvider({
    LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-x',
    LLM_API_KEY: 'k', IMAGE_MODEL: 'image-x',
  }), null);
  assert.equal(createImageProvider({
    LLM_PROVIDER: 'mock', IMAGE_MODEL: 'image-x',
  }), null);
  assert.equal(createImageProvider({ ...llm, IMAGE_MODEL: 'image-x', IMAGE_PROVIDER: 'none' }), null);
  // Derived but keyless non-local: off instead of a startup error.
  assert.equal(createImageProvider({
    LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'gpt-x', IMAGE_MODEL: 'image-x',
  }), null);
});

test('image: IMAGE_* overrides win over derivation and inheritance', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({
        data: [{ b64_json: Buffer.from('x').toString('base64') }],
      }),
    };
  };
  // Explicit provider + own base/key: LLM config is not inherited.
  const explicit = createImageProvider({
    LLM_PROVIDER: 'openai-compatible',
    LLM_BASE_URL: 'https://api.deepseek.com/v1',
    LLM_MODEL: 'deepseek-chat',
    LLM_API_KEY: 'llm-key',
    IMAGE_PROVIDER: 'openai-images',
    IMAGE_MODEL: 'image-x',
    IMAGE_API_KEY: 'image-key',
  }, { fetch });
  assert.equal(explicit.derived, false);
  await explicit.generate('肖像');
  // DeepSeek host never inherited: image provider default host.
  assert.equal(calls[0].url, 'https://api.openai.com/v1/images/generations');
  assert.equal(calls[0].init.headers.authorization, 'Bearer image-key');
  // Derived mode with IMAGE_BASE_URL/IMAGE_API_KEY overrides.
  const overridden = createImageProvider({
    LLM_PROVIDER: 'openai-compatible',
    LLM_BASE_URL: 'https://api.example.com/v1',
    LLM_MODEL: 'chat-x',
    LLM_API_KEY: 'llm-key',
    IMAGE_MODEL: 'image-x',
    IMAGE_BASE_URL: 'https://images.example.com/v1',
    IMAGE_API_KEY: 'image-key',
  }, { fetch });
  await overridden.generate('肖像');
  assert.equal(calls[1].url, 'https://images.example.com/v1/images/generations');
  assert.equal(calls[1].init.headers.authorization, 'Bearer image-key');
});

test('image: mock generates a png buffer', async () => {
  const provider = createImageProvider({ IMAGE_PROVIDER: 'mock' });
  const image = await provider.generate('肖像');
  assert.equal(image.mime, 'image/png');
  assert.ok(Buffer.isBuffer(image.data) && image.data.length > 0);
});

test('image: openai-compatible posts generations and decodes b64', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({
        data: [{ b64_json: Buffer.from('png-bytes').toString('base64') }],
      }),
    };
  };
  const provider = createImageProvider(
    { IMAGE_PROVIDER: 'openai', IMAGE_MODEL: 'gpt-image-2.6-flare', LLM_API_KEY: 'k' },
    { fetch },
  );
  const image = await provider.generate('竖幅肖像');
  assert.equal(image.data.toString(), 'png-bytes');
  assert.match(calls[0].url, /\/images\/generations$/);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'gpt-image-2.6-flare');
  assert.equal(body.size, '1024x1536');
  assert.equal(calls[0].init.headers.authorization, 'Bearer k');
});

test('image: provider failure throws for the caller to fall back', async () => {
  const fetch = async () => ({
    ok: false, status: 500, text: async () => 'boom',
  });
  const provider = createImageProvider(
    { IMAGE_PROVIDER: 'openai-compatible', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' },
    { fetch },
  );
  await assert.rejects(() => provider.generate('x'), /HTTP 500/);
});

test('image: references go through multipart edits with landscape size', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      text: async () => JSON.stringify({
        data: [{ b64_json: Buffer.from('still-bytes').toString('base64') }],
      }),
    };
  };
  const provider = createImageProvider(
    { IMAGE_PROVIDER: 'openai', IMAGE_MODEL: 'gpt-image-2.6-flare', LLM_API_KEY: 'k' },
    { fetch: fetchImpl },
  );
  const image = await provider.generate('横幅剧照', {
    size: '1536x1024',
    references: [{ mime: 'image/webp', data: Buffer.from('ref') }],
  });
  assert.equal(image.data.toString(), 'still-bytes');
  assert.match(calls[0].url, /\/images\/edits$/);
  assert.ok(calls[0].init.body instanceof FormData);
  assert.equal(calls[0].init.body.get('size'), '1536x1024');
  assert.equal(calls[0].init.body.getAll('image[]').length, 1);
});

// --- image protocol adapters (fake fetch; no real provider keys) ---

const jsonRes = (obj, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof obj === 'string' ? obj : JSON.stringify(obj)),
});
const b64Res = (bytes = 'img-bytes') => jsonRes({
  data: [{ b64_json: Buffer.from(bytes).toString('base64') }],
});
const refOf = (label) => ({ mime: 'image/webp', data: Buffer.from(label) });

test('image: capability descriptor per protocol, aliases keep old configs', () => {
  const openai = createImageProvider(
    { IMAGE_PROVIDER: 'openai', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' }, { fetch: async () => b64Res() });
  assert.deepEqual(openai.capabilities,
    { supportsReferences: true, maxReferences: 4, sizeMode: 'size' });
  assert.equal(openai.supportsReferences, true, 'top-level mirror for older callers');
  const compat = createImageProvider(
    { IMAGE_PROVIDER: 'openai-compatible', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' },
    { fetch: async () => b64Res() });
  assert.equal(compat.capabilities.maxReferences, 4);
  const gemini = createImageProvider(
    { IMAGE_PROVIDER: 'gemini', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' },
    { fetch: async () => b64Res() });
  assert.equal(gemini.capabilities.sizeMode, 'aspect_ratio');
  assert.throws(
    () => createImageProvider(
      { IMAGE_PROVIDER: 'generations-image', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' }),
    /IMAGE_BASE_URL is required/);
  assert.throws(
    () => createImageProvider({
      IMAGE_PROVIDER: 'openai-images', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k',
      IMAGE_EXTRA_BODY: 'not json',
    }), /IMAGE_EXTRA_BODY must be a JSON object/);
});

test('image: generations-image sends dataURL references and truncates to cap', async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return b64Res('ark'); };
  const provider = createImageProvider({
    IMAGE_PROVIDER: 'generations-image', IMAGE_MODEL: 'doubao-seedream-x',
    IMAGE_BASE_URL: 'https://ark.example/api/v3', IMAGE_API_KEY: 'k',
    IMAGE_EXTRA_BODY: JSON.stringify({ watermark: false }),
  }, { fetch });
  const image = await provider.generate('横幅剧照', {
    size: '1536x1024',
    references: [refOf('cast-1'), refOf('cast-2'), refOf('cast-3'), refOf('scene')],
  });
  assert.equal(image.data.toString(), 'ark');
  assert.match(calls[0].url, /\/images\/generations$/);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.size, '1536x1024');
  assert.equal(body.watermark, false, 'IMAGE_EXTRA_BODY merged');
  assert.equal(body.image.length, 3, 'truncated to maxReferences, cast order kept');
  assert.match(body.image[0], /^data:image\/webp;base64,/);
  assert.equal(Buffer.from(body.image[0].split(',')[1], 'base64').toString(), 'cast-1');
  // Text-only: no image field at all.
  await provider.generate('肖像');
  assert.ok(!('image' in JSON.parse(calls[1].init.body)));
});

test('image: IMAGE_MAX_REFERENCES overrides the protocol cap', async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push({ url, init }); return b64Res(); };
  const provider = createImageProvider({
    IMAGE_PROVIDER: 'generations-image', IMAGE_MODEL: 'm',
    IMAGE_BASE_URL: 'https://ark.example/api/v3', IMAGE_API_KEY: 'k',
    IMAGE_MAX_REFERENCES: '10',
  }, { fetch });
  assert.equal(provider.capabilities.maxReferences, 10);
  await provider.generate('x', { references: [refOf('a'), refOf('b'), refOf('c'), refOf('d')] });
  assert.equal(JSON.parse(calls[0].init.body).image.length, 4);
});

test('image: siliconflow uses images[{url}] + image_size, reads images[].url', async () => {
  const calls = [];
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://cdn.example/')) {
      return {
        ok: true, status: 200,
        headers: { get: () => 'image/png' }, // mislabelled on purpose
        arrayBuffer: async () => jpeg,
      };
    }
    return jsonRes({ images: [{ url: 'https://cdn.example/out.jpg' }] });
  };
  const provider = createImageProvider(
    { IMAGE_PROVIDER: 'siliconflow', IMAGE_MODEL: 'Qwen/Qwen-Image-Edit', IMAGE_API_KEY: 'k' },
    { fetch });
  assert.equal(provider.capabilities.sizeMode, 'image_size');
  const image = await provider.generate('横幅剧照', {
    size: '1536x1024', references: [refOf('cast'), refOf('scene')],
  });
  assert.match(calls[0].url, /^https:\/\/api\.siliconflow\.cn\/v1\/images\/generations$/);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.image_size, '1536x1024');
  assert.equal(body.images.length, 1, 'siliconflow cap is one reference by default');
  assert.match(body.images[0].url, /^data:image\/webp;base64,/);
  assert.equal(image.mime, 'image/jpeg', 'mime from actual bytes, not the header');
  assert.ok(image.data.equals(jpeg));
});

test('image: gemini interactions blocks, api-key header, aspect ratio', async () => {
  const calls = [];
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
  const fetch = async (url, init) => {
    calls.push({ url, init });
    return jsonRes({
      outputs: [
        { type: 'text', text: 'here' },
        { type: 'image', mime_type: 'image/png', data: png.toString('base64') },
      ],
    });
  };
  const provider = createImageProvider(
    { IMAGE_PROVIDER: 'gemini', IMAGE_MODEL: 'gemini-image-x', IMAGE_API_KEY: 'gk' },
    { fetch });
  const image = await provider.generate('横幅剧照', {
    size: '1536x1024', references: [refOf('cast')],
  });
  assert.match(calls[0].url, /generativelanguage\.googleapis\.com\/v1beta\/interactions$/);
  assert.equal(calls[0].init.headers['x-goog-api-key'], 'gk');
  assert.ok(!calls[0].init.headers.authorization, 'no bearer header for gemini');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.input[0], { type: 'text', text: '横幅剧照' });
  assert.equal(body.input[1].type, 'image');
  assert.equal(body.input[1].mime_type, 'image/webp');
  assert.equal(Buffer.from(body.input[1].data, 'base64').toString(), 'cast');
  assert.equal(body.response_format.aspect_ratio, '3:2', '1536x1024 translated');
  assert.equal(image.mime, 'image/png');
  assert.ok(image.data.equals(png));
  // Vertical portrait size translates the other way.
  await provider.generate('竖幅肖像');
  assert.equal(JSON.parse(calls[1].init.body).response_format.aspect_ratio, '2:3');
});

test('image: reference rejection falls back text-only with a log; other errors throw', async () => {
  for (const status of [400, 404, 405, 422]) {
    const calls = [];
    const logs = [];
    const fetch = async (url, init) => {
      calls.push({ url, init });
      return calls.length === 1 ? jsonRes('no refs here', status) : b64Res('text-only');
    };
    const provider = createImageProvider(
      { IMAGE_PROVIDER: 'openai-images', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' },
      { fetch, log: (m) => logs.push(m) });
    const image = await provider.generate('剧照', { references: [refOf('cast')] });
    assert.equal(image.data.toString(), 'text-only', `HTTP ${status} falls back`);
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /\/images\/edits$/);
    assert.match(calls[1].url, /\/images\/generations$/);
    assert.equal(logs.length, 1, 'fallback is logged server-side');
    assert.match(logs[0], new RegExp(`HTTP ${status}`));
  }
  for (const status of [401, 429, 500]) {
    let count = 0;
    const fetch = async () => { count += 1; return jsonRes('boom', status); };
    const provider = createImageProvider(
      { IMAGE_PROVIDER: 'openai-images', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' },
      { fetch, log: () => {} });
    await assert.rejects(
      () => provider.generate('剧照', { references: [refOf('cast')] }),
      new RegExp(`HTTP ${status}`));
    assert.equal(count, 1, `HTTP ${status} must not silently drop references`);
  }
});

test('image: b64 mime is sniffed from bytes, url responses normalized', async () => {
  const webp = Buffer.concat([
    Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPxx'),
  ]);
  const fetch = async () => jsonRes({ data: [{ b64_json: webp.toString('base64') }] });
  const provider = createImageProvider(
    { IMAGE_PROVIDER: 'openai-images', IMAGE_MODEL: 'm', IMAGE_API_KEY: 'k' }, { fetch });
  const image = await provider.generate('x');
  assert.equal(image.mime, 'image/webp');
});
