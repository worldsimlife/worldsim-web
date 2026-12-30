// Standalone adapter: the same action contract the Muse space exposes as
// typed actions, over HTTP. POST /api/actions { action, args } -> result.
// In the space deployment this file is replaced by the SDK typed client;
// App/Reception/Chronicle are shared verbatim between both.

// Optional access token (server WORLDSIM_ACCESS_TOKEN): open the page once
// with ?token=<token> and it is kept in localStorage; the query is stripped
// from the address bar immediately.
function accessToken(): string {
  try {
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get("token");
    if (fromUrl) {
      localStorage.setItem("worldsim-access-token", fromUrl);
      params.delete("token");
      const query = params.toString();
      history.replaceState(null, "", location.pathname + (query ? `?${query}` : ""));
      return fromUrl;
    }
    return localStorage.getItem("worldsim-access-token") ?? "";
  } catch {
    return "";
  }
}

async function call(action: string, args: unknown): Promise<never> {
  const token = accessToken();
  const res = await fetch("/api/actions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ action, args }),
  });
  const data = (await res.json().catch(() => null)) as
    | { result?: unknown; error?: string }
    | null;
  if (!res.ok) {
    throw new Error(
      data?.error ??
        (navigator.language?.toLowerCase().startsWith("en")
          ? "Request failed, please retry."
          : "请求失败，请重试。"),
    );
  }
  return data?.result as never;
}

export const api = {
  getHome: (args: object) => call("getHome", args),
  loadSave: (args: object) => call("loadSave", args),
  deleteSave: (args: object) => call("deleteSave", args),
  getJourney: (args: object) => call("getJourney", args),
  advance: (args: object) => call("advance", args),
  getEarlierTurns: (args: object) => call("getEarlierTurns", args),
  getChronicleTurns: (args: object) => call("getChronicleTurns", args),
  searchChronicle: (args: object) => call("searchChronicle", args),
  getTurnStill: (args: object) => call("getTurnStill", args),
  saveGame: (args: object) => call("saveGame", args),
  forkJourney: (args: object) => call("forkJourney", args),
  deleteJourney: (args: object) => call("deleteJourney", args),
  receptionTurn: (args: object) => call("receptionTurn", args),
  startJourney: (args: object) => call("startJourney", args),
  openChat: (args: object) => call("openChat", args),
  chatTurn: (args: object) => call("chatTurn", args),
  chatSupplement: (args: object) => call("chatSupplement", args),
  refreshOptions: (args: object) => call("refreshOptions", args),
  chatPortrait: (args: object) => call("chatPortrait", args),
  generateStill: (args: object) => call("generateStill", args),
  getAlbum: (args: object) => call("getAlbum", args),
  deleteAlbumImage: (args: object) => call("deleteAlbumImage", args),
};

export type ApiResponse<T, K extends keyof T> = Awaited<ReturnType<T[K]>>;
export type ApiRequest<T, K extends keyof T> = Parameters<T[K]>[0];
