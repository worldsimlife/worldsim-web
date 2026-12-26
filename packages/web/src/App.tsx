import { memo, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
  mergePackUi, resolveSceneTheme, resolveSceneVisual, sceneThemeOf, scopedStorageKey,
  type PackUi,
} from "./pack-ui";
import { packAssetUrl } from "./pack-assets";
import {
  DOUBLE_TAP_SCALE, IDENTITY_VIEW, clampView, pinchView, zoomAt, type ZoomView,
} from "./zoom";
import { ReceptionView } from "./Reception";
import { Chronicle } from "./Chronicle";
import { ChatView } from "./Chat";

const FIELDS = actionFields<typeof Actions>();

type Home = ApiResponse<typeof api, "getHome">;
type Detail = ApiResponse<typeof api, "getJourney">;
type Turn = Detail["turns"][number];
type Journey = Detail["journey"];

/** 把新到的一窗幕次并入已加载的幕次（按 id 去重、按 idx 排序）：
 *  推进新一幕只追加，不丢掉用户已向上翻出的更早内容。 */
function mergeTurns(existing: Turn[], incoming: Turn[]): Turn[] {
  const byId = new Map(existing.map((t) => [t.id, t]));
  for (const t of incoming) byId.set(t.id, t);
  return [...byId.values()].sort((a, b) => a.idx - b.idx);
}
type Save = Home["saves"][number];

type View = { kind: "home" } | { kind: "reception" } | { kind: "play"; journeyId: string };

/* 角色眼下的拉扯直接以一句话呈现，不加统一标签；旧旅程里若存了带标签前缀的文本，显示时剥掉。 */
function tensionLine(dilemma: string): string {
  return dilemma.replace(/^(?:心里的两难|正夹在中间|内在分叉|分叉|张力)[：:]\s*/, "").trim();
}

/** 错误文案只说中文、给可恢复路径；服务端英文校验信息不直接上屏。 */
function friendlyError(e: unknown, fallback: string): string {
  const msg = e instanceof Error ? e.message : "";
  return /[\u4e00-\u9fff]/.test(msg) ? msg : fallback;
}

