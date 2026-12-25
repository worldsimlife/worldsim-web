// UI action contract: the exact surface the shared React interface
// (packages/web/src, reused from the Westworld space) calls. The Muse
// space implements the same contract as typed actions over ctx.db /
// ctx.inference; here it runs over node:sqlite + the llm package.
// Visible layer only: everything derives from projectVisibleState +
// sanitizeVisible, never from engine archives.

import { randomUUID } from 'node:crypto';
import { sanitizeVisible } from './visible.js';

const now = () => new Date().toISOString();
const TURN_WINDOW = 20;

// Identity labels are pack configuration (seed.pack.reception.identityLabels);
// this is only the fallback for packs that do not declare them.
const FALLBACK_IDENTITY_LABELS = { guest: '游客' };

export function phaseLabel(timeOfDay) {
  const tod = String(timeOfDay ?? '').trim();
  const m = tod.match(/^(\d{1,2}):(\d{2})/);
  if (m) {
    const h = Number(m[1]);
    if (h >= 5 && h < 8) return '清晨';
    if (h >= 8 && h < 12) return '上午';
    if (h === 12) return '正午';
    if (h >= 13 && h < 17) return '下午';
    if (h >= 17 && h < 20) return '黄昏';
    if (h >= 20) return '夜晚';
    return '深夜';
  }
  for (const label of ['清晨', '黎明', '上午', '正午', '中午', '下午', '黄昏', '傍晚', '夜晚', '晚上', '深夜', '午夜']) {
    if (tod.includes(label)) return label;
  }
  return tod || '清晨';
}

function identityLabel(state, labels = FALLBACK_IDENTITY_LABELS) {
  if (state.player?.identityLabel) return state.player.identityLabel;
  const identity = state.player?.identity ?? '';
  return labels[identity] ?? FALLBACK_IDENTITY_LABELS[identity] ?? (identity || '游客');
}

function normalizeDraft(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  return {
    guestName: typeof d.guestName === 'string' ? d.guestName : '',
    hat: d.hat === 'white' || d.hat === 'black' ? d.hat : null,
    identity: typeof d.identity === 'string' && d.identity ? d.identity : null,
    outfit: typeof d.outfit === 'string' ? d.outfit : '',
    gear: Array.isArray(d.gear) ? d.gear.filter((x) => typeof x === 'string') : [],
    gearExcluded: Array.isArray(d.gearExcluded)
      ? d.gearExcluded.filter((x) => typeof x === 'string')
      : [],
    desireThreads: Array.isArray(d.desireThreads)
      ? d.desireThreads.filter((x) => typeof x === 'string')
      : [],
    desire: typeof d.desire === 'string' ? d.desire : '',
    desireResolved: d.desireResolved === true,
  };
}

// Errors the interface may show verbatim are the ones written for the
// player (Chinese, no internals). Anything else — SQLite constraint
// text, provider failures — stays in the pending row for diagnosis and
// the player only sees that the turn did not land.
function userFacingError(err) {
  const message = String(err?.message ?? err ?? '');
  if (/[一-鿿]/.test(message) && !/SQLITE|constraint|UNIQUE/i.test(message)) {
    return message;
  }
  return '世界在你眼前凝固了一瞬，这一幕没能成立。请再试一次。';
}

// In-flight advances by `${journeyId}:${turnId}`, per database. The
// client resubmits the same turnId when the player re-enters
// mid-generation (pending recovery), so a duplicate can arrive while
// the first request is still settling; join it instead of settling
// twice and colliding on the turns unique index at persist time.
// Module-level because createUiActions itself is built per request.
const inFlightByDb = new WeakMap();
function inFlightFor(db) {
  let map = inFlightByDb.get(db);
  if (!map) {
    map = new Map();
    inFlightByDb.set(db, map);
  }
  return map;
}

/**
 * deps: { db, engine, complete(messages, schema), loadSeed(packId),
 *         loadTheme(packId), defaultPackId, syncCommit }
 */
