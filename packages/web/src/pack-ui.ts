// Pack UI configuration: everything world-specific the interface shows —
// threshold copy and wordmarks, reception opening, scene themes, location
// -> asset mapping — comes from the pack's theme.json `ui` section, served
// by getHome. This file holds only the neutral default (a pack with no ui
// section still opens and plays) and the merge/lookup logic. The skeleton
// (threshold, reception, stage, world drawer) is shared by every world;
// packs change skin and copy, never behavior, and cannot inject code.

import type { CSSProperties } from "react";
import { stringsFor } from "./i18n";

export interface SceneThemeDef {
  name: string;
  bright: boolean;
  vars: Record<string, string>;
}

export interface SceneRule {
  locationPattern?: string;
  excludePattern?: string;
  phasePattern?: string;
  theme: string;
  themeNight?: string;
}

export interface SceneVisualDef {
  locationPattern?: string;
  asset?: string;
  alt: string;
  bright?: boolean;
}

export interface ChatUi {
  /** 默认聊天角色（接待者）；旅程顶栏按当前场景在场者匹配，
   *  关系页点谁聊谁，实际对象由调用方传入。 */
  character: string;
  /** 其余可聊角色的覆盖配置（表情套/点缀色/文案等），键为角色名；
   *  未配的字段回落到本层默认。加一位可聊角色 = pack.json 名单
   *  加一条 + 这里加她的表情套，骨架不用改。 */
  characters?: Record<string, Partial<Omit<ChatUi, "characters">>>;
  entryLabel: string;
  shortLabel: string;
  backLabel: string;
  /** 从接待界面进聊天时返回按钮的说法；缺省用 backLabel。 */
  receptionBackLabel?: string;
  historyLabel: string;
  inputLabel: string;
  inputPlaceholder: string;
  inputWaitingPlaceholder: string;
  sendLabel: string;
  stopLabel?: string;
  /** 点缀色：发送圆钮与用户气泡的底色，取角色的标志色
   *  （Angela 是她唇上的砖红）；缺省回落暖棕。 */
  accent?: string;
  onAccent?: string;
  waitingLine: string;
  emptyInputError: string;
  turnError: string;
  retryLabel: string;
  openingFallback: string;
  expressions: Record<string, string>;
  closedEyes: string | null;
  /** 界面里叫她的名字（档案全名太长时用，如 Dolores Abernathy → Dolores）；
   *  缺省用 character 本身。文案 {name} 与顶栏都取它。 */
  displayName?: string;
  /** 近景构图锚点（图内归一化坐标）：左眼落点、显示宽度比、
   *  形变分带纵向偏移、眨眼遮罩双眼中心与半径。缺省是 Angela
   *  竖图的实测值；换一位角色的图就按她实测眼位配。aspect 是
   *  素材高宽比（缺省 Angela 竖图 2368/1088；接近方形的半身图
   *  如玛莲娜 1010×1177 就填 1177/1010，绝不拉伸人物凑竖幅）；
   *  anchorShiftY 把眼睛锚点整体上下移（视口高比例，负值上提，
   *  给半身图留出头顶呼吸又不让气泡碰脸）。
   *  整图入画模式（素材本身就是完整构图、如 3:4 半身像时用）：
   *  fitHeight/fitWidth 给显示高/宽的视口上限（比例），centerX
   *  是图中心横向落点（视口宽比例），topRatio 是图顶边落点
   *  （视口高比例）；四者齐备时整张图按真实比例完整入画、
   *  不再按眼睛锚点放大贴脸，eyeX/eyeY 只留作眨眼与分带参照。 */
  framing?: {
    eyeX: number;
    eyeY: number;
    widthRatio: number;
    bandShift: number;
    blinkEyes: [number, number, number, number][];
    aspect?: number;
    anchorShiftY?: number;
    fitHeight?: number;
    fitWidth?: number;
    centerX?: number;
    topRatio?: number;
  };
  /** 聊天底色（CSS background）：与近景原图背景同调，原图背景
   *  本就虚化，不叠场景虚化层。缺省回落暖灰渐变。 */
  backdrop?: string;
  alt: string;
}

