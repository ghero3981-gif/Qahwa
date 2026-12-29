import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes, randomInt, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { Server, type Socket } from 'socket.io';
import * as E from '../shared/engine.ts';
import type { Cafe, ChatMsg, Friend, GameView, Profile, RoomSettings, RoomSummary, RoomView } from '../shared/protocol.ts';
import { createStore, type User } from './store.ts';
import { DRINKS, WALK_MS, HANDLE_MS } from '../shared/menu.ts';
import type { Choice, ShuffleView, VoteView, WaiterPhase } from '../shared/protocol.ts';

export interface Timing { shuffle: number; arrive: number; walk: number; handle: number; deliver: number; collect: number; offlineSkip: number }
export const TIMING: Timing = { shuffle: 4500, arrive: 60_000, walk: WALK_MS, handle: HANDLE_MS, deliver: 120_000, collect: 120_000, offlineSkip: 60_000 };

interface Vote {
  id: number; open: boolean; fawra: number; losers: string[]; eligible: string[];
  ballots: Record<string, { choice: Choice; target: string | null }>;
  result: { choice: Choice; removed: string[] } | null;
}
/** A fawra is one completed round of the same line-up; the count survives new matches. */
interface Fawra { session: string; number: number; lineup: string[]; done: boolean }
interface FawraRecord { session: string; number: number; lineup: string[]; at: number; vote: Vote | null }
const BENCH_MS = 30_000;          // voted-off players wait this long so a spectator can take the seat

interface Waiter { id: number; phase: 'scheduled' | WaiterPhase; since: number; orders: Record<string, string | null> }

interface Room {
  code: string; settings: RoomSettings; hostId: string;
  seats: (string | null)[];
  spectators: string[];
  game: E.Game | null;
  lastAction: GameView['lastAction'];
  actionSeq: number;
  requests: { spectator: string; player: string }[];
  grants: { spectator: string; player: string }[];
  chat: ChatMsg[];
  shuffle: (Omit<ShuffleView, 'seat'> & { by: string | null }) | null;
  waiter: Waiter | null;
  fawra: Fawra | null;
  fawraLog: FawraRecord[];
  vote: Vote | null;
  benched: Record<string, number>;       // userId -> may sit again after
  matchLog: { at: number; lineup: string[]; scores: number[]; history: E.RoundRecord[] }[];
  touched: number;
}