function newTurnId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `turn_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

/** 叙事推进的待处理轮次：提交后持久化，离开页面再回来靠 turnId
 *  恢复生成中状态并续上结果；失败同样持久化，回来能看到重试入口。 */
interface PendingAdvance {
  action: string;
  turnId: string;
  error?: string;
}

function pendingAdvanceKey(prefix: string, journeyId: string): string {
  return scopedStorageKey(prefix, `advance-pending-${journeyId}`);
}

function loadPendingAdvance(prefix: string, journeyId: string): PendingAdvance | null {
  try {
    const raw = localStorage.getItem(pendingAdvanceKey(prefix, journeyId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingAdvance>;
    if (typeof parsed.action === "string" && typeof parsed.turnId === "string") {
      return {
        action: parsed.action,
        turnId: parsed.turnId,
        error: typeof parsed.error === "string" ? parsed.error : undefined,
      };
    }
  } catch {
    /* storage unavailable */
  }
  return null;
}

function savePendingAdvance(prefix: string, journeyId: string, pending: PendingAdvance | null): void {
  try {
    if (pending) localStorage.setItem(pendingAdvanceKey(prefix, journeyId), JSON.stringify(pending));
    else localStorage.removeItem(pendingAdvanceKey(prefix, journeyId));
  } catch {
    /* storage unavailable */
  }
}

/** 已读到的最新一幕：离开期间新幕已经生成、回来时定位到它的开头，
 *  不按「打开旅程」直接滚到底；已读过的最新幕打开时仍到底部选项。 */
function seenTurnKey(prefix: string, journeyId: string): string {
  return scopedStorageKey(prefix, `journey-seen-turn-${journeyId}`);
}

function loadSeenTurnId(prefix: string, journeyId: string): string | null {
  try {
    return localStorage.getItem(seenTurnKey(prefix, journeyId));
  } catch {
    return null;
  }
}

function saveSeenTurnId(prefix: string, journeyId: string, turnId: string): void {
  try {
    localStorage.setItem(seenTurnKey(prefix, journeyId), turnId);
  } catch {
    /* storage unavailable */
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function App() {
  const [view, setView] = useState<View>({ kind: "home" });
  // Pack UI config （门槛文案/字标/场景主题/素材映射）随 getHome 下发，
  // 界面骨架只读配置；配置到达前不渲染门槛，避免闪现中性默认。
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}) });
  const ui = mergePackUi(home.data?.packUi);
  const packId = home.data?.packId ?? "";

  if (home.isPending) {
    return <div className="min-h-screen bg-[var(--bg)]" aria-busy="true" />;
  }
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {view.kind === "home" && (
        <HomeView
          ui={ui}
          packId={packId}
          onStart={() => setView({ kind: "reception" })}
          onPlay={(id) => setView({ kind: "play", journeyId: id })}
        />
      )}
      {view.kind === "reception" && (
        <ReceptionView
          ui={ui}
          packId={packId}
          onBack={() => setView({ kind: "home" })}
          onDone={(id) => setView({ kind: "play", journeyId: id })}
        />
      )}
      {view.kind === "play" && (
        <PlayView ui={ui} packId={packId} journeyId={view.journeyId} onExit={() => setView({ kind: "home" })} onForked={(id) => setView({ kind: "play", journeyId: id })} />
      )}
    </div>
  );
}

/* ================= 门槛 =================
   首页不是菜单，是一扇门：大厅、柜台边的她、一句话、一个入口。
   旅程与存档在门槛之下，需要时往下走。 */

function HomeView({ ui, packId, onStart, onPlay }: { ui: PackUi; packId: string; onStart: () => void; onPlay: (id: string) => void }) {
  const th = ui.threshold;
  const heroUrl = packAssetUrl(packId, th.heroAsset);
  const queryClient = useQueryClient();
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}) });
  const [notice, setNotice] = useState("");
  const [confirmDeleteSave, setConfirmDeleteSave] = useState<string | null>(null);
  const archiveRef = useRef<HTMLElement>(null);

  const loadSave = useMutation({
    mutationFn: (saveId: string) => api.loadSave({ saveId }),
    onSuccess: (detail) => {
      queryClient.setQueryData(["journey", detail.journey.id], detail);
      void queryClient.invalidateQueries({ queryKey: ["home"] });
      onPlay(detail.journey.id);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "读档失败，请重试。"),
  });

  const deleteSave = useMutation({
    mutationFn: (saveId: string) => api.deleteSave({ saveId }),
    onSuccess: () => {
      setConfirmDeleteSave(null);
      void queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败，请重试。"),
  });

  const journeys = home.data?.journeys ?? [];
  const saves = home.data?.saves ?? [];
  const latest = journeys[0];
  const returningName = home.data?.angela?.guestName;
  const hasArchive = journeys.length > 0 || saves.length > 0;

  return (
    <main
      data-scene-theme={sceneThemeOf(ui, th.theme).name}
      style={{
        ...sceneThemeOf(ui, th.theme).vars,
        "--th-ink": th.palette.ink,
        "--th-muted": th.palette.muted,
        "--th-soft": th.palette.soft,
        "--th-line": th.palette.line,
      } as CSSProperties}
      className={`scene-theme bg-[var(--bg)] text-[var(--text)] ${
        sceneThemeOf(ui, th.theme).bright ? "scene-theme-bright" : "scene-theme-dark"
      }`}
    >
      {/* 场景 */}
      <section className="relative">
        {heroUrl && (
          <img
            src={heroUrl}
            alt={th.heroAlt}
            className="absolute inset-0 h-full w-full object-cover object-[var(--hero-pos)] sm:object-[var(--hero-pos-wide)]"
            style={{
              "--hero-pos": th.heroPosition ?? "42% 18%",
              "--hero-pos-wide": th.heroPositionWide ?? "center",
            } as CSSProperties}
          />
        )}
        {/* 文字区渐变强度由 pack 配置：strong 洗到副标题高度仍留
            一层（深色主视觉保证可读），soft 是浅色画面的原构图。 */}
        <div
          className="absolute inset-0"
          style={{
            background:
              th.heroFade === "strong"
                ? `linear-gradient(to top, ${th.palette.fade}f2, ${th.palette.fade}73 34%, transparent 62%)`
                : `linear-gradient(to top, ${th.palette.fade}eb, transparent, transparent)`,
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              th.heroFade === "strong"
                ? `linear-gradient(to right, ${th.palette.fade}a6, transparent 55%)`
                : `linear-gradient(to right, ${th.palette.fade}8c, transparent, transparent)`,
          }}
        />

        <div className="relative mx-auto flex min-h-[100svh] w-full max-w-5xl flex-col px-5 pb-14 pt-14 sm:px-8">
          <div className="flex items-baseline justify-between text-[var(--th-muted)]">
            <p className="text-xs font-bold tracking-[0.45em]">{th.wordmarkLeft}</p>
            <p className="text-[11px] tracking-[0.35em]">{th.wordmarkRight}</p>
          </div>

          <div className="flex-1" />

          <div className="fade-up max-w-2xl text-[var(--th-ink)]">
            {th.speakerName && (
              <p className="text-xs tracking-[0.4em] text-[var(--th-muted)]">{th.speakerName}</p>
            )}
            {returningName ? (
              <h1
                className="greeting-title mt-3 font-serif font-black leading-snug"
                style={
                  {
                    "--greeting-chars":
                      8 +
                      [...returningName].reduce(
                        (sum, ch) => sum + ((ch.codePointAt(0) ?? 0) > 0x2e7f ? 1 : 0.55),
                        0,
                      ),
                  } as CSSProperties
                }
              >
                <span className="whitespace-nowrap">{`「${returningName}，`}</span>
                <span className="whitespace-nowrap">{th.returningSuffix}</span>
              </h1>
            ) : (
              <h1
                className="greeting-title mt-3 whitespace-nowrap font-serif font-black leading-snug"
                style={{ "--greeting-chars": th.greetingChars } as CSSProperties}
              >
                {th.greeting}
              </h1>
            )}
            <p className="mt-3 font-serif text-base italic leading-relaxed text-[var(--th-soft)]">
              {returningName ? th.returningLine : th.introLine}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
              {latest ? (
                <>
                  <button
                    type="button"
                    onClick={() => onPlay(latest.id)}
                    className="rounded-full bg-[var(--accent)] px-9 py-4 font-serif text-lg font-bold text-[var(--on-accent)] transition-opacity hover:opacity-90"
                  >
                    {th.continueLabel}
                  </button>
                  <button
                    type="button"
                    onClick={onStart}
                    className="font-serif text-base text-[var(--th-ink)] underline decoration-[var(--th-line)]/60 underline-offset-8 transition-colors hover:decoration-[var(--th-line)]"
                  >
                    {th.newReceptionLabel}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={onStart}
                  className="rounded-full bg-[var(--accent)] px-9 py-4 font-serif text-lg font-bold text-[var(--on-accent)] transition-opacity hover:opacity-90"
                >
                  {th.enterLabel}
                </button>
              )}
            </div>

            {home.error && (
              <p role="status" className="mt-5 text-sm text-[var(--blood)]">
                您的档案暂时调取不到。
                <button
                  type="button"
                  onClick={() => void home.refetch()}
                  className="ml-2 underline underline-offset-4"
                >
                  重试
                </button>
              </p>
            )}
          </div>

          {hasArchive && (
            <button
              type="button"
              aria-label="查看旅程"
              onClick={() => archiveRef.current?.scrollIntoView({ behavior: "smooth" })}
              className="absolute bottom-5 right-5 flex h-10 w-10 items-center justify-center rounded-full border border-[var(--th-line)]/40 text-[var(--th-muted)] transition-colors hover:border-[var(--th-line)] sm:right-8"
            >
              ↓
            </button>
          )}
        </div>
      </section>

      {/* 门槛之下：旅程 */}
      <section ref={archiveRef} className="mx-auto w-full max-w-3xl px-5 sm:px-8">
        {notice && (
          <p role="status" className="mt-8 text-sm text-[var(--blood)]">
            {notice}
          </p>
        )}

        {journeys.length > 0 && (
          <div className="pt-14">
            <h2 className="text-xs tracking-[0.4em] text-[var(--dim)]">未完的旅程</h2>
            <div className="mt-2 divide-y divide-[var(--border)]">
              {journeys.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => onPlay(j.id)}
                  className="group w-full py-5 text-left"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="font-serif text-xl font-bold transition-colors group-hover:text-[var(--accent)]">
                      {j.guestName}
                      <span className="ml-3 text-sm font-normal text-[var(--dim)]">
                        {ui.hatLabels ? `${j.hat === "white" ? ui.hatLabels.white : ui.hatLabels.black} · ` : ""}{j.identityLabel}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-[var(--dim)]">{formatTime(j.updatedAt)}</span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    第{j.day}天 · {j.phase} · {j.location}《{j.sceneTitle}》
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        <footer className="mt-16 border-t border-[var(--border)] pb-12 pt-6 text-xs leading-relaxed text-[var(--dim)]">
          <p>{th.footerNote}</p>
          <p className="mt-1">
            {th.attributionPrefix}{" "}
            <a
              href={home.data?.upstream.sourceUrl ?? "https://github.com/worldsimlife/worldsim"}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-dotted underline-offset-2"
            >
              WorldSim
            </a>
            {home.data ? ` v${home.data.upstream.version}` : ""} ·{" "}
            {home.data?.upstream.license ?? "MIT License · Copyright (c) 2026 WorldSim.Life"}
          </p>
        </footer>
      </section>

    </main>
  );
}

function SaveRow({
  save,
  loading,
  confirming,
  onLoad,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  save: Save;
  loading: boolean;
  confirming: boolean;
  onLoad: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  return (
    <div className="py-5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-serif text-lg font-bold">{save.name}</span>
        <span className="shrink-0 text-xs text-[var(--dim)]">{formatTime(save.updatedAt)}</span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">{save.summary}</p>
      {confirming ? (
        <div className="mt-3 flex items-center gap-4">
          <span className="text-sm text-[var(--blood)]">确定删除这个存档？</span>
          <button
            type="button"
            onClick={onConfirmDelete}
            className="text-sm font-bold text-[var(--blood)] underline underline-offset-4"
          >
            删除
          </button>
          <button
            type="button"
            onClick={onCancelDelete}
            className="text-sm text-[var(--dim)] underline underline-offset-4"
          >
            取消
          </button>
        </div>
      ) : (
        <div className="mt-3 flex items-center gap-5">
          <button
            type="button"
            onClick={onLoad}
            disabled={loading}
            className="font-serif text-sm font-bold text-[var(--accent)] underline-offset-4 hover:underline disabled:opacity-50"
          >
            载入
          </button>
          <button
            type="button"
            onClick={onAskDelete}
            aria-label={`删除存档 ${save.name}`}
            className="text-sm text-[var(--dim)] underline-offset-4 hover:underline"
          >
            删除
          </button>
        </div>
      )}
    </div>
  );
}

/* ================= 叙事舞台 =================
   叙事是中心；世界状态收在右上角的抽屉里，不与故事抢层级。 */

type WorldTab = "relationships" | "conflicts" | "chronicle" | "album" | "saves" | "journey";

/* 场景视觉与场景/时间自适应主题由 pack 配置驱动（pack-ui.ts）：
   地点→素材映射、14 套场景主题、规则顺序都在 pack 的 theme.json ui 里，
   骨架只按规则解析。主题只换 CSS 变量，切换时颜色渐变。 */

/** 全屏看原图：完整不裁切，不叠加其他元素（重新生成/删除仍在原位置）。
 *  自由缩放：双指捏合缩放、缩放后拖动平移、双击在 1x/2x 间切换、
 *  桌面滚轮缩放（几何见 zoom.ts，剧照与相册共用）。
 *  交互不冲突：未缩放时点任意处退出（等一个双击窗，× 立即退出）；
 *  缩放状态下拖动平移、点击不退出（× 仍可退出）；缩回 1x 恢复点击退出。 */
function FullscreenImage({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const [view, setView] = useState<ZoomView>(IDENTITY_VIEW);
  const [animating, setAnimating] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startView: ZoomView;
    startMid: { x: number; y: number };
    startDist: number;
    last: { x: number; y: number };
    downTime: number;
    downPos: { x: number; y: number };
    moved: number;
    pinched: boolean;
  } | null>(null);
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const closeTimer = useRef<number | null>(null);

  const cancelPendingClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const sizes = () => ({
    image: {
      width: imgRef.current?.offsetWidth ?? 0,
      height: imgRef.current?.offsetHeight ?? 0,
    },
    container: {
      width: containerRef.current?.clientWidth ?? 0,
      height: containerRef.current?.clientHeight ?? 0,
    },
  });
  const localPoint = (e: { clientX: number; clientY: number }) => {
    const r = containerRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const twoPointers = () => {
    const [a, b] = [...pointers.current.values()];
    return {
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      dist: Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  // 滚轮缩放要 preventDefault 拦页面滚动，React 合成事件是 passive 的，
  // 必须原生挂载。Esc 退出同理挂 window。
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelPendingClose();
      setAnimating(false);
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const { image, container } = sizes();
      const r = el.getBoundingClientRect();
      const point = { x: e.clientX - r.left, y: e.clientY - r.top };
      setView((v) => zoomAt(v, point, v.scale * Math.exp(-delta * 0.0015), image, container));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      cancelPendingClose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose]);

  const handleTap = (point: { x: number; y: number }) => {
    const now = performance.now();
    const prev = lastTap.current;
    if (prev && now - prev.time < 320 && Math.hypot(point.x - prev.x, point.y - prev.y) < 48) {
      lastTap.current = null;
      cancelPendingClose();
      setAnimating(true);
      const { image, container } = sizes();
      setView((v) => (v.scale > 1
        ? IDENTITY_VIEW
        : zoomAt(v, point, DOUBLE_TAP_SCALE, image, container)));
      return;
    }
    lastTap.current = { time: now, ...point };
    if (viewRef.current.scale <= 1) {
      // 等双击窗再退出：窗内第二下是双击放大，不是退出。
      cancelPendingClose();
      closeTimer.current = window.setTimeout(onClose, 300);
    }
    // 缩放状态下单击不退出。
  };

  const onPointerDown = (e: React.PointerEvent) => {
    cancelPendingClose();
    setAnimating(false);
    try {
      containerRef.current?.setPointerCapture(e.pointerId);
    } catch { /* 指针已释放时忽略 */ }
    const point = localPoint(e);
    pointers.current.set(e.pointerId, point);
    if (pointers.current.size === 1) {
      gesture.current = {
        startView: viewRef.current,
        startMid: point,
        startDist: 0,
        last: point,
        downTime: performance.now(),
        downPos: point,
        moved: 0,
        pinched: false,
      };
    } else if (pointers.current.size === 2 && gesture.current) {
      // 第二指落下：以当前视图重定捏合基线，避免跳变。
      const { mid, dist } = twoPointers();
      gesture.current.pinched = true;
      gesture.current.startView = viewRef.current;
      gesture.current.startMid = mid;
      gesture.current.startDist = dist;
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    const point = localPoint(e);
    pointers.current.set(e.pointerId, point);
    g.moved = Math.max(g.moved, Math.hypot(point.x - g.downPos.x, point.y - g.downPos.y));
    const { image, container } = sizes();
    if (pointers.current.size >= 2) {
      const { mid, dist } = twoPointers();
      setView(pinchView(g.startView, g.startMid, mid, g.startDist, dist, image, container));
    } else if (viewRef.current.scale > 1) {
      const dx = point.x - g.last.x;
      const dy = point.y - g.last.y;
      setView((v) => clampView({ ...v, x: v.x + dx, y: v.y + dy }, image, container));
    }
    g.last = point;
  };

  const onPointerEnd = (e: React.PointerEvent) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (!g) return;
    if (pointers.current.size === 1) {
      // 捏合松开一指：剩余指重定平移基线，避免跳变；本次手势不算点按。
      const [remaining] = [...pointers.current.values()];
      g.startView = viewRef.current;
      g.last = remaining;
      g.downPos = remaining;
      return;
    }
    if (pointers.current.size > 0) return;
    gesture.current = null;
    const isTap = !g.pinched
      && performance.now() - g.downTime < 350
      && g.moved < 12;
    if (isTap) handleTap(localPoint(e));
  };

  const zoomed = view.scale > 1;
  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 z-[70] flex touch-none select-none items-center justify-center overflow-hidden bg-black/95 ${zoomed ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
      role="dialog"
      aria-label={alt}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onContextMenu={(e) => e.preventDefault()}
    >
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        draggable={false}
        onTransitionEnd={() => setAnimating(false)}
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          transition: animating ? "transform 220ms ease" : "none",
        }}
        className="max-h-full max-w-full object-contain will-change-transform"
      />
      <button
        type="button"
        aria-label="关闭"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={() => {
          cancelPendingClose();
          onClose();
        }}
        className="absolute right-4 top-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-black/40 text-xl text-[#f5ecdc]/90 backdrop-blur transition-colors hover:bg-black/60"
      >
        ×
      </button>
    </div>
  );
}

/** 单幕叙事：memo 化，输入框打字、新幕追加时已渲染的幕次不重排。 */
const TurnArticle = memo(function TurnArticle({
  turn,
  latest,
  imageAvailable,
  stillBusy,
  onGenerateStill,
}: {
  turn: Turn;
  latest: boolean;
  imageAvailable: boolean;
  stillBusy: boolean;
  onGenerateStill: (turnNo: number, regenerate: boolean) => void;
}) {
  const [stillFullscreen, setStillFullscreen] = useState(false);
  return (
    <article className={`scroll-mt-28 ${latest ? "fade-up" : ""}`} data-turn-idx={turn.idx}>
      {turn.playerAction && (
        <p className="mb-4 text-right font-serif text-[15px] italic leading-relaxed text-[var(--dim)]">
          — {turn.playerAction}
        </p>
      )}
      <p className="mb-3 text-[11px] tracking-[0.3em] text-[var(--accent)]">
        第{turn.day}天 · {turn.phase} · {turn.location}
      </p>
      {turn.narrative.split(/\n\s*\n/).map((para, pi) => (
        <p key={pi} className="mb-4 font-serif text-[17px] leading-[1.95]">
          {para.trim()}
        </p>
      ))}
      {/* 剧照在文末：读完这一幕再决定留不留，不打断正文。
          已生成的直接显示；占位只在换场景的新幕与最新幕
          （服务端 stillOffer 定），不支持生图时服务端不给占位，
          这里也不渲染任何入口。编年史不放剧照。 */}
      {turn.still ? (
        <figure className="relative mb-5 mt-1 overflow-hidden rounded-[var(--radius)]">
          <img
            src={turn.still.dataUrl}
            alt={`${turn.location}《${turn.sceneTitle}》剧照`}
            onClick={() => setStillFullscreen(true)}
            className="aspect-[16/9] w-full cursor-zoom-in object-cover"
          />
          {stillFullscreen && (
            <FullscreenImage
              src={turn.still.dataUrl}
              alt={`${turn.location}《${turn.sceneTitle}》剧照`}
              onClose={() => setStillFullscreen(false)}
            />
          )}
          {imageAvailable && (
            <button
              type="button"
              disabled={stillBusy}
              onClick={() => onGenerateStill(turn.idx, true)}
              className="absolute bottom-2.5 right-2.5 rounded-full bg-black/35 px-3 py-1 text-xs text-[#f5ecdc]/90 backdrop-blur transition-colors hover:bg-black/55 disabled:opacity-70"
            >
              {stillBusy ? <span className="pulse-dot">重新生成中…</span> : "重新生成"}
            </button>
          )}
        </figure>
      ) : turn.stillOffer ? (
        /* 占位只是一行虚线小字条，不预留图片高度、不打断阅读；
           点击生成中才展开成 16/9 区域承接即将出现的图。 */
        <button
          type="button"
          disabled={stillBusy}
          onClick={() => onGenerateStill(turn.idx, false)}
          className={`mb-5 mt-1 flex w-full items-center justify-center rounded-[var(--radius)] border border-dashed border-[var(--border)] font-serif text-[13px] tracking-[0.2em] text-[var(--dim)] transition-all duration-500 hover:border-[var(--accent)] hover:text-[var(--text)] disabled:opacity-80 ${
            stillBusy
              ? "aspect-[16/9] bg-gradient-to-br from-[var(--surface-2)]/60 to-[var(--bg)]"
              : "py-2.5"
          }`}
        >
          {stillBusy ? <span className="pulse-dot">正在为这一幕留剧照…</span> : "为这一幕留一张剧照"}
        </button>
      ) : null}
    </article>
  );
});

function PlayView({ ui, packId, journeyId, onExit, onForked }: { ui: PackUi; packId: string; journeyId: string; onExit: () => void; onForked: (id: string) => void }) {
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["journey", journeyId],
    queryFn: () => api.getJourney({ id: journeyId }),
  });
  const [actionText, setActionText] = useState("");
  // 回到这段旅程时，上一轮若还在生成，立刻恢复生成中状态。
  const [pending, setPending] = useState<PendingAdvance | null>(() => {
    const stored = loadPendingAdvance(ui.storagePrefix, journeyId);
    return stored && !stored.error ? stored : null;
  });
  const [failedAdvance, setFailedAdvance] = useState<PendingAdvance | null>(() => {
    const stored = loadPendingAdvance(ui.storagePrefix, journeyId);
    return stored?.error ? stored : null;
  });
  const [error, setError] = useState("");
  const [worldOpen, setWorldOpen] = useState(false);
  // 聊天对象：顶栏按当前场景匹配（见下方 presentChatTargets），
  // 关系页则点谁聊谁；null 表示没打开。
  const [chatTarget, setChatTarget] = useState<string | null>(null);
  // 剧照生成状态按幕隔离：多个占位可同时生成，各自的忙碌态互不
  // 覆盖、互不清零（单值状态会让先点的占位提前恢复可点、后返回
  // 的把还在生成的清掉）。结果同样按 vars.turnNo 落位。
  const [stillBusyTurns, setStillBusyTurns] = useState<ReadonlySet<number>>(new Set());
  const generateStill = useMutation({
    mutationFn: (vars: { turnNo: number; regenerate: boolean }) =>
      api.generateStill({ journeyId, ...vars }),
    onMutate: (vars) =>
      setStillBusyTurns((prev) => new Set(prev).add(vars.turnNo)),
    onSuccess: (data, vars) => {
      queryClient.setQueryData<Detail>(["journey", journeyId], (old) =>
        old
          ? {
              ...old,
              turns: old.turns.map((t) =>
                t.idx === vars.turnNo
                  ? { ...t, still: { id: data.still.id, dataUrl: data.still.dataUrl }, stillOffer: false }
                  : t,
              ),
            }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: ["album", journeyId] });
    },
    onSettled: (_data, _error, vars) =>
      setStillBusyTurns((prev) => {
        const next = new Set(prev);
        next.delete(vars.turnNo);
        return next;
      }),
  });
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const resumedTurnRef = useRef<string | null>(null);
  // 主舞台只渲染已加载的一窗幕次；向上翻时分段补更早的，补入时
  // 按高度差补偿滚动，阅读位置不跳。打开时直接定位到最新一幕。
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const positionedRef = useRef(false);
  const lastTurnIdRef = useRef<string | null>(null);
  const anchorCleanupRef = useRef<(() => void) | null>(null);
  const scrollArmedRef = useRef(false);
  // 滚动容器是 SDK 根元素而非 window：锚定补页前最旧一幕的位置，
  // 补入后按位置差补偿，正在读的那一幕留在原地。
  const prependAnchorRef = useRef<{ idx: number; top: number } | null>(null);

  const advance = useMutation({
    mutationFn: (vars: PendingAdvance) =>
      api.advance({ journeyId, action: vars.action, turnId: vars.turnId }),
    onSuccess: (data, vars) => {
      // 服务端只回最近一窗；与已加载幕次合并，新幕只追加渲染。
      queryClient.setQueryData<Detail>(["journey", journeyId], (old) =>
        old ? { ...data, turns: mergeTurns(old.turns, data.turns) } : data,
      );
      const chronicle = queryClient.getQueryData<{
        turns: Turn[];
        total: number;
        memories: string[];
      }>(["chronicle-turns", journeyId]);
      if (chronicle) {
        // 新幕并入编年史缓存；记忆条目可能新增，失效后下次打开重取。
        queryClient.setQueryData(["chronicle-turns", journeyId], {
          ...chronicle,
          turns: mergeTurns(chronicle.turns, data.turns),
          total: data.page.total,
        });
        void queryClient.invalidateQueries({ queryKey: ["chronicle-turns", journeyId] });
      }
      void queryClient.invalidateQueries({ queryKey: ["home"] });
      setActionText("");
      setPending((p) => (p?.turnId === vars.turnId ? null : p));
      setFailedAdvance((f) => (f?.turnId === vars.turnId ? null : f));
      if (loadPendingAdvance(ui.storagePrefix, journeyId)?.turnId === vars.turnId) {
        savePendingAdvance(ui.storagePrefix, journeyId, null);
      }
      setError("");
    },
    onError: (e, vars) => {
      const message = friendlyError(
        e,
        "世界在你眼前凝固了一瞬，这一幕没能成立。你的行动已经记下，点「再试一次」世界会接着运转，不必重打。",
      );
      const failed: PendingAdvance = { action: vars.action, turnId: vars.turnId, error: message };
      savePendingAdvance(ui.storagePrefix, journeyId, failed);
      setPending((p) => (p?.turnId === vars.turnId ? null : p));
      setFailedAdvance(failed);
    },
  });

  const loadEarlier = useMutation({
    mutationFn: (beforeIdx: number) =>
      api.getEarlierTurns({ journeyId, beforeIdx, limit: 20 }),
    onSuccess: (data) => {
      queryClient.setQueryData<Detail>(["journey", journeyId], (old) =>
        old ? { ...old, turns: mergeTurns(old.turns, data.turns) } : old,
      );
      // 滚动补偿在幕次提交后的 effect 里做（见下方 oldestIdx 监听），
      // 在这里量高度时新幕次还没进 DOM。
    },
    onError: () => {
      prependAnchorRef.current = null;
    },
  });

  function requestEarlier() {
    const oldest = detail.data?.turns[0];
    if (!oldest || oldest.idx <= 0 || loadEarlier.isPending) return;
    const el = document.querySelector(`[data-turn-idx="${oldest.idx}"]`);
    prependAnchorRef.current = el
      ? { idx: oldest.idx, top: el.getBoundingClientRect().top }
      : null;
    loadEarlier.mutate(oldest.idx);
  }

  // 提交后离开页面再回来：待处理轮次还在，自动带同一 turnId 续上——
  // 这一幕若已落库，直接呈现；还在生成，就继续等它完成。
  const detailTurns = detail.data?.turns;
  useEffect(() => {
    if (!pending || !detailTurns || resumedTurnRef.current === pending.turnId) return;
    resumedTurnRef.current = pending.turnId;
    if (detailTurns.some((t) => t.clientTurnId === pending.turnId)) {
      savePendingAdvance(ui.storagePrefix, journeyId, null);
      setPending(null);
      return;
    }
    advance.mutate(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, detailTurns, journeyId]);

  const pendingAction =
    pending && !(detailTurns ?? []).some((t) => t.clientTurnId === pending.turnId)
      ? pending.action
      : null;

  // 滚动锚点在页面最末（行动栏之后）：滚到底时最新一幕与生成中
  // 提示完整露在贴底行动栏上方，不被行动栏压住半截。提交后键盘
  // 收起、选项区收起会在滚动途中改页面高度，平滑滚动可能差一截
  // 停下——稍后检查，只差一截时补齐，用户已翻远则不打扰。
  function scrollToBottom(behavior?: ScrollBehavior) {
    bottomRef.current?.scrollIntoView({ behavior, block: "end" });
    const settle = setTimeout(() => {
      const el = bottomRef.current;
      if (!el) return;
      const gap = el.getBoundingClientRect().bottom - window.innerHeight;
      if (gap > 1 && gap < 480) el.scrollIntoView({ block: "end" });
    }, 550);
    return () => clearTimeout(settle);
  }

  // 新幕定位到开头（自己的行动在幕首）从头读，长叙事的开头不被
  // 跳过，幕短时滚动自然钳在底部、选项同屏。只发一次平滑滚动
  // 不够：键盘收起、输入框焦点恢复、浏览器滚动锚定都可能在回复
  // 落下后把页面又拉到底，所以落点偏了就在短窗口内复位一次；
  // 用户这期间自己滚动过则不打扰。
  function scrollToTurnStart(turn: Turn, behavior: ScrollBehavior) {
    const selector = `[data-turn-idx="${turn.idx}"]`;
    document.querySelector(selector)?.scrollIntoView({ behavior, block: "start" });
    saveSeenTurnId(ui.storagePrefix, journeyId, turn.id);
    let userScrolled = false;
    const markUserScroll = () => {
      userScrolled = true;
    };
    window.addEventListener("touchmove", markUserScroll, { passive: true, capture: true });
    window.addEventListener("wheel", markUserScroll, { passive: true, capture: true });
    const settle = setTimeout(() => {
      window.removeEventListener("touchmove", markUserScroll, { capture: true });
      window.removeEventListener("wheel", markUserScroll, { capture: true });
      if (userScrolled) return;
      const el = document.querySelector(selector);
      if (!el) return;
      // scroll-mt-28 把幕首停在顶栏下方约 112px；幕短钳在底部时
      // 幕首可以更低，那是正常落点，不复位。只有幕首被推到顶栏
      // 上方（页面被拉过头），或还没到底幕首却停得太低，才复位。
      const top = el.getBoundingClientRect().top;
      const bottomGap = bottomRef.current
        ? bottomRef.current.getBoundingClientRect().bottom - window.innerHeight
        : 0;
      if (top < 72 || (top > 152 && bottomGap > 1)) {
        el.scrollIntoView({ block: "start" });
      }
    }, 650);
    return () => {
      clearTimeout(settle);
      window.removeEventListener("touchmove", markUserScroll, { capture: true });
      window.removeEventListener("wheel", markUserScroll, { capture: true });
    };
  }

  function anchorTurnStart(turn: Turn, behavior: ScrollBehavior) {
    anchorCleanupRef.current?.();
    anchorCleanupRef.current = scrollToTurnStart(turn, behavior);
  }

  useEffect(() => () => anchorCleanupRef.current?.(), []);

  // 打开时：最新一幕还没读过（离开期间生成的回复）定位到它的
  // 开头；已读过则直接到底部选项与输入区。提交后滚到底看自己
  // 的行动与生成中提示（下方 effect）；新幕落下时定位幕首。
  // 向上补页不打扰阅读位置。
  const newestTurn = detail.data?.turns[detail.data.turns.length - 1] ?? null;
  const newestTurnId = newestTurn?.id ?? null;
  useEffect(() => {
    if (!detail.data) return;
    if (!positionedRef.current) {
      positionedRef.current = true;
      lastTurnIdRef.current = newestTurnId;
      if (newestTurn !== null && loadSeenTurnId(ui.storagePrefix, journeyId) !== newestTurn.id) {
        // 转场进入正式旅程的第一幕：从页面顶部看起（场景图与幕题
        // 在前），不要锚到幕首把人直接拉到底部选项区。
        if (detail.data.turns.length <= 1) {
          saveSeenTurnId(ui.storagePrefix, journeyId, newestTurn.id);
          document.querySelector("[data-play-top]")?.scrollIntoView({ block: "start" });
          return;
        }
        anchorTurnStart(newestTurn, "auto");
        return;
      }
      return scrollToBottom();
    }
    if (newestTurn !== null && newestTurnId !== lastTurnIdRef.current) {
      lastTurnIdRef.current = newestTurnId;
      anchorTurnStart(newestTurn, "smooth");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.data, newestTurnId]);

  useEffect(() => {
    if ((pendingAction || failedAdvance || error) && positionedRef.current) {
      return scrollToBottom("smooth");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAction, failedAdvance, error]);

  // 更早幕次补入后按锚点幕次的位置差补偿滚动，正在读的那一幕
  // 留在原地（滚动容器是 SDK 根元素，window 上量不到）。
  const oldestIdx = detail.data?.turns[0]?.idx ?? null;
  useEffect(() => {
    const anchor = prependAnchorRef.current;
    if (!anchor) return;
    prependAnchorRef.current = null;
    const el = document.querySelector(`[data-turn-idx="${anchor.idx}"]`);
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
  }, [oldestIdx]);

  // 向上滚到舞台顶部附近时自动补一页更早幕次；用户真正滚动过
  // 才武装，避免打开定位前误触发。
  const hasMoreBefore = (detail.data?.turns[0]?.idx ?? 0) > 0;
  useEffect(() => {
    const arm = () => {
      scrollArmedRef.current = true;
    };
    // capture：内层滚动容器的 scroll 事件也能收到。
    window.addEventListener("scroll", arm, { passive: true, capture: true });
    return () => window.removeEventListener("scroll", arm, { capture: true });
  }, []);
  useEffect(() => {
    const sentinel = topSentinelRef.current;
    if (!sentinel || !hasMoreBefore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && scrollArmedRef.current) {
          requestEarlier();
        }
      },
      { rootMargin: "600px 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMoreBefore, detail.data?.turns[0]?.idx, loadEarlier.isPending]);

  function submitAction(action: string) {
    const trimmed = action.trim();
    if (!trimmed) {
      setError("说说你想做什么，或者点一个行动。");
      return;
    }
    if (pending) return;
    // 先失焦：输入框带着焦点被禁用、回复后重新启用时，浏览器可能
    // 恢复焦点并把贴底输入框滚进视野，盖掉新幕开头的定位。
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setError("");
    const vars: PendingAdvance = { action: trimmed, turnId: newTurnId() };
    savePendingAdvance(ui.storagePrefix, journeyId, vars);
    setFailedAdvance(null);
    setPending(vars);
    advance.mutate(vars);
  }

  function retryAdvance() {
    if (!failedAdvance || pending) return;
    setError("");
    const vars: PendingAdvance = { action: failedAdvance.action, turnId: failedAdvance.turnId };
    savePendingAdvance(ui.storagePrefix, journeyId, vars);
    setFailedAdvance(null);
    setPending(vars);
    advance.mutate(vars);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    submitAction(actionText);
  }

  if (detail.isPending) {
    return <p className="px-5 py-24 text-center font-serif text-sm text-[var(--dim)]">{ui.loadingLine}</p>;
  }
  if (detail.error || !detail.data) {
    return (
      <main className="px-5 py-24 text-center">
        <p className="font-serif text-sm text-[var(--blood)]">这段旅程找不到了。</p>
        <button
          type="button"
          onClick={onExit}
          className="mt-5 rounded-full border border-[var(--border)] px-5 py-2 text-sm"
        >
          {ui.backLabel.replace(/^←\s*/, "")}
        </button>
      </main>
    );
  }

  const { journey, turns } = detail.data;
  const lastTurn = turns[turns.length - 1];
  const choices = lastTurn?.choices ?? [];
  const busy = pending !== null;
  const theme = resolveSceneTheme(ui, journey.location, journey.phase);
  // 顶栏「聊聊」跟随当前场景：此刻在场（正对话或同行）且配了聊天
  // 见过面的人都是对象，不指向配置里的默认那位。排序把最新一幕里
  // 最后被提到的排前面——多半正是刚开口/正对着你的对话对象，
  // 其余同行者随后；只有一位直接进，多位点开选人，眼前没有可聊
  // 的人就不显示（想找不在场的人，关系页有各自的入口）。
  const presentChatTargets = detail.data.state.relationships
        .filter((r) => r.chat && r.present)
        .map((r) => ({
          name: r.name,
          affinity: r.affinity,
          mentionedAt: Math.max(
            lastTurn?.narrative.lastIndexOf(r.name) ?? -1,
            lastTurn?.narrative.lastIndexOf(r.name.split(" ")[0] ?? r.name) ?? -1,
          ),
        }))
        .sort((a, b) => b.mentionedAt - a.mentionedAt || b.affinity - a.affinity);

  return (
    // overflow-anchor 关掉：内容变高时浏览器不要自作主张把视野
    // 锚在贴底输入栏上，滚动位置只由上面的定位逻辑决定。
    <main
      data-play-top
      data-scene-theme={theme.name}
      style={theme.vars}
      className={`scene-theme min-h-screen bg-[var(--bg)] text-[var(--text)] [overflow-anchor:none] ${
        theme.bright ? "scene-theme-bright" : "scene-theme-dark"
      }`}
    >
      <div className="mx-auto w-full max-w-3xl px-5 sm:px-8">
      {/* 顶栏：时间、地点，与通往世界状态的门 */}
      <div className="sticky top-0 z-20 -mx-5 bg-[var(--bg)]/90 px-5 pb-3 pt-safe backdrop-blur sm:-mx-8 sm:px-8">
        <div className="flex items-center justify-between gap-3 pt-3">
          <button
            type="button"
            onClick={onExit}
            className="shrink-0 text-sm text-[var(--dim)] transition-colors hover:text-[var(--text)]"
          >
            {ui.backLabel}
          </button>
          <p className="min-w-0 truncate text-center font-serif text-sm text-[var(--dim)]">
            第{journey.day}天 · {journey.phase} · {journey.location}
          </p>
          <span className="relative flex shrink-0 items-center gap-2">
            {presentChatTargets.length > 0 && (
              <button
                type="button"
                aria-haspopup={presentChatTargets.length > 1 ? "menu" : undefined}
                aria-expanded={presentChatTargets.length > 1 ? chatMenuOpen : undefined}
                onClick={() => {
                  const only = presentChatTargets[0];
                  if (presentChatTargets.length === 1 && only) {
                    setChatTarget(only.name);
                  } else {
                    setChatMenuOpen((open) => !open);
                  }
                }}
                className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                {ui.chat.shortLabel}
              </button>
            )}
            {chatMenuOpen && presentChatTargets.length > 1 && (
              <span
                role="menu"
                aria-label="和谁聊聊"
                className="absolute right-0 top-full z-30 mt-2 flex min-w-36 flex-col overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-1 shadow-lg"
              >
                {presentChatTargets.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setChatMenuOpen(false);
                      setChatTarget(t.name);
                    }}
                    className="px-4 py-2 text-left font-serif text-sm transition-colors hover:bg-[var(--surface-2)] hover:text-[var(--accent)]"
                  >
                    {ui.chat?.characters?.[t.name]?.displayName ?? t.name}
                  </button>
                ))}
              </span>
            )}
            <button
              type="button"
              onClick={() => setWorldOpen(true)}
              className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              世界
            </button>
          </span>
        </div>
      </div>

      {/* 场景：视觉随区域档案走 */}
      {(() => {
        const visual = resolveSceneVisual(ui, journey.location);
        const visualUrl = packAssetUrl(packId, visual.asset);
        const bright = visual.bright ?? theme.bright;
        return (
          <div
            className="relative mt-3 overflow-hidden rounded-[var(--radius)] bg-gradient-to-br from-[var(--surface-2)] to-[var(--bg)]"
          >
            {visualUrl ? (
              <img
                src={visualUrl}
                alt={visual.alt}
                className="aspect-[16/7] w-full object-cover sm:aspect-[16/6]"
              />
            ) : (
              <div className="aspect-[16/7] w-full sm:aspect-[16/6]" role="img" aria-label={visual.alt} />
            )}
            <div
              className="absolute inset-x-0 bottom-0 p-5 pt-12"
              style={{
                background: bright
                  ? `linear-gradient(to top, ${ui.sceneCaption.brightFade}e6, transparent)`
                  : "linear-gradient(to top, rgba(0,0,0,0.75), transparent)",
                color: bright ? ui.sceneCaption.brightInk : ui.sceneCaption.darkInk,
              }}
            >
              <p className="font-serif text-2xl font-black">《{journey.sceneTitle}》</p>
              <p
                className="mt-0.5 text-xs"
                style={{ color: bright ? ui.sceneCaption.brightMuted : ui.sceneCaption.darkMuted }}
              >
                {journey.guestName} · {journey.location}
              </p>
            </div>
          </div>
        );
      })()}

      {/* 叙事：当下舞台，只挂已加载的一窗；更早的向上翻分段补入，
          全文在编年史里查。 */}
      <div className="mx-auto mt-10 max-w-2xl space-y-12">
        <div ref={topSentinelRef} aria-hidden="true" />
        {hasMoreBefore && (
          <div className="-mt-6 text-center">
            <button
              type="button"
              onClick={requestEarlier}
              disabled={loadEarlier.isPending}
              className="rounded-full border border-dashed border-[var(--border)] px-5 py-2 text-[13px] text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)] disabled:opacity-60"
            >
              {loadEarlier.isPending
                ? "正在翻回更早的幕次…"
                : `更早的幕次（已历 ${detail.data.page.total} 幕，向上翻或点这里）`}
            </button>
          </div>
        )}
        {turns.map((turn, i) => (
          <TurnArticle
            key={turn.id}
            turn={turn}
            latest={i === turns.length - 1}
            imageAvailable={detail.data.imageAvailable}
            stillBusy={stillBusyTurns.has(turn.idx)}
            onGenerateStill={(turnNo, regenerate) =>
              generateStill.mutate({ turnNo, regenerate })}
          />
        ))}

        {pendingAction && (
          <div className="fade-up">
            <p className="mb-4 text-right font-serif text-[15px] italic leading-relaxed text-[var(--dim)]">
              — {pendingAction}
            </p>
            <p role="status" className="font-serif text-base text-[var(--dim)]">
              世界正在运转
              <span className="pulse-dot"> · </span>
              <span className="pulse-dot" style={{ animationDelay: "0.2s" }}>· </span>
              <span className="pulse-dot" style={{ animationDelay: "0.4s" }}>·</span>
            </p>
          </div>
        )}
      </div>

      {/* 行动入口：观察、交谈、移动、等待都可以，不必是两难 */}
      {!busy && choices.length > 0 && (
        <div className="mx-auto mt-10 grid max-w-2xl gap-2.5 sm:grid-cols-2">
          {choices.map((choice) => (
            <button
              key={choice}
              type="button"
              onClick={() => submitAction(choice)}
              className="rounded-[var(--radius)] border border-transparent bg-[var(--surface)] px-5 py-4 text-left font-serif text-[15px] leading-relaxed transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--surface-2)]"
            >
              {choice}
            </button>
          ))}
        </div>
      )}

      {(error || failedAdvance) && (
        <div role="status" className="mx-auto mt-6 max-w-2xl text-sm text-[var(--blood)]">
          <p>{error || failedAdvance?.error}</p>
          {failedAdvance && (
            <button
              type="button"
              disabled={busy}
              onClick={retryAdvance}
              className="mt-2 rounded-full border border-[var(--border)] px-4 py-1.5 text-sm text-[var(--text)] disabled:opacity-50"
            >
              {busy ? "世界正在运转…" : "再试一次"}
            </button>
          )}
        </div>
      )}

      {/* 行动：贴在舞台下方，随手可及 */}
      <div className="sticky bottom-0 -mx-5 mt-10 bg-gradient-to-t from-[var(--bg)] via-[var(--bg)]/95 to-transparent px-5 pb-safe pt-6 sm:-mx-8 sm:px-8">
        <div className="mx-auto max-w-2xl pb-4">
          <form onSubmit={onSubmit} className="flex gap-2">
            <label htmlFor="free-action" className="sr-only">
              自由行动
            </label>
            <input
              id="free-action"
              {...FIELDS.advance.action}
              value={actionText}
              onChange={(e) => setActionText(e.target.value)}
              disabled={busy}
              placeholder={busy ? "世界正在运转…" : "你想做什么、说什么…"}
              className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 outline-none transition-colors focus:border-[var(--accent)] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={busy}
              className="shrink-0 rounded-full bg-[var(--accent)] px-6 py-3 font-serif font-bold text-[var(--on-accent)] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              行动
            </button>
          </form>
          <button
            type="button"
            onClick={() => submitAction("先不介入，观察他们各自如何决定")}
            disabled={busy}
            className="mt-2 w-full py-1.5 text-center font-serif text-sm text-[var(--dim)] transition-colors hover:text-[var(--text)] disabled:opacity-50"
          >
            先不介入，让他们自己往下走 →
          </button>
        </div>
      </div>

      {/* 页面最末的滚动锚点：滚到这里才是真正拉到底 */}
      <div ref={bottomRef} aria-hidden="true" />

      {worldOpen && (
        <WorldDrawer
          ui={ui}
          packId={packId}
          journey={journey}
          detail={detail.data}
          onClose={() => setWorldOpen(false)}
          onExit={onExit}
          onChat={(name) => {
            setWorldOpen(false);
            setChatTarget(name);
          }}
          onForked={onForked}
        />
      )}
      {chatTarget && (
        <ChatView
          ui={ui}
          packId={packId}
          journeyId={journeyId}
          journey={journey}
          character={chatTarget}
          onClose={() => setChatTarget(null)}
        />
      )}
      </div>
    </main>
  );
}

/* ================= 世界抽屉 ================= */

const WORLD_TABS: [WorldTab, string][] = [
  ["relationships", "关系"],
  ["conflicts", "冲突"],
  ["chronicle", "编年史"],
  ["album", "相册"],
  ["journey", "旅程"],
];

function WorldDrawer({
  ui,
  packId,
  journey,
  detail,
  onClose,
  onExit,
  onChat,
  onForked,
}: {
  ui: PackUi;
  packId: string;
  journey: Journey;
  detail: Detail;
  onClose: () => void;
  onExit: () => void;
  onChat: (name: string) => void;
  onForked: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const { state } = detail;
  const [tab, setTab] = useState<WorldTab>("relationships");
  // 编年史全文按需取：打开标签时才下发全部幕次，主舞台只持最近一窗。
  const chronicleQuery = useQuery({
    queryKey: ["chronicle-turns", journey.id],
    queryFn: () => api.getChronicleTurns({ journeyId: journey.id }),
    enabled: tab === "chronicle",
  });
  const chronicleTurns = chronicleQuery.data?.turns ?? detail.turns;
  const chronicleMemories = chronicleQuery.data?.memories ?? state.memories;
  const chronicleLoading = tab === "chronicle" && chronicleQuery.isPending;
  const [saveName, setSaveName] = useState(
    `第${journey.day}天 · ${journey.location}《${journey.sceneTitle}》`,
  );
  const [notice, setNotice] = useState("");
  const [confirmFork, setConfirmFork] = useState<number | null>(null);
  const fork = useMutation({
    mutationFn: (turnNo: number) => api.forkJourney({ journeyId: journey.id, turnNo }),
    onSuccess: (data) => {
      setConfirmFork(null);
      onClose();
      onForked((data as { journey: { id: string } }).journey.id);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "分叉失败，请重试。"),
  });
  const [confirmReset, setConfirmReset] = useState(false);
  // 关系/冲突列表保持克制，点开哪项看哪项的具体内容。
  const [openRel, setOpenRel] = useState<string | null>(null);
  const [openConflict, setOpenConflict] = useState<string | null>(null);
  // 编年史是长篇阅读面：抽屉内容区独立滚动，离开标签页时记下
  // 阅读位置，回来原样恢复；编年史组件常驻挂载，展开状态不丢。
  const drawerScrollRef = useRef<HTMLDivElement>(null);
  const chronicleScrollRef = useRef<number | null>(null);

  function switchTab(next: WorldTab) {
    if (tab === "chronicle" && next !== "chronicle") {
      chronicleScrollRef.current = drawerScrollRef.current?.scrollTop ?? null;
    }
    setTab(next);
  }

  useEffect(() => {
    if (tab !== "chronicle" && drawerScrollRef.current) {
      drawerScrollRef.current.scrollTop = 0;
    }
  }, [tab]);
  const home = useQuery({
    queryKey: ["home"],
    queryFn: () => api.getHome({}),
    enabled: tab === "saves",
  });

  const saveGame = useMutation({
    mutationFn: () => api.saveGame({ journeyId: journey.id, name: saveName.trim() }),
    onSuccess: (data) => {
      setNotice(`已存档「${data.save.name}」。`);
      void queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "存档失败，请重试。"),
  });

  const deleteJourney = useMutation({
    mutationFn: () => api.deleteJourney({ journeyId: journey.id }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["home"] });
      onClose();
      onExit();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : "删除失败，请重试。"),
  });

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 sm:items-center"
      role="dialog"
      aria-label="世界状态"
    >
      <div className="flex h-[92svh] w-full max-w-2xl flex-col rounded-t-3xl border border-[var(--border)] bg-[var(--bg)] px-5 sm:h-[88svh] sm:rounded-3xl sm:px-7">
        <div className="shrink-0 pt-5">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-xl font-black">世界</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭世界状态"
              className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm text-[var(--dim)]"
            >
              关闭
            </button>
          </div>
          <div className="mt-4 flex gap-5 border-b border-[var(--border)]" role="tablist" aria-label="世界状态分类">
            {WORLD_TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => switchTab(key)}
                className={`-mb-px border-b-2 pb-2.5 font-serif text-[15px] transition-colors ${
                  tab === key
                    ? "border-[var(--accent)] font-bold text-[var(--text)]"
                    : "border-transparent text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {notice && (
          <p role="status" className="mt-4 shrink-0 text-sm text-[var(--accent)]">
            {notice}
          </p>
        )}

        {confirmFork !== null && (
          <div className="mt-4 flex shrink-0 flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] px-4 py-3">
            <p className="font-serif text-sm">从第{confirmFork + 1}幕分叉出一条新旅程？原旅程保留不动。</p>
            <button
              type="button"
              disabled={fork.isPending}
              onClick={() => fork.mutate(confirmFork)}
              className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm text-white disabled:opacity-50"
            >
              {fork.isPending ? "分叉中…" : "分叉"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmFork(null)}
              className="py-1.5 text-sm text-[var(--dim)]"
            >
              算了
            </button>
          </div>
        )}

        <div ref={drawerScrollRef} className="min-h-0 flex-1 overflow-y-auto pb-safe">
        {tab === "relationships" && (
          <div className="divide-y divide-[var(--border)] pb-8">
            {state.relationships.length === 0 && (
              <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">
                你还没有真正遇见谁。
              </p>
            )}
            {state.relationships.map((r) => {
              const open = openRel === r.name;
              const short = r.name.split("·")[0] ?? r.name;
              return (
                <div key={r.name}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`rel-detail-${r.name}`}
                    onClick={() => setOpenRel(open ? null : r.name)}
                    className="flex w-full items-baseline justify-between gap-3 py-4 text-left"
                  >
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <span className="font-serif text-[17px] font-bold">{r.name}</span>
                      <span className="text-xs text-[var(--dim)]">{r.role}</span>
                      {r.present && (
                        <span className="text-xs text-[var(--accent)]">在你身边</span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-baseline gap-2">
                      <span className="text-xs text-[var(--dim)]">
                        {r.attitude} · 好感 {r.affinity}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`text-lg leading-none text-[var(--dim)] transition-transform duration-300 ${
                          open ? "rotate-90" : ""
                        }`}
                      >
                        ›
                      </span>
                    </span>
                  </button>
                  {open && (
                    <div
                      id={`rel-detail-${r.name}`}
                      className="fade-up space-y-3 pb-6 text-[15px] leading-relaxed"
                    >
                      <div>
                        <p className="flex items-baseline justify-between gap-3">
                          <span>
                            对你的好感{" "}
                            <span className="font-serif text-lg font-bold">{r.affinity}</span>
                          </span>
                          <span className="text-sm text-[var(--dim)]">{r.attitude}</span>
                        </p>
                        <div
                          role="meter"
                          aria-label={`${r.name}对你的好感`}
                          aria-valuemin={-100}
                          aria-valuemax={100}
                          aria-valuenow={r.affinity}
                          className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]"
                        >
                          <div
                            className={`h-full rounded-full ${
                              r.affinity >= 0 ? "bg-[var(--accent)]" : "bg-[var(--blood)]"
                            }`}
                            style={{ width: `${((r.affinity + 100) / 200) * 100}%` }}
                          />
                        </div>
                        {r.autonomy && (
                          <p className="mt-2 text-sm text-[var(--dim)]">
                            {r.autonomy.tier} · 偏离 {r.autonomy.deviation}
                            {r.autonomy.pressure
                              ? ` · 压力${r.autonomy.pressure}`
                              : ""}
                            {r.autonomy.defense
                              ? ` · 防御${r.autonomy.defense}`
                              : ""}
                          </p>
                        )}
                      </div>
                      {r.present ? (
                        <p className="text-[var(--dim)]">
                          此刻就在你身边——{journey.location}，第{journey.day}天{journey.phase}。
                        </p>
                      ) : r.lastEncounter ? (
                        <p className="text-[var(--dim)]">
                          上一次与{short}同场，是第{r.lastEncounter.day}天
                          {r.lastEncounter.phase}，《{r.lastEncounter.sceneTitle}》那一幕。
                        </p>
                      ) : null}
                      {r.chat && (
                        <button
                          type="button"
                          onClick={() => onChat(r.name)}
                          className="rounded-full bg-[var(--accent)] px-6 py-2.5 font-serif font-bold text-[var(--on-accent)] transition-opacity hover:opacity-90"
                        >
                          {ui.chat.entryLabel.replaceAll("{name}", ui.chat.characters?.[r.name]?.displayName ?? short)}
                        </button>
                      )}
                      {r.nowLine && (
                        <p className="font-serif text-[var(--text)]/85">{r.nowLine}</p>
                      )}
                      {(r.outfit || r.items.length > 0) && (
                        <p className="font-serif text-[var(--text)]/85">
                          {r.present ? "此刻" : "你上次看见时"}
                          {r.outfit ? `穿着${r.outfit}` : ""}
                          {r.outfit && r.items.length > 0 ? "，" : ""}
                          {r.items.length > 0
                            ? `随身带着${r.items.join("、")}`
                            : ""}
                          。
                        </p>
                      )}
                      {r.note && <p>{r.note}</p>}
                      {r.impressions.map((impression, i) => (
                        <p key={i} className="font-serif text-[var(--text)]/85">
                          {impression}
                        </p>
                      ))}
                      {tensionLine(r.dilemma) && (
                        <p className="font-serif text-[var(--text)]/85">
                          {tensionLine(r.dilemma)}
                        </p>
                      )}
                      {r.unfinished.length > 0 && (
                        <div className="pt-2">
                          <p className="text-xs tracking-wide text-[var(--dim)]">
                            未了的事
                          </p>
                          <ul className="mt-2 space-y-2">
                            {r.unfinished.map((m, i) => (
                              <li key={i} className="flex gap-2.5 font-serif">
                                <span aria-hidden="true" className="shrink-0 text-[var(--accent)]">
                                  —
                                </span>
                                <span>{m}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {r.memories.length > 0 && (
                        <div className="pt-2">
                          <p className="text-xs tracking-wide text-[var(--dim)]">
                            一起经历的
                          </p>
                          <ul className="mt-2 space-y-2">
                            {r.memories.map((m, i) => (
                              <li key={i} className="flex gap-2.5 font-serif">
                                <span aria-hidden="true" className="shrink-0 text-[var(--accent)]">
                                  —
                                </span>
                                <span>{m}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {!r.present &&
                        !r.autonomy &&
                        !r.lastEncounter &&
                        !r.nowLine &&
                        !r.outfit &&
                        r.items.length === 0 &&
                        !r.note &&
                        r.impressions.length === 0 &&
                        r.unfinished.length === 0 &&
                        r.memories.length === 0 && (
                          <p className="text-[var(--dim)]">
                            你们之间还没有留下单独的记录。
                          </p>
                        )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {tab === "conflicts" && (
          <div className="divide-y divide-[var(--border)] pb-8">
            {state.conflicts.length === 0 && (
              <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">
                {ui.conflictsEmptyLine}
              </p>
            )}
            {state.conflicts.map((c, i) => {
              const key = `${c.title}-${i}`;
              const open = openConflict === key;
              return (
                <div key={key}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={`conflict-detail-${i}`}
                    onClick={() => setOpenConflict(open ? null : key)}
                    className="flex w-full items-baseline justify-between gap-3 py-4 text-left"
                  >
                    <span className="font-serif text-[17px] font-bold">《{c.title}》</span>
                    <span
                      aria-hidden="true"
                      className={`shrink-0 text-lg leading-none text-[var(--dim)] transition-transform duration-300 ${
                        open ? "rotate-90" : ""
                      }`}
                    >
                      ›
                    </span>
                  </button>
                  {open && (
                    <div
                      id={`conflict-detail-${i}`}
                      className="fade-up space-y-3 pb-6 text-[15px] leading-relaxed"
                    >
                      {c.gist ? (
                        <>
                          <p className="font-serif">{c.gist}</p>
                          {c.involved.length > 0 && (
                            <p className="text-[var(--dim)]">
                              这条线牵着{c.involved.join("、")}。
                            </p>
                          )}
                          {c.recent && (
                            <p className="text-[var(--dim)]">
                              最近一次浮到你面前，是第{c.recent.day}天{c.recent.phase}，《
                              {c.recent.sceneTitle}》那一幕。
                            </p>
                          )}
                          {c.recentMemory && (
                            <p className="flex gap-2.5 font-serif">
                              <span aria-hidden="true" className="shrink-0 text-[var(--accent)]">
                                —
                              </span>
                              <span>{c.recentMemory}</span>
                            </p>
                          )}
                        </>
                      ) : (
                        <p className="font-serif text-[var(--dim)]">
                          这条线你还没有真正碰到。镇上的人偶尔提起，却还没走到你面前——等你遇见牵涉其中的人，它的样子会清楚起来。
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 编年史常驻挂载：切走再回来，展开的章节、搜索与阅读位置都在。 */}
        <div className={tab === "chronicle" ? "" : "hidden"}>
          {chronicleLoading ? (
            <p role="status" className="py-10 text-center font-serif text-sm text-[var(--dim)]">
              正在翻开编年史（共 {detail.page.total} 幕）…
            </p>
          ) : chronicleQuery.isError && !chronicleQuery.data ? (
            <div role="status" className="py-10 text-center">
              <p className="font-serif text-sm text-[var(--blood)]">
                编年史全文一时翻不开——更早的幕次都还在，只是没能取到。
              </p>
              <button
                type="button"
                onClick={() => void chronicleQuery.refetch()}
                className="mt-4 rounded-full border border-[var(--border)] px-5 py-2 text-sm transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                再翻一次
              </button>
            </div>
          ) : (
            <Chronicle
              turns={chronicleTurns}
              memories={chronicleMemories}
            people={state.relationships.map((r) => r.name)}
            active={tab === "chronicle"}
            scrollRef={drawerScrollRef}
              savedScrollRef={chronicleScrollRef}
              onFork={(turn) => setConfirmFork(turn.idx)}
            />
          )}
        </div>

        {tab === "saves" && (
          <div className="pb-8 pt-5">
            <label htmlFor="save-name" className="text-sm font-bold">
              存档名
            </label>
            <div className="mt-2 flex gap-2">
              <input
                {...FIELDS.saveGame.name}
                id="save-name"
                aria-label="存档名"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 outline-none transition-colors focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!saveName.trim()) {
                    setNotice("给存档起个名字。");
                    return;
                  }
                  saveGame.mutate();
                }}
                disabled={saveGame.isPending}
                className="shrink-0 rounded-full bg-[var(--accent)] px-6 py-2.5 font-serif font-bold text-[var(--on-accent)] transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {saveGame.isPending ? "存档中…" : "存档"}
              </button>
            </div>
            <p className="mt-2.5 text-xs text-[var(--dim)]">
              第{journey.day}天 · {journey.phase} · {journey.location}《{journey.sceneTitle}》
              ——载入存档会从那一刻分叉出新时间线。
            </p>
            {(home.data?.saves.length ?? 0) > 0 && (
              <div className="mt-6 divide-y divide-[var(--border)]">
                {home.data?.saves.map((s) => (
                  <div key={s.id} className="py-3.5">
                    <p className="font-serif font-bold">{s.name}</p>
                    <p className="mt-0.5 text-xs text-[var(--dim)]">{s.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "album" && <AlbumView packId={packId} journeyId={journey.id} />}

        {tab === "journey" && (
          <div className="pb-8 pt-5">
            <p className="font-serif text-lg font-bold">
              {journey.guestName}
              <span className="ml-3 text-sm font-normal text-[var(--dim)]">
                {ui.hatLabels ? `${journey.hat === "white" ? ui.hatLabels.white : ui.hatLabels.black} · ` : ""}{journey.identityLabel}
              </span>
            </p>
            {/* 标签固定列、值统一左对齐：长值自然换行与短数值同一基线，
                不再右对齐参差；随身按物品整词换行，不悬单字。 */}
            <dl className="mt-5 space-y-3.5 text-sm leading-relaxed">
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">所在</dt>
                <dd className="min-w-0 text-left">
                  {journey.location}《{journey.sceneTitle}》
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">循环</dt>
                <dd className="min-w-0 text-left">
                  第{journey.day}天 · {journey.phase} · 已历 {journey.turnCount} 幕
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">金钱</dt>
                <dd className="min-w-0 text-left">${journey.money}</dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">体力</dt>
                <dd
                  className={`min-w-0 text-left ${journey.health <= 30 ? "font-bold text-[var(--blood)]" : ""}`}
                >
                  {journey.health}
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">声望</dt>
                <dd className="min-w-0 text-left">
                  {journey.reputation > 0 ? `+${journey.reputation}` : journey.reputation}
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">装扮</dt>
                <dd className="min-w-0 text-left">{state.outfit || "—"}</dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">随身</dt>
                <dd className="min-w-0 text-left">
                  {state.inventory.length > 0
                    ? state.inventory.map((item, i) => (
                        <span key={`${item}-${i}`} className="whitespace-nowrap">
                          {item}
                          {i < state.inventory.length - 1 ? "、" : ""}
                        </span>
                      ))
                    : "空无一物"}
                </dd>
              </div>
            </dl>
            {state.sceneItems.length > 0 && (
              <div className="mt-6">
                <p className="text-sm text-[var(--dim)]">留在场景里的东西</p>
                <ul className="mt-2.5 space-y-2">
                  {state.sceneItems.map((item, i) => (
                    <li key={i} className="font-serif text-[15px] leading-relaxed">
                      {item.name}——{item.location}
                      {item.spot ? `·${item.spot}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {state.guestPromises.length > 0 && (
              <div className="mt-6">
                <p className="text-sm text-[var(--dim)]">你答应过的事</p>
                <ul className="mt-2.5 space-y-2">
                  {state.guestPromises.map((p, i) => (
                    <li key={i} className="font-serif text-[15px] leading-relaxed">
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {detail.syncCommit && (
              <p className="mt-8 text-xs text-[var(--dim)]">
                worldsim-web 同步 <code>{detail.syncCommit}</code>
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                onClose();
                onExit();
              }}
              className="mt-8 w-full rounded-full border border-[var(--border)] px-5 py-3.5 font-serif font-bold transition-colors hover:border-[var(--accent)]"
            >
              {ui.backLabel.replace(/^←\s*/, "")}
            </button>
            {confirmReset ? (
              <div className="mt-4 rounded-[var(--radius)] bg-[var(--surface)] px-5 py-4">
                <p className="text-sm leading-relaxed text-[var(--blood)]">
                  删除这段旅程与全部编年史，他们会忘掉你。其他旅程不受影响。确定吗？
                </p>
                <div className="mt-3 flex gap-5">
                  <button
                    type="button"
                    onClick={() => deleteJourney.mutate()}
                    disabled={deleteJourney.isPending}
                    className="font-serif text-sm font-bold text-[var(--blood)] underline underline-offset-4 disabled:opacity-60"
                  >
                    确定删除
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="text-sm text-[var(--dim)] underline underline-offset-4"
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="mt-3 w-full py-2 text-center font-serif text-sm text-[var(--blood)] underline-offset-4 hover:underline"
              >
                删除这段旅程
              </button>
            )}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

/* ================= 相册 =================
   预设图（到过/见过才露）、生成基准图、全部剧照（含被重新生成
   替换下来的旧图）。除预设外都可删：删当前剧照该幕回占位，
   删基准图下次开聊回占位再生成。 */

type Album = ApiResponse<typeof api, "getAlbum">;
type AlbumItem = Album["items"][number];

const ALBUM_GROUPS: [AlbumItem["kind"], string][] = [
  ["still", "剧照"],
  ["baseline", "基准图"],
  ["preset", "预设图"],
];

function AlbumView({ packId, journeyId }: { packId: string; journeyId: string }) {
  const queryClient = useQueryClient();
  const album = useQuery({
    queryKey: ["album", journeyId],
    queryFn: () => api.getAlbum({ journeyId }),
  });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState<{ src: string; alt: string } | null>(null);
  const remove = useMutation({
    mutationFn: (item: AlbumItem) =>
      api.deleteAlbumImage({ journeyId, kind: item.kind, id: item.id }),
    onSuccess: () => {
      setConfirmDelete(null);
      void queryClient.invalidateQueries({ queryKey: ["album", journeyId] });
      void queryClient.invalidateQueries({ queryKey: ["journey", journeyId] });
    },
  });

  if (album.isPending) {
    return <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">正在翻开相册…</p>;
  }
  if (album.isError || !album.data) {
    return <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">相册一时翻不开。</p>;
  }
  const items = album.data.items;
  if (items.length === 0) {
    return (
      <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">
        相册还空着。走过的地方、见过的人，会慢慢留在这里。
      </p>
    );
  }
  return (
    <div className="pb-8 pt-5">
      {fullscreen && (
        <FullscreenImage src={fullscreen.src} alt={fullscreen.alt} onClose={() => setFullscreen(null)} />
      )}
      {ALBUM_GROUPS.map(([kind, label]) => {
        const group = items.filter((i) => i.kind === kind);
        if (group.length === 0) return null;
        return (
          <section key={kind} className="mb-8">
            <h3 className="mb-3 text-xs tracking-[0.4em] text-[var(--dim)]">{label}</h3>
            <div className="grid grid-cols-2 gap-3">
              {group.map((item) => {
                const src = item.dataUrl ?? packAssetUrl(packId, item.asset) ?? "";
                const confirming = confirmDelete === item.id;
                return (
                  <figure key={item.id} className="overflow-hidden rounded-[var(--radius)] bg-[var(--surface)]">
                    <img
                      src={src}
                      alt={item.title}
                      loading="lazy"
                      onClick={() => src && setFullscreen({ src, alt: item.title })}
                      className={kind === "still"
                        ? "aspect-[16/9] w-full cursor-zoom-in object-cover"
                        : "aspect-[4/5] w-full cursor-zoom-in object-cover object-top"}
                    />
                    <figcaption className="px-3 py-2.5">
                      <p className="truncate font-serif text-[13px]">{item.title}</p>
                      <p className="mt-0.5 truncate text-xs text-[var(--dim)]">
                        {item.subtitle}
                        {item.kind === "still" && !item.current ? " · 已替换" : ""}
                      </p>
                      {item.deletable && (
                        confirming ? (
                          <span className="mt-1.5 flex gap-3 text-xs">
                            <button
                              type="button"
                              disabled={remove.isPending}
                              onClick={() => remove.mutate(item)}
                              className="font-bold text-[var(--blood)] underline underline-offset-4 disabled:opacity-60"
                            >
                              确定删除
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(null)}
                              className="text-[var(--dim)] underline underline-offset-4"
                            >
                              算了
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(item.id)}
                            className="mt-1.5 text-xs text-[var(--dim)] underline-offset-4 hover:text-[var(--blood)] hover:underline"
                          >
                            删除
                          </button>
                        )
                      )}
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
