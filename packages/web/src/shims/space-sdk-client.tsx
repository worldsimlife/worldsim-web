// Standalone shim for the Muse space SDK client surface the shared UI
// imports. In the space deployment the real SDK provides these.
import type { CSSProperties } from "react";

export function SafeAreaTopScrim({
  backgroundColor,
}: {
  backgroundColor?: string;
}) {
  const style: CSSProperties = {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    height: "env(safe-area-inset-top, 0px)",
    backgroundColor,
    zIndex: 50,
    pointerEvents: "none",
  };
  return <div aria-hidden="true" style={style} />;
}
