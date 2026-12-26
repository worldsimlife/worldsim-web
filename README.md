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

一个 pack 就是一个世界：角色档案、区域、世界设定、主题与素材、接待配置（迎宾员、职业模板、开场）。复制 `packs/westworld` 改内容，或用 `tools/pack-import` 从上游 [WorldSim](https://github.com/worldsimlife/worldsim) 的世界目录导入生成。界面骨架只读 pack 配置，换世界不用改代码。

## 在 Muse 里建空间

这个仓库也可以作为 Muse 空间的源码：引擎与界面直接复用，服务端 actions 契约（`packages/server/src/ui-actions.js`）就是空间 actions 的形状，存储换成空间数据库、模型调用换成空间 inference 即可。把下面这句发给你的 Muse，就能用这个仓库建出西部世界（或换成 malena 建西西里的美丽传说）空间：

> 用 https://github.com/worldsimlife/worldsim-web 创建西部世界空间（启用 westworld 世界）：引擎、界面与素材复用仓库的，存储换空间数据库、模型调用换空间 inference。

## 测试

```sh
npm test        # 引擎与 LLM 适配单测
npm run smoke   # 全管线冒烟（mock 模型）
```

## 许可

MIT。西部世界 pack 的角色与设定源自上游 WorldSim 项目（MIT，Copyright © 2026 WorldSim.Life）。
