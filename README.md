# worldsim-web

**WorldSim 的网页运行时**：把虚构世界做成可以走进去的互动叙事。服务端运行叙事引擎与状态存储，浏览器里打开就能玩——故事一幕幕推进，状态全部落账：承诺、物品、装扮、关系、冲突跨天跨幕持续生效。

引擎与题材解耦：每个世界是一个可替换的 **world pack**，角色档案、区域、世界设定、主题与素材、接待配置都装在 pack 里。换一个 pack 就是换一个世界，引擎与界面骨架不变。仓库自带《西部世界》（westworld，默认）与《西西里的美丽传说》（malena）两个 pack。

## 体验

- **活的世界**：角色有自己的欲望、恐惧、底线与作息，按档案自主行动，在压力下做出取舍。你的话是世界内的言语，他们可以听从、忽略、误解或回敬。世界也有自己的时钟：到了时段与地点，该发生的事自己发生；你没看着的地方，故事也在走。你也可以「先不介入」，让他们自己往下走。
- **行动与聊天，两条进入世界的路**：在舞台上**行动**——输入你想做的事、想说的话，或从建议行动里挑一条，每一幕都真实推进剧情、改变世界。在主线之外，也可以只是**和角色聊聊**：角色在你身边时，当面逐句交谈、表情随每句话变化；已经认识的角色不在身边，也能远程私聊，各在各处说说话。聊天时世界时间停住，但你们之间发生的一切会落进同一本账。聊里许下的承诺、留下的印象与记忆会回到主线；主线里发生的事，也会成为下次聊天时角色记得的经历、对你新的态度。
- **选择留下后果**：关系、态度、印象、共同记忆、承诺、物品与装扮全部落账，跨天跨幕持续生效。伤害过的人会记得，许下的承诺会被记得；代价不可逆——失去的信任、易主的物品不会凭空回来。变更由代码闸门核对，要在叙事里有据可查。
- **世界状态看得见**：随时打开世界抽屉——关系里能看到好感、态度、印象、未了的事与一起经历的；冲突里能看到每条线的梗概、牵涉的人和最近一次浮到面前；还有编年史。世界的流动都在明面上。
- **你的故事会留下来**：每一幕都留快照，连起来就是这部编年史——按天成章、全文可搜，像小说一样从头读到尾。读到任何一幕，都能从那里分叉出一条新旅程，原旅程保留，两条线各自生长。
- **界面随场景**：主题、光线、场景背景与角色表情由 pack 配置按地点与世界内时间切换；同一个引擎，换一个 pack 就是换一个世界。

## 仓库自带的世界

- **《西部世界》（westworld，默认）**：Delos 的主题乐园。Angela 在纯白的迎宾大厅接待你，陪你挑选帽子、衣饰与武器，再登上 39 号列车走进甜水镇。镇上的人各有欲望、恐惧与循环——白帽，还是黑帽？枪手，还是绅士？
- **《西西里的美丽传说》（malena）**：1941 年的西西里小镇 Castelcuto。你初到广场，Malèna 每天从全镇的目光中穿过；欲望、嫉妒与流言在广播、配给与教堂的钟声里发酵。

## 样例

以下截屏来自两个自带世界的实际游玩。

**门槛**——每个世界的第一眼。界面主题、主视觉与文案全部由 pack 配置：西部世界是纯白迎宾大厅，她记得你；西西里是 1941 年的广场，她正穿过全镇的目光。

<p>
  <img src="docs/screenshots/westworld-threshold.jpg" width="32%" alt="西部世界门槛：安吉拉在纯白大厅回头" />
  <img src="docs/screenshots/malena-threshold.jpg" width="32%" alt="西西里的美丽传说门槛：玛莲娜倚在绿门边" />
</p>

**接待即剧情**——进入世界不是填表。Angela 探看你希望这次行程把你带到多远，帽子、身份、装扮在交谈中定下来；玛莲娜不会迎接陌生人，你挡在她去市场的路上，她只说「……有事吗。」接待的形态由角色档案决定，不套模板。

