// Real server, real Socket.IO clients. Set DATABASE_URL to run against PostgreSQL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { io, type Socket } from 'socket.io-client';
import { startServer } from '../server/app.ts';
import type { RoomView, ChatMsg } from '../shared/protocol.ts';

process.env.DATA_FILE ??= path.join(os.tmpdir(), `qahwa-test-${process.pid}.json`);
const PORT = 4600;
let app: Awaited<ReturnType<typeof startServer>>;
before(async () => { app = await startServer({ port: PORT }); });
after(async () => { for (const c of clients) c.sock.close(); await app.close(); });

const clients: Client[] = [];
const sleep = (ms = 40) => new Promise((r) => setTimeout(r, ms));

class Client {
  sock: Socket; view: RoomView | null = null; token = ''; id = ''; chats: ChatMsg[] = []; log: string[] = [];
  static async make(name: string) {
    const c = new Client();
    const r = await c.req('auth:guest', { name });
    c.token = r.token; c.id = r.profile.id;
    return c;
  }
  constructor() {
    this.sock = io(`http://localhost:${PORT}`, { transports: ['websocket'], forceNew: true });
    this.sock.on('room', (v) => { this.view = v; this.log.push(JSON.stringify(v)); });
    this.sock.on('chat', (m) => this.chats.push(m));
    clients.push(this);
  }
  async req(ev: string, data: object = {}): Promise<any> {
    const r = await this.sock.timeout(4000).emitWithAck(ev, data);
    await sleep();
    return r;
  }
  async ok(ev: string, data: object = {}) { const r = await this.req(ev, data); assert.ok(r.ok, `${ev}: ${r.error}`); return r; }
  async no(ev: string, data: object, error: string) { const r = await this.req(ev, data); assert.equal(r.ok, false, ev); assert.equal(r.error, error, ev); }
}

async function table(mode: '1v1' | '2v2' | '1v1v1', n: number, settings: object = {}) {
  const ps: Client[] = [];
  for (let i = 0; i < n; i++) ps.push(await Client.make(`p${i}`));
  const { code } = await ps[0].ok('room:create', { mode, ...settings });
  for (const p of ps.slice(1)) await p.ok('room:join', { code, as: 'player' });
  return { ps, code };
}

/** True if a tile id appears anywhere in the viewer's payload outside the public chain. */
function leaked(v: RoomView, ids: string[]) {
  const copy = structuredClone(v);
  if (copy.game) { copy.game.chain = []; copy.game.lastAction = null; }
  const s = JSON.stringify(copy);
  return ids.filter((id) => s.includes(`"${id}"`));
}

/** Drive one full round through the public API only. */
async function playRound(ps: Client[]) {
  const stats = { plays: 0, draws: 0, passes: 0 };
  for (let guard = 0; guard < 200; guard++) {
    const g = ps[0].view!.game!;
    if (g.result) return stats;
    const p = ps[g.turn];
    const you = p.view!.you;
    const version = g.version;
    if (you.can.play) { const m = you.playable[0]; await p.ok('game:play', { tileId: m.id, end: m.ends[0], raz3: stats.plays % 3 === 0, version }); stats.plays++; }
    else if (you.can.draw) { await p.ok('game:draw', { end: stats.draws % 2 ? 'left' : 'right', version }); stats.draws++; }
    else { assert.ok(you.can.pass); await p.ok('game:pass', { version }); stats.passes++; }
    // every client agrees on the public state
    for (const o of ps) assert.deepEqual(o.view!.game!.chain, ps[0].view!.game!.chain);
  }
  assert.fail('round did not finish');
}

for (const [mode, n, size, bone] of [['1v1', 2, 7, 14], ['2v2', 4, 7, 0], ['1v1v1', 3, 9, 0]] as const) {
  test(`${mode}: join, deal, private hands, full round in sync`, async () => {
    const { ps, code } = await table(mode, n);
    const extra = await Client.make('late');
    await extra.no('room:join', { code, as: 'player' }, 'room_full');
    await ps[1].no('game:start', {}, 'host_only');
    await ps[0].ok('game:start');
    const hands = ps.map((p) => p.view!.you.hand.map((t) => t.id));
    hands.forEach((h) => assert.equal(h.length, size));
    assert.equal(new Set(hands.flat()).size, n * size);
    assert.equal(ps[0].view!.game!.boneyard, bone);
    if (mode === '1v1v1') assert.ok(!hands.flat().includes('0-0'));
    ps.forEach((p, i) => assert.deepEqual(leaked(p.view!, hands.filter((_, j) => j !== i).flat()), []));
    await playRound(ps);
    assert.ok(ps.every((p) => p.view!.game!.result));
  });
}

