// 刷新无感：界面状态随走随存，刷新/外壳重载后原样恢复。
// 只存界面位置与未发草稿，真数据（旅程/接待/聊天记录）都在
// 数据库里，不进本地存储。主舞台/接待的等待由数据推导；聊聊
// 例外：发言与回复在服务端原子落账，等待中间态在数据里不存在，
// 靠最后一轮推导不出来，所以发送时在本地记一笔 pendingChat
// 标记，回复落地即清（见下方 PendingChat）。
//
// 用 localStorage 而非 sessionStorage：与本仓库既有惯例一致
// （接待会话、待处理轮次、已读幕次都在 localStorage），且外壳
// 重载/杀进程后 sessionStorage 可能随 WebView 一起没，localStorage
// 还在。键经 scopedStorageKey 按 pack 前缀 + 部署路径隔离，
// 不同世界不串状态。

// 与 pack-ui 的 scopedStorageKey 同一规则（pack 前缀 + 部署路径
// 隔离）；内联一份是为了让本模块可被 node 测试直接导入。
function scopedStorageKey(prefix: string, name: string): string {
  const dir =
    typeof location === "undefined" ? "/" : location.pathname.replace(/[^/]*$/, "");
  return dir === "/" ? `${prefix}-${name}` : `${prefix}-${name}@${dir}`;
}

export type UiViewKind = "home" | "reception" | "play";

/** 旅程页阅读锚点：正在读的那一幕 + 它在视口中的位置。
 *  只记幕号与偏移，不记整页 scrollTop——内容高度会随图片加载、
 *  补页变化，锚到幕上才稳。 */
export interface PlayScrollAnchor {
  journeyId: string;
  turnIdx: number;
  /** 该幕元素顶边距视口顶的像素（可为负，读到幕中）。 */
  offset: number;
}

export interface UiState {
  view: UiViewKind;
  /** view=play 时的旅程。 */
  journeyId?: string;
  playScroll?: PlayScrollAnchor;
  /** 主输入框未发草稿（按旅程）。 */
  actionDraft?: { journeyId: string; text: string };
  /** 聊聊浮层开着时和谁聊（旅程内）。 */
  chatTarget?: { journeyId: string; character: string } | null;
  /** 世界抽屉开没开、停在哪个页签（按旅程）。 */
  worldDrawer?: { journeyId: string; open: boolean; tab: string };
  /** 接待输入框未发草稿、接待中聊聊浮层开没开、和谁聊。 */
  receptionDraft?: string;
  receptionChatOpen?: boolean;
  receptionChatTarget?: string | null;
  /** 聊聊输入框未发草稿，按会话键（旅程或接待 + 角色）。 */
  chatDraft?: { key: string; text: string };
  /** 已发出、回复还没落地的聊聊，按会话键。回复落地/失败/超时即清。 */
  pendingChat?: Record<string, PendingChat>;
}

/** 聊聊等待标记：发送那一刻记下，刷新回来靠它恢复等待呈现。
 *  turnId 就是服务端 guest 消息的 id，回复落地可精确匹配，
 *  不靠文本猜；重试沿用同一 turnId，服务端幂等不重复结算。 */
export interface PendingChat {
  /** 会话键（chatDraftKey：旅程或接待 + 角色）。 */
  key: string;
  text: string;
  turnId: string;
  sentAt: number;
}

/** 等回复的上限，与聊聊既有轮询（36×5s）一致；超时放开给重试。 */
export const PENDING_CHAT_TIMEOUT_MS = 3 * 60_000;

