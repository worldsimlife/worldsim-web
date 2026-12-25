import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api, type ApiResponse } from "./api";

type Detail = ApiResponse<typeof api, "getJourney">;
type Turn = Detail["turns"][number];

/* ================= 编年史 =================
   长篇阅读的结构：按天分章、章节折叠；每幕默认只露标题、时地与
   一句概要，点开读全文。渲染只覆盖窗口内的幕次（每章一段），
   几百幕也只挂几十行；打开时定位到最近进度，搜索与目录跳转
   负责把人送到任意一幕。数据原样，只换读法。 */

const CHUNK = 20;
const SEARCH_RENDER_LIMIT = 30;

interface Chapter {
  day: number;
  turns: Turn[];
  phases: string[];
  locations: string[];
}

interface Window {
  start: number;
  end: number;
}

function firstSentence(narrative: string): string {
  const flat = narrative.replace(/\s+/g, " ").trim();
  const match = flat.match(/^[^。！？…]+[。！？…]?/);
  const sentence = (match?.[0] ?? flat).trim();
  return sentence.length > 72 ? `${sentence.slice(0, 72)}…` : sentence;
}

function snippetAround(turn: Turn, query: string): { before: string; hit: string; after: string } {
  const fields = [turn.narrative, turn.playerAction, turn.sceneTitle, turn.location];
  for (const field of fields) {
    const idx = field.indexOf(query);
    if (idx >= 0) {
      const flat = field.replace(/\s+/g, " ");
      const flatIdx = flat.indexOf(query);
      const start = Math.max(0, flatIdx - 22);
      const end = Math.min(flat.length, flatIdx + query.length + 34);
      return {
        before: `${start > 0 ? "…" : ""}${flat.slice(start, flatIdx)}`,
        hit: query,
        after: `${flat.slice(flatIdx + query.length, end)}${end < flat.length ? "…" : ""}`,
      };
    }
  }
  return { before: firstSentence(turn.narrative), hit: "", after: "" };
}

