# worldsim

[English](README.en.md) | [简体中文](README.md)

**Step into a living world.** worldsim turns a fictional world into playable interactive narrative in your browser: you enter as a guest, the story unfolds scene by scene, and the people in it have their own desires, fears and daily routines.

- **A living world** — everyone has a life of their own: they act from their own temperament, keep their own schedules and worries. What you say is one line spoken inside the world; they may heed it, ignore it, misread it, or answer back. Where you are not looking, the story keeps moving.
- **The reception is the start of the story** — your host sounds out how far you want this journey to take you; hat, identity and outfit settle in conversation. In some worlds, the encounter itself is the opening.
- **Choices leave consequences** — every scene truly changes the world: relationships, attitudes, shared memories, promises, belongings and outfits carry across days and scenes.
- **Chronicle and forks** — the scenes together form a chronicle, chaptered by day and fully searchable, readable like a novel from the beginning; from any scene you can fork a new journey, leaving the original untouched.
- **Chat anytime — and what you say there counts** — beyond the main story, pull anyone close for a longer conversation whenever you like. Chat pauses world time, so it never costs you the plot, and it is the place to finish what the main story left unsaid; promises made in private, impressions left, relationships shifted all carry back into the main narrative, and what you lived through together, she remembers. The main story carries the plot, chat carries the conversation — switch rhythms freely; it is always the same person, the same world.
- **Stills, album and light** — keep a still of a scene you love at the foot of its text, gathered into an album; the interface light follows place and in-world time — a platform at dawn, a piazza at dusk, a saloon deep at night.

Three worlds ship with the repo: *Westworld*, *Malèna* and *Record of Lodoss War*. A world is a pack; swap the pack, swap the world. You can also turn your own story — or your SillyTavern character cards and lorebooks — into a world you can walk into.

## The three bundled worlds

- **Westworld** (default): Delos's theme park. Angela receives you in the pure-white welcome hall, helps you choose hat, clothes and weapons, and sees you aboard train No. 39 into Sweetwater. The townspeople each have their desires, fears and loops — white hat or black? Gunslinger or gentleman?
- **Malèna**: Castelcuto, a Sicilian town in 1941. You have just arrived in the piazza; every day Malèna crosses under the whole town's gaze, while desire, jealousy and gossip ferment among radio broadcasts, rationing and church bells.
- **Record of Lodoss War**: the accursed island, battlefield of the gods. You arrive by ship at the harbor; squire Parn is the first to notice a stranger, while Deedlit the high elf gazes at the sea nearby — the party waits at the tavern table for one more companion.

## Samples

Screenshots from actual play. Record of Lodoss War was created fresh with the one-line instruction "用 https://github.com/xinghui-muse/worldsim 创建罗德岛战记世界" and later folded into the repo.

**Threshold** — each world's first sight: Westworld's pure-white welcome hall, where she remembers you; Sicily's piazza in 1941, where she crosses under the town's gaze.

<p>
  <img src="docs/screenshots/westworld-threshold.jpg" width="32%" alt="Westworld threshold: Angela turning in the pure-white hall" />
  <img src="docs/screenshots/malena-threshold.jpg" width="32%" alt="Malèna threshold: Malèna by the green door" />
</p>

**Reception** — Angela sounds out how far you hope this journey will take you, and hat, identity and outfit settle in conversation; Malèna is quiet and reserved — you stand in her way to the market, and all she says is "…Can I help you?"

<p>
  <img src="docs/screenshots/westworld-reception.jpg" width="32%" alt="Westworld reception: Angela speaks in the welcome hall" />
  <img src="docs/screenshots/malena-reception.jpg" width="32%" alt="Malèna reception: she stops in the piazza, not looking at you" />
</p>

**Chat with a character** — pull her close; replies arrive sentence by sentence, her expression shifting with each line. World time pauses while you chat, so it never costs you the story — but what you say there carries back into the main narrative.

<p>
  <img src="docs/screenshots/westworld-chat-angela.jpg" width="32%" alt="Chatting close-up with Angela" />
  <img src="docs/screenshots/westworld-chat-dolores.jpg" width="32%" alt="Chatting with Dolores" />
</p>
<p>
  <img src="docs/screenshots/westworld-chat-clementine.jpg" width="32%" alt="Chatting with Clementine" />
  <img src="docs/screenshots/westworld-chat-maeve.jpg" width="32%" alt="Chatting with Maeve" />
</p>
<p>
  <img src="docs/screenshots/malena-chat.jpg" width="32%" alt="Chatting with Malèna" />
  <img src="docs/screenshots/westworld-chat-teddy.jpg" width="32%" alt="Chatting with Teddy" />
</p>