/** 按实际聊天对象解析配置：该角色的覆盖层盖在默认层上，
 *  文案里的 {name} 换成她的名字。 */
export function chatUiFor(chat: ChatUi, character: string, language?: string): ChatUi {
  const override = chat.characters?.[character];
  const resolved: ChatUi = { ...chat, ...override, character };
  if (!override && character !== chat.character) {
    // No preset presentation for this character: never inherit the
    // default character's face, accent or gendered copy. The default
    // typographic layer (plus a generated baseline portrait when the
    // server offers one) is her presentation.
    resolved.expressions = {};
    resolved.closedEyes = null;
    resolved.accent = undefined;
    resolved.onAccent = undefined;
    resolved.backdrop = undefined;
    resolved.displayName = undefined;
    resolved.framing = undefined;
    resolved.alt = character;
    const s = stringsFor(language);
    resolved.inputPlaceholder = s.chatSaySomething;
    resolved.inputWaitingPlaceholder = s.chatTheyThink;
    resolved.waitingLine = s.chatWaiting;
    resolved.stopLabel = s.chatStop;
    resolved.openingFallback = s.chatOpeningFallback;
  }
  const fill = (s: string) =>
    s.replaceAll("{name}", resolved.displayName ?? character);
  return {
    ...resolved,
    entryLabel: fill(resolved.entryLabel),
    inputLabel: fill(resolved.inputLabel),
  };
}

export interface PackUi {
  /** Effective output language (pack-declared, deployment-overridable),
   *  delivered by getHome; framework copy follows it, pack copy does not. */
  language: string;
  storagePrefix: string;
  hatLabels: { white: string; black: string } | null;
  backLabel: string;
  loadingLine: string;
  conflictsEmptyLine: string;
  threshold: {
    theme: string;
    heroAsset: string | null;
    heroAlt: string;
    /** 主视觉裁切焦点（CSS object-position）：手机竖幅只露横幅
     *  一小条，焦点要落在人物身上（玛莲娜在画面约 72% 处）；
     *  缺省是西部世界构图 42% 18%。heroPositionWide 是桌面值，
     *  缺省 center。 */
    heroPosition?: string;
    heroPositionWide?: string;
    /** 文字区渐变强度：主视觉下半部深色（玛莲娜的门洞）用 strong
     *  保证副标题可读；浅色画面缺省 soft，保持构图原样。 */
    heroFade?: "soft" | "strong";
    wordmarkLeft: string;
    wordmarkRight: string;
    speakerName: string;
    greeting: string;
    greetingChars: number;
    returningSuffix: string;
    returningLine: string;
    introLine: string;
    enterLabel: string;
    continueLabel: string;
    newReceptionLabel: string;
    footerNote: string;
    attributionPrefix: string;
    palette: { ink: string; muted: string; soft: string; line: string; fade: string };
  };
  reception: {
    wordmark: string;
    speakerName: string;
    /** 接待场景名/时段（聊天顶栏开场前显示，服务端场景随后覆盖）。 */
    sceneLabel: string;
    scenePhase: string;
    heroAsset: string | null;
    heroAlt: string;
    opening: string;
    openingChoices: string[];
    fallbackChoices: string[];
    boardLabel: string;
    boardingLabel: string;
    stayLabel: string;
    stayMessage: string;
    waitingLine: string;
    inputLabel: string;
    inputPlaceholder: string;
    inputWaitingPlaceholder: string;
    emptyInputError: string;
    turnError: string;
    boardError: string;
    palette: {
      bg: string; ink: string; dim: string; accent: string;
      border: string; bubble: string; blood: string; onAccent: string;
    };
  };
  sceneThemes: Record<string, SceneThemeDef>;
  nightishPattern: string;
  sceneRules: SceneRule[];
  defaultSceneTheme: string;
  sceneVisuals: SceneVisualDef[];
  sceneCaption: {
    brightFade: string; brightInk: string; brightMuted: string;
    darkInk: string; darkMuted: string;
  };
  /** Close-up character chat. Universal: anyone met can be chatted
   *  with; packs only override presentation for preset characters.
   *  mergePackUi always fills this (neutral default when unconfigured). */
  chat: ChatUi;
}

