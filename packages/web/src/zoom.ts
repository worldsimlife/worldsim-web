/* 全屏看图缩放的纯几何：视图 = translate(x, y) scale(scale)，
   transform-origin 在容器中心。point/mid 均为容器内坐标。
   组件（App.tsx FullscreenImage）只管手势状态，数学都在这里。 */

export interface ZoomView {
  scale: number;
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const DOUBLE_TAP_SCALE = 2;

export const IDENTITY_VIEW: ZoomView = { scale: 1, x: 0, y: 0 };

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/** 平移钳制：缩放后的图不许拖出容器留白；回到 1x 必然归零。 */
export function clampView(view: ZoomView, image: Size, container: Size): ZoomView {
  const scale = clampScale(view.scale);
  if (scale <= MIN_SCALE) return { ...IDENTITY_VIEW };
  const maxX = Math.max(0, (image.width * scale - container.width) / 2);
  const maxY = Math.max(0, (image.height * scale - container.height) / 2);
  return {
    scale,
    x: Math.min(maxX, Math.max(-maxX, view.x)),
    y: Math.min(maxY, Math.max(-maxY, view.y)),
  };
}

/** 以容器内一点为锚缩放：锚点下的图面位置保持不动。 */
export function zoomAt(
  view: ZoomView,
  point: { x: number; y: number },
  nextScale: number,
  image: Size,
  container: Size,
): ZoomView {
  const scale = clampScale(nextScale);
  if (scale <= MIN_SCALE) return { ...IDENTITY_VIEW };
  const cx = container.width / 2;
  const cy = container.height / 2;
  // 锚点对应的未缩放图面偏移（相对容器中心）
  const offsetX = (point.x - cx - view.x) / view.scale;
  const offsetY = (point.y - cy - view.y) / view.scale;
  return clampView(
    { scale, x: point.x - cx - offsetX * scale, y: point.y - cy - offsetY * scale },
    image,
    container,
  );
}

/** 双指捏合：距离比定缩放，中点移动即平移，起始中点下的图面锚定。 */
export function pinchView(
  startView: ZoomView,
  startMid: { x: number; y: number },
  mid: { x: number; y: number },
  startDist: number,
  dist: number,
  image: Size,
  container: Size,
): ZoomView {
  if (startDist <= 0) return startView;
  const scale = clampScale(startView.scale * (dist / startDist));
  if (scale <= MIN_SCALE) return { ...IDENTITY_VIEW };
  const cx = container.width / 2;
  const cy = container.height / 2;
  const offsetX = (startMid.x - cx - startView.x) / startView.scale;
  const offsetY = (startMid.y - cy - startView.y) / startView.scale;
  return clampView(
    { scale, x: mid.x - cx - offsetX * scale, y: mid.y - cy - offsetY * scale },
    image,
    container,
  );
}
