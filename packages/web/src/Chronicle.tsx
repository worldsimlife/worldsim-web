import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type RefObject,
} from "react";
import { api } from "./api";
import { FullscreenImage } from "./FullscreenImage";
import { stringsFor } from "./i18n";

/* ================= 编年史 =================
   小说阅读式：连续正文流，按天成章、幕标题作节，正文直接展开。
   幕次向后台分页取数：打开只取最新一批，上下滚动到边缘才取相邻
   一批（搜索与跳天也走后台），已取批次留在缓存里，DOM 只渲染
   窗口内的一段，几百幕也不吃力。每幕已生成的剧照随幕显示，
   图片在幕次接近视口时才单独取，尺寸预先占位，正文先到、图
   后到不跳动；没有剧照的幕不留占位。 */

const BATCH = 12;
const MAX_RENDER = 48;
const SEARCH_PAGE = 30;

export interface ChronicleTurn {
  id: string;
  idx: number;
  playerAction: string;
  narrative: string;
  day: number;
  phase: string;
  location: string;
  sceneTitle: string;
  hasSnapshot?: boolean;
  still: { id: string; dataUrl?: string } | null;
}

interface DayIndex {
  day: number;
  count: number;
  firstIdx: number;
}

interface PrologueMessage {
  role: "receptionist" | "guest";
  text: string;
  speaker?: string | null;
  speakerLabel?: string | null;
}

interface Batch {
  turns: ChronicleTurn[];
  total: number;
  days: DayIndex[];
  prev: { day: number; phase: string } | null;
  hasEarlier: boolean;
  hasLater: boolean;
  hasPrologue: boolean;
  prologue: {
    messages: PrologueMessage[];
    receptionName: string;
    playerName: string;
  } | null;
}

interface SearchHit {
  id: string;
  idx: number;
  day: number;
  phase: string;
  location: string;
  sceneTitle: string;
  snippet: { before: string; hit: string; after: string };
}

interface Range {
  lo: number;
  hi: number;
}

/** 单幕剧照：接近视口才取图，16/9 占位先撑住版面，图到淡入。 */
function SceneStill({
  journeyId,
  turn,
  language,
  scrollRef,
  cache,
  onOpen,
}: {
  journeyId: string;
  turn: ChronicleTurn;
  language?: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  cache: RefObject<Map<string, string>>;
  onOpen: (src: string, alt: string) => void;
}) {
  const s = stringsFor(language);
  const stillId = turn.still?.id ?? "";
  const [url, setUrl] = useState<string | null>(
    () => turn.still?.dataUrl ?? cache.current.get(stillId) ?? null,
  );
  const boxRef = useRef<HTMLButtonElement | null>(null);
  const alt = s.stillAlt(turn.location, turn.sceneTitle);

  useEffect(() => {
    if (url || !stillId) return;
    const box = boxRef.current;
    if (!box) return;
    let cancelled = false;
    const load = () => {
      api
        .getTurnStill({ journeyId, turnNo: turn.idx })
        .then((data) => {
          const still = (data as { still: { id: string; dataUrl: string } | null }).still;
          if (cancelled || !still) return;
          cache.current.set(still.id, still.dataUrl);
          setUrl(still.dataUrl);
        })
        .catch(() => { /* 取图失败就留占位底色，正文不受影响 */ });
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          load();
        }
      },
      { root: scrollRef.current, rootMargin: "900px 0px" },
    );
    observer.observe(box);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [url, stillId, journeyId, turn.idx, scrollRef, cache]);

  return (
    <button
      ref={boxRef}
      type="button"
      aria-label={alt}
      onClick={() => url && onOpen(url, alt)}
      className={`my-4 block aspect-[16/9] w-full overflow-hidden rounded-[var(--radius)] bg-[var(--surface)] ${url ? "cursor-zoom-in" : "cursor-default"}`}
    >
      {url && (
        <img
          src={url}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
        />
      )}
    </button>
  );
}

/** 序章：接待对话原文逐条，说话人以名字分辨——接待角色名取 pack
 *  配置，玩家名取旅程。排版与编年史正文同气质：她的话是正文，
 *  玩家的话沿用幕次里玩家行动的右置斜体。不计幕数、无分叉、
 *  无剧照。 */
