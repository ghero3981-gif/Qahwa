// The 3D cafe. It draws exactly what the server view contains; unknown tiles are drawn as backs.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { layoutChain } from '../../../shared/layout.ts';
import type { End, Tile } from '../../../shared/engine.ts';
import type { Cafe, RoomView } from '../../../shared/protocol.ts';
import { woodTexture, faceTexture, backTexture, wallTexture, floorTexture } from './textures.ts';
import { sfx } from '../audio.ts';

export type HandMode = 'hold' | 'table';
export interface SceneCallbacks {
  select(tileId: string | null): void;
  placeAt(tileId: string, end: End): void;
  draw(end: End): void;
}
export interface Label { seat: number; x: number; y: number }

const LOOK: Record<Cafe, { wood: [string, string, number]; rim: string; light: number; sky: number; bg: string }> = {
  shams: { wood: ['#9a5f2c', '#4a260d', 1], rim: '#5a3014', light: 0xffd08a, sky: 0xfff0d0, bg: '#3a2410' },
  ahmedy: { wood: ['#5b3624', '#241108', 0.18], rim: '#b08d57', light: 0xffe4c4, sky: 0xf4ecff, bg: '#1d1411' },
  khediwy: { wood: ['#6e2f1b', '#2c0e07', 0.55], rim: '#c39a4e', light: 0xffc77a, sky: 0xffe0c0, bg: '#22100b' },
};

const TW = 1, TL = 2, TH = 0.42;
const tileGeo = new RoundedBoxGeometry(TW * 0.96, TH, TL * 0.98, 3, 0.09);
const faceGeo = new THREE.PlaneGeometry(TW * 0.82, TL * 0.86);
faceGeo.rotateX(-Math.PI / 2);                       // lies flat, top of texture toward -z
const ivory = new THREE.MeshStandardMaterial({ color: 0xeee2c2, roughness: 0.32 });
const brass = new THREE.MeshStandardMaterial({ color: 0xc9a14a, roughness: 0.3, metalness: 0.8 });

/** A thick tile lying flat. Without values it is face down: the client never learns hidden tiles. */
function makeTile(values?: [number, number]) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(tileGeo, ivory);
  body.castShadow = body.receiveShadow = true;
  const face = new THREE.Mesh(faceGeo, new THREE.MeshStandardMaterial({
    map: values ? faceTexture(values[0], values[1]) : backTexture(), roughness: 0.75,
  }));
  face.position.y = TH / 2 + 0.003;
  g.add(body, face);
  if (values) {
    const pin = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 6), brass);
    pin.position.y = TH / 2; pin.scale.y = 0.5;
    g.add(pin);
  }
  return g;
}

interface Anim { id: string; obj: THREE.Object3D; from: THREE.Vector3; to: THREE.Vector3; start: number; dur: number; raz3: boolean; impacted: boolean }

