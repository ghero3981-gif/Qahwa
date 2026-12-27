// Runs the multiplayer suite against a throwaway real PostgreSQL.
import EmbeddedPostgres from 'embedded-postgres';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qahwa-pg-'));
const db = new EmbeddedPostgres({ databaseDir: path.join(dir, 'db'), user: 'postgres', password: 'postgres', port: 5599, persistent: false, createPostgresUser: process.getuid?.() === 0 });
if (process.getuid?.() === 0) fs.chmodSync(dir, 0o755);
await db.initialise();
await db.start();
const child = spawn('npx', ['tsx', '--test', '--test-force-exit', 'tests/multiplayer.test.ts'], {
  stdio: 'inherit', env: { ...process.env, DATABASE_URL: 'postgres://postgres:postgres@localhost:5599/postgres' },
});
child.on('exit', async (c) => { await db.stop(); process.exit(c ?? 1); });