function PrologueSection({
  messages,
  hostName,
  playerName,
  title,
  highlighted,
}: {
  messages: PrologueMessage[];
  hostName: string;
  playerName: string;
  title: string;
  highlighted: boolean;
}) {
  return (
    <article
      id="chronicle-prologue"
      className={`-mx-2 scroll-mt-2 rounded-[var(--radius)] px-2 py-1 ${
        highlighted ? "bg-[var(--surface)] ring-1 ring-[var(--accent)]/60" : ""
      }`}
    >
      <h3 className="mt-8 border-t border-[var(--border)] pt-6 text-center font-serif text-[19px] font-black">
        {title}
      </h3>
      <div className="mt-6 space-y-6">
        {messages.map((m, i) =>
          m.role === "receptionist" ? (
            <div key={i}>
              {(m.speakerLabel === undefined ? hostName : m.speakerLabel) && (
                <p className="text-[11px] font-bold tracking-[0.35em] text-[var(--accent)]">
                  {m.speakerLabel === undefined ? hostName : m.speakerLabel}
                </p>
              )}
              {m.text.split(/\n\s*\n/).map((para, pi) => (
                <p key={pi} className="mb-4 mt-2 font-serif text-[16px] leading-[1.95]">
                  {para.trim()}
                </p>
              ))}
            </div>
          ) : (
            <div key={i}>
              <p className="text-right text-[11px] font-bold tracking-[0.35em] text-[var(--dim)]">
                {playerName}
              </p>
              <p className="mb-4 ml-auto mt-2 flex w-fit max-w-[88%] border-r-2 border-[var(--accent)]/50 pr-3 text-left font-serif text-[15px] italic leading-relaxed text-[var(--dim)]">
                <span aria-hidden="true" className="shrink-0 pr-1.5">—</span>
                <span>{m.text}</span>
              </p>
            </div>
          ),
        )}
      </div>
    </article>
  );
}