<p>
  <img src="docs/screenshots/westworld-reception.jpg" width="32%" alt="西部世界接待：安吉拉在迎宾大厅开口" />
  <img src="docs/screenshots/malena-reception.jpg" width="32%" alt="西西里接待：广场上她停下脚步，没有看你" />
</p>

**和角色聊聊**——主线之外，近距离交谈：逐句回复、表情随每句话变化，气泡玻璃随画面明暗切换。聊里许下的承诺、留下的印象与记忆，和主线共用同一本账；不在身边时是远程私聊，她只知道你告诉她的事。

<p>
  <img src="docs/screenshots/westworld-chat-angela.jpg" width="32%" alt="与 Angela 近景聊天" />
  <img src="docs/screenshots/westworld-chat-dolores.jpg" width="32%" alt="与 Dolores 聊天" />
</p>
<p>
  <img src="docs/screenshots/westworld-chat-clementine.jpg" width="32%" alt="与 Clementine 聊天" />
  <img src="docs/screenshots/westworld-chat-maeve.jpg" width="32%" alt="与 Maeve 聊天" />
</p>
<p>
  <img src="docs/screenshots/malena-chat.jpg" width="32%" alt="与玛莲娜聊天" />
  <img src="docs/screenshots/westworld-chat-teddy.jpg" width="32%" alt="与 Teddy 聊天" />
</p>

**世界抽屉**——关系、冲突、编年史、旅程都在明面上。关系页看好感、态度、觉醒档位与偏离、未了的事和一起经历的，不在身边的人也能从这里远程私聊；编年史按天成章、全文可搜，读到任何一幕都能从那里分叉出一条新旅程，原旅程保留不动。

<p>
  <img src="docs/screenshots/westworld-relationship.jpg" width="32%" alt="关系页：Angela 的好感、档位与未了的事" />
  <img src="docs/screenshots/westworld-chronicle-fork.jpg" width="32%" alt="编年史：从这一幕分叉出新旅程" />
</p>

**剧照与相册**——读完一幕，文末一行小字问你要不要为这一幕留一张剧照；点击才生成，不打断阅读，多个占位可以同时生成、各落各幕。生成的图收进世界抽屉的相册：剧照、角色基准图、到过见过才露面的预设图三组，点击任意一张全屏看原图。仓库版生图会把在场角色的设定图作为参考图喂给模型锚定脸与衣着；Muse 空间版的生图工具没有参考图入口，靠档案外貌逐项写进描述锚定，贴合度以实机为准。

<p>
  <img src="docs/screenshots/westworld-still.jpg" width="32%" alt="剧情文末的剧照：Angela 在站台回头" />
  <img src="docs/screenshots/westworld-album.jpg" width="32%" alt="相册页签：剧照、基准图与预设图" />
</p>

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

你配的 API 若同时支持生图，加一行 `IMAGE_MODEL=<生图模型名>`，剧照与角色基准图就自动可用（同端点同 key，不用第二套配置）；不支持生图（如 DeepSeek）什么都不用加，界面不出现生成占位。另配一家生图 API 是高级设置，见后文。

切换世界：`WORLDSIM_PACK=malena npm start`（默认 `westworld`）。

无 key 冒烟（mock 模型，确定性假叙事，只验管线）：

