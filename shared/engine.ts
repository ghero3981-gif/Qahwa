// Pure domino rules. The server is the only caller that mutates game state.
export type Mode = '1v1' | '2v2' | '1v1v1';
export type End = 'left' | 'right';
export interface Tile { id: string; a: number; b: number }

export interface Rules {
  firstStarter: 'highest_double' | 'random' | 'seat1';
  nextStarter: 'winner' | 'rotate' | 'highest_double';
  magalli: boolean;
  blockedCompare: 'team_total' | 'lowest_player'; // 2v2 only
  countPartnerPips: boolean;                      // 2v2: winner also collects partner's pips
  scoring: 'losers_total' | 'difference';
  tie: 'no_points' | 'carry';
  targetScore: number;                            // 0 = a single round decides
}

export const DEFAULT_RULES: Rules = {
  firstStarter: 'highest_double', nextStarter: 'winner', magalli: true,
  blockedCompare: 'team_total', countPartnerPips: false, scoring: 'losers_total',
  tie: 'no_points', targetScore: 101,
};

export function sanitizeRules(input: unknown): Rules {
  const i = (input ?? {}) as Record<string, unknown>;
  const pick = <T>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);
  const D = DEFAULT_RULES;
  return {
    firstStarter: pick(i.firstStarter, ['highest_double', 'random', 'seat1'] as const, D.firstStarter),
    nextStarter: pick(i.nextStarter, ['winner', 'rotate', 'highest_double'] as const, D.nextStarter),
    magalli: typeof i.magalli === 'boolean' ? i.magalli : D.magalli,
    blockedCompare: pick(i.blockedCompare, ['team_total', 'lowest_player'] as const, D.blockedCompare),
    countPartnerPips: typeof i.countPartnerPips === 'boolean' ? i.countPartnerPips : D.countPartnerPips,
    scoring: pick(i.scoring, ['losers_total', 'difference'] as const, D.scoring),
    tie: pick(i.tie, ['no_points', 'carry'] as const, D.tie),
    targetScore: pick(i.targetScore, [0, 51, 101, 151, 201] as const, 101),
  };
}

export const seatCount = (m: Mode) => (m === '2v2' ? 4 : m === '1v1v1' ? 3 : 2);
export const handSize = (m: Mode) => (m === '1v1v1' ? 9 : 7);
/** 2v2: seats 0+2 against 1+3. Otherwise every seat is its own side. */
export const sideOf = (m: Mode, seat: number) => (m === '2v2' ? seat % 2 : seat);
export const sideCount = (m: Mode) => (m === '2v2' ? 2 : seatCount(m));

export function fullSet(): Tile[] {
  const out: Tile[] = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) out.push({ id: `${a}-${b}`, a, b });
  return out;
}

