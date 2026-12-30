// Framework copy for the shared interface skeleton, keyed by primary
// language subtag. The effective language arrives with getHome
// (pack-declared, deployment-overridable); pack-authored copy in
// theme.json `ui` is world content and is never translated here.
// Adding a language is adding one dictionary; unknown languages fall
// back to zh. Canonical values (tier / pressure / defense enums,
// phase labels in state) stay as stored — only their rendered word
// goes through the maps below.

export interface UiStrings {
  // shared
  close: string;
  cancel: string;
  confirm: string;
  retry: string;
  delete: string;
  neverMind: string;
  dayPhaseLocation: (day: number, phase: string, location: string) => string;
  dayPhaseLocationTitle: (day: number, phase: string, location: string, title: string) => string;
  phase: (phase: string) => string;
  tier: (tier: string) => string;
  pressure: (pressure: string) => string;
  defense: (defense: string) => string;
  joinList: (items: string[]) => string;
  sentenceEnd: string;
  listComma: string;
  inventorySep: string;
  locationTitle: (location: string, title: string) => string;
  sceneTitleDisplay: (title: string) => string;
  // home / threshold
  loadSaveFailed: string;
  deleteFailed: string;
  profileUnavailable: string;
  viewJourneys: string;
  unfinishedJourneys: string;
  confirmDeleteSave: string;
  load: string;
  deleteSaveNamed: (name: string) => string;
  // stage
  stillAlt: (location: string, title: string) => string;
  regenerate: string;
  regenerating: string;
  keepStill: string;
  keepingStill: string;
  sceneFrozenRetry: string;
  sayAction: string;
  journeyNotFound: string;
  chatWithWhom: string;
  world: string;
  loadingEarlier: string;
  earlierScenes: (total: number) => string;
  worldTurning: string;
  optionsRefreshing: string;
  worldTurningEllipsis: string;
  tryAgain: string;
  freeAction: string;
  actionPlaceholder: string;
  act: string;
  observeAction: string;
  observeLabel: string;
  // world drawer
  tabRelationships: string;
  tabConflicts: string;
  tabChronicle: string;
  tabAlbum: string;
  tabJourney: string;
  dayLocationTitle: (day: number, location: string, title: string) => string;
  forkFailed: string;
  savedAs: (name: string) => string;
  saveFailed: string;
  worldState: string;
  closeWorldState: string;
  worldStateTabs: string;
  forkConfirm: (scene: number) => string;
  fork: string;
  forking: string;
  metNoOne: string;
  besideYou: string;
  attitudeAffinity: (attitude: string, affinity: number) => string;
  affinityForYou: string;
  affinityAria: (name: string) => string;
  autonomyLine: (tier: string, deviation: number) => string;
  pressureSuffix: (pressure: string) => string;
  defenseSuffix: (defense: string) => string;
  besideYouNow: (location: string, day: number, phase: string) => string;
  lastTogether: (name: string, day: number, phase: string, title: string) => string;
  nowLabel: string;
  lastSeenLabel: string;
  wearing: (outfit: string) => string;
  carrying: (items: string) => string;
  outstanding: string;
  sharedPast: string;
  noSharedRecord: string;
  threadInvolves: (names: string) => string;
  threadRecent: (day: number, phase: string, title: string) => string;
  threadUntouched: string;
  chronicleLoading: (total: number) => string;
  chronicleUnavailable: string;
  flipAgain: string;
  saveName: string;
  nameTheSave: string;
  saving: string;
  save: string;
  loadSaveForkNote: string;
  atLabel: string;
  cycleLabel: string;
  cycleLine: (day: number, phase: string, turns: number) => string;
  moneyLabel: string;
  staminaLabel: string;
  reputationLabel: string;
  outfitLabel: string;
  carriedLabel: string;
  emptyHanded: string;
  leftInScene: string;
  yourPromises: string;
  syncedFrom: string;
  deleteJourneyConfirm: string;
  confirmDelete: string;
  deleteJourney: string;
  // album
  albumStill: string;
  albumBaseline: string;
  albumPreset: string;
  albumLoading: string;
  albumUnavailable: string;
  albumEmpty: string;
  replacedSuffix: string;
  // chat
  emotionLines: Record<string, string>;
  generatingBaseline: string;
  generateBaseline: string;
  chatSceneLine: (name: string, day: number, phase: string, location: string) => string;
  stopHer: string;
  closeHistory: string;
  noHistory: string;
  historyDayPhase: (day: number, phase: string, location: string) => string;
  replayHer: string;
  notBesideIdentity: (identity: string) => string;
  notBesideRemote: string;
  // neutral chat fallback copy (no preset presentation)
  chatSaySomething: string;
  chatTheyThink: string;
  chatWaiting: string;
  chatStop: string;
  chatOpeningFallback: string;
  // chronicle
  chronicleEmpty: string;
  searchScenes: string;
  searchPlaceholder: string;
  clear: string;
  jumpToDay: string;
  jumpToDayEllipsis: string;
  jumpDayShort: string;
  backToProgressShort: string;
  loadingScenes: string;
  dayScenes: (day: number, count: number) => string;
  latestScene: string;
  backToProgress: string;
  chronicleTotals: (turns: number, days: number) => string;
  searchHits: (query: string, count: number) => string;
  searchJumpHint: string;
  searchRetryHint: string;
  showMoreScenes: (more: number, total: number) => string;
  remembered: string;
  rememberedCount: (count: number) => string;
  showRecentMemories: string;
  showAllMemories: (count: number) => string;
  dayTitle: (day: number) => string;
  chapterScenes: (count: number, phases: string) => string;
  current: string;
  earlierCount: (count: number) => string;
  sceneDayPhase: (scene: number, phase: string, location: string) => string;
  currentProgress: string;
  previousScene: string;
  forkHere: string;
  nextScene: string;
  storyStopsHere: string;
  laterCount: (count: number) => string;
  daySearchKey: (day: number) => string;
  // reception
  restartConfirm: string;
  restart: string;
  earlierDialogue: (count: number) => string;
  sheListens: string;
  sayAgain: string;
  speak: string;
  you: string;
}