```sh
LLM_PROVIDER=mock 
npm start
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

## 角色聊天与基准图

见过面的角色都能聊——顶栏按当前场景在场者匹配，关系页点谁聊谁（不在身边是远程私聊）；好感不设门槛，敌对角色的态度由她自己演。pack 在 `chat.characters` 里给少数角色配预设表情套，其余角色用默认排版层（时段氛围 + 名字大字）；`chat.exclude` 名单里的人（如未成年角色）任何入口都不能聊。

可选配文生图：无预设形象的角色聊天时，默认层上有低调的生成占位，点了才按其档案外貌生成一张基准图覆盖默认层，缓存在该旅程里（分叉随行），失败占位留着可再点。未配置文生图则没有占位，一直用默认层。

生图默认跟随叙事 LLM 的配置：API 支持生图时加一行 `IMAGE_MODEL` 即可，不支持就自动关闭、不出现占位。另配一家生图 API 的协议与变量见「高级设置」。

## 剧照与相册

生图可用时，主叙事里切换场景的新幕与最新幕文末有低调占位「为这一幕留一张剧照」，点了原地生成、原地显示，之后翻到这一幕直接看图；同一场景的中间幕不放占位，编年史不放剧照。生成时把该幕场景、时段与 pack 风格组进提示词，在场人物逐人锚定：档案「外貌」段全文（脸型、发型发色、衣着的颜色/领型/露背款式/材质）加「整体形象」段里的衣着句，逐项照设定画、不改色换款；画面只出现列出的人物、不加路人，玩家不露脸。provider 支持参考图时还会带上角色设定图与场景预设图保持一致（角色优先，超上限先截场景图）；`chat.exclude` 名单里的人不进画面描述。已生成的剧照可重新生成，新图替换显示、旧图留在相册。

世界抽屉的「相册」收预设图（到过的场景、见过角色的设定图才出现）、基准图与全部剧照，按旅程归属、分叉随行。除预设图外都可删除：删当前剧照该幕回到占位，删基准图下次开聊回到占位。生图不可用时没有占位与入口，已生成的图照常在相册与幕上显示。

## 高级设置

### 另配生图 API

默认一套配置就够：叙事 LLM 是 OpenAI 兼容协议、且你加了 `IMAGE_MODEL`（生图模型名与叙事模型不同，这是唯一要多写的一行），生图就用同一端点、同一 key 按 OpenAI Images 协议走，参考图照常带。没加 `IMAGE_MODEL`、或叙事 API 本身没有生图接口（DeepSeek、Anthropic），生图静默关闭：不报错、不出现占位。`IMAGE_PROVIDER=none` 可强制关闭。

只有叙事与生图要用两家 API 时才需要下面的扩展配置。`IMAGE_PROVIDER` 按协议选适配器；`IMAGE_BASE_URL` / `IMAGE_API_KEY` 缺省继承叙事 LLM 的端点与 key（同一家账号时不用重复填），另配一家时填它自己的：

| `IMAGE_PROVIDER` | 协议 | `IMAGE_BASE_URL` | 参考图 | 示例模型 |
|---|---|---|---|---|
| `openai-images`（别名 `openai` / `openai-compatible`，旧配置不用改） | OpenAI Images：无参考图走 `/images/generations`，带参考图走 `/images/edits` multipart | 缺省 `https://api.openai.com/v1` | 最多 4 张 | `gpt-image-2.6-flare` |
| `generations-image` | `/images/generations` JSON，参考图放 `image: [dataURL, …]`（火山方舟 Seedream、阿里百炼千问兼容模式） | 无官方缺省：方舟 `https://ark.cn-beijing.volces.com/api/v3`；百炼 `https://dashscope.aliyuncs.com/compatible-mode/v1`（叙事 LLM 同为 OpenAI 兼容端点时可继承 `LLM_BASE_URL` 不填） | 默认最多 3 张（千问编辑模型上限低；Seedream 可用 `IMAGE_MAX_REFERENCES` 调高） | `doubao-seedream-4-0-250828` / `qwen-image-edit-plus` |
| `siliconflow` | 硅基流动 `/images/generations`，参考图 `images: [{url}]`、尺寸字段 `image_size` | 缺省 `https://api.siliconflow.cn/v1` | 默认最多 1 张 | `Qwen/Qwen-Image-Edit` |
| `gemini` | Gemini Interactions API `/interactions`，`x-goog-api-key` 头，文图块输入，尺寸换算成 `aspect_ratio` | 缺省 `https://generativelanguage.googleapis.com/v1beta` | 最多 4 张 | `gemini-3-pro-image-preview` |
| `mock` / `none` | mock 出 1×1 占位图供冒烟；`none` 强制关闭（不设则按叙事配置推导，见上） | — | — | — |

