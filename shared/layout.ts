// Snake layout on the table plane. Tiles are 1 x 2 units. +x is right, +z is toward the near edge.
import type { Placed } from './engine.ts';

export interface Spot {
  x: number; z: number;
  horizontal: boolean;      // long side along x
  first: [number, number];  // centre of the half showing `a`
}
export interface Layout { tiles: Spot[]; leftEnd: { x: number; z: number }; rightEnd: { x: number; z: number } }

/** Walk outwards from the opener. `arm` is +1 for the right arm (turns toward +z), -1 for the left (toward -z). */
function walk(tiles: Placed[], startX: number, arm: 1 | -1, bound: number) {
  let cx = startX, z = 0, dir: number = arm;   // cx,z = where the next tile attaches
  const out: Spot[] = [];
  let turned = false;                          // the tile after a corner lies inline, so a double cannot clip it
  for (const t of tiles) {
    const dbl = t.a === t.b && !turned;
    turned = false;
    const len = dbl ? 1 : 2;
    let near: [number, number], far: [number, number], s: Omit<Spot, 'first'>;
    if (Math.abs(cx + dir * len) > bound) {
      // corner: one upright tile, then run back the other way two rows over
      const x = cx + dir * 0.5;
      const zc = z + arm * 0.5;
      s = { x, z: zc, horizontal: false };
      near = [x, z]; far = [x, z + arm];
      z += arm * 2;
      cx = x + dir * 0.5;
      dir = -dir;
      turned = true;
    } else {
      const x = cx + (dir * len) / 2;
      s = { x, z, horizontal: !dbl };
      near = dbl ? [x, z - 0.5] : [x - dir * 0.5, z];
      far = dbl ? [x, z + 0.5] : [x + dir * 0.5, z];
      cx += dir * len;
    }
    // chain order: `a` is nearer the opener on the right arm, farther from it on the left arm
    out.push({ ...s, first: arm === 1 ? near : far });
  }
  // ghost position for the next tile
  const next = Math.abs(cx + dir * 2) > bound
    ? { x: cx + dir * 0.5, z: z + arm * 0.5 }
    : { x: cx + dir, z };
  return { out, next };
}

export function layoutChain(chain: Placed[], openerIndex: number, bound: number): Layout {
  if (!chain.length) return { tiles: [], leftEnd: { x: 0, z: 0 }, rightEnd: { x: 0, z: 0 } };
  const o = chain[openerIndex];
  const half = o.a === o.b ? 0.5 : 1;
  const opener: Spot = {
    x: 0, z: 0, horizontal: o.a !== o.b,
    first: o.a === o.b ? [0, -0.5] : [-0.5, 0],
  };
  const right = walk(chain.slice(openerIndex + 1), half, 1, bound);
  const left = walk(chain.slice(0, openerIndex).reverse(), -half, -1, bound);
  return { tiles: [...left.out.reverse(), opener, ...right.out], leftEnd: left.next, rightEnd: right.next };
}