const vars = (
  bg: string, surface: string, surface2: string, text: string, dim: string,
  border: string, accent: string, onAccent: string, blood: string,
): Record<string, string> => ({
  "--bg": bg, "--surface": surface, "--surface-2": surface2, "--text": text,
  "--dim": dim, "--border": border, "--accent": accent,
  "--on-accent": onAccent, "--blood": blood,
});

/** Local storage is scoped by origin, not by deployment: two deployments
 *  of the same pack served from one origin under different paths would
 *  share plain `${prefix}-...` keys and leak each other's local state
 *  (the reception session above all). Scope every key by the deployment's
 *  base path; a root deployment keeps the plain key, so existing local
 *  state there is untouched. */
export function scopedStorageKey(prefix: string, name: string): string {
  const dir =
    typeof location === "undefined" ? "/" : location.pathname.replace(/[^/]*$/, "");
  return dir === "/" ? `${prefix}-${name}` : `${prefix}-${name}@${dir}`;
}

/** Neutral default: no world copy, no assets — a bare pack still plays. */
export const NEUTRAL_PACK_UI: PackUi = {
  language: "zh-CN",
  storagePrefix: "worldsim",
  hatLabels: null,
  backLabel: "← 首页",
  loadingLine: "正在进入这个世界…",
  conflictsEmptyLine: "表面还算平静。",
  threshold: {
    theme: "day",
    heroAsset: null,
    heroAlt: "",
    wordmarkLeft: "WORLDSIM",
    wordmarkRight: "",
    speakerName: "",
    greeting: "「欢迎来到这个世界。」",
    greetingChars: 11,
    returningSuffix: "您回来了。」",
    returningLine: "这个世界还记得你。",
    introLine: "门后是一个正在运转的世界。不必急着决定你要成为谁。",
    enterLabel: "走进去",
    continueLabel: "继续旅程",
    newReceptionLabel: "开始新的接待",
    footerNote: "含成人与暴力主题；角色均为成年人。",
    attributionPrefix: "引擎规则与世界档案移植自开源项目",
    palette: { ink: "#26221c", muted: "#7a6a4f", soft: "#5c5344", line: "#9a7b4f", fade: "#f4efe4" },
  },
  reception: {
    wordmark: "WORLDSIM",
    speakerName: "接待者",
    sceneLabel: "",
    scenePhase: "清晨",
    heroAsset: null,
    heroAlt: "",
    opening: "门在你身后合上。接待者抬起头，看着你，像在掂量你为何而来。\n\n「欢迎。先别急着决定你要成为谁——告诉我，你希望这次行程把你带到多远？」",
    openingChoices: ["我想看看自己能变成什么样", "先告诉我，这里到底是什么地方", "（不说话，先看着对方）"],
    fallbackChoices: ["先听对方继续说", "问一句心里想问的", "在原地停留一会儿"],
    boardLabel: "进入这个世界",
    boardingLabel: "门正在开启…",
    stayLabel: "先停留一会儿",
    stayMessage: "先不进入。我还想在这里多待一会儿。",
    waitingLine: "对方正在回应你",
    inputLabel: "对接待者说",
    inputPlaceholder: "回应——或者追问、拒绝、沉默…",
    inputWaitingPlaceholder: "对方正在看着你…",
    emptyInputError: "说点什么——回答、追问，或者拒绝。",
    turnError: "话卡在半途，接待中断了。你的话已经说出口，点「再说一次」对方会接着听，不必重打。",
    boardError: "门一时没有开启。你们的对话都还在，稍后再进入也可以。",
    palette: {
      bg: "#f4efe4", ink: "#26221c", dim: "#8a7a5f", accent: "#9a7b4f",
      border: "#ddd2ba", bubble: "#e9dfc9", blood: "#b0402f", onAccent: "#ffffff",
    },
  },
  sceneThemes: {
    day: { name: "day", bright: true, vars: vars("#f4efe4", "#fffaf0", "#ece2cc", "#2c261c", "#77684e", "#ddd0b8", "#86681d", "#fffaf0", "#a83a2a") },
    dusk: { name: "dusk", bright: false, vars: vars("#3d2a20", "#4d3628", "#5d4232", "#f6e3cd", "#dbb28e", "#6e4c38", "#e8a858", "#2a1608", "#eda08c") },
    night: { name: "night", bright: false, vars: vars("#161a22", "#1f242f", "#2a303d", "#e8e2d4", "#aeb8c4", "#39414f", "#dcb95e", "#1c1607", "#e89a8a") },
  },
  nightishPattern: "黄昏|傍晚|夜晚|晚上|深夜|午夜",
  sceneRules: [
    { phasePattern: "黄昏|傍晚", theme: "dusk" },
    { phasePattern: "夜晚|晚上|深夜|午夜", theme: "night" },
  ],
  defaultSceneTheme: "day",
  sceneVisuals: [{ alt: "这个世界的一角" }],
  sceneCaption: {
    brightFade: "#f4efe4", brightInk: "#26221c", brightMuted: "#7a6a4f",
    darkInk: "#f3ead8", darkMuted: "#d8c690",
  },
  chat: {
    character: "",
    entryLabel: "和 {name} 聊聊",
    shortLabel: "聊聊",
    backLabel: "← 回到故事",
    historyLabel: "交谈记录",
    inputLabel: "对 {name} 说",
    inputPlaceholder: "说点什么…",
    inputWaitingPlaceholder: "对方在想…",
    sendLabel: "发送",
    stopLabel: "让对方停一下",
    waitingLine: "对方在想",
    emptyInputError: "说点什么再送出去。",
    turnError: "这句话没能递到对方面前。点「再说一次」对方会接着听，不必重打。",
    retryLabel: "再说一次",
    openingFallback: "对方看着你，等你先开口。",
    expressions: {},
    closedEyes: null,
    alt: "",
  },
};