test('turn, ownership, duplicate and stale moves are rejected', async () => {
  const { ps } = await table('1v1', 2);
  await ps[0].ok('game:start');
  const { turn, version } = ps[0].view!.game!;
  const p = ps[turn], other = ps[1 - turn];
  await other.no('game:play', { tileId: other.view!.you.hand[0].id, end: 'right', version }, 'not_your_turn');
  await p.no('game:play', { tileId: other.view!.you.hand[0].id, end: 'right', version }, 'tile_not_in_hand');
  await p.no('game:pass', { version }, 'you_have_a_move');      // MAGALLI with a playable hand
  await p.no('game:draw', { end: 'left', version }, 'you_have_a_move');
  const move = { tileId: p.view!.you.playable[0].id, end: 'right', version };
  const [a, b] = await Promise.all([p.req('game:play', move), p.req('game:play', move)]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  const spectator = await Client.make('s');
  await spectator.ok('room:join', { code: p.view!.code, as: 'spectator' });
  await spectator.no('game:pass', { version: version + 1 }, 'not_a_player');
});

test('reveal is per spectator, revocable, and ends on leaving', async () => {
  const { ps, code } = await table('2v2', 4);
  const a = await Client.make('a'), b = await Client.make('b');
  await a.ok('room:join', { code, as: 'spectator' });
  await b.ok('room:join', { code, as: 'spectator' });
  await ps[0].ok('game:start');
  const all = ps.flatMap((p) => p.view!.you.hand.map((t) => t.id));
  const h0 = ps[0].view!.you.hand.map((t) => t.id);
  assert.deepEqual(leaked(a.view!, all), []);
  await a.ok('reveal:request', { seat: 0 });
  assert.deepEqual(leaked(a.view!, all), []);                       // nothing before acceptance
  await ps[1].no('reveal:answer', { userId: a.id, accept: true }, 'no_request');
  await ps[0].ok('reveal:answer', { userId: a.id, accept: true });
  assert.deepEqual(a.view!.you.revealed[0].hand.map((t) => t.id), h0);
  assert.deepEqual(leaked(a.view!, all).sort(), [...h0].sort());     // only that hand
  assert.deepEqual(leaked(b.view!, all), []);
  assert.deepEqual(leaked(ps[1].view!, h0), []);
  await ps[0].ok('reveal:revoke', { userId: a.id });
  assert.deepEqual(leaked(a.view!, all), []);
  await a.ok('reveal:request', { seat: 0 });
  await ps[0].ok('reveal:answer', { userId: a.id, accept: true });
  await a.ok('room:leave');
  await a.ok('room:join', { code, as: 'spectator' });
  assert.equal(a.view!.you.revealed.length, 0);
});

test('spectator chat is hidden from players; spectator limits', async () => {
  const { ps, code } = await table('1v1', 2, { maxSpectators: 1 });
  const s = await Client.make('s'), t = await Client.make('t');
  await s.ok('room:join', { code, as: 'spectator' });
  await t.no('room:join', { code, as: 'spectator' }, 'spectators_full');
  await s.ok('chat:send', { text: 'العب الستة' });
  await ps[0].ok('chat:send', { text: 'يلا بينا' });
  assert.deepEqual(ps[1].chats.map((c) => c.text), ['يلا بينا']);
  assert.equal(s.chats.length, 2);
});

test('private rooms are unlisted but joinable by code', async () => {
  const { code, ps } = await table('1v1', 1, { isPublic: false });
  const x = await Client.make('x');
  assert.ok(!(await x.ok('rooms:list')).rooms.some((r: any) => r.code === code));
  await x.ok('room:join', { code: code.toLowerCase(), as: 'player' });
  assert.equal(ps[0].view!.seats.filter(Boolean).length, 2);
});

test('reconnect and server restart keep the hand and the table', async () => {
  const { ps } = await table('1v1', 2);
  await ps[0].ok('game:start');
  const hand = ps[1].view!.you.hand;
  ps[1].sock.close(); await sleep(150);
  assert.equal(ps[0].view!.seats[1]!.online, false);
  await app.close();
  app = await startServer({ port: PORT });
  const again = new Client();
  await again.ok('auth:token', { token: ps[1].token });
  assert.deepEqual(again.view!.you.hand, hand);
});

test('accounts, stats and friends', async () => {
  const { ps } = await table('1v1', 2, { rules: { targetScore: 0 } });
  const name = `user${Date.now()}`;
  await ps[0].ok('auth:register', { username: name, password: 'correct horse' });
  await ps[0].ok('game:start');
  await playRound(ps);
  const phone = new Client();
  await phone.no('auth:login', { username: name, password: 'wrong password' }, 'bad_login');
  const r = await phone.ok('auth:login', { username: name, password: 'correct horse' });
  const tied = ps[1].view!.game!.result!.winnerSide === null;
  assert.equal(r.profile.stats.games, tied ? 0 : 1);
  const friend = await Client.make('f');
  await friend.ok('friends:add', { friendCode: r.profile.friendCode });
  await phone.ok('friends:answer', { id: friend.id, accept: true });
  assert.equal((await friend.ok('friends:list')).friends.length, 1);
});