const PHASES_ZH: Record<string, string> = {};
const PHASES_EN: Record<string, string> = {
  "清晨": "early morning", "黎明": "dawn", "上午": "morning",
  "正午": "noon", "中午": "midday", "下午": "afternoon",
  "黄昏": "dusk", "傍晚": "evening", "夜晚": "night",
  "晚上": "night", "深夜": "late night", "午夜": "midnight",
};
const TIERS_EN: Record<string, string> = {
  "脚本": "scripted", "漂移": "drifting", "觉醒": "awakened", "变质": "metamorphosed",
};
const PRESSURE_EN: Record<string, string> = {
  "平稳": "calm", "轻微": "light", "承压": "strained", "临界": "critical",
};
const DEFENSE_EN: Record<string, string> = {
  "完好": "intact", "动摇": "wavering", "崩解": "collapsed", "彻底崩解": "fully collapsed",
};

const zh: UiStrings = {
  close: "关闭",
  cancel: "取消",
  confirm: "确定",
  retry: "重试",
  delete: "删除",
  neverMind: "算了",
  dayPhaseLocation: (day, phase, location) => `第${day}天 · ${phase} · ${location}`,
  dayPhaseLocationTitle: (day, phase, location, title) =>
    `第${day}天 · ${phase} · ${location}《${title}》`,
  phase: (phase) => PHASES_ZH[phase] ?? phase,
  tier: (tier) => tier,
  pressure: (pressure) => pressure,
  defense: (defense) => defense,
  joinList: (items) => items.join("、"),
  sentenceEnd: "。",
  listComma: "，",
  inventorySep: "、",
  locationTitle: (location, title) => `${location}《${title}》`,
  sceneTitleDisplay: (title) => `《${title}》`,
  loadSaveFailed: "读档失败，请重试。",
  deleteFailed: "删除失败，请重试。",
  profileUnavailable: "您的档案暂时调取不到。",
  viewJourneys: "查看旅程",
  unfinishedJourneys: "未完的旅程",
  confirmDeleteSave: "确定删除这个存档？",
  load: "载入",
  deleteSaveNamed: (name) => `删除存档 ${name}`,
  stillAlt: (location, title) => `${location}《${title}》剧照`,
  regenerate: "重新生成",
  regenerating: "重新生成中…",
  keepStill: "为这一幕留一张剧照",
  keepingStill: "正在为这一幕留剧照…",
  sceneFrozenRetry:
    "世界在你眼前凝固了一瞬，这一幕没能成立。你的行动已经记下，点「再试一次」世界会接着运转，不必重打。",
  sayAction: "说说你想做什么，或者点一个行动。",
  journeyNotFound: "这段旅程找不到了。",
  chatWithWhom: "和谁聊聊",
  world: "世界",
  loadingEarlier: "正在翻回更早的幕次…",
  earlierScenes: (total) => `更早的幕次（已历 ${total} 幕，向上翻或点这里）`,
  worldTurning: "世界正在运转",
  optionsRefreshing: "刚说过的话正在落进选项里…",
  worldTurningEllipsis: "世界正在运转…",
  tryAgain: "再试一次",
  freeAction: "自由行动",
  actionPlaceholder: "你想做什么、说什么…",
  act: "行动",
  observeAction: "先不介入，观察他们各自如何决定",
  observeLabel: "先不介入，让他们自己往下走 →",
  tabRelationships: "关系",
  tabConflicts: "冲突",
  tabChronicle: "编年史",
  tabAlbum: "相册",
  tabJourney: "旅程",
  dayLocationTitle: (day, location, title) => `第${day}天 · ${location}《${title}》`,
  forkFailed: "分叉失败，请重试。",
  savedAs: (name) => `已存档「${name}」。`,
  saveFailed: "存档失败，请重试。",
  worldState: "世界状态",
  closeWorldState: "关闭世界状态",
  worldStateTabs: "世界状态分类",
  forkConfirm: (scene) => `从第${scene}幕分叉出一条新旅程？原旅程保留不动。`,
  fork: "分叉",
  forking: "分叉中…",
  metNoOne: "你还没有真正遇见谁。",
  besideYou: "在你身边",
  attitudeAffinity: (attitude, affinity) => `${attitude} · 好感 ${affinity}`,
  affinityForYou: "对你的好感",
  affinityAria: (name) => `${name}对你的好感`,
  autonomyLine: (tier, deviation) => `${tier} · 偏离 ${deviation}`,
  pressureSuffix: (pressure) => ` · 压力${pressure}`,
  defenseSuffix: (defense) => ` · 防御${defense}`,
  besideYouNow: (location, day, phase) =>
    `此刻就在你身边——${location}，第${day}天${phase}。`,
  lastTogether: (name, day, phase, title) =>
    `上一次与${name}同场，是第${day}天${phase}，《${title}》那一幕。`,
  nowLabel: "此刻",
  lastSeenLabel: "你上次看见时",
  wearing: (outfit) => `穿着${outfit}`,
  carrying: (items) => `随身带着${items}`,
  outstanding: "未了的事",
  sharedPast: "一起经历的",
  noSharedRecord: "你们之间还没有留下单独的记录。",
  threadInvolves: (names) => `这条线牵着${names}。`,
  threadRecent: (day, phase, title) =>
    `最近一次浮到你面前，是第${day}天${phase}，《${title}》那一幕。`,
  threadUntouched:
    "这条线你还没有真正碰到。镇上的人偶尔提起，却还没走到你面前——等你遇见牵涉其中的人，它的样子会清楚起来。",
  chronicleLoading: (total) => `正在翻开编年史（共 ${total} 幕）…`,
  chronicleUnavailable: "编年史全文一时翻不开——更早的幕次都还在，只是没能取到。",
  flipAgain: "再翻一次",
  saveName: "存档名",
  nameTheSave: "给存档起个名字。",
  saving: "存档中…",
  save: "存档",
  loadSaveForkNote: "——载入存档会从那一刻分叉出新时间线。",
  atLabel: "所在",
  cycleLabel: "循环",
  cycleLine: (day, phase, turns) => `第${day}天 · ${phase} · 已历 ${turns} 幕`,
  moneyLabel: "金钱",
  staminaLabel: "体力",
  reputationLabel: "声望",
  outfitLabel: "装扮",
  carriedLabel: "随身",
  emptyHanded: "空无一物",
  leftInScene: "留在场景里的东西",
  yourPromises: "你答应过的事",
  syncedFrom: "worldsim-web 同步",
  deleteJourneyConfirm: "删除这段旅程与全部编年史，他们会忘掉你。其他旅程不受影响。确定吗？",
  confirmDelete: "确定删除",
  deleteJourney: "删除这段旅程",
  albumStill: "剧照",
  albumBaseline: "基准图",
  albumPreset: "预设图",
  albumLoading: "正在翻开相册…",
  albumUnavailable: "相册一时翻不开。",
  albumEmpty: "相册还空着。走过的地方、见过的人，会慢慢留在这里。",
  replacedSuffix: " · 已替换",
  emotionLines: {
    neutral: "",
    happy: "眼里有了笑意",
    laugh: "笑出了声",
    shy: "羞赧地垂下眼",
    surprised: "明显吃了一惊",
    sad: "神色黯了下来",
    angry: "脸色沉了下来",
    thinking: "像在掂量什么",
    troubled: "眉头微微皱起",
    sleepy: "眼皮有些发沉",
  },
  generatingBaseline: "正在生成基准图…",
  generateBaseline: "生成一张基准图",
  chatSceneLine: (name, day, phase, location) => `${name} · 第${day}天${phase} · ${location}`,
  stopHer: "让她停一下",
  closeHistory: "关闭交谈记录",
  noHistory: "还没有交谈记录。",
  historyDayPhase: (day, phase, location) => `第${day}天${phase} · ${location}`,
  replayHer: "再听她说一遍",
  notBesideIdentity: (identity) => `${identity} · 不在身边`,
  notBesideRemote: "不在身边 · 远程私聊",
  chatSaySomething: "说点什么…",
  chatTheyThink: "对方在想…",
  chatWaiting: "对方在想",
  chatStop: "让对方停一下",
  chatOpeningFallback: "对方看着你，等你先开口。",
  chronicleEmpty: "编年史还空白——第一幕尚未落笔。",
  searchScenes: "按人物或关键词搜索幕次",
  searchPlaceholder: "搜人物或关键词",
  clear: "清除",
  jumpToDay: "跳到某一天",
  jumpToDayEllipsis: "跳到某一天…",
  jumpDayShort: "跳天",
  backToProgressShort: "当前",
  loadingScenes: "正在翻页…",
  dayScenes: (day, count) => `第${day}天 · ${count}幕`,
  latestScene: "最近一幕",
  backToProgress: "回到当前进度",
  chronicleTotals: (turns, days) => `共 ${turns} 幕 · ${days} 天`,
  searchHits: (query, count) => `「${query}」出现在 ${count} 幕里`,
  searchJumpHint: "，点一幕跳过去读全文。",
  searchRetryHint: "。换个词试试。",
  showMoreScenes: (more, total) => `再显示 ${more} 幕（共 ${total} 幕）`,
  remembered: "记下的事",
  rememberedCount: (count) => `${count} 条`,
  showRecentMemories: "只看最近记下的",
  showAllMemories: (count) => `展开全部 ${count} 条`,
  dayTitle: (day) => `第${day}天`,
  chapterScenes: (count, phases) => `${count} 幕 · ${phases}`,
  current: "当前",
  earlierCount: (count) => `更早的 ${count} 幕`,
  sceneDayPhase: (scene, phase, location) => `第${scene}幕 · ${phase} · ${location}`,
  currentProgress: "当前进度",
  previousScene: "← 上一幕",
  forkHere: "从这里分叉",
  nextScene: "下一幕 →",
  storyStopsHere: "故事停在这里",
  laterCount: (count) => `之后的 ${count} 幕`,
  daySearchKey: (day) => `第${day}天`,
  restartConfirm: "这次接待作废？",
  restart: "重新开始",
  earlierDialogue: (count) => `更早的对话（还有 ${count} 条，向上翻或点这里）`,
  sheListens: "她正在听…",
  sayAgain: "再说一次",
  speak: "说出口",
  you: "你",
};

