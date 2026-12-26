// 刷新无感界面状态存取：解析校验、合并写入、pack 隔离。
import { test } from "node:test";
import assert from "node:assert/strict";

// ui-state 读写 localStorage；node 里给一个内存版。
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const {
  parseUiState, loadUiState, saveUiState, chatDraftKey,
  getPendingChat, markPendingChat, clearPendingChat,
  pendingChatReply, resolvePendingChat, PENDING_CHAT_TIMEOUT_MS,
} = await import("../src/ui-state.ts");

test("parseUiState: 完整存档原样解析", () => {
  const raw = JSON.stringify({
    view: "play",
    journeyId: "j1",
    playScroll: { journeyId: "j1", turnIdx: 42, offset: -300 },
    actionDraft: { journeyId: "j1", text: "去酒馆" },
    chatTarget: { journeyId: "j1", character: "Maeve" },
    worldDrawer: { journeyId: "j1", open: true, tab: "chronicle" },
    receptionDraft: "你好",
    receptionChatOpen: true,
    chatDraft: { key: "j1:Maeve", text: "还没说完" },
  });
  const state = parseUiState(raw);
  assert.equal(state.view, "play");
  assert.equal(state.journeyId, "j1");
  assert.deepEqual(state.playScroll, { journeyId: "j1", turnIdx: 42, offset: -300 });
  assert.equal(state.actionDraft.text, "去酒馆");
  assert.equal(state.chatTarget.character, "Maeve");
  assert.equal(state.worldDrawer.tab, "chronicle");
  assert.equal(state.chatDraft.text, "还没说完");
});

test("parseUiState: 坏数据当没有，不崩", () => {
  assert.equal(parseUiState(null), null);
  assert.equal(parseUiState("not json"), null);
  assert.equal(parseUiState(JSON.stringify({ view: "nope" })), null);
  // play 没有 journeyId 无法恢复
  assert.equal(parseUiState(JSON.stringify({ view: "play" })), null);
  // 坏字段逐个丢弃，好字段保留
  const state = parseUiState(JSON.stringify({
    view: "reception",
    playScroll: { journeyId: "j1", turnIdx: "42", offset: 0 },
    receptionDraft: 123,
    receptionChatOpen: true,
  }));
  assert.equal(state.view, "reception");
  assert.equal(state.playScroll, undefined);
  assert.equal(state.receptionDraft, undefined);
  assert.equal(state.receptionChatOpen, true);
});

test("saveUiState: 合并写入，各视图只报自己那块", () => {
  store.clear();
  saveUiState("westworld", { view: "play", journeyId: "j1" });
  saveUiState("westworld", { playScroll: { journeyId: "j1", turnIdx: 7, offset: 120 } });
  saveUiState("westworld", { actionDraft: { journeyId: "j1", text: "草稿" } });
  const state = loadUiState("westworld");
  assert.equal(state.view, "play");
  assert.equal(state.journeyId, "j1");
  assert.equal(state.playScroll.turnIdx, 7);
  assert.equal(state.actionDraft.text, "草稿");
  // 回首页清掉 journeyId，其余界面状态保留
  saveUiState("westworld", { view: "home", journeyId: undefined });
  const home = loadUiState("westworld");
  assert.equal(home.view, "home");
  assert.equal(home.journeyId, undefined);
  assert.equal(home.playScroll.turnIdx, 7);
});

test("pack 隔离：westworld 与 malena 不串状态", () => {
  store.clear();
  saveUiState("westworld", { view: "play", journeyId: "j-west" });
  saveUiState("malena", { view: "reception" });
  assert.equal(loadUiState("westworld").journeyId, "j-west");
  assert.equal(loadUiState("malena").view, "reception");
  assert.equal(loadUiState("malena").journeyId, undefined);
});

test("chatDraftKey: 旅程与接待分开", () => {
  assert.equal(chatDraftKey("j1", "Maeve"), "j1:Maeve");
  assert.equal(chatDraftKey(undefined, "Angela"), "reception:Angela");
});

