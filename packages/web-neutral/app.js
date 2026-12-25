// worldsim-web 前端：纯静态、无构建，只依赖 server 的 API 契约。
// 门槛首页 -> 接待/主舞台 -> 编年史 / 关系 / 旅程。
// 主题由 pack theme.json 设计令牌驱动，随场景与时段切换。

const $ = (sel) => document.querySelector(sel);

const store = {
  get journeyId() { return localStorage.getItem('worldsim.journeyId'); },
  set journeyId(v) { v ? localStorage.setItem('worldsim.journeyId', v) : localStorage.removeItem('worldsim.journeyId'); },
  get pending() {
    try { return JSON.parse(localStorage.getItem('worldsim.pending') ?? 'null'); } catch { return null; }
  },
  set pending(v) { v ? localStorage.setItem('worldsim.pending', JSON.stringify(v)) : localStorage.removeItem('worldsim.pending'); },
};

const state = {
  packs: [],
  pack: null,
  theme: null,
  journey: null, // last journeyView from server
  visible: null,
  turns: [],
  options: [],
  busy: false,
  selectedCharacter: null,
  chronicle: null,
};

const FALLBACK_OPTIONS = ['环顾四周', '与在场的人交谈', '继续前行'];

// ---------- small helpers ----------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function pick(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null && obj[key] !== '') return obj[key];
  }
  return undefined;
}

function asList(value) {
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== undefined && v !== '');
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function listText(value) {
  return asList(value)
    .map((item) => (typeof item === 'string' ? item : pick(item, ['name', 'text', 'label']) ?? ''))
    .filter(Boolean);
}

async function api(method, route, body) {
  const res = await fetch(route, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const message = data?.error?.message ?? `请求失败（${res.status}）`;
    const err = new Error(message);
    err.status = res.status;
    err.code = data?.error?.code;
    throw err;
  }
  return data;
}

function showError(sel, message) {
  const node = $(sel);
  if (!node) return;
  node.textContent = message ?? '';
  node.hidden = !message;
}

// ---------- theme ----------

// Resolve which theme period applies: reception scene first, then the
// pack's scenePeriods mapping, then timeOfDay (keyword or HH:MM via
// hourPeriods). Falls back to built-in period names.
function resolvePeriod(visible) {
  const theme = state.theme;
  const phase = visible?.phase;
  const location = visible?.location;
  if (phase === 'reception') return 'reception';
  const scenePeriod = theme?.scenePeriods?.[location];
  if (scenePeriod) return scenePeriod;

  const tod = String(visible?.timeOfDay ?? '').trim();
  const hourMatch = tod.match(/^(\d{1,2}):(\d{2})/);
  if (hourMatch && Array.isArray(theme?.hourPeriods)) {
    const minutes = Number(hourMatch[1]) * 60 + Number(hourMatch[2]);
    for (const range of theme.hourPeriods) {
      const [fh, fm] = String(range.from).split(':').map(Number);
      const [th, tm] = String(range.to).split(':').map(Number);
      const from = fh * 60 + (fm || 0);
      const to = th * 60 + (tm || 0);
      const inside = from <= to ? minutes >= from && minutes <= to : minutes >= from || minutes <= to;
      if (inside) return range.period;
    }
  }
  if (hourMatch) {
    const h = Number(hourMatch[1]);
    if (h >= 5 && h < 17) return 'day';
    if (h >= 17 && h < 20) return 'dusk';
    return 'night';
  }
  const lower = tod.toLowerCase();
  if (/reception|welcome|接待|大厅/.test(lower)) return 'reception';
  if (/morning|dawn|清晨|早晨|上午|day|白天|正午|afternoon|下午/.test(lower)) return 'day';
  if (/dusk|evening|sunset|黄昏|傍晚/.test(lower)) return 'dusk';
  if (/night|midnight|夜晚|深夜|夜里/.test(lower)) return 'night';
  return phase === 'reception' ? 'reception' : 'day';
}

