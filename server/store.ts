// Persistence: PostgreSQL when DATABASE_URL is set, otherwise a JSON file (local development).
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

export interface User {
  id: string; name: string; avatar: string; tokenHash: string; friendCode: string;
  username: string | null; passHash: string | null;
  friends: string[]; requests: string[];
  stats: { games: number; wins: number; dominos: number; points: number };
}
export interface Store {
  loadUsers(): Promise<User[]>;
  loadRooms(): Promise<unknown[]>;
  saveUser(u: User): void;
  saveRoom(code: string, data: unknown): void;
  deleteRoom(code: string): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

export async function createStore(): Promise<Store> {
  return process.env.DATABASE_URL ? pgStore(process.env.DATABASE_URL) : fileStore(process.env.DATA_FILE ?? 'data/qahwa.json');
}

async function pgStore(url: string): Promise<Store> {
  const pool = new pg.Pool({
    connectionString: url,
    ssl: /sslmode=require/.test(url) ? { rejectUnauthorized: true } : undefined,
  });
  pool.on('error', (e) => console.error('postgres:', e.message));
  await pool.query('CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY, data jsonb NOT NULL)');
  await pool.query('CREATE TABLE IF NOT EXISTS rooms (code text PRIMARY KEY, data jsonb NOT NULL, updated timestamptz NOT NULL DEFAULT now())');
  let queue: Promise<unknown> = Promise.resolve();       // writes run in order
  const run = (sql: string, args: unknown[]) => {
    queue = queue.then(() => pool.query(sql, args)).catch((e) => console.error('db write failed:', e.message));
  };
  return {
    loadUsers: async () => (await pool.query('SELECT data FROM users')).rows.map((r) => r.data),
    loadRooms: async () => (await pool.query('SELECT data FROM rooms')).rows.map((r) => r.data),
    saveUser: (u) => run('INSERT INTO users VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET data=$2', [u.id, JSON.stringify(u)]),
    saveRoom: (code, d) => run('INSERT INTO rooms (code,data) VALUES ($1,$2) ON CONFLICT (code) DO UPDATE SET data=$2, updated=now()', [code, JSON.stringify(d)]),
    deleteRoom: (code) => run('DELETE FROM rooms WHERE code=$1', [code]),
    flush: async () => { await queue; },
    close: async () => { await queue; await pool.end(); },
  };
}

function fileStore(file: string): Store {
  let db: { users: Record<string, User>; rooms: Record<string, unknown> } = { users: {}, rooms: {} };
  if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, 'utf8'));
  let timer: NodeJS.Timeout | null = null;
  const write = () => {
    timer = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(db));
      fs.renameSync(file + '.tmp', file);
    } catch (e) {
      console.error('could not save data, continuing in memory:', (e as Error).message);
    }
  };
  const dirty = () => { timer ??= setTimeout(write, 200); };
  const flush = async () => { if (timer) { clearTimeout(timer); write(); } };
  return {
    loadUsers: async () => Object.values(db.users),
    loadRooms: async () => Object.values(db.rooms),
    saveUser: (u) => { db.users[u.id] = u; dirty(); },
    saveRoom: (c, d) => { db.rooms[c] = d; dirty(); },
    deleteRoom: (c) => { delete db.rooms[c]; dirty(); },
    flush, close: flush,
  };
}
