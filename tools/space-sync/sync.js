#!/usr/bin/env node
// space-sync: package the repo's shared layers (engine + web + pack seed/theme)
// into a bundle that a Muse space builder can apply as file replacements.
// The repo is the single source of truth; the space is a deployment target.
// Usage: node tools/space-sync/sync.js [--pack westworld] [--out tools/space-sync/out]
import { cpSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const pack = opt('--pack', 'westworld');
const out = join(root, opt('--out', 'tools/space-sync/out'));

let commit = 'uncommitted';
try { commit = execSync('git rev-parse HEAD', { cwd: root }).toString().trim(); } catch {}

mkdirSync(out, { recursive: true });
const copied = [];
const copy = (from, to) => {
  const src = join(root, from);
  if (!existsSync(src)) { console.warn(`skip missing ${from}`); return; }
  cpSync(src, join(out, to), { recursive: true });
  copied.push(from);
};

copy('packages/engine', 'engine');
// The shared React interface source (App/Reception/Chronicle/pack-ui/
// theme.css). Deployment adapters (api.ts, main.tsx, pack-assets.ts,
// shims/) are NOT synced: the space provides its own typed-action client,
// SDK root, and asset mapping (pack asset files -> imported images).
for (const f of ['App.tsx', 'Reception.tsx', 'Chronicle.tsx', 'Chat.tsx', 'FullscreenImage.tsx', 'pack-ui.ts', 'i18n.ts', 'theme.css', 'zoom.ts', 'ui-state.ts', 'globals.d.ts']) {
  copy(`packages/web/src/${f}`, `web/src/${f}`);
}
copy(`packs/${pack}/assets`, `packs/${pack}/assets`);
copy(`packs/${pack}/seed.json`, `packs/${pack}/seed.json`);
copy(`packs/${pack}/pack.json`, `packs/${pack}/pack.json`);
copy(`packs/${pack}/theme.json`, `packs/${pack}/theme.json`);

const manifest = {
  repo: 'worldsim-web',
  commit,
  pack,
  generatedAt: new Date().toISOString(),
  files: copied,
  note: 'Apply as file replacements in the target space; record this commit in the space so version lag is visible. Muse-specific adapters (model call, database, asset paths) stay space-side and are not in this bundle.',
};
writeFileSync(join(out, 'sync-manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`space-sync bundle written to ${out} (commit ${commit.slice(0, 8)}, pack ${pack})`);