**World drawer** — relationships, conflicts, chronicle and journeys, open anytime: how each person feels about you, what remains unsettled, what you have lived through together; any scene in the chronicle can fork into a new journey.

<p>
  <img src="docs/screenshots/westworld-relationship.jpg" width="32%" alt="Relationships: Angela's affinity and unfinished business" />
  <img src="docs/screenshots/westworld-chronicle-fork.jpg" width="32%" alt="Chronicle: forking a new journey from this scene" />
</p>

**Stills and album** — keep a still of a scene you love, gathered into the album alongside character portraits and places you have been.

<p>
  <img src="docs/screenshots/westworld-still.jpg" width="32%" alt="A still at the foot of the scene: Angela turning on the platform" />
  <img src="docs/screenshots/westworld-album.jpg" width="32%" alt="Album tab: stills, baseline portraits and preset images" />
</p>

**A world of your own** — below is *Record of Lodoss War*, created fresh with the one-line instruction "用 https://github.com/xinghui-muse/worldsim 创建罗德岛战记世界" (create a Record of Lodoss War world with https://github.com/xinghui-muse/worldsim): a dusk harbor for its threshold, the party around a tavern table, a still generated at the end of the narration. Same engine, a different pack, another world.

<p>
  <img src="docs/screenshots/lodoss-threshold.jpg" width="32%" alt="Lodoss threshold: Deedlit and Parn at the dusk harbor, looking toward the cursed island" />
  <img src="docs/screenshots/lodoss-tavern.jpg" width="32%" alt="Lodoss main story: the adventurers' tavern table, narration with a still" />
</p>

## Quick start

You need Node ≥ 22 and an LLM API key (any OpenAI-compatible endpoint, or Anthropic). Build the frontend once on first run:

```sh
# DeepSeek as an example (OpenAI-compatible)
LLM_PROVIDER=openai-compatible \
LLM_BASE_URL=https://api.deepseek.com/v1 \
LLM_MODEL=deepseek-chat \
LLM_API_KEY=<your key> \
WORLDSIM_LANGUAGE=en \
npm run build-web   # first run: install frontend deps and build
npm start
# open http://localhost:8787
```

Switch worlds with `WORLDSIM_PACK=malena npm start` (default `westworld`).

Language: the interface and the model's narration and dialogue follow the configured language — `WORLDSIM_LANGUAGE=en npm start` gives you an English interface and English narration (a pack may also declare `language` in `pack.json`; the environment variable wins). Archives, setting and theme copy are the world author's content and stay in the author's language: the model reads the original and answers in your configured language. The two bundled worlds are authored in Chinese, so with `en` you play them with English interface and narration over Chinese source material; write your own pack in whatever language you like.

If your API also supports image generation, add one line — `IMAGE_MODEL=<image model name>` — and scene stills and character portraits switch on automatically. If it doesn't (DeepSeek, for instance), add nothing. A separate image API is covered under Advanced settings.

No key yet? You can still look around the interface (mock model, placeholder narration, pipeline check only):

```sh
LLM_PROVIDER=mock npm start
```

Configuration can also live in `.env` (see `.env.example`). Your journeys are stored locally in a single SQLite file under `data/`.

## LLM configuration

| Variable | Meaning |
|---|---|
| `LLM_PROVIDER` | `openai-compatible` (default) / `anthropic` / `mock` |
| `LLM_BASE_URL` | Endpoint; defaults to each provider's official one |
| `LLM_MODEL` | Model name |
| `LLM_API_KEY` | Your key; stays in your local environment |
| `LLM_TIMEOUT_MS` | Optional, default 120000 |
| `LLM_MAX_TOKENS` | Optional (Anthropic), default 8192 |
| `WORLDSIM_LANGUAGE` | Interface and generation language, e.g. `en`; defaults to the pack's declared language, then `zh-CN` |

## Advanced settings

### A separate image API

One configuration is enough by default: if your narration LLM speaks the OpenAI-compatible protocol and you set `IMAGE_MODEL`, image generation uses the same endpoint and key. Without `IMAGE_MODEL`, or when the narration API has no image endpoint (DeepSeek, Anthropic), image generation stays off and the interface stays clean. `IMAGE_PROVIDER=none` forces it off.

The extended settings below are only for running narration and images on two different APIs. `IMAGE_BASE_URL` / `IMAGE_API_KEY` inherit the narration endpoint and key by default; fill in the image provider's own when they differ:

| `IMAGE_PROVIDER` | Services | `IMAGE_BASE_URL` | Example models |
|---|---|---|---|
| `openai-images` | OpenAI and compatible Images APIs | default `https://api.openai.com/v1` | `gpt-image-2.6-flare` |
| `generations-image` | Volcengine Ark Seedream, Alibaba Bailian Qwen | Ark `https://ark.cn-beijing.volces.com/api/v3`; Bailian `https://dashscope.aliyuncs.com/compatible-mode/v1` | `doubao-seedream-4-0-250828` / `qwen-image-edit-plus` |
| `siliconflow` | SiliconFlow | default `https://api.siliconflow.cn/v1` | `Qwen/Qwen-Image-Edit` |
| `gemini` | Google Gemini | default `https://generativelanguage.googleapis.com/v1beta` | `gemini-3-pro-image-preview` |
| `mock` / `none` | `mock` returns placeholder images for smoke tests; `none` forces off | — | — |

Other variables: `IMAGE_MODEL` (required when `IMAGE_PROVIDER` is set explicitly; check each provider's current docs for model names), `IMAGE_API_KEY`, `IMAGE_SIZE` (default `1024x1536`), `IMAGE_MAX_REFERENCES`, `IMAGE_EXTRA_BODY` (a JSON object merged into every request body, e.g. `{"watermark":false}` to disable Ark's watermark), `IMAGE_TIMEOUT_MS` (default 180000).

### Exposing it to the public internet

Single-user, no accounts; local use is the default recommendation. **Before exposing the service publicly, set an access token** — anyone who can reach it can read your journeys and spend your LLM key:

```sh
WORLDSIM_ACCESS_TOKEN=<your token> npm start
# open http://<host>:8787/?token=<same string> once in your browser
```

## Make your own world

A world is a pack: characters, regions, setting, theme and assets all live inside it, and swapping packs swaps worlds. Copy `packs/westworld` and reshape it into your story, or bring over your SillyTavern character cards and lorebooks — the full guide is [docs/CREATING-A-WORLD.md](docs/CREATING-A-WORLD.md), including a migration mapping and a conversion prompt template to hand to an AI.

## Build it as a Muse space

You can also build this repo into a Muse space. Send your Muse this one line to build the Westworld space from this repo (or swap in malena for the Malèna space):

```text
Build a Westworld space from https://github.com/xinghui-muse/worldsim (enable the westworld world): reuse the repo's engine, interface and assets, with storage on the space database and model calls on space inference.
```

To make your own world, send your Muse this line instead — it will ask what world you want, then write it as a world pack following the creation guide and build it into a space:

```text
Build a new-world space from https://github.com/xinghui-muse/worldsim: first ask me what world I want, then write it as a world pack following docs/CREATING-A-WORLD.md in the repo; reuse the repo's engine, interface and assets, with storage on the space database and model calls on space inference. Also ask me: do I want you in this world with me?
```

That last sentence is optional: if you say yes, your Muse writes herself in as a character who travels with you — her archive written by her, confirmed by you, simply one more non-looping character in the pack. No extra mechanism needed. If you already have a muse-talk companion space, her character pack can be used directly: archive and ten expressions ready-made, only her entry into this world left to write.

## Design & architecture

For anyone building on top of it:

- **The core is platform-independent.** This repo is the single source of truth and runs standalone with `npm start` + SQLite. A Muse space is just one deployment target; storage, model calls, credentials and scheduling are the four seams adapted on the platform side, and that adapter layer stays out of the repo. Porting to another agent platform means adding one adapter, not touching the core.
- **Worlds live in packs.** Character archives are complete settings, split into a public layer and an engine layer — what the character knows goes public, what only the author knows stays in the engine. At runtime the server reads three files and assembles them in memory: `pack.json` (author-level config), `theme.json` (theme and copy) and `seed.json` (the packed archives), so every fact has exactly one source. The engine only reads pack config; differences between worlds are expressed in config, not code.
- **Characters act on their own.** Archives describe desires, fears and lines they won't cross — not reaction tables. Adjudication is sparse, hard constraints live in code gates, and prompt rules stay few and positive. A character's tier decides what they can know, and yesterday's memories survive only as residue fragments, each tier touching just its own layer.
- **Chat and main story share one ledger.** Chat pauses world time, but promises, impressions and relationship changes are written to the same state, so they still count when you return to the story. In-journey replies first answer naturally from a lean core; when a line turns on a specific old matter, promise or archive detail, she retrieves her own ledgers by index and adds a supplement — like a person catching the thread, then remembering.
- **Layout.** `packages/engine` is the narrative engine, `packages/llm` adapts model and image providers, `packages/server` is the local service and storage, `packages/web` is the interface; `packs/` holds the worlds and `tools/` the pack importer and friends.

## License

MIT. The Westworld pack's characters and setting derive from the upstream WorldSim project (MIT, Copyright © 2026 WorldSim.Life).