export class TableScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.5, 250);
  private room = new THREE.Group();
  private play = new THREE.Group();          // chain, boneyard, opponents
  private hand = new THREE.Group();
  private markers = new THREE.Group();
  private lamp = new THREE.PointLight(0xffd08a, 130, 70, 1.6);
  private fan = new THREE.Group();
  private steam: THREE.Mesh[] = [];
  private view: RoomView | null = null;
  private cafe: Cafe | null = null;
  private selected: string | null = null;
  private flipped = new Set<string>();
  private handMode: HandMode = 'hold';
  private anims: Anim[] = [];
  private shake = 0;
  private lastActionN = -1;
  private raf = 0;
  private ray = new THREE.Raycaster();
  private drag: { id: string; obj: THREE.Object3D; x: number; y: number; moved: boolean } | null = null;
  private camBase = new THREE.Vector3();
  private bound = 8;
  private ro: ResizeObserver;
  private labelKey = '';
  private drawnAt = 0;
  private inset = 0;                          // pixels of controls along the bottom

  constructor(private host: HTMLElement, private cb: SceneCallbacks, private onLabels: (l: Label[]) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.appendChild(this.renderer.domElement);
    this.scene.add(this.room, this.play, this.hand, this.markers);
    const el = this.renderer.domElement;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.cancel);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ---- public state ------------------------------------------------------
  update(view: RoomView, selected: string | null, handMode: HandMode, flipped: Set<string>) {
    const prev = this.view;
    this.view = view; this.selected = selected; this.handMode = handMode; this.flipped = flipped;
    if (this.cafe !== view.settings.cafe) { this.cafe = view.settings.cafe; this.buildRoom(view.settings.cafe); }
    const spectatorChanged = !prev || (prev.you.seat === null) !== (view.you.seat === null);
    if (spectatorChanged) this.placeCamera();
    const a = view.game?.lastAction ?? null;
    const isNew = !!a && this.lastActionN >= 0 && a.n !== this.lastActionN;
    this.lastActionN = a?.n ?? Math.max(this.lastActionN, 0);
    this.buildPlay(isNew);
    this.buildHand();
  }

  /** Held tiles stay above the on-screen controls. */
  setBottomInset(px: number) {
    if (Math.abs(px - this.inset) < 2) return;
    this.inset = px;
    if (this.view) this.buildHand();
  }

  /** Screen position of a tile in your hand, or of an end marker (used by automated tests). */
  screenOf(kind: 'tile' | 'end' | 'bone', id: string) {
    const list = kind === 'tile' ? this.hand.children : kind === 'end' ? this.markers.children : this.play.children;
    const obj = list.find((o) => o.userData[kind] === id);
    if (!obj) return null;
    obj.updateMatrixWorld(true);
    const p = obj.getWorldPosition(new THREE.Vector3()).project(this.camera);
    const r = this.renderer.domElement.getBoundingClientRect();
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
  }

  // ---- camera ------------------------------------------------------------
  private get portrait() { return this.camera.aspect < 0.85; }

  private resize() {
    const w = this.host.clientWidth || 1, h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.bound = this.portrait ? 5.5 : 8;
    this.placeCamera();
    if (this.view) { this.buildPlay(false); this.buildHand(); }
  }

  private placeCamera() {
    const c = this.camera;
    const spectator = this.view ? this.view.you.seat === null : true;
    if (spectator) {
      // straight down, far enough to fit the whole table
      c.fov = 36;
      const t = Math.tan(THREE.MathUtils.degToRad(c.fov / 2));
      const need = Math.max((this.bound + 5) / (t * c.aspect), 14 / t);
      this.camBase.set(0, need, 0.01);
      c.position.copy(this.camBase);
      c.up.set(0, 0, -1);
      c.lookAt(0, 0, 0);
    } else {
      // seated at the near edge
      c.up.set(0, 1, 0);
      const halfW = this.bound + 1.6;
      const hfov = this.portrait ? 50 : 72;
      const dist = halfW / Math.tan(THREE.MathUtils.degToRad(hfov / 2));
      c.fov = THREE.MathUtils.clamp(2 * THREE.MathUtils.radToDeg(Math.atan(Math.tan(THREE.MathUtils.degToRad(hfov / 2)) / c.aspect)), 34, 84);
      const pitch = THREE.MathUtils.degToRad(this.portrait ? 50 : 40);
      const d = Math.max(dist, 17);
      this.camBase.set(0, Math.sin(pitch) * d, 3 + Math.cos(pitch) * d);
      c.position.copy(this.camBase);
      c.lookAt(0, 0, this.portrait ? 2 : 1.6);
    }
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  // ---- static room -------------------------------------------------------
  private buildRoom(cafe: Cafe) {
    const L = LOOK[cafe], R = this.room;
    R.clear(); this.steam = [];
    this.scene.background = new THREE.Color(L.bg);
    this.scene.fog = new THREE.Fog(L.bg, 70, 130);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = R) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.receiveShadow = m.castShadow = true; parent.add(m); return m;
    };
    const std = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o });

    R.add(new THREE.HemisphereLight(L.sky, 0x2a180c, 1.25));
    const sun = new THREE.DirectionalLight(L.light, 1.1);
    sun.position.set(-8, 24, 10); sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -18, right: 18, top: 16, bottom: -16, far: 60 });
    R.add(sun);
    this.lamp.color.setHex(L.light); this.lamp.position.set(0, 11, -2); R.add(this.lamp);

    // table: top, raised rim, legs
    const top = new THREE.MeshStandardMaterial({ map: woodTexture(...L.wood), roughness: cafe === 'ahmedy' ? 0.28 : 0.55 });
    const rim = std(L.rim, cafe === 'shams' ? {} : { metalness: cafe === 'ahmedy' ? 0.6 : 0.4, roughness: 0.4 });
    add(new THREE.BoxGeometry(22, 0.8, 19), top, 0, -0.4, 0.5);
    for (const [w, d, x, z] of [[23, 0.6, 0, -9.3], [23, 0.6, 0, 10.3], [0.6, 20.2, -11.2, 0.5], [0.6, 20.2, 11.2, 0.5]]) add(new THREE.BoxGeometry(w, 0.9, d), rim, x, -0.35, z);
    for (const x of [-10, 10]) for (const z of [-8, 9]) add(new THREE.CylinderGeometry(0.5, 0.35, 9, 10), rim, x, -5, z);

    const floor = add(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ map: floorTexture(cafe) }), 0, -9.6, 0);
    floor.rotation.x = -Math.PI / 2;
    add(new THREE.PlaneGeometry(96, 36), new THREE.MeshBasicMaterial({ map: wallTexture(cafe), color: 0xbbbbbb }), 0, 7, -34);

    // tea glasses on the far corners
    const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.28, roughness: 0.05 });
    const tea = std(0x8a2f08, { roughness: 0.2 });
    for (const [x, z] of [[-9.6, -7.4], [9.6, -7.4], [9.8, 6.5]]) {
      add(new THREE.CylinderGeometry(0.62, 0.62, 0.08, 20), std(cafe === 'ahmedy' ? 0xf6f1e8 : 0xb9bcc0, { metalness: 0.4 }), x, 0.04, z);
      add(new THREE.CylinderGeometry(0.34, 0.27, 0.8, 16), tea, x, 0.5, z);
      add(new THREE.CylinderGeometry(0.42, 0.3, 1.25, 16, 1, true), glass, x, 0.72, z);
      const s = add(new THREE.SphereGeometry(0.22, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, depthWrite: false }), x, 1.5, z);
      s.castShadow = false; s.userData.base = { x, z, o: Math.random() * 3 }; this.steam.push(s);
    }
    if (cafe !== 'ahmedy') {
      const ash = std(cafe === 'shams' ? 0xaab0b5 : 0x9a6a2a, { metalness: 0.7, roughness: 0.35 });
      add(new THREE.CylinderGeometry(0.75, 0.6, 0.3, 20), ash, -9.7, 0.15, 6.2);
      add(new THREE.CylinderGeometry(0.55, 0.55, 0.05, 20), std(0x333030), -9.7, 0.31, 6.2);
    } else {
      add(new THREE.CylinderGeometry(0.5, 0.4, 0.7, 16), std(0x2f4a38), -9.7, 0.35, 6.2);
      add(new THREE.SphereGeometry(0.65, 10, 8), std(0x3f6b3a), -9.7, 1.15, 6.2);
    }

    // chairs and neighbouring tables
    const chairMat = std(cafe === 'ahmedy' ? 0x8b6a4f : 0x4a2712);
    const chair = (x: number, z: number, ry: number) => {
      const g = new THREE.Group();
      add(new THREE.BoxGeometry(5, 0.5, 4), chairMat, 0, -4.2, 0, g);
      for (const lx of [-2.2, 2.2]) for (const lz of [-1.7, 1.7]) add(new THREE.BoxGeometry(0.35, 5.2, 0.35), chairMat, lx, -7, lz, g);
      for (const lx of [-2.2, 2.2]) add(new THREE.BoxGeometry(0.35, 6, 0.35), chairMat, lx, -1.2, -1.7, g);
      for (const y of [0, 1.5]) add(new THREE.BoxGeometry(4.6, 0.6, 0.25), chairMat, 0, y, -1.7, g);
      g.position.set(x, 0, z); g.rotation.y = ry; R.add(g);
    };
    chair(0, -13.5, 0); chair(-14.5, 0, Math.PI / 2); chair(14.5, 0, -Math.PI / 2);
    for (const [x, z] of [[-26, -22], [27, -20]]) {
      add(new THREE.CylinderGeometry(4, 4, 0.4, 24), chairMat, x, -2.5, z);
      add(new THREE.CylinderGeometry(0.4, 0.8, 7, 10), chairMat, x, -6, z);
      chair(x + 5, z, -Math.PI / 2);
    }
    // hanging lamps and a slow ceiling fan
    const glow = new THREE.MeshBasicMaterial({ color: L.light });
    for (const x of [-18, 18]) {
      add(new THREE.ConeGeometry(2, 1.6, 20, 1, true), std(cafe === 'khediwy' ? 0xc39a4e : 0x2b2b2b, { side: THREE.DoubleSide, metalness: 0.5 }), x, 11, -22);
      add(new THREE.SphereGeometry(0.7, 12, 10), glow, x, 10.3, -22);
    }
    this.fan = new THREE.Group();
    for (let i = 0; i < 4; i++) { const b = add(new THREE.BoxGeometry(7, 0.12, 1.3), chairMat, 0, 0, 0, this.fan); b.rotation.y = (i * Math.PI) / 2; b.position.set(Math.cos(b.rotation.y) * 3.8, 0, -Math.sin(b.rotation.y) * 3.8); }
    this.fan.position.set(0, 15, -26); R.add(this.fan);
  }

  // ---- table contents ----------------------------------------------------
  /** 0 = you (near), 1 = right, 2 = far, 3 = left, following turn order. */
  private sideOfSeat(seat: number) {
    const v = this.view!, n = v.seats.length;
    const rel = (seat - (v.you.seat ?? 0) + n) % n;
    return n === 2 ? [0, 2][rel] : n === 3 ? [0, 1, 3][rel] : rel;
  }

  private buildPlay(animate: boolean) {
    const v = this.view!;
    this.play.clear(); this.markers.clear();
    const g = v.game;

    // the other players, seated, with their tiles face down
    v.seats.forEach((s, seat) => {
      const side = this.sideOfSeat(seat);
      if (side === 0 && v.you.seat !== null) return;
      const at = [[0, 8.4], [9.4, -0.5], [0, -7.6], [-9.4, -0.5]][side];
      const along = side % 2 === 0;
      if (s) {
        const person = this.person(seat, s.online);
        const out = [[0, 14], [14.5, 0], [0, -12.8], [-14.5, 0]][side];
        person.position.set(out[0], 0, out[1]);
        this.play.add(person);
      }
      const revealed = v.you.revealed.find((r) => r.seat === seat)?.hand
        ?? (g?.result ? g.result.hands[seat] : undefined);
      const count = revealed ? revealed.length : s?.tiles ?? 0;
      const step = Math.min(1.1, 9 / Math.max(count, 1));
      for (let i = 0; i < count; i++) {
        const t = revealed ? makeTile([revealed[i].a, revealed[i].b]) : makeTile();
        const off = (i - (count - 1) / 2) * (revealed ? Math.max(step, 1.05) : step);
        t.scale.setScalar(revealed && this.portrait ? 0.72 : 0.82);
        t.position.set(at[0] + (along ? off : 0), 0.2, at[1] + (along ? 0 : off));
        if (!along) t.rotation.y = Math.PI / 2;
        this.play.add(t);
      }
    });
    if (!g) return;

    // the chain
    const layout = layoutChain(g.chain, g.openerIndex, this.bound);
    g.chain.forEach((c, i) => {
      const spot = layout.tiles[i];
      const t = makeTile([c.a, c.b]);
      const fx = spot.first[0] - spot.x, fz = spot.first[1] - spot.z;
      // turn the face so the `a` half (top of the texture, -z) points at its neighbour
      t.rotation.y = Math.abs(fx) > Math.abs(fz) ? (fx < 0 ? Math.PI / 2 : -Math.PI / 2) : (fz < 0 ? 0 : Math.PI);
      t.position.set(spot.x, TH / 2, spot.z);
      this.play.add(t);
      // a slam in flight survives redraws
      const flying = this.anims.find((x) => x.id === c.id);
      if (flying) { flying.obj = t; flying.to = t.position.clone(); t.position.copy(flying.from); }
      const a = g.lastAction;
      if (animate && a?.type === 'play' && a.tileId === c.id) {
        const dirs = [[0, 12], [12, 0], [0, -11], [-12, 0]];
        const d = dirs[this.sideOfSeat(a.seat)];
        const from = new THREE.Vector3(d[0], a.raz3 ? 7 : 2.5, d[1]);
        this.anims.push({ id: c.id, obj: t, from, to: t.position.clone(), start: performance.now(), dur: a.raz3 ? 420 : 480, raz3: !!a.raz3, impacted: false });
        t.position.copy(from);
        if (!a.raz3) sfx('slide');
      }
    });

    // boneyard: a face-down row, only the two ends can be taken
    const n = g.boneyard;
    for (let i = 0; i < n; i++) {
      const t = makeTile();
      const endTile = i === 0 || i === n - 1;
      t.scale.setScalar(0.62);
      t.position.set((i - (n - 1) / 2) * 0.68, 0.14, this.portrait ? -5.2 : -5.6);
      if (endTile) {
        const side: End = i === 0 ? 'left' : 'right';
        t.userData.bone = side;
        if (v.you.can.draw) {
          t.position.x += side === 'left' ? -0.35 : 0.35;
          t.scale.setScalar(0.8);
          const halo = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.15, 24), new THREE.MeshBasicMaterial({ color: 0xff8a1f, transparent: true, opacity: 0.9 }));
          halo.rotation.x = -Math.PI / 2; halo.position.y = -0.15;
          t.add(halo);
        }
      }
      this.play.add(t);
    }

    // where the selected tile may go
    const sel = v.you.playable.find((p) => p.id === this.selected);
    if (sel) {
      for (const end of sel.ends) {
        const pos = g.chain.length ? (end === 'left' ? layout.leftEnd : layout.rightEnd) : { x: 0, z: 0 };
        const m = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.12, 1.7),
          new THREE.MeshBasicMaterial({ color: 0xff8a1f, transparent: true, opacity: 0.55, depthTest: false }));
        m.position.set(pos.x, 0.1, pos.z);
        m.userData.end = end;
        this.markers.add(m);
      }
    }
  }

  /** A simple seated figure. */
  private person(seat: number, online: boolean) {
    const g = new THREE.Group();
    const color = [0x2f5d7c, 0x7c3b2f, 0x3f6b45, 0x6a4a7c][seat % 4];
    const body = new THREE.MeshStandardMaterial({ color: online ? color : 0x555555, roughness: 0.9 });
    const skin = new THREE.MeshStandardMaterial({ color: online ? 0xb9825a : 0x777777, roughness: 0.8 });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(1.7, 2.4, 6, 14), body);
    torso.position.y = -0.3;
    const head = new THREE.Mesh(new THREE.SphereGeometry(1.15, 18, 14), skin);
    head.position.y = 3.6;
    const hair = new THREE.Mesh(new THREE.SphereGeometry(1.2, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2.4), new THREE.MeshStandardMaterial({ color: 0x1e140e }));
    hair.position.y = 3.7;
    g.add(torso, head, hair);
    g.userData.seat = seat;
    return g;
  }

  // ---- your hand ---------------------------------------------------------
  private buildHand() {
    const v = this.view!;
    this.hand.clear();
    if (v.you.seat === null || !v.game) return;
    const cards: Tile[] = v.you.hand;
    const n = cards.length;
    const perRow = this.portrait ? 7 : 12;
    const rows = Math.ceil(n / perRow) || 1;
    const hold = this.handMode === 'hold';
    const c = this.camera;
    const depth = 10;                                        // distance in front of the eyes when held
    const halfH = Math.tan(THREE.MathUtils.degToRad(c.fov / 2)) * depth, halfW = halfH * c.aspect;
    const lift = (this.inset / (this.host.clientHeight || 1)) * 2 * halfH;
    cards.forEach((card, i) => {
      const row = Math.floor(i / perRow), inRow = Math.min(perRow, n - row * perRow), col = i % perRow;
      const offset = col - (inRow - 1) / 2;
      const flip = this.flipped.has(card.id);
      const t = makeTile([card.a, card.b]);
      t.userData.tile = card.id;
      const sel = this.selected === card.id;
      const playable = v.you.playable.some((p) => p.id === card.id);
      if (hold) {
        const slot = Math.min((halfW * 1.86) / Math.min(n, perRow), halfH * 0.17);
        const s = slot * 0.92;
        const local = new THREE.Vector3(offset * slot,
          -halfH + lift + s * 1.05 + (rows - 1 - row) * s * 2.08 - Math.abs(offset) * slot * 0.05 + (sel ? s * 0.45 : 0), -depth);
        t.position.copy(c.localToWorld(local));
        const q = c.quaternion.clone()
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -offset * 0.022 + (flip ? Math.PI : 0)))
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
        t.quaternion.copy(q);
        t.scale.setScalar(s);
        // the held tiles sit in front of everything else
        t.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) { const own = m.clone(); own.depthTest = true; (o as THREE.Mesh).material = own; (o as THREE.Mesh).renderOrder = 10; } });
      } else {
        const slot = Math.min(1.45, (this.bound * 2 + 1) / Math.min(n, perRow));
        const s = Math.min(1.2, slot * 0.92);
        t.position.set(offset * slot, TH / 2 + (sel ? 0.55 : 0), (this.portrait ? 7 : 6.9) + row * s * 2.1 - (rows - 1) * 1.2);
        t.rotation.y = flip ? Math.PI : 0;
        t.scale.setScalar(s);
      }
      if (v.game!.turn === v.you.seat && !v.game!.result && !playable) {
        ((t.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial).color.setHex(0x8f877a);
      }
      if (sel) ((t.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial).emissive.setHex(0x5a2c00);
      this.hand.add(t);
    });
    this.reattachDrag();
    if (hold && n) {
      const skin = new THREE.MeshStandardMaterial({ color: 0xa8704a, roughness: 0.85 });
      for (const side of [-1, 1]) {
        const s = halfH * 0.11;
        const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(s * 0.45, s * 1.6, 6, 12), skin);
        const reach = Math.min(halfW * 0.93, (Math.min(n, perRow) / 2) * halfH * 0.17 + s * 0.4);
        thumb.position.copy(c.localToWorld(new THREE.Vector3(side * reach, -halfH + lift + s * 0.2, -depth + 0.7)));
        thumb.quaternion.copy(c.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), side * 0.75));
        this.hand.add(thumb);
      }
    }
  }

  /** A redraw in the middle of a drag keeps the tile under the finger. */
  private reattachDrag() {
    const d = this.drag;
    if (!d) return;
    const obj = this.hand.children.find((o) => o.userData.tile === d.id);
    if (!obj) { this.drag = null; return; }
    if (d.moved) { obj.position.copy(d.obj.position); obj.rotation.set(0, 0, 0); obj.scale.setScalar(1); }
    d.obj = obj;
  }

  // ---- input -------------------------------------------------------------
  private hit(e: PointerEvent, group: THREE.Group, key: string) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    for (const h of this.ray.intersectObjects(group.children, true)) {
      let o: THREE.Object3D | null = h.object;
      while (o && o.userData[key] === undefined) o = o.parent;
      if (o) return o;
    }
    return null;
  }

  private down = (e: PointerEvent) => {
    const marker = this.hit(e, this.markers, 'end');
    if (marker && this.selected) { this.cb.placeAt(this.selected, marker.userData.end); return; }
    const tile = this.hit(e, this.hand, 'tile');
    if (tile) {
      this.drag = { id: tile.userData.tile, obj: tile, x: e.clientX, y: e.clientY, moved: false };
      this.renderer.domElement.setPointerCapture(e.pointerId);
      return;
    }
    const bone = this.hit(e, this.play, 'bone');
    if (bone && this.view?.you.can.draw) { this.cb.draw(bone.userData.bone); return; }
    this.cb.select(null);
  };

  private move = (e: PointerEvent) => {
    const d = this.drag;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 10) return;
    if (!d.moved) {
      d.moved = true;
      sfx('handle');
      this.cb.select(d.id);                                  // shows the end markers
    }
    const r = this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const p = this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8), new THREE.Vector3());
    if (p && d.obj) { d.obj.position.copy(p); d.obj.rotation.set(0, 0, 0); d.obj.scale.setScalar(1); }
  };

  private up = (e: PointerEvent) => {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (!d.moved) { sfx('handle'); this.cb.select(this.selected === d.id ? null : d.id); return; }
    // dropped: snap to the nearest valid end if close enough on screen
    let best: { end: End; dist: number } | null = null;
    for (const m of this.markers.children) {
      const s = this.screenOf('end', m.userData.end)!;
      const dist = Math.hypot(s.x - e.clientX, s.y - e.clientY);
      if (!best || dist < best.dist) best = { end: m.userData.end, dist };
    }
    if (best && best.dist < Math.max(90, this.host.clientWidth * 0.14)) this.cb.placeAt(d.id, best.end);
    else if (this.view) this.buildHand();
  };

  private cancel = () => { this.drag = null; if (this.view) this.buildHand(); };

  // ---- loop --------------------------------------------------------------
  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    // full frame rate only while something moves; the idle fan and steam need far less (saves phone battery)
    const busy = this.anims.length > 0 || this.shake > 0.01 || !!this.drag;
    if (!busy && now - this.drawnAt < 45) return;
    this.drawnAt = now;
    for (const a of this.anims) {
      const k = Math.min(1, (now - a.start) / a.dur);
      if (a.raz3) {
        // rise, then slam, then one small bounce
        if (k < 0.55) a.obj.position.lerpVectors(a.from, new THREE.Vector3(a.to.x, 6, a.to.z), k / 0.55);
        else if (k < 0.75) a.obj.position.set(a.to.x, 6 - (6 - a.to.y) * ((k - 0.55) / 0.2) ** 2, a.to.z);
        else a.obj.position.set(a.to.x, a.to.y + Math.sin(((k - 0.75) / 0.25) * Math.PI) * 0.45, a.to.z);
        if (k >= 0.75 && !a.impacted) { a.impacted = true; this.shake = 1; sfx('raz3'); navigator.vibrate?.(90); }
      } else {
        const e = 1 - (1 - k) ** 3;
        a.obj.position.lerpVectors(a.from, a.to, e);
        if (k === 1 && !a.impacted) { a.impacted = true; sfx('place'); }
      }
    }
    this.anims = this.anims.filter((a) => now - a.start < a.dur);
    const t = now / 1000;
    this.fan.rotation.y = t * 1.1;
    this.lamp.intensity = 130 + Math.sin(t * 2.3) * 4;
    for (const s of this.steam) {
      const b = s.userData.base, k = (t * 0.35 + b.o) % 1;
      s.position.set(b.x + Math.sin(t + b.o) * 0.12, 1.35 + k * 1.3, b.z);
      (s.material as THREE.MeshBasicMaterial).opacity = 0.14 * (1 - k);
    }
    this.camera.position.copy(this.camBase);
    if (this.shake > 0.01) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake * 0.45;
      this.camera.position.y += (Math.random() - 0.5) * this.shake * 0.45;
      this.shake *= 0.86;
    }
    this.renderer.render(this.scene, this.camera);
    this.emitLabels();
  };

  /** HTML name plates follow the seats. */
  private emitLabels() {
    const v = this.view;
    if (!v) return;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    const out: Label[] = [];
    v.seats.forEach((_, seat) => {
      const side = this.sideOfSeat(seat);
      if (side === 0 && v.you.seat !== null) return;
      const spectator = v.you.seat === null;
      const at = spectator
        ? [[7.5, 0, 8.4], [this.bound + 1.4, 0, -6.6], [-7.5, 0, -7.6], [-this.bound - 1.4, 0, 6.4]][side]
        : [[0, 0, 11], [9, 3.5, -3], [0, 5.6, -11], [-9, 3.5, -3]][side];
      const p = new THREE.Vector3(at[0], at[1], at[2]).project(this.camera);
      out.push({ seat, x: Math.round(THREE.MathUtils.clamp(((p.x + 1) / 2) * w, 62, w - 62)), y: Math.round(THREE.MathUtils.clamp(((1 - p.y) / 2) * h, 135, h - 40)) });
    });
    const key = JSON.stringify(out);
    if (key !== this.labelKey) { this.labelKey = key; this.onLabels(out); }
  }
}