function applyTheme(visible) {
  const period = resolvePeriod(visible);
  document.documentElement.dataset.period = period;
  const theme = state.theme;
  if (!theme) return;
  const root = document.documentElement.style;
  if (theme.fonts?.serif) root.setProperty('--font-serif', theme.fonts.serif);
  if (theme.fonts?.sans) root.setProperty('--font-sans', theme.fonts.sans);
  if (theme.radius?.md) root.setProperty('--radius', theme.radius.md);
  // Period tokens: theme.periods[period].cssVariables (westworld shape),
  // with a generic fallback for flat token maps.
  const periodTokens =
    theme.periods?.[period]?.cssVariables ??
    theme.periods?.[period] ??
    theme.times?.[period] ??
    theme.tokens ??
    theme.colors ??
    null;
  if (periodTokens && typeof periodTokens === 'object') {
    const aliases = {
      background: '--bg', bg: '--bg', surface: '--surface',
      surfaceMuted: '--surface-muted', 'surface-muted': '--surface-muted',
      text: '--text', foreground: '--text', muted: '--muted',
      border: '--border', accent: '--accent', primary: '--accent',
      onAccent: '--on-accent', 'on-accent': '--on-accent', shadow: '--shadow',
    };
    for (const [key, value] of Object.entries(periodTokens)) {
      if (typeof value !== 'string') continue;
      if (key.startsWith('--')) root.setProperty(key, value);
      else if (aliases[key]) root.setProperty(aliases[key], value);
    }
  }
}

async function loadTheme(pack) {
  state.theme = null;
  if (!pack) return;
  try {
    const res = await fetch(pack.themeUrl ?? `/packs/${pack.id}/theme.json`);
    if (res.ok) state.theme = await res.json();
  } catch { /* built-in period defaults apply */ }
}

// ---------- threshold ----------

function renderThreshold() {
  const pack = state.pack;
  const reception = pack?.reception;
  const character = reception?.character;
  document.title = pack?.name ?? '西部世界';
  $('#threshold-title').textContent = pack?.name ?? '西部世界';
  $('#threshold-presence').textContent = character ? `${character} 在等你` : '';
  $('#threshold-line').textContent =
    reception?.greeting ??
    pack?.tagline ??
    pack?.description ??
    '门后是一个为你运转的世界。走进去，看看你会成为什么样的人。';
  const enterBtn = $('#enter-btn');
  const hasJourney = Boolean(store.journeyId);
  enterBtn.textContent = hasJourney ? '继续旅程' : '推门而入';
  $('#new-journey-btn').hidden = !hasJourney;
  $('#player-name').hidden = hasJourney;
  const select = $('#pack-select');
  select.hidden = state.packs.length <= 1 || hasJourney;
  if (!select.hidden && !select.options.length) {
    for (const p of state.packs) {
      const opt = el('option', null, p.name);
      opt.value = p.id;
      select.append(opt);
    }
    select.value = pack?.id ?? '';
  }
  applyTheme({ phase: 'reception' });
}

async function enterJourney({ fresh = false } = {}) {
  showError('#threshold-error', null);
  const btn = $('#enter-btn');
  btn.disabled = true;
  try {
    if (!fresh && store.journeyId) {
      const journey = await api('GET', `/api/journeys/${store.journeyId}`);
      await adoptJourney(journey);
      return;
    }
    const packId = $('#pack-select').value || state.pack?.id || state.packs[0]?.id;
    if (!packId) throw new Error('没有可用的世界包');
    const playerName = $('#player-name').value.trim() || undefined;
    const journey = await api('POST', '/api/journeys', { packId, playerName });
    store.journeyId = journey.id;
    store.pending = null;
    await adoptJourney(journey);
  } catch (err) {
    if (err.status === 404 && store.journeyId) {
      // Saved journey no longer exists server-side; start over cleanly.
      store.journeyId = null;
      store.pending = null;
      renderThreshold();
      showError('#threshold-error', '之前的旅程已不在了，可以重新开始。');
    } else {
      showError('#threshold-error', err.message);
    }
  } finally {
    btn.disabled = false;
  }
}

// ---------- journey / stage ----------

