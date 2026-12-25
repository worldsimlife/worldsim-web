#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { createApp } from './app.js';

// Native run: optional .env in cwd (never committed). Real env vars win.
if (existsSync('.env') && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile('.env'); } catch {}
}

const app = await createApp();
const port = await app.listen();
console.log(`[worldsim-server] listening on http://localhost:${port}`);
console.log(`[worldsim-server] data dir: ${app.dataDir}`);
console.log(`[worldsim-server] packs dir: ${app.packsDir}`);
if (Object.keys(app.loadErrors).length) {
  console.warn('[worldsim-server] module load problems:', app.loadErrors);
}
