import fs from 'node:fs';
import path from 'node:path';

// World-pack loading. A pack directory holds pack.json (manifest),
// seed.json (compiled seed: public + engine layers — server-side only),
// theme.json (design tokens) and optional assets/.

const PACK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function isValidPackId(id) {
  return typeof id === 'string' && PACK_ID.test(id) && !id.includes('..');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function createPackStore(packsDir) {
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

  function loadSeed(id) {
    if (seedCache.has(id)) return seedCache.get(id);
    const dir = packDir(id);
    if (!dir) return null;
    const file = path.join(dir, 'seed.json');
    if (!fs.existsSync(file)) return null;
    const seed = readJson(file);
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

  return { listPacks, loadSeed, loadTheme, hasPack, resolvePublicFile, packDir };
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
    themeUrl: `/packs/${dirName}/theme.json`,
  };
}

/** Opening line for a fresh journey, from seed.pack.reception if present. */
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
