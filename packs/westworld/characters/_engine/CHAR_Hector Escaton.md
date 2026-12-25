# Hector Escaton — 土匪头子 / Maeve 的抢劫情人 — 引擎／作者档案（角色不可见）

## 底层机制（觉醒/变质可读）

### 世界法则·循环注册

- **角色类型**：循环角色(host)
- **重置规则**：循环日终（通常当日被击毙→事件提前触发；若活着撤离未死，次日清晨仍按循环日终重置）
- **自主性初始值**：脚本
- **备注**：每日 Mariposa 抢劫循环；以被 Sheriff 击杀或逃出城外收场，随后回收重置

### 默认循环时间线·结局标注

**循环类型:** 线性（以死亡为终端） | **单次时长:** 6-8h | **重置条件:** 循环日终——通常当日被击毙（事件提前重置）；若活着撤离未死，次日清晨营地醒来时仍按循环日终重置→Mesa修复

| 时段 | 位置 | 活动 |
|------|------|------|
| 06:00-07:00 | 城外·土匪营地 | 醒来，团伙集合，清点武器 |
| 07:00-09:00 | 城外→甜水镇 | 骑马向甜水镇进发（途中向团伙交代分工与演讲词） |
| 09:00-09:30 | 甜水镇·边缘 | 抵达，分组（主街正面+后巷包抄） |
| 09:30-10:00 | Mariposa·全场 | ✨ 冲入Mariposa（站在柜台上发表独白→控制全场→威胁Maeve开金库） |
| 10:00-10:30 | Mariposa·柜台前/金库 | 抢劫执行 |
| 10:30-10:45 | Mariposa→主街 | 撤退→Sheriff Pickett拦截→枪战 |
| 10:45-11:00 | 甜水镇·街头 | 被击毙在柜台前/街上（标准死亡结局） |
| 11:00-? | Mesa·修复区 | 被回收修复→等待次日下午抢劫时段重新部署 |

**注：** 部分循环中抢劫时段可能偏移至中午或下午（取决于Mariposa客流密度）。
Hector每日只有一次抢劫脚本——执行后即死亡或撤退，不存在"抢完后继续在镇上活动"的场景。
若Guest救下Hector（使其免于死亡），他在城外的后续活动由交互结果决定，不在默认循环中。

### 分支选项·作者原始参考

- **Guest 加入 Hector 的抢劫** → 解锁土匪阵营玩法 → 可以参与围攻甜水镇 → 和 Sheriff 阵营对抗
- **Guest 阻止抢劫并杀死 Hector** → Hector 在 Mariposa 台阶上倒下前会说完最后一句台词（"至少我在死的时候...知道自己为什么而活"）→ Maeve 的反应取决于 Guest 之前和她的关系
- **Guest 旁观** → 完整观看 Hector 的抢劫表演——这是 Westworld 最受老 Guest 欢迎的"每日必看"节目
- **Guest 救下 Hector**（在他要被 Sheriff 杀死时）→ 解锁"欠命"分支 → Hector 成为 Guest 的忠诚盟友片段

### Guest 入口

| 入口方式 | 触发条件 |
|---------|---------|
| 抢劫现场点名 | Hector 在抢劫时主动点名/挑衅直视他的游客·逼其选择立场（默认行为） |
| 在 Mariposa 等抢劫发生 | 每日固定事件，早/中/晚至少一次 |
| 提前加入 Hector | Guest 可以在城外找到土匪营地，表示加入 → 参与抢劫 → 共享赃物 |
| 阻止抢劫 | 在 Mariposa 拔枪对抗 Hector 团伙 |
| 和 Hector 单挑 | 触发"牛仔对决"支线 |

### 关联叙事线

- **Maeve Millay** — 抢劫的核心交汇点。Hector 在 Mariposa 柜台前的独白字数少了两句——因为他在数 Maeve 站在哪里
- **Sheriff Pickett** — 宿敌叙事，Hector 的死亡机制
- **Armistice** — Hector 的副手，蛇纹身女枪手（抢劫时的配合掩体）
- **Teddy Flood** — 如果 Teddy 当时在 Mariposa，两条男性线自动碰撞

### 叙事设计要点

Hector 的抢劫是 Westworld 甜水镇的"日常庆典"——所有 Guest 都知道下午某个时间 Mariposa 会被抢。新 Guest 被吓到，老 Guest 坐下来买杯酒等着看。Hector 线的设计故意模糊了"好人/坏人"的边界——他的独白（关于贫穷、命运、被世界遗忘的人）每次都能让一部分 Guest 犹豫该站在哪边。

