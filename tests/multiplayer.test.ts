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
const TIMING = { shuffle: 80, arrive: 400, walk: 100, handle: 80, deliver: 500, collect: 500, offlineSkip: 300 };
let app: Awaited<ReturnType<typeof startServer>>;
before(async () => { app = await startServer({ port: PORT, timing: TIMING, guestLimit: 500 }); });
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

/** Start (or continue) and have one player shuffle; resolves once the tiles are dealt. */
async function begin(ps: Client[], ev: 'game:start' | 'game:next' = 'game:start') {
  await ps[0].ok(ev, ev === 'game:next' ? { version: ps[0].view!.game!.version } : {});
  await ps[1].ok('game:shuffle', { id: ps[0].view!.shuffle!.id });
  for (let i = 0; i < 100 && ps.some((p) => p.view!.shuffle); i++) await sleep(20);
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
    else if (you.can.draw) { await p.ok('game:draw', { end: p.view!.game!.drawSide ?? (stats.draws % 2 ? 'top' : 'bottom'), version }); stats.draws++; }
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
    await begin(ps);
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
  await begin(ps);
  const { turn, version } = ps[0].view!.game!;
  const p = ps[turn], other = ps[1 - turn];
  await other.no('game:play', { tileId: other.view!.you.hand[0].id, end: 'right', version }, 'not_your_turn');
  await p.no('game:play', { tileId: other.view!.you.hand[0].id, end: 'right', version }, 'tile_not_in_hand');
  await p.no('game:pass', { version }, 'you_have_a_move');      // MAGALLI with a playable hand
  await p.no('game:draw', { end: 'top', version }, 'you_have_a_move');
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
  await begin(ps);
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
  await begin(ps);
  const hand = ps[1].view!.you.hand;
  ps[1].sock.close(); await sleep(150);
  assert.equal(ps[0].view!.seats[1]!.online, false);
  await app.close();
  app = await startServer({ port: PORT, timing: TIMING, guestLimit: 500 });
  const again = new Client();
  await again.ok('auth:token', { token: ps[1].token });
  assert.deepEqual(again.view!.you.hand, hand);
});

