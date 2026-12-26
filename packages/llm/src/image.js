// Optional image generation: character baseline portraits and scene
// stills. Declared by configuration, never probed.
//
// Default: one config set. When IMAGE_PROVIDER is unset, image
// generation derives from the narrative LLM config — an
// openai-compatible LLM whose API also serves images needs only
// IMAGE_MODEL added (same base URL, same key, openai-images
// protocol). Without IMAGE_MODEL it stays off, and LLM setups with
// no image API (DeepSeek, anthropic, mock) stay off silently:
// callers keep the default layer / no placeholder, never an error.
// IMAGE_PROVIDER=none/off forces it off. Setting IMAGE_PROVIDER
// explicitly is the advanced path (a separate image API); the
// IMAGE_* variables then override piece by piece.
//
// env:
//   IMAGE_PROVIDER  protocol adapter (unset = derive from LLM
//                   config as above; none/off = disabled):
//     openai-images    OpenAI Images API. Text-only via
//                      POST {base}/images/generations (JSON);
//                      with references via POST {base}/images/edits
//                      (multipart, image[] files). Aliases 'openai'
//                      and 'openai-compatible' keep old configs
//                      working unchanged.
//     generations-image
//                      Generations-shaped JSON APIs that take
//                      reference images inline: POST
//                      {base}/images/generations with
//                      image: [dataURL, ...] (Volcengine Ark /
//                      Seedream, Alibaba Bailian Qwen-Image
//                      compatible mode). IMAGE_BASE_URL required —
//                      there is no single default host.
//     siliconflow      POST {base}/images/generations with
//                      images: [{ url: dataURL }] references and an
//                      image_size field; response images[].url.
//     gemini           Gemini Interactions API: POST
//                      {base}/interactions, x-goog-api-key header,
//                      input text/image blocks; the requested size
//                      is translated to an aspect_ratio.
//     mock             deterministic 1x1 PNG, no network.
//   IMAGE_MODEL     image model name. In derived mode this is the
//                   one extra line that turns image generation on
//                   (unset = off, no placeholder); required when
//                   IMAGE_PROVIDER is set explicitly (mock aside).
//   IMAGE_BASE_URL  default: LLM_BASE_URL when the LLM is
//                   openai-compatible and the image protocol shares
//                   that wire family (all but gemini), else the
//                   per-provider default (see PROVIDERS below).
//                   generations-image has no default host, so it
//                   needs IMAGE_BASE_URL or an inheritable
//                   LLM_BASE_URL.
//   IMAGE_API_KEY   default: LLM_API_KEY (same account, one key).
//                   Note DeepSeek has no image API: derivation
//                   detects it and stays off; to generate images
//                   alongside a DeepSeek LLM, configure a separate
//                   image provider and its own key explicitly.
//   IMAGE_SIZE      default 1024x1536 (vertical portrait)
//   IMAGE_MAX_REFERENCES
//                   optional override of the adapter's reference
//                   cap (models differ within one protocol)
//   IMAGE_EXTRA_BODY
//                   optional JSON object merged into every request
//                   body last (escape hatch for provider-specific
//                   fields such as watermark:false or
//                   negative_prompt). For multipart edits each
//                   entry becomes a form field.
//   IMAGE_TIMEOUT_MS optional, default 180000
//
// The returned provider exposes a capability descriptor that callers
// actually read:
//   capabilities: { supportsReferences, maxReferences, sizeMode }
//   sizeMode: 'size' | 'image_size' | 'aspect_ratio' — how the
//   requested WxH size is expressed on the wire.
// supportsReferences is also mirrored at the top level (older
// callers read it there).
//
// generate(prompt, options?) -> { mime, data: Buffer }. Options:
//   size        override IMAGE_SIZE (scene stills ask landscape)
//   references  [{ mime, data }] reference images for consistency
//               (character portraits first, scene asset last —
//               truncation to maxReferences keeps that order, so
//               likeness wins over scenery).
// If a reference-bearing call is rejected with a status that means
// "references not accepted here" (400/404/405/422), generate retries
// once text-only and logs the fallback server-side; every other
// failure (auth, rate limit, 5xx, network) throws immediately —
// silently dropping references on those would mask real outages.
// Throws on failure; callers treat failure as "keep the default
// layer / placeholder", never as an error the player sees.
//
// Real-provider wire shapes follow each vendor's documented API but
// have only been exercised against fake-fetch unit tests in this
// repo (no vendor keys in the build environment); treat field-level
// details as unverified until run with a real key.

