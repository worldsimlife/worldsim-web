import fs from 'node:fs';
import path from 'node:path';

// World-pack loading. A pack directory holds pack.json (author-layer
// config: reception / chat / engineLaws / aliases / ...), seed.json
// (compiled archive bundle only: setting, characters, regions,
// interlocks, conflicts — server-side only), theme.json (design tokens
// + ui copy) and optional assets/. Each fact lives in exactly one file;
// loadSeed assembles the in-memory seed the engine consumes
// (archive sections + .pack from pack.json + .pack.theme from
// theme.json), so editing pack.json/theme.json takes effect without
// re-running the importer.

const PACK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isValidPackId(id) {
  return typeof id === 'string' && PACK_ID.test(id) && !id.includes('..');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// options.language: deployment-wide output-language override
// (WORLDSIM_LANGUAGE). It wins over the pack's declared language and
// is applied onto the assembled seed's pack section only — pack files
// on disk are never rewritten.
export function createPackStore(packsDir, options = {}) {
  const languageOverride =
    typeof options.language === 'string' && options.language.trim()
      ? options.language.trim()
      : null;
  const seedCache = new Map();

  function packDir(id) {
    if (!isValidPackId(id)) return null;
    const dir = path.resolve(packsDir, id);
    if (!dir.startsWith(path.resolve(packsDir) + path.sep)) return null;
    return dir;
  }

  function listPacks() {
    let entries = [];
    try {
      entries = fs.readdirSync(packsDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const packs = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isValidPackId(entry.name)) continue;
      const manifestFile = path.join(packsDir, entry.name, 'pack.json');
      if (!fs.existsSync(manifestFile)) continue;
      try {
        packs.push(publicManifest(entry.name, readJson(manifestFile)));
      } catch {
        // Skip malformed packs rather than failing the whole list.
      }
    }
    return packs.sort((a, b) => a.id.localeCompare(b.id));
  }

  // Assemble the runtime seed: archive sections from seed.json, the
  // author layer (.pack) from pack.json, and .pack.theme from the
  // theme.json body (replacing pack.json's { file, name, periods }
  // reference stub). Legacy pack directories whose seed.json still
  // carries a copied .pack section keep working: the pack.json /
  // theme.json bodies win, and the seed copy is only a fallback for
  // whichever body is missing. A missing or malformed pack.json does
  // not change loadSeed's contract (hasPack still gates discovery).
  function loadSeed(id) {
    if (seedCache.has(id)) return seedCache.get(id);
    const dir = packDir(id);
    if (!dir) return null;
    const file = path.join(dir, 'seed.json');
    if (!fs.existsSync(file)) return null;
    const archive = readJson(file);
    const legacyPack =
      archive?.pack && typeof archive.pack === 'object' ? archive.pack : null;
    let manifest = null;
    const manifestFile = path.join(dir, 'pack.json');
    if (fs.existsSync(manifestFile)) {
      try {
        const parsed = readJson(manifestFile);
        if (parsed && typeof parsed === 'object') manifest = parsed;
      } catch { /* malformed manifest: fall back to the legacy copy */ }
    }
    const theme = loadTheme(id);
    const base = manifest ?? legacyPack;
    let seed = archive;
    if (base || theme || languageOverride) {
      const pack = { ...(base ?? {}) };
      if (languageOverride) pack.language = languageOverride;
      // Theme body first, then a legacy seed copy, then whatever
      // reference stub the base itself carries.
      if (theme) pack.theme = theme;
      else if (legacyPack?.theme !== undefined && base !== legacyPack) {
        pack.theme = legacyPack.theme;
      }
      seed = { ...archive, pack };
    }
    seedCache.set(id, seed);
    return seed;
  }

  function hasPack(id) {
    const dir = packDir(id);
    return !!dir && fs.existsSync(path.join(dir, 'pack.json'));
  }

  // Read-only static file from a pack, restricted to theme/manifest/assets.
  // seed.json and engine archives must never be served.
  function resolvePublicFile(id, relPath) {
    const dir = packDir(id);
    if (!dir) return null;
    const rel = relPath.replace(/^\/+/, '');
    const allowed =
      rel === 'theme.json' ||
      rel === 'pack.json' ||
      (rel.startsWith('assets/') && !rel.includes('..'));
    if (!allowed) return null;
    if (rel.split('/').some((seg) => seg === '_engine' || seg.startsWith('.'))) return null;
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) return null;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
    return file;
  }

  const themeCache = new Map();
  function loadTheme(id) {
    if (themeCache.has(id)) return themeCache.get(id);
    const dir = packDir(id);
    let theme = null;
    if (dir) {
      const file = path.join(dir, 'theme.json');
      if (fs.existsSync(file)) {
        try { theme = readJson(file); } catch { theme = null; }
      }
    }
    themeCache.set(id, theme);
    return theme;
  }

  // Pack asset bytes for server-side use (reference images for still
  // generation). Same allowlist as the public route: assets/ only.
  const ASSET_MIME = {
    '.webp': 'image/webp', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  };
  function loadPackAsset(id, asset) {
    if (typeof asset !== 'string' || !asset || asset.includes('..')) return null;
    const file = resolvePublicFile(id, `assets/${asset.replace(/^\/+/, '')}`);
    if (!file) return null;
    const mime = ASSET_MIME[path.extname(file).toLowerCase()];
    if (!mime) return null;
    return { mime, data: fs.readFileSync(file) };
  }

  return { listPacks, loadSeed, loadTheme, hasPack, resolvePublicFile, packDir, loadPackAsset };
}

// Only manifest fields the client needs; never filesystem paths, never seed data.
function publicManifest(dirName, manifest) {
  const m = manifest && typeof manifest === 'object' ? manifest : {};
  const reception = m.reception ?? null;
  return {
    id: typeof m.id === 'string' && m.id ? m.id : dirName,
    name: m.name ?? dirName,
    description: m.description ?? m.tagline ?? null,
    tagline: m.tagline ?? null,
    upstream: m.upstream ?? null,
    reception:
      typeof reception === 'string'
        ? { character: reception }
        : reception && typeof reception === 'object'
          ? {
              character: reception.character ?? reception.name ?? null,
              greeting: reception.greeting ?? reception.opening ?? reception.line ?? null,
              scene: reception.scene ?? reception.location ?? reception.initialScene ?? null,
            }
          : null,
    language: typeof m.language === 'string' ? m.language : null,
    themeUrl: `/packs/${dirName}/theme.json`,
  };
}

/** Opening line for a fresh journey, from the assembled seed's
 *  pack.reception (pack.json author layer) if present. */
export function openingFromSeed(seed) {
  const reception = seed?.pack?.reception;
  if (!reception) return null;
  if (typeof reception === 'string') return { character: reception, greeting: null };
  if (typeof reception === 'object') {
    return {
      character: reception.character ?? reception.name ?? null,
      greeting: reception.greeting ?? reception.opening ?? reception.line ?? null,
      scene: reception.scene ?? reception.location ?? reception.initialScene ?? null,
    };
  }
  return null;
}
