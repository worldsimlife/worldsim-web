// 角色聊天：镜头推近到她脸上。原图背景本就虚化，不叠场景图
// 虚化层、也不做椭圆羽化光圈——近景表情套（同底图只改面部）的
// 自身背景向四边延伸铺满全屏（shader 边缘延展+渐糊），画面不
// 露平坦底色带。逐句回复、表情随句切换、磨砂
// 玻璃累积气泡、局部形变小动作与眨眼——与独立角色聊天空间同一
// 套呈现，只是这里的她就是旅程里的同一个人，账本也同一份。
// 通用聊天：见过面的人都能聊。配了表情套的用近景；没配的最底层
// 是默认排版层（时段氛围渐变 + 名字大字 + 身份一行），服务端若
// 配了文生图，首次打开生成一张基准图淡入覆盖默认层，生成中与
// 失败都不阻塞交谈。没有表情套的界面另有一行表情文字随逐句
// emotion 变化（基准图覆盖时也显示），有表情套的不加——脸本身
// 在演。
// 两个入口、同一位她：旅程中绑 journeyId；接待中（尚未转场）绑
// reception 会话——接待场景里在场的人都能聊（接待者与同行者），
// 接待对话与草稿喂给她，聊天结算的承诺/印象/记忆随转场带入
// 旅程，回到接待她也记得近距离说过的话。双系统快回+补话两处
// 同一套。

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { chatUiFor, resolveSceneTheme, scopedStorageKey, type ChatUi, type PackUi } from "./pack-ui";
import { packAssetUrl } from "./pack-assets";
import { stringsFor } from "./i18n";
import {
  chatDraftKey, clearPendingChat, getPendingChat, loadUiState,
  markPendingChat, PENDING_CHAT_TIMEOUT_MS, pendingChatReply,
  resolvePendingChat, saveUiState,
} from "./ui-state";

const FIELDS = actionFields<typeof Actions>();

type OpenChat = ApiResponse<typeof api, "openChat">;
type ChatMessage = OpenChat["messages"][number];
type Segment = { emotion: string; text: string };

const EMOTIONS = [
  "neutral", "happy", "laugh", "shy", "surprised",
  "sad", "angry", "thinking", "troubled", "sleepy",
] as const;
type Emotion = (typeof EMOTIONS)[number];

// 无表情套时的表情文字在 i18n 词表（emotionLines），按语言取。

const REST_AFTER = 2_500; // 末句表情停留约 2.5s 再切回平静（同样只渐变）
// 表情切换 = 纯平滑渐变：图在约 800ms 里交叉淡化（逐句、
// thinking 与回落平静统一），不伴随眨眼——眨眼叠上去脸上
// 变化太大反而乱。眨眼只留安静待机：自然时长约 340ms
// （约 90ms 闭合、全闭停约 90ms、约 160ms 睁开）、6–10 秒
// 一次、只在平静待机时（见 ChatPerson）。
const EXPRESSION_FADE = 800;
const BLINK_CLOSE = 90;
const BLINK_HOLD = 90;
const BLINK_OPEN = 160;
const REPLAY_MIN_GAP = 3 * 60_000; // 离开不足约 3 分钟再进不重播

function readingTime(text: string): number {
  return Math.max(1_100, 550 + text.length * 95);
}

