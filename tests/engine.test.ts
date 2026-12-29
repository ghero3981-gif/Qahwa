import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import * as E from '../shared/engine.ts';
import { layoutChain } from '../shared/layout.ts';

const rand = (n: number) => randomInt(n);
const T = (s: string): E.Tile => { const [a, b] = s.split('-').map(Number); return { id: s, a, b }; };
const rig = (mode: E.Mode, hands: string[][], boneyard: string[] = [], rules: Partial<E.Rules> = {}) => {
  const g = E.newGame(mode, { ...E.DEFAULT_RULES, ...rules }, rand);
  g.hands = hands.map((h) => h.map(T)); g.boneyard = boneyard.map(T); g.turn = 0; g.starter = 0;
  return g;
};

test('set has 28 unique tiles', () => assert.equal(new Set(E.fullSet().map((t) => t.id)).size, 28));

test('distribution per mode', () => {
  for (let i = 0; i < 200; i++) {
    for (const [mode, n, size, left] of [['1v1', 2, 7, 14], ['2v2', 4, 7, 0], ['1v1v1', 3, 9, 0]] as const) {
      const d = E.deal(mode, rand);
      assert.equal(d.hands.length, n);
      d.hands.forEach((h) => assert.equal(h.length, size));
      assert.equal(d.boneyard.length, left);
      const all = [...d.hands.flat(), ...d.boneyard].map((t) => t.id);
      assert.equal(new Set(all).size, mode === '1v1v1' ? 27 : 28);
      if (mode === '1v1v1') assert.ok(!all.includes('0-0'));
    }
  }
});

test('draw only from ends, only without a move; pass only after boneyard is empty', () => {
  const g = rig('1v1', [['6-6', '1-1'], ['2-2', '3-3']], ['4-4', '5-5', '0-6']);
  E.play(g, 0, '6-6', 'right'); g.turn = 1;
  assert.throws(() => E.pass(g, 1), /must_draw/);
  assert.throws(() => E.draw(g, 1, 'middle' as E.Pile), /illegal_move/);
  assert.equal(E.draw(g, 1, 'top').id, '4-4');
  assert.equal(E.draw(g, 1, 'top').id, '5-5');
  assert.throws(() => E.draw(g, 1, 'bottom'), /side_locked/);
});

test('a single playable tile is never auto-played and blocks MAGALLI', () => {
  const g = rig('2v2', [['6-6', '1-2'], ['6-1', '3-3'], ['2-2'], ['4-4']]);
  E.play(g, 0, '6-6', 'right');
  assert.equal(g.hands[1].length, 2);
  assert.equal(g.turn, 1);
  assert.deepEqual(E.options(g, 1), { play: true, draw: false, pass: false });
  assert.throws(() => E.pass(g, 1), /you_have_a_move/);
});

test('illegal moves are rejected', () => {
  const g = rig('1v1', [['6-6', '1-1'], ['2-2', '6-5']]);
  assert.throws(() => E.play(g, 1, '2-2', 'right'), /not_your_turn/);
  assert.throws(() => E.play(g, 0, '2-2', 'right'), /tile_not_in_hand/);
  E.play(g, 0, '6-6', 'right');
  assert.throws(() => E.play(g, 1, '2-2', 'left'), /illegal_move/);
});

test('tiles are oriented to match', () => {
  const g = rig('1v1', [['3-4', '1-5', '0-0'], ['4-5', '1-3', '0-0']]);
  E.play(g, 0, '3-4', 'right'); E.play(g, 1, '4-5', 'right'); E.play(g, 0, '1-5', 'right'); E.play(g, 1, '1-3', 'left');
  assert.deepEqual(g.chain.map((c) => `${c.a}${c.b}`), ['13', '34', '45', '51']);
});

test('domino wins and scores; block and tie', () => {
  const g = rig('1v1', [['6-6'], ['5-5', '1-0']]);
  E.play(g, 0, '6-6', 'right');
  assert.equal(g.result!.kind, 'domino');
  assert.equal(g.result!.points, 11);

  const b = rig('1v1', [['6-6', '1-1'], ['2-2', '0-1']]);
  E.play(b, 0, '6-6', 'right');
  assert.equal(b.result!.kind, 'blocked');
  assert.equal(b.result!.winnerSeat, 0); // 2 pips against 5

  const t = rig('1v1', [['6-6', '1-1'], ['2-0', '0-0']]);
  E.play(t, 0, '6-6', 'right');
  assert.equal(t.result!.winnerSide, null);
  assert.equal(t.result!.points, 0);
});

test('random full matches always terminate and conserve tiles', () => {
  for (const mode of ['1v1', '2v2', '1v1v1'] as const) {
    for (let i = 0; i < 100; i++) {
      const g = E.newGame(mode, E.DEFAULT_RULES, rand);
      let guard = 0;
      for (;;) {
        assert.ok(++guard < 3000);
        if (g.result) { if (g.result.matchOver) break; E.nextRound(g, rand); continue; }
        const s = g.turn, o = E.options(g, s);
        if (o.draw) E.draw(g, s, g.drawSide ?? (rand(2) ? 'top' : 'bottom'));
        else if (o.pass) E.pass(g, s);
        else {
          const moves = g.hands[s].flatMap((t) => E.validEnds(g.chain, t).map((e) => [t.id, e] as const));
          const [id, e] = moves[rand(moves.length)];
          E.play(g, s, id, e);
        }
        const n = g.chain.length + g.boneyard.length + g.hands.reduce((a, h) => a + h.length, 0);
        assert.equal(n, mode === '1v1v1' ? 27 : 28);
        for (let k = 1; k < g.chain.length; k++) assert.equal(g.chain[k - 1].b, g.chain[k].a);
        for (const bound of [5.5, 7, 9]) assertNoOverlap(g, bound);
      }
    }
  }
});

