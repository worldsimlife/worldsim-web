import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createPackStore, openingFromSeed } from './packs.js';
import { sanitizeVisible } from './visible.js';
import { createUiActions, serverStrings } from './ui-actions.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// packages/server/src -> repo root is three levels up.
const repoRoot = path.resolve(here, '..', '..', '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const now = () => new Date().toISOString();

function extractNarration(settlement) {
  if (!settlement || typeof settlement !== 'object') return '';
  for (const key of ['narration', 'narrative', 'text', 'scene', 'story', 'content']) {
    if (typeof settlement[key] === 'string' && settlement[key].trim()) return settlement[key];
  }
  return '';
}

function normalizeOptions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        return item.label ?? item.text ?? item.action ?? item.title ?? null;
      }
      return null;
    })
    .filter((item) => typeof item === 'string' && item.trim())
    .slice(0, 6);
}

function extractOptions(settlement, visibleState) {
  for (const source of [settlement, visibleState]) {
    if (!source || typeof source !== 'object') continue;
    for (const key of ['options', 'suggestedActions', 'suggested_actions', 'choices', 'actions']) {
      const options = normalizeOptions(source[key]);
      if (options.length) return options;
    }
  }
  return [];
}

function unwrapSettlement(result) {
  if (typeof result === 'string') {
    try { return JSON.parse(result); } catch { return { narration: result }; }
  }
  if (result && typeof result === 'object') {
    if (result.settlement && typeof result.settlement === 'object') return result.settlement;
    if (result.data && typeof result.data === 'object' && !extractNarration(result)) return result.data;
  }
  return result;
}

/**
 * Create the HTTP app. Dependencies are injectable for tests:
 *   createApp({ env, engine, llm, packsDir, dataDir, webDir })
 * Without injection, engine/llm are dynamically imported from
 * packages/engine and packages/llm; if they are missing the server still
 * starts (health reports the gap, act returns 503) so packs/web can be
 * inspected during parallel development.
 */