// 顶栏中间标题不靠文字阴影衬托（显得脏）：有近景素材时采样
// 顶部中央带（标题实际落点）的平均色，在深棕与奶油两色里取
// 对比度高者——白厅用深字、暖色门廊用浅字，新角色素材自动
// 生效。采样是异步修正，首帧先用调用方按实际背景（backdrop
// 亮度或场景主题明暗）同步定好的兜底色：没有表情套的角色
// 永远不采样，兜底色就是最终色，不能停在写死的深棕上压深底。
const TITLE_DARK = "#3d2f22";
const TITLE_LIGHT = "#f8f1e2";
const titleColorCache = new Map<string, string>();
function relativeLuminance(r: number, g: number, b: number): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function useTitleColor(neutralUrl: string | null, fallback: string): string {
  const [sampled, setSampled] = useState<string | null>(
    () => (neutralUrl ? titleColorCache.get(neutralUrl) ?? null : null),
  );
  useEffect(() => {
    if (!neutralUrl) {
      setSampled(null);
      return;
    }
    const cached = titleColorCache.get(neutralUrl);
    if (cached) {
      setSampled(cached);
      return;
    }
    let alive = true;
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 36;
        canvas.height = 4;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(
          img,
          img.naturalWidth * 0.32, 0,
          img.naturalWidth * 0.36, img.naturalHeight * 0.04,
          0, 0, 36, 4,
        );
        const data = ctx.getImageData(0, 0, 36, 4).data;
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < data.length; i += 4) {
          r += data[i] ?? 0;
          g += data[i + 1] ?? 0;
          b += data[i + 2] ?? 0;
        }
        const n = data.length / 4;
        const bg = relativeLuminance(r / n, g / n, b / n);
        const dark = relativeLuminance(0x3d, 0x2f, 0x22);
        const light = relativeLuminance(0xf8, 0xf1, 0xe2);
        const picked =
          (bg + 0.05) / (dark + 0.05) >= (light + 0.05) / (bg + 0.05)
            ? TITLE_DARK
            : TITLE_LIGHT;
        titleColorCache.set(neutralUrl, picked);
        if (alive) setSampled(picked);
      } catch {
        // 采样失败就保持兜底色，不拿阴影兜底。
      }
    };
    img.src = neutralUrl;
    return () => {
      alive = false;
    };
  }, [neutralUrl]);
  return sampled ?? fallback;
}
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function newTurnId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `chat_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}
function localTime() {
  return { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
function messageSegments(m: ChatMessage): Segment[] {
  return (m.segments ?? []).map((s) => ({ emotion: s.emotion, text: s.text }));
}

export interface ReceptionChatTarget {
  sessionId?: string;
  draft: {
    guestName: string;
    hat?: "white" | "black" | null;
    identity: string | null;
    outfit: string;
    gear: string[];
    gearExcluded: string[];
    desireThreads: string[];
    desire: string;
    desireResolved: boolean;
  };
  history: {
    role: "receptionist" | "guest";
    text: string;
    speaker?: string | null;
  }[];
  /** 接待对话的完整条数。history 是截断后喂提示词的尾巴，条数封顶；
   *  开场水位要用完整条数，否则对话超过截断上限后水位再也涨不动，
   *  接待推进了她也不会重新开口。 */
  dialogueLength: number;
  impression: string;
  legacyReception?: {
    affinity: number;
    deviation: number;
    tier: "脚本" | "漂移" | "觉醒" | "变质";
    memories: string[];
  };
}

export function ChatView({
  ui,
  packId,
  journeyId,
  journey,
  character,
  reception,
  onSessionId,
  onClose,
}: {
  ui: PackUi;
  packId: string;
  /** 旅程中聊天绑旅程；接待中聊天不传，改传 reception。 */
  journeyId?: string;
  /** 聊天对象：旅程顶栏按当前场景匹配、关系页点谁聊谁；接待中
   *  由接待顶栏在在场者里选，不传就是配置的默认位（接待者）。 */
  character?: string;
  journey: { day: number; phase: string; location: string; sceneTitle: string; guestName: string };
  reception?: ReceptionChatTarget;
  /** 接待聊天建/续会话后回告 sessionId，转场时绑同一会话带入。 */
  onSessionId?: (sessionId: string) => void;
  onClose: () => void;
}) {
  const sessionIdRef = useRef(reception?.sessionId);
  const receptionArg = () =>
    reception
      ? { ...reception, sessionId: sessionIdRef.current }
      : undefined;
  const noteSessionId = (id: string | null | undefined) => {
    if (id && id !== sessionIdRef.current) {
      sessionIdRef.current = id;
      onSessionId?.(id);
    }
  };
  const s = stringsFor(ui.language);
  const chat = chatUiFor(ui.chat, character ?? ui.chat.character, ui.language);
  // 深色近景（Clementine/Maeve 的酒馆暗光）前，暖白玻璃会变成
  // 一块灰雾、深字压在亮皮肤上读不清；这类图改用深色玻璃配奶油字，
  // 浅色图保持原样。按 backdrop 首色
  // 亮度判定，新角色素材自动生效。
  const darkGlass = (() => {
    const hex = /#([0-9a-f]{6})/i.exec(chat.backdrop ?? "")?.[1];
    if (!hex) return false;
    const n = parseInt(hex, 16);
    return relativeLuminance(n >> 16 & 255, n >> 8 & 255, n & 255) < 0.06;
  })();
  const glassBg = darkGlass
    ? "linear-gradient(155deg, rgba(26,16,11,0.58), rgba(26,16,11,0.44))"
    : "linear-gradient(155deg, rgba(255,255,255,0.42), rgba(252,246,236,0.30))";
  const glassFilter = darkGlass
    ? "blur(9px) saturate(1.05) brightness(0.92)"
    : "blur(9px) saturate(1.08) brightness(1.12)";
  const glassText = darkGlass ? "#f7ecd9" : "#453a2e";
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [scene, setScene] = useState({
    day: journey.day, phase: journey.phase,
    location: journey.location, sceneTitle: journey.sceneTitle,
  });
  // 直接压在舞台背景上的文字（顶栏标题、默认层大字/身份行、
  // 表情行）跟实际背景同步成对定色，首帧即对：配了 backdrop
  // 就按 backdrop 明暗（它就是背景，不随场景数据到达而变）；
  // 没配 backdrop 时背景是场景主题渐变，按主题明暗成对，主题
  // 切换时底与字一起变。不能拿场景主题的字色压 backdrop——
  // 接待开场场景未到时主题可能是亮色，深字压深底先黑一下。
  const sceneTheme = resolveSceneTheme(ui, scene.location, scene.phase);
  const darkStage = chat.backdrop ? darkGlass : !sceneTheme.bright;
  const stageDim = chat.backdrop
    ? (darkGlass ? "#cdb693" : "#7d6a4c")
    : (sceneTheme.vars as Record<string, string>)["--dim"];
  const titleColor = useTitleColor(
    packAssetUrl(packId, chat.expressions.neutral),
    darkStage ? TITLE_LIGHT : TITLE_DARK,
  );
  const [emotion, setEmotion] = useState<Emotion>("neutral");
  const [lines, setLines] = useState<string[]>([]);
  const [mood, setMood] = useState<"idle" | "waiting" | "speaking">("waiting");
  // 她思考、逐句回复、补话在途时输入框停用，占位字持续显示
  // 等待提示（在想/在说/还在想，随阶段变），省略号逐个呼吸，
  // 不另加提示元素；全部播完（idle 且无补话在途）才恢复输入。
  const [waitDots, setWaitDots] = useState(3);
  // 刷新无感：未发草稿随走随存，按会话键隔离，重载原样恢复。
  const draftKey = chatDraftKey(journeyId, chat.character);
  const [text, setText] = useState(() => {
    const saved = loadUiState(ui.storagePrefix)?.chatDraft;
    return saved?.key === draftKey ? saved.text : "";
  });
  useEffect(() => {
    saveUiState(ui.storagePrefix, { chatDraft: { key: draftKey, text } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, draftKey]);
  // 等回复时刷新了：发送时记的 pendingChat 标记还在，自己的话
  // 先浮回来、等待呈现不中断，入口逻辑再轮询回复（见下方）。
  const restoredPendingRef = useRef(getPendingChat(ui.storagePrefix, draftKey));
  // 已送出、她还没开口时，你的话先浮在输入框上方（砖红气泡，
  // 与独立聊天空间同一形态）；回复一开始就退场。
  const [pendingText, setPendingText] = useState(
    () => restoredPendingRef.current?.text ?? "",
  );
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<{
    message: string; turnId: string;
    supplement?: { turnId: string; supplementNo: number };
    baseSegments?: Segment[];
  } | null>(null);
  // 双系统补话在途：上一条整段退档、思考点保留，输入停用，
  // 补条落地在同一气泡里逐句续播，表情不变。
  const [supplementWaiting, setSupplementWaiting] = useState(false);
  const supplementRunRef = useRef("");
  useEffect(() => {
    if (mood === "idle" && !supplementWaiting) return;
    const id = setInterval(() => setWaitDots((d) => (d % 3) + 1), 450);
    return () => clearInterval(id);
  }, [mood, supplementWaiting]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [portraitUrl, setPortraitUrl] = useState<string | null>(null);
  // 基准图不再打开就自动生成：默认层上低调占位，点了才生成；
  // 不支持生图的部署服务端回 none，占位不出现。
  const [portraitOffer, setPortraitOffer] = useState(false);
  const [portraitBusy, setPortraitBusy] = useState(false);
  const [identity, setIdentity] = useState("");
  const [present, setPresent] = useState(true);
  const runRef = useRef(0);
  const currentSegmentsRef = useRef<Segment[]>([]);
  const restTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const openedRef = useRef(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);

  const begin = () => {
    const run = ++runRef.current;
    clearTimeout(restTimer.current);
    return () => run === runRef.current;
  };

  const scheduleRest = () => {
    clearTimeout(restTimer.current);
    restTimer.current = setTimeout(() => {
      setEmotion("neutral");
    }, REST_AFTER);
  };

  async function saySegments(
    segments: Segment[],
    base: Segment[] = [],
    keepEmotion = false,
  ) {
    currentSegmentsRef.current = [...base, ...segments];
    const live = begin();
    const shown: string[] = base.map((seg) => seg.text);
    for (const seg of segments) {
      if (!live()) return;
      shown.push(seg.text);
      setMood("speaking");
      if (!keepEmotion) {
        setEmotion((EMOTIONS as readonly string[]).includes(seg.emotion)
          ? (seg.emotion as Emotion) : "neutral");
      }
      setLines([...shown]);
      await sleep(readingTime(seg.text));
      if (!live()) return;
    }
    setMood("idle");
    setLines([...base, ...segments].map((s) => s.text));
    scheduleRest();
  }

  // 补话编排：快回落地后若欠补条，逐条取回续播（至多两条，
  // 服务端封顶）。turnId+supplementNo 幂等：刷新回来重问拿到
  // 已落地的补条，不重复生成。失败保留重试入口，不重发原话。
  async function runSupplements(
    pending: { turnId: string; supplementNo: number } | null | undefined,
    base: Segment[],
  ) {
    if (!pending || (!journeyId && !reception)) return;
    let current: { turnId: string; supplementNo: number } | null = pending;
    let shownBase = base;
    while (current) {
      const asking = current;
      const key = `${asking.turnId}:${asking.supplementNo}`;
      if (supplementRunRef.current === key) return;
      supplementRunRef.current = key;
      setSupplementWaiting(true);
      try {
        const data = await api.chatSupplement({
          journeyId, character: chat.character,
          turnId: asking.turnId, supplementNo: asking.supplementNo,
          reception: receptionArg(), ...localTime(),
        });
        noteSessionId(data.sessionId);
        const segments = (data.segments ?? []).map(
          (seg: Segment) => ({ emotion: seg.emotion, text: seg.text }),
        );
        if (segments.length === 0) {
          current = null;
          break;
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `local-supplement-${asking.turnId}-${asking.supplementNo}`,
            role: "character", kind: "reply",
            text: null, segments: data.segments,
            at: new Date().toISOString(), day: data.scene.day,
            phase: data.scene.phase, location: data.scene.location, turn: 0,
          } as ChatMessage,
        ]);
        setScene(data.scene);
        await saySegments(segments, shownBase, true);
        shownBase = [...shownBase, ...segments];
        current = data.pendingDeep ?? null;
      } catch {
        setFailed({
          message: "", turnId: asking.turnId,
          supplement: asking, baseSegments: shownBase,
        });
        setError(chat.turnError);
        current = null;
        break;
      } finally {
        supplementRunRef.current = "";
        setSupplementWaiting(false);
      }
    }
    // 终局段结算已落账：关系页与旅程页随之更新（接待中落接待
    // 会话账本，不在任何 query 里，关聊聊回接待时选项水位会问）。
    if (journeyId) {
      void queryClient.invalidateQueries({ queryKey: ["journey", journeyId] });
      void queryClient.invalidateQueries({ queryKey: ["home"], refetchType: "none" });
    }
  }

  function showFull(segments: Segment[]) {
    currentSegmentsRef.current = segments;
    begin();
    const last = segments[segments.length - 1];
    setMood("idle");
    setLines(segments.map((s) => s.text));
    if (last) {
      setEmotion((EMOTIONS as readonly string[]).includes(last.emotion)
        ? (last.emotion as Emotion) : "neutral");
      scheduleRest();
    }
  }

  // 她逐句说时点气泡或按停止圆钮：整段立刻完整呈现，表情照常回落。
  function stopSpeaking() {
    if (mood !== "speaking") return;
    begin();
    setMood("idle");
    setLines(currentSegmentsRef.current.map((s) => s.text));
    scheduleRest();
  }

  // 进入：问服务端要不要她先开口（首次、离开>30分钟、跨日/跨时段
  // 才生成新开场且入记录；刷新不重复）。不需要时重播她最后一轮，
  // 离开不足约 3 分钟则直接显示全文；主动刷新照常重播。
  useEffect(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    const entryKey = scopedStorageKey(
      ui.storagePrefix,
      `chat-last-entry-${journeyId ?? "reception"}:${chat.character}`,
    );
    let previousEntry: number | null = null;
    try {
      previousEntry = Number(localStorage.getItem(entryKey)) || null;
      localStorage.setItem(entryKey, String(Date.now()));
    } catch { /* storage unavailable */ }
    let forceReplay = false;
    try {
      const nav = performance.getEntriesByType("navigation")[0] as
        PerformanceNavigationTiming | undefined;
      forceReplay = nav?.type === "reload";
    } catch { /* ignore */ }

    // 等回复时刷新回来：发言与回复原子落账，服务端记录里没有
    // 中间态，等待呈现靠发送时记的 pendingChat 标记恢复——自己
    // 的话浮着、占位呼吸、发送停用，轮询等回复落地后逐句呈现。
    // 超时（发送起约 3 分钟）放开给重试入口，不锁死、不自动
    // 重发；重试沿用同一 turnId，服务端幂等不重复结算。
    let cancelled = false;
    const giveUpWaiting = (text: string, turnId: string) => {
      clearPendingChat(ui.storagePrefix, draftKey, turnId);
      setPendingText("");
      setMood("idle");
      setEmotion("troubled");
      setFailed({ message: text, turnId });
      setError(chat.turnError);
      scheduleRest();
    };
    const awaitReply = async (
      text: string,
      turnId: string,
      deadline: number,
      firstMessages: ChatMessage[],
      firstPendingDeep?: { turnId: string; supplementNo: number } | null,
    ) => {
      let messages = firstMessages;
      let pendingDeep = firstPendingDeep ?? null;
      for (;;) {
        const reply = pendingChatReply(messages, turnId);
        if (reply) {
          clearPendingChat(ui.storagePrefix, draftKey, turnId);
          setMessages(messages);
          setPendingText("");
          const segments = messageSegments(reply);
          await saySegments(segments);
          // 快回已落地但还欠补条（等回复时刷新回来）：接着补，
          // 只补一次——服务端 turnId+supplementNo 幂等。
          if (pendingDeep?.turnId === turnId) {
            await runSupplements(pendingDeep, segments);
          }
          return;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0 || cancelled) break;
        await sleep(Math.min(5_000, remaining));
        if (cancelled) return;
        const fresh = await api.openChat({
          journeyId, character: chat.character,
          reception: receptionArg(), ...localTime(),
        }).catch(() => null);
        if (fresh) {
          noteSessionId(fresh.sessionId);
          messages = fresh.messages;
          pendingDeep = fresh.pendingDeep ?? null;
        }
      }
      if (!cancelled) giveUpWaiting(text, turnId);
    };
    if (restoredPendingRef.current) setEmotion("thinking");

    void (async () => {
      try {
        const data = await api.openChat({
          journeyId, character: chat.character,
          reception: receptionArg(), ...localTime(),
        });
        noteSessionId(data.sessionId);
        setMessages(data.messages);
        setScene(data.scene);
        setIdentity(data.identity ?? "");
        setPresent(data.present ?? true);
        // 基准图：已有缓存直接覆盖默认层；pending 只亮出占位
        // 提示，用户点了才生成（见 generatePortrait）。
        if (data.portrait?.status === "ready" && data.portrait.dataUrl) {
          setPortraitUrl(data.portrait.dataUrl);
        } else if (data.portrait?.status === "pending" && journeyId) {
          setPortraitOffer(true);
        }
        // 只有真生成了开场（承诺/印象/记忆落账、旅程更新时间
        // 变了）才点名更新旅程与门槛；什么都没写的打开不重拉
        // 整份旅程详情，正在读的舞台不动。
        if (journeyId && data.opening && data.opening.length > 0) {
          void queryClient.invalidateQueries({ queryKey: ["journey", journeyId] });
          void queryClient.invalidateQueries({ queryKey: ["home"], refetchType: "none" });
        }
        // 有 pendingChat 时不重播开场：先把这笔等待了结——回复
        // 已落地就逐句呈现它，还没落地就继续等，过期给重试。
        const pending = restoredPendingRef.current;
        if (pending) {
          if (resolvePendingChat(pending, data.messages, Date.now()) === "expired") {
            giveUpWaiting(pending.text, pending.turnId);
            return;
          }
          setPendingText(pending.text);
          setMood("waiting");
          setEmotion("thinking");
          setLines([]);
          await awaitReply(
            pending.text, pending.turnId,
            pending.sentAt + PENDING_CHAT_TIMEOUT_MS, data.messages,
            data.pendingDeep,
          );
          return;
        }
        // 欠着补条回来（补话在途关掉/刷新）：先把已说的整段摆
        // 回来，再续播补条，不重开场、不重复补。
        if (data.pendingDeep) {
          const guestIdx = data.messages.findIndex(
            (m) => m.id === data.pendingDeep!.turnId,
          );
          const prior = data.messages.slice(guestIdx + 1)
            .filter((m) => m.role === "character")
            .flatMap((m) => messageSegments(m));
          if (prior.length > 0) showFull(prior);
          await runSupplements(data.pendingDeep, prior);
          return;
        }
        if (data.opening && data.opening.length > 0) {
          await saySegments(data.opening.map((s) => ({ emotion: s.emotion, text: s.text })));
          return;
        }
        // 没有标记但最后一轮是玩家发言（比如换了设备）：同样按
        // 等待处理，guest 消息 id 就是 turnId，落地判定照样精确。
        const lastMsg = data.messages[data.messages.length - 1];
        if (lastMsg?.role === "guest" && lastMsg.text) {
          setPendingText(lastMsg.text);
          setMood("waiting");
          setEmotion("thinking");
          setLines([]);
          await awaitReply(
            lastMsg.text, lastMsg.id,
            Date.now() + PENDING_CHAT_TIMEOUT_MS, data.messages,
            data.pendingDeep,
          );
          return;
        }
        const last = [...data.messages].reverse()
          .find((m) => m.role === "character" && (m.segments?.length ?? 0) > 0);
        if (!last) {
          setMood("idle");
          setLines([chat.openingFallback]);
          return;
        }
        const segments = messageSegments(last);
        const veryShort = previousEntry !== null
          && Date.now() - previousEntry < REPLAY_MIN_GAP;
        if (veryShort && !forceReplay) showFull(segments);
        else await saySegments(segments);
      } catch {
        // 首次拉取就失败但有等待标记：不装作没事，继续轮询等
        // 回复，超时照样给重试。
        const pending = restoredPendingRef.current;
        if (pending && !cancelled) {
          setPendingText(pending.text);
          setMood("waiting");
          setEmotion("thinking");
          setLines([]);
          await awaitReply(
            pending.text, pending.turnId,
            pending.sentAt + PENDING_CHAT_TIMEOUT_MS, [],
          );
          return;
        }
        setMood("idle");
        setEmotion("happy");
        setLines([chat.openingFallback]);
        scheduleRest();
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 交谈记录打开时默认停在最下面，先看到最近的记录。
  useEffect(() => {
    if (!historyOpen) return;
    const el = historyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [historyOpen, messages.length]);

  // 气泡内平滑滚到最新一句。
  useEffect(() => {
    const el = bubbleRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [lines]);

  const send = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (vars: { message: string; turnId: string }) =>
      api.chatTurn({
        journeyId, character: chat.character,
        message: vars.message, turnId: vars.turnId,
        reception: receptionArg(), ...localTime(),
      }),
    onSuccess: async (data, vars) => {
      clearPendingChat(ui.storagePrefix, draftKey, vars.turnId);
      setFailed(null);
      setError("");
      setPendingText("");
      setScene(data.scene);
      noteSessionId(data.sessionId);
      // 承诺/印象/记忆已落同一账本：关系页与旅程页随之更新。
      // 接待中则落接待会话账本，随转场带入，回到接待她记得。
      // 快回欠补条时结算还没落，失效推迟到补话终局（runSupplements）。
      if (journeyId && !data.pendingDeep) {
        void queryClient.invalidateQueries({ queryKey: ["journey", journeyId] });
        void queryClient.invalidateQueries({ queryKey: ["home"], refetchType: "none" });
      }
      const segments = data.segments.map((s) => ({ emotion: s.emotion, text: s.text }));
      setMessages((prev) => [
        ...prev,
        {
          id: `local-guest-${Date.now()}`, role: "guest", kind: "guest",
          text: lastSentRef.current, segments: null,
          at: new Date().toISOString(), day: data.scene.day,
          phase: data.scene.phase, location: data.scene.location, turn: 0,
        } as ChatMessage,
        {
          id: `local-reply-${Date.now()}`, role: "character", kind: "reply",
          text: null, segments: data.segments,
          at: new Date().toISOString(), day: data.scene.day,
          phase: data.scene.phase, location: data.scene.location, turn: 0,
        } as ChatMessage,
      ]);
      await saySegments(segments);
      if (data.pendingDeep) {
        await runSupplements(data.pendingDeep, segments);
      }
    },
    onError: (_e, vars) => {
      clearPendingChat(ui.storagePrefix, draftKey, vars.turnId);
      setPendingText("");
      setMood("idle");
      setEmotion("troubled");
      setFailed(vars);
      setError(chat.turnError);
      scheduleRest();
    },
  });
  const lastSentRef = useRef("");

  function submit(message: string, turnId = newTurnId()) {
    const trimmed = message.trim();
    if (!trimmed) {
      setError(chat.emptyInputError);
      return;
    }
    if (send.isPending) return;
    setError("");
    setFailed(null);
    // 发送即记等待标记：等回复时刷新，回来靠它恢复等待呈现；
    // 回复落地/失败即清。接待聊聊同一套（会话键不同）。
    markPendingChat(ui.storagePrefix, {
      key: draftKey, text: trimmed, turnId, sentAt: Date.now(),
    });
    lastSentRef.current = trimmed;
    setPendingText(trimmed);
    begin();
    setMood("waiting");
    setEmotion("thinking");
    setLines([]);
    send.mutate({ message: trimmed, turnId });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    // 她思考、说话或补话在途时回车不送出，草稿留着，不被清空。
    if (mood !== "idle" || send.isPending || supplementWaiting) return;
    const value = text;
    setText("");
    submit(value);
  }

  const expressionUrl = (e: Emotion) => packAssetUrl(packId, chat.expressions[e]);
  const busy = mood === "waiting" || send.isPending || supplementWaiting;
  // 输入停用覆盖全部三段：思考（waiting）、逐句播放（speaking）、
  // 补话在途（supplementWaiting，含补条播放）；播完才恢复。
  const inputLocked = busy || mood === "speaking";
  // 等待占位沿用角色自己的等待文案（她在想…/他在想…），只随
  // 阶段换动词：思考=在想，播放=在说，补话在途=还在想。
  const waitingBase = (chat.inputWaitingPlaceholder ?? "").replace(/[…\.]+$/, "");
  const stagePlaceholder = mood === "speaking"
    ? waitingBase.replace("在想", "在说").replace("are thinking", "are speaking")
    : supplementWaiting
      ? waitingBase.replace("在想", "还在想").replace("are thinking", "are still thinking")
      : waitingBase;
  // 点缀色取角色的标志色，发送圆钮与用户气泡同色。
  const accent = chat.accent ?? ui.threshold.palette.line;
  const onAccent = chat.onAccent ?? "#fff8ec";
  const hasDraft = text.trim() !== "";
  // 她说话时输入停用，圆钮是停止（草稿原样留着）；播完恢复发送。
  const canStop = mood === "speaking";

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden text-[#f5ecdc]"
      role="dialog"
      aria-label={chat.entryLabel}
      // 底色只是图加载前的兜底：近景自身背景延展铺满全屏，
      // 不叠场景虚化层，边缘也不羽化成一圈光晕。
      style={{ background: chat.backdrop ?? "linear-gradient(180deg, #b9b3a7, #c9c3b6 45%, #ddd6c9)" }}
    >
      {/* 最底层：默认排版层。有形象图（预设表情套或生成基准图）
          时被覆盖；图加载失败露回这一层，不白屏。 */}
      <ChatDefaultLayer
        ui={ui}
        chat={chat}
        scene={scene}
        identity={identity}
        present={present}
        darkBackdrop={chat.backdrop ? darkGlass : null}
      />
      {portraitOffer && !portraitUrl && journeyId && (
        <div className="absolute inset-x-0 top-[38svh] z-10 flex flex-col items-center px-8">
          {/* 表情文字在默认层里、占位按钮上方一行，与名字/身份行
              同属人物呈现，不再贴气泡。槽高固定，字来去不顶按钮。 */}
          {Object.keys(chat.expressions ?? {}).length === 0 && (
            <div className="mb-3 w-full">
              <EmotionLine
                language={ui.language}
                emotion={emotion}
                overPortrait={false}
                dimColor={stageDim}
              />
            </div>
          )}
          <button
            type="button"
            disabled={portraitBusy}
            onClick={() => {
              setPortraitBusy(true);
              void api.chatPortrait({ journeyId, character: chat.character })
                .then((p) => {
                  if (p?.status === "ready" && p.dataUrl) {
                    setPortraitUrl(p.dataUrl);
                    setPortraitOffer(false);
                    // 新基准图进了相册：本地点名标脏，打开相册时
                    // 再取。服务端不推失效（推失效会让宿主换文档
                    // 全刷），到达一律靠客户端本地失效。
                    void queryClient.invalidateQueries({
                      queryKey: ["album", journeyId],
                      refetchType: "none",
                    });
                  }
                })
                .catch(() => { /* 占位留着，可再点 */ })
                .finally(() => setPortraitBusy(false));
            }}
            className="rounded-full border border-dashed border-[#f5ecdc]/40 bg-black/25 px-5 py-2 font-serif text-[13px] text-[#f5ecdc]/85 backdrop-blur transition-colors hover:bg-black/40 hover:text-[#f5ecdc] disabled:opacity-70"
          >
            {portraitBusy ? (
              <span className="pulse-dot">{s.generatingBaseline}</span>
            ) : (
              s.generateBaseline
            )}
          </button>
        </div>
      )}
      {portraitUrl && (
        <img
          src={portraitUrl}
          alt={chat.alt}
          onError={() => setPortraitUrl(null)}
          className="portrait-fade absolute inset-0 h-full w-full object-cover object-top"
        />
      )}
      {/* 前景：近景特写 */}
      <ChatPerson
        chat={chat}
        packId={packId}
        emotion={emotion}
        speaking={mood === "speaking"}
        idle={mood === "idle"}
        expressionUrl={expressionUrl}
      />

      <div className="relative flex h-full flex-col">
        <div className="flex items-center justify-between gap-3 px-5 pt-safe sm:px-8">
          <button
            type="button"
            onClick={onClose}
            className="mt-3 shrink-0 rounded-full bg-black/30 px-4 py-1.5 text-sm text-[#f5ecdc] backdrop-blur transition-colors hover:bg-black/45"
          >
            {reception ? (chat.receptionBackLabel ?? chat.backLabel) : chat.backLabel}
          </button>
          <p
            className="mt-3 min-w-0 truncate text-center font-serif text-sm transition-colors duration-300"
            style={{ color: titleColor }}
          >
            {s.chatSceneLine(chat.displayName ?? chat.character, scene.day, s.phase(scene.phase), scene.location)}
          </p>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="mt-3 shrink-0 rounded-full bg-black/30 px-4 py-1.5 text-sm text-[#f5ecdc] backdrop-blur transition-colors hover:bg-black/45"
          >
            {chat.historyLabel}
          </button>
        </div>

        {/* 脸占上半部。气泡槽高固定、底边贴输入框：气泡向上长
            但顶边最高也停在下巴下方、留一截脖子（碰到下巴就
            太高了），槽高足够整段完整显示，只有极长回复才在
            气泡内平滑滚动；短回复贴着输入框，不在中间留一截空。 */}
        <div className="min-h-[34svh] flex-1" />

        {/* 表情文字槽（气泡上方）：只在基准图已覆盖、或没有生成
            占位时用；默认层带占位按钮时表情文字在按钮上方
            （见上方占位块），这里不重复。有表情套时整槽不存在。 */}
        {Object.keys(chat.expressions ?? {}).length === 0 &&
          !(portraitOffer && !portraitUrl && journeyId) && (
          <EmotionLine
            language={ui.language}
            emotion={emotion}
            overPortrait={!!portraitUrl}
            dimColor={stageDim}
          />
        )}

        <div className="mx-auto w-full max-w-2xl px-5 pb-safe sm:px-8">
          <div className="flex h-[27svh] items-end">
          {pendingText && mood === "waiting" ? (
            /* 等她回复时先不显示她的气泡：你刚说的话以砖红气泡
               独立显示在槽里右侧，回复一开始她的气泡再衔接进来，
               两者不重叠。key 不同是让两个气泡各自挂载：共用
               DOM 节点时，场景主题的全局颜色过渡会把点缀色底
               和白字慢慢褪到她的气泡上，出现时先是一块粉。 */
            <div key="pending" role="status" className="flex w-full justify-end">
              <p
                className="line-clamp-3 max-w-[84%] overflow-hidden rounded-[18px] rounded-br-[5px] px-[15px] py-[9px] text-sm leading-relaxed [overflow-wrap:anywhere]"
                style={{ background: accent, color: onAccent }}
              >
                {pendingText}
              </p>
            </div>
          ) : (
          <div
            key="reply"
            ref={bubbleRef}
            aria-live="polite"
            onClick={stopSpeaking}
            className="max-h-full w-full overflow-y-auto scroll-smooth rounded-[18px] px-5 py-3.5 text-left [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{
              // 原来的半透明暖白玻璃：她被盖住的裙身轮廓透得出来，
              // 文字靠玻璃底衬可读，不靠把底压实。brightness 抬一档
              // 是因为这里底是剧情场景（夜里偏暗），独立聊天空间的
              // 白厅不需要。
              background: glassBg,
              border: darkGlass ? "1px solid rgba(255,240,220,0.32)" : "1px solid rgba(255,255,255,0.75)",
              backdropFilter: glassFilter,
              WebkitBackdropFilter: glassFilter,
              boxShadow: "0 10px 30px rgba(96,76,52,0.10), inset 0 1px 0 rgba(255,255,255,0.7)",
            }}
          >
            {mood === "waiting" ? (
              <span role="status" aria-label={chat.waitingLine} className="font-serif text-[17px]" style={{ color: darkGlass ? "#d8c3a5" : "#a08a6c" }}>
                <span className="pulse-dot">·</span>
                <span className="pulse-dot" style={{ animationDelay: "0.2s" }}>·</span>
                <span className="pulse-dot" style={{ animationDelay: "0.4s" }}>·</span>
              </span>
            ) : (
              <p className="font-serif text-[17px] leading-[1.85]" style={{ color: glassText }}>
                {lines.map((line, i) => (
                  <span
                    key={i}
                    className={
                      supplementWaiting
                        || (mood === "speaking" && i < lines.length - 1)
                        ? "opacity-70" : undefined
                    }
                  >
                    {line}
                  </span>
                ))}
                {supplementWaiting && (
                  <span role="status" aria-label={chat.waitingLine}>
                    <span className="pulse-dot">·</span>
                    <span className="pulse-dot" style={{ animationDelay: "0.2s" }}>·</span>
                    <span className="pulse-dot" style={{ animationDelay: "0.4s" }}>·</span>
                  </span>
                )}
              </p>
            )}
          </div>
          )}
          </div>

          {error && (
            <div role="status" className="mt-3 flex w-fit items-center gap-4 rounded-full bg-black/35 px-4 py-2 text-sm text-[#ffd9c9] backdrop-blur">
              <p>{error}</p>
              {failed && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                  if (failed.supplement) {
                    const { supplement, baseSegments } = failed;
                    setFailed(null);
                    setError("");
                    void runSupplements(supplement, baseSegments ?? []);
                  } else {
                    submit(failed.message, failed.turnId);
                  }
                }}
                  className="shrink-0 rounded-full border border-white/40 px-4 py-1.5 text-[#f5ecdc] disabled:opacity-50"
                >
                  {chat.retryLabel}
                </button>
              )}
            </div>
          )}

          {/* 输入区与独立聊天空间同一形态：输入框和发送圆钮同在
              一个玻璃胶囊里，圆钮是她唇上的砖红。聚焦高亮加在
              整个胶囊的外边缘（黄铜边 + 外光晕），文本框本身
              不带边框——宿主给输入框的矩形焦点框用 ! 去掉。 */}
          <div className="relative py-4">
            <form
              onSubmit={onSubmit}
              className="flex items-center gap-1 rounded-full border border-white/60 p-[5px] shadow-[0_10px_30px_rgba(96,76,52,0.16),inset_0_1px_0_rgba(255,255,255,0.65)] transition-[border-color,box-shadow] duration-200 focus-within:border-[#b08d57] focus-within:shadow-[0_10px_30px_rgba(96,76,52,0.16),inset_0_1px_0_rgba(255,255,255,0.65),0_0_0_3px_rgba(176,141,87,0.22)]"
              style={{
                background: glassBg,
                backdropFilter: glassFilter,
                WebkitBackdropFilter: glassFilter,
              }}
            >
              <label htmlFor="chat-input" className="sr-only">
                {chat.inputLabel}
              </label>
              <input
                id="chat-input"
                {...FIELDS.chatTurn.message}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  // 输入法选词的回车不发送。
                  if (e.key === "Enter" && e.nativeEvent.isComposing) e.preventDefault();
                }}
                disabled={inputLocked}
                placeholder={inputLocked
                  ? `${stagePlaceholder}${".".repeat(waitDots)}`
                  : chat.inputPlaceholder}
                enterKeyHint="send"
                autoComplete="off"
                className={`h-11 min-w-0 flex-1 rounded-full border-0! bg-transparent! pr-2 pl-4 text-base shadow-none! outline-none! focus:border-0! focus:shadow-none! focus:outline-none! focus-visible:outline-none! disabled:cursor-default disabled:opacity-100 ${darkGlass ? "text-[#f7ecd9] placeholder:text-[#cdb693]" : "text-[#453a2e] placeholder:text-[#6f5738]"}`}
              />
              {canStop ? (
                <button
                  key="stop"
                  type="button"
                  onClick={stopSpeaking}
                  aria-label={chat.stopLabel ?? s.stopHer}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition-transform active:scale-95"
                  style={{ background: accent, color: onAccent }}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[22px] w-[22px] fill-current">
                    <rect x="5.5" y="5.5" width="13" height="13" rx="3" />
                  </svg>
                </button>
              ) : (
                <button
                  key="send"
                  type="submit"
                  disabled={!hasDraft || inputLocked}
                  aria-label={chat.sendLabel}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full transition-[background-color,color,transform] active:scale-95 disabled:cursor-default disabled:active:scale-100"
                  style={
                    !hasDraft || inputLocked
                      ? { background: "rgba(120,100,76,0.08)", color: darkGlass ? "#b3a58c" : "#8a7f70" }
                      : { background: accent, color: onAccent }
                  }
                >
                  <svg
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    className="h-[22px] w-[22px] fill-none stroke-current"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 19V6M6.5 11 12 5.5 17.5 11" />
                  </svg>
                </button>
              )}
            </form>
          </div>
        </div>
      </div>

      {historyOpen && (
        <div className="absolute inset-0 z-10 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-label={chat.historyLabel}>
          <div className="flex max-h-[78svh] w-full max-w-2xl flex-col rounded-t-3xl bg-[#fffaf0] px-5 text-[#2b2118] sm:rounded-3xl sm:px-7">
            <div className="flex shrink-0 items-center justify-between py-4">
              <h2 className="font-serif text-lg font-black">{chat.historyLabel}</h2>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label={s.closeHistory}
                className="rounded-full border border-[#dcc9a3] px-3.5 py-1.5 text-sm text-[#7a6248]"
              >
                {s.close}
              </button>
            </div>
            <div ref={historyRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto pb-safe">
              {messages.length === 0 && (
                <p className="py-8 text-center font-serif text-sm text-[#8a7554]">
                  {s.noHistory}
                </p>
              )}
              {messages.map((m) => (
                <div key={m.id} className={m.role === "guest" ? "text-right" : "text-left"}>
                  <p className="text-[11px] tracking-wide text-[#8a7554]">
                    {m.role === "guest" ? journey.guestName : (chat.displayName ?? chat.character)}
                    {" · "}{s.historyDayPhase(m.day, s.phase(m.phase), m.location)}
                  </p>
                  {m.role === "guest" ? (
                    <p
                      className="mt-1 inline-block max-w-[84%] rounded-[18px] rounded-br-[5px] px-[15px] py-[9px] text-left text-sm leading-relaxed [overflow-wrap:anywhere]"
                      style={{ background: accent, color: onAccent }}
                    >
                      {m.text}
                    </p>
                  ) : (
                    <p className="mt-0.5 font-serif text-[15px] leading-relaxed">
                      {messageSegments(m).map((s) => s.text).join("")}
                    </p>
                  )}
                  {m.role === "character" && (m.segments?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryOpen(false);
                        void saySegments(messageSegments(m));
                      }}
                      className="mt-1 text-xs text-[#a35d2a] underline-offset-4 hover:underline"
                    >
                      {s.replayHer}
                    </button>
                  )}
                </div>
              ))}
              <div className="pb-6" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* 表情文字：当前一句淡入、上一句淡出，交叉约 800ms，与表情图
   切换同一节奏。基准图覆盖默认层时字压在图上，改奶油字加柔影
   保证可读；在默认层上用时段主题的次级字色。 */
function EmotionLine({
  language,
  emotion,
  overPortrait,
  dimColor,
}: {
  language?: string;
  emotion: Emotion;
  overPortrait: boolean;
  dimColor?: string;
}) {
  const [shown, setShown] = useState<{ cur: Emotion; prev: Emotion | null }>({
    cur: emotion, prev: null,
  });
  useEffect(() => {
    setShown((s) => (s.cur === emotion ? s : { cur: emotion, prev: s.cur }));
  }, [emotion]);
  const line = (e: Emotion, cls: string) => {
    const text = stringsFor(language).emotionLines[e];
    if (!text) return null;
    return (
      <p
        key={`${e}-${cls}`}
        className={`${cls} absolute inset-x-0 text-center font-serif text-sm tracking-[0.3em]`}
        style={{
          color: overPortrait ? "#f8f1e2" : (dimColor ?? "#8a7a63"),
          textShadow: overPortrait ? "0 1px 10px rgba(30,20,12,0.55)" : undefined,
        }}
      >
        {text}
      </p>
    );
  };
  return (
    <div className="relative mx-auto h-7 w-full max-w-2xl shrink-0" aria-hidden="true">
      {shown.prev && line(shown.prev, "emotion-line-out")}
      {line(shown.cur, "emotion-line-in")}
    </div>
  );
}

/* ================= 默认排版层 =================
   无预设形象时的完整画面：pack 时段氛围渐变打底，角色名字衬线
   大字占上半部（海报字），名字下一行身份或状态。不是缺图占位，
   是另一种呈现；有图时图盖在它上面。 */

function ChatDefaultLayer({
  ui,
  chat,
  scene,
  identity,
  present,
  darkBackdrop,
}: {
  ui: PackUi;
  chat: ChatUi;
  scene: { day: number; phase: string; location: string; sceneTitle: string };
  identity: string;
  present: boolean;
  /** 配了 backdrop 时它的明暗（背景就是它，字色与它成对）；
   *  没配为 null，背景是场景主题渐变，字色用主题变量成对。 */
  darkBackdrop: boolean | null;
}) {
  const theme = resolveSceneTheme(ui, scene.location, scene.phase);
  const vars = theme.vars as Record<string, string>;
  const nameColor = darkBackdrop === null
    ? vars["--text"]
    : darkBackdrop ? TITLE_LIGHT : TITLE_DARK;
  const subColor = darkBackdrop === null
    ? vars["--dim"]
    : darkBackdrop ? "#cdb693" : "#7d6a4c";
  // 点缀优先角色标志色：主题 accent 随场景时段变，压在固定
  // backdrop 上可能同色消失（如亮色主题的深蓝 accent 压深底）。
  const accent = chat.accent ?? vars["--accent"];
  const darkStage = darkBackdrop ?? !theme.bright;
  const name = chat.displayName ?? chat.character;
  const s = stringsFor(ui.language);
  const subline = present
    ? identity
    : identity
      ? s.notBesideIdentity(identity)
      : s.notBesideRemote;
  return (
    <div
      className="absolute inset-0 overflow-hidden"
      aria-hidden="true"
      style={{
        background: chat.backdrop ??
          `linear-gradient(180deg, ${vars["--surface-2"]} 0%, ${vars["--bg"]} 55%, ${vars["--surface"]} 100%)`,
      }}
    >
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(ellipse 90% 55% at 50% 30%, ${accent}26, transparent 70%)`,
        }}
      />
      <div className="relative flex h-full flex-col items-center px-8 pt-[16svh] text-center">
        <p
          className="font-serif font-black leading-[1.15] tracking-wide [overflow-wrap:anywhere]"
          style={{
            color: nameColor,
            opacity: 0.88,
            fontSize: "clamp(42px, 12vw, 76px)",
            textShadow: darkStage
              ? "0 2px 18px rgba(0,0,0,0.35)"
              : "0 1px 0 rgba(255,255,255,0.35)",
          }}
        >
          {name}
        </p>
        {subline && (
          <p
            className="mt-4 max-w-md font-serif text-sm leading-relaxed tracking-widest"
            style={{ color: subColor }}
          >
            {subline}
          </p>
        )}
        <div
          className="mt-6 h-px w-16"
          style={{ background: accent, opacity: 0.55 }}
        />
      </div>
    </div>
  );
}