test('accounts, stats and friends', async () => {
  const { ps } = await table('1v1', 2, { rules: { targetScore: 0 } });
  const name = `user${Date.now()}`;
  await ps[0].ok('auth:register', { username: name, password: 'correct horse' });
  await begin(ps);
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

test('shuffle: face down until one player claims it, then the server deals', async () => {
  const { ps, code } = await table('2v2', 4);
  const s = await Client.make('s');
  await s.ok('room:join', { code, as: 'spectator' });
  await ps[0].ok('game:start');
  assert.equal(ps[0].view!.game, null);
  const id = ps[0].view!.shuffle!.id;
  await s.no('game:shuffle', { id }, 'not_a_player');
  const all = await Promise.all(ps.map((p) => p.req('game:shuffle', { id })));
  assert.equal(all.filter((r) => r.ok).length, 1);
  const seats = new Set([...ps, s].map((p) => p.view!.shuffle?.seat ?? 'dealt'));
  assert.equal(seats.size, 1);
  await sleep(200);
  assert.ok(ps.every((p) => p.view!.you.hand.length === 7));
  assert.equal(s.view!.you.hand.length, 0);
});

test('waiter: order, private until collected, delivery, collection, no restart on reconnect', async () => {
  const { ps, code } = await table('1v1', 2);
  const s = await Client.make('s');
  await s.ok('room:join', { code, as: 'spectator' });
  await begin(ps);
  const until = async (phase: string | null) => {
    for (let i = 0; i < 200; i++) { if ((ps[0].view!.waiter?.phase ?? null) === phase) return Date.now(); await sleep(10); }
    assert.fail(`waiter never reached ${phase}`);
  };
  assert.equal(ps[0].view!.waiter, null);
  await until('ordering');
  const id = ps[0].view!.waiter!.id;
  await s.no('waiter:order', { id, drink: 'tea_mazbout' }, 'not_a_player');
  await ps[0].no('waiter:order', { id, drink: 'coffee_maria' }, 'bad_request');
  await ps[0].ok('waiter:order', { id, drink: 'tea_barra' });
  await ps[0].no('waiter:order', { id, drink: 'tea_ziada' }, 'already_ordered');
  assert.equal(ps[1].view!.waiter!.status[ps[0].view!.you.seat!], 'ordered');
  assert.ok(!JSON.stringify(ps[1].view).includes('tea_barra'));
  assert.ok(!JSON.stringify(s.view).includes('tea_barra'));
  const again = new Client();                       // same player on a new connection
  await again.ok('auth:token', { token: ps[0].token });
  assert.equal(again.view!.waiter!.id, id);
  assert.equal(again.view!.waiter!.mine, 'tea_barra');
  await ps[1].ok('waiter:order', { id, drink: null });
  const collected = ps[0].view!.waiter!.since;
  assert.equal(ps[0].view!.waiter!.phase, 'leaving');
  await until('serving');
  assert.equal(ps[0].view!.waiter!.since - collected, TIMING.deliver);
  assert.deepEqual(s.view!.waiter!.drinks, [{ seat: 0, drink: 'tea_barra' }]);
  await until('drinking');
  const delivered = ps[0].view!.waiter!.since;
  await until('collecting');
  assert.equal(ps[0].view!.waiter!.since - delivered, TIMING.collect);
  await until(null);
});

test('rafa rafa and both 2v2 counting methods reach the clients', async () => {
  for (const count2v2 of ['losing_team', 'exclude_winner']) {
    const { ps } = await table('2v2', 4, { rules: { system: 'rafa', targetScore: 150, count2v2 } });
    await begin(ps);
    await playRound(ps);
    const g = ps[0].view!.game!;
    const r = g.result!;
    assert.equal(ps[0].view!.settings.rules.targetScore, 150);
    assert.equal(r.points, Math.floor((r.raw + 4) / 10) * 10);
    if (r.winnerSide !== null) {
      assert.equal(r.counted.length, r.kind === 'domino' && count2v2 === 'exclude_winner' ? 3 : 2);
      assert.equal(r.raw, r.counted.reduce((a, s) => a + r.pips[s], 0));
    }
    assert.deepEqual(g.history.at(-1)!.totals, g.scores);
    if (!r.matchOver) {
      await begin(ps, 'game:next');
      assert.equal(ps[2].view!.game!.round, 2);
      assert.equal(ps[2].view!.game!.history.length, 1);
    }
  }
});

/** Play rounds until one has a winner (a tie opens no vote). */
async function roundWithLoser(ps: Client[]) {
  await begin(ps);
  for (let i = 0; i < 12; i++) {
    await playRound(ps);
    await sleep(150);
    const g = ps[0].view!.game!;
    if (g.result!.winnerSide !== null) return g;
    await begin(ps, 'game:next');
  }
  assert.fail('only ties');
}
async function watchers(code: string, n: number) {
  const out: Client[] = [];
  for (let i = 0; i < n; i++) { const c = await Client.make(`w${i}`); await c.ok('room:join', { code, as: 'spectator' }); out.push(c); }
  return out;
}
const losersOf = (ps: Client[], mode: '1v1' | '2v2' | '1v1v1', winner: number) =>
  ps.filter((_, seat) => (mode === '2v2' ? seat % 2 : seat) !== winner);

test('1v1 first draw: only the drawer sees the peeked tile, side locks, survives reconnect', async () => {
  const { ps, code } = await table('1v1', 2, { rules: { targetScore: 0 } });
  const [w] = await watchers(code, 1);
  let found = false;
  for (let tries = 0; tries < 8 && !found; tries++) {
    const t = tries ? await table('1v1', 2) : null;
    const pair = t?.ps ?? ps;
    const spec = t ? (await watchers(t.code, 1))[0] : w;
    await begin(pair);
    for (let i = 0; i < 40 && !found; i++) {
      const g = pair[0].view!.game!;
      if (g.result) break;
      const p = pair[g.turn], you = p.view!.you, version = g.version;
      if (you.can.draw) {
        found = true;
        const other = pair[1 - g.turn];
        await other.no('game:peek', { end: 'top', version }, 'not_your_turn');
        await spec.no('game:peek', { end: 'top', version }, 'not_a_player');
        await p.ok('game:peek', { end: 'top', version });
        const top = p.view!.you.peek!.tile.id;
        assert.deepEqual(leaked(other.view!, [top]), []);
        assert.deepEqual(leaked(spec.view!, [top]), []);
        assert.equal(other.view!.you.peek, null);
        await p.ok('game:peek', { end: 'bottom', version: p.view!.game!.version });
        const bottom = p.view!.you.peek!.tile.id;
        assert.notEqual(top, bottom);
        assert.deepEqual(leaked(other.view!, [top, bottom]), []);
        const again = new Client();
        await again.ok('auth:token', { token: p.token });
        await again.ok('room:join', { code: p.view!.code, as: 'player' });
        assert.equal(again.view!.you.peek!.tile.id, bottom);
        const left = p.view!.game!.boneyard;
        await again.ok('game:draw', { end: 'bottom', version: again.view!.game!.version });
        const after = again.view!;
        assert.equal(after.game!.drawSide, 'bottom');
        assert.equal(after.game!.boneyard, left - 1);
        assert.ok(after.you.hand.some((x) => x.id === bottom));
        assert.equal(after.you.peek, null);
        assert.deepEqual(leaked(other.view!, [bottom]), []);
        if (after.you.can.draw) await again.no('game:draw', { end: 'top', version: after.game!.version }, 'side_locked');
      } else if (you.can.play) await p.ok('game:play', { tileId: you.playable[0].id, end: you.playable[0].ends[0], version });
      else await p.ok('game:pass', { version });
    }
  }
  assert.ok(found, 'no draw happened');
});

test('fawra counts completed rounds, survives reconnect, restarts with a new line-up', async () => {
  const { ps, code } = await table('1v1', 2, { rules: { targetScore: 0 } });
  assert.equal(ps[0].view!.fawra, 0);
  await begin(ps);
  assert.equal(ps[0].view!.fawra, 1);
  await playRound(ps);
  await begin(ps);                              // a new match with the same players
  assert.equal(ps[0].view!.fawra, 2);
  assert.equal(ps[0].view!.game!.round, 1);     // round numbers are independent
  const again = new Client();
  await again.ok('auth:token', { token: ps[1].token });
  await again.ok('room:join', { code, as: 'player' });
  assert.equal(again.view!.fawra, 2);
  await playRound([ps[0], again]);
  await again.ok('room:leave');
  const third = await Client.make('third');
  await third.ok('room:join', { code, as: 'player' });
  await begin([ps[0], third]);
  assert.equal(third.view!.fawra, 1);
});

test('2v2 vote: spectators only, once each, nothing moves until all voted, both losers leave', async () => {
  const { ps, code } = await table('2v2', 4);
  const w = await watchers(code, 3);
  const g = await roundWithLoser(ps);
  const losers = losersOf(ps, '2v2', g.result!.winnerSide!);
  const id = w[0].view!.vote!.id;
  assert.equal(w[0].view!.vote!.total, 3);
  assert.equal(ps[0].view!.vote!.canVote, false);
  await ps[0].no('vote:cast', { id, choice: 'stay' }, 'spectators_only');
  await ps[0].no(g.result!.matchOver ? 'game:start' : 'game:next', g.result!.matchOver ? {} : { version: g.version }, 'vote_open');
  await w[0].ok('vote:cast', { id, choice: 'two' });
  await w[0].no('vote:cast', { id, choice: 'stay' }, 'already_voted');
  await w[1].ok('vote:cast', { id, choice: 'two' });
  assert.equal(w[2].view!.vote!.counts.two, 2);
  assert.equal(w[2].view!.seats.filter(Boolean).length, 4);          // still seated
  await w[2].ok('vote:cast', { id, choice: 'stay' });
  const v = w[2].view!;
  assert.equal(v.vote!.open, false);
  assert.equal(v.vote!.result!.choice, 'two');
  assert.equal(v.seats.filter(Boolean).length, 2);
  assert.equal(v.spectators.length, 5);
  assert.equal(v.game, null);
  await losers[0].no('room:join', { code, as: 'player' }, 'benched');
  await w[0].ok('room:join', { code, as: 'player' });
  await w[1].ok('room:join', { code, as: 'player' });
  assert.equal(w[0].view!.seats.filter(Boolean).length, 4);
});

test('vote for one named loser; a tie keeps everyone', async () => {
  const { ps, code } = await table('1v1v1', 3);
  const w = await watchers(code, 2);
  let g = await roundWithLoser(ps);
  let losers = losersOf(ps, '1v1v1', g.result!.winnerSide!);
  let id = w[0].view!.vote!.id;
  await w[0].ok('vote:cast', { id, choice: 'one', target: losers[0].id });
  await w[1].ok('vote:cast', { id, choice: 'one', target: losers[1].id });       // names tie
  assert.equal(w[0].view!.vote!.result!.choice, 'stay');
  assert.equal(w[0].view!.seats.filter(Boolean).length, 3);

  g = w[0].view!.game!;
  await begin(ps, g.result!.matchOver ? 'game:start' : 'game:next');
  await playRound(ps);
  await sleep(150);
  g = w[0].view!.game!;
  if (g.result!.winnerSide === null) return;
  assert.equal(w[0].view!.fawra, 2);
  losers = losersOf(ps, '1v1v1', g.result!.winnerSide);
  id = w[0].view!.vote!.id;
  await w[0].ok('vote:cast', { id, choice: 'one', target: losers[1].id });
  await w[1].ok('vote:cast', { id, choice: 'one', target: losers[1].id });
  assert.equal(w[0].view!.vote!.result!.removed.length, 1);
  assert.ok(w[0].view!.spectators.some((s) => s.userId === losers[1].id));
  assert.equal(w[0].view!.seats.filter(Boolean).length, 2);
});
