import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { stringsFor } from "./i18n";
import {
  DOUBLE_TAP_SCALE, IDENTITY_VIEW, clampView, pinchView, zoomAt, type ZoomView,
} from "./zoom";

/** 全屏看原图：完整不裁切，不叠加其他元素（重新生成/删除仍在原位置）。
 *  自由缩放：双指捏合缩放、缩放后拖动平移、双击在 1x/2x 间切换、
 *  桌面滚轮缩放（几何见 zoom.ts，剧照与相册共用）。
 *  交互不冲突：未缩放时点任意处退出（等一个双击窗，× 立即退出）；
 *  缩放状态下拖动平移、点击不退出（× 仍可退出）；缩回 1x 恢复点击退出。
 *  portal 到 body 顶层：fixed 会被带 transform/filter 的祖先困成
 *  相对祖先定位（最新幕 fade-up 动画 both 保留 transform），
 *  挂在原地全屏层只盖住那一幕、图被顶栏切掉。 */
export function FullscreenImage({ src, alt, language, onClose }: { src: string; alt: string; language?: string; onClose: () => void }) {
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
  return createPortal(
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
        aria-label={stringsFor(language).close}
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
    </div>,
    document.body,
  );
}