async function adoptJourney(journey) {
  state.journey = journey;
  state.visible = journey.visibleState ?? journey.state ?? {};
  state.turns = journey.turns ?? [];
  state.chronicle = null;
  const pack = state.packs.find((p) => p.id === journey.packId) ?? state.pack;
  if (pack && pack.id !== state.pack?.id) {
    state.pack = pack;
    await loadTheme(pack);
  }
  state.options = currentOptions();
  $('#view-threshold').hidden = true;
  $('#app').hidden = false;
  switchView('stage');
  renderStage();
  checkPending(journey.pending);
}

function currentOptions() {
  const fromVisible = asList(state.visible?.options);
  if (fromVisible.length) return fromVisible.slice(0, 3);
  const last = state.turns[state.turns.length - 1];
  if (last?.options?.length) return last.options.slice(0, 3);
  return [...FALLBACK_OPTIONS];
}

function ensureThreeOptions(options) {
  const out = [...new Set(asList(options))].slice(0, 3);
  for (const fallback of FALLBACK_OPTIONS) {
    if (out.length >= 3) break;
    if (!out.includes(fallback)) out.push(fallback);
  }
  return out;
}

function timeLabel(visible) {
  const day = visible?.day;
  const tod = visible?.timeOfDay;
  const parts = [];
  if (day != null) parts.push(`第 ${day} 天`);
  if (tod) parts.push(String(tod));
  return parts.join(' · ');
}

function renderHeader() {
  const v = state.visible ?? {};
  $('#scene-title').textContent = v.sceneTitle || v.location || state.pack?.name || '';
  const meta = [timeLabel(v), v.location && v.location !== v.sceneTitle ? v.location : null]
    .filter(Boolean)
    .join(' · ');
  $('#scene-meta').textContent = meta;
  document.title = v.sceneTitle || state.pack?.name || '西部世界';
}

function renderPresent() {
  const row = $('#present-row');
  row.replaceChildren();
  const present = asList(state.visible?.present);
  for (const name of present) row.append(el('span', 'present-chip', name));
  row.hidden = present.length === 0;
}

