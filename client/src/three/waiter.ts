// Characters (two-bone inverse kinematics for arms), drinks, and the waiter's server-timed routine.
import * as THREE from 'three';
import type { Cafe, WaiterView } from '../../../shared/protocol.ts';
import { WALK_MS, HANDLE_MS } from '../../../shared/menu.ts';
import { sfx } from '../audio.ts';

const std = (color: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o });
const UP = new THREE.Vector3(0, 1, 0);
const SKIN = 0xb9825a;

/** An arm that reaches a target: solve the elbow, then point each bone with a quaternion. */
export function makeArm(sleeve: THREE.Material, upper = 3, lower = 3) {
  const group = new THREE.Group();
  const bone = (len: number, r: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len - r, 4, 10), mat);
    m.castShadow = true; group.add(m); return m;
  };
  const a = bone(upper, 0.48, sleeve), b = bone(lower, 0.38, std(SKIN));
  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.46, 12, 10), std(SKIN));
  group.add(hand);
  const place = (m: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) => {
    m.position.copy(from).lerp(to, 0.5);
    m.quaternion.setFromUnitVectors(UP, to.clone().sub(from).normalize());
  };
  return {
    group,
    reach(shoulder: THREE.Vector3, target: THREE.Vector3, pole: THREE.Vector3) {
      const dir = target.clone().sub(shoulder);
      const d = THREE.MathUtils.clamp(dir.length(), Math.abs(upper - lower) + 0.01, upper + lower - 0.01);
      dir.normalize();
      const end = shoulder.clone().addScaledVector(dir, d);
      const cos = (upper * upper + d * d - lower * lower) / (2 * upper * d);
      const side = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
      const elbow = shoulder.clone().addScaledVector(dir, upper * cos).addScaledVector(side, upper * Math.sqrt(Math.max(0, 1 - cos * cos)));
      place(a, shoulder, elbow); place(b, elbow, end);
      hand.position.copy(end);
    },
  };
}

export function makeCup(drink: string) {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; m.castShadow = true; g.add(m); return m; };
  const china = std(0xf4f0e6, { roughness: 0.25 });
  const liquid = std(drink.startsWith('tea') ? 0x9a3808 : drink === 'coffee_mix' || drink === 'coffee_caramel' ? 0x9a6a3c : 0x3a1f0e, { roughness: 0.15 });
  if (drink.startsWith('tea')) {                      // the Egyptian tea glass
    add(new THREE.CylinderGeometry(0.36, 0.28, 0.9, 20), liquid, 0.55);
    add(new THREE.CylinderGeometry(0.46, 0.33, 1.4, 20, 1, true), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, roughness: 0.03, side: THREE.DoubleSide }), 0.8);
  } else {
    const mug = drink === 'coffee_mix';
    const r = mug ? 0.55 : 0.4, h = mug ? 1.1 : 0.62;
    add(new THREE.CylinderGeometry(r, r * 0.8, h, 22, 1, true), mug ? std(0xb3171c, { roughness: 0.3, side: THREE.DoubleSide }) : std(0xf4f0e6, { roughness: 0.25, side: THREE.DoubleSide }), h / 2 + 0.1);
    add(new THREE.CylinderGeometry(r * 0.92, r * 0.92, 0.04, 22), liquid, h * 0.88);
    const handle = add(new THREE.TorusGeometry(h * 0.28, 0.07, 8, 18), mug ? std(0xb3171c) : china, h / 2 + 0.1);
    handle.position.x = r + 0.08;
    if (!mug) add(new THREE.CylinderGeometry(0.75, 0.6, 0.1, 24), china, 0.05);
  }
  return g;
}

const OUTFIT: Record<Cafe, { shirt: number; vest: number | null; apron: number | null; hat: 'cap' | 'tarboosh' | 'none'; pace: number }> = {
  shams: { shirt: 0x6f9bc4, vest: null, apron: 0x7a1f1a, hat: 'cap', pace: 1.35 },     // lively
  khediwy: { shirt: 0xf2efe6, vest: 0x17140f, apron: null, hat: 'tarboosh', pace: 0.85 }, // formal
  ahmedy: { shirt: 0x1d1d22, vest: null, apron: 0x8d8f95, hat: 'none', pace: 1 },        // modern
};

const DOOR = new THREE.Vector3(-30, 0, -26);
const STAND = new THREE.Vector3(-6, 0, -12);

export class Waiter {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private legs: THREE.Mesh[] = [];
  private arms: ReturnType<typeof makeArm>[] = [];
  private tray = new THREE.Group();
  private cups = new THREE.Group();
  private pace: number;
  private key = '';
  private lastStep = 0;
  private cues = new Set<string>();