/* ================= 近景人物层 =================
   WebGL 位移场局部形变：呼吸时肩颈微升、头带延迟轻晃、裙身滞后，
   位移 1-2px 量级，相位连续无循环接缝；眨眼用闭眼帧的眼部区域
   羽化叠加；表情切换在 shader 里纯交叉淡化（逐句、thinking
   与回落平静统一约 800ms，不伴随眨眼）；
   近景图按人脸锚点对齐旧方形构图——
   眼睛落点与气泡相对位置不变，衣裙自然向下续到气泡与输入框
   之后；素材比例走 framing.aspect（默认竖图 1088×2368、
   玛莲娜半身图 1010×1177 都按真实比例，绝不拉伸），图外区域
   由原图边缘像素延展渐糊补满。
   WebGL 不可用或减少动效时静态图照常显示。 */

const VERT = `
attribute vec2 aPos;
varying vec2 vP;
void main() {
  vP = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG = `
precision highp float;
varying vec2 vP;
uniform sampler2D uTexA;
uniform sampler2D uTexB;
uniform sampler2D uTexC;
uniform sampler2D uTexTo;
uniform sampler2D uClosed;
uniform vec4 uRect;
uniform vec3 uWeights;
uniform float uFade;
uniform float uBreath;
uniform float uBreathLate;
uniform float uSway;
uniform float uSkirt;
uniform float uAmp;
uniform float uBlink;
uniform vec4 uEye1;
uniform vec4 uEye2;
uniform float uBandShift;
uniform float uFit;