test("pendingChat: 标记存取、按会话隔离、坏条目丢弃", () => {
  store.clear();
  const pending = { key: "j1:Maeve", text: "今晚去哪", turnId: "t1", sentAt: 1000 };
  markPendingChat("westworld", pending);
  markPendingChat("westworld", {
    key: "reception:Angela", text: "你好", turnId: "t2", sentAt: 2000,
  });
  assert.deepEqual(getPendingChat("westworld", "j1:Maeve"), pending);
  assert.equal(getPendingChat("westworld", "reception:Angela").turnId, "t2");
  assert.equal(getPendingChat("westworld", "j1:Teddy"), null);
  // pack 隔离：malena 看不到 westworld 的标记
  assert.equal(getPendingChat("malena", "j1:Maeve"), null);
  // 同会话重发覆盖旧标记
  markPendingChat("westworld", { ...pending, turnId: "t3", sentAt: 3000 });
  assert.equal(getPendingChat("westworld", "j1:Maeve").turnId, "t3");
  // 坏条目逐个丢弃，好条目保留
  const state = parseUiState(JSON.stringify({
    view: "play", journeyId: "j1",
    pendingChat: {
      "j1:Maeve": pending,
      "j1:Teddy": { key: "j1:Other", text: "键对不上", turnId: "t9", sentAt: 1 },
      "j1:Dolores": { key: "j1:Dolores", text: "", turnId: "t8", sentAt: 1 },
      "j1:Clementine": { key: "j1:Clementine", text: "x", turnId: "t7", sentAt: "now" },
    },
  }));
  assert.deepEqual(Object.keys(state.pendingChat), ["j1:Maeve"]);
});

test("clearPendingChat: 回复落地清标记，turnId 对不上不清新笔", () => {
  store.clear();
  markPendingChat("westworld", { key: "j1:Maeve", text: "a", turnId: "t1", sentAt: 1 });
  markPendingChat("westworld", { key: "reception:Angela", text: "b", turnId: "t2", sentAt: 2 });
  // 迟到的旧回调不清后来新发的那笔
  clearPendingChat("westworld", "j1:Maeve", "t-old");
  assert.equal(getPendingChat("westworld", "j1:Maeve").turnId, "t1");
  clearPendingChat("westworld", "j1:Maeve", "t1");
  assert.equal(getPendingChat("westworld", "j1:Maeve"), null);
  // 别的会话不受影响；无 turnId 直接清
  assert.equal(getPendingChat("westworld", "reception:Angela").turnId, "t2");
  clearPendingChat("westworld", "reception:Angela");
  assert.equal(getPendingChat("westworld", "reception:Angela"), null);
  // 清不存在的标记不崩
  clearPendingChat("westworld", "j1:Maeve", "t1");
});

test("resolvePendingChat: 等待/落地/超时判定", () => {
  const pending = { key: "j1:Maeve", text: "今晚去哪", turnId: "t1", sentAt: 10_000 };
  const before = [
    { id: "old-guest", role: "guest" },
    { id: "old-reply", role: "character" },
  ];
  // 还没落地、没超时：继续等
  assert.equal(resolvePendingChat(pending, before, 10_000 + 60_000), "waiting");
  // 同文旧消息不算落地（靠 turnId 精确匹配，不靠文本）
  assert.equal(
    resolvePendingChat(pending, [...before, { id: "t-other", role: "guest" }], 20_000),
    "waiting",
  );
  // guest 落地但回复还没来：仍是等待
  assert.equal(
    resolvePendingChat(pending, [...before, { id: "t1", role: "guest" }], 20_000),
    "waiting",
  );
  // 回复落地：landed，且优先于超时
  const landed = [
    ...before,
    { id: "t1", role: "guest" },
    { id: "r1", role: "character" },
  ];
  assert.equal(resolvePendingChat(pending, landed, 20_000), "landed");
  assert.equal(
    resolvePendingChat(pending, landed, 10_000 + PENDING_CHAT_TIMEOUT_MS + 1),
    "landed",
  );
  assert.equal(pendingChatReply(landed, "t1").id, "r1");
  // 没落地且到上限：过期，放开给重试
  assert.equal(
    resolvePendingChat(pending, before, 10_000 + PENDING_CHAT_TIMEOUT_MS),
    "expired",
  );
  assert.equal(
    resolvePendingChat(pending, before, 10_000 + PENDING_CHAT_TIMEOUT_MS - 1),
    "waiting",
  );
});