export function Chronicle({
  journeyId,
  language,
  seedTurns,
  totalTurns,
  people,
  active,
  scrollRef,
  savedScrollRef,
  onFork,
}: {
  journeyId: string;
  language?: string;
  seedTurns: ChronicleTurn[];
  totalTurns: number;
  people: string[];
  active: boolean;
  onFork?: (turn: ChronicleTurn) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  savedScrollRef: RefObject<number | null>;
}) {
  const s = stringsFor(language);
  const cacheRef = useRef(new Map<number, ChronicleTurn>());
  const stillCacheRef = useRef(new Map<string, string>());
  const [range, setRange] = useState<Range | null>(() => {
    for (const t of seedTurns) cacheRef.current.set(t.idx, t);
    if (!seedTurns.length) return null;
    const hi = seedTurns[seedTurns.length - 1]?.idx ?? 0;
    return { lo: Math.max(seedTurns[0]?.idx ?? hi, hi - BATCH + 1), hi };
  });
  const [total, setTotal] = useState(totalTurns);
  const [days, setDays] = useState<DayIndex[]>([]);
  // 序章只随到达第 1 幕的批送达一次，之后留在本地；窗口到头
  // （range.lo === 0）时才渲染，多批分页下只出现一次。
  const [prologue, setPrologue] = useState<Batch["prologue"]>(null);
  const [hasPrologue, setHasPrologue] = useState(false);
  const [prevMeta, setPrevMeta] = useState<{ day: number; phase: string } | null>(null);
  const [loading, setLoading] = useState<"earlier" | "later" | "jump" | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [hitsTotal, setHitsTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState<{ src: string; alt: string } | null>(null);
  const [, setCacheTick] = useState(0);

  const rangeRef = useRef(range);
  rangeRef.current = range;
  const totalRef = useRef(total);
  totalRef.current = total;
  const activeRef = useRef(active);
  activeRef.current = active;
  const queryRef = useRef(query);
  queryRef.current = query;
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const prologueRef = useRef(prologue);
  prologueRef.current = prologue;
  const hasPrologueRef = useRef(hasPrologue);
  hasPrologueRef.current = hasPrologue;
  const visitedRef = useRef(false);
  // 首开定位完成前哨兵不工作：否则打开瞬间顶部哨兵先触发展开，
  // 阅读位置停不到最新幕。
  const readyRef = useRef(false);
  const interactedRef = useRef(false);
  const preSearchScrollRef = useRef<number | null>(null);
  const anchorRef = useRef<{ id: string; top: number } | null>(null);
  const [pendingScroll, setPendingScroll] = useState<{ target: string; nonce: number } | null>(null);
  const scrollNonceRef = useRef(0);
  const requestScroll = (target: string) =>
    setPendingScroll({ target, nonce: (scrollNonceRef.current += 1) });
  const topSentinelRef = useRef<HTMLDivElement | null>(null);
  const bottomSentinelRef = useRef<HTMLDivElement | null>(null);

  const mergeBatch = useCallback((batch: Batch) => {
    for (const t of batch.turns) cacheRef.current.set(t.idx, t);
    setTotal(batch.total);
    setDays(batch.days);
    setHasPrologue(batch.hasPrologue);
    if (batch.prologue) setPrologue(batch.prologue);
    setCacheTick((n) => n + 1);
  }, []);

  const fetchBatch = useCallback(
    async (args: Record<string, number>): Promise<Batch> => {
      const batch = (await api.getChronicleTurns({
        journeyId,
        limit: BATCH,
        ...args,
      })) as unknown as Batch;
      mergeBatch(batch);
      return batch;
    },
    [journeyId, mergeBatch],
  );

  // 主舞台新幕落下：种子幕次并入缓存；正读到末尾就跟到新末尾，
  // 正在回溯则不打扰。
  const seedKey = seedTurns.map((t) => t.idx).join(",");
  useEffect(() => {
    for (const t of seedTurns) cacheRef.current.set(t.idx, t);
    setTotal((prev) => Math.max(prev, totalTurns));
    setRange((r) => {
      if (!seedTurns.length) return r;
      const hi = seedTurns[seedTurns.length - 1]?.idx ?? 0;
      if (!r) return { lo: Math.max(seedTurns[0]?.idx ?? hi, hi - BATCH + 1), hi };
      return r.hi >= totalTurns - 2 && hi > r.hi ? { ...r, hi } : r;
    });
    setCacheTick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey, totalTurns]);

  function recordAnchor(idx: number) {
    const turn = cacheRef.current.get(idx);
    const el = turn ? document.getElementById(`chronicle-scene-${turn.id}`) : null;
    anchorRef.current = turn && el
      ? { id: turn.id, top: el.getBoundingClientRect().top }
      : null;
  }

  // 窗口伸缩后把锚定幕次放回原屏幕位置，阅读不跳。
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    const container = scrollRef.current;
    if (!anchor || !container) return;
    anchorRef.current = null;
    const el = document.getElementById(`chronicle-scene-${anchor.id}`);
    if (el) container.scrollTop += el.getBoundingClientRect().top - anchor.top;
  }, [range, scrollRef]);

  useEffect(() => {
    if (!pendingScroll || !active) return;
    const raf = requestAnimationFrame(() => {
      document
        .getElementById(pendingScroll.target)
        ?.scrollIntoView({ block: "start", behavior: "auto" });
      setPendingScroll(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingScroll, active]);

  const expandEarlier = useCallback(async () => {
    const r = rangeRef.current;
    if (!r || r.lo <= 0 || loadingRef.current) return;
    interactedRef.current = true;
    // 缓存里已有相邻批就直接展开，不重复取数。
    let cachedLo = r.lo;
    while (cachedLo > 0 && r.lo - cachedLo < BATCH && cacheRef.current.has(cachedLo - 1)) {
      cachedLo -= 1;
    }
    recordAnchor(r.lo);
    if (cachedLo < r.lo && (r.lo - cachedLo >= BATCH || cachedLo === 0)) {
      // 种子幕次可能已含第 1 幕而序章还没取过：展开到头前先把
      // 序章取回来，与窗口伸缩同一帧落下，锚定不跳。
      if (cachedLo === 0 && hasPrologueRef.current && !prologueRef.current) {
        setLoading("earlier");
        setLoadError(false);
        try {
          await fetchBatch({ day: 0 });
        } catch {
          setLoadError(true);
        } finally {
          setLoading(null);
        }
        recordAnchor(r.lo);
      }
      setRange({ lo: cachedLo, hi: Math.min(r.hi, cachedLo + MAX_RENDER - 1) });
      return;
    }
    setLoading("earlier");
    setLoadError(false);
    try {
      const batch = await fetchBatch({ beforeIdx: r.lo });
      if (!batch.turns.length) return;
      const lo = batch.turns[0]?.idx ?? r.lo;
      setPrevMeta(batch.prev);
      recordAnchor(r.lo);
      setRange({ lo, hi: Math.min(r.hi, lo + MAX_RENDER - 1) });
    } catch {
      setLoadError(true);
    } finally {
      setLoading(null);
    }
  }, [fetchBatch]);

  const expandLater = useCallback(async () => {
    const r = rangeRef.current;
    if (!r || r.hi >= totalRef.current - 1 || loadingRef.current) return;
    interactedRef.current = true;
    let cachedHi = r.hi;
    while (
      cachedHi < totalRef.current - 1 &&
      cachedHi - r.hi < BATCH &&
      cacheRef.current.has(cachedHi + 1)
    ) {
      cachedHi += 1;
    }
    recordAnchor(r.hi);
    if (cachedHi > r.hi && (cachedHi - r.hi >= BATCH || cachedHi >= totalRef.current - 1)) {
      setRange({ lo: Math.max(r.lo, cachedHi - MAX_RENDER + 1), hi: cachedHi });
      return;
    }
    setLoading("later");
    setLoadError(false);
    try {
      const batch = await fetchBatch({ afterIdx: r.hi });
      if (!batch.turns.length) return;
      const hi = batch.turns[batch.turns.length - 1]?.idx ?? r.hi;
      recordAnchor(r.hi);
      setRange({ lo: Math.max(r.lo, hi - MAX_RENDER + 1), hi });
    } catch {
      setLoadError(true);
    } finally {
      setLoading(null);
    }
  }, [fetchBatch]);

  // 上下边缘哨兵：滚近边缘自动取相邻一批，不用点链接。
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!activeRef.current || !readyRef.current || queryRef.current.trim()) return;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          if (entry.target === topSentinelRef.current) void expandEarlier();
          else if (entry.target === bottomSentinelRef.current) void expandLater();
        }
      },
      { root: container, rootMargin: "700px 0px" },
    );
    if (topSentinelRef.current) observer.observe(topSentinelRef.current);
    if (bottomSentinelRef.current) observer.observe(bottomSentinelRef.current);
    return () => observer.disconnect();
  }, [scrollRef, expandEarlier, expandLater, range]);

  const jumpToBatch = useCallback(
    async (args: Record<string, number>, targetIdx?: number) => {
      interactedRef.current = true;
      setLoading("jump");
      setLoadError(false);
      try {
        const batch = await fetchBatch(args);
        // 跳序章（day: 0 / 搜索命中 idx -1）：窗口落到第 1 幕起，
        // 定位在序章章首。
        const toPrologue = args.day === 0 || targetIdx === -1;
        if (!batch.turns.length) {
          if (toPrologue && batch.prologue) {
            setHighlightId("__prologue__");
            requestScroll("chronicle-prologue");
          }
          return;
        }
        const lo = batch.turns[0]?.idx ?? 0;
        const hi = batch.turns[batch.turns.length - 1]?.idx ?? lo;
        setPrevMeta(batch.prev);
        setRange({ lo, hi });
        if (toPrologue) {
          setHighlightId("__prologue__");
          requestScroll("chronicle-prologue");
          return;
        }
        const target =
          batch.turns.find((t) => t.idx === targetIdx) ?? batch.turns[0];
        if (!target) return;
        setHighlightId(target.id);
        requestScroll(`chronicle-scene-${target.id}`);
      } catch {
        setLoadError(true);
      } finally {
        setLoading(null);
      }
    },
    [fetchBatch],
  );

  // 第一次打开：只取最新一批（种子幕次先撑住画面），停在当前进度；
  // 之后回来恢复离开时的阅读位置。
  useEffect(() => {
    if (!active) return;
    if (!visitedRef.current) {
      visitedRef.current = true;
      void (async () => {
        try {
          const batch = await fetchBatch({});
          if (!batch.turns.length || interactedRef.current) return;
          const lo = batch.turns[0]?.idx ?? 0;
          const hi = batch.turns[batch.turns.length - 1]?.idx ?? lo;
          setPrevMeta(batch.prev);
          setRange({ lo, hi });
          requestScroll(
            `chronicle-scene-${batch.turns[batch.turns.length - 1]?.id ?? ""}`,
          );
        } catch {
          setLoadError(true);
        } finally {
          readyRef.current = true;
        }
      })();
      return;
    }
    const saved = savedScrollRef.current;
    const container = scrollRef.current;
    if (saved !== null && container) {
      const raf = requestAnimationFrame(() => {
        container.scrollTop = saved;
      });
      return () => cancelAnimationFrame(raf);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // 搜索走后台：防抖后取命中幕次列表，点一幕以其为中心取批跳读。
  const trimmedQuery = query.trim();
  useEffect(() => {
    if (!trimmedQuery) {
      setHits([]);
      setHitsTotal(0);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .searchChronicle({ journeyId, query: trimmedQuery, limit: SEARCH_PAGE, offset: 0 })
        .then((data) => {
          if (queryRef.current.trim() !== trimmedQuery) return;
          const result = data as unknown as { hits: SearchHit[]; total: number };
          setHits(result.hits);
          setHitsTotal(result.total);
        })
        .catch(() => {
          if (queryRef.current.trim() === trimmedQuery) setLoadError(true);
        })
        .finally(() => {
          if (queryRef.current.trim() === trimmedQuery) setSearching(false);
        });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [trimmedQuery, journeyId]);

  async function showMoreHits() {
    try {
      const data = (await api.searchChronicle({
        journeyId,
        query: trimmedQuery,
        limit: SEARCH_PAGE,
        offset: hits.length,
      })) as unknown as { hits: SearchHit[]; total: number };
      setHits((prev) => [...prev, ...data.hits]);
      setHitsTotal(data.total);
    } catch {
      setLoadError(true);
    }
  }

  function onQueryChange(next: string) {
    const container = scrollRef.current;
    if (!query && next && container) {
      preSearchScrollRef.current = container.scrollTop;
    }
    setQuery(next);
    if (next && container) container.scrollTop = 0;
  }

  function clearQuery(restoreScroll = true) {
    setQuery("");
    if (!restoreScroll) return;
    const saved = preSearchScrollRef.current;
    const container = scrollRef.current;
    if (saved !== null && container) {
      requestAnimationFrame(() => {
        container.scrollTop = saved;
      });
    }
  }

  // 工具行贴底：软键盘弹出时随键盘上移，不被键盘盖住也不顶飞版面。
  const [keyboardInset, setKeyboardInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () =>
      setKeyboardInset(Math.max(0, window.innerHeight - vv.height - vv.offsetTop));
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
    };
  }, []);

  const peopleChips = useMemo(
    () => [...new Set(people.map((p) => p.split("·")[0]?.trim() ?? p).filter(Boolean))],
    [people],
  );

  if (total === 0 && !range && !prologue) {
    return (
      <p className="py-10 text-center font-serif text-sm text-[var(--dim)]">
        {s.chronicleEmpty}
      </p>
    );
  }

  const visible: ChronicleTurn[] = [];
  if (range) {
    for (let idx = range.lo; idx <= range.hi; idx += 1) {
      const turn = cacheRef.current.get(idx);
      if (turn) visible.push(turn);
    }
  }
  const latestIdx = total - 1;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {loadError && (
        <p role="status" className="pt-3 text-center text-sm text-[var(--blood)]">
          {s.chronicleUnavailable}
        </p>
      )}

      {trimmedQuery ? (
        <div className="pt-3">
          <p role="status" className="text-sm text-[var(--dim)]">
            {searching
              ? s.loadingScenes
              : `${s.searchHits(trimmedQuery, hitsTotal)}${hitsTotal > 0 ? s.searchJumpHint : s.searchRetryHint}`}
          </p>
          <ol className="mt-2 divide-y divide-[var(--border)]">
            {hits.map((hit) => (
              <li key={hit.id}>
                <button
                  type="button"
                  onClick={() => {
                    clearQuery(false);
                    if (hit.idx < 0) void jumpToBatch({ day: 0 }, -1);
                    else void jumpToBatch({ aroundIdx: hit.idx }, hit.idx);
                  }}
                  className="w-full py-3.5 text-left"
                >
                  <span className="flex flex-wrap items-baseline gap-x-2.5">
                    <span className="font-serif text-[16px] font-bold">
                      {hit.idx < 0 ? s.prologue : s.sceneTitleDisplay(hit.sceneTitle)}
                    </span>
                    {hit.idx >= 0 && (
                      <span className="text-xs text-[var(--dim)]">
                        {s.dayPhaseLocation(hit.day, s.phase(hit.phase), hit.location)}
                      </span>
                    )}
                  </span>
                  <span className="mt-1 block font-serif text-sm leading-relaxed text-[var(--dim)]">
                    {hit.snippet.before}
                    {hit.snippet.hit && (
                      <mark className="rounded-sm bg-[var(--accent)]/30 px-0.5 text-[var(--text)]">
                        {hit.snippet.hit}
                      </mark>
                    )}
                    {hit.snippet.after}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {hitsTotal > hits.length && (
            <button
              type="button"
              onClick={() => void showMoreHits()}
              className="mt-3 w-full rounded-full border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              {s.showMoreScenes(Math.min(SEARCH_PAGE, hitsTotal - hits.length), hitsTotal)}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 pt-3">
            <span className="mr-1 text-xs text-[var(--dim)]">
              {s.chronicleTotals(total, days.length || visible[visible.length - 1]?.day || 1)}
            </span>
            {peopleChips.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={trimmedQuery === name}
                onClick={() => onQueryChange(name)}
                className="rounded-full bg-[var(--surface)] px-3 py-1 text-[13px] text-[var(--dim)] transition-colors hover:text-[var(--text)]"
              >
                {name}
              </button>
            ))}
          </div>

          <div ref={topSentinelRef} aria-hidden="true" className="h-px" />
          {loading === "earlier" && (
            <p role="status" className="py-2 text-center text-xs text-[var(--dim)]">
              {s.loadingScenes}
            </p>
          )}
          {prologue && (!range || range.lo === 0) && (
            <PrologueSection
              messages={prologue.messages}
              hostName={prologue.receptionName}
              playerName={prologue.playerName}
              title={s.prologue}
              highlighted={highlightId === "__prologue__"}
            />
          )}
          {visible.map((turn) => {
            const prev = cacheRef.current.get(turn.idx - 1)
              ?? (range && turn.idx === range.lo ? prevMeta : null);
            const newDay = !prev || prev.day !== turn.day;
            const newPhase = newDay || prev.phase !== turn.phase;
            const canFork = onFork && turn.hasSnapshot && turn.idx < latestIdx;
            return (
              <div key={turn.id} className="min-w-0">
                {newDay && (
                  <h3 className="mt-8 border-t border-[var(--border)] pt-6 text-center font-serif text-[19px] font-black">
                    {s.dayTitle(turn.day)}
                  </h3>
                )}
                {newPhase && (
                  <p className="pb-1 pt-5 text-center text-[11px] tracking-[0.35em] text-[var(--accent)]">
                    {s.phase(turn.phase)}
                  </p>
                )}
                <article
                  id={`chronicle-scene-${turn.id}`}
                  className={`-mx-2 scroll-mt-2 rounded-[var(--radius)] px-2 py-1 ${
                    highlightId === turn.id
                      ? "bg-[var(--surface)] ring-1 ring-[var(--accent)]/60"
                      : ""
                  }`}
                >
                  <div className="flex flex-wrap items-baseline gap-x-2.5 pt-3">
                    <h4 className="font-serif text-[16px] font-bold">
                      {s.sceneTitleDisplay(turn.sceneTitle)}
                    </h4>
                    <span className="text-xs text-[var(--dim)]">
                      {s.sceneDayPhase(turn.idx + 1, s.phase(turn.phase), turn.location)}
                    </span>
                    {turn.idx === latestIdx && (
                      <span className="text-xs font-bold text-[var(--accent)]">
                        {s.currentProgress}
                      </span>
                    )}
                  </div>
                  {turn.playerAction && (
                    <p className="mb-4 ml-auto mt-3 flex w-fit max-w-[88%] border-r-2 border-[var(--accent)]/50 pr-3 text-left font-serif text-[15px] italic leading-relaxed text-[var(--dim)]">
                      <span aria-hidden="true" className="shrink-0 pr-1.5">—</span>
                      <span>{turn.playerAction}</span>
                    </p>
                  )}
                  <div className="mt-2">
                    {turn.narrative.split(/\n\s*\n/).map((para, pi) => (
                      <p key={pi} className="mb-4 font-serif text-[16px] leading-[1.95]">
                        {para.trim()}
                      </p>
                    ))}
                  </div>
                  {turn.still && (
                    <SceneStill
                      journeyId={journeyId}
                      turn={turn}
                      language={language}
                      scrollRef={scrollRef}
                      cache={stillCacheRef}
                      onOpen={(src, alt) => setFullscreen({ src, alt })}
                    />
                  )}
                  {canFork && (
                    <div className="mb-2 mt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => onFork(turn)}
                        className="inline-flex min-h-7 items-center gap-1 rounded-full border border-[var(--accent)]/60 px-2.5 py-0.5 text-xs font-medium text-[var(--accent)] transition-colors hover:bg-[var(--accent)]/10 active:bg-[var(--accent)]/15"
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          className="h-3 w-3"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <circle cx="6" cy="5" r="2.5" />
                          <circle cx="6" cy="19" r="2.5" />
                          <circle cx="18" cy="7" r="2.5" />
                          <path d="M6 7.5v9M18 9.5c0 4-5 3.5-8.5 5" />
                        </svg>
                        {s.forkHere}
                      </button>
                    </div>
                  )}
                </article>
              </div>
            );
          })}
          <div ref={bottomSentinelRef} aria-hidden="true" className="h-px" />
          {loading === "later" && (
            <p role="status" className="py-2 text-center text-xs text-[var(--dim)]">
              {s.loadingScenes}
            </p>
          )}
          {range && range.hi >= latestIdx && (
            <p className="pb-8 pt-6 text-center text-xs text-[var(--dim)]">{s.storyStopsHere}</p>
          )}
        </>
      )}

      {/* 工具行贴底小胶囊：中上留给正文，搜索占主要宽度，跳天与回当前收成小按钮 */}
      <div
        className="sticky z-10 -mx-5 mt-auto border-t border-[var(--border)]/60 bg-[var(--bg)]/85 px-5 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur sm:-mx-7 sm:px-7"
        style={{ bottom: keyboardInset }}
      >
        <div className="flex items-center gap-1.5">
          <label htmlFor="chronicle-search" className="sr-only">
            {s.searchScenes}
          </label>
          <input
            id="chronicle-search"
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={s.searchPlaceholder}
            className="h-8 min-h-8 min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)]/80 px-3 text-[13px] outline-none transition-colors focus:border-[var(--accent)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => clearQuery()}
              className="h-8 min-h-8 shrink-0 rounded-full border border-[var(--border)] px-2.5 text-xs text-[var(--dim)] transition-colors hover:text-[var(--text)]"
            >
              {s.clear}
            </button>
          )}
          <label htmlFor="chronicle-day" className="sr-only">
            {s.jumpToDay}
          </label>
          <select
            id="chronicle-day"
            aria-label={s.jumpToDay}
            value=""
            onChange={(e) => {
              if (e.target.value === "") return;
              void jumpToBatch({ day: Number(e.target.value) });
            }}
            className="h-8 min-h-8 w-[68px] shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)]/80 px-2 text-xs outline-none focus:border-[var(--accent)]"
          >
            <option value="">{s.jumpDayShort}</option>
            {hasPrologue && <option value={0}>{s.prologue}</option>}
            {days.map((d) => (
              <option key={d.day} value={d.day}>
                {s.dayScenes(d.day, d.count)}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-label={s.backToProgress}
            onClick={() => {
              if (range && range.hi >= latestIdx) {
                const latest = cacheRef.current.get(latestIdx);
                if (latest) {
                  requestScroll(`chronicle-scene-${latest.id}`);
                  setHighlightId(latest.id);
                  return;
                }
              }
              void jumpToBatch({}, latestIdx);
            }}
            className="h-8 min-h-8 shrink-0 rounded-full border border-[var(--border)] px-2.5 text-xs transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            {s.backToProgressShort}
          </button>
        </div>
      </div>


      {fullscreen && (
        <FullscreenImage
          language={language}
          src={fullscreen.src}
          alt={fullscreen.alt}
          onClose={() => setFullscreen(null)}
        />
      )}
    </div>
  );
}