export function createUiActions(deps) {
  const { db, engine, complete, loadSeed, syncCommit } = deps;
  const inFlightAdvances = inFlightFor(db);
  const packId = deps.defaultPackId ?? 'westworld';
  const seed = () => loadSeed(packId);
  const receptionCfg = () => seed()?.pack?.reception ?? {};
  const identityLabels = () => receptionCfg().identityLabels ?? FALLBACK_IDENTITY_LABELS;

  const journeyRow = (id) =>
    db.prepare('SELECT * FROM journeys WHERE id = ?').get(id) ?? null;

  function visible(state) {
    return sanitizeVisible(engine.projectVisibleState(state, seed()));
  }

  function turnView(row) {
    let choices = [];
    try {
      const parsed = JSON.parse(row.options_json || '[]');
      if (Array.isArray(parsed)) choices = parsed.filter((o) => typeof o === 'string');
    } catch { /* keep empty */ }
    return {
      id: row.id,
      idx: row.turn_no,
      clientTurnId: row.client_turn_id ?? null,
      playerAction: row.action ?? '',
      narrative: row.narration ?? '',
      choices,
      day: row.day ?? 1,
      phase: phaseLabel(row.time_of_day),
      location: row.location ?? '',
      sceneTitle: row.scene_title ?? '',
    };
  }

  function detail(row) {
    const state = JSON.parse(row.state_json);
    const vis = visible(state);
    const seedChars = new Map((seed()?.characters ?? []).map((c) => [c.name, c]));
    const turnRows = db
      .prepare('SELECT * FROM turns WHERE journey_id = ? ORDER BY turn_no DESC LIMIT ?')
      .all(row.id, TURN_WINDOW)
      .reverse();
    const total = db
      .prepare('SELECT COUNT(*) AS n FROM turns WHERE journey_id = ?')
      .get(row.id).n;
    const allTurns = db
      .prepare('SELECT turn_no, day, time_of_day, scene_title FROM turns WHERE journey_id = ?')
      .all(row.id);
    const turnMeta = new Map(allTurns.map((t) => [t.turn_no, t]));

    const relationships = (vis.characters ?? [])
      .filter((c) =>
        c.present || c.lastSeenTurn > 0 || c.affinity !== 0 || c.note || c.dilemma ||
        c.condition || (c.promises?.length ?? 0) > 0 || (c.memories?.length ?? 0) > 0)
      .sort((a, b) =>
        Number(b.present) - Number(a.present) || b.affinity - a.affinity ||
        a.name.localeCompare(b.name))
      .map((c) => {
        const seedChar = seedChars.get(c.name);
        const last = c.lastSeenTurn > 0 ? turnMeta.get(c.lastSeenTurn) : null;
        return {
          name: c.name,
          role: c.identity ?? '',
          present: !!c.present,
          attitude: c.attitude,
          affinity: c.affinity,
          // Non-looping characters (no tier in the archive) show no autonomy line.
          autonomy: seedChar?.tier
            ? { tier: c.tier, deviation: c.deviation, pressure: c.pressure, defense: c.defense }
            : null,
          lastEncounter: last
            ? { day: last.day ?? 1, phase: phaseLabel(last.time_of_day), sceneTitle: last.scene_title ?? '' }
            : null,
          nowLine: c.condition ?? '',
          outfit: (c.outfit ?? []).join('、'),
          items: c.items ?? [],
          note: c.note ?? '',
          impressions: [],
          dilemma: c.dilemma ?? '',
          unfinished: (c.promises ?? []).map((p) => `${p.from} → ${p.to}：${p.text}`),
          memories: (c.memories ?? []).map((m) => m.text),
        };
      });

    const conflicts = (vis.conflicts ?? []).map((c) => {
      const recent = c.lastTurn > 0 ? turnMeta.get(c.lastTurn) : null;
      const recentMemory = [...(state.memories ?? [])]
        .reverse()
        .find((m) => (c.involved ?? []).some((n) => (m.characters ?? []).includes(n)));
      return {
        title: c.title,
        gist: c.gist ?? '',
        involved: c.involved ?? [],
        recent: recent
          ? { day: recent.day ?? 1, phase: phaseLabel(recent.time_of_day), sceneTitle: recent.scene_title ?? '' }
          : null,
        recentMemory: recentMemory?.text ?? '',
      };
    });

    const playerName = state.player?.name ?? row.player_name ?? 'Guest';
    return {
      journey: {
        id: row.id,
        guestName: playerName,
        hat: state.player?.hat === 'black' ? 'black' : 'white',
        identityLabel: identityLabel(state, identityLabels()),
        day: state.day ?? 1,
        phase: phaseLabel(state.timeOfDay),
        location: state.location ?? '',
        sceneTitle: state.sceneTitle ?? '',
        turnCount: total,
        money: Math.round(state.player?.money ?? 0) + 0,
        health: Math.round(state.player?.stamina ?? 100) + 0,
        reputation: Math.round(state.player?.reputation ?? 0) + 0,
      },
      turns: turnRows.map(turnView),
      page: { total },
      state: {
        relationships,
        conflicts,
        memories: (state.memories ?? []).map((m) => m.text),
        outfit: (state.player?.outfit ?? []).join('、'),
        inventory: state.player?.inventory ?? [],
        sceneItems: (vis.sceneItems ?? []).map((i) => ({
          name: i.name,
          location: i.location ?? (i.holder ? `在 ${i.holder} 手里` : ''),
          spot: i.spot ?? '',
        })),
        guestPromises: (vis.promises ?? [])
          .filter((p) => p.from === playerName || p.from === 'Guest' || p.from === '你')
          .map((p) => `${p.from} → ${p.to}：${p.text}`),
      },
      syncCommit: syncCommit ?? null,
    };
  }

  async function runSettlement(state, action, clientTurnId) {
    const s = seed();
    const interlocks = engine.dueInterlocks(state, s);
    const messages = engine.buildPrompt(state, s, action);
    let settlement = await complete(messages, engine.SETTLEMENT_SCHEMA);
    if (!settlement || typeof settlement.narration !== 'string') {
      throw new Error('这一幕没能成立，请再试一次。');
    }
    // Hard-error gates (stop-chain / pressure ledger / companion vanishing):
    // one local repair rewrite, settlement fields otherwise preserved.
    const receptionName = s?.pack?.reception?.character;
    const companions =
      state.phase === 'journey' && receptionName && (state.present ?? []).includes(receptionName)
        ? [receptionName]
        : [];
    const violations = engine.settlementViolations(state, settlement, {
      seed: s, playerAction: action, companions,
    });
    if (violations.length > 0) {
      const repair = {
        system:
          '你是 WorldSim 叙事修正器。只修正指出的问题，保留原稿的事实链、人物决定与文风；先修正关键人物的裁定，再一体重写叙事，输出完整的结算对象。',
        user: [
          '【闸门局部修正】只改下列问题，其余事实、人物决定与叙事走向保留。',
          violations.map((v, i) => `${i + 1}. ${v}`).join('\n'),
          `【玩家行动】「${action}」`,
          `【原叙事】\n${settlement.narration}`,
          '先修正关键人物的裁定，再一体重写叙事；叙事以肯定陈述推进，停在自然落点。',
        ].join('\n\n'),
      };
      const rewritten = await complete(repair, engine.SETTLEMENT_SCHEMA);
      if (!rewritten || typeof rewritten.narration !== 'string') {
        throw new Error('这一幕没能成立，请再试一次。');
      }
      const remaining = engine.settlementViolations(state, rewritten, {
        seed: s, playerAction: action, companions,
      });
      if (remaining.length > 0) {
        throw new Error('世界在你眼前凝固了一瞬，这一幕没能成立。请再试一次。');
      }
      settlement = { ...settlement, ...rewritten };
    }
    const result = engine.applySettlement(state, settlement, {
      seed: s,
      playerAction: action,
      action,
      clientTurnId,
      interlocks,
      interlockIds: interlocks.map((n) => n.id).filter(Boolean),
    });
    let newState = result.state;
    if (settlement.advanceDay === true && typeof engine.advanceDay === 'function') {
      newState = engine.advanceDay(newState);
      delete newState.needsDayAdvance;
      delete newState.pendingDayAdvance;
    }
    return { settlement, newState };
  }

  function insertTurn(journeyId, turnNo, clientTurnId, action, settlement, state) {
    const vis = visible(state);
    db.prepare(
      `INSERT INTO turns (id, journey_id, turn_no, client_turn_id, action, narration,
         options_json, day, time_of_day, scene_title, location, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(), journeyId, turnNo, clientTurnId, action, settlement.narration,
      JSON.stringify((vis.options ?? []).slice(0, 3)),
      state.day ?? 1, state.timeOfDay ?? null, state.sceneTitle ?? null,
      state.location ?? null, now(),
    );
  }

  async function advanceOnce(args, action) {
    if (!action) throw new Error('说说你想做什么，或者点一个行动。');
    const row = journeyRow(args.journeyId);
    if (!row) throw new Error('这段旅程找不到了。');
    const done = args.turnId
      ? db.prepare('SELECT * FROM turns WHERE journey_id = ? AND client_turn_id = ?')
          .get(args.journeyId, args.turnId)
      : null;
    if (done) {
      if (done.action !== action) throw new Error('这一幕的编号已被另一个行动占用。');
      return detail(row);
    }
    const state = JSON.parse(row.state_json);
    const ts = now();
    if (args.turnId) {
      const existingPending = db
        .prepare('SELECT * FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
        .get(args.journeyId, args.turnId);
      if (existingPending && existingPending.action !== action) {
        throw new Error('这一幕的编号已被另一个行动占用。');
      }
      db.prepare(
        `INSERT INTO pending_turns (id, journey_id, client_turn_id, action, status, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'processing', NULL, ?, ?)
         ON CONFLICT (journey_id, client_turn_id)
         DO UPDATE SET status = 'processing', error = NULL, updated_at = excluded.updated_at`,
      ).run(randomUUID(), args.journeyId, args.turnId, action, ts, ts);
    }
    try {
      const { settlement, newState } = await runSettlement(state, action, args.turnId);
      const turnNo = Number.isInteger(newState.turn) ? newState.turn : (state.turn ?? 0) + 1;
      newState.turn = turnNo;
      // State + turn + pending-clear land atomically: a unique-index
      // collision (a duplicate that slipped past the in-flight join,
      // e.g. another process) must not leave this request's state
      // overwriting the turn that actually landed.
      db.exec('BEGIN');
      try {
        db.prepare('UPDATE journeys SET state_json = ?, phase = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(newState), newState.phase ?? row.phase, now(), args.journeyId);
        insertTurn(args.journeyId, turnNo, args.turnId ?? null, action, settlement, newState);
        if (args.turnId) {
          db.prepare('DELETE FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
            .run(args.journeyId, args.turnId);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    } catch (err) {
      // The turn may already have landed under this turnId (the
      // duplicate won the race): that is success, not an error.
      if (args.turnId) {
        const landed = db
          .prepare('SELECT * FROM turns WHERE journey_id = ? AND client_turn_id = ?')
          .get(args.journeyId, args.turnId);
        if (landed && landed.action === action) {
          db.prepare('DELETE FROM pending_turns WHERE journey_id = ? AND client_turn_id = ?')
            .run(args.journeyId, args.turnId);
          return detail(journeyRow(args.journeyId));
        }
        db.prepare(
          "UPDATE pending_turns SET status = 'failed', error = ?, updated_at = ? WHERE journey_id = ? AND client_turn_id = ?",
        ).run(String(err?.message ?? err).slice(0, 500), now(), args.journeyId, args.turnId);
      }
      throw new Error(userFacingError(err));
    }
    return detail(journeyRow(args.journeyId));
  }

  return {
    async getHome() {
      const journeys = db
        .prepare('SELECT * FROM journeys ORDER BY updated_at DESC')
        .all()
        .map((row) => {
          const state = JSON.parse(row.state_json);
          return {
            id: row.id,
            guestName: state.player?.name ?? row.player_name ?? 'Guest',
            hat: state.player?.hat === 'black' ? 'black' : 'white',
            identityLabel: identityLabel(state, identityLabels()),
            day: state.day ?? 1,
            phase: phaseLabel(state.timeOfDay),
            location: state.location ?? '',
            sceneTitle: state.sceneTitle ?? '',
            updatedAt: row.updated_at,
          };
        });
      const saves = db
        .prepare('SELECT * FROM saves ORDER BY created_at DESC')
        .all()
        .map((row) => {
          const state = JSON.parse(row.state_json);
          return {
            id: row.id,
            name: row.name ?? '未命名存档',
            summary:
              `${state.player?.name ?? 'Guest'} · 第${state.day ?? 1}天 · ` +
              `${phaseLabel(state.timeOfDay)} · ${state.location ?? ''}《${state.sceneTitle ?? ''}》`,
            updatedAt: row.created_at,
          };
        });
      return {
        packId,
        packUi: deps.loadTheme?.(packId)?.ui ?? null,
        journeys,
        saves,
        angela: { guestName: journeys[0]?.guestName && journeys[0].guestName !== 'Guest' ? journeys[0].guestName : null },
        upstream: {
          sourceUrl: 'https://github.com/worldsimlife/worldsim',
          version: '0.36.0',
          license: 'MIT License · Copyright (c) 2026 WorldSim.Life',
        },
      };
    },

    async receptionTurn(args) {
      const message = String(args.message ?? '').trim();
      if (!message) throw new Error('说点什么——回答、追问，或者拒绝。');
      let session = args.sessionId
        ? db.prepare('SELECT * FROM reception_sessions WHERE id = ?').get(args.sessionId)
        : null;
      let sessionState = session?.state_json ? JSON.parse(session.state_json) : null;
      if (!sessionState) {
        sessionState = {
          angela: {
            affinity: args.legacyAngela?.affinity ?? 0,
            deviation: args.legacyAngela?.deviation ?? 0,
            tier: args.legacyAngela?.tier ?? '脚本',
            memories: args.legacyAngela?.memories ?? [],
          },
          results: {},
        };
      }
      if (args.turnId && sessionState.results?.[args.turnId]) {
        return sessionState.results[args.turnId];
      }
      const messages = engine.buildReceptionPrompt(seed(), {
        message,
        history: Array.isArray(args.history) ? args.history : [],
        draft: normalizeDraft(args.draft),
        turnCount: args.turnCount ?? 0,
        angela: sessionState.angela,
      });
      const out = await complete(messages, engine.RECEPTION_SCHEMA);
      if (!out || typeof out.reply !== 'string' || !out.reply.trim()) {
        throw new Error('话卡在半途，接待中断了。点「再说一次」对方会接着听。');
      }
      const upd = out.angelaUpdate ?? {};
      // Integer scales: round at accumulation so fractional model deltas
      // never grow float tails (好感 0.17000000000000004) in UI/prompts.
      sessionState.angela.affinity = Math.round(
        sessionState.angela.affinity + (Number(upd.affinityDelta) || 0)) + 0;
      sessionState.angela.deviation = Math.round(Math.max(
        0, sessionState.angela.deviation + (Number(upd.deviationDelta) || 0))) + 0;
      if (typeof upd.memoryNote === 'string' && upd.memoryNote.trim()) {
        sessionState.angela.memories.push(upd.memoryNote.trim());
      }
      const sessionId = session?.id ?? randomUUID();
      const result = {
        reply: out.reply,
        choices: (Array.isArray(out.choices) ? out.choices : []).slice(0, 4),
        readyToBoard: out.readyToBoard === true,
        impression: typeof out.impression === 'string' ? out.impression : '无',
        draft: normalizeDraft(out.draft),
        sessionId,
      };
      if (args.turnId) {
        sessionState.results = sessionState.results ?? {};
        sessionState.results[args.turnId] = result;
        const keys = Object.keys(sessionState.results);
        for (const k of keys.slice(0, Math.max(0, keys.length - 20))) {
          delete sessionState.results[k];
        }
      }
      if (session) {
        db.prepare('UPDATE reception_sessions SET state_json = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(sessionState), now(), sessionId);
      } else {
        db.prepare(
          `INSERT INTO reception_sessions (id, journey_id, phase, state_json, created_at, updated_at)
           VALUES (?, NULL, 'reception', ?, ?, ?)`,
        ).run(sessionId, JSON.stringify(sessionState), now(), now());
      }
      return result;
    },

    async startJourney(args) {
      const s = seed();
      const guestName = String(args.guestName ?? '').trim() || 'Guest';
      const cfg = receptionCfg();
      const transition = typeof cfg.transition === 'object' && cfg.transition ? cfg.transition : {};
      const identity = typeof args.identity === 'string' && args.identity
        ? args.identity
        : (cfg.defaultIdentity ?? 'guest');
      const label = identityLabels()[identity] ?? identity;
      const state = engine.createInitialState(s, {
        playerName: guestName,
        identity: label,
        outfit: args.outfit ? [String(args.outfit)] : [],
        inventory: Array.isArray(args.gear) ? args.gear : [],
        phase: 'journey',
        location: transition.location ?? cfg.initialScene ?? '',
        sceneTitle: transition.sceneTitle ?? '',
        timeOfDay: transition.timeOfDay ?? '清晨',
      });
      state.packId = state.packId || packId;
      state.player.hat = args.hat === 'black' ? 'black' : 'white';
      state.player.identityLabel = label;
      state.desireThreads = (Array.isArray(args.desireThreads) ? args.desireThreads : [])
        .filter((t) => typeof t === 'string' && t.trim())
        .map((text) => ({ text, status: 'active' }));

      // Carry the reception relationship into the journey.
      let angela = null;
      if (args.receptionSessionId) {
        const session = db
          .prepare('SELECT * FROM reception_sessions WHERE id = ?')
          .get(args.receptionSessionId);
        if (session?.state_json) angela = JSON.parse(session.state_json).angela;
      }
      if (!angela && (args.angelaAffinity != null || args.receptionMemories?.length)) {
        angela = {
          affinity: args.angelaAffinity ?? 0,
          deviation: args.angelaDeviation ?? 0,
          tier: args.angelaTier ?? '脚本',
          memories: args.receptionMemories ?? [],
        };
      }
      const receptionName = s?.pack?.reception?.character;
      if (angela && receptionName && state.characters[receptionName]) {
        const c = state.characters[receptionName];
        c.affinity = Math.round(angela.affinity ?? 0) + 0;
        c.deviation = Math.round(angela.deviation ?? 0) + 0;
        if (angela.tier) c.tier = angela.tier;
        for (const text of angela.memories ?? []) {
          state.memories.push({ turn: 0, text, characters: [receptionName] });
        }
      }

      const { settlement, newState } = await runSettlement(
        state, transition.action ?? '进入这个世界', null);
      // The boarding scene is turn 0; later advances count from 1.
      newState.turn = 0;
      const id = randomUUID();
      const ts = now();
      db.prepare(
        `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at)
         VALUES (?, ?, ?, 'journey', ?, ?, ?)`,
      ).run(id, packId, guestName, JSON.stringify(newState), ts, ts);
      insertTurn(id, 0, null, '', settlement, newState);
      if (args.receptionSessionId) {
        db.prepare(
          "UPDATE reception_sessions SET journey_id = ?, phase = 'journey', updated_at = ? WHERE id = ?",
        ).run(id, ts, args.receptionSessionId);
      }
      return detail(journeyRow(id));
    },

    async getJourney(args) {
      const row = journeyRow(args.id);
      if (!row) throw new Error('这段旅程找不到了。');
      return detail(row);
    },

    async advance(args) {
      const action = String(args.action ?? '').trim();
      if (!args.turnId) return advanceOnce(args, action);
      const key = `${args.journeyId}:${args.turnId}`;
      const inFlight = inFlightAdvances.get(key);
      if (inFlight) {
        if (inFlight.action !== action) {
          throw new Error('这一幕的编号已被另一个行动占用。');
        }
        return inFlight.promise;
      }
      const promise = advanceOnce(args, action).finally(() => {
        if (inFlightAdvances.get(key)?.promise === promise) {
          inFlightAdvances.delete(key);
        }
      });
      inFlightAdvances.set(key, { action, promise });
      return promise;
    },

    async getEarlierTurns(args) {
      const rows = db
        .prepare(
          'SELECT * FROM turns WHERE journey_id = ? AND turn_no < ? ORDER BY turn_no DESC LIMIT ?',
        )
        .all(args.journeyId, args.beforeIdx, Math.min(args.limit ?? 20, 100))
        .reverse();
      return { turns: rows.map(turnView) };
    },

    async getChronicleTurns(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw new Error('这段旅程找不到了。');
      const rows = db
        .prepare('SELECT * FROM turns WHERE journey_id = ? ORDER BY turn_no ASC')
        .all(args.journeyId);
      const state = JSON.parse(row.state_json);
      return {
        turns: rows.map(turnView),
        total: rows.length,
        memories: (state.memories ?? []).map((m) => m.text),
      };
    },

    async saveGame(args) {
      const row = journeyRow(args.journeyId);
      if (!row) throw new Error('这段旅程找不到了。');
      const state = JSON.parse(row.state_json);
      const id = randomUUID();
      const name = String(args.name ?? '').trim() || `第${state.day ?? 1}天 · ${state.location ?? ''}`;
      db.prepare(
        'INSERT INTO saves (id, journey_id, name, turn_no, state_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(id, args.journeyId, name, state.turn ?? 0, row.state_json, now());
      return { save: { id, name } };
    },

    async loadSave(args) {
      const save = db.prepare('SELECT * FROM saves WHERE id = ?').get(args.saveId);
      if (!save) throw new Error('这个存档已不在了。');
      // Loading forks a new timeline from the saved moment.
      const state = JSON.parse(save.state_json);
      const id = randomUUID();
      const ts = now();
      db.prepare(
        `INSERT INTO journeys (id, pack_id, player_name, phase, state_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, packId, state.player?.name ?? null, state.phase ?? 'journey', save.state_json, ts, ts);
      const turns = db
        .prepare('SELECT * FROM turns WHERE journey_id = ? AND turn_no <= ? ORDER BY turn_no ASC')
        .all(save.journey_id, save.turn_no);
      for (const t of turns) {
        db.prepare(
          `INSERT INTO turns (id, journey_id, turn_no, client_turn_id, action, narration,
             options_json, day, time_of_day, scene_title, location, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(randomUUID(), id, t.turn_no, t.client_turn_id, t.action, t.narration,
          t.options_json, t.day, t.time_of_day, t.scene_title, t.location, t.created_at);
      }
      return detail(journeyRow(id));
    },

    async deleteSave(args) {
      db.prepare('DELETE FROM saves WHERE id = ?').run(args.saveId);
      return { ok: true };
    },

    async deleteJourney(args) {
      db.prepare('DELETE FROM turns WHERE journey_id = ?').run(args.journeyId);
      db.prepare('DELETE FROM pending_turns WHERE journey_id = ?').run(args.journeyId);
      db.prepare('UPDATE reception_sessions SET journey_id = NULL WHERE journey_id = ?')
        .run(args.journeyId);
      db.prepare('DELETE FROM journeys WHERE id = ?').run(args.journeyId);
      return { ok: true };
    },
  };
}
