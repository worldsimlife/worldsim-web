import { memo, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { chatUiFor, scopedStorageKey, type PackUi } from "./pack-ui";
import { packAssetUrl } from "./pack-assets";
import { ChatView } from "./Chat";
import { stringsFor } from "./i18n";
import { loadUiState, saveUiState } from "./ui-state";

const FIELDS = actionFields<typeof Actions>();

type TurnResult = ApiResponse<typeof api, "receptionTurn">;
type Draft = TurnResult["draft"];
type Message = {
  role: "receptionist" | "guest";
  text: string;
  /** 场景侧这句实际是谁说的（canonical name）；null 是纯叙事/行动
   *  演出。旧存档没有这个字段，就是接待者说的。玩家的话可以是
   *  对同行者说的，接待者也可以不接。 */
  speaker?: string | null;
  speakerLabel?: string | null;
};

type ReceptionUi = PackUi["reception"];

/** 旧版 localStorage 会话里客户端持有的接待者引擎状态；只在首次
 *  receptionTurn 时一次性迁入服务端会话，之后从本地删除。 */
interface LegacyReception {
  affinity: number;
  deviation: number;
  tier: "脚本" | "漂移" | "觉醒" | "变质";
  memories: string[];
}

/** 待处理轮次：发送后持久化，离开页面再回来靠 turnId 恢复生成中
 *  状态并续上结果，不必重输。失败轮次同样持久化，回来能看到
 *  失败与「再说一次」入口。 */
interface PendingTurn {
  message: string;
  turnCount: number;
  turnId: string;
}
interface FailedTurn extends PendingTurn {
  error: string;
}

interface Session {
  messages: Message[];
  draft: Draft;
  /** 服务端接待会话 id；接待者的好感/记忆与场景状态只存服务端。 */
  sessionId?: string;
  legacyReception?: LegacyReception;
  choices: string[];
  ready: boolean;
  impression: string;
  pendingTurn?: PendingTurn | null;
  failedTurn?: FailedTurn | null;
}

function newTurnId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `turn_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

// Scoped by deployment path: a sibling deployment of the same pack on
// this origin must not see this reception session (see pack-ui).
const storageKey = (prefix: string) => scopedStorageKey(prefix, "reception-v2");
const legacyStorageKey = (prefix: string) => scopedStorageKey(prefix, "reception-v1");

/** 错误文案只说中文、给可恢复路径；服务端英文校验信息不直接上屏。 */
function friendlyError(e: unknown, fallback: string): string {
  const msg = e instanceof Error ? e.message : "";
  return /[\u4e00-\u9fff]/.test(msg) ? msg : fallback;
}

/* 接待是剧情的第一场戏，不是流程：开场白与首轮选项由 pack 配置给出，
   然后停下来等玩家回应。 */
function openingSession(rc: ReceptionUi, hatRitual = false): Session {
  return {
    messages: [{ role: "receptionist", text: rc.opening }],
    draft: {
      guestName: "",
      // The hat field exists only when the pack declares the ritual
      // (theme hatLabels is the client-side declaration).
      ...(hatRitual ? { hat: null } : {}),
      identity: null,
      outfit: "",
      gear: [],
      gearExcluded: [],
      desireThreads: [],
      desire: "",
      desireResolved: false,
    },
    choices: rc.openingChoices,
    ready: false,
    impression: "无",
    pendingTurn: null,
    failedTurn: null,
  };
}

function loadSession(ui: PackUi): Session {
  const rc = ui.reception;
  const OPENING = openingSession(rc, !!ui.hatLabels);
  try {
    const raw = localStorage.getItem(storageKey(ui.storagePrefix)) ?? localStorage.getItem(legacyStorageKey(ui.storagePrefix));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Session> & {
        // Pre-rename stored sessions: ledger under angela/legacyAngela,
        // dialogue roles 'angela'. Reads accept them, writes are new.
        angela?: LegacyReception;
        legacyAngela?: LegacyReception;
        stage?: string;
        messages?: {
          role: string;
          text: string;
          speaker?: string | null;
          speakerLabel?: string | null;
        }[];
        draft?: Partial<Draft> & { desire?: string };
      };
      if (Array.isArray(parsed.messages) && parsed.messages.length > 0 && parsed.draft) {
        const { angela, legacyAngela, stage: _stage, ...rest } = parsed;
        const draft: Draft = {
          guestName: parsed.draft.guestName ?? "",
          ...(ui.hatLabels ? { hat: parsed.draft.hat ?? null } : {}),
          identity: parsed.draft.identity ?? null,
          outfit: parsed.draft.outfit ?? "",
          gear: parsed.draft.gear ?? [],
          gearExcluded: parsed.draft.gearExcluded ?? [],
          desireThreads: parsed.draft.desireThreads ?? [],
          // 旧版一句话欲望只作兼容迁入，服务端转成悬置线索。
          desire: parsed.draft.desire ?? "",
          desireResolved: false,
        };
        return {
          ...OPENING,
          ...rest,
          draft,
          // 上一版留下的空选项补齐，回到接待菜单就在。
          choices:
            Array.isArray(rest.choices) && rest.choices.length > 0
              ? rest.choices
              : rc.fallbackChoices,
          messages: (rest.messages ?? []).map((m) => ({
            role: m.role === "guest" ? "guest" as const : "receptionist" as const,
            text: m.text,
            ...(m.speaker !== undefined ? { speaker: m.speaker } : {}),
            ...(m.speakerLabel !== undefined
              ? { speakerLabel: m.speakerLabel }
              : {}),
          })),
          legacyReception: rest.legacyReception ?? legacyAngela ?? angela,
        };
      }
    }
  } catch {
    /* fall through */
  }
  return OPENING;
}

/** 单条消息：memo 化，打字与新消息追加时已渲染的不重排。 */
const MessageView = memo(function MessageView({
  message,
  latest,
  index,
  speakerName,
}: {
  message: Message;
  latest: boolean;
  index: number;
  speakerName: string;
}) {
  if (message.role === "receptionist") {
    const label =
      message.speakerLabel === undefined ? speakerName : message.speakerLabel;
    return (
      <div className={`scroll-mt-6 ${latest ? "fade-up" : ""}`} data-message-index={index}>
        {label && (
          <p className="text-[11px] font-bold tracking-[0.35em] text-[var(--rc-accent)]">{label}</p>
        )}
        {message.text.split(/\n\s*\n/).map((para, pi) => (
          <p key={pi} className="mt-2 font-serif text-[16px] leading-[1.95]">
            {para.trim()}
          </p>
        ))}
      </div>
    );
  }
  return (
    <div className="flex scroll-mt-6 justify-end" data-message-index={index}>
      <p className="max-w-[85%] rounded-2xl rounded-br-sm bg-[var(--rc-bubble)] px-4 py-2.5 font-serif text-[15px] leading-relaxed">
        {message.text}
      </p>
    </div>
  );
});

/* 接待场景与旅程场景是两个世界：
   接待页整体换成明亮的米白基调，她的形象与空间都按档案走。 */
export function ReceptionView({
  ui,
  packId,
  chatTargets = [],
  restoreChat,
  onBack,
  onDone,
}: {
  ui: PackUi;
  packId: string;
  /** 接待场景里在场且可聊的人（服务端按在场+exclude 算好下发）：
   *  接待者与同行者。一位直接进，多位点开选人，没有就不显示入口。 */
  chatTargets?: string[];
  restoreChat?: boolean;
  onBack: () => void;
  onDone: (id: string) => void;
}) {
  const s = stringsFor(ui.language);
  const rc = ui.reception;
  const heroUrl = packAssetUrl(packId, rc.heroAsset);
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session>(() => loadSession(ui));
  // 刷新无感：未发草稿与聊聊浮层随走随存（会话本身已持久化，
  // pendingTurn 恢复等待并续上结果）。
  const [savedUi] = useState(() => loadUiState(ui.storagePrefix));
  const [input, setInput] = useState(savedUi?.receptionDraft ?? "");
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const resumedTurnRef = useRef<string | null>(null);
  // 长聊只渲染最近一窗消息，向上翻分段补更早的并保持阅读位置；
  // 发送给服务端的历史本就只带最近 24 条。
  const [visibleCount, setVisibleCount] = useState(30);
  // 聊聊浮层开合与对象只在重载恢复时套用存档，主动进来默认
  // 关闭。存档对象不在当前在场名单里（旧存档/名单变化）就回落
  // 到默认位或名单首位，不打开一个不在场的人。
  const [chatTarget, setChatTarget] = useState<string | null>(() => {
    if (!restoreChat) return null;
    const saved = savedUi?.receptionChatTarget;
    if (saved && chatTargets.includes(saved)) return saved;
    if (savedUi?.receptionChatOpen) {
      return chatTargets.includes(ui.chat.character)
        ? ui.chat.character
        : (chatTargets[0] ?? null);
    }
    return null;
  });
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const chatOpen = chatTarget !== null;
  useEffect(() => {
    saveUiState(ui.storagePrefix, { receptionDraft: input });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input]);
  useEffect(() => {
    saveUiState(ui.storagePrefix, {
      receptionChatOpen: chatOpen,
      receptionChatTarget: chatTarget,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOpen, chatTarget]);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const positionedRef = useRef(false);
  const prevMessageCountRef = useRef(0);
  const scrollArmedRef = useRef(false);
  // 滚动容器是 SDK 根元素而非 window：锚定补页前第一条可见消息。
  const prependAnchorRef = useRef<{ index: number; top: number } | null>(null);

  const { messages, draft, choices, ready } = session;
  const failed = session.failedTurn ?? null;

  useEffect(() => {
    try {
      localStorage.setItem(storageKey(ui.storagePrefix), JSON.stringify(session));
      localStorage.removeItem(legacyStorageKey(ui.storagePrefix));
    } catch {
      /* storage unavailable */
    }
  }, [session]);

  // 打开直接定位到最新一句（瞬时）；提交后滚到底，看自己的话与
  // 「她正在回应」；她的回复落下时不滚到底——定位到这一轮的
  // 开头（自己的话在上、回复紧随其下）从头读，长回复的开头
  // 不被跳过，回复短时滚动自然钳在底部、选项同屏。向上补更早
  // 消息不打扰阅读位置。滚到底的锚点在页面最末（输入栏之后）：
  // 最新一句与等待提示完整露在贴底输入栏上方，不被压住半截。
  // 提交后键盘收起、选项区收起会在滚动途中改页面高度，平滑
  // 滚动可能差一截停下——稍后检查，只差一截时补齐，用户已
  // 翻远则不打扰。
  useEffect(() => {
    if (!positionedRef.current) {
      positionedRef.current = true;
      prevMessageCountRef.current = messages.length;
      // 新开局只有开场一条：定位顶部从头读；续聊才定位最新一句。
      if (messages.length <= 1) return;
      const raf = requestAnimationFrame(() =>
        bottomRef.current?.scrollIntoView({ block: "end" }),
      );
      return () => cancelAnimationFrame(raf);
    }
    const prevCount = prevMessageCountRef.current;
    if (
      messages.length === prevCount &&
      !session.pendingTurn &&
      !failed &&
      !error
    ) {
      return;
    }
    prevMessageCountRef.current = messages.length;
    const last = messages[messages.length - 1];
    if (messages.length > prevCount && last?.role === "receptionist") {
      // 回复到达：上一条是自己的话就以它为锚，语境与回复开头
      // 同屏；没有就锚回复本身。
      const anchorIndex =
        messages.length >= 2 && messages[messages.length - 2]?.role === "guest"
          ? messages.length - 2
          : messages.length - 1;
      document
        .querySelector(`[data-message-index="${anchorIndex}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    const settle = setTimeout(() => {
      const el = bottomRef.current;
      if (!el) return;
      const gap = el.getBoundingClientRect().bottom - window.innerHeight;
      if (gap > 1 && gap < 480) el.scrollIntoView({ block: "end" });
    }, 550);
    return () => clearTimeout(settle);
  }, [messages.length, session.pendingTurn, failed, error]);

  const hiddenCount = Math.max(0, messages.length - visibleCount);
  function showEarlier() {
    if (hiddenCount <= 0) return;
    const el = document.querySelector(`[data-message-index="${hiddenCount}"]`);
    prependAnchorRef.current = el
      ? { index: hiddenCount, top: el.getBoundingClientRect().top }
      : null;
    setVisibleCount((n) => n + 30);
  }
  useEffect(() => {
    const anchor = prependAnchorRef.current;
    if (!anchor) return;
    prependAnchorRef.current = null;
    const el = document.querySelector(`[data-message-index="${anchor.index}"]`);
    if (!el) return;
    const delta = el.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) < 1) return;
    let node: Element | null = el.parentElement;
    while (node) {
      const style = getComputedStyle(node);
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll") &&
        node.scrollHeight > node.clientHeight
      ) {
        node.scrollTop += delta;
        return;
      }
      node = node.parentElement;
    }
    window.scrollBy(0, delta);
  }, [visibleCount]);

  useEffect(() => {
    const arm = () => {
      scrollArmedRef.current = true;
    };
    window.addEventListener("scroll", arm, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", arm, { capture: true });
  }, []);
  useEffect(() => {
    const sentinel = topSentinelRef.current;
    if (!sentinel || hiddenCount <= 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && scrollArmedRef.current) {
          showEarlier();
        }
      },
      { rootMargin: "600px 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hiddenCount]);

  type TurnVars = PendingTurn & { history: Message[] };
  const turn = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (vars: TurnVars) =>
      api.receptionTurn({
        message: vars.message,
        // 只带最近一窗对话；更早的上下文在服务端记忆与欲望线索里。
        history: vars.history.slice(-24).map((m) => ({
          role: m.role,
          text: m.text.slice(0, 1500),
          speaker: m.speaker ?? undefined,
        })),
        turnCount: vars.turnCount,
        turnId: vars.turnId,
        draft,
        sessionId: session.sessionId,
        legacyReception: session.sessionId ? undefined : session.legacyReception,
      }),
    onSuccess: (data, vars) => {
      setError("");
      setSession((s) =>
        // 会话已重新开始时，旧轮次的结果不再落进新对话。
        s.pendingTurn?.turnId !== vars.turnId
          ? s
          : {
              ...s,
              messages: [
                ...s.messages,
                {
                  role: "receptionist",
                  text: data.reply,
                  // 旧结果重放没有 speaker 字段：那是接待者说的，
                  // 标签照旧；新结果 null 是纯叙事/行动，无标签。
                  ...(data.speaker !== undefined
                    ? {
                        speaker: data.speaker,
                        speakerLabel: data.speakerLabel ?? null,
                      }
                    : {}),
                },
              ],
              draft: data.draft,
              sessionId: data.sessionId,
              legacyReception: undefined,
              choices: data.choices,
              ready: data.readyToBoard,
              impression: data.impression,
              pendingTurn: null,
              failedTurn: null,
            },
      );
    },
    onError: (e, vars) => {
      const message = friendlyError(e, rc.turnError);
      setSession((s) =>
        s.pendingTurn?.turnId !== vars.turnId
          ? s
          : {
              ...s,
              pendingTurn: null,
              failedTurn: {
                message: vars.message,
                turnCount: vars.turnCount,
                turnId: vars.turnId,
                error: message,
              },
            },
      );
    },
  });

  // 选项在呈现时判断水位：进接待页、关聊聊回来时问服务端，
  // 有新聊天才重写选项（整数比较，无新聊天不生成）；生成期间
  // 选项区等待，自由输入照常可用；失败静默留旧选项。
  const optionsAskRef = useRef<string | null>(null);
  const [optionsWaiting, setOptionsWaiting] = useState(false);
  const refreshOptions = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (vars: { sessionId: string; choices: string[] }) =>
      api.refreshOptions({
        reception: {
          sessionId: vars.sessionId,
          choices: vars.choices,
          draft,
          history: messages.slice(-12).map((m) => ({
            role: m.role,
            text: m.text.slice(0, 1500),
            speaker: m.speaker ?? undefined,
          })),
          impression: session.impression,
        },
      }),
    onSuccess: (data, vars) => {
      if (!data.refreshed) return;
      setSession((prev) =>
        prev.sessionId === vars.sessionId && !prev.pendingTurn
          ? { ...prev, choices: data.choices }
          : prev,
      );
    },
  });
  useEffect(() => {
    if (!refreshOptions.isPending) {
      setOptionsWaiting(false);
      return;
    }
    const timer = setTimeout(() => setOptionsWaiting(true), 400);
    return () => clearTimeout(timer);
  }, [refreshOptions.isPending]);
  const prevChatOpenRef = useRef(false);
  const chatCloseCountRef = useRef(0);
  useEffect(() => {
    const prev = prevChatOpenRef.current;
    prevChatOpenRef.current = chatOpen;
    if (prev && !chatOpen) chatCloseCountRef.current += 1;
    if (chatOpen || !session.sessionId || session.pendingTurn) return;
    const key = `${session.sessionId}:${messages.length}:${chatCloseCountRef.current}`;
    if (optionsAskRef.current === key) return;
    optionsAskRef.current = key;
    refreshOptions.mutate({ sessionId: session.sessionId, choices });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatOpen, session.sessionId, session.pendingTurn, messages.length]);

  const waiting = turn.isPending || Boolean(session.pendingTurn);

  /** 恢复/重试时，历史是这句话之前的那段对话。 */
  function historyBefore(message: string): Message[] {
    const last = messages[messages.length - 1];
    return last?.role === "guest" && last.text === message ? messages.slice(0, -1) : messages;
  }

  // 发送后离开页面再回来：待处理轮次还在，自动带同一 turnId 续上——
  // 她若已说完，结果原样呈现；还在生成，就继续等她说完。
  useEffect(() => {
    const pending = session.pendingTurn;
    if (!pending || resumedTurnRef.current === pending.turnId) return;
    resumedTurnRef.current = pending.turnId;
    turn.mutate({ ...pending, history: historyBefore(pending.message) });
    // 只在进入页面时恢复一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const board = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: () =>
      api.startJourney({
        guestName: draft.guestName,
        hat: ui.hatLabels ? (draft.hat ?? "white") : undefined,
        identity: draft.identity ?? undefined,
        outfit: draft.outfit,
        gear: draft.gear,
        gearExcluded: draft.gearExcluded,
        desireThreads: draft.desireThreads,
        receptionSessionId: session.sessionId,
        // 旧会话未经新一轮对话直接转场时的一次性兼容。
        receptionistAffinity: session.sessionId ? undefined : session.legacyReception?.affinity,
        receptionistDeviation: session.sessionId ? undefined : session.legacyReception?.deviation,
        receptionistTier: session.sessionId ? undefined : session.legacyReception?.tier,
        receptionMemories: session.sessionId ? [] : (session.legacyReception?.memories ?? []),
        // 接待主对话全量原文随旅程落库，成编年史的序章；近距离
        // 聊聊不在 messages 里，不混入。本地会话在 onSuccess 才清，
        // 转场失败原文还在。
        prologueMessages: messages.map((m) => ({
          role: m.role,
          text: m.text,
          speaker: m.speaker ?? undefined,
        })),
      }),
    onSuccess: (detail) => {
      try {
        localStorage.removeItem(storageKey(ui.storagePrefix));
        localStorage.removeItem(legacyStorageKey(ui.storagePrefix));
      } catch {
        /* ignore */
      }
      saveUiState(ui.storagePrefix, { receptionDraft: "", receptionChatOpen: false, receptionChatTarget: null });
      void queryClient.invalidateQueries({ queryKey: ["journey", detail.journey.id], refetchType: "none" });
      queryClient.setQueryData(["journey", detail.journey.id], detail);
      void queryClient.invalidateQueries({ queryKey: ["home"], refetchType: "none" });
      onDone(detail.journey.id);
    },
    onError: (e) =>
      setError(friendlyError(e, rc.boardError)),
  });

  function send(message: string) {
    const trimmed = message.trim();
    if (!trimmed || waiting || board.isPending) return;
    setError("");
    setInput("");
    const pending: PendingTurn = {
      message: trimmed,
      turnCount: messages.length,
      turnId: newTurnId(),
    };
    // 气泡与待处理轮次一起持久化：离开页面再回来，能看到她正在
    // 回应，结果完成后落回这段对话，不必重输。
    setSession((s) => ({
      ...s,
      ready: false,
      messages: [...s.messages, { role: "guest", text: trimmed }],
      pendingTurn: pending,
      failedTurn: null,
    }));
    turn.mutate({ ...pending, history: messages });
  }

  function retryFailed() {
    if (!failed || waiting || board.isPending) return;
    setError("");
    const pending: PendingTurn = {
      message: failed.message,
      turnCount: failed.turnCount,
      turnId: failed.turnId,
    };
    setSession((s) => ({ ...s, pendingTurn: pending, failedTurn: null }));
    turn.mutate({ ...pending, history: historyBefore(failed.message) });
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!input.trim()) {
      setError(rc.emptyInputError);
      return;
    }
    send(input);
  }

  function resetReception() {
    setConfirmRestart(false);
    setChatTarget(null);
    setChatMenuOpen(false);
    setSession(openingSession(rc));
    setError("");
    setInput("");
    setVisibleCount(30);
  }

  return (
    <main
      className="min-h-screen bg-[var(--rc-bg)] text-[var(--rc-ink)]"
      style={{
        "--rc-bg": rc.palette.bg,
        "--rc-ink": rc.palette.ink,
        "--rc-dim": rc.palette.dim,
        "--rc-accent": rc.palette.accent,
        "--rc-border": rc.palette.border,
        "--rc-bubble": rc.palette.bubble,
        "--rc-blood": rc.palette.blood,
        "--rc-on-accent": rc.palette.onAccent,
      } as CSSProperties}
    >
      <div className="mx-auto w-full max-w-3xl px-5 sm:px-8">
        {/* 顶栏：与旅程页同一悬浮顶栏，滚动时一直浮在上面可见可点 */}
        <div className="sticky top-0 z-20 -mx-5 bg-[var(--rc-bg)]/90 px-5 pb-3 pt-safe backdrop-blur sm:-mx-8 sm:px-8">
        <div className="flex items-center justify-between gap-3 pt-3">
          <button
            type="button"
            onClick={onBack}
            className="shrink-0 text-sm text-[var(--rc-dim)] transition-colors hover:text-[var(--rc-ink)]"
          >
            {ui.backLabel}
          </button>
          <p className="hidden text-[11px] tracking-[0.35em] text-[var(--rc-dim)] sm:block">{rc.wordmark}</p>
          <span className="relative flex shrink-0 items-center gap-4">
            {chatTargets.length > 0 && (
              <button
                type="button"
                aria-haspopup={chatTargets.length > 1 ? "menu" : undefined}
                aria-expanded={chatTargets.length > 1 ? chatMenuOpen : undefined}
                onClick={() => {
                  const only = chatTargets[0];
                  if (chatTargets.length === 1 && only) {
                    setChatTarget(only);
                  } else {
                    setChatMenuOpen((open) => !open);
                  }
                }}
                disabled={waiting || board.isPending}
                className="rounded-full border border-[var(--rc-border)] px-4 py-1.5 text-sm transition-colors hover:border-[var(--rc-accent)] hover:text-[var(--rc-accent)] disabled:opacity-50"
              >
                {ui.chat.shortLabel}
              </button>
            )}
            {chatMenuOpen && chatTargets.length > 1 && (
              <span
                role="menu"
                aria-label={s.chatWithWhom}
                className="absolute right-0 top-full z-30 mt-2 flex min-w-36 flex-col overflow-hidden rounded-[var(--radius)] border border-[var(--rc-border)] bg-[var(--rc-bubble)] py-1 shadow-lg"
              >
                {chatTargets.map((name) => (
                  <button
                    key={name}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setChatMenuOpen(false);
                      setChatTarget(name);
                    }}
                    className="px-4 py-2 text-left font-serif text-sm transition-colors hover:text-[var(--rc-accent)]"
                  >
                    {chatUiFor(ui.chat, name, ui.language).displayName ?? name}
                  </button>
                ))}
              </span>
            )}
            {confirmRestart ? (
              <span className="flex shrink-0 items-center gap-3 text-sm">
                <span className="text-[var(--rc-dim)]">{s.restartConfirm}</span>
                <button
                  type="button"
                  onClick={resetReception}
                  className="font-medium text-[var(--rc-accent)]"
                >
                  {s.confirm}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRestart(false)}
                  className="text-[var(--rc-dim)] transition-colors hover:text-[var(--rc-ink)]"
                >
                  {s.cancel}
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() =>
                  messages.length > 1 ? setConfirmRestart(true) : resetReception()
                }
                className="shrink-0 text-sm text-[var(--rc-dim)] transition-colors hover:text-[var(--rc-ink)]"
              >
                {s.restart}
              </button>
            )}
          </span>
        </div>
        </div>

        {/* 场景图由 pack 素材给出；无素材的 pack 不渲染图，接待照常进行 */}
        {heroUrl && (
          <div className="relative mt-4 overflow-hidden rounded-[var(--radius)]">
            <img
              src={heroUrl}
              alt={rc.heroAlt}
              className="aspect-[16/7] w-full object-cover object-[center_30%] sm:aspect-[16/6]"
            />
          </div>
        )}

        {/* 对话：只渲染最近一窗，更早的向上翻分段补入 */}
        <div className="mx-auto mt-9 max-w-2xl space-y-7">
          <div ref={topSentinelRef} aria-hidden="true" />
          {hiddenCount > 0 && (
            <div className="-mt-4 text-center">
              <button
                type="button"
                onClick={showEarlier}
                className="rounded-full border border-dashed border-[var(--rc-border)] px-5 py-2 text-[13px] text-[var(--rc-dim)] transition-colors hover:border-[var(--rc-accent)] hover:text-[var(--rc-ink)]"
              >
                {s.earlierDialogue(hiddenCount)}
              </button>
            </div>
          )}
          {messages.slice(-visibleCount).map((m, i, visible) => (
            <MessageView
              key={hiddenCount + i}
              message={m}
              latest={i === visible.length - 1}
              index={hiddenCount + i}
              speakerName={rc.speakerName}
            />
          ))}

          {waiting && (
            <p role="status" className="font-serif text-base text-[var(--rc-dim)]">
              {rc.waitingLine}
              <span className="pulse-dot"> · </span>
              <span className="pulse-dot" style={{ animationDelay: "0.2s" }}>· </span>
              <span className="pulse-dot" style={{ animationDelay: "0.4s" }}>·</span>
            </p>
          )}
        </div>

        {(error || failed) && (
          <div role="status" className="mx-auto mt-6 max-w-2xl text-sm text-[var(--rc-blood)]">
            <p>{error || failed?.error}</p>
            {failed && (
              <button
                type="button"
                disabled={waiting}
                onClick={retryFailed}
                className="mt-2 rounded-full border border-[var(--rc-border)] px-4 py-1.5 text-sm text-[var(--rc-ink)] disabled:opacity-50"
              >
                {waiting ? s.sheListens : s.sayAgain}
              </button>
            )}
          </div>
        )}

        {/* 你可以这样回应——也可以停留、拒绝、走第三条路。
            聊天后选项重写期间这里等待，自由输入不受影响。 */}
        {!waiting && optionsWaiting && (
          <p role="status" className="mx-auto mt-8 max-w-2xl font-serif text-base text-[var(--rc-dim)]">
            <span className="pulse-dot">{s.optionsRefreshing}</span>
          </p>
        )}
        {!waiting && !optionsWaiting && choices.length > 0 && (
          <div className="mx-auto mt-8 grid max-w-2xl gap-2.5 sm:grid-cols-2">
            {choices.map((choice) => (
              <button
                key={choice}
                type="button"
                onClick={() => send(choice)}
                className="rounded-[var(--radius)] border border-transparent bg-[var(--rc-bubble)] px-5 py-3.5 text-left font-serif text-[15px] leading-relaxed text-[var(--rc-ink)] shadow-[0_1px_0_rgba(138,122,95,0.15)] transition-colors hover:border-[var(--rc-accent)]/50"
              >
                {choice}
              </button>
            ))}
          </div>
        )}

        {/* 转场是邀请；输入框始终在，停留与拒绝永远有效 */}
        <div
          className="sticky bottom-0 -mx-5 mt-8 px-5 pb-safe pt-6 sm:-mx-8 sm:px-8"
          style={{ background: `linear-gradient(to top, ${rc.palette.bg}, ${rc.palette.bg}f2, transparent)` }}
        >
          <div className="mx-auto max-w-2xl pb-4">
            {ready && (
              <div className="mb-3 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    setError("");
                    board.mutate();
                  }}
                  disabled={board.isPending}
                  className="flex-1 rounded-full bg-[var(--rc-accent)] px-5 py-3.5 font-serif text-base font-bold text-[var(--rc-on-accent)] transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  {board.isPending ? rc.boardingLabel : rc.boardLabel}
                </button>
                <button
                  type="button"
                  onClick={() => send(rc.stayMessage)}
                  disabled={board.isPending || waiting}
                  className="rounded-full border border-[var(--rc-border)] px-5 py-3.5 font-serif text-base transition-colors hover:border-[var(--rc-accent)] disabled:opacity-60"
                >
                  {rc.stayLabel}
                </button>
              </div>
            )}
            <form onSubmit={onSubmit} className="flex gap-2">
              <label htmlFor="reception-input" className="sr-only">
                {rc.inputLabel}
              </label>
              <input
                id="reception-input"
                {...FIELDS.receptionTurn.message}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={waiting || board.isPending}
                placeholder={waiting ? rc.inputWaitingPlaceholder : rc.inputPlaceholder}
                className="min-w-0 flex-1 rounded-full border border-[var(--rc-border)] bg-[var(--rc-bubble)] px-5 py-3 text-[var(--rc-ink)] outline-none transition-colors placeholder:text-[var(--rc-dim)] focus:border-[var(--rc-accent)] disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={waiting || board.isPending}
                className="shrink-0 rounded-full bg-[var(--rc-accent)] px-6 py-3 font-serif font-bold text-[var(--rc-on-accent)] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {s.speak}
              </button>
            </form>
          </div>
        </div>

        {/* 页面最末的滚动锚点：滚到这里才是真正拉到底 */}
        <div ref={bottomRef} aria-hidden="true" />
      </div>

      {/* 接待中的近景聊天：在场的人都能聊，绑接待会话——她记得
          刚才接待里说的话，聊出的承诺/印象/记忆随转场带入旅程；
          换一个人聊，各自记录与账本都在服务端会话里，不丢。 */}
      {chatTarget && (
        <ChatView
          key={chatTarget}
          ui={ui}
          packId={packId}
          character={chatTarget}
          journey={{
            day: 1,
            phase: rc.scenePhase,
            location: rc.sceneLabel,
            sceneTitle: "",
            guestName: draft.guestName || s.you,
          }}
          reception={{
            sessionId: session.sessionId,
            draft,
            history: messages.slice(-12).map((m) => ({
              role: m.role,
              text: m.text.slice(0, 1500),
              speaker: m.speaker ?? undefined,
            })),
            dialogueLength: messages.length,
            impression: session.impression,
            legacyReception: session.sessionId ? undefined : session.legacyReception,
          }}
          onSessionId={(sessionId) =>
            setSession((prev) =>
              prev.sessionId === sessionId
                ? prev
                : { ...prev, sessionId, legacyReception: undefined },
            )
          }
          onClose={() => setChatTarget(null)}
        />
      )}
    </main>
  );
}
