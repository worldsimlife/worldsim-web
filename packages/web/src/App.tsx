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
import { FullscreenImage } from "./FullscreenImage";
import { ReceptionView } from "./Reception";
import { Chronicle } from "./Chronicle";
import { ChatView } from "./Chat";
import { stringsFor } from "./i18n";
import { loadUiState, saveUiState } from "./ui-state";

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
  const ui = mergePackUi(home.data?.packUi, home.data?.language);
  const packId = home.data?.packId ?? "";

  // 刷新无感：界面状态随走随存（见 ui-state.ts），重载后回到
  // 刷新前的页面。恢复只发生一次，且旅程须仍存在；之后的主动
  // 导航走各自的落点规则，不再套用恢复位置。
  const [restored, setRestored] = useState(false);
  const [restoredJourneyId, setRestoredJourneyId] = useState<string | null>(null);
  const [restoredReception, setRestoredReception] = useState(false);
  useEffect(() => {
    if (restored) return;
    // getHome 失败也要放行到门槛页，那里有错误提示与重试入口。
    if (home.error) {
      setRestored(true);
      return;
    }
    if (!home.data) return;
    const saved = loadUiState(ui.storagePrefix);
    if (saved?.view === "reception") {
      setRestoredReception(true);
      setView({ kind: "reception" });
    } else if (
      saved?.view === "play" && saved.journeyId
      && home.data.journeys.some((j) => j.id === saved.journeyId)
    ) {
      setRestoredJourneyId(saved.journeyId);
      setView({ kind: "play", journeyId: saved.journeyId });
    }
    setRestored(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home.data, home.error, restored]);
  useEffect(() => {
    if (!restored) return;
    saveUiState(ui.storagePrefix, {
      view: view.kind,
      journeyId: view.kind === "play" ? view.journeyId : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, restored]);
  const navigate = (next: View) => {
    setRestoredJourneyId(null);
    setRestoredReception(false);
    setView(next);
  };

  if (home.isPending || !restored) {
    return <div className="min-h-screen bg-[var(--bg)]" aria-busy="true" />;
  }
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {view.kind === "home" && (
        <HomeView
          ui={ui}
          packId={packId}
          onStart={() => navigate({ kind: "reception" })}
          onPlay={(id) => navigate({ kind: "play", journeyId: id })}
        />
      )}
      {view.kind === "reception" && (
        <ReceptionView
          ui={ui}
          packId={packId}
          chatTargets={home.data?.reception?.chatTargets ?? []}
          restoreChat={restoredReception}
          onBack={() => navigate({ kind: "home" })}
          onDone={(id) => navigate({ kind: "play", journeyId: id })}
        />
      )}
      {view.kind === "play" && (
        <PlayView ui={ui} packId={packId} journeyId={view.journeyId} restorePosition={restoredJourneyId === view.journeyId} onExit={() => navigate({ kind: "home" })} onForked={(id) => navigate({ kind: "play", journeyId: id })} />
      )}
    </div>
  );
}

/* ================= 门槛 =================
   首页不是菜单，是一扇门：大厅、柜台边的她、一句话、一个入口。
   旅程与存档在门槛之下，需要时往下走。 */

function HomeView({ ui, packId, onStart, onPlay }: { ui: PackUi; packId: string; onStart: () => void; onPlay: (id: string) => void }) {
  const s = stringsFor(ui.language);
  const th = ui.threshold;
  const heroUrl = packAssetUrl(packId, th.heroAsset);
  const queryClient = useQueryClient();
  const home = useQuery({ queryKey: ["home"], queryFn: () => api.getHome({}) });
  const [notice, setNotice] = useState("");
  const [confirmDeleteSave, setConfirmDeleteSave] = useState<string | null>(null);
  const archiveRef = useRef<HTMLElement>(null);

  const loadSave = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (saveId: string) => api.loadSave({ saveId }),
    onSuccess: (detail) => {
      void queryClient.invalidateQueries({ queryKey: ["journey", detail.journey.id], refetchType: "none" });
      queryClient.setQueryData(["journey", detail.journey.id], detail);
      void queryClient.invalidateQueries({ queryKey: ["home"] });
      onPlay(detail.journey.id);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : s.loadSaveFailed),
  });

  const deleteSave = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (saveId: string) => api.deleteSave({ saveId }),
    onSuccess: () => {
      setConfirmDeleteSave(null);
      void queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : s.deleteFailed),
  });

  const journeys = home.data?.journeys ?? [];
  const saves = home.data?.saves ?? [];
  const latest = journeys[0];
  const returningName = home.data?.reception?.guestName;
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
                {s.profileUnavailable}
                <button
                  type="button"
                  onClick={() => void home.refetch()}
                  className="ml-2 underline underline-offset-4"
                >
                  {s.retry}
                </button>
              </p>
            )}
          </div>

          {hasArchive && (
            <button
              type="button"
              aria-label={s.viewJourneys}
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
            <h2 className="text-xs tracking-[0.4em] text-[var(--dim)]">{s.unfinishedJourneys}</h2>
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
                        {ui.hatLabels && j.hat ? `${j.hat === "white" ? ui.hatLabels.white : ui.hatLabels.black} · ` : ""}{j.identityLabel}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-[var(--dim)]">{formatTime(j.updatedAt)}</span>
                  </div>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    {s.dayPhaseLocationTitle(j.day, s.phase(j.phase), j.location, j.sceneTitle)}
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
  language,
  save,
  loading,
  confirming,
  onLoad,
  onAskDelete,
  onCancelDelete,
  onConfirmDelete,
}: {
  language?: string;
  save: Save;
  loading: boolean;
  confirming: boolean;
  onLoad: () => void;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}) {
  const s = stringsFor(language);
  return (
    <div className="py-5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-serif text-lg font-bold">{save.name}</span>
        <span className="shrink-0 text-xs text-[var(--dim)]">{formatTime(save.updatedAt)}</span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">{save.summary}</p>
      {confirming ? (
        <div className="mt-3 flex items-center gap-4">
          <span className="text-sm text-[var(--blood)]">{s.confirmDeleteSave}</span>
          <button
            type="button"
            onClick={onConfirmDelete}
            className="text-sm font-bold text-[var(--blood)] underline underline-offset-4"
          >
            {s.delete}
          </button>
          <button
            type="button"
            onClick={onCancelDelete}
            className="text-sm text-[var(--dim)] underline underline-offset-4"
          >
            {s.cancel}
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
            {s.load}
          </button>
          <button
            type="button"
            onClick={onAskDelete}
            aria-label={s.deleteSaveNamed(save.name)}
            className="text-sm text-[var(--dim)] underline-offset-4 hover:underline"
          >
            {s.delete}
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

/** 单幕叙事：memo 化，输入框打字、新幕追加时已渲染的幕次不重排。 */
const TurnArticle = memo(function TurnArticle({
  language,
  turn,
  latest,
  imageAvailable,
  stillBusy,
  onGenerateStill,
}: {
  language?: string;
  turn: Turn;
  latest: boolean;
  imageAvailable: boolean;
  stillBusy: boolean;
  onGenerateStill: (turnNo: number, regenerate: boolean) => void;
}) {
  const s = stringsFor(language);
  const [stillFullscreen, setStillFullscreen] = useState(false);
  return (
    <article className={`scroll-mt-28 ${latest ? "fade-up" : ""}`} data-turn-idx={turn.idx}>
      {turn.playerAction && (
        <p className="mb-4 ml-auto flex w-fit max-w-[88%] border-r-2 border-[var(--accent)]/50 pr-3 text-left font-serif text-[15px] italic leading-relaxed text-[var(--dim)]">
          <span aria-hidden="true" className="shrink-0 pr-1.5">—</span>
          <span>{turn.playerAction}</span>
        </p>
      )}
      <p className="mb-3 text-[11px] tracking-[0.3em] text-[var(--accent)]">
        {s.dayPhaseLocation(turn.day, s.phase(turn.phase), turn.location)}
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
            alt={s.stillAlt(turn.location, turn.sceneTitle)}
            onClick={() => setStillFullscreen(true)}
            className="aspect-[16/9] w-full cursor-zoom-in object-cover"
          />
          {stillFullscreen && (
            <FullscreenImage
              language={language}
              src={turn.still.dataUrl}
              alt={s.stillAlt(turn.location, turn.sceneTitle)}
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
              {stillBusy ? <span className="pulse-dot">{s.regenerating}</span> : s.regenerate}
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
          {stillBusy ? <span className="pulse-dot">{s.keepingStill}</span> : s.keepStill}
        </button>
      ) : null}
    </article>
  );
});

function PlayView({ ui, packId, journeyId, restorePosition, onExit, onForked }: { ui: PackUi; packId: string; journeyId: string; restorePosition?: boolean; onExit: () => void; onForked: (id: string) => void }) {
  const s = stringsFor(ui.language);
  const queryClient = useQueryClient();
  const detail = useQuery({
    queryKey: ["journey", journeyId],
    queryFn: () => api.getJourney({ id: journeyId }),
  });
  // 刷新无感：未发草稿、聊聊对象、世界抽屉随走随存，重载原样
  // 恢复；只认本旅程的存档，别的旅程不串。
  const [savedUi] = useState(() => loadUiState(ui.storagePrefix));
  const [actionText, setActionText] = useState(
    savedUi?.actionDraft?.journeyId === journeyId ? savedUi.actionDraft.text : "",
  );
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
  // 浮层/抽屉的开合只在重载恢复时套用存档；主动导航进来按原
  // 规则关闭（页签与草稿的记忆不受影响）。
  const [worldOpen, setWorldOpen] = useState(
    restorePosition && savedUi?.worldDrawer?.journeyId === journeyId
      ? savedUi.worldDrawer.open
      : false,
  );
  const [worldTab, setWorldTab] = useState<string>(
    savedUi?.worldDrawer?.journeyId === journeyId ? savedUi.worldDrawer.tab : "relationships",
  );
  // 聊天对象：顶栏按当前场景匹配（见下方 presentChatTargets），
  // 关系页则点谁聊谁；null 表示没打开。
  const [chatTarget, setChatTarget] = useState<string | null>(
    restorePosition && savedUi?.chatTarget?.journeyId === journeyId
      ? savedUi.chatTarget.character
      : null,
  );
  useEffect(() => {
    saveUiState(ui.storagePrefix, { actionDraft: { journeyId, text: actionText } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actionText, journeyId]);
  useEffect(() => {
    saveUiState(ui.storagePrefix, {
      chatTarget: chatTarget ? { journeyId, character: chatTarget } : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatTarget, journeyId]);
  useEffect(() => {
    saveUiState(ui.storagePrefix, {
      worldDrawer: { journeyId, open: worldOpen, tab: worldTab },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [worldOpen, worldTab, journeyId]);
  // 剧照生成状态按幕隔离：多个占位可同时生成，各自的忙碌态互不
  // 覆盖、互不清零（单值状态会让先点的占位提前恢复可点、后返回
  // 的把还在生成的清掉）。结果同样按 vars.turnNo 落位。
  const [stillBusyTurns, setStillBusyTurns] = useState<ReadonlySet<number>>(new Set());
  // 缓存更新一律精确到真正变了的那份（setQueryData 就地合并 /
  // 点名 invalidate），不靠整页失效重拉：停留的页面不重画，
  // 离开再回来也不必等刷新。服务端不推失效（推失效会让宿主
  // 换文档全刷），到达全靠这里的本地失效；meta 让部署适配层
  // 跳过自动失效——每个 mutation 的 onSuccess 已经交代清楚。
  const generateStill = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (vars: { turnNo: number; regenerate: boolean }) =>
      api.generateStill({ journeyId, ...vars }),
    onMutate: (vars) =>
      setStillBusyTurns((prev) => new Set(prev).add(vars.turnNo)),
    onSuccess: (data, vars) => {
      // 先点名标脏再就地合并，合并随即清掉标脏：这份缓存本地
      // 已更新，不必再整份重拉。
      void queryClient.invalidateQueries({ queryKey: ["journey", journeyId], refetchType: "none" });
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
  // 同一 beforeIdx 只请求一次：补页返回空（或没推进）时哨兵还
  // 贴着顶部，也不许自己循环重查。失败才放行，下次滚动再试。
  const earlierRequestRef = useRef<number | null>(null);

  const advance = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (vars: PendingAdvance) =>
      api.advance({ journeyId, action: vars.action, turnId: vars.turnId }),
    onSuccess: (data, vars) => {
      // 服务端只回最近一窗；与已加载幕次合并，新幕只追加渲染。
      void queryClient.invalidateQueries({ queryKey: ["journey", journeyId], refetchType: "none" });
      queryClient.setQueryData<Detail>(["journey", journeyId], (old) =>
        old ? { ...data, turns: mergeTurns(old.turns, data.turns) } : data,
      );
      // 门槛不在眼前：只标脏，回去时再取，不在舞台上整页重拉。
      void queryClient.invalidateQueries({ queryKey: ["home"], refetchType: "none" });
      setActionText("");
      setPending((p) => (p?.turnId === vars.turnId ? null : p));
      setFailedAdvance((f) => (f?.turnId === vars.turnId ? null : f));
      if (loadPendingAdvance(ui.storagePrefix, journeyId)?.turnId === vars.turnId) {
        savePendingAdvance(ui.storagePrefix, journeyId, null);
      }
      setError("");
    },
    onError: (e, vars) => {
      // 这一幕可能已落库只是回程断了：标脏待下次进入时对齐，
      // 不在失败当下整份重拉正在读的舞台。
      void queryClient.invalidateQueries({ queryKey: ["journey", journeyId], refetchType: "none" });
      void queryClient.invalidateQueries({ queryKey: ["home"], refetchType: "none" });
      const message = friendlyError(
        e,
        s.sceneFrozenRetry,
      );
      const failed: PendingAdvance = { action: vars.action, turnId: vars.turnId, error: message };
      savePendingAdvance(ui.storagePrefix, journeyId, failed);
      setPending((p) => (p?.turnId === vars.turnId ? null : p));
      setFailedAdvance(failed);
    },
  });

  const loadEarlier = useMutation({
    meta: { skipAutoInvalidate: true },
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
      earlierRequestRef.current = null;
    },
  });

  // 选项在呈现时判断水位：进舞台时服务端已标 optionsStale，
  // 关聊聊回来时直接问服务端（整数比较，无新聊天不生成）。
  // 生成期间选项区等待，自由输入照常可用；失败静默留旧选项，
  // 同一幕同一入口只问一次，不循环重试。
  const optionsAskRef = useRef<string | null>(null);
  const [optionsWaiting, setOptionsWaiting] = useState(false);
  const refreshOptions = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: () => api.refreshOptions({ journeyId }),
    onSuccess: (data) => {
      if (!data.refreshed) return;
      void queryClient.invalidateQueries({ queryKey: ["journey", journeyId], refetchType: "none" });
      queryClient.setQueryData<Detail>(["journey", journeyId], (old) =>
        old
          ? {
              ...old,
              optionsStale: false,
              turns: old.turns.map((t) =>
                t.idx === data.turnNo ? { ...t, choices: data.choices } : t,
              ),
            }
          : old,
      );
    },
  });
  useEffect(() => {
    if (!refreshOptions.isPending) {
      setOptionsWaiting(false);
      return;
    }
    // 服务端无新聊天时秒回，不闪等待行；真生成才呈现等待。
    const timer = setTimeout(() => setOptionsWaiting(true), 400);
    return () => clearTimeout(timer);
  }, [refreshOptions.isPending]);
  const detailStale = detail.data?.optionsStale ?? false;
  const detailLastIdx = detail.data?.turns[detail.data.turns.length - 1]?.idx ?? -1;
  const prevChatTargetRef = useRef<string | null>(null);
  const chatCloseCountRef = useRef(0);
  useEffect(() => {
    const prev = prevChatTargetRef.current;
    prevChatTargetRef.current = chatTarget;
    if (prev && !chatTarget) chatCloseCountRef.current += 1;
    if (chatTarget || pending || !detail.data) return;
    const key = detailStale
      ? `${journeyId}:${detailLastIdx}:stale:${chatCloseCountRef.current}`
      : chatCloseCountRef.current > 0
        ? `${journeyId}:${detailLastIdx}:close:${chatCloseCountRef.current}`
        : null;
    if (!key || optionsAskRef.current === key) return;
    optionsAskRef.current = key;
    refreshOptions.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatTarget, detailStale, detailLastIdx, journeyId, pending]);

  function requestEarlier() {
    const oldest = detail.data?.turns[0];
    if (!oldest || oldest.idx <= 0 || loadEarlier.isPending) return;
    if (earlierRequestRef.current === oldest.idx) return;
    earlierRequestRef.current = oldest.idx;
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

  // 打开时：主动进来（继续旅程）定位到最新一幕的开头从头读，
  // 不跳页底选项区、也不回全程顶部；只有转场进入第一幕（还没
  // 读过且只有一幕）从页面顶部看起。提交后滚到底看自己的行动
  // 与生成中提示（下方 effect）；新幕落下时定位幕首。向上补页
  // 不打扰阅读位置。
  const newestTurn = detail.data?.turns[detail.data.turns.length - 1] ?? null;
  const newestTurnId = newestTurn?.id ?? null;
  useEffect(() => {
    if (!detail.data) return;
    if (!positionedRef.current) {
      // 刷新恢复：把人放回刷新前读到的那一幕。锚点幕还没加载
      // （读的是更早的幕）就先向上补页，补到再定位；主动导航
      // 进来不走这里，落点规则不变。
      const anchor = restorePosition ? savedUi?.playScroll : undefined;
      if (anchor && anchor.journeyId === journeyId) {
        const oldest = detail.data.turns[0];
        if (oldest && anchor.turnIdx < oldest.idx && oldest.idx > 0) {
          if (!loadEarlier.isPending) requestEarlier();
          return;
        }
        const el = document.querySelector(`[data-turn-idx="${anchor.turnIdx}"]`);
        if (el) {
          positionedRef.current = true;
          lastTurnIdRef.current = newestTurnId;
          const apply = () => {
            const delta = el.getBoundingClientRect().top - anchor.offset;
            if (Math.abs(delta) < 1) return;
            let node: Element | null = el.parentElement;
            while (node) {
              const style = getComputedStyle(node);
              if (
                (style.overflowY === "auto" || style.overflowY === "scroll")
                && node.scrollHeight > node.clientHeight
              ) {
                node.scrollTop += delta;
                return;
              }
              node = node.parentElement;
            }
            window.scrollBy(0, delta);
          };
          requestAnimationFrame(apply);
          // 图片陆续加载会改高度，稍后再对一次；用户已自己滚动
          // 过就不打扰。
          let userScrolled = false;
          const mark = () => { userScrolled = true; };
          window.addEventListener("touchmove", mark, { passive: true, capture: true });
          window.addEventListener("wheel", mark, { passive: true, capture: true });
          setTimeout(() => {
            window.removeEventListener("touchmove", mark, { capture: true });
            window.removeEventListener("wheel", mark, { capture: true });
            if (!userScrolled) apply();
          }, 650);
          return;
        }
      }
      positionedRef.current = true;
      lastTurnIdRef.current = newestTurnId;
      if (newestTurn !== null) {
        // 转场进入正式旅程的第一幕：从页面顶部看起（场景图与幕题
        // 在前），不要锚到幕首把人直接拉到底部选项区。继续旅程
        // （这一幕已读过）则锚到最新一幕开头，第一眼是叙事首段。
        if (
          detail.data.turns.length <= 1
          && loadSeenTurnId(ui.storagePrefix, journeyId) !== newestTurn.id
        ) {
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
  // 阅读位置随走随存：记正在读的那一幕与它在视口中的偏移，
  // 刷新后按锚点放回。定位完成前不记，避免把初始位置覆盖掉
  // 刷新前的存档。
  useEffect(() => {
    let raf = 0;
    const save = () => {
      raf = 0;
      if (!positionedRef.current) return;
      const els = document.querySelectorAll("[data-turn-idx]");
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom > 120) {
          saveUiState(ui.storagePrefix, {
            playScroll: {
              journeyId,
              turnIdx: Number(el.getAttribute("data-turn-idx")),
              offset: Math.round(rect.top),
            },
          });
          return;
        }
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(save);
    };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      if (raf) cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [journeyId]);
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
      setError(s.sayAction);
      return;
    }
    if (pending) return;
    // 先失焦：输入框带着焦点被禁用、回复后重新启用时，浏览器可能
    // 恢复焦点并把贴底输入框滚进视野，盖掉新幕开头的定位。
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    setError("");
    // 已提交的话进 pending 持久化，草稿清掉，刷新回来不重复出现。
    setActionText("");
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
        <p className="font-serif text-sm text-[var(--blood)]">{s.journeyNotFound}</p>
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
            {s.dayPhaseLocation(journey.day, s.phase(journey.phase), journey.location)}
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
                aria-label={s.chatWithWhom}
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
              {s.world}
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
                ? s.loadingEarlier
                : s.earlierScenes(detail.data.page.total)}
            </button>
          </div>
        )}
        {turns.map((turn, i) => (
          <TurnArticle
            key={turn.id}
            language={ui.language}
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
            <p className="mb-4 ml-auto flex w-fit max-w-[88%] border-r-2 border-[var(--accent)]/50 pr-3 text-left font-serif text-[15px] italic leading-relaxed text-[var(--dim)]">
              <span aria-hidden="true" className="shrink-0 pr-1.5">—</span>
              <span>{pendingAction}</span>
            </p>
            <p role="status" className="font-serif text-base text-[var(--dim)]">
              {s.worldTurning}
              <span className="pulse-dot"> · </span>
              <span className="pulse-dot" style={{ animationDelay: "0.2s" }}>· </span>
              <span className="pulse-dot" style={{ animationDelay: "0.4s" }}>·</span>
            </p>
          </div>
        )}
      </div>

      {/* 行动入口：观察、交谈、移动、等待都可以，不必是两难。
          聊天后选项重写期间这里等待，自由输入不受影响。 */}
      {!busy && optionsWaiting && (
        <p role="status" className="mx-auto mt-10 max-w-2xl font-serif text-base text-[var(--dim)]">
          <span className="pulse-dot">{s.optionsRefreshing}</span>
        </p>
      )}
      {!busy && !optionsWaiting && choices.length > 0 && (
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
              {busy ? s.worldTurningEllipsis : s.tryAgain}
            </button>
          )}
        </div>
      )}

      {/* 行动：贴在舞台下方，随手可及 */}
      <div className="sticky bottom-0 -mx-5 mt-10 bg-gradient-to-t from-[var(--bg)] via-[var(--bg)]/95 to-transparent px-5 pb-safe pt-6 sm:-mx-8 sm:px-8">
        <div className="mx-auto max-w-2xl pb-4">
          <form onSubmit={onSubmit} className="flex gap-2">
            <label htmlFor="free-action" className="sr-only">
              {s.freeAction}
            </label>
            <input
              id="free-action"
              {...FIELDS.advance.action}
              value={actionText}
              onChange={(e) => setActionText(e.target.value)}
              disabled={busy}
              placeholder={busy ? s.worldTurningEllipsis : s.actionPlaceholder}
              className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-3 outline-none transition-colors focus:border-[var(--accent)] disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={busy}
              className="shrink-0 rounded-full bg-[var(--accent)] px-6 py-3 font-serif font-bold text-[var(--on-accent)] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {s.act}
            </button>
          </form>
          <button
            type="button"
            onClick={() => submitAction(s.observeAction)}
            disabled={busy}
            className="mt-2 w-full py-1.5 text-center font-serif text-sm text-[var(--dim)] transition-colors hover:text-[var(--text)] disabled:opacity-50"
          >
            {s.observeLabel}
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
          initialTab={worldTab}
          onTabChange={setWorldTab}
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

const WORLD_TABS: WorldTab[] = [
  "relationships",
  "conflicts",
  "chronicle",
  "album",
  "journey",
];

function WorldDrawer({
  ui,
  packId,
  journey,
  detail,
  initialTab,
  onTabChange,
  onClose,
  onExit,
  onChat,
  onForked,
}: {
  ui: PackUi;
  packId: string;
  journey: Journey;
  detail: Detail;
  initialTab?: string;
  onTabChange?: (tab: string) => void;
  onClose: () => void;
  onExit: () => void;
  onChat: (name: string) => void;
  onForked: (id: string) => void;
}) {
  const s = stringsFor(ui.language);
  const tabLabels: Record<WorldTab, string> = {
    relationships: s.tabRelationships,
    conflicts: s.tabConflicts,
    chronicle: s.tabChronicle,
    album: s.tabAlbum,
    saves: s.save,
    journey: s.tabJourney,
  };
  const queryClient = useQueryClient();
  const { state } = detail;
  const [tab, setTab] = useState<WorldTab>(
    WORLD_TABS.includes(initialTab as WorldTab) ? (initialTab as WorldTab) : "relationships",
  );
  useEffect(() => {
    onTabChange?.(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  // 编年史向后台分页取数（打开只取最新一批，滚动才取相邻批）；
  // 主舞台已加载的最近一窗作种子幕次，打开即有内容。
  const [saveName, setSaveName] = useState(
    s.dayLocationTitle(journey.day, journey.location, journey.sceneTitle),
  );
  const [notice, setNotice] = useState("");
  const [confirmFork, setConfirmFork] = useState<number | null>(null);
  const fork = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (turnNo: number) => api.forkJourney({ journeyId: journey.id, turnNo }),
    onSuccess: (data) => {
      const forkedId = (data as { journey: { id: string } }).journey.id;
      // 分叉详情随返回值直接落缓存，进新旅程不用等整页重拉。
      void queryClient.invalidateQueries({ queryKey: ["journey", forkedId], refetchType: "none" });
      queryClient.setQueryData(["journey", forkedId], data);
      void queryClient.invalidateQueries({ queryKey: ["home"], refetchType: "none" });
      setConfirmFork(null);
      onClose();
      onForked(forkedId);
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : s.forkFailed),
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
    meta: { skipAutoInvalidate: true },
    mutationFn: () => api.saveGame({ journeyId: journey.id, name: saveName.trim() }),
    onSuccess: (data) => {
      setNotice(s.savedAs(data.save.name));
      void queryClient.invalidateQueries({ queryKey: ["home"] });
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : s.saveFailed),
  });

  const deleteJourney = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: () => api.deleteJourney({ journeyId: journey.id }),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: ["journey", journey.id] });
      queryClient.removeQueries({ queryKey: ["album", journey.id] });
      void queryClient.invalidateQueries({ queryKey: ["home"] });
      onClose();
      onExit();
    },
    onError: (e) => setNotice(e instanceof Error ? e.message : s.deleteFailed),
  });

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 sm:items-center"
      role="dialog"
      aria-label={s.worldState}
    >
      <div className="flex h-[92svh] w-full max-w-2xl flex-col rounded-t-3xl border border-[var(--border)] bg-[var(--bg)] px-5 sm:h-[88svh] sm:rounded-3xl sm:px-7">
        <div className="shrink-0 pt-5">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-xl font-black">{s.world}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={s.closeWorldState}
              className="rounded-full border border-[var(--border)] px-3.5 py-1.5 text-sm text-[var(--dim)]"
            >
              {s.close}
            </button>
          </div>
          <div className="mt-4 flex gap-5 border-b border-[var(--border)]" role="tablist" aria-label={s.worldStateTabs}>
            {WORLD_TABS.map((key) => (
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
                {tabLabels[key]}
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
            <p className="font-serif text-sm">{s.forkConfirm(confirmFork + 1)}</p>
            <button
              type="button"
              disabled={fork.isPending}
              onClick={() => fork.mutate(confirmFork)}
              className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm text-white disabled:opacity-50"
            >
              {fork.isPending ? s.forking : s.fork}
            </button>
            <button
              type="button"
              onClick={() => setConfirmFork(null)}
              className="py-1.5 text-sm text-[var(--dim)]"
            >
              {s.neverMind}
            </button>
          </div>
        )}

        <div ref={drawerScrollRef} className="min-h-0 flex-1 overflow-x-clip overflow-y-auto">
        {tab === "relationships" && (
          <div className="divide-y divide-[var(--border)] pb-8">
            {state.relationships.length === 0 && (
              <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">
                {s.metNoOne}
              </p>
            )}
            {state.relationships.map((r) => {
              const open = openRel === r.name;
              const short = r.name.split("·")[0] ?? r.name;
              const tension = r.tension;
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
                        <span className="text-xs text-[var(--accent)]">{s.besideYou}</span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-baseline gap-2">
                      <span className="text-xs text-[var(--dim)]">
                        {s.attitudeAffinity(r.attitude, r.affinity)}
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
                            {s.affinityForYou}{" "}
                            <span className="font-serif text-lg font-bold">{r.affinity}</span>
                          </span>
                          <span className="text-sm text-[var(--dim)]">{r.attitude}</span>
                        </p>
                        <div
                          role="meter"
                          aria-label={s.affinityAria(r.name)}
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
                            {s.autonomyLine(s.tier(r.autonomy.tier), r.autonomy.deviation)}
                          </p>
                        )}
                        {tension && (
                          <div
                            aria-label={s.tensionAria(r.name)}
                            className="mt-3"
                          >
                            <div className="grid grid-cols-3 gap-x-3 gap-y-2 sm:grid-cols-4">
                              {(
                                [
                                  "desire",
                                  "restraint",
                                  "pressure",
                                  "defense",
                                  "afterglow",
                                  "threshold",
                                  "guard",
                                ] as const
                              ).map((field) => (
                                <p key={field} className="text-sm">
                                  <span className="block text-xs text-[var(--dim)]">
                                    {s.tensionLabels[field]}
                                  </span>
                                  <span className="font-serif text-base font-bold">
                                    {tension[field]}
                                  </span>
                                  {tension.trend[field] && (
                                    <span
                                      aria-hidden="true"
                                      className="ml-1 text-xs text-[var(--dim)]"
                                    >
                                      {tension.trend[field] === "up" ? "→" : "←"}
                                    </span>
                                  )}
                                </p>
                              ))}
                            </div>
                            {tension.feeling && (
                              <p className="mt-2 font-serif text-sm text-[var(--text)]/85">
                                「{tension.feeling}」
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                      {r.present ? (
                        <p className="text-[var(--dim)]">
                          {s.besideYouNow(journey.location, journey.day, s.phase(journey.phase))}
                        </p>
                      ) : r.lastEncounter ? (
                        <p className="text-[var(--dim)]">
                          {s.lastTogether(short, r.lastEncounter.day, s.phase(r.lastEncounter.phase), r.lastEncounter.sceneTitle)}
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
                          {r.present ? s.nowLabel : s.lastSeenLabel}
                          {r.outfit ? s.wearing(r.outfit) : ""}
                          {r.outfit && r.items.length > 0 ? s.listComma : ""}
                          {r.items.length > 0
                            ? s.carrying(s.joinList(r.items))
                            : ""}
                          {s.sentenceEnd}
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
                            {s.outstanding}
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
                            {s.sharedPast}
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
                        !r.tension &&
                        !r.lastEncounter &&
                        !r.nowLine &&
                        !r.outfit &&
                        r.items.length === 0 &&
                        !r.note &&
                        r.impressions.length === 0 &&
                        r.unfinished.length === 0 &&
                        r.memories.length === 0 && (
                          <p className="text-[var(--dim)]">
                            {s.noSharedRecord}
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
                              {s.threadInvolves(s.joinList(c.involved))}
                            </p>
                          )}
                          {c.recent && (
                            <p className="text-[var(--dim)]">
                              {s.threadRecent(c.recent.day, s.phase(c.recent.phase), c.recent.sceneTitle)}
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
                          {s.threadUntouched}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 编年史常驻挂载：切走再回来，搜索与阅读位置都在。 */}
        <div className={tab === "chronicle" ? "flex min-h-full flex-col" : "hidden"}>
          <Chronicle
            journeyId={journey.id}
            language={ui.language}
            seedTurns={detail.turns}
            totalTurns={detail.page.total}
            people={state.relationships.map((r) => r.name)}
            active={tab === "chronicle"}
            scrollRef={drawerScrollRef}
            savedScrollRef={chronicleScrollRef}
            onFork={(turn) => setConfirmFork(turn.idx)}
          />
        </div>

        {tab === "saves" && (
          <div className="pb-8 pt-5">
            <label htmlFor="save-name" className="text-sm font-bold">
              {s.saveName}
            </label>
            <div className="mt-2 flex gap-2">
              <input
                {...FIELDS.saveGame.name}
                id="save-name"
                aria-label={s.saveName}
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 outline-none transition-colors focus:border-[var(--accent)]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!saveName.trim()) {
                    setNotice(s.nameTheSave);
                    return;
                  }
                  saveGame.mutate();
                }}
                disabled={saveGame.isPending}
                className="shrink-0 rounded-full bg-[var(--accent)] px-6 py-2.5 font-serif font-bold text-[var(--on-accent)] transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {saveGame.isPending ? s.saving : s.save}
              </button>
            </div>
            <p className="mt-2.5 text-xs text-[var(--dim)]">
              {s.dayPhaseLocationTitle(journey.day, s.phase(journey.phase), journey.location, journey.sceneTitle)}
              {s.loadSaveForkNote}
            </p>
            {(home.data?.saves.length ?? 0) > 0 && (
              <div className="mt-6 divide-y divide-[var(--border)]">
                {home.data?.saves.map((save) => (
                  <div key={save.id} className="py-3.5">
                    <p className="font-serif font-bold">{save.name}</p>
                    <p className="mt-0.5 text-xs text-[var(--dim)]">{save.summary}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "album" && <AlbumView language={ui.language} packId={packId} journeyId={journey.id} />}

        {tab === "journey" && (
          <div className="pb-8 pt-5">
            <p className="font-serif text-lg font-bold">
              {journey.guestName}
              <span className="ml-3 text-sm font-normal text-[var(--dim)]">
                {ui.hatLabels && journey.hat ? `${journey.hat === "white" ? ui.hatLabels.white : ui.hatLabels.black} · ` : ""}{journey.identityLabel}
              </span>
            </p>
            {/* 标签固定列、值统一左对齐：长值自然换行与短数值同一基线，
                不再右对齐参差；随身按物品整词换行，不悬单字。 */}
            <dl className="mt-5 space-y-3.5 text-sm leading-relaxed">
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">{s.atLabel}</dt>
                <dd className="min-w-0 text-left">
                  {s.locationTitle(journey.location, journey.sceneTitle)}
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">{s.cycleLabel}</dt>
                <dd className="min-w-0 text-left">
                  {s.cycleLine(journey.day, s.phase(journey.phase), journey.turnCount)}
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">{s.moneyLabel}</dt>
                <dd className="min-w-0 text-left">${journey.money}</dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">{s.staminaLabel}</dt>
                <dd
                  className={`min-w-0 text-left ${journey.health <= 30 ? "font-bold text-[var(--blood)]" : ""}`}
                >
                  {journey.health}
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">{s.reputationLabel}</dt>
                <dd className="min-w-0 text-left">
                  {journey.reputation > 0 ? `+${journey.reputation}` : journey.reputation}
                </dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">{s.outfitLabel}</dt>
                <dd className="min-w-0 text-left">{state.outfit || "—"}</dd>
              </div>
              <div className="grid grid-cols-[3.25rem_1fr] gap-x-4">
                <dt className="text-[var(--dim)]">{s.carriedLabel}</dt>
                <dd className="min-w-0 text-left">
                  {state.inventory.length > 0
                    ? state.inventory.map((item, i) => (
                        <span key={`${item}-${i}`} className="whitespace-nowrap">
                          {item}
                          {i < state.inventory.length - 1 ? s.inventorySep : ""}
                        </span>
                      ))
                    : s.emptyHanded}
                </dd>
              </div>
            </dl>
            {state.sceneItems.length > 0 && (
              <div className="mt-6">
                <p className="text-sm text-[var(--dim)]">{s.leftInScene}</p>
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
                <p className="text-sm text-[var(--dim)]">{s.yourPromises}</p>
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
                {s.syncedFrom} <code>{detail.syncCommit}</code>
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
                  {s.deleteJourneyConfirm}
                </p>
                <div className="mt-3 flex gap-5">
                  <button
                    type="button"
                    onClick={() => deleteJourney.mutate()}
                    disabled={deleteJourney.isPending}
                    className="font-serif text-sm font-bold text-[var(--blood)] underline underline-offset-4 disabled:opacity-60"
                  >
                    {s.confirmDelete}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="text-sm text-[var(--dim)] underline underline-offset-4"
                  >
                    {s.cancel}
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="mt-3 w-full py-2 text-center font-serif text-sm text-[var(--blood)] underline-offset-4 hover:underline"
              >
                {s.deleteJourney}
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

const ALBUM_GROUPS: AlbumItem["kind"][] = ["still", "baseline", "preset"];

function AlbumView({ language, packId, journeyId }: { language?: string; packId: string; journeyId: string }) {
  const s = stringsFor(language);
  const groupLabels: Record<AlbumItem["kind"], string> = {
    still: s.albumStill,
    baseline: s.albumBaseline,
    preset: s.albumPreset,
  };
  const queryClient = useQueryClient();
  const album = useQuery({
    queryKey: ["album", journeyId],
    queryFn: () => api.getAlbum({ journeyId }),
  });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState<{ src: string; alt: string } | null>(null);
  const remove = useMutation({
    meta: { skipAutoInvalidate: true },
    mutationFn: (item: AlbumItem) =>
      api.deleteAlbumImage({ journeyId, kind: item.kind, id: item.id }),
    onSuccess: () => {
      setConfirmDelete(null);
      void queryClient.invalidateQueries({ queryKey: ["album", journeyId] });
      void queryClient.invalidateQueries({ queryKey: ["journey", journeyId] });
    },
  });

  if (album.isPending) {
    return <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">{s.albumLoading}</p>;
  }
  if (album.isError || !album.data) {
    return <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">{s.albumUnavailable}</p>;
  }
  const items = album.data.items;
  if (items.length === 0) {
    return (
      <p className="py-8 text-center font-serif text-sm text-[var(--dim)]">
        {s.albumEmpty}
      </p>
    );
  }
  return (
    <div className="pb-8 pt-5">
      {fullscreen && (
        <FullscreenImage language={language} src={fullscreen.src} alt={fullscreen.alt} onClose={() => setFullscreen(null)} />
      )}
      {ALBUM_GROUPS.map((kind) => {
        const group = items.filter((i) => i.kind === kind);
        if (group.length === 0) return null;
        return (
          <section key={kind} className="mb-8">
            <h3 className="mb-3 text-xs tracking-[0.4em] text-[var(--dim)]">{groupLabels[kind]}</h3>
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
                        {item.kind === "still" && !item.current ? s.replacedSuffix : ""}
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
                              {s.confirmDelete}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(null)}
                              className="text-[var(--dim)] underline underline-offset-4"
                            >
                              {s.neverMind}
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(item.id)}
                            className="mt-1.5 text-xs text-[var(--dim)] underline-offset-4 hover:text-[var(--blood)] hover:underline"
                          >
                            {s.delete}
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