function narrationParagraphs(text) {
  return String(text ?? '')
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

const STAGE_WINDOW = 8; // long journeys: stage shows recent turns, chronicle holds all

function renderNarration() {
  const box = $('#narration');
  box.replaceChildren();
  const turns = state.turns;
  if (!turns.length) {
    const opening = state.journey?.opening;
    const character = opening?.character ?? state.pack?.reception?.character;
    const greeting =
      opening?.greeting ??
      state.visible?.lastNarration ??
      (character
        ? `大厅里很安静。${character} 站在光里，正看着你走进来。`
        : '你站在一扇门前，门后的世界正在运转。');
    for (const p of narrationParagraphs(greeting)) box.append(el('p', null, p));
    return;
  }
  const windowed = turns.slice(-STAGE_WINDOW);
  if (turns.length > windowed.length) {
    box.append(el('p', 'window-note', '更早的幕次在编年史里。'));
  }
  windowed.forEach((turn, i) => {
    const isLast = i === windowed.length - 1;
    if (turn.action) box.append(el('p', 'turn-action', turn.action));
    for (const p of narrationParagraphs(turn.narration)) {
      box.append(el('p', isLast ? null : 'turn-earlier', p));
    }
  });
}

function renderOptions() {
  const box = $('#options');
  box.replaceChildren();
  for (const option of ensureThreeOptions(state.options)) {
    const btn = el('button', 'option-btn', option);
    btn.type = 'button';
    btn.disabled = state.busy;
    btn.addEventListener('click', () => act(option));
    box.append(btn);
  }
}

function renderStage() {
  applyTheme(state.visible);
  renderHeader();
  renderPresent();
  renderNarration();
  renderOptions();
  $('#busy-line').hidden = !state.busy;
  $('#free-submit').disabled = state.busy;
  $('#free-input').disabled = state.busy;
}

function checkPending(serverPending) {
  const banner = $('#pending-banner');
  const pending = serverPending ?? store.pending;
  if (!pending) {
    banner.hidden = true;
    return;
  }
  // If the turn already landed (present in turns), it is not pending anymore.
  if (state.turns.some((t) => t.clientTurnId === pending.clientTurnId)) {
    store.pending = null;
    banner.hidden = true;
    return;
  }
  store.pending = { clientTurnId: pending.clientTurnId, action: pending.action };
  $('#pending-text').textContent =
    `上一幕没有走完：「${pending.action}」。可以原样重试，不会重复落账。`;
  banner.hidden = false;
}

async function act(action, clientTurnId) {
  const text = String(action ?? '').trim();
  if (!text || state.busy || !state.journey) return;
  const turnId = clientTurnId ?? crypto.randomUUID?.() ?? `turn-${Date.now()}-${Math.random()}`;
  state.busy = true;
  showError('#stage-error', null);
  $('#pending-banner').hidden = true;
  store.pending = { clientTurnId: turnId, action: text };
  renderStage();
  try {
    const result = await api('POST', `/api/journeys/${state.journey.id}/act`, {
      action: text,
      clientTurnId: turnId,
    });
    store.pending = null;
    state.visible = result.visibleState ?? result.state ?? state.visible;
    state.options = result.options?.length ? result.options : currentOptions();
    if (!state.turns.some((t) => t.clientTurnId === turnId)) {
      state.turns.push({
        turn: result.turn,
        clientTurnId: turnId,
        action: text,
        narration: result.narration,
        options: result.options,
        day: state.visible?.day,
        timeOfDay: state.visible?.timeOfDay,
        sceneTitle: state.visible?.sceneTitle,
        location: state.visible?.location,
      });
    }
    state.chronicle = null;
    $('#free-input').value = '';
  } catch (err) {
    showError('#stage-error', `这一幕没能推进：${err.message}`);
    checkPending({ clientTurnId: turnId, action: text });
  } finally {
    state.busy = false;
    renderStage();
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }
}

// ---------- chronicle ----------

async function renderChronicle() {
  const box = $('#chronicle-body');
  box.replaceChildren(el('p', 'empty-note', '正在翻开编年史…'));
  try {
    if (!state.chronicle) {
      state.chronicle = await api('GET', `/api/journeys/${state.journey.id}/chronicle`);
    }
  } catch (err) {
    box.replaceChildren(el('p', 'error-line', err.message));
    return;
  }
  const chapters = state.chronicle.chapters ?? [];
  box.replaceChildren();
  if (!chapters.length) {
    box.append(el('p', 'empty-note', '还没有幕次。故事从你的第一个行动开始。'));
    return;
  }
  chapters.forEach((chapter, index) => {
    const details = el('details', 'chapter');
    if (index === chapters.length - 1) details.open = true;
    const summary = el('summary');
    summary.append(document.createTextNode(`第 ${chapter.day} 天`));
    summary.append(el('span', 'chapter-count', `${chapter.turns.length} 幕`));
    details.append(summary);
    const body = el('div', 'chapter-body');
    details.append(body);
    // Lazy-render chapter bodies so a journey of hundreds of turns stays light.
    const fill = () => {
      if (body.childElementCount) return;
      for (const turn of chapter.turns) {
        const meta = [turn.sceneTitle, turn.location, turn.timeOfDay].filter(Boolean).join(' · ');
        if (meta) body.append(el('p', 'turn-meta', meta));
        if (turn.action) body.append(el('p', 'turn-action', turn.action));
        for (const p of narrationParagraphs(turn.narration)) body.append(el('p', null, p));
      }
    };
    if (details.open) fill();
    details.addEventListener('toggle', () => { if (details.open) fill(); });
    box.append(details);
  });
}

// ---------- relations ----------

function characterEntries() {
  const chars = state.visible?.characters;
  if (Array.isArray(chars)) {
    return chars.filter((c) => c?.name).map((c) => [c.name, c]);
  }
  if (chars && typeof chars === 'object') {
    return Object.entries(chars).map(([name, c]) => [name, { name, ...(c ?? {}) }]);
  }
  return [];
}

function hasMet(name, c) {
  if (c.present) return true;
  if (asList(state.visible?.present).includes(name)) return true;
  if ((c.lastSeenTurn ?? 0) > 0) return true;
  if (c.affinity) return true;
  if (pick(c, ['note', 'impression', 'dilemma', 'condition'])) return true;
  const inPromises = asList(state.visible?.promises).some(
    (p) => p && typeof p === 'object' && (p.from === name || p.to === name),
  );
  const inMemories = asList(state.visible?.memories).some(
    (m) => m && typeof m === 'object' && asList(m.characters).includes(name),
  );
  return inPromises || inMemories;
}

function renderRelations() {
  const list = $('#relations-list');
  const detail = $('#relation-detail');
  list.replaceChildren();
  const entries = characterEntries();
  if (!entries.length) {
    detail.replaceChildren(el('p', 'empty-note', '还没有遇见任何人。'));
    return;
  }
  const present = asList(state.visible?.present);
  const sortKey = ([name, c]) => [
    present.includes(name) || c.present ? 0 : 1,
    -(c.affinity ?? 0),
    name,
  ];
  const sorted = [...entries].sort((a, b) => {
    const ka = sortKey(a); const kb = sortKey(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || String(ka[2]).localeCompare(String(kb[2]));
  });
  const met = sorted.filter(([name, c]) => hasMet(name, c));
  const unmet = sorted.filter(([name, c]) => !hasMet(name, c));
  const shown = met.length ? met : sorted;

  if (!state.selectedCharacter || !entries.some(([n]) => n === state.selectedCharacter)) {
    state.selectedCharacter = shown[0][0];
  }

  const makeItem = ([name, c]) => {
    const btn = el('button', 'relation-item');
    btn.type = 'button';
    if (name === state.selectedCharacter) btn.classList.add('is-active');
    const nameLine = el('span', 'relation-name');
    if (present.includes(name) || c.present) nameLine.append(el('span', 'present-dot'));
    nameLine.append(document.createTextNode(name));
    btn.append(nameLine);
    const sub = [pick(c, ['identity', 'role']), c.tier ? `${c.tier}` : null]
      .filter(Boolean).join(' · ');
    if (sub) btn.append(el('span', 'relation-sub', sub));
    btn.addEventListener('click', () => {
      state.selectedCharacter = name;
      renderRelations();
    });
    return btn;
  };

  for (const entry of shown) list.append(makeItem(entry));
  if (met.length && unmet.length) {
    const details = el('details', 'relations-unmet');
    details.append(el('summary', null, `尚未相遇（${unmet.length}）`));
    const inner = el('div', 'relations-list');
    for (const entry of unmet) inner.append(makeItem(entry));
    details.append(inner);
    list.append(details);
  }

  const selected = entries.find(([n]) => n === state.selectedCharacter);
  if (selected) renderRelationDetail(detail, selected[0], selected[1]);
}

function detailCell(label, value) {
  const cell = el('div', 'detail-cell');
  cell.append(el('span', 'cell-label', label));
  cell.append(el('span', 'cell-value', value == null || value === '' ? '—' : String(value)));
  return cell;
}

function detailBlock(title, content) {
  if (content == null) return null;
  const block = el('div', 'detail-block');
  block.append(el('h3', null, title));
  if (Array.isArray(content)) {
    if (!content.length) return null;
    const ul = el('ul');
    for (const item of content) ul.append(el('li', null, item));
    block.append(ul);
  } else {
    if (!String(content).trim()) return null;
    block.append(el('p', null, String(content)));
  }
  return block;
}

function renderRelationDetail(detail, name, c) {
  detail.replaceChildren();
  detail.append(el('h2', null, name));
  const identity = pick(c, ['identity', 'role']);
  const present = asList(state.visible?.present).includes(name) || c.present;
  const identityLine = [identity, present ? '在场' : null].filter(Boolean).join(' · ');
  if (identityLine) detail.append(el('p', 'identity', identityLine));

  const grid = el('div', 'detail-grid');
  const attitude = pick(c, ['attitude', 'stance']);
  if (attitude) grid.append(detailCell('态度', attitude));
  if (c.affinity != null) grid.append(detailCell('好感', c.affinity));
  if (c.tier) grid.append(detailCell('档位', c.tier));
  if (c.deviation != null) grid.append(detailCell('偏离', c.deviation));
  if (c.pressure) grid.append(detailCell('压力', c.pressure));
  if (c.defense) grid.append(detailCell('防御', c.defense));
  if (grid.childElementCount) detail.append(grid);

  const blocks = [
    detailBlock('他眼中的你', pick(c, ['note', 'impression', 'impressionOfPlayer'])),
    detailBlock('他正面对的拉扯', pick(c, ['dilemma', 'tension', 'pull', 'conflict'])),
    detailBlock('状态', pick(c, ['condition', 'status'])),
  ];
  // 未了之事：与此人相关的未兑现承诺（已兑现的不下发、也不展示）
  let promises = asList(state.visible?.promises)
    .filter((p) => p && typeof p === 'object' && (p.from === name || p.to === name))
    .map((p) => {
      const who = p.from && p.to ? `${p.from} → ${p.to}：` : '';
      return `${who}${p.text ?? ''}`;
    })
    .filter((t) => t.trim());
  if (!promises.length) promises = listText(c.promises);
  blocks.push(detailBlock('未了之事', promises));
  const unfinished = listText(pick(c, ['unfinished', 'outstanding', 'openThreads']));
  blocks.push(detailBlock('未了', unfinished));
  // 共同记忆
  let memories = asList(state.visible?.memories)
    .filter((m) => m && typeof m === 'object' && asList(m.characters).includes(name))
    .map((m) => m.text ?? '')
    .filter(Boolean);
  if (!memories.length) memories = listText(c.memories);
  blocks.push(detailBlock('共同记忆', memories));
  blocks.push(detailBlock('着装', listText(c.outfit)));
  blocks.push(detailBlock('随身', listText(pick(c, ['items', 'inventory', 'carried']))));

  for (const block of blocks) if (block) detail.append(block);
  if (!blocks.some(Boolean) && !grid.childElementCount) {
    detail.append(el('p', 'empty-note', '你们还没有什么交集。'));
  }
}

// ---------- journey page ----------

function renderJourney() {
  const box = $('#journey-body');
  box.replaceChildren();
  const v = state.visible ?? {};
  const player = v.player ?? {};

  const card = el('section', 'journey-card');
  card.append(el('h2', null, player.name || '你'));
  const grid = el('div', 'detail-grid');
  grid.append(detailCell('所在', [v.sceneTitle, v.location].filter(Boolean).join(' · ') || '—'));
  grid.append(detailCell('循环', timeLabel(v) || '—'));
  if (v.turn != null) grid.append(detailCell('幕次', `第 ${v.turn} 幕`));
  if (player.identity) grid.append(detailCell('身份', player.identity));
  if (player.money != null) grid.append(detailCell('金钱', player.money));
  if (player.stamina != null) grid.append(detailCell('体力', player.stamina));
  if (player.reputation != null) grid.append(detailCell('声望', player.reputation));
  card.append(grid);
  const blocks = [
    detailBlock('装扮', listText(player.outfit)),
    detailBlock('随身', listText(player.inventory)),
  ];
  for (const block of blocks) if (block) card.append(block);
  box.append(card);

  const promises = asList(v.promises)
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const who = p.from && p.to ? `${p.from} → ${p.to}：` : '';
      return `${who}${p.text ?? ''}`;
    })
    .filter((t) => t.trim());
  const promiseCard = el('section', 'journey-card');
  promiseCard.append(el('h2', null, '答应过的事'));
  const promiseBlock = detailBlock('', promises);
  if (promiseBlock) {
    promiseBlock.querySelector('h3')?.remove();
    promiseCard.append(promiseBlock);
  } else {
    promiseCard.append(el('p', 'empty-note', '还没有答应过谁什么。'));
  }
  box.append(promiseCard);

  const sceneItems = asList(v.sceneItems)
    .filter((item) => item && typeof item === 'object' && item.status !== 'gone')
    .map((item) => {
      const where = item.holder
        ? `在 ${item.holder} 手里`
        : [item.location, item.spot].filter(Boolean).join(' · ');
      return where ? `${item.name}（${where}）` : item.name;
    })
    .filter(Boolean);
  const itemCard = el('section', 'journey-card');
  itemCard.append(el('h2', null, '留在场景里的东西'));
  const itemBlock = detailBlock('', sceneItems);
  if (itemBlock) {
    itemBlock.querySelector('h3')?.remove();
    itemCard.append(itemBlock);
  } else {
    itemCard.append(el('p', 'empty-note', '场景里没有留下什么。'));
  }
  box.append(itemCard);

  renderSaves();
}