function assertNoOverlap(g: E.Game, bound: number) {
  const boxes = layoutChain(g.chain, g.openerIndex, bound).tiles.map((p) => {
    const [w, d] = p.horizontal ? [2, 1] : [1, 2];
    return { x0: p.x - w / 2, x1: p.x + w / 2, z0: p.z - d / 2, z1: p.z + d / 2 };
  });
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    assert.ok(!(a.x0 < b.x1 - 0.01 && b.x0 < a.x1 - 0.01 && a.z0 < b.z1 - 0.01 && b.z0 < a.z1 - 0.01),
      `overlap ${i}/${j} bound ${bound} chain ${g.chain.map((c) => c.a + '' + c.b)} opener ${g.openerIndex}`);
  }
}

test('rafa rafa rounding table', () => {
  for (const [n, want] of [[4, 0], [5, 0], [6, 10], [14, 10], [15, 10], [16, 20], [24, 20], [25, 20], [26, 30], [37, 40], [48, 50], [54, 50], [56, 60]])
    assert.equal(E.rafa(n), want, `${n}`);
});

test('2v2 counting methods and targets', () => {
  const hands = [['6-6'], ['5-5', '1-0'], ['2-3'], ['4-4']]; // seat 0 goes out; partner 5, opponents 11 + 8
  for (const [count2v2, raw, counted] of [['losing_team', 19, [1, 3]], ['exclude_winner', 24, [1, 2, 3]]] as const) {
    for (const system of ['points', 'rafa'] as const) {
      const g = rig('2v2', hands as unknown as string[][], [], { count2v2, system });
      E.play(g, 0, '6-6', 'right');
      assert.equal(g.result!.raw, raw);
      assert.deepEqual(g.result!.counted, counted);
      assert.equal(g.result!.points, system === 'rafa' ? E.rafa(raw) : raw);
      assert.equal(g.history.length, 1);
    }
  }
  for (const t of [101, 151, 201]) assert.equal(E.sanitizeRules({ system: 'points', targetScore: t }).targetScore, t);
  for (const t of [100, 150, 200]) assert.equal(E.sanitizeRules({ system: 'rafa', targetScore: t }).targetScore, t);
  assert.equal(E.sanitizeRules({ system: 'rafa', targetScore: 101 }).targetScore, 100);
});

const open6 = (boneyard: string[], mine = ['2-2']) => {
  const g = rig('1v1', [['6-6', '1-1'], mine], boneyard);
  E.play(g, 0, '6-6', 'right');
  return g;
};

test('1v1 first draw: peek top and bottom, take one, side stays locked', () => {
  const g = open6(['4-4', '5-5', '3-3', '6-0']);
  const before = g.boneyard.map((t) => t.id);
  E.peek(g, 1, 'top'); E.peek(g, 1, 'bottom'); E.peek(g, 1, 'top');
  assert.deepEqual(g.boneyard.map((t) => t.id), before);       // looking moves nothing
  assert.throws(() => E.peek(g, 0, 'top'), /not_your_turn/);
  assert.equal(E.draw(g, 1, 'top').id, '4-4');
  assert.deepEqual(g.boneyard.map((t) => t.id), ['5-5', '3-3', '6-0']);  // the rejected end stays
  assert.equal(g.peek, null);
  assert.throws(() => E.peek(g, 1, 'top'), /side_locked/);
  assert.throws(() => E.draw(g, 1, 'bottom'), /side_locked/);
  E.nextRound(Object.assign(g, { result: { matchOver: false, winnerSeat: 0 } as E.RoundResult }), rand);
  assert.equal(g.drawSide, null);
});

test('1v1 keeps drawing while the pile holds a playable tile', () => {
  const g = open6(['4-4', '5-5', '6-0']);
  assert.equal(g.result, null);
  E.draw(g, 1, 'top');
  assert.equal(g.result, null);
});

test('1v1 stops at once when nothing in the pile can be played', () => {
  const g = open6(['4-4', '5-5', '3-3']);
  assert.equal(g.result!.kind, 'blocked');
  assert.equal(g.result!.stoppedWithPile, true);
  assert.equal(g.boneyard.length, 3);
  assert.throws(() => E.draw(g, 1, 'top'), /round_over/);
});

test('2v2 block is won by the lowest single player, not the lower team total', () => {
  // seats 0+2 = team A (2 and 5 pips), seats 1+3 = team B (0 and 10 pips)
  const g = rig('2v2', [['6-6', '1-1'], ['0-0'], ['2-3'], ['5-5']]);
  E.play(g, 0, '6-6', 'right');
  assert.deepEqual(g.result!.pips, [2, 0, 5, 10]);
  assert.deepEqual(g.result!.lows, [2, 0]);
  assert.equal(g.result!.winnerSide, 1);
  assert.equal(g.result!.points, 7);                     // team A's two hands
  assert.deepEqual(g.history[0].lows, [2, 0]);
});

test('2v2 block rafa rounding applies to the losing team', () => {
  const g = rig('2v2', [['6-6', '4-5', '3-4'], ['0-0'], ['2-3'], ['5-5']], [], { system: 'rafa' });
  E.play(g, 0, '6-6', 'right');
  assert.equal(g.result!.raw, 21);
  assert.equal(g.result!.points, 20);
});

test('2v2 equal lowest players: nobody scores', () => {
  const g = rig('2v2', [['6-6', '1-1'], ['0-2'], ['4-4'], ['5-5']], [], { tie: 'carry' });
  E.play(g, 0, '6-6', 'right');
  assert.equal(g.result!.winnerSide, null);
  assert.equal(g.result!.points, 0);
  assert.equal(g.carry, 0);
});
