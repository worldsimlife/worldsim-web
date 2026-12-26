// Pack loading: seed.json holds archive sections only; pack.json is the
// author-layer source and theme.json the theme source. loadSeed
// assembles the runtime seed (.pack from pack.json, .pack.theme from
// theme.json) and stays compatible with legacy pack directories whose
// seed.json still carries a copied .pack section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPackStore } from '../src/packs.js';
import { canonicalIdentity } from '../src/ui-actions.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function fixturePack(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'worldsim-packs-test-'));
  const dir = path.join(root, 'mini');
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, obj] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name),
      typeof obj === 'string' ? obj : JSON.stringify(obj));
  }
  return { root, store: createPackStore(root) };
}

const archive = {
  settingPublic: '公开设定',
  characters: [{ name: 'Host', publicArchive: 'P', engineArchive: 'E' }],
  regions: [],
  interlocks: [],
  conflicts: [],
};
const manifest = {
  id: 'mini',
  name: '小世界',
  reception: { character: 'Host', initialTime: '08:00' },
  chat: { exclude: [] },
  engineLaws: 'LAWS-FROM-PACK-JSON',
  theme: { file: 'theme.json', name: 'mini', periods: ['day'] },
};
const themeBody = { name: 'mini', ui: { chat: { accent: '#123456' } } };

test('loadSeed assembles .pack from pack.json and .pack.theme from theme.json', () => {
  const { store } = fixturePack({
    'seed.json': archive, 'pack.json': manifest, 'theme.json': themeBody,
  });
  const seed = store.loadSeed('mini');
  assert.equal(seed.settingPublic, '公开设定');
  assert.equal(seed.characters[0].name, 'Host');
  assert.equal(seed.pack.id, 'mini');
  assert.equal(seed.pack.reception.character, 'Host');
  assert.equal(seed.pack.engineLaws, 'LAWS-FROM-PACK-JSON');
  // Theme body replaces the { file, name, periods } reference stub.
  assert.deepEqual(seed.pack.theme, themeBody);
});

test('loadSeed: pack.json/theme.json bodies win over a legacy seed .pack copy', () => {
  const legacy = {
    ...archive,
    pack: {
      id: 'mini',
      reception: { character: 'StaleHost' },
      engineLaws: 'STALE-LAWS',
      theme: { name: 'mini', ui: { stale: true } },
    },
  };
  const { store } = fixturePack({
    'seed.json': legacy, 'pack.json': manifest, 'theme.json': themeBody,
  });
  const seed = store.loadSeed('mini');
  assert.equal(seed.pack.reception.character, 'Host');
  assert.equal(seed.pack.engineLaws, 'LAWS-FROM-PACK-JSON');
  assert.deepEqual(seed.pack.theme, themeBody);
});

test('loadSeed: legacy seed copy is the fallback when bodies are missing', () => {
  const legacy = {
    ...archive,
    pack: {
      id: 'mini',
      reception: { character: 'LegacyHost' },
      theme: { name: 'mini', ui: { legacy: true } },
    },
  };
  // No pack.json, no theme.json: the seed copy carries the pack.
  const bare = fixturePack({ 'seed.json': legacy });
  const seed = bare.store.loadSeed('mini');
  assert.equal(seed.pack.reception.character, 'LegacyHost');
  assert.deepEqual(seed.pack.theme, { name: 'mini', ui: { legacy: true } });
  assert.equal(bare.store.hasPack('mini'), false);

  // theme.json present but pack.json missing: theme body wins, the
  // rest still comes from the legacy copy.
  const themed = fixturePack({ 'seed.json': legacy, 'theme.json': themeBody });
  const seed2 = themed.store.loadSeed('mini');
  assert.equal(seed2.pack.reception.character, 'LegacyHost');
  assert.deepEqual(seed2.pack.theme, themeBody);
});

test('loadSeed: missing theme.json falls back to legacy theme, else keeps the reference stub', () => {
  const legacy = { ...archive, pack: { id: 'mini', theme: { name: 'mini', ui: { legacy: true } } } };
  const withLegacy = fixturePack({ 'seed.json': legacy, 'pack.json': manifest });
  assert.deepEqual(withLegacy.store.loadSeed('mini').pack.theme,
    { name: 'mini', ui: { legacy: true } });

  const noLegacy = fixturePack({ 'seed.json': archive, 'pack.json': manifest });
  assert.deepEqual(noLegacy.store.loadSeed('mini').pack.theme, manifest.theme);
});