/** rand(n) must return an integer in [0, n). */
export function shuffle<T>(items: T[], rand: (n: number) => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export interface RoundResult {
  kind: 'domino' | 'blocked';
  winnerSeat: number | null;   // null when the block is a tie
  winnerSide: number | null;
  points: number;
  pips: number[];              // per seat
  hands: Tile[][];             // shown once the round is over
  matchOver: boolean;
}

/** `a` faces the left end of the chain, `b` faces the right end. */
export interface Placed { a: number; b: number; id: string; seat: number }

export interface Game {
  mode: Mode;
  rules: Rules;
  round: number;
  hands: Tile[][];
  boneyard: Tile[];
  chain: Placed[];
  openerIndex: number;
  turn: number;
  starter: number;
  passes: number;
  scores: number[];            // per side
  carry: number;
  result: RoundResult | null;
  version: number;             // bumps on every accepted action
}

const highestOpening = (hands: Tile[][]) => {
  let best = { seat: 0, rank: -1 };
  hands.forEach((h, seat) => h.forEach((t) => {
    const rank = t.a === t.b ? 100 + t.a : t.a + t.b + t.b / 10;
    if (rank > best.rank) best = { seat, rank };
  }));
  return best.seat;
};

export function deal(mode: Mode, rand: (n: number) => number) {
  let set = fullSet();
  if (mode === '1v1v1') set = set.filter((t) => t.id !== '0-0');
  set = shuffle(set, rand);
  const hands: Tile[][] = [];
  for (let s = 0; s < seatCount(mode); s++) hands.push(set.splice(0, handSize(mode)));
  return { hands, boneyard: set };
}

export function newGame(mode: Mode, rules: Rules, rand: (n: number) => number): Game {
  const { hands, boneyard } = deal(mode, rand);
  const starter = rules.firstStarter === 'seat1' ? 0
    : rules.firstStarter === 'random' ? rand(seatCount(mode)) : highestOpening(hands);
  return {
    mode, rules, round: 1, hands, boneyard, chain: [], openerIndex: 0, turn: starter, starter,
    passes: 0, scores: new Array(sideCount(mode)).fill(0), carry: 0, result: null, version: 1,
  };
}

export function nextRound(g: Game, rand: (n: number) => number): void {
  if (!g.result) throw new GameError('round_not_over');
  if (g.result.matchOver) throw new GameError('match_over');
  const prev = g.result;
  const { hands, boneyard } = deal(g.mode, rand);
  const rotate = (g.starter + 1) % seatCount(g.mode);
  g.starter = g.rules.nextStarter === 'highest_double' ? highestOpening(hands)
    : g.rules.nextStarter === 'winner' && prev.winnerSeat !== null ? prev.winnerSeat : rotate;
  Object.assign(g, { hands, boneyard, chain: [], openerIndex: 0, turn: g.starter, passes: 0, result: null });
  g.round++;
  g.version++;
}

export class GameError extends Error {}

export const ends = (chain: Placed[]) =>
  chain.length ? { left: chain[0].a, right: chain[chain.length - 1].b } : null;

export function validEnds(chain: Placed[], t: Tile): End[] {
  const e = ends(chain);
  if (!e) return ['right'];
  const out: End[] = [];
  if (t.a === e.left || t.b === e.left) out.push('left');
  if (t.a === e.right || t.b === e.right) out.push('right');
  return out;
}

export const hasMove = (g: Game, seat: number) => g.hands[seat].some((t) => validEnds(g.chain, t).length > 0);

/** What the seat on turn may do. Drawing only when nothing is playable; passing only when drawing is impossible. */
export function options(g: Game, seat: number) {
  const mine = !g.result && g.turn === seat;
  const can = mine && hasMove(g, seat);
  return {
    play: can,
    draw: mine && !can && g.boneyard.length > 0,
    pass: mine && !can && g.boneyard.length === 0,
  };
}

function assertTurn(g: Game, seat: number) {
  if (g.result) throw new GameError('round_over');
  if (g.turn !== seat) throw new GameError('not_your_turn');
}

const pipsOf = (h: Tile[]) => h.reduce((s, t) => s + t.a + t.b, 0);

export function play(g: Game, seat: number, tileId: string, end: End): { dominoed: boolean } {
  assertTurn(g, seat);
  const idx = g.hands[seat].findIndex((t) => t.id === tileId);
  if (idx < 0) throw new GameError('tile_not_in_hand');
  const t = g.hands[seat][idx];
  if (!validEnds(g.chain, t).includes(end)) throw new GameError('illegal_move');
  const e = ends(g.chain);
  if (!e) {
    g.chain.push({ id: t.id, a: t.a, b: t.b, seat });
    g.openerIndex = 0;
  } else if (end === 'left') {
    const flip = t.b !== e.left;
    g.chain.unshift({ id: t.id, a: flip ? t.b : t.a, b: flip ? t.a : t.b, seat });
    g.openerIndex++;
  } else {
    const flip = t.a !== e.right;
    g.chain.push({ id: t.id, a: flip ? t.b : t.a, b: flip ? t.a : t.b, seat });
  }
  g.hands[seat].splice(idx, 1);
  g.passes = 0;
  g.version++;
  if (g.hands[seat].length === 0) { finish(g, 'domino', seat); return { dominoed: true }; }
  g.turn = (seat + 1) % seatCount(g.mode);
  if (isBlocked(g)) finish(g, 'blocked', null);
  return { dominoed: false };
}

/** Only the two exposed ends of the boneyard row can be taken. */
export function draw(g: Game, seat: number, side: End): Tile {
  assertTurn(g, seat);
  if (hasMove(g, seat)) throw new GameError('you_have_a_move');
  if (!g.boneyard.length) throw new GameError('boneyard_empty');
  if (side !== 'left' && side !== 'right') throw new GameError('illegal_move');
  const t = side === 'left' ? g.boneyard.shift()! : g.boneyard.pop()!;
  g.hands[seat].push(t);
  g.version++;
  if (isBlocked(g)) finish(g, 'blocked', null);
  return t;
}

export function pass(g: Game, seat: number): void {
  assertTurn(g, seat);
  if (hasMove(g, seat)) throw new GameError('you_have_a_move');
  if (g.boneyard.length) throw new GameError('must_draw');
  g.passes++;
  g.turn = (seat + 1) % seatCount(g.mode);
  g.version++;
}

export const isBlocked = (g: Game) =>
  g.chain.length > 0 && g.boneyard.length === 0 && g.hands.every((_, s) => !hasMove(g, s));

function finish(g: Game, kind: 'domino' | 'blocked', outSeat: number | null) {
  const pips = g.hands.map(pipsOf);
  const sides = sideCount(g.mode);
  const sideTotal = Array.from({ length: sides }, (_, side) =>
    pips.reduce((s, p, seat) => (sideOf(g.mode, seat) === side ? s + p : s), 0));

  let winnerSeat = outSeat;
  let winnerSide = outSeat === null ? null : sideOf(g.mode, outSeat);

  if (kind === 'blocked') {
    // the value compared for each side
    const value = g.mode === '2v2' && g.rules.blockedCompare === 'lowest_player'
      ? sideTotal.map((_, side) => Math.min(...pips.filter((__, seat) => sideOf(g.mode, seat) === side)))
      : sideTotal;
    const min = Math.min(...value);
    const winners = value.flatMap((v, side) => (v === min ? [side] : []));
    if (winners.length === 1) {
      winnerSide = winners[0];
      const seats = pips.map((_, s) => s).filter((s) => sideOf(g.mode, s) === winnerSide);
      winnerSeat = seats.reduce((a, b) => (pips[b] < pips[a] ? b : a));
    }
  }

  let points = 0;
  if (winnerSide !== null) {
    const losers = sideTotal.filter((_, s) => s !== winnerSide);
    const own = sideTotal[winnerSide];
    points = g.rules.scoring === 'difference'
      ? losers.reduce((s, v) => s + Math.max(0, v - own), 0)
      : losers.reduce((s, v) => s + v, 0);
    if (g.mode === '2v2' && g.rules.countPartnerPips && kind === 'domino') points += own;
    points += g.carry;
    g.carry = 0;
    g.scores[winnerSide] += points;
  } else if (g.rules.tie === 'carry') {
    g.carry += Math.min(...sideTotal);
  }

  const matchOver = winnerSide !== null &&
    (g.rules.targetScore === 0 || g.scores[winnerSide] >= g.rules.targetScore);
  g.result = { kind, winnerSeat, winnerSide, points, pips, hands: g.hands.map((h) => h.slice()), matchOver };
}