async function renderSaves() {
  const list = $('#saves-list');
  list.replaceChildren();
  showError('#saves-error', null);
  try {
    const { saves } = await api('GET', `/api/journeys/${state.journey.id}/saves`);
    if (!saves.length) {
      list.append(el('li', 'empty-note', '还没有存档。'));
      return;
    }
    for (const save of saves) {
      const li = el('li');
      const label = save.name || `第 ${save.turn} 幕`;
      const when = save.createdAt ? new Date(save.createdAt).toLocaleString() : '';
      li.append(el('span', 'save-meta', `${label} · 第 ${save.turn} 幕${when ? ` · ${when}` : ''}`));
      const btn = el('button', null, '读档');
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        if (!confirm(`读档「${label}」？当前进度之后的幕次会被回滚。`)) return;
        try {
          const journey = await api('POST', `/api/journeys/${state.journey.id}/load`, { saveId: save.id });
          store.pending = null;
          await adoptJourney(journey);
        } catch (err) {
          showError('#saves-error', err.message);
        }
      });
      li.append(btn);
      list.append(li);
    }
  } catch (err) {
    showError('#saves-error', err.message);
  }
}

// ---------- navigation / boot ----------

function switchView(name) {
  for (const btn of document.querySelectorAll('.nav-btn')) {
    btn.classList.toggle('is-active', btn.dataset.view === name);
  }
  for (const view of ['stage', 'chronicle', 'relations', 'journey']) {
    $(`#view-${view}`).hidden = view !== name;
  }
  if (name === 'chronicle') renderChronicle();
  if (name === 'relations') renderRelations();
  if (name === 'journey') renderJourney();
  if (name === 'stage') renderStage();
}