test('loadSeed: no seed.json is null; malformed pack.json falls back to legacy copy', () => {
  const empty = fixturePack({ 'pack.json': manifest });
  assert.equal(empty.store.loadSeed('mini'), null);
  assert.equal(empty.store.hasPack('mini'), true);

  const legacy = { ...archive, pack: { id: 'mini', reception: { character: 'LegacyHost' } } };
  const broken = fixturePack({ 'seed.json': legacy, 'pack.json': '{not json' });
  assert.equal(broken.store.loadSeed('mini').pack.reception.character, 'LegacyHost');
});

test('real packs: seed.json files carry no .pack copy; assembly is complete', () => {
  for (const id of ['westworld', 'malena']) {
    const raw = JSON.parse(fs.readFileSync(
      path.join(repoRoot, 'packs', id, 'seed.json'), 'utf8'));
    assert.ok(!('pack' in raw), `${id} seed.json must not carry a pack section`);
    assert.ok(raw.characters.length > 0 && raw.regions.length > 0);
  }
  const store = createPackStore(path.join(repoRoot, 'packs'));
  const west = store.loadSeed('westworld');
  assert.equal(west.pack.reception.character, 'Angela');
  assert.equal(west.pack.reception.initialTime, '07:30');
  assert.ok(west.pack.chat && west.pack.engineLaws && west.pack.playerCharacter);
  // The drifted seed copy is gone: theme fields only theme.json has
  // must now reach the assembled seed.
  assert.ok(west.pack.theme.ui.chat, 'theme.ui.chat assembled');
  assert.ok(west.pack.theme.ui.reception.scenePhase, 'theme.ui.reception.scenePhase assembled');
  assert.ok(west.pack.theme.ui.reception.sceneLabel, 'theme.ui.reception.sceneLabel assembled');
  assert.ok(Array.isArray(west.pack.theme.ui.sceneVisuals));

  const malena = store.loadSeed('malena');
  assert.equal(malena.pack.reception.character, 'Malèna');
  assert.ok(malena.pack.chat && malena.pack.engineLaws);
  assert.ok(malena.pack.theme.ui, 'malena theme assembled');
});

test('identity aliases: one canonical id, retired alias resolves through pack config', () => {
  const store = createPackStore(path.join(repoRoot, 'packs'));
  const reception = store.loadSeed('westworld').pack.reception;
  assert.equal(reception.identityLabels.bounty, '赏金猎人');
  assert.ok(!('bounty-hunter' in reception.identityLabels),
    'bounty-hunter is not a label id any more');
  assert.ok(reception.identityTemplates.bounty, 'bounty is the template key');
  assert.equal(canonicalIdentity('bounty-hunter', reception.identityAliases), 'bounty');
  assert.equal(canonicalIdentity('bounty', reception.identityAliases), 'bounty');
  assert.equal(canonicalIdentity('gunslinger', reception.identityAliases), 'gunslinger');
  assert.equal(canonicalIdentity(null, reception.identityAliases), null);
  assert.equal(canonicalIdentity('bounty-hunter', null), 'bounty-hunter');
  // No duplicate label values remain in either pack.
  for (const id of ['westworld', 'malena']) {
    const labels = store.loadSeed(id).pack.reception.identityLabels ?? {};
    const values = Object.values(labels);
    assert.equal(new Set(values).size, values.length, `${id} identityLabels values unique`);
  }
});

test('language: pack declaration rides the seed; deployment override wins', () => {
  const { root } = fixturePack({
    'seed.json': archive,
    'pack.json': { ...manifest, language: 'en' },
    'theme.json': themeBody,
  });
  assert.equal(createPackStore(root).loadSeed('mini').pack.language, 'en');
  assert.equal(
    createPackStore(root, { language: 'ja' }).loadSeed('mini').pack.language,
    'ja',
  );
  const listed = createPackStore(root).listPacks();
  assert.equal(listed[0].language, 'en');
});