  constructor(cafe: Cafe) {
    const o = OUTFIT[cafe];
    this.pace = o.pace;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, p: THREE.Object3D = this.body) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; p.add(m); return m;
    };
    const shirt = std(o.shirt);
    add(new THREE.CapsuleGeometry(1.45, 2.6, 6, 16), shirt, 0, 0.2, 0);
    add(new THREE.SphereGeometry(1.05, 20, 16), std(SKIN), 0, 4, 0);
    add(new THREE.CapsuleGeometry(0.16, 0.7, 4, 8), std(0x1e140e), 0, 3.65, 0.98).rotation.z = Math.PI / 2;   // moustache
    if (o.vest !== null) {
      add(new THREE.CylinderGeometry(1.52, 1.5, 2.6, 20, 1, true, 0.35, Math.PI * 2 - 0.7), std(o.vest, { side: THREE.DoubleSide }), 0, 0.2, 0);
      add(new THREE.BoxGeometry(0.9, 0.35, 0.2), std(0x7a1020), 0, 2.45, 1.35);                                   // bow tie
    }
    if (o.apron !== null) add(new THREE.BoxGeometry(2.2, 3.4, 0.2), std(o.apron), 0, -1.6, 1.45);
    if (o.hat === 'tarboosh') add(new THREE.CylinderGeometry(0.72, 0.9, 1.1, 20), std(0x8e1018), 0, 5.2, 0);
    else add(new THREE.SphereGeometry(1.09, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2.3), std(o.hat === 'cap' ? 0xf0ead8 : 0x17110c), 0, 4.1, 0);
    for (const x of [-0.75, 0.75]) {
      const geo = new THREE.CapsuleGeometry(0.55, 5.6, 4, 10); geo.translate(0, -3, 0);      // swings from the hip
      this.legs.push(add(geo, std(0x1c1a20), x, -2.6, 0));
    }
    for (let i = 0; i < 2; i++) { const arm = makeArm(shirt, 2.3, 2.3); this.body.add(arm.group); this.arms.push(arm); }
    add(new THREE.CylinderGeometry(2.1, 1.9, 0.18, 32), std(0xc8b27a, { metalness: 0.85, roughness: 0.3 }), 0, 0, 0, this.tray);
    this.tray.position.set(0, 0.6, 3);
    this.body.add(this.tray);
    this.root.add(this.body, this.cups);
    this.root.visible = false;
  }

  /**
   * `elapsed` is server time since the phase began, so a player who reconnects sees the same moment.
   * `spots` gives each seat's place on the table. Returns true while something is moving.
   */
  update(w: WaiterView | null, elapsed: number, spots: (THREE.Vector3 | null)[], t: number): boolean {
    this.root.visible = !!w;
    if (!w) { this.key = ''; return false; }
    const key = `${w.id}:${w.phase}`;
    if (key !== this.key) {
      this.key = key; this.cues.clear();
      this.cups.clear();
      if (['serving', 'drinking', 'collecting'].includes(w.phase)) {
        for (const d of w.drinks) { const c = makeCup(d.drink); c.userData.seat = d.seat; this.cups.add(c); }
      }
    }
    // walking: 0 = at the door, 1 = at the table
    const walkIn = Math.min(1, elapsed / WALK_MS);
    let pos = 1, walking = false, handled = 0;
    const leaveAfter = (start: number) => {
      if (elapsed > start) { const k = Math.min(1, (elapsed - start) / WALK_MS); pos = 1 - k; walking = k < 1; }
    };
    if (w.phase === 'coming') { pos = walkIn; walking = walkIn < 1; }
    else if (w.phase === 'leaving' || w.phase === 'drinking') leaveAfter(0);
    else if (w.phase === 'serving' || w.phase === 'collecting') {
      pos = walkIn; walking = walkIn < 1;
      handled = THREE.MathUtils.clamp((elapsed - WALK_MS) / HANDLE_MS, 0, 1);
      if (w.phase === 'collecting') leaveAfter(WALK_MS + HANDLE_MS);
    }
    this.body.visible = pos > 0.001;
    this.body.position.lerpVectors(DOOR, STAND, pos);
    const toward = walking && (w.phase === 'leaving' || w.phase === 'drinking' || (w.phase === 'collecting' && elapsed > WALK_MS)) ? DOOR : STAND;
    this.body.rotation.y = walking
      ? Math.atan2(toward.x - this.body.position.x, toward.z - this.body.position.z)
      : Math.atan2(-STAND.x, -STAND.z);
    const swing = walking ? Math.sin(t * 8 * this.pace) : 0;
    this.legs.forEach((l, i) => { l.rotation.x = swing * (i ? -0.5 : 0.5); });
    this.body.position.y = walking ? Math.abs(swing) * 0.18 : 0;
    if (walking && this.body.visible && t - this.lastStep > 0.39 / this.pace) { this.lastStep = t; sfx('step'); }

    const carrying = w.phase !== 'ordering' && w.phase !== 'coming' || w.drinks.length > 0;
    this.tray.visible = carrying;
    const reaching = !walking && handled > 0 && handled < 1;
    this.arms.forEach((arm, i) => {
      const s = i ? 1 : -1;
      const shoulder = new THREE.Vector3(s * 1.55, 1.9, 0);
      const target = carrying ? new THREE.Vector3(s * 1.7, 0.4, reaching && i === 1 ? 4.2 : 2.8)
        : new THREE.Vector3(s * 2, -1.8, swing * s);
      arm.reach(shoulder, target, new THREE.Vector3(s, -0.3, -1));
    });

    // cups: on the tray, then on the table one by one, then back
    this.body.updateMatrixWorld(true);
    const onTray = (i: number, n: number) => this.tray.localToWorld(new THREE.Vector3((i - (n - 1) / 2) * 1.05, 0.1, i % 2 ? 0.5 : -0.3));
    const n = this.cups.children.length;
    this.cups.children.forEach((cup, i) => {
      const spot = spots[cup.userData.seat];
      cup.visible = !!spot;
      if (!spot) return;
      const k = THREE.MathUtils.clamp(handled * n - i, 0, 1);
      if (w.phase === 'drinking') { cup.position.copy(spot); return; }
      const carried = onTray(i, n);
      const [from, to] = w.phase === 'serving' ? [carried, spot] : [spot, carried];
      cup.position.lerpVectors(from, to, k);
      cup.position.y += Math.sin(k * Math.PI) * 2;
      if (k > 0.95 && !this.cues.has(`c${i}`) && elapsed < WALK_MS + HANDLE_MS + 500) {
        this.cues.add(`c${i}`); sfx(w.phase === 'serving' ? 'serve' : 'collect');
      }
    });
    return walking || reaching || (w.phase === 'serving' && handled < 1);
  }

  cupOf(seat: number) { return this.cups.children.find((c) => c.userData.seat === seat) ?? null; }
}