float band(float v, float a, float b, float c, float d) {
  return smoothstep(a, b, v) * smoothstep(d, c, v);
}

void main() {
  vec2 uv = (vP - uRect.xy) / uRect.zw;
  vec2 cuv = clamp(uv, vec2(0.0), vec2(1.0));
  float dist = length(uv - cuv);
  float v = cuv.y;
  // 竖图 UV：脸在上部（发顶 0.02、眼 0.21-0.23、下巴 0.36），
  // 衣领 0.39-0.44，肩 0.44-0.52，胸 0.50-0.65。分带与幅度
  // 对照独立聊天空间的 PersonCanvas：头整块刚性微晃
  // （下巴以上权重全满、颈部渐变，不让下颌滞后额头剪切脸），
  // 呼吸扩胸只在胸带、肩颈纵向微升，滞后摆动在裙身下部
  // （远离脸，不在发顶与脸互相剪切），底部固定。
  // 分带按默认竖图定的解剖位置；另一位角色的构图整体上下
  // 错开时，uBandShift 把分带跟着她的下巴/衣领/胸带一起移。
  float bv = v - uBandShift;
  float wHead = smoothstep(0.44, 0.34, bv);
  float wChest = band(bv, 0.46, 0.54, 0.64, 0.74);
  float wShoulder = band(bv, 0.40, 0.46, 0.52, 0.60);
  float wSkirt = smoothstep(0.62, 0.80, bv) * smoothstep(1.0, 0.92, bv);
  float anchor = smoothstep(0.98, 0.88, v);

  float dx = (cuv.x - 0.52) * 0.010 * wChest * uBreath
    + uSway * 0.0018 * wHead
    - (bv - 0.38) * 1.4 * 0.0027 * uSway * wHead
    + uSkirt * 0.0016 * wSkirt
    + uSkirt * 0.0005 * wChest;
  float dy = -0.0011 * wShoulder * uBreath
    - 0.0009 * wHead * uBreathLate
    - 0.0004 * wChest * uBreath;
  vec2 suv = cuv - vec2(dx, dy) * uAmp * anchor;

  vec4 base = texture2D(uTexA, suv) * uWeights.x
    + texture2D(uTexB, suv) * uWeights.y
    + texture2D(uTexC, suv) * uWeights.z;
  vec4 col = mix(base, texture2D(uTexTo, suv), uFade);

  if (uBlink > 0.001) {
    // 双眼各自一个羽化椭圆，只盖眼部。中心按中性帧实测：她头
    // 微倾，右眼（观者左）虹膜中心 (0.347, 0.225)、左眼
    // (0.539, 0.209)，眼裂中心略偏外侧，遮罩中心取两者之间，
    // 保证内外眼角都在全强度区内、闭合时不残留眼白。羽化只在
    // 外圈一小段；闭眼帧以中性帧为底合成、眼部校过色，遮罩
    // 边缘与中性皮肤同色，不留色差接缝。
    vec2 e1 = (suv - uEye1.xy) / uEye1.zw;
    vec2 e2 = (suv - uEye2.xy) / uEye2.zw;
    float mask = max(smoothstep(1.0, 0.72, length(e1)), smoothstep(1.0, 0.72, length(e2)));
    vec3 closed = texture2D(uClosed, suv).rgb;
    col.rgb = mix(col.rgb, closed, uBlink * mask);
  }

  // 图内直接输出：延展模糊的九次采样只在图外窄带算，
  // 全屏每像素都算会拖帧率、小动作跟着一顿一顿。
  if (dist < 0.001) {
    gl_FragColor = vec4(col.rgb, 1.0);
    return;
  }
  // 图外区域（手机 cover 时几乎不存在；桌面竖图两侧是宽带）：
  // 边缘像素向外延展渐糊，与原图同源；不做椭圆羽化（会在她
  // 周围形成光圈）。模糊半径随距离长大，宽带上金边/发丝这类
  // 高对比边缘被真正糊开，不拉成横向丝线。
  float r = min(dist * 0.9, 0.35);
  vec3 ext = texture2D(uTexTo, cuv).rgb * 4.0
    + texture2D(uTexTo, clamp(cuv + vec2(r, 0.0), vec2(0.0), vec2(1.0))).rgb * 2.0
    + texture2D(uTexTo, clamp(cuv - vec2(r, 0.0), vec2(0.0), vec2(1.0))).rgb * 2.0
    + texture2D(uTexTo, clamp(cuv + vec2(0.0, r), vec2(0.0), vec2(1.0))).rgb * 2.0
    + texture2D(uTexTo, clamp(cuv - vec2(0.0, r), vec2(0.0), vec2(1.0))).rgb * 2.0
    + texture2D(uTexTo, clamp(cuv + vec2(r, r), vec2(0.0), vec2(1.0))).rgb
    + texture2D(uTexTo, clamp(cuv + vec2(-r, r), vec2(0.0), vec2(1.0))).rgb
    + texture2D(uTexTo, clamp(cuv + vec2(r, -r), vec2(0.0), vec2(1.0))).rgb
    + texture2D(uTexTo, clamp(cuv + vec2(-r, -r), vec2(0.0), vec2(1.0))).rgb;
  ext /= 16.0;
  // 离图越远越柔、越沉：整图入画时图下方是大片延展区，
  // 压暗成背景影子，不让裙摆颜色拉成竖条纹；窄带延展
  // （贴脸构图）dist 很小，几乎不受影响。
  ext *= mix(1.0, 0.32, smoothstep(0.02, 0.30, dist));
  float inside = 1.0 - smoothstep(0.0, 0.025, dist);
  // 整图入画模式图外是大片区域：边缘延展只留一圈过渡，
  // 再远淡出到 DOM 层同图虚化铺底，不拉丝。贴脸构图
  // uFit=0，延展照常不透明补满窄带。
  float alpha = mix(1.0, 1.0 - smoothstep(0.0, 0.055, dist), uFit);
  gl_FragColor = vec4(mix(ext, col.rgb, inside), alpha);
}
`;

function ChatPerson({
  chat,
  packId,
  emotion,
  speaking,
  idle,
  expressionUrl,
}: {
  chat: ChatUi;
  packId: string;
  emotion: Emotion;
  speaking: boolean;
  idle: boolean;
  expressionUrl: (e: Emotion) => string | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [glActive, setGlActive] = useState(false);
  const propsRef = useRef({ emotion, speaking, idle });
  propsRef.current = { emotion, speaking, idle };
  // 表情切换 = 800ms 纯平滑渐变，不伴随眨眼。fadeRef 记
  // 进行中的渐变：base 是当前画面实际的混合（至多三张带权重，
  // 中途改目标就把这一刻的混合折成新 base，不跳变），to 是
  // 目标脸。
  const fadeRef = useRef<{
    base: { emotion: Emotion; weight: number }[];
    to: Emotion; start: number; dur: number;
  }>({ base: [{ emotion, weight: 1 }], to: emotion, start: 0, dur: 1 });

  useEffect(() => {
    const prev = fadeRef.current;
    if (prev.to === emotion) return;
    const now = performance.now();
    const t = Math.min(1, Math.max(0, (now - prev.start) / prev.dur));
    const sm = t * t * (3 - 2 * t);
    const weights = new Map<Emotion, number>();
    for (const b of prev.base) {
      weights.set(b.emotion, (weights.get(b.emotion) ?? 0) + b.weight * (1 - sm));
    }
    weights.set(prev.to, (weights.get(prev.to) ?? 0) + sm);
    const kept = [...weights.entries()]
      .filter(([, w]) => w > 0.001)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    const total = kept.reduce((sum, [, w]) => sum + w, 0) || 1;
    fadeRef.current = {
      base: kept.map(([e, w]) => ({ emotion: e, weight: w / total })),
      to: emotion, start: now, dur: EXPRESSION_FADE,
    };
  }, [emotion]);

  // 静态回退（无 WebGL）走同一套：新表情图 CSS 交叉淡化
  // 800ms，不伴随眨眼；减少动效时直接换图（expr-fade 在
  // theme.css 里对减少动效关掉）。

  // 十一张图提前解码：渐变开始时新脸必须已经就绪，
  // 静态回退与减少动效的直接换图也靠它不闪白。
  useEffect(() => {
    for (const e of EMOTIONS) {
      const url = expressionUrl(e);
      if (url) {
        const img = new Image();
        img.src = url;
        img.decode?.().catch(() => { /* 加载兜底 */ });
      }
    }
    const closed = packAssetUrl(packId, chat.closedEyes);
    if (closed) {
      const img = new Image();
      img.src = closed;
      img.decode?.().catch(() => { /* 加载兜底 */ });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const gl = canvas.getContext("webgl", {
      alpha: true, premultipliedAlpha: false, antialias: false,
    });
    if (!gl) return;

    let disposed = false;
    let raf = 0;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG);
    const prog = gl.createProgram();
    if (!vs || !fs || !prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const uni = (name: string) => gl.getUniformLocation(prog, name);
    const u = {
      texA: uni("uTexA"), texB: uni("uTexB"), texC: uni("uTexC"), texTo: uni("uTexTo"),
      closed: uni("uClosed"), rect: uni("uRect"), weights: uni("uWeights"),
      fade: uni("uFade"), breath: uni("uBreath"), breathLate: uni("uBreathLate"),
      sway: uni("uSway"), skirt: uni("uSkirt"), amp: uni("uAmp"), blink: uni("uBlink"),
      eye1: uni("uEye1"), eye2: uni("uEye2"), bandShift: uni("uBandShift"),
      fit: uni("uFit"),
    };
    // 构图锚点按角色配置（缺省为默认竖图实测值）：眨眼遮罩中心贴
    // 她的虹膜，分带跟着她的解剖位置走。
    const framing = chat.framing;
    const eye1 = framing?.blinkEyes?.[0] ?? [0.340, 0.225, 0.057, 0.021];
    const eye2 = framing?.blinkEyes?.[1] ?? [0.538, 0.209, 0.063, 0.021];
    gl.uniform4f(u.eye1, eye1[0]!, eye1[1]!, eye1[2]!, eye1[3]!);
    gl.uniform4f(u.eye2, eye2[0]!, eye2[1]!, eye2[2]!, eye2[3]!);
    gl.uniform1f(u.bandShift, framing?.bandShift ?? 0);
    gl.uniform1f(u.fit,
      framing?.fitHeight != null && framing?.fitWidth != null &&
      framing?.centerX != null && framing?.topRatio != null ? 1 : 0);
    gl.uniform1i(u.texA, 0);
    gl.uniform1i(u.texB, 1);
    gl.uniform1i(u.texC, 2);
    gl.uniform1i(u.texTo, 3);
    gl.uniform1i(u.closed, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const textures = new Map<string, WebGLTexture>();
    const loadTexture = (key: string, src: string | null) => {
      if (!src) return;
      const img = new Image();
      img.onload = () => {
        if (disposed) return;
        const tex = gl.createTexture();
        if (!tex) return;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        textures.set(key, tex);
      };
      img.src = src;
      // 十一张竖图提前解码，逐句切表情时纹理已就绪。
      img.decode?.().catch(() => { /* onload 兜底 */ });
    };
    for (const e of EMOTIONS) loadTexture(e, expressionUrl(e));
    loadTexture("closed", packAssetUrl(packId, chat.closedEyes));

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      const w = Math.max(1, Math.round(parent.clientWidth * dpr));
      const h = Math.max(1, Math.round(parent.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        gl.viewport(0, 0, w, h);
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (canvas.parentElement) observer.observe(canvas.parentElement);

    let breathPhase = Math.random() * Math.PI * 2;
    let swayPhase = Math.random() * Math.PI * 2;
    let period = 4.2;
    let amp = 1;
    let nextBlinkAt = performance.now() + 6000 + Math.random() * 4000;
    let blinkStart = -1;
    let doubleBlink = false;
    let last = performance.now();
    let active = false;

    const blinkValue = (now: number): number => {
      if (blinkStart < 0) return 0;
      const t = now - blinkStart;
      if (t < 0) return 0;
      // 整次约 340ms：闭合与睁开都放缓，全闭多停一拍——240ms
      // 的利落眨法在她脸上像闪一下，沉静些更配她的气质。
      if (t < BLINK_CLOSE) return t / BLINK_CLOSE;
      if (t < BLINK_CLOSE + BLINK_HOLD) return 1;
      if (t < BLINK_CLOSE + BLINK_HOLD + BLINK_OPEN) {
        return 1 - (t - BLINK_CLOSE - BLINK_HOLD) / BLINK_OPEN;
      }
      blinkStart = -1;
      if (doubleBlink) {
        doubleBlink = false;
        blinkStart = now + 450 + Math.random() * 150;
      }
      return 0;
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const { emotion: emo, speaking: spk, idle: isIdle } = propsRef.current;
      const fade = fadeRef.current;
      // 纹理没到齐不冻结画面：目标表情还没加载完时暂停渐变
      // 的时钟、继续画当前混合（呼吸照常），到了再走，不先
      // 冻住再跳。闭眼帧没到只是暂时不眨。
      const texNeutral = textures.get("neutral");
      if (!texNeutral) return;
      const texToReal = textures.get(fade.to);
      if (!texToReal) {
        fade.start += dt * 1000;
      }
      const baseTex = [0, 1, 2].map((i) => {
        const entry = fade.base[i];
        return entry ? (textures.get(entry.emotion) ?? texNeutral) : texNeutral;
      });
      const texTo = texToReal ?? baseTex[0] ?? texNeutral;
      const texClosed = textures.get("closed");
      const baseWeights = [0, 1, 2].map((i) => fade.base[i]?.weight ?? 0);

      const targetPeriod = emo === "sleepy" ? 5.6 : spk ? 3.4 : 4.2;
      const targetAmp = emo === "sleepy" ? 1.35 : spk ? 1.12 : 1;
      const ease = 1 - Math.exp(-dt * 1.6);
      period += (targetPeriod - period) * ease;
      amp += (targetAmp - amp) * ease;
      breathPhase += (dt * Math.PI * 2) / period;
      swayPhase += (dt * Math.PI * 2) / 8.4;

      // 眨眼只在安静待机：平静表情、渐变已完成且 idle 时，
      // 6–10 秒一次、整次约 340ms。表情切换（逐句、thinking、
      // 停留后回落平静）只走 800ms 渐变，不伴随眨眼；不在
      // 待机条件时取消进行中的眨眼并重置计时，回到平静待机
      // 后重新起算，不紧接着补眨一次。
      let blink = 0;
      const fadeDone = now - fade.start >= fade.dur;
      const canBlink =
        isIdle && emo === "neutral" && fade.to === "neutral" && fadeDone;
      if (!canBlink) {
        blinkStart = -1;
        doubleBlink = false;
        nextBlinkAt = now + 6000 + Math.random() * 4000;
      } else if (blinkStart < 0 && now >= nextBlinkAt) {
        blinkStart = now;
        doubleBlink = Math.random() < 0.06;
        nextBlinkAt = now + 6000 + Math.random() * 4000;
      }
      blink = blinkValue(now);

      // 近景图位置：以旧方形构图为基准对齐人脸——旧图宽
      // min(122vw, 88svh)、顶边下移 7% 视口高，头发占图宽 50.1%、
      // 左眼（观者右）在图内 (0.571, 0.399)；默认竖图头发占
      // 图宽 57.4%、左眼在 (0.537, 0.207)、高宽比 2368/1088。
      // 按 widthRatio 缩放并让眼睛落点重合，脸的大小位置与气泡
      // 相对关系不变。素材高宽比走 framing.aspect（缺省默认竖图
      // 竖图）：接近方形的半身图（玛莲娜 1010×1177）按真实比例
      // 显示，绝不拉伸人物凑竖幅；图外区域由 shader 边缘延展
      // 渐糊补满。anchorShiftY 把眼睛锚点整体上下移（视口高
      // 比例），半身图上提一点，头顶留呼吸、气泡不碰脸。
      const parent = canvas.parentElement;
      const cw = parent?.clientWidth ?? 1;
      const ch = parent?.clientHeight ?? 1;
      const sqW = Math.min(cw * 1.22, ch * 0.88);
      const framing = chat.framing;
      const aspect = framing?.aspect ?? (2368 / 1088);
      let dispWpx = sqW * (framing?.widthRatio ?? (0.501 / 0.574));
      let dispHpx = dispWpx * aspect;
      const eyeX = (cw - sqW) / 2 + 0.571 * sqW;
      const eyeY = ch * (0.07 + (framing?.anchorShiftY ?? 0)) + 0.399 * sqW;
      let ox = (eyeX - (framing?.eyeX ?? 0.537) * dispWpx) / cw;
      let oy = (eyeY - (framing?.eyeY ?? 0.207) * dispHpx) / ch;
      // 整图入画模式：素材本身是完整构图（3:4 半身像）时不再按
      // 眼睛锚点放大贴脸——显示尺寸同时受视口高/宽上限约束，
      // 整张图完整入画（腰带裙摆都在气泡上方），图外由 shader
      // 边缘延展补满。手机与桌面同一套上限，构图一致。
      if (
        framing?.fitHeight != null && framing?.fitWidth != null &&
        framing?.centerX != null && framing?.topRatio != null
      ) {
        dispHpx = Math.min(ch * framing.fitHeight, cw * framing.fitWidth * aspect);
        dispWpx = dispHpx / aspect;
        ox = framing.centerX - dispWpx / cw / 2;
        oy = framing.topRatio;
      }
      const dispW = dispWpx / cw;
      const dispH = dispHpx / ch;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, baseTex[0] ?? texTo);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, baseTex[1] ?? texTo);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, baseTex[2] ?? texTo);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, texTo);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, texClosed ?? texTo);
      gl.uniform4f(u.rect, ox, oy, dispW, dispH);
      gl.uniform3f(u.weights, baseWeights[0] ?? 1, baseWeights[1] ?? 0, baseWeights[2] ?? 0);
      const fadeT = Math.min(1, Math.max(0, (now - fade.start) / fade.dur));
      gl.uniform1f(u.fade, fadeT * fadeT * (3 - 2 * fadeT));
      gl.uniform1f(u.breath, Math.sin(breathPhase));
      gl.uniform1f(u.breathLate, Math.sin(breathPhase - 0.7));
      gl.uniform1f(u.sway, Math.sin(swayPhase));
      gl.uniform1f(u.skirt, Math.sin(swayPhase - 1.1));
      gl.uniform1f(u.amp, amp);
      const blinkClamped = texClosed ? Math.min(1, Math.max(0, blink)) : 0;
      gl.uniform1f(u.blink, blinkClamped * blinkClamped * (3 - 2 * blinkClamped));
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (!active) {
        active = true;
        setGlActive(true);
      }
    };
    raf = requestAnimationFrame(frame);

    const onLost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      setGlActive(false);
    };
    canvas.addEventListener("webglcontextlost", onLost);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", onLost);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const staticUrl = expressionUrl(emotion);
  const neutralUrl = expressionUrl("neutral") ?? staticUrl;
  const framing = chat.framing;
  const widthRatio = framing?.widthRatio ?? (0.501 / 0.574);
  const aspect = framing?.aspect ?? (2368 / 1088);
  const anchorShiftY = framing?.anchorShiftY ?? 0;
  // 整图入画模式与 shader 同公式：高受 fitHeight、宽受 fitWidth
  // 双上限，中心与顶边按视口比例落点，整张图完整入画。
  const fitMode =
    framing?.fitHeight != null && framing?.fitWidth != null &&
    framing?.centerX != null && framing?.topRatio != null;
  const staticStyle = fitMode
    ? {
        width: `min(${framing.fitWidth! * 100}vw, calc(${framing.fitHeight! * 100}svh / ${aspect}))`,
        left: `${framing.centerX! * 100}%`,
        top: `${framing.topRatio! * 100}svh`,
        transform: "translateX(-50%)",
      }
    : {
        width: `calc(min(122vw, 88svh) * ${widthRatio})`,
        left: `calc(50% - min(122vw, 88svh) / 2 + min(122vw, 88svh) * 0.571 - min(122vw, 88svh) * ${widthRatio} * ${framing?.eyeX ?? 0.537})`,
        top: `calc(${(0.07 + anchorShiftY) * 100}svh + min(122vw, 88svh) * 0.399 - min(122vw, 88svh) * ${widthRatio} * ${aspect} * ${framing?.eyeY ?? 0.207})`,
      };
  return (
    <div className="absolute inset-0" aria-hidden="true">
      {/* 静态回退（无 WebGL / 减少动效 / 纹理加载中）：同一张竖图
          按与 shader 相同的人脸锚点公式定位，虚化放大层填顶边窄带。 */}
      {neutralUrl && (!glActive || fitMode) && (
        <img
          src={neutralUrl}
          alt=""
          className="absolute inset-0 h-full w-full scale-110 object-cover"
          style={{ filter: `blur(34px) brightness(${fitMode ? 0.82 : 0.97}) saturate(1.02)` }}
        />
      )}
      {staticUrl && !glActive && (
        <>
          {/* 平静帧垫底，当前表情叠上交叉淡化（逐句、thinking
              与回落统一 800ms，与 shader 同一节奏，不眨眼）。 */}
          {neutralUrl && emotion !== "neutral" && (
            <img
              src={neutralUrl}
              alt=""
              className="absolute object-cover"
              style={staticStyle}
            />
          )}
          <img
            key={emotion}
            src={staticUrl}
            alt=""
            className="expr-fade absolute object-cover"
            style={{
              ...staticStyle,
              animationDuration: `${EXPRESSION_FADE}ms`,
            }}
          />
        </>
      )}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <span className="sr-only" role="img" aria-label={chat.alt} />
    </div>
  );
}