其余变量：`IMAGE_MODEL`（显式配 `IMAGE_PROVIDER` 时必填，示例模型以各家现行文档为准；注意带参考图时模型本身要支持图片编辑）、`IMAGE_API_KEY`、`IMAGE_SIZE`（默认 `1024x1536` 竖幅基准图，剧照自动用横幅）、`IMAGE_MAX_REFERENCES`（覆盖协议默认参考图上限）、`IMAGE_EXTRA_BODY`（JSON 对象，合并进每次请求体，逃生舱：如方舟关水印 `{"watermark":false}`——Seedream 默认带水印、百炼千问默认不带、Gemini 有不可见 SynthID 水印关不掉、OpenAI 无可见水印）、`IMAGE_TIMEOUT_MS`（默认 180000）。

参考图按「在场角色设定图优先、场景图最后」的顺序截断到上限；provider 以 400/404/405/422 拒绝参考图时自动回落纯文本 prompt 重试一次并在服务端日志留一行，鉴权/限流/5xx 等错误直接失败不掩盖。

**未实测说明**：以上真实 provider 的请求形状按各家公开文档实现，仓库内只有假 fetch 单测覆盖（请求形状、响应解析、截断、回落分类），构建环境没有各家 key，未做真实调用验证；字段级细节（尤其 Gemini Interactions 与硅基流动的参考图字段）以你带 key 实测为准，偏差可用 `IMAGE_EXTRA_BODY` 先行绕过。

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
  web/      React 界面：门槛、接待、舞台、世界抽屉、角色聊天
packs/
  westworld/  西部世界：角色与区域档案、主题、素材、职业模板
  malena/     西西里的美丽传说
tools/
  pack-import/  从上游 WorldSim 世界目录导入生成 pack
```

引擎的设计要点：公开层与引擎层档案分区（角色只知道自己认知上限以内的事）、单 prompt 稀疏裁定（只有真正改变局势的角色才裁定）、停链等待（NPC 提问就停下来等玩家）、硬约束交代码闸门（物品原名、承诺落账、升档门槛），规则少而正向，文风靠示例。

## 做自己的世界

一个 pack 就是一个世界：角色档案、区域、世界设定、主题与素材、接待配置（迎宾员、职业模板、开场）。复制 `packs/westworld` 改内容，或用 `tools/pack-import` 从上游 [WorldSim](https://github.com/worldsimlife/worldsim) 的世界目录导入生成。界面骨架只读 pack 配置，换世界不用改代码。配置单一源头：接待/聊天/引擎法则改 `pack.json`、主题文案改 `theme.json`，改完即生效；`seed.json` 只有导入器打包的档案节，改档案源文件才重跑导入。完整指南见 [docs/CREATING-A-WORLD.md](docs/CREATING-A-WORLD.md)（含从 SillyTavern 角色卡与世界书迁移的对照表）。

## 在 Muse 里建空间

这个仓库也可以作为 Muse 空间的源码：引擎与界面直接复用，服务端 actions 契约（`packages/server/src/ui-actions.js`）就是空间 actions 的形状，存储换成空间数据库、模型调用换成空间 inference 即可。把下面这句发给你的 Muse，就能用这个仓库建出西部世界（或换成 malena 建西西里的美丽传说）空间：

```text
用 https://github.com/worldsimlife/worldsim-web 创建西部世界空间（启用 westworld 世界）：引擎、界面与素材复用仓库的，存储换空间数据库、模型调用换空间 inference。
```

## 测试

```sh
npm test        # 引擎、LLM 适配与服务端 pack 组装单测
npm run smoke   # 全管线冒烟（mock 模型）
```

## 许可

MIT。西部世界 pack 的角色与设定源自上游 WorldSim 项目（MIT，Copyright © 2026 WorldSim.Life）。
