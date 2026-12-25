// Standalone shim for the space SDK's actionFields macro: in the space it
// injects input limits from the action schemas at build time; standalone
// there are no schema-derived limits, so every field spread is empty.
const empty: Record<string, unknown> = {};
const proxy: unknown = new Proxy(empty, {
  get: () => proxy,
});

export function actionFields<T>(): T {
  return proxy as T;
}
