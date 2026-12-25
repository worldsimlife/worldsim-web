// Deployment adapter (not synced to the Muse space, which provides its
// own): in the standalone deployment, pack assets are served read-only by
// the server from packs/<id>/assets/. Config names the file; this maps it
// to a URL. A pack with no assets simply never calls this.
export function packAssetUrl(packId: string, file: string | null | undefined): string | null {
  if (!file) return null;
  return `/packs/${packId}/assets/${file}`;
}