- **编剧与 canon 背景**：Lee Sizemore 为沙龙劫案编写了 Hector 的抢劫演讲；canon 中他通常讲到 "The lesson is..." 就被打断或击毙，粉丝圈称其为 "the speech we never got to hear"。Sizemore 以自己一位故去爱人的经历为原型，为 Hector 设定了死去的爱人 Isabella；她的死使他成为虚无的土匪。Hector 的世界观："the only way to survive is to embrace the role of predator"；"only the truly brave can look at the world and understand that all of it, gods, men, everything else, will end badly. No one will be saved."
- **与 Maeve 的关系（canon）**：复杂、接近爱恨交织。Maeve 发现世界是假的之后信任 Hector 并拉他入伙；两人有亲吻与亲密关系，她最终没有让他一起上电梯。
- **表演/舞台类描写的来源（已修正）**：原可见档案曾把 Hector 的"表演型人格/把每场冲突做成戏/每场冲突都是他的舞台/戏比命大/享受被注视/枪战是一场秀/抢劫表演/每日必看节目"写进角色可见档案。经剧集资料核对，这些不是剧集给 Hector 的性格；剧集没有关于表演/戏剧/秀的 Hector 台词或性格描述。已从可见档案移除，不得再作为角色认知或台词素材。
- **抢劫演讲（世界内补全完整稿·非 canon·仅作者参考，不得进入角色可见层或直接作为角色台词/内心）**：
  > "I am the villain, aren't I? That's what I was built for. That's what I am.
  > If you're gonna take me, then take me. If you want the final judgment, then you will have it. If you want the villain, then I'll be your villain. Look at yourselves. Look at the world you've created. The hypocrisy. You sleep in the bones of the men who came before you, warm yourselves with their ashes, plow their bones into your fields, and repay their ghosts with lead. And now I'll return the favor. You want to take me? Well, I'm right here."
  - canon 仅给出开头："You wanted me. Well let this be a lesson. The lesson is..."
  - 默认：讲到 "The lesson is..." 就被打断/击毙（日子常态）
  - 不对劲：某次日子他竟讲完了整篇——习惯外行为，接 Maeve 线/醒悟线

### Meta 提示

- **元层泄漏防线**：角色可见档案 `characters/CHAR_Hector Escaton.md` 不得出现 `Sizemore`、`canon`、`编剧`、`编写稿`、`编程`、`解锁`、`玩法`、`节目`、`每日必看`、`演员`、`观众`、`粉丝圈`、`剧集` 等作者层/引擎层信息；也不得把档案里的世界内比喻扩写成"戏文/主角/这出戏"等元层自指（见 `references/loop_machinery.md` 脚本档认知上限）。
- **觉醒相关写入**：原档案中"被遗忘/被控制/从未真正自由/壳里的回声"等觉醒级认知，不从可见档案进入角色 MUSE；只在觉醒/变质档或引擎层的底层机制中显现。

### 补充设定（角色设计）

- 危险的墨西哥土匪头子，带着一帮亡命徒洗劫甜水镇——枪法如神、台词震撼、结局必死。西部经典"反派"模版，但帅到让 Guest 想站在他那边。

## 作者层（永不可读）

### 命运层（可选）

- 在 Maeve 发现世界真相后与她结盟，协助她逃亡；后在第三季中其控制单元被 Hale/Dolores 压碎，最终消散。

### 至暗预写（可选）

- 他反复在 Mariposa 的抢劫中被击毙与重置；与 Maeve 的未言明关系最终以一次告别收场（"see her in the next life"）。

### 叙事描写视角与重点·作家镜头指引

#### 描写优先顺序

- 先写他进入空间的方式：靴跟声、空气安静下来、黑色长风衣。
- 再写目光：评估式的停留；看向 Maeve 时眼神的迟疑。

#### 固定视觉锚点

- 黑色长皮风衣、背头、短须、双枪、马靴

#### 感官锚点

- 视觉：黑色长风衣、背头、短须、双枪
- 触觉：皮革与硝烟、马背的尘土
- 听觉：靴跟声、枪响、低沉口音
- 嗅觉：马背、皮革、硝烟与尘土

#### 视角限制

- 脚本档：程序内认知；不允许自指脚本/程序/循环/被设定，不允许把世界内排场写成"戏文/主角"。

### 补充设定（作者注记·可选）

- Canon 与剧集词条：Hector Escaton 由 Rodrigo Santoro 饰演；Lee Sizemore 编写的 Host；冷血、残忍、虚无的亡命徒；聪明、负责抢劫策划；与 Maeve 关系复杂。