const VIEW_KINDS: readonly string[] = ["home", "reception", "play"];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** 解析存档，字段逐个校验；坏数据一律当没有，不让恢复逻辑崩。 */
export function parseUiState(raw: string | null): UiState | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !VIEW_KINDS.includes(parsed.view as string)) {
    return null;
  }
  const state: UiState = { view: parsed.view as UiViewKind };
  state.journeyId = str(parsed.journeyId);
  if (state.view === "play" && !state.journeyId) return null;

  const scroll = parsed.playScroll;
  if (
    isRecord(scroll) && str(scroll.journeyId)
    && typeof scroll.turnIdx === "number" && Number.isFinite(scroll.turnIdx)
    && typeof scroll.offset === "number" && Number.isFinite(scroll.offset)
  ) {
    state.playScroll = {
      journeyId: scroll.journeyId as string,
      turnIdx: scroll.turnIdx,
      offset: scroll.offset,
    };
  }
  const draft = parsed.actionDraft;
  if (isRecord(draft) && str(draft.journeyId) && typeof draft.text === "string") {
    state.actionDraft = { journeyId: draft.journeyId as string, text: draft.text };
  }
  const chat = parsed.chatTarget;
  if (isRecord(chat) && str(chat.journeyId) && str(chat.character)) {
    state.chatTarget = {
      journeyId: chat.journeyId as string,
      character: chat.character as string,
    };
  } else if (chat === null) {
    state.chatTarget = null;
  }
  const drawer = parsed.worldDrawer;
  if (isRecord(drawer) && str(drawer.journeyId) && typeof drawer.open === "boolean") {
    state.worldDrawer = {
      journeyId: drawer.journeyId as string,
      open: drawer.open,
      tab: str(drawer.tab) ?? "relationships",
    };
  }
  if (typeof parsed.receptionDraft === "string") {
    state.receptionDraft = parsed.receptionDraft;
  }
  if (typeof parsed.receptionChatOpen === "boolean") {
    state.receptionChatOpen = parsed.receptionChatOpen;
  }
  if (str(parsed.receptionChatTarget)) {
    state.receptionChatTarget = parsed.receptionChatTarget as string;
  } else if (parsed.receptionChatTarget === null) {
    state.receptionChatTarget = null;
  }
  const chatDraft = parsed.chatDraft;
  if (isRecord(chatDraft) && str(chatDraft.key) && typeof chatDraft.text === "string") {
    state.chatDraft = { key: chatDraft.key as string, text: chatDraft.text };
  }
  const pending = parsed.pendingChat;
  if (isRecord(pending)) {
    const entries: Record<string, PendingChat> = {};
    for (const [key, value] of Object.entries(pending)) {
      if (
        isRecord(value) && value.key === key && str(value.text)
        && str(value.turnId)
        && typeof value.sentAt === "number" && Number.isFinite(value.sentAt)
        && value.sentAt > 0
      ) {
        entries[key] = {
          key,
          text: value.text as string,
          turnId: value.turnId as string,
          sentAt: value.sentAt,
        };
      }
    }
    if (Object.keys(entries).length > 0) state.pendingChat = entries;
  }
  return state;
}

export function uiStateKey(prefix: string): string {
  return scopedStorageKey(prefix, "ui-state-v1");
}

export function loadUiState(prefix: string): UiState | null {
  try {
    return parseUiState(localStorage.getItem(uiStateKey(prefix)));
  } catch {
    return null;
  }
}

/** 合并写入：各视图只报自己那块，不覆盖别人的。 */
export function saveUiState(prefix: string, patch: Partial<UiState>): void {
  try {
    const current = loadUiState(prefix) ?? { view: "home" as UiViewKind };
    localStorage.setItem(uiStateKey(prefix), JSON.stringify({ ...current, ...patch }));
  } catch {
    /* storage unavailable */
  }
}

/** 聊聊草稿的会话键：旅程内按旅程+角色，接待中按接待+角色。 */
export function chatDraftKey(journeyId: string | undefined, character: string): string {
  return `${journeyId ?? "reception"}:${character}`;
}

export function getPendingChat(prefix: string, key: string): PendingChat | null {
  return loadUiState(prefix)?.pendingChat?.[key] ?? null;
}

/** 发送聊聊消息时记标记（同会话覆盖旧标记）。 */
export function markPendingChat(prefix: string, pending: PendingChat): void {
  const current = loadUiState(prefix)?.pendingChat ?? {};
  saveUiState(prefix, { pendingChat: { ...current, [pending.key]: pending } });
}

/** 回复落地/发送失败/超时时清标记。给了 turnId 就只清同一笔，
 *  免得迟到的回调把后来新发的那笔误清。 */
export function clearPendingChat(prefix: string, key: string, turnId?: string): void {
  const current = loadUiState(prefix)?.pendingChat;
  if (!current?.[key]) return;
  if (turnId && current[key].turnId !== turnId) return;
  const next = { ...current };
  delete next[key];
  saveUiState(prefix, { pendingChat: next });
}

/** 服务端聊天记录里与这笔等待对应的回复：guest 消息 id 即
 *  turnId，其后第一条角色消息就是回复。没落地返回 undefined。 */
export function pendingChatReply<M extends { id: string; role: string }>(
  messages: readonly M[],
  turnId: string,
): M | undefined {
  const idx = messages.findIndex((m) => m.id === turnId);
  if (idx < 0) return undefined;
  return messages.slice(idx + 1).find((m) => m.role === "character");
}

export type PendingChatResolution = "waiting" | "landed" | "expired";

/** 刷新回来时这笔等待算什么：回复已落地优先于超时（等再久
 *  只要回来了就呈现回复）；没落地且超过上限算过期，放开给
 *  重试，不自动重发。 */
export function resolvePendingChat(
  pending: PendingChat,
  messages: readonly { id: string; role: string }[],
  now: number,
): PendingChatResolution {
  if (pendingChatReply(messages, pending.turnId)) return "landed";
  if (now - pending.sentAt >= PENDING_CHAT_TIMEOUT_MS) return "expired";
  return "waiting";
}