export function Chronicle({
  turns,
  memories,
  people,
  active,
  scrollRef,
  savedScrollRef,
  onFork,
}: {
  turns: Turn[];
  memories: string[];
  people: string[];
  active: boolean;
  onFork?: (turn: Turn) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  savedScrollRef: RefObject<number | null>;
}) {
  const chapters = useMemo<Chapter[]>(() => {
    const byDay = new Map<number, Turn[]>();
    for (const turn of turns) {
      const list = byDay.get(turn.day) ?? [];
      list.push(turn);
      byDay.set(turn.day, list);
    }
    return [...byDay.entries()]
      .sort(([a], [b]) => a - b)
      .map(([day, dayTurns]) => ({
        day,
        turns: dayTurns,
        phases: [...new Set(dayTurns.map((t) => t.phase))],
        locations: [...new Set(dayTurns.map((t) => t.location))],
      }));
  }, [turns]);

  const indexById = useMemo(
    () => new Map(turns.map((t, i) => [t.id, i])),
    [turns],
  );
  const latestTurn = turns[turns.length - 1];
  const latestDay = chapters[chapters.length - 1]?.day;

  const [openDays, setOpenDays] = useState<number[]>(() =>
    latestDay !== undefined ? [latestDay] : [],
  );
  const [openScenes, setOpenScenes] = useState<string[]>([]);
  const [windows, setWindows] = useState<Record<number, Window>>({});
  const [query, setQuery] = useState("");
  const [searchShown, setSearchShown] = useState(SEARCH_RENDER_LIMIT);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  // 「记下的事」最近在前、默认展开最近几条：正序折叠时打开
  // 永远先看到接待大厅的旧条目，新记下的事沉在最底部，
  // 看起来像一直没变。全部条目可展开，编号保留编年顺序。
  const [memoriesOpen, setMemoriesOpen] = useState(true);
  const [memoriesExpanded, setMemoriesExpanded] = useState(false);
  const recentMemories = useMemo(
    () =>
      memories
        .map((text, i) => ({ text, n: i + 1 }))
        .reverse(),
    [memories],
  );
  const shownMemories = memoriesExpanded
    ? recentMemories
    : recentMemories.slice(0, 6);
  const [pendingScrollTarget, setPendingScrollTarget] = useState<string | null>(null);

  const visitedRef = useRef(false);
  const preSearchScrollRef = useRef<number | null>(null);
  const prependAdjustRef = useRef<{ height: number; top: number } | null>(null);

  // 新幕落下时，最新章节保持展开，窗口跟到末尾（当前进度）。
  const turnCount = turns.length;
  const prevTurnCountRef = useRef(turnCount);
  useEffect(() => {
    if (turnCount === prevTurnCountRef.current) return;
    prevTurnCountRef.current = turnCount;
    if (latestDay !== undefined) {
      setOpenDays((days) => (days.includes(latestDay) ? days : [...days, latestDay]));
      setWindows((w) => {
        const chapter = chapters.find((c) => c.day === latestDay);
        if (!chapter) return w;
        const len = chapter.turns.length;
        return { ...w, [latestDay]: { start: Math.max(0, len - CHUNK), end: len } };
      });
    }
  }, [turnCount, latestDay, chapters]);

  function windowFor(chapter: Chapter): Window {
    const saved = windows[chapter.day];
    if (saved) {
      return {
        start: Math.min(saved.start, Math.max(0, chapter.turns.length - 1)),
        end: Math.min(Math.max(saved.end, saved.start + 1), chapter.turns.length),
      };
    }
    const len = chapter.turns.length;
    return chapter.day === latestDay
      ? { start: Math.max(0, len - CHUNK), end: len }
      : { start: 0, end: Math.min(CHUNK, len) };
  }

  function scrollToScene(id: string) {
    setPendingScrollTarget(`chronicle-scene-${id}`);
  }

  // 跳转目标渲染出来后再滚过去；抽屉的滚动容器就是阅读面。
  useEffect(() => {
    if (pendingScrollTarget === null || !active) return;
    const raf = requestAnimationFrame(() => {
      document
        .getElementById(pendingScrollTarget)
        ?.scrollIntoView({ block: "start", behavior: "auto" });
      setPendingScrollTarget(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingScrollTarget, active, openDays, openScenes, windows, query]);

  // 向前展开窗口时保持阅读位置不动：内容在上方长出来，滚动补偿差值。
  useEffect(() => {
    const adjust = prependAdjustRef.current;
    const container = scrollRef.current;
    if (!adjust || !container) return;
    prependAdjustRef.current = null;
    container.scrollTop = adjust.top + (container.scrollHeight - adjust.height);
  }, [windows, scrollRef]);

  // 第一次打开定位到最近一幕；之后回来恢复离开时的阅读位置。
  useEffect(() => {
    if (!active) return;
    if (!visitedRef.current) {
      visitedRef.current = true;
      if (latestTurn) scrollToScene(latestTurn.id);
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

  function jumpToScene(turn: Turn, expand: boolean) {
    const chapter = chapters.find((c) => c.day === turn.day);
    if (chapter) {
      const index = chapter.turns.findIndex((t) => t.id === turn.id);
      const win = windowFor(chapter);
      if (index >= 0 && (index < win.start || index >= win.end)) {
        setWindows((w) => ({
          ...w,
          [chapter.day]: {
            start: Math.min(win.start, index),
            end: Math.max(win.end, index + 1),
          },
        }));
      }
    }
    setOpenDays((days) => (days.includes(turn.day) ? days : [...days, turn.day]));
    if (expand) {
      setOpenScenes((ids) => (ids.includes(turn.id) ? ids : [...ids, turn.id]));
    }
    setHighlightId(turn.id);
    scrollToScene(turn.id);
  }

  function jumpToDay(day: number) {
    const chapter = chapters.find((c) => c.day === day);
    if (!chapter) return;
    setOpenDays((days) => (days.includes(day) ? days : [...days, day]));
    setHighlightId(null);
    setPendingScrollTarget(`chronicle-chapter-${day}`);
  }

  function onQueryChange(next: string) {
    const container = scrollRef.current;
    if (!query && next && container) {
      preSearchScrollRef.current = container.scrollTop;
    }
    setQuery(next);
    setSearchShown(SEARCH_RENDER_LIMIT);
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

  const trimmedQuery = query.trim();
  const results = useMemo(() => {
    if (!trimmedQuery) return [];
    return turns.filter(
      (t) =>
        t.narrative.includes(trimmedQuery) ||
        t.playerAction.includes(trimmedQuery) ||
        t.sceneTitle.includes(trimmedQuery) ||
        t.location.includes(trimmedQuery) ||
        t.phase.includes(trimmedQuery) ||
        `第${t.day}天`.includes(trimmedQuery),
    );
  }, [turns, trimmedQuery]);

  const peopleChips = useMemo(
    () => [...new Set(people.map((p) => p.split("·")[0]?.trim() ?? p).filter(Boolean))],
    [people],
  );

  if (turns.length === 0) {
    return (
      <p className="py-10 text-center font-serif text-sm text-[var(--dim)]">
        编年史还空白——第一幕尚未落笔。
      </p>
    );
  }

  return (
    <div className="pb-10">
      {/* 目录与搜索：贴在阅读面顶部，随时跳走、随时回来 */}
      <div className="sticky top-0 z-10 -mx-5 bg-[var(--bg)]/95 px-5 pb-3 pt-4 backdrop-blur sm:-mx-7 sm:px-7">
        <div className="flex gap-2">
          <label htmlFor="chronicle-search" className="sr-only">
            按人物或关键词搜索幕次
          </label>
          <input
            id="chronicle-search"
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="搜人物或关键词"
            className="min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-[15px] outline-none transition-colors focus:border-[var(--accent)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => clearQuery()}
              className="shrink-0 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm text-[var(--dim)] transition-colors hover:text-[var(--text)]"
            >
              清除
            </button>
          )}
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <label htmlFor="chronicle-day" className="sr-only">
            跳到某一天
          </label>
          <select
            id="chronicle-day"
            aria-label="跳到某一天"
            value=""
            onChange={(e) => {
              const day = Number(e.target.value);
              if (day) jumpToDay(day);
            }}
            className="w-[7.25rem] shrink-0 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
          >
            <option value="">跳到某一天…</option>
            {chapters.map((c) => (
              <option key={c.day} value={c.day}>
                第{c.day}天 · {c.turns.length}幕
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => latestTurn && jumpToScene(latestTurn, true)}
            className="shrink-0 rounded-full border border-[var(--border)] px-3 py-2 text-sm transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            最近一幕
          </button>
          <button
            type="button"
            onClick={() => latestTurn && jumpToScene(latestTurn, false)}
            className="shrink-0 rounded-full border border-[var(--border)] px-3 py-2 text-sm transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            回到当前进度
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pt-3">
        <span className="mr-1 text-xs text-[var(--dim)]">
          共 {turns.length} 幕 · {chapters.length} 天
        </span>
        {peopleChips.length > 0 && (
          <span className="contents">
            {peopleChips.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={trimmedQuery === name}
                onClick={() => (trimmedQuery === name ? clearQuery() : onQueryChange(name))}
                className={`rounded-full px-3 py-1 text-[13px] transition-colors ${
                  trimmedQuery === name
                    ? "bg-[var(--accent)] font-bold text-[var(--on-accent)]"
                    : "bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]"
                }`}
              >
                {name}
              </button>
            ))}
          </span>
        )}
      </div>

      {trimmedQuery ? (
        <div className="pt-4">
          <p role="status" className="text-sm text-[var(--dim)]">
            「{trimmedQuery}」出现在 {results.length} 幕里
            {results.length > 0 ? "，点一幕跳过去读全文。" : "。换个词试试。"}
          </p>
          <ol className="mt-2 divide-y divide-[var(--border)]">
            {results.slice(0, searchShown).map((turn) => {
              const snip = snippetAround(turn, trimmedQuery);
              return (
                <li key={turn.id}>
                  <button
                    type="button"
                    onClick={() => {
                      clearQuery(false);
                      jumpToScene(turn, true);
                    }}
                    className="w-full py-3.5 text-left"
                  >
                    <span className="flex flex-wrap items-baseline gap-x-2.5">
                      <span className="font-serif text-[16px] font-bold">《{turn.sceneTitle}》</span>
                      <span className="text-xs text-[var(--dim)]">
                        第{turn.day}天 · {turn.phase} · {turn.location}
                      </span>
                    </span>
                    <span className="mt-1 block font-serif text-sm leading-relaxed text-[var(--dim)]">
                      {snip.before}
                      {snip.hit && (
                        <mark className="rounded-sm bg-[var(--accent)]/30 px-0.5 text-[var(--text)]">
                          {snip.hit}
                        </mark>
                      )}
                      {snip.after}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {results.length > searchShown && (
            <button
              type="button"
              onClick={() => setSearchShown((n) => n + SEARCH_RENDER_LIMIT)}
              className="mt-3 w-full rounded-full border border-[var(--border)] py-2.5 text-sm text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              再显示 {Math.min(SEARCH_RENDER_LIMIT, results.length - searchShown)} 幕（共{" "}
              {results.length} 幕）
            </button>
          )}
        </div>
      ) : (
        <>
          {memories.length > 0 && (
            <div className="border-b border-[var(--border)]">
              <button
                type="button"
                aria-expanded={memoriesOpen}
                onClick={() => setMemoriesOpen((v) => !v)}
                className="flex w-full items-baseline justify-between gap-3 py-4 text-left"
              >
                <span className="font-serif text-[16px] font-bold">
                  记下的事
                  <span className="ml-2.5 text-xs font-normal text-[var(--dim)]">
                    {memories.length} 条
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`shrink-0 text-lg leading-none text-[var(--dim)] transition-transform duration-300 ${
                    memoriesOpen ? "rotate-90" : ""
                  }`}
                >
                  ›
                </span>
              </button>
              {memoriesOpen && (
                <div className="fade-up pb-6">
                  <ol className="space-y-3">
                    {shownMemories.map(({ text, n }) => (
                      <li key={n} className="flex gap-3 font-serif text-[15px] leading-relaxed">
                        <span className="shrink-0 font-bold text-[var(--accent)]">{n}</span>
                        <span>{text}</span>
                      </li>
                    ))}
                  </ol>
                  {memories.length > 6 && (
                    <button
                      type="button"
                      aria-expanded={memoriesExpanded}
                      onClick={() => setMemoriesExpanded((v) => !v)}
                      className="mt-4 text-sm text-[var(--dim)] underline-offset-4 transition-colors hover:text-[var(--text)] hover:underline"
                    >
                      {memoriesExpanded
                        ? "只看最近记下的"
                        : `展开全部 ${memories.length} 条`}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {chapters.map((chapter) => {
            const open = openDays.includes(chapter.day);
            const win = windowFor(chapter);
            const visible = chapter.turns.slice(win.start, win.end);
            return (
              <section
                key={chapter.day}
                id={`chronicle-chapter-${chapter.day}`}
                className="scroll-mt-[128px] border-b border-[var(--border)]"
              >
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`chronicle-day-${chapter.day}`}
                  onClick={() =>
                    setOpenDays((days) =>
                      open ? days.filter((d) => d !== chapter.day) : [...days, chapter.day],
                    )
                  }
                  className="flex w-full items-baseline justify-between gap-3 py-4 text-left"
                >
                  <span className="min-w-0">
                    <span className="font-serif text-[19px] font-black">第{chapter.day}天</span>
                    <span className="ml-3 text-xs text-[var(--dim)]">
                      {chapter.turns.length} 幕 · {chapter.phases.join("、")}
                      {chapter.locations.length > 0 &&
                        ` · ${chapter.locations.slice(0, 2).join("、")}${chapter.locations.length > 2 ? "…" : ""}`}
                    </span>
                    {chapter.day === latestDay && (
                      <span className="ml-2.5 text-xs font-bold text-[var(--accent)]">当前</span>
                    )}
                  </span>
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
                  <div id={`chronicle-day-${chapter.day}`} className="pb-5">
                    {win.start > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const container = scrollRef.current;
                          if (container) {
                            prependAdjustRef.current = {
                              height: container.scrollHeight,
                              top: container.scrollTop,
                            };
                          }
                          setWindows((w) => ({
                            ...w,
                            [chapter.day]: {
                              start: Math.max(0, win.start - CHUNK),
                              end: win.end,
                            },
                          }));
                        }}
                        className="mb-2 w-full rounded-full border border-dashed border-[var(--border)] py-2 text-[13px] text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
                      >
                        更早的 {win.start} 幕
                      </button>
                    )}
                    <ol>
                      {visible.map((turn, vi) => {
                        const sceneOpen = openScenes.includes(turn.id);
                        const globalIndex = indexById.get(turn.id) ?? 0;
                        const prevPhase = visible[vi - 1]?.phase;
                        const showPhase = vi === 0 || prevPhase !== turn.phase;
                        return (
                          <li key={turn.id}>
                            {showPhase && (
                              <p className="pb-1 pt-4 text-[11px] tracking-[0.35em] text-[var(--accent)]">
                                {turn.phase}
                              </p>
                            )}
                            <article
                              id={`chronicle-scene-${turn.id}`}
                              className={`scroll-mt-[128px] rounded-[var(--radius)] px-3 py-1 -mx-3 ${
                                highlightId === turn.id
                                  ? "bg-[var(--surface)] ring-1 ring-[var(--accent)]/60"
                                  : ""
                              }`}
                            >
                              <button
                                type="button"
                                aria-expanded={sceneOpen}
                                aria-controls={`chronicle-scene-body-${turn.id}`}
                                onClick={() =>
                                  setOpenScenes((ids) =>
                                    sceneOpen
                                      ? ids.filter((id) => id !== turn.id)
                                      : [...ids, turn.id],
                                  )
                                }
                                className="flex w-full items-baseline justify-between gap-3 py-2.5 text-left"
                              >
                                <span className="min-w-0">
                                  <span className="flex flex-wrap items-baseline gap-x-2.5">
                                    <span className="font-serif text-[16px] font-bold">
                                      《{turn.sceneTitle}》
                                    </span>
                                    <span className="text-xs text-[var(--dim)]">
                                      第{globalIndex + 1}幕 · {turn.phase} · {turn.location}
                                    </span>
                                    {turn.id === latestTurn?.id && (
                                      <span className="text-xs font-bold text-[var(--accent)]">
                                        当前进度
                                      </span>
                                    )}
                                  </span>
                                  {!sceneOpen && (
                                    <span className="mt-0.5 block font-serif text-sm leading-relaxed text-[var(--dim)]">
                                      {firstSentence(turn.narrative)}
                                    </span>
                                  )}
                                </span>
                                <span
                                  aria-hidden="true"
                                  className={`shrink-0 text-lg leading-none text-[var(--dim)] transition-transform duration-300 ${
                                    sceneOpen ? "rotate-90" : ""
                                  }`}
                                >
                                  ›
                                </span>
                              </button>

                              {sceneOpen && (
                                <div
                                  id={`chronicle-scene-body-${turn.id}`}
                                  className="fade-up max-w-prose pb-5 pt-1"
                                >
                                  {turn.playerAction && (
                                    <p className="mb-4 text-right font-serif text-[15px] italic leading-relaxed text-[var(--dim)]">
                                      — {turn.playerAction}
                                    </p>
                                  )}
                                  {turn.narrative.split(/\n\s*\n/).map((para, pi) => (
                                    <p
                                      key={pi}
                                      className="mb-4 font-serif text-[16px] leading-[1.95]"
                                    >
                                      {para.trim()}
                                    </p>
                                  ))}
                                  <div className="mt-5 flex items-center justify-between border-t border-[var(--border)] pt-3 text-sm">
                                    {globalIndex > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const prev = turns[globalIndex - 1];
                                          if (prev) {
                                            setOpenScenes((ids) =>
                                              ids.filter((id) => id !== turn.id),
                                            );
                                            jumpToScene(prev, true);
                                          }
                                        }}
                                        className="py-1 text-[var(--dim)] transition-colors hover:text-[var(--accent)]"
                                      >
                                        ← 上一幕
                                      </button>
                                    ) : (
                                      <span />
                                    )}
                                    {onFork && (turn as { hasSnapshot?: boolean }).hasSnapshot && globalIndex < turns.length - 1 ? (
                                      <button
                                        type="button"
                                        onClick={() => onFork(turn)}
                                        className="rounded-full border border-[var(--accent)] px-4 py-1.5 font-bold text-[var(--accent)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--on-accent)]"
                                      >
                                        从这里分叉
                                      </button>
                                    ) : (
                                      <span />
                                    )}
                                    {globalIndex < turns.length - 1 ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const next = turns[globalIndex + 1];
                                          if (next) {
                                            setOpenScenes((ids) =>
                                              ids.filter((id) => id !== turn.id),
                                            );
                                            jumpToScene(next, true);
                                          }
                                        }}
                                        className="py-1 text-[var(--dim)] transition-colors hover:text-[var(--accent)]"
                                      >
                                        下一幕 →
                                      </button>
                                    ) : (
                                      <span className="py-1 text-[var(--dim)]">故事停在这里</span>
                                    )}
                                  </div>
                                </div>
                              )}
                            </article>
                          </li>
                        );
                      })}
                    </ol>
                    {win.end < chapter.turns.length && (
                      <button
                        type="button"
                        onClick={() =>
                          setWindows((w) => ({
                            ...w,
                            [chapter.day]: {
                              start: win.start,
                              end: Math.min(chapter.turns.length, win.end + CHUNK),
                            },
                          }))
                        }
                        className="mt-2 w-full rounded-full border border-dashed border-[var(--border)] py-2 text-[13px] text-[var(--dim)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
                      >
                        之后的 {chapter.turns.length - win.end} 幕
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