const en: UiStrings = {
  close: "Close",
  cancel: "Cancel",
  confirm: "Confirm",
  retry: "Retry",
  delete: "Delete",
  neverMind: "Never mind",
  dayPhaseLocation: (day, phase, location) => `Day ${day} · ${phase} · ${location}`,
  dayPhaseLocationTitle: (day, phase, location, title) =>
    `Day ${day} · ${phase} · ${location} — ${title}`,
  phase: (phase) => PHASES_EN[phase] ?? phase,
  tier: (tier) => TIERS_EN[tier] ?? tier,
  pressure: (pressure) => PRESSURE_EN[pressure] ?? pressure,
  defense: (defense) => DEFENSE_EN[defense] ?? defense,
  joinList: (items) => items.join(", "),
  sentenceEnd: ".",
  listComma: ", ",
  inventorySep: ", ",
  locationTitle: (location, title) => (title ? `${location} — ${title}` : location),
  sceneTitleDisplay: (title) => title,
  loadSaveFailed: "Loading that save failed. Please try again.",
  deleteFailed: "Deleting failed. Please try again.",
  profileUnavailable: "Your file cannot be retrieved just now.",
  viewJourneys: "View journeys",
  unfinishedJourneys: "Unfinished journeys",
  confirmDeleteSave: "Delete this save?",
  load: "Load",
  deleteSaveNamed: (name) => `Delete save ${name}`,
  stillAlt: (location, title) => `Still from ${location} — ${title}`,
  regenerate: "Regenerate",
  regenerating: "Regenerating…",
  keepStill: "Keep a still of this scene",
  keepingStill: "Keeping a still of this scene…",
  sceneFrozenRetry:
    "The world froze for a moment and that scene could not take shape. Your action is noted — tap \"Try again\" and the world will carry on, no need to retype.",
  sayAction: "Say what you want to do, or pick an action.",
  journeyNotFound: "That journey could not be found.",
  chatWithWhom: "Chat with whom",
  world: "World",
  loadingEarlier: "Turning back to earlier scenes…",
  earlierScenes: (total) => `Earlier scenes (${total} so far — scroll up or tap here)`,
  worldTurning: "The world is turning",
  optionsRefreshing: "What you just said is settling into the options…",
  worldTurningEllipsis: "The world is turning…",
  tryAgain: "Try again",
  freeAction: "Free action",
  actionPlaceholder: "What do you do, or say…",
  act: "Act",
  observeAction: "Hold back and watch how each of them decides",
  observeLabel: "Hold back, and let them carry on →",
  tabRelationships: "Relationships",
  tabConflicts: "Conflicts",
  tabChronicle: "Chronicle",
  tabAlbum: "Album",
  tabJourney: "Journey",
  dayLocationTitle: (day, location, title) => `Day ${day} · ${location} — ${title}`,
  forkFailed: "Forking failed. Please try again.",
  savedAs: (name) => `Saved as "${name}".`,
  saveFailed: "Saving failed. Please try again.",
  worldState: "World state",
  closeWorldState: "Close world state",
  worldStateTabs: "World state sections",
  forkConfirm: (scene) => `Fork a new journey from scene ${scene}? The original journey stays untouched.`,
  fork: "Fork",
  forking: "Forking…",
  metNoOne: "You have not truly met anyone yet.",
  besideYou: "Beside you",
  attitudeAffinity: (attitude, affinity) => `${attitude} · affinity ${affinity}`,
  affinityForYou: "Affinity toward you",
  affinityAria: (name) => `${name}'s affinity toward you`,
  autonomyLine: (tier, deviation) => `${tier} · deviation ${deviation}`,
  pressureSuffix: (pressure) => ` · pressure ${pressure}`,
  defenseSuffix: (defense) => ` · defense ${defense}`,
  besideYouNow: (location, day, phase) =>
    `Beside you right now — ${location}, day ${day}, ${phase}.`,
  lastTogether: (name, day, phase, title) =>
    `You were last in a scene with ${name} on day ${day}, ${phase} — "${title}".`,
  nowLabel: "Right now, ",
  lastSeenLabel: "When you last saw them, ",
  wearing: (outfit) => `wearing ${outfit}`,
  carrying: (items) => `carrying ${items}`,
  outstanding: "Unfinished business",
  sharedPast: "What you have been through together",
  noSharedRecord: "Nothing has been left between the two of you yet.",
  threadInvolves: (names) => `This thread runs through ${names}.`,
  threadRecent: (day, phase, title) =>
    `It last surfaced before you on day ${day}, ${phase} — "${title}".`,
  threadUntouched:
    "You have not truly touched this thread yet. People in town mention it now and then, but it has not come before you — once you meet the people it runs through, its shape will clear.",
  chronicleLoading: (total) => `Opening the chronicle (${total} scenes)…`,
  chronicleUnavailable:
    "The full chronicle cannot be opened just now — the earlier scenes are all still there, only out of reach.",
  flipAgain: "Turn again",
  saveName: "Save name",
  nameTheSave: "Give the save a name.",
  saving: "Saving…",
  save: "Save",
  loadSaveForkNote: " — loading a save forks a new timeline from that moment.",
  atLabel: "Where",
  cycleLabel: "Cycle",
  cycleLine: (day, phase, turns) => `Day ${day} · ${phase} · ${turns} scenes so far`,
  moneyLabel: "Money",
  staminaLabel: "Stamina",
  reputationLabel: "Reputation",
  outfitLabel: "Outfit",
  carriedLabel: "Carrying",
  emptyHanded: "Nothing",
  leftInScene: "Things left in the scene",
  yourPromises: "Things you promised",
  syncedFrom: "worldsim-web sync",
  deleteJourneyConfirm:
    "Delete this journey and its whole chronicle, and they will forget you. Other journeys are unaffected. Are you sure?",
  confirmDelete: "Delete for good",
  deleteJourney: "Delete this journey",
  albumStill: "Stills",
  albumBaseline: "Baseline portraits",
  albumPreset: "Preset images",
  albumLoading: "Opening the album…",
  albumUnavailable: "The album cannot be opened just now.",
  albumEmpty: "The album is still empty. Places you walk and people you meet will slowly stay here.",
  replacedSuffix: " · replaced",
  emotionLines: {
    neutral: "",
    happy: "A smile reaches their eyes",
    laugh: "They laugh out loud",
    shy: "They lower their eyes, bashful",
    surprised: "Plainly startled",
    sad: "Their face dims",
    angry: "Their expression hardens",
    thinking: "As if weighing something",
    troubled: "Their brow knits slightly",
    sleepy: "Their eyelids grow heavy",
  },
  generatingBaseline: "Generating a baseline portrait…",
  generateBaseline: "Generate a baseline portrait",
  chatSceneLine: (name, day, phase, location) => `${name} · Day ${day}, ${phase} · ${location}`,
  stopHer: "Ask them to stop",
  closeHistory: "Close conversation history",
  noHistory: "No conversation yet.",
  historyDayPhase: (day, phase, location) => `Day ${day}, ${phase} · ${location}`,
  replayHer: "Hear them say it again",
  notBesideIdentity: (identity) => `${identity} · not beside you`,
  notBesideRemote: "Not beside you · private chat",
  chatSaySomething: "Say something…",
  chatTheyThink: "They are thinking…",
  chatWaiting: "They are thinking",
  chatStop: "Ask them to stop",
  chatOpeningFallback: "They look at you, waiting for you to speak first.",
  chronicleEmpty: "The chronicle is still blank — the first scene is yet to be written.",
  searchScenes: "Search scenes by person or keyword",
  searchPlaceholder: "Search a person or keyword",
  clear: "Clear",
  jumpToDay: "Jump to a day",
  jumpToDayEllipsis: "Jump to a day…",
  jumpDayShort: "Day",
  backToProgressShort: "Now",
  loadingScenes: "Turning pages…",
  dayScenes: (day, count) => `Day ${day} · ${count} scenes`,
  latestScene: "Latest scene",
  backToProgress: "Back to current progress",
  chronicleTotals: (turns, days) => `${turns} scenes · ${days} days`,
  searchHits: (query, count) => `"${query}" appears in ${count} scenes`,
  searchJumpHint: " — tap a scene to read it in full.",
  searchRetryHint: ". Try another word.",
  showMoreScenes: (more, total) => `Show ${more} more scenes (${total} in all)`,
  remembered: "Things remembered",
  rememberedCount: (count) => `${count}`,
  showRecentMemories: "Only the most recent",
  showAllMemories: (count) => `Show all ${count}`,
  dayTitle: (day) => `Day ${day}`,
  chapterScenes: (count, phases) => `${count} scenes · ${phases}`,
  current: "Current",
  earlierCount: (count) => `${count} earlier scenes`,
  sceneDayPhase: (scene, phase, location) => `Scene ${scene} · ${phase} · ${location}`,
  currentProgress: "Current progress",
  previousScene: "← Previous scene",
  forkHere: "Fork from here",
  nextScene: "Next scene →",
  storyStopsHere: "The story stops here",
  laterCount: (count) => `${count} scenes after this`,
  daySearchKey: (day) => `Day ${day}`,
  restartConfirm: "Discard this reception?",
  restart: "Start over",
  earlierDialogue: (count) => `Earlier dialogue (${count} more — scroll up or tap here)`,
  sheListens: "They are listening…",
  sayAgain: "Say it again",
  speak: "Speak",
  you: "You",
};

export const UI_STRINGS: Record<string, UiStrings> = { zh, en };

/** Dictionary for a language tag; unknown languages fall back to zh. */
export function stringsFor(language: string | null | undefined): UiStrings {
  const primary = String(language ?? "").trim().toLowerCase().split("-")[0];
  return UI_STRINGS[primary] ?? zh;
}