/** English neutral default: same skeleton, framework copy in English.
 *  Pack-provided copy still wins field by field over either default. */
export const NEUTRAL_PACK_UI_EN: PackUi = {
  ...NEUTRAL_PACK_UI,
  language: "en",
  backLabel: "← Home",
  loadingLine: "Entering this world…",
  conflictsEmptyLine: "All seems calm on the surface.",
  threshold: {
    ...NEUTRAL_PACK_UI.threshold,
    greeting: "\u201cWelcome to this world.\u201d",
    greetingChars: 24,
    returningSuffix: "You have come back.\u201d",
    returningLine: "This world still remembers you.",
    introLine: "Behind the door is a world already running. No need to decide who you will become just yet.",
    enterLabel: "Step inside",
    continueLabel: "Continue the journey",
    newReceptionLabel: "Begin a new reception",
    footerNote: "Contains adult and violent themes; all characters are adults.",
    attributionPrefix: "Engine rules and world archives ported from the open-source project",
  },
  reception: {
    ...NEUTRAL_PACK_UI.reception,
    speakerName: "The host",
    scenePhase: "early morning",
    opening: "The door closes behind you. The host looks up, studying you, as if weighing why you came.\n\n\u201cWelcome. Do not decide who you will become just yet — tell me, how far do you hope this journey takes you?\u201d",
    openingChoices: ["I want to see what I might become", "First tell me — what is this place, really?", "(Say nothing, and watch them first)"],
    fallbackChoices: ["Hear them out", "Ask the question on your mind", "Stay where you are a while"],
    boardLabel: "Enter this world",
    boardingLabel: "The door is opening…",
    stayLabel: "Stay a while longer",
    stayMessage: "Not yet. I would like to stay here a while longer.",
    waitingLine: "They are answering you",
    inputLabel: "Speak to the host",
    inputPlaceholder: "Answer — or ask back, refuse, stay silent…",
    inputWaitingPlaceholder: "They are watching you…",
    emptyInputError: "Say something — answer, ask back, or refuse.",
    turnError: "The words caught halfway and the reception broke off. What you said is already spoken; tap \u201cSay it again\u201d and they will pick up where you left off — no need to retype.",
    boardError: "The door would not open just now. Your conversation is all still here; entering later is fine too.",
  },
  nightishPattern: "黄昏|傍晚|夜晚|晚上|深夜|午夜|dusk|evening|night|midnight",
  sceneRules: [
    { phasePattern: "黄昏|傍晚|dusk|evening", theme: "dusk" },
    { phasePattern: "夜晚|晚上|深夜|午夜|night|midnight", theme: "night" },
  ],
  sceneVisuals: [{ alt: "A corner of this world" }],
  chat: {
    ...NEUTRAL_PACK_UI.chat,
    entryLabel: "Chat with {name}",
    shortLabel: "Chat",
    backLabel: "← Back to the story",
    historyLabel: "Conversation",
    inputLabel: "Speak to {name}",
    inputPlaceholder: "Say something…",
    inputWaitingPlaceholder: "They are thinking…",
    sendLabel: "Send",
    stopLabel: "Ask them to stop",
    waitingLine: "They are thinking",
    emptyInputError: "Say something before sending.",
    turnError: "That line never reached them. Tap \u201cSay it again\u201d and they will pick up where you left off — no need to retype.",
    retryLabel: "Say it again",
    openingFallback: "They look at you, waiting for you to speak first.",
  },
};

