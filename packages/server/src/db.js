import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

// SQLite storage (node:sqlite, zero dependencies).
//
// Tables mirror the Muse space: journeys / turns / saves / reception_sessions.
// Reception is a phase of the journey itself (journeys.phase = 'reception');
// reception_sessions is kept as its bookkeeping row (one per journey, phase
// mirrored) so the schema stays compatible with the space and a future split
// of reception into its own flow needs no migration.
// pending_turns holds in-flight / interrupted acts for recovery + idempotency.

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'worldsim.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS journeys (
      id TEXT PRIMARY KEY,
      pack_id TEXT NOT NULL,
      player_name TEXT,
      phase TEXT NOT NULL DEFAULT 'reception',
      state_json TEXT NOT NULL,
      prologue_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS turns (
      id TEXT PRIMARY KEY,
      journey_id TEXT NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
      turn_no INTEGER NOT NULL,
      client_turn_id TEXT,
      action TEXT NOT NULL,
      narration TEXT NOT NULL DEFAULT '',
      options_json TEXT NOT NULL DEFAULT '[]',
      day INTEGER,
      time_of_day TEXT,
      scene_title TEXT,
      location TEXT,
      created_at TEXT NOT NULL,
      UNIQUE (journey_id, turn_no)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS turns_client_turn
      ON turns (journey_id, client_turn_id) WHERE client_turn_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS saves (
      id TEXT PRIMARY KEY,
      journey_id TEXT NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
      name TEXT,
      turn_no INTEGER NOT NULL DEFAULT 0,
      state_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reception_sessions (
      id TEXT PRIMARY KEY,
      journey_id TEXT UNIQUE REFERENCES journeys(id) ON DELETE CASCADE,
      phase TEXT NOT NULL DEFAULT 'reception',
      state_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- One generated baseline portrait per character per journey. Kept
    -- out of state_json so turn snapshots stay small; forks copy rows.
    CREATE TABLE IF NOT EXISTS chat_images (
      journey_id TEXT NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
      character TEXT NOT NULL,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      prompt TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (journey_id, character)
    );

    -- Scene stills （剧照）: generated images bound to one turn of one
    -- journey. Regeneration inserts a new current row; the replaced
    -- image stays (is_current = 0) for the album until deleted there.
    -- Kept out of state_json; forks copy rows up to the fork turn.
    CREATE TABLE IF NOT EXISTS turn_images (
      id TEXT PRIMARY KEY,
      journey_id TEXT NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
      turn_no INTEGER NOT NULL,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      prompt TEXT,
      is_current INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS turn_images_journey
      ON turn_images (journey_id, turn_no);

    CREATE TABLE IF NOT EXISTS pending_turns (
      id TEXT PRIMARY KEY,
      journey_id TEXT NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
      client_turn_id TEXT NOT NULL,
      action TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'processing',
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (journey_id, client_turn_id)
    );
  `);

  // Migration: reception sessions used to be bookkeeping rows bound to a
  // journey; they now hold the pre-transition reception state (draft,
  // receptionist relationship, processed turn results) before any journey
  // exists, so journey_id is nullable and state_json carries the session.
  const receptionCols = db.prepare('PRAGMA table_info(reception_sessions)').all();
  if (!receptionCols.some((c) => c.name === 'state_json')) {
    db.exec(`
      CREATE TABLE reception_sessions_new (
        id TEXT PRIMARY KEY,
        journey_id TEXT UNIQUE REFERENCES journeys(id) ON DELETE CASCADE,
        phase TEXT NOT NULL DEFAULT 'reception',
        state_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO reception_sessions_new (id, journey_id, phase, created_at, updated_at)
        SELECT id, journey_id, phase, created_at, updated_at FROM reception_sessions;
      DROP TABLE reception_sessions;
      ALTER TABLE reception_sessions_new RENAME TO reception_sessions;
    `);
  }

  // Migration: per-turn gzipped state snapshot, the fork point that
  // replaces manual saves. Nullable: turns before this column have no
  // snapshot and cannot be forked from.
  const turnCols = db.prepare('PRAGMA table_info(turns)').all();
  if (!turnCols.some((c) => c.name === 'state_gz')) {
    db.exec('ALTER TABLE turns ADD COLUMN state_gz BLOB');
  }

  // Migration: the reception dialogue verbatim, carried into the journey
  // at transition and read back as the chronicle's prologue chapter.
  // Nullable: journeys started before this column have no prologue and
  // the chronicle simply starts at day 1 for them.
  const journeyCols = db.prepare('PRAGMA table_info(journeys)').all();
  if (!journeyCols.some((c) => c.name === 'prologue_json')) {
    db.exec('ALTER TABLE journeys ADD COLUMN prologue_json TEXT');
  }

  // Startup recovery: any pending left in 'processing' belongs to a previous
  // process that died mid-act. Mark it interrupted/recoverable; the client may
  // retry the same clientTurnId + action without double-applying, because a
  // completed act is recorded in turns under that clientTurnId.
  db.prepare(
    `UPDATE pending_turns SET status = 'interrupted', updated_at = ?
     WHERE status = 'processing'`,
  ).run(new Date().toISOString());

  return db;
}