// 1x1 transparent PNG, enough for the mock path to exercise storage,
// caching and display plumbing without a real provider.
const MOCK_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

const ALIASES = {
  openai: 'openai-images',
  'openai-compatible': 'openai-images',
};

const PROVIDERS = {
  'openai-images': {
    defaultBaseURL: 'https://api.openai.com/v1',
    capabilities: { supportsReferences: true, maxReferences: 4, sizeMode: 'size' },
  },
  'generations-image': {
    defaultBaseURL: null, // Ark vs Bailian hosts differ; must be set
    // Conservative cap: Qwen-Image-Edit accepts fewer references
    // than Seedream; raise via IMAGE_MAX_REFERENCES for Seedream.
    capabilities: { supportsReferences: true, maxReferences: 3, sizeMode: 'size' },
  },
  siliconflow: {
    defaultBaseURL: 'https://api.siliconflow.cn/v1',
    capabilities: { supportsReferences: true, maxReferences: 1, sizeMode: 'image_size' },
  },
  gemini: {
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    capabilities: { supportsReferences: true, maxReferences: 4, sizeMode: 'aspect_ratio' },
  },
};

// Statuses that mean the endpoint/model would not take the
// reference images (bad request shape, no such route/method,
// unprocessable entity). Only these earn a text-only retry.
const REFERENCE_REJECTED = new Set([400, 404, 405, 422]);

function sniffMime(data) {
  if (!data?.length) return null;
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50
    && data[2] === 0x4e && data[3] === 0x47) return 'image/png';
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8
    && data[2] === 0xff) return 'image/jpeg';
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF'
    && data.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (data.length >= 6 && data.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  return null;
}

function aspectRatioOf(size) {
  const m = /^(\d+)x(\d+)$/.exec(String(size ?? '').trim());
  if (!m) return '1:1';
  const w = Number(m[1]);
  const h = Number(m[2]);
  const ratios = [
    ['1:1', 1], ['3:2', 3 / 2], ['2:3', 2 / 3], ['4:3', 4 / 3],
    ['3:4', 3 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16],
    ['21:9', 21 / 9], ['9:21', 9 / 21],
  ];
  const target = w / h;
  let best = ratios[0];
  for (const r of ratios) {
    if (Math.abs(Math.log(r[1] / target)) < Math.abs(Math.log(best[1] / target))) best = r;
  }
  return best[0];
}

function dataUrlOf(ref) {
  const mime = ref.mime ?? 'image/png';
  return `data:${mime};base64,${Buffer.from(ref.data).toString('base64')}`;
}

// LLM setups known to have no image API: derivation stays off for
// them instead of showing placeholders that can only fail. An
// explicit IMAGE_PROVIDER still wins (separate image API).
function llmHasNoImageApi(env) {
  const provider = String(env.LLM_PROVIDER ?? '').toLowerCase().trim();
  return provider === 'deepseek'
    || /deepseek/i.test(env.LLM_BASE_URL ?? '')
    || /^deepseek/i.test(env.LLM_MODEL ?? '');
}

function llmIsOpenAICompatible(env) {
  const provider = String(env.LLM_PROVIDER ?? 'openai-compatible').toLowerCase().trim();
  return provider === 'openai-compatible' || provider === 'openai' || provider === 'deepseek';
}