function neutralPackUi(language?: string): PackUi {
  const primary = String(language ?? "").trim().toLowerCase().split("-")[0];
  return primary === "en" ? NEUTRAL_PACK_UI_EN : NEUTRAL_PACK_UI;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep-merge a pack's ui section over the neutral default for the
 *  effective language. Pack copy wins field by field; only the
 *  framework default underneath changes language. */
export function mergePackUi(raw: unknown, language?: string): PackUi {
  const neutral = neutralPackUi(language);
  if (!isObject(raw)) {
    return language ? { ...neutral, language } : neutral;
  }
  const merge = (base: unknown, over: unknown): unknown => {
    if (isObject(base) && isObject(over)) {
      const out: Record<string, unknown> = { ...base };
      for (const [k, v] of Object.entries(over)) out[k] = merge(base[k], v);
      return out;
    }
    return over === undefined ? base : over;
  };
  const merged = merge(neutral, raw) as PackUi;
  if (language) merged.language = language;
  return merged;
}

export interface SceneTheme {
  name: string;
  bright: boolean;
  vars: CSSProperties;
}

export function sceneThemeOf(ui: PackUi, key: string): SceneTheme {
  const def = ui.sceneThemes[key] ?? ui.sceneThemes[ui.defaultSceneTheme] ??
    NEUTRAL_PACK_UI.sceneThemes.day!;
  return { name: def.name, bright: def.bright, vars: def.vars as CSSProperties };
}

/** Scene/time adaptive theme, driven by the pack's ordered rules. */
export function resolveSceneTheme(ui: PackUi, location: string, phase: string): SceneTheme {
  const nightish = new RegExp(ui.nightishPattern).test(phase);
  for (const rule of ui.sceneRules) {
    if (rule.locationPattern) {
      if (!new RegExp(rule.locationPattern).test(location)) continue;
      if (rule.excludePattern && new RegExp(rule.excludePattern).test(location)) continue;
    }
    if (rule.phasePattern && !new RegExp(rule.phasePattern).test(phase)) continue;
    return sceneThemeOf(ui, nightish && rule.themeNight ? rule.themeNight : rule.theme);
  }
  return sceneThemeOf(ui, ui.defaultSceneTheme);
}

export function resolveSceneVisual(ui: PackUi, location: string): SceneVisualDef {
  for (const visual of ui.sceneVisuals) {
    if (!visual.locationPattern) return visual;
    if (new RegExp(visual.locationPattern).test(location)) return visual;
  }
  return { alt: location };
}