export async function createApp(options = {}) {
  const env = options.env ?? process.env;
  const dataDir = path.resolve(options.dataDir ?? env.DATA_DIR ?? path.join(process.cwd(), 'data'));
  const packsDir = path.resolve(options.packsDir ?? env.PACKS_DIR ?? path.join(repoRoot, 'packs'));
  const webDir = path.resolve(options.webDir ?? env.WEB_DIR ?? path.join(repoRoot, 'packages', 'web', 'dist'));

  const db = openDb(dataDir);
  const packStore = createPackStore(packsDir, { language: env.WORLDSIM_LANGUAGE });

  let engine = options.engine ?? null;
  let llm = options.llm ?? null;
  let imageProvider = options.imageProvider ?? null;
  const loadErrors = {};

  if (!engine) {
    try {
      engine = await import(pathToFileURL(path.join(repoRoot, 'packages', 'engine', 'index.js')).href);
    } catch (err) {
      loadErrors.engine = String(err?.message ?? err);
    }
  }
  if (!llm) {
    try {
      const llmModule = await import(pathToFileURL(path.join(repoRoot, 'packages', 'llm', 'index.js')).href);
      llm = llmModule.createLLM(env);
      // Optional: image generation derives from the LLM config
      // (IMAGE_MODEL turns it on); null -> default chat layer.
      imageProvider = llmModule.createImageProvider(env);
    } catch (err) {
      loadErrors.llm = String(err?.message ?? err);
    }
  }

  // Per-journey act serialization (single-process, single-user phase 1).
  const journeyLocks = new Map();
  function withJourneyLock(journeyId, fn) {
    const previous = journeyLocks.get(journeyId) ?? Promise.resolve();
    const run = previous.then(fn, fn);
    journeyLocks.set(journeyId, run.catch(() => {}));
    return run;
  }
  const activePending = new Set(); // `${journeyId}:${clientTurnId}` in this process

  function requireEngine() {
    if (!engine) throw new HttpError(503, 'engine_unavailable', `engine module unavailable: ${loadErrors.engine ?? 'not loaded'}`);
    return engine;
  }
  function requireLLM() {
    if (!llm) throw new HttpError(503, 'llm_unavailable', `llm module unavailable: ${loadErrors.llm ?? 'not loaded'}`);
    return llm;
  }

  function visibleState(state, seed) {
    const projected =
      engine && typeof engine.projectVisibleState === 'function'
        ? engine.projectVisibleState(state, seed)
        : state;
    return sanitizeVisible(projected);
  }

  function getJourneyRow(id) {
    return db.prepare('SELECT * FROM journeys WHERE id = ?').get(id) ?? null;
  }

  function turnView(row) {
    return {
      turn: row.turn_no,
      clientTurnId: row.client_turn_id,
      action: row.action,
      narration: row.narration,
      options: JSON.parse(row.options_json || '[]'),
      day: row.day,
      timeOfDay: row.time_of_day,
      sceneTitle: row.scene_title,
      location: row.location,
      createdAt: row.created_at,
    };
  }

  function recentTurns(journeyId, limit = 20) {
    const rows = db
      .prepare('SELECT * FROM turns WHERE journey_id = ? ORDER BY turn_no DESC LIMIT ?')
      .all(journeyId, limit);
    return rows.reverse().map(turnView);
  }

  function pendingView(journeyId) {
    const row = db
      .prepare('SELECT * FROM pending_turns WHERE journey_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(journeyId);
    if (!row) return null;
    return {
      clientTurnId: row.client_turn_id,
      action: row.action,
      status: row.status,
      recoverable: row.status !== 'processing' || !activePending.has(`${journeyId}:${row.client_turn_id}`),
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function journeyView(row, { turnLimit = 20 } = {}) {
    const state = JSON.parse(row.state_json);
    const seed = packStore.loadSeed(row.pack_id);
    const visible = visibleState(state, seed);
    return {
      id: row.id,
      packId: row.pack_id,
      phase: state.phase ?? row.phase,
      playerName: row.player_name,
      visibleState: visible,
      state: visible, // alias; always the visible layer, never raw state
      opening: openingFromSeed(seed),
      turns: recentTurns(row.id, turnLimit),
      pending: pendingView(row.id),
      themeUrl: `/packs/${row.pack_id}/theme.json`,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  // ---- route handlers -----------------------------------------------------

  function handleHealth() {
    return {
      ok: true,
      provider: llm?.provider ?? null,
      model: llm?.model ?? null,
      engine: engine ? 'loaded' : 'unavailable',
      llm: llm ? 'loaded' : 'unavailable',
      image: imageProvider ? `${imageProvider.provider}/${imageProvider.model}` : 'none',
      loadErrors: Object.keys(loadErrors).length ? loadErrors : undefined,
      packs: packStore.listPacks().map((p) => p.id),
      time: now(),
    };
  }

  function handleCreateJourney(body) {
    const packId = body?.packId;
    if (!packId || typeof packId !== 'string') {
      throw new HttpError(400, 'bad_request', 'packId is required');
    }
    if (!packStore.hasPack(packId)) {
      throw new HttpError(404, 'pack_not_found', `unknown pack: ${packId}`);
    }
    const seed = packStore.loadSeed(packId);
    if (!seed) throw new HttpError(500, 'seed_missing', `pack ${packId} has no seed.json`);
    const eng = requireEngine();
    const playerName = typeof body.playerName === 'string' && body.playerName.trim()
      ? body.playerName.trim().slice(0, 64)
      : null;
    const initialTime = seed?.pack?.reception?.initialTime;
    const state = eng.createInitialState(seed, {
      playerName,
      packId,
      ...(typeof initialTime === 'string' && initialTime ? { timeOfDay: initialTime } : {}),
    });
    if (!state || typeof state !== 'object') {
      throw new HttpError(500, 'engine_error', 'createInitialState returned no state');
    }
    state.packId = state.packId ?? packId;
    state.phase = state.phase ?? 'reception';
    const id = randomUUID();
    const ts = now();
    db.prepare(
      'INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, packId, playerName, state.phase, JSON.stringify(state), ts, ts);
    db.prepare(
      'INSERT INTO reception_sessions (id, journey_id, phase, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ).run(randomUUID(), id, state.phase, ts, ts);
    return { status: 201, body: journeyView(getJourneyRow(id)) };
  }

  async function handleAct(journeyId, body) {
    const action = typeof body?.action === 'string' ? body.action.trim() : '';
    if (!action) throw new HttpError(400, 'bad_request', 'action is required');
    if (action.length > 4000) throw new HttpError(400, 'bad_request', 'action too long');
    const clientTurnId =
      typeof body.clientTurnId === 'string' && body.clientTurnId.trim()
        ? body.clientTurnId.trim().slice(0, 128)
        : randomUUID();

    return withJourneyLock(journeyId, async () => {
      const row = getJourneyRow(journeyId);
      if (!row) throw new HttpError(404, 'journey_not_found', `unknown journey: ${journeyId}`);

      // Idempotent replay: this clientTurnId already landed; return its
      // recorded result without re-applying the settlement.
      const done = db
        .prepare('SELECT * FROM turns WHERE journey_id = ? AND client_turn_id = ?')
        .get(journeyId, clientTurnId);
      if (done) {
        if (done.action !== action) {
          throw new HttpError(409, 'client_turn_conflict', 'clientTurnId already used with a different action');
        }
        const view = journeyView(row);
        return {
          journeyId,
          clientTurnId,
          idempotent: true,
          turn: done.turn_no,
          narration: done.narration,
          options: JSON.parse(done.options_json || '[]'),
          visibleState: view.visibleState,
          state: view.visibleState,
          phase: view.phase,
          pending: null,
        };
      }

      const existingPending = db
        .prepare('SELECT * FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
        .get(journeyId, clientTurnId);
      if (existingPending && existingPending.action !== action) {
        throw new HttpError(409, 'client_turn_conflict', 'clientTurnId already pending with a different action');
      }
      const activeKey = `${journeyId}:${clientTurnId}`;
      if (activePending.has(activeKey)) {
        throw new HttpError(409, 'turn_in_progress', 'this turn is already being processed');
      }

      const seed = packStore.loadSeed(row.pack_id);
      if (!seed) throw new HttpError(500, 'seed_missing', `pack ${row.pack_id} has no seed.json`);
      const eng = requireEngine();
      const model = requireLLM();
      const state = JSON.parse(row.state_json);

      // Record pending BEFORE calling the LLM so a crash/restart leaves a
      // recoverable marker the client can retry with the same clientTurnId.
      const ts = now();
      if (existingPending) {
        db.prepare(
          "UPDATE pending_turns SET status = 'processing', error = NULL, updated_at = ? WHERE id = ?",
        ).run(ts, existingPending.id);
      } else {
        db.prepare(
          'INSERT INTO pending_turns (id, journey_id, client_turn_id, action, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ).run(randomUUID(), journeyId, clientTurnId, action, 'processing', ts, ts);
      }
      activePending.add(activeKey);

      try {
        const interlocks =
          typeof eng.dueInterlocks === 'function' ? eng.dueInterlocks(state, seed) : undefined;
        const messages = eng.buildPrompt(state, seed, action);
        const schema = eng.settlementSchema ? eng.settlementSchema(seed) : eng.SETTLEMENT_SCHEMA;
        let settlement = unwrapSettlement(await model.complete(messages, schema));
        if (settlement && typeof eng.settlementViolations === 'function') {
          const violations = eng.settlementViolations(state, settlement, {
            seed, playerAction: action, companions: [],
          });
          if (violations.length > 0) {
            const directive = typeof eng.outputLanguageDirective === 'function'
              ? eng.outputLanguageDirective(eng.languageOf(seed)) : '';
            const rewritten = unwrapSettlement(await model.complete({
              system: '你是 WorldSim 叙事修正器。只修正指出的问题，保留原稿的事实链、人物决定与文风，输出完整的结算对象。'
                + (directive ? `\n\n${directive}` : ''),
              user: [
                '【闸门局部修正】只改下列问题，其余保留。',
                violations.map((v, i) => `${i + 1}. ${v}`).join('\n'),
                `【玩家行动】「${action}」`,
                `【原叙事】\n${settlement.narration ?? ''}`,
              ].join('\n\n'),
            }, schema));
            const remaining = eng.settlementViolations(state, rewritten, {
              seed, playerAction: action, companions: [],
            });
            if (remaining.length > 0) {
              throw new HttpError(502, 'gate_violation', serverStrings(eng.languageOf(seed)).sceneFailed);
            }
            settlement = { ...settlement, ...rewritten };
          }
        }
        if (!settlement || typeof settlement !== 'object') {
          throw new HttpError(502, 'llm_bad_output', 'LLM returned no settlement object');
        }
        const ctx = {
          seed,
          playerAction: action,
          action,
          clientTurnId,
          interlocks,
          interlockIds: Array.isArray(interlocks)
            ? interlocks.map((node) => node?.id).filter(Boolean)
            : undefined,
          journeyId,
        };
        const result = eng.applySettlement(state, settlement, ctx);
        let newState = result?.state ?? state;
        if (!newState || typeof newState !== 'object') {
          throw new HttpError(500, 'engine_error', 'applySettlement returned no state');
        }
        // Day rollover: engine decides via settlement/state flag; server
        // invokes advanceDay so the transition is persisted atomically here.
        const wantsDayAdvance =
          settlement.advanceDay === true ||
          settlement.dayAdvance === true ||
          newState.needsDayAdvance === true ||
          newState.pendingDayAdvance === true;
        if (wantsDayAdvance && typeof eng.advanceDay === 'function') {
          newState = eng.advanceDay(newState) ?? newState;
          delete newState.needsDayAdvance;
          delete newState.pendingDayAdvance;
        }
        newState.packId = newState.packId ?? row.pack_id;
        const turnNo = Number.isInteger(newState.turn) ? newState.turn : (state.turn ?? 0) + 1;
        newState.turn = turnNo;

        const visible = visibleState(newState, seed);
        const narration = extractNarration(settlement);
        const optionsList = extractOptions(settlement, visible);
        const phase = newState.phase ?? row.phase;
        const doneTs = now();

        // Persist state + turn + clear pending in one transaction: a crash
        // either leaves the pending marker (retryable) or the landed turn
        // (idempotent replay), never a half-applied act.
        db.exec('BEGIN');
        try {
          db.prepare(
            'UPDATE journeys SET state_json = ?, phase = ?, updated_at = ? WHERE id = ?',
          ).run(JSON.stringify(newState), phase, doneTs, journeyId);
          db.prepare(
            `INSERT INTO turns (id, journey_id, turn_no, client_turn_id, action, narration,
               options_json, day, time_of_day, scene_title, location, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            randomUUID(), journeyId, turnNo, clientTurnId, action, narration,
            JSON.stringify(optionsList),
            Number.isInteger(newState.day) ? newState.day : null,
            typeof newState.timeOfDay === 'string' ? newState.timeOfDay : null,
            typeof newState.sceneTitle === 'string' ? newState.sceneTitle : null,
            typeof newState.location === 'string' ? newState.location : null,
            doneTs,
          );
          db.prepare('DELETE FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
            .run(journeyId, clientTurnId);
          db.prepare('UPDATE reception_sessions SET phase = ?, updated_at = ? WHERE journey_id = ?')
            .run(phase, doneTs, journeyId);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }

        return {
          journeyId,
          clientTurnId,
          idempotent: false,
          turn: turnNo,
          narration,
          options: optionsList,
          visibleState: visible,
          state: visible,
          phase,
          pending: null,
        };
      } catch (err) {
        // Keep the pending row as recoverable; same clientTurnId may retry.
        db.prepare(
          "UPDATE pending_turns SET status = 'failed', error = ?, updated_at = ? WHERE journey_id = ? AND client_turn_id = ?",
        ).run(String(err?.message ?? err).slice(0, 500), now(), journeyId, clientTurnId);
        if (err instanceof HttpError) throw err;
        throw new HttpError(502, 'act_failed', String(err?.message ?? err));
      } finally {
        activePending.delete(activeKey);
      }
    });
  }

  function handleChronicle(journeyId) {
    const row = getJourneyRow(journeyId);
    if (!row) throw new HttpError(404, 'journey_not_found', `unknown journey: ${journeyId}`);
    const turns = db
      .prepare('SELECT * FROM turns WHERE journey_id = ? ORDER BY turn_no ASC')
      .all(journeyId)
      .map(turnView);
    // Group into day chapters for the chronicle page. The reception
    // dialogue, when the journey carries one, is the prologue chapter
    // (day 0) ahead of day 1; it holds messages, not scenes.
    let prologue = null;
    if (row.prologue_json) {
      try {
        const parsed = JSON.parse(row.prologue_json);
        if (Array.isArray(parsed) && parsed.length) prologue = parsed;
      } catch { /* keep null */ }
    }
    const chapters = [];
    if (prologue) chapters.push({ day: 0, turns: [], prologue });
    for (const turn of turns) {
      const day = turn.day ?? 1;
      let chapter = chapters[chapters.length - 1];
      if (!chapter || chapter.day !== day) {
        chapter = { day, turns: [] };
        chapters.push(chapter);
      }
      chapter.turns.push(turn);
    }
    return { journeyId, packId: row.pack_id, chapters, turns, prologue, hasPrologue: !!prologue };
  }

  function handleCreateSave(journeyId, body) {
    const row = getJourneyRow(journeyId);
    if (!row) throw new HttpError(404, 'journey_not_found', `unknown journey: ${journeyId}`);
    const state = JSON.parse(row.state_json);
    const id = randomUUID();
    const ts = now();
    const name = typeof body?.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 128) : null;
    const turnNo = Number.isInteger(state.turn) ? state.turn : 0;
    db.prepare(
      'INSERT INTO saves (id, journey_id, name, turn_no, state_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, journeyId, name, turnNo, row.state_json, ts);
    return { status: 201, body: { save: { id, journeyId, name, turn: turnNo, createdAt: ts } } };
  }

  function handleListSaves(journeyId) {
    const row = getJourneyRow(journeyId);
    if (!row) throw new HttpError(404, 'journey_not_found', `unknown journey: ${journeyId}`);
    const saves = db
      .prepare('SELECT id, name, turn_no, created_at FROM saves WHERE journey_id = ? ORDER BY created_at DESC')
      .all(journeyId)
      .map((s) => ({ id: s.id, name: s.name, turn: s.turn_no, createdAt: s.created_at }));
    return { journeyId, saves };
  }

  function handleLoad(journeyId, body) {
    const saveId = body?.saveId;
    if (!saveId || typeof saveId !== 'string') {
      throw new HttpError(400, 'bad_request', 'saveId is required');
    }
    const row = getJourneyRow(journeyId);
    if (!row) throw new HttpError(404, 'journey_not_found', `unknown journey: ${journeyId}`);
    const save = db
      .prepare('SELECT * FROM saves WHERE id = ? AND journey_id = ?')
      .get(saveId, journeyId);
    if (!save) throw new HttpError(404, 'save_not_found', `unknown save: ${saveId}`);
    const state = JSON.parse(save.state_json);
    const ts = now();
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE journeys SET state_json = ?, phase = ?, updated_at = ? WHERE id = ?')
        .run(save.state_json, state.phase ?? row.phase, ts, journeyId);
      // Roll the chronicle back with the state so turn numbers stay unique
      // and the record matches the restored journey.
      db.prepare('DELETE FROM turns WHERE journey_id = ? AND turn_no > ?').run(journeyId, save.turn_no);
      db.prepare('DELETE FROM pending_turns WHERE journey_id = ?').run(journeyId);
      db.prepare('UPDATE reception_sessions SET phase = ?, updated_at = ? WHERE journey_id = ?')
        .run(state.phase ?? row.phase, ts, journeyId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return journeyView(getJourneyRow(journeyId));
  }

  // ---- HTTP plumbing --------------------------------------------------------

  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    });
    res.end(body);
  }

  function sendFile(res, file) {
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    const data = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024) throw new HttpError(413, 'body_too_large', 'request body too large');
      chunks.push(chunk);
    }
    if (!chunks.length) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new HttpError(400, 'bad_json', 'request body is not valid JSON');
    }
  }

  function serveStatic(res, urlPath) {
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    if (rel.split('/').some((seg) => seg.startsWith('.'))) return false;
    const file = path.resolve(webDir, rel);
    if (!file.startsWith(webDir + path.sep) && file !== path.join(webDir, 'index.html')) return false;
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
    sendFile(res, file);
    return true;
  }

  // Optional single-user access token. Default off (localhost use); set
  // WORLDSIM_ACCESS_TOKEN before exposing the server beyond localhost —
  // anyone who can reach /api can read journeys and spend your LLM key.
  const accessToken = env.WORLDSIM_ACCESS_TOKEN ?? '';
  // CORS is same-origin by default (no headers). CORS_ORIGIN may list
  // exact origins (comma-separated) for a separately hosted frontend.
  const corsOrigins = (env.CORS_ORIGIN ?? '')
    .split(',').map((o) => o.trim()).filter(Boolean);

  function tokenOk(req) {
    if (!accessToken) return true;
    const header = req.headers.authorization ?? '';
    const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
    const a = Buffer.from(presented);
    const b = Buffer.from(accessToken);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      const method = req.method ?? 'GET';

      const origin = req.headers.origin;
      if (origin && corsOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (method === 'OPTIONS' && pathname.startsWith('/api/')) {
        if (origin && corsOrigins.includes(origin)) {
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        }
        res.writeHead(204);
        res.end();
        return;
      }
      if (
        pathname.startsWith('/api/') &&
        pathname !== '/api/health' &&
        !tokenOk(req)
      ) {
        throw new HttpError(401, 'unauthorized', serverStrings(env.WORLDSIM_LANGUAGE).accessTokenRequired);
      }

      // API routes
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, handleHealth());
      }
      if (method === 'GET' && pathname === '/api/packs') {
        return sendJson(res, 200, { packs: packStore.listPacks() });
      }
      if (method === 'POST' && pathname === '/api/actions') {
        const body = await readBody(req);
        const ui = createUiActions({
          db,
          engine: requireEngine(),
          complete: (messages, schema) => requireLLM().complete(messages, schema),
          generateImage: imageProvider
            ? (prompt, options) => imageProvider.generate(prompt, options) : null,
          imageCapabilities: imageProvider?.capabilities ?? null,
          loadPackAsset: (packId, asset) => packStore.loadPackAsset(packId, asset),
          loadSeed: (packId) => packStore.loadSeed(packId),
          loadTheme: (packId) => packStore.loadTheme(packId),
          defaultPackId: env.WORLDSIM_PACK ?? 'westworld',
          language: env.WORLDSIM_LANGUAGE,
          syncCommit: null,
        });
        const handler = ui[body.action];
        if (typeof handler !== 'function') {
          throw new HttpError(404, 'unknown_action', `unknown action: ${body.action}`);
        }
        try {
          const result = await handler(body.args ?? {});
          return sendJson(res, 200, { result });
        } catch (err) {
          if (err instanceof HttpError) throw err;
          return sendJson(res, 400, { error: String(err?.message ?? err) });
        }
      }
      if (method === 'POST' && pathname === '/api/journeys') {
        const { status, body } = handleCreateJourney(await readBody(req));
        return sendJson(res, status, body);
      }
      const journeyMatch = pathname.match(/^\/api\/journeys\/([^/]+)(\/(act|chronicle|saves|load))?$/);
      if (journeyMatch) {
        const journeyId = journeyMatch[1];
        const sub = journeyMatch[3];
        if (!sub && method === 'GET') {
          const row = getJourneyRow(journeyId);
          if (!row) throw new HttpError(404, 'journey_not_found', `unknown journey: ${journeyId}`);
          const limit = Math.min(Math.max(parseInt(url.searchParams.get('turns') ?? '20', 10) || 20, 0), 200);
          return sendJson(res, 200, journeyView(row, { turnLimit: limit }));
        }
        if (sub === 'act' && method === 'POST') {
          return sendJson(res, 200, await handleAct(journeyId, await readBody(req)));
        }
        if (sub === 'chronicle' && method === 'GET') {
          return sendJson(res, 200, handleChronicle(journeyId));
        }
        if (sub === 'saves' && method === 'POST') {
          const { status, body } = handleCreateSave(journeyId, await readBody(req));
          return sendJson(res, status, body);
        }
        if (sub === 'saves' && method === 'GET') {
          return sendJson(res, 200, handleListSaves(journeyId));
        }
        if (sub === 'load' && method === 'POST') {
          return sendJson(res, 200, handleLoad(journeyId, await readBody(req)));
        }
        throw new HttpError(405, 'method_not_allowed', `${method} ${pathname}`);
      }
      if (pathname.startsWith('/api/')) {
        throw new HttpError(404, 'not_found', `no such route: ${method} ${pathname}`);
      }

      // Pack theme/assets (read-only; seed/engine files are never served)
      const packMatch = pathname.match(/^\/packs\/([^/]+)\/(.+)$/);
      if (packMatch && method === 'GET') {
        const file = packStore.resolvePublicFile(packMatch[1], packMatch[2]);
        if (!file) throw new HttpError(404, 'not_found', 'pack file not found');
        return sendFile(res, file);
      }

      // Static web app
      if (method === 'GET' && serveStatic(res, pathname)) return;
      throw new HttpError(404, 'not_found', `not found: ${pathname}`);
    } catch (err) {
      if (err instanceof HttpError) {
        return sendJson(res, err.status, { error: { code: err.code, message: err.message } });
      }
      console.error('[worldsim-server]', err);
      return sendJson(res, 500, { error: { code: 'internal', message: String(err?.message ?? err) } });
    }
  });

  return {
    server,
    db,
    packStore,
    dataDir,
    packsDir,
    webDir,
    loadErrors,
    listen(port = Number(env.PORT ?? 8787)) {
      return new Promise((resolve) => {
        server.listen(port, () => resolve(server.address().port));
      });
    },
    close() {
      return new Promise((resolve) => {
        server.close(() => {
          try { db.close(); } catch { /* already closed */ }
          resolve();
        });
      });
    },
  };
}