const AVATARS = ['☕', '🫖', '🎩', '🕶️', '🧔', '👳', '🧕', '👩', '👨', '👴', '🐪', '🦅'];
const EMOJIS = ['😂', '😎', '🔥', '👏', '😡', '😭', '🤔', '☕', '💪', '🙈', '👀', '❤️'];
const CAFES: Cafe[] = ['shams', 'ahmedy', 'khediwy'];
const rand = (n: number) => randomInt(n);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const code = (len: number) => Array.from({ length: len }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join('');
const clean = (v: unknown, max: number) =>
  String(v ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max);
const hashPass = (pw: string, salt = randomBytes(16).toString('hex')) =>
  new Promise<string>((res, rej) => scrypt(pw, salt, 32, (e, k) => (e ? rej(e) : res(`${salt}:${k.toString('hex')}`))));

class Refuse extends Error {}
const need: (c: unknown, msg: string) => asserts c = (c, msg) => { if (!c) throw new Refuse(msg); };

export async function startServer(opts: { port: number; idleRoomMs?: number; timing?: Partial<Timing>; guestLimit?: number }) {
  const T: Timing = { ...TIMING, ...opts.timing };
  const store = await createStore();
  const users = new Map((await store.loadUsers()).map((u) => [u.id, u]));
  // rooms saved by an earlier version get the new fields filled in
  const upgrade = (r: Room): Room => {
    r.settings.lighting ??= 'asri';
    r.settings.rules = E.sanitizeRules(r.settings.rules);
    if (r.game) { r.game.rules = E.sanitizeRules(r.game.rules); r.game.history ??= []; }
    r.shuffle ??= null;
    r.waiter ??= null;
    r.fawra ??= null; r.fawraLog ??= []; r.vote ??= null; r.benched ??= {}; r.matchLog ??= [];
    if (r.game) { r.game.drawSide ??= null; r.game.peek ??= null; }
    r.touched = Date.now();
    return r;
  };
  const rooms = new Map((await store.loadRooms() as Room[]).map((r) => [r.code, upgrade(r)]));
  const offlineAt = new Map<string, number>();

  const app = express();
  app.disable('x-powered-by');
  app.use((_, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' });
    next();
  });
  app.get('/healthz', (_, res) => { res.send('ok'); });
  const dist = path.resolve(import.meta.dirname, fs.existsSync(path.resolve(import.meta.dirname, '../dist')) ? '../dist' : '.');
  app.use(express.static(dist));
  app.use('/voice', (_, res) => { res.status(204).end(); });   // missing recordings must not fall through to the page
  app.get('/{*any}', (_, res) => { res.sendFile(path.join(dist, 'index.html'), (e) => { if (e) res.status(404).end(); }); });

  const server = http.createServer(app);
  const io = new Server(server, { maxHttpBufferSize: 8_000, pingInterval: 10_000, pingTimeout: 8_000 });

  const socketsOf = new Map<string, Set<Socket>>();   // userId -> live connections
  const online = (id: string) => (socketsOf.get(id)?.size ?? 0) > 0;
  const emitTo = (userId: string, ev: string, data?: unknown) => socketsOf.get(userId)?.forEach((s) => s.emit(ev, data));
  const roomOf = (userId: string) =>
    [...rooms.values()].find((r) => r.seats.includes(userId) || r.spectators.includes(userId));
  const members = (r: Room) => [...r.seats.filter((x): x is string => !!x), ...r.spectators];

  const profile = (u: User): Profile => ({
    id: u.id, name: u.name, avatar: u.avatar, friendCode: u.friendCode, registered: !!u.username, stats: u.stats,
  });
  const playing = (r: Room) => !!r.shuffle || (!!r.game && !r.game.result?.matchOver);

  function waiterView(r: Room, userId: string): RoomView['waiter'] {
    const w = r.waiter;
    if (!w || w.phase === 'scheduled') return null;
    const open = w.phase === 'coming' || w.phase === 'ordering';
    return {
      id: w.id, phase: w.phase, since: w.since,
      status: r.seats.map((id) => (!id || !(id in w.orders) ? 'pending' : w.orders[id] ? 'ordered' : 'none')),
      mine: w.orders[userId] ?? null,
      drinks: open ? [] : r.seats.flatMap((id, seat) => (id && w.orders[id] ? [{ seat, drink: w.orders[id]! }] : [])),
    };
  }

  function view(r: Room, userId: string): RoomView {
    const g = r.game;
    const seat = r.seats.indexOf(userId);
    const who = (id: string) => ({ userId: id, name: users.get(id)!.name, avatar: users.get(id)!.avatar });
    const isSpectator = r.spectators.includes(userId);
    return {
      code: r.code, settings: r.settings, hostId: r.hostId,
      seats: r.seats.map((id, i) => id ? { ...who(id), online: online(id), tiles: g?.hands[i]?.length ?? 0 } : null),
      spectators: r.spectators.map(who),
      game: g ? {
        round: g.round, chain: g.chain, openerIndex: g.openerIndex, turn: g.turn, scores: g.scores,
        history: g.history, drawSide: g.drawSide, boneyard: g.boneyard.length, version: g.version, result: g.result, carry: g.carry, lastAction: r.lastAction,
      } : null,
      shuffle: r.shuffle ? {
        id: r.shuffle.id, state: r.shuffle.state, startAt: r.shuffle.startAt, until: r.shuffle.until,
        seat: r.shuffle.by ? r.seats.indexOf(r.shuffle.by) : null,
      } : null,
      waiter: waiterView(r, userId),
      fawra: r.fawra?.number ?? 0,
      vote: voteView(r, userId),
      now: Date.now(),
      you: {
        userId, seat: seat >= 0 ? seat : null,
        hand: g && seat >= 0 ? g.hands[seat] : [],
        peek: g?.peek && g.peek.seat === seat && !g.result ? { side: g.peek.side, tile: E.pileEnd(g, g.peek.side) } : null,
        can: g && seat >= 0 ? E.options(g, seat) : { play: false, draw: false, pass: false },
        playable: g && seat >= 0 && !g.result && g.turn === seat
          ? g.hands[seat].map((t) => ({ id: t.id, ends: E.validEnds(g.chain, t) })).filter((p) => p.ends.length)
          : [],
        revealed: g && isSpectator ? r.grants.filter((x) => x.spectator === userId)
          .map((x) => r.seats.indexOf(x.player)).filter((s) => s >= 0).map((s) => ({ seat: s, hand: g.hands[s] })) : [],
        requested: r.requests.filter((x) => x.spectator === userId).map((x) => r.seats.indexOf(x.player)),
        incoming: r.requests.filter((x) => x.player === userId).map((x) => who(x.spectator)),
        watching: r.grants.filter((x) => x.player === userId).map((x) => who(x.spectator)),
      },
    };
  }

  // ---- fawra and spectator voting ----
  function voteView(r: Room, userId: string): VoteView | null {
    const v = r.vote;
    if (!v) return null;
    const name = (id: string) => users.get(id)!.name;
    const ballots = Object.values(v.ballots);
    return {
      id: v.id, open: v.open, fawra: v.fawra,
      losers: v.losers.map((id) => ({ userId: id, name: name(id) })),
      counts: { one: 0, two: 0, stay: 0, ...Object.fromEntries((['one', 'two', 'stay'] as const).map((c) => [c, ballots.filter((b) => b.choice === c).length])) },
      targets: Object.fromEntries(v.losers.map((id) => [id, ballots.filter((b) => b.choice === 'one' && b.target === id).length])),
      voted: ballots.length, total: v.eligible.length,
      canVote: v.open && v.eligible.includes(userId) && !v.ballots[userId],
      mine: v.ballots[userId] ?? null,
      result: v.result && { choice: v.result.choice, removed: v.result.removed.map(name) },
    };
  }

  /** Called once, when a round ends. */
  function completeFawra(r: Room) {
    const g = r.game!, res = g.result!;
    if (!r.fawra) return;
    r.fawra.done = true;
    const losers = res.winnerSide === null ? []
      : r.seats.filter((_, seat) => E.sideOf(g.mode, seat) !== res.winnerSide) as string[];
    const eligible = r.spectators.filter(online);
    r.vote = losers.length && eligible.length
      ? { id: ++r.actionSeq, open: true, fawra: r.fawra.number, losers, eligible, ballots: {}, result: null } : null;
    r.fawraLog = [...r.fawraLog, { session: r.fawra.session, number: r.fawra.number, lineup: r.fawra.lineup, at: Date.now(), vote: r.vote }].slice(-100);
  }

  /** Closes the vote once every eligible spectator has voted. A tie at any step means nobody leaves. */
  function settleVote(r: Room): boolean {
    const v = r.vote;
    if (!v?.open) return false;
    const before = v.eligible.length;
    v.eligible = v.eligible.filter((id) => r.spectators.includes(id)
      && (online(id) || !!v.ballots[id] || Date.now() - (offlineAt.get(id) ?? Date.now()) < T.offlineSkip));
    for (const id of Object.keys(v.ballots)) if (!v.eligible.includes(id)) delete v.ballots[id];
    if (v.eligible.some((id) => !v.ballots[id])) return v.eligible.length !== before;

    const ballots = Object.values(v.ballots);
    const winnerOf = <T,>(items: T[]): T | null => {
      const n = new Map<T, number>();
      items.forEach((x) => n.set(x, (n.get(x) ?? 0) + 1));
      const top = Math.max(0, ...n.values());
      const best = [...n].filter(([, c]) => c === top);
      return best.length === 1 ? best[0][0] : null;
    };
    let choice: Choice = winnerOf(ballots.map((b) => b.choice)) ?? 'stay';
    let removed: string[] = [];
    if (choice === 'two') removed = v.losers;
    if (choice === 'one') {
      const target = winnerOf(ballots.filter((b) => b.choice === 'one').map((b) => b.target!));
      if (target) removed = [target]; else choice = 'stay';
    }
    removed = removed.filter((id) => r.seats.includes(id));
    v.open = false;
    v.result = { choice, removed };
    if (removed.length) benchPlayers(r, removed);
    return true;
  }

  /** New line-up: the match ends (kept in the log), the removed players move to the spectators. */
  function benchPlayers(r: Room, removed: string[]) {
    if (r.game) r.matchLog = [...r.matchLog, { at: Date.now(), lineup: r.seats.slice() as string[], scores: r.game.scores, history: r.game.history }].slice(-20);
    r.game = null; r.shuffle = null; r.waiter = null; r.lastAction = null; r.fawra = null; r.grants = []; r.requests = [];
    for (const id of removed) {
      r.seats[r.seats.indexOf(id)] = null;
      r.spectators.push(id);
      r.benched[id] = Date.now() + BENCH_MS;
    }
  }

  function sync(r: Room) {
    r.touched = Date.now();
    store.saveRoom(r.code, r);
    for (const id of members(r)) emitTo(id, 'room', view(r, id));
  }

  const summary = (r: Room): RoomSummary => ({
    code: r.code, name: r.settings.name, mode: r.settings.mode, cafe: r.settings.cafe,
    players: r.seats.filter(Boolean).length, seats: r.seats.length, spectators: r.spectators.length,
    maxSpectators: r.settings.maxSpectators, allowSpectators: r.settings.allowSpectators, playing: playing(r),
  });

  const dropViewing = (r: Room, id: string) => {
    r.requests = r.requests.filter((x) => x.spectator !== id && x.player !== id);
    r.grants = r.grants.filter((x) => x.spectator !== id && x.player !== id);
  };

  function removeFromRoom(r: Room, id: string) {
    const seat = r.seats.indexOf(id);
    if (seat >= 0) {
      r.seats[seat] = null;
      // a player who walks out ends the match for everyone
      if (playing(r)) io.to(r.code).emit('notice', 'match_abandoned');
      r.game = null; r.shuffle = null; r.waiter = null; r.lastAction = null; r.grants = []; r.requests = [];
      r.fawra = null; r.vote = null;
    }
    r.spectators = r.spectators.filter((x) => x !== id);
    dropViewing(r, id);
    socketsOf.get(id)?.forEach((s) => s.leave(r.code));
    emitTo(id, 'room', null);
    io.to(r.code).emit('presence', { type: 'leave', name: users.get(id)!.name });
    if (r.hostId === id) r.hostId = r.seats.find(Boolean) ?? r.spectators[0] ?? id;
    if (!members(r).length) { rooms.delete(r.code); store.deleteRoom(r.code); } else sync(r);
  }

  function enter(r: Room, userId: string, as: 'player' | 'spectator', wanted?: number) {
    const current = roomOf(userId);
    if (current && current !== r) removeFromRoom(current, userId);
    const already = r.seats.includes(userId) || r.spectators.includes(userId);
    if (r.seats.includes(userId)) { /* a seated player cannot become a spectator of the same table */ }
    else if (as === 'player') {
      need(!playing(r), 'match_in_progress');
      need(!((r.benched[userId] ?? 0) > Date.now()), 'benched');
      const seat = Number.isInteger(wanted) && r.seats[wanted!] === null ? wanted! : r.seats.indexOf(null);
      need(seat >= 0, 'room_full');
      r.spectators = r.spectators.filter((x) => x !== userId);
      dropViewing(r, userId);
      r.seats[seat] = userId;
      r.game = null; r.lastAction = null; r.waiter = null; r.vote = null;
    } else if (!r.spectators.includes(userId)) {
      need(r.settings.allowSpectators, 'no_spectators');
      need(r.spectators.length < r.settings.maxSpectators, 'spectators_full');
      r.spectators.push(userId);
    }
    socketsOf.get(userId)?.forEach((s) => s.join(r.code));
    if (!already) io.to(r.code).emit('presence', { type: 'join', name: users.get(userId)!.name, userId });
    sync(r);
    for (const m of chatFor(r, userId)) emitTo(userId, 'chat', m);
  }

  const chatFor = (r: Room, id: string) => r.chat.filter((m) => m.channel === 'table' || r.spectators.includes(id));

  function createRoom(userId: string, s: Partial<RoomSettings>): Room {
    need(rooms.size < 2000, 'server_full');
    need(s.mode === '1v1' || s.mode === '2v2' || s.mode === '1v1v1', 'bad_request');
    let c = code(6);
    while (rooms.has(c)) c = code(6);
    const settings: RoomSettings = {
      name: clean(s.name, 30) || `ترابيزة ${users.get(userId)!.name}`,
      mode: s.mode, cafe: CAFES.includes(s.cafe!) ? s.cafe! : 'shams',
      lighting: s.lighting === 'sahranin' ? 'sahranin' : 'asri', isPublic: s.isPublic !== false,
      allowSpectators: s.allowSpectators !== false,
      maxSpectators: Math.min(50, Math.max(0, Math.floor(Number(s.maxSpectators ?? 10)) || 0)),
      allowTileRequests: s.allowTileRequests !== false,
      rules: E.sanitizeRules(s.rules),
    };
    const r: Room = {
      code: c, settings, hostId: userId, seats: new Array(E.seatCount(settings.mode)).fill(null),
      spectators: [], game: null, lastAction: null, actionSeq: 0, requests: [], grants: [], chat: [], shuffle: null, waiter: null, fawra: null, fawraLog: [], vote: null, benched: {}, matchLog: [], touched: Date.now(),
    };
    rooms.set(c, r);
    return r;
  }

  function friendsOf(u: User) {
    const to = (id: string): Friend | null => {
      const f = users.get(id);
      if (!f) return null;
      const r = online(id) ? roomOf(id) : undefined;
      return { id, name: f.name, avatar: f.avatar, friendCode: f.friendCode, online: online(id), room: r?.settings.isPublic ? r.code : null };
    };
    return { friends: u.friends.map(to).filter(Boolean), requests: u.requests.map(to).filter(Boolean) };
  }

  function recordStats(r: Room) {
    const res = r.game!.result!;
    r.seats.forEach((id, seat) => {
      const u = users.get(id!)!;
      if (res.kind === 'domino' && res.winnerSeat === seat) u.stats.dominos++;
      if (res.matchOver) {
        u.stats.games++;
        if (E.sideOf(r.game!.mode, seat) === res.winnerSide) u.stats.wins++;
        u.stats.points += r.game!.scores[E.sideOf(r.game!.mode, seat)];
      }
      store.saveUser(u);
      emitTo(u.id, 'profile', profile(u));
    });
  }

  const afterAction = (r: Room) => {
    if (r.game!.result) { recordStats(r); completeFawra(r); }
    if (r.game!.result?.matchOver) { r.grants = []; r.requests = []; }   // viewing permission ends with the match
    sync(r);
  };

  // ---- shuffle and waiter: everything runs off server timestamps, so restarts resume correctly ----
  const askForShuffle = (r: Room) => { r.shuffle = { id: ++r.actionSeq, state: 'waiting', by: null, startAt: 0, until: 0 }; };

  /** The deal happens here, from the server's own random source. The shuffle animation has no input into it. */
  function dealRound(r: Room) {
    r.shuffle = null;
    r.vote = null; r.benched = {};
    const lineup = (r.seats as string[]).slice().sort();
    if (r.fawra?.lineup.join() !== lineup.join()) r.fawra = { session: randomUUID(), number: 1, lineup, done: false };
    else if (r.fawra.done) { r.fawra.number++; r.fawra.done = false; }
    if (r.game) E.nextRound(r.game, rand);
    else r.game = E.newGame(r.settings.mode, r.settings.rules, rand);
    r.lastAction = { n: ++r.actionSeq, type: 'start', seat: r.game.turn };
    r.waiter ??= { id: ++r.actionSeq, phase: 'scheduled', since: Date.now(), orders: {} };
  }

  function advanceWaiter(r: Room, now: number): boolean {
    const w = r.waiter;
    if (!w) return false;
    const to = (phase: Waiter['phase'], since: number) => { w.phase = phase; w.since = since; return true; };
    const age = now - w.since;
    const anyDrink = Object.values(w.orders).some(Boolean);
    switch (w.phase) {
      case 'scheduled': return age >= T.arrive && to('coming', w.since + T.arrive);
      case 'coming': return age >= T.walk && to('ordering', w.since + T.walk);
      case 'ordering': {
        const done = r.seats.every((id) => !id || id in w.orders
          || (!online(id) && now - (offlineAt.get(id) ?? now) >= T.offlineSkip));
        return done && Object.keys(w.orders).length > 0 && to('leaving', now);
      }
      case 'leaving':
        if (!anyDrink) { if (age < T.walk) return false; r.waiter = null; return true; }
        return age >= T.deliver && to('serving', w.since + T.deliver);
      case 'serving': return age >= T.walk + T.handle && to('drinking', w.since + T.walk + T.handle);
      case 'drinking': return age >= T.collect && to('collecting', w.since + T.collect);
      case 'collecting':
        if (age < 2 * T.walk + T.handle) return false;     // walk in, pick up, walk away
        r.waiter = null; return true;
    }
  }

  const ticker = setInterval(() => {
    const now = Date.now();
    for (const r of rooms.values()) {
      let changed = false;
      if (r.shuffle?.state === 'animating' && now >= r.shuffle.until) { dealRound(r); changed = true; }
      if (advanceWaiter(r, now)) changed = true;
      if (settleVote(r)) changed = true;
      if (changed) sync(r);
    }
  }, Math.max(20, Math.min(200, T.walk / 4)));

  // ---- connections -------------------------------------------------------
  const attempts = new Map<string, { n: number; at: number }>();
  const limited = (key: string, max: number, ms: number) => {
    const now = Date.now();
    const a = attempts.get(key);
    if (!a || now - a.at > ms) { attempts.set(key, { n: 1, at: now }); return false; }
    return ++a.n > max;
  };
  const clientIp = (s: Socket) =>
    String(s.handshake.headers['x-forwarded-for'] ?? '').split(',').pop()!.trim() || s.handshake.address;

  io.on('connection', (socket) => {
    let me: User | null = null;
    const ip = clientIp(socket);

    type Ack = (r: Record<string, unknown>) => void;
    const on = (ev: string, fn: (data: any) => unknown, needsUser = true) => {
      socket.on(ev, async (data: unknown, ack?: Ack) => {
        const reply: Ack = typeof ack === 'function' ? ack : () => {};
        try {
          need(!limited(`ev:${socket.id}`, 80, 5000), 'slow_down');
          need(!needsUser || me, 'not_signed_in');
          const out = await fn(data && typeof data === 'object' ? data : {});
          reply({ ok: true, ...(out as object) });
        } catch (e) {
          if (e instanceof Refuse || e instanceof E.GameError) reply({ ok: false, error: e.message });
          else { console.error(ev, e); reply({ ok: false, error: 'server_error' }); }
        }
      });
    };

    const attach = (u: User) => {
      me = u;
      if (!socketsOf.has(u.id)) socketsOf.set(u.id, new Set());
      socketsOf.get(u.id)!.add(socket);
      offlineAt.delete(u.id);
      const r = roomOf(u.id);
      if (r) {
        socket.join(r.code);
        sync(r);
        chatFor(r, u.id).forEach((m) => socket.emit('chat', m));
      } else socket.emit('room', null);
    };
    const detach = () => {
      if (!me) return;
      const id = me.id;
      socketsOf.get(id)?.delete(socket);
      me = null;
      if (online(id)) return;
      socketsOf.delete(id);
      offlineAt.set(id, Date.now());
      const r = roomOf(id);
      if (r) { if (r.spectators.includes(id)) dropViewing(r, id); sync(r); }
    };
    const newToken = (u: User) => { const t = randomBytes(32).toString('hex'); u.tokenHash = sha(t); return t; };

    on('auth:guest', ({ name, avatar }) => {
      need(!limited(`guest:${ip}`, opts.guestLimit ?? 30, 600_000), 'slow_down');
      let fc = code(8);
      while ([...users.values()].some((u) => u.friendCode === fc)) fc = code(8);
      const u: User = {
        id: randomUUID(), name: clean(name, 20) || `ضيف ${1000 + rand(9000)}`,
        avatar: AVATARS.includes(avatar) ? avatar : AVATARS[0], tokenHash: '', friendCode: fc,
        username: null, passHash: null, friends: [], requests: [], stats: { games: 0, wins: 0, dominos: 0, points: 0 },
      };
      const token = newToken(u);
      users.set(u.id, u); store.saveUser(u);
      detach(); attach(u);
      return { token, profile: profile(u) };
    }, false);

    on('auth:token', ({ token }) => {
      need(typeof token === 'string', 'bad_request');
      const h = sha(token);
      const u = [...users.values()].find((x) => x.tokenHash === h);
      need(u, 'bad_token');
      detach(); attach(u);
      return { profile: profile(u) };
    }, false);

    on('auth:register', async ({ username, password }) => {
      const name = clean(username, 24).toLowerCase();
      need(name.length >= 3, 'username_short');
      need(typeof password === 'string' && password.length >= 8 && password.length <= 100, 'password_short');
      need(!me!.username, 'already_registered');
      const passHash = await hashPass(password);
      need(![...users.values()].some((u) => u.username === name), 'username_taken');
      me!.username = name; me!.passHash = passHash;
      store.saveUser(me!);
      return { profile: profile(me!) };
    });

    on('auth:login', async ({ username, password }) => {
      need(!limited(`login:${ip}`, 10, 300_000), 'slow_down');
      const name = clean(username, 24).toLowerCase();
      const u = [...users.values()].find((x) => x.username === name);
      need(u?.passHash && typeof password === 'string' && password.length <= 100, 'bad_login');
      const [salt] = u.passHash.split(':');
      const got = await hashPass(password, salt);
      need(timingSafeEqual(Buffer.from(got), Buffer.from(u.passHash)), 'bad_login');
      const token = newToken(u); store.saveUser(u);    // signs out the previous device
      socketsOf.get(u.id)?.forEach((s) => { if (s !== socket) s.disconnect(true); });
      detach(); attach(u);
      return { token, profile: profile(u) };
    }, false);

    on('profile:update', ({ name, avatar }) => {
      me!.name = clean(name, 20) || me!.name;
      if (AVATARS.includes(avatar)) me!.avatar = avatar;
      store.saveUser(me!);
      const r = roomOf(me!.id); if (r) sync(r);
      return { profile: profile(me!) };
    });

    // ---- rooms -----------------------------------------------------------
    on('rooms:list', () => ({ rooms: [...rooms.values()].filter((r) => r.settings.isPublic && members(r).some(online)).slice(0, 100).map(summary) }));
    on('room:preview', (d) => {
      const r = rooms.get(clean(d.code, 6).toUpperCase());
      need(r, 'no_such_room');
      return { room: summary(r) };
    });
    on('room:create', (d) => {
      need(!limited(`create:${me!.id}`, 10, 60_000), 'slow_down');
      const r = createRoom(me!.id, d);
      enter(r, me!.id, 'player');
      return { code: r.code };
    });
    on('room:quick', ({ mode }) => {
      const open = [...rooms.values()].find((r) => r.settings.isPublic && r.settings.mode === mode && !playing(r)
        && r.seats.includes(null) && r.seats.some((id) => id && online(id)));
      const r = open ?? createRoom(me!.id, { mode, isPublic: true });
      enter(r, me!.id, 'player');
      return { code: r.code };
    });
    on('room:join', (d) => {
      need(!limited(`join:${me!.id}`, 30, 60_000), 'slow_down');
      const r = rooms.get(clean(d.code, 6).toUpperCase());
      need(r, 'no_such_room');
      enter(r, me!.id, d.as === 'spectator' ? 'spectator' : 'player', d.seat);
      return { code: r.code };
    });
    const myRoom = () => { const r = roomOf(me!.id); need(r, 'not_in_room'); return r; };
    on('room:leave', () => { removeFromRoom(myRoom(), me!.id); });
    on('room:seat', ({ seat }) => {
      const r = myRoom();
      need(!playing(r), 'match_in_progress');
      const from = r.seats.indexOf(me!.id);
      need(from >= 0 && Number.isInteger(seat) && seat >= 0 && seat < r.seats.length && r.seats[seat] === null, 'seat_taken');
      r.seats[seat] = me!.id; r.seats[from] = null; r.game = null; r.waiter = null; sync(r);
    });
    on('room:kick', ({ userId }) => {
      const r = myRoom();
      need(r.hostId === me!.id && userId !== me!.id && members(r).includes(userId), 'not_allowed');
      need(!playing(r) || r.spectators.includes(userId) || !online(userId), 'not_allowed');
      removeFromRoom(r, userId);
    });

    // ---- game ------------------------------------------------------------
    const seatOf = (r: Room) => { const s = r.seats.indexOf(me!.id); need(s >= 0, 'not_a_player'); return s; };
    const fresh = (r: Room, version: unknown) => {
      need(r.game, 'no_game');
      need(version === r.game.version, 'stale');       // rejects double taps and replays
      return r.game;
    };
    on('game:start', () => {
      const r = myRoom();
      need(r.hostId === me!.id, 'host_only');
      need(!playing(r), 'match_in_progress');
      need(!r.vote?.open, 'vote_open');
      need(r.seats.every((id) => id && online(id)), 'waiting_for_players');
      r.game = null; r.lastAction = null; r.grants = []; r.requests = [];
      askForShuffle(r);
      sync(r);
    });
    on('game:next', ({ version }) => {
      const r = myRoom(); seatOf(r);
      const g = fresh(r, version);
      need(!r.shuffle, 'stale');
      need(g.result, 'round_not_over');
      need(!g.result.matchOver, 'match_over');
      need(!r.vote?.open, 'vote_open');
      need(r.seats.every(Boolean), 'waiting_for_players');
      r.vote = null;
      askForShuffle(r);
      sync(r);
    });
    on('game:shuffle', ({ id }) => {
      const r = myRoom(); seatOf(r);
      // check and claim in one synchronous step: only the first request can win
      need(r.shuffle && r.shuffle.id === id, 'stale');
      need(r.shuffle.state === 'waiting', 'already_shuffling');
      const now = Date.now();
      Object.assign(r.shuffle, { state: 'animating', by: me!.id, startAt: now, until: now + T.shuffle });
      sync(r);
    });
    on('waiter:order', ({ id, drink }) => {
      const r = myRoom(); seatOf(r);                        // spectators stop here
      const w = r.waiter;
      need(w && w.id === id && w.phase === 'ordering', 'ordering_closed');
      need(drink === null || (typeof drink === 'string' && Object.hasOwn(DRINKS, drink)), 'bad_request');
      need(!(me!.id in w.orders), 'already_ordered');
      w.orders[me!.id] = drink;
      advanceWaiter(r, Date.now());
      sync(r);
    });
    on('game:play', ({ tileId, end, raz3, version }) => {
      const r = myRoom(); const seat = seatOf(r); const g = fresh(r, version);
      need(end === 'left' || end === 'right', 'illegal_move');
      const { dominoed } = E.play(g, seat, String(tileId), end);
      r.lastAction = { n: ++r.actionSeq, type: 'play', seat, tileId, end, raz3: raz3 === true, domina: dominoed };
      afterAction(r);
    });
    on('game:peek', ({ end, version }) => {
      const r = myRoom(); const seat = seatOf(r); const g = fresh(r, version);
      E.peek(g, seat, end);                                  // the value only travels in this player's own view
      sync(r);
    });
    on('vote:cast', ({ id, choice, target }) => {
      const r = myRoom();
      const v = r.vote;
      need(r.spectators.includes(me!.id), 'spectators_only');
      need(v && v.open && v.id === id, 'vote_closed');
      need(v.eligible.includes(me!.id), 'spectators_only');
      need(!v.ballots[me!.id], 'already_voted');
      need(choice === 'stay' || choice === 'one' || (choice === 'two' && v.losers.length === 2), 'bad_request');
      const who = choice !== 'one' ? null : v.losers.length === 1 ? v.losers[0] : String(target);
      need(who === null || v.losers.includes(who), 'bad_request');
      v.ballots[me!.id] = { choice, target: who };
      settleVote(r);
      sync(r);
    });
    on('game:draw', ({ end, version }) => {
      const r = myRoom(); const seat = seatOf(r); const g = fresh(r, version);
      E.draw(g, seat, end);                                  // the tile value only travels in the drawer's own view
      r.lastAction = { n: ++r.actionSeq, type: 'draw', seat, end };
      afterAction(r);
    });
    on('game:pass', ({ version }) => {
      const r = myRoom(); const seat = seatOf(r); const g = fresh(r, version);
      E.pass(g, seat);
      r.lastAction = { n: ++r.actionSeq, type: 'pass', seat };
      afterAction(r);
    });

    // ---- private tile reveal ---------------------------------------------
    on('reveal:request', ({ seat }) => {
      const r = myRoom();
      need(r.spectators.includes(me!.id), 'spectators_only');
      need(r.settings.allowTileRequests, 'requests_disabled');
      need(playing(r), 'no_game');
      const player = r.seats[seat as number];
      need(player, 'bad_request');
      const same = (x: { spectator: string; player: string }) => x.spectator === me!.id && x.player === player;
      need(!r.grants.some(same) && !r.requests.some(same), 'already_requested');
      need(!limited(`reveal:${me!.id}`, 6, 60_000), 'slow_down');
      r.requests.push({ spectator: me!.id, player });
      emitTo(player, 'notice', 'reveal_request');
      sync(r);
    });
    on('reveal:answer', ({ userId, accept }) => {
      const r = myRoom(); seatOf(r);
      const i = r.requests.findIndex((x) => x.spectator === userId && x.player === me!.id);
      need(i >= 0, 'no_request');
      const [req] = r.requests.splice(i, 1);
      if (accept === true) r.grants.push(req);
      emitTo(req.spectator, 'notice', accept === true ? 'reveal_accepted' : 'reveal_rejected');
      sync(r);
    });
    on('reveal:revoke', ({ userId }) => {
      const r = myRoom(); seatOf(r);
      r.grants = r.grants.filter((x) => !(x.player === me!.id && x.spectator === userId));
      sync(r);
    });

    // ---- chat, friends ---------------------------------------------------
    on('chat:send', ({ text, emoji }) => {
      const r = myRoom();
      need(!limited(`chat:${me!.id}`, 8, 10_000), 'slow_down');
      const isEmoji = emoji === true;
      const body = isEmoji ? (EMOJIS.includes(text) ? text : '') : clean(text, 200);
      need(body, 'empty');
      // spectators talk among themselves so nobody can coach a player
      const channel = r.spectators.includes(me!.id) ? 'spectators' : 'table';
      const msg: ChatMsg = { id: Date.now() * 100 + rand(100), from: me!.name, avatar: me!.avatar, text: body, channel, emoji: isEmoji };
      r.chat = [...r.chat, msg].slice(-50);
      store.saveRoom(r.code, r);
      for (const id of channel === 'table' ? members(r) : r.spectators) emitTo(id, 'chat', msg);
    });
    on('friends:list', () => friendsOf(me!));
    on('friends:add', ({ friendCode }) => {
      need(!limited(`friend:${me!.id}`, 15, 60_000), 'slow_down');
      const f = [...users.values()].find((u) => u.friendCode === clean(friendCode, 8).toUpperCase());
      need(f && f.id !== me!.id, 'no_such_player');
      if (!f.friends.includes(me!.id) && !f.requests.includes(me!.id)) {
        f.requests = [...f.requests, me!.id].slice(-50); store.saveUser(f); emitTo(f.id, 'notice', 'friend_request');
      }
      return friendsOf(me!);
    });
    on('friends:answer', ({ id, accept }) => {
      need(me!.requests.includes(id), 'no_request');
      me!.requests = me!.requests.filter((x) => x !== id);
      const f = users.get(id);
      if (accept === true && f) {
        me!.friends = [...new Set([...me!.friends, id])]; f.friends = [...new Set([...f.friends, me!.id])];
        store.saveUser(f);
      }
      store.saveUser(me!);
      return friendsOf(me!);
    });
    on('friends:invite', ({ id }) => {
      const r = myRoom();
      need(me!.friends.includes(id) && online(id), 'not_online');
      need(!limited(`invite:${me!.id}:${id}`, 3, 60_000), 'slow_down');
      emitTo(id, 'invite', { code: r.code, from: me!.name, room: r.settings.name });
    });

    socket.on('disconnect', detach);
  });

  const idle = opts.idleRoomMs ?? 15 * 60_000;
  const sweeper = setInterval(() => {
    for (const r of rooms.values()) {
      if (members(r).some(online)) r.touched = Date.now();
      else if (Date.now() - r.touched > idle) { rooms.delete(r.code); store.deleteRoom(r.code); }
    }
    for (const [k, a] of attempts) if (Date.now() - a.at > 600_000) attempts.delete(k);
  }, Math.min(30_000, idle));

  await new Promise<void>((res) => server.listen(opts.port, res));
  return {
    server,
    rooms,
    close: async () => {
      clearInterval(sweeper);
      clearInterval(ticker);
      io.disconnectSockets(true);
      await new Promise<void>((res) => io.close(() => res()));
      await store.close();
    },
  };
}