export function createImageProvider(env = process.env, deps = {}) {
  let rawInput = String(env.IMAGE_PROVIDER ?? '').toLowerCase().trim();
  if (rawInput === 'none' || rawInput === 'off') return null;

  // Derived mode: no explicit image provider. Only an
  // openai-compatible LLM with an image model named turns this on;
  // everything else (no IMAGE_MODEL, anthropic, mock, DeepSeek)
  // is silently off so quick-start configs never hit an error or
  // a placeholder that cannot generate.
  let derived = false;
  if (!rawInput) {
    if (!env.IMAGE_MODEL || !llmIsOpenAICompatible(env) || llmHasNoImageApi(env)) {
      return null;
    }
    derived = true;
    rawInput = 'openai-images';
  }

  if (rawInput === 'mock') {
    const capabilities = { supportsReferences: true, maxReferences: 4, sizeMode: 'size' };
    return {
      provider: 'mock',
      derived: false,
      model: env.IMAGE_MODEL ?? 'mock-image-1',
      capabilities,
      supportsReferences: true,
      async generate() {
        return { mime: 'image/png', data: MOCK_PNG };
      },
    };
  }

  const raw = ALIASES[rawInput] ?? rawInput;
  const spec = PROVIDERS[raw];
  if (!spec) {
    throw new Error(
      `Unknown IMAGE_PROVIDER "${env.IMAGE_PROVIDER}"; expected `
      + 'openai-images (alias openai/openai-compatible), generations-image, '
      + 'siliconflow, gemini, mock or none',
    );
  }
  const model = env.IMAGE_MODEL ?? '';
  if (!model) throw new Error('IMAGE_MODEL is required when IMAGE_PROVIDER is set');
  // Base URL inheritance: same account, one config. Only when the
  // LLM speaks the same wire family (openai-compatible) and the
  // image protocol lives under that base (gemini's API root
  // differs); a known no-image LLM host is never inherited, so a
  // DeepSeek narrative + separate image provider keeps the image
  // provider's own default host.
  const inheritableBase = llmIsOpenAICompatible(env) && !llmHasNoImageApi(env)
    && raw !== 'gemini'
    ? env.LLM_BASE_URL
    : undefined;
  const baseURL = (env.IMAGE_BASE_URL ?? inheritableBase ?? spec.defaultBaseURL ?? '')
    .replace(/\/+$/, '');
  if (!baseURL) {
    throw new Error(`IMAGE_BASE_URL is required for IMAGE_PROVIDER=${raw}`);
  }
  const apiKey = env.IMAGE_API_KEY ?? env.LLM_API_KEY ?? '';
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(baseURL);
  if (!apiKey && !isLocal) {
    // Derived mode never breaks startup over a missing key; the
    // LLM config itself would already have failed by then.
    if (derived) return null;
    throw new Error('IMAGE_API_KEY (or LLM_API_KEY) is required for image generation');
  }
  const size = env.IMAGE_SIZE ?? '1024x1536';
  const timeoutMs = Number(env.IMAGE_TIMEOUT_MS) || 180000;
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  const log = deps.log ?? ((msg) => console.warn(msg));

  let extraBody = {};
  if (env.IMAGE_EXTRA_BODY) {
    try {
      extraBody = JSON.parse(env.IMAGE_EXTRA_BODY);
    } catch {
      throw new Error('IMAGE_EXTRA_BODY must be a JSON object');
    }
    if (!extraBody || typeof extraBody !== 'object' || Array.isArray(extraBody)) {
      throw new Error('IMAGE_EXTRA_BODY must be a JSON object');
    }
  }

  const maxOverride = Number(env.IMAGE_MAX_REFERENCES);
  const capabilities = {
    ...spec.capabilities,
    ...(Number.isInteger(maxOverride) && maxOverride >= 0
      ? { maxReferences: maxOverride, supportsReferences: maxOverride > 0 }
      : {}),
  };

  const bearerHeaders = apiKey ? { authorization: `Bearer ${apiKey}` } : {};

  async function download(url) {
    const img = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!img.ok) {
      const err = new Error(`image download HTTP ${img.status}`);
      err.status = img.status;
      throw err;
    }
    const data = Buffer.from(await img.arrayBuffer());
    const declared = img.headers?.get?.('content-type')?.split(';')[0]?.trim();
    // The bytes win over the declared type: providers mislabel
    // webp/jpeg as png often enough that storage must not trust it.
    return { mime: sniffMime(data) ?? declared ?? 'image/png', data };
  }

  function fromBase64(b64, declaredMime) {
    const data = Buffer.from(b64, 'base64');
    return { mime: sniffMime(data) ?? declaredMime ?? 'image/png', data };
  }

  /** Normalize the response shapes of all adapters:
   *  data[].b64_json | data[].url (OpenAI / generations-image),
   *  images[].url | images[].b64_json (SiliconFlow),
   *  Gemini image blocks under outputs/output/steps/content. */
  async function readImage(res) {
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`image provider HTTP ${res.status}: ${text.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    let parsed;
    try { parsed = JSON.parse(text); } catch {
      throw new Error('image provider returned non-JSON');
    }
    const first = parsed?.data?.[0] ?? parsed?.images?.[0] ?? null;
    if (first) {
      if (typeof first.b64_json === 'string' && first.b64_json) {
        return fromBase64(first.b64_json, first.mime_type ?? first.mime);
      }
      if (typeof first.url === 'string' && first.url) return download(first.url);
    }
    const block = findGeminiImageBlock(parsed);
    if (block) {
      if (typeof block.data === 'string' && block.data) {
        return fromBase64(block.data, block.mime_type ?? block.mimeType);
      }
      if (typeof block.url === 'string' && block.url) return download(block.url);
    }
    throw new Error('image provider returned no image data');
  }

  function findGeminiImageBlock(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (!Array.isArray(node)) {
      const inline = node.inline_data ?? node.inlineData;
      if (inline?.data) {
        return { data: inline.data, mime_type: inline.mime_type ?? inline.mimeType };
      }
      if ((node.type === 'image' || node.type === 'output_image')
        && (node.data || node.url)) return node;
    }
    const children = Array.isArray(node)
      ? node
      : [node.outputs, node.output, node.steps, node.content, node.candidates, node.parts]
        .filter(Boolean);
    for (const child of children) {
      const hit = findGeminiImageBlock(child, depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  async function postJson(path, body, headers = bearerHeaders) {
    const res = await fetchImpl(`${baseURL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ ...body, ...extraBody }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return readImage(res);
  }

  const adapters = {
    async 'openai-images'(prompt, wantSize, references) {
      if (references.length > 0) {
        // Reference-guided generation: multipart edits.
        const form = new FormData();
        form.append('model', model);
        form.append('prompt', prompt);
        form.append('size', wantSize);
        form.append('n', '1');
        references.forEach((ref, i) => {
          const ext = (ref.mime ?? 'image/png').split('/')[1]?.replace('jpeg', 'jpg') || 'png';
          form.append('image[]', new Blob([ref.data], { type: ref.mime ?? 'image/png' }),
            `reference-${i}.${ext}`);
        });
        for (const [key, value] of Object.entries(extraBody)) {
          form.append(key, typeof value === 'string' ? value : JSON.stringify(value));
        }
        const res = await fetchImpl(`${baseURL}/images/edits`, {
          method: 'POST',
          headers: bearerHeaders,
          body: form,
          signal: AbortSignal.timeout(timeoutMs),
        });
        return readImage(res);
      }
      return postJson('/images/generations', { model, prompt, size: wantSize, n: 1 });
    },

    async 'generations-image'(prompt, wantSize, references) {
      return postJson('/images/generations', {
        model,
        prompt,
        size: wantSize,
        n: 1,
        ...(references.length ? { image: references.map(dataUrlOf) } : {}),
      });
    },

    async siliconflow(prompt, wantSize, references) {
      return postJson('/images/generations', {
        model,
        prompt,
        image_size: wantSize,
        batch_size: 1,
        ...(references.length
          ? { images: references.map((ref) => ({ url: dataUrlOf(ref) })) }
          : {}),
      });
    },

    async gemini(prompt, wantSize, references) {
      return postJson('/interactions', {
        model,
        input: [
          { type: 'text', text: prompt },
          ...references.map((ref) => ({
            type: 'image',
            data: Buffer.from(ref.data).toString('base64'),
            mime_type: ref.mime ?? 'image/png',
          })),
        ],
        response_format: { type: 'image', aspect_ratio: aspectRatioOf(wantSize) },
      }, apiKey ? { 'x-goog-api-key': apiKey } : {});
    },
  };

  return {
    provider: rawInput,
    derived,
    model,
    capabilities,
    supportsReferences: capabilities.supportsReferences,
    async generate(prompt, options = {}) {
      const wantSize = options.size ?? size;
      const references = (options.references ?? [])
        .filter((r) => r?.data?.length)
        .slice(0, capabilities.supportsReferences ? capabilities.maxReferences : 0);
      try {
        return await adapters[raw](prompt, wantSize, references);
      } catch (err) {
        if (references.length === 0 || !REFERENCE_REJECTED.has(err?.status)) throw err;
        // The provider would not take references: a text-only image
        // (appearance anchored in the prompt) beats none. Logged so
        // a silently degraded setup is visible in server output.
        log(`[image] ${raw}/${model} rejected ${references.length} reference image(s) `
          + `(HTTP ${err.status}); retrying text-only`);
        try {
          return await adapters[raw](prompt, wantSize, []);
        } catch (retryErr) {
          retryErr.referencesFallbackAttempted = true;
          throw retryErr;
        }
      }
    },
  };
}