async function boot() {
  try {
    const { packs } = await api('GET', '/api/packs');
    state.packs = packs;
    state.pack = packs[0] ?? null;
    await loadTheme(state.pack);
  } catch {
    state.packs = [];
  }
  renderThreshold();

  $('#enter-btn').addEventListener('click', () => enterJourney());
  $('#new-journey-btn').addEventListener('click', () => enterJourney({ fresh: true }));
  $('#pack-select').addEventListener('change', async (event) => {
    state.pack = state.packs.find((p) => p.id === event.target.value) ?? state.pack;
    await loadTheme(state.pack);
    renderThreshold();
  });
  for (const btn of document.querySelectorAll('.nav-btn')) {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  }
  $('#free-form').addEventListener('submit', (event) => {
    event.preventDefault();
    act($('#free-input').value);
  });
  $('#pending-retry').addEventListener('click', () => {
    const pending = store.pending;
    if (pending) act(pending.action, pending.clientTurnId);
  });
  $('#pending-dismiss').addEventListener('click', () => {
    $('#pending-banner').hidden = true;
  });
  $('#save-btn').addEventListener('click', async () => {
    showError('#saves-error', null);
    try {
      const name = $('#save-name').value.trim() || undefined;
      await api('POST', `/api/journeys/${state.journey.id}/saves`, { name });
      $('#save-name').value = '';
      renderSaves();
    } catch (err) {
      showError('#saves-error', err.message);
    }
  });
}

boot();
