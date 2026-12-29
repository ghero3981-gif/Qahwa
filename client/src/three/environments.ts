// The three coffeehouses. Furniture is built once; lighting modes only change lights, sky and glow.
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Cafe, Lighting } from '../../../shared/protocol.ts';
import { woodTexture, fabricTexture, wallTexture, floorTexture } from './textures.ts';

export interface Environment {
  root: THREE.Group;
  setLighting(mode: Lighting, renderer: THREE.WebGLRenderer, scene: THREE.Scene): void;
  animate(t: number): void;
}

const std = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o });
const seeded = (s: number) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = shadow;
  parent.add(m);
  return m;
}

/** One draw call per material for any number of copies. */
function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, matrices: THREE.Matrix4[], parent: THREE.Object3D, shadow = false) {
  const m = new THREE.InstancedMesh(geo, mat, matrices.length);
  matrices.forEach((x, i) => m.setMatrixAt(i, x));
  m.castShadow = m.receiveShadow = shadow;
  m.computeBoundingSphere();
  parent.add(m);
  return m;
}
const at = (x: number, y: number, z: number, ry = 0, s = 1) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(s, s, s));

/** Chairs as instanced parts: seat, four legs, two posts, two back rails. */
function chairs(mat: THREE.Material, places: [number, number, number][], parent: THREE.Object3D) {
  const part = (geo: THREE.BufferGeometry, offsets: [number, number, number][]) => {
    const list = places.flatMap(([x, z, ry]) => offsets.map(([ox, oy, oz]) => at(x, 0, z, ry).multiply(at(ox, oy, oz))));
    instanced(geo, mat, list, parent, true);
  };
  part(new RoundedBoxGeometry(5, 0.55, 4.2, 2, 0.2), [[0, -4.2, 0]]);
  part(new THREE.CylinderGeometry(0.2, 0.16, 5.2, 8), [[-2.2, -7, -1.7], [2.2, -7, -1.7], [-2.2, -7, 1.7], [2.2, -7, 1.7]]);
  part(new THREE.CylinderGeometry(0.2, 0.2, 6, 8), [[-2.2, -1.2, -1.8], [2.2, -1.2, -1.8]]);
  part(new RoundedBoxGeometry(4.6, 0.7, 0.35, 2, 0.15), [[0, 0.1, -1.8], [0, 1.5, -1.8]]);
}

/** The cafe's own coffee table. The domino table is a separate object resting on it. */
function coffeeTable(cafe: Cafe, x: number, z: number, parent: THREE.Object3D, scale = 1) {
  const g = new THREE.Group();
  if (cafe === 'ahmedy') {
    const black = std(0x0d0d0f, { roughness: 0.18, metalness: 0.35 });
    mesh(new RoundedBoxGeometry(27, 0.6, 24, 2, 0.2), black, 0, -1.11, 0, g);
    for (const [lx, lz] of [[-12, -10.5], [12, -10.5], [-12, 10.5], [12, 10.5]]) mesh(new THREE.BoxGeometry(0.8, 8.2, 0.8), black, lx, -5.5, lz, g);
  } else {
    const radius = cafe === 'shams' ? 13.4 : 17.5;
    const top = cafe === 'shams'
      ? new THREE.MeshStandardMaterial({ map: woodTexture('#5c3417', '#2a1307', 0.9, 31), roughness: 0.55 })
      : std(0xf4f1ea, { roughness: 0.25 });
    mesh(new THREE.CylinderGeometry(radius, radius, 0.6, 72), top, 0, -1.11, 0, g);
    mesh(new THREE.TorusGeometry(radius, 0.3, 10, 90), std(cafe === 'shams' ? 0x3a2010 : 0xe4dfd2), 0, -1.11, 0, g).rotation.x = Math.PI / 2;
    const leg = std(cafe === 'shams' ? 0x2e1a0c : 0xebe7dc, { metalness: 0.2 });
    mesh(new THREE.CylinderGeometry(1, 1.5, 8, 24), leg, 0, -5.4, 0, g);
    mesh(new THREE.CylinderGeometry(5, 5.6, 0.5, 40), leg, 0, -9.35, 0, g);
  }
  g.position.set(x, 0, z);
  g.scale.set(scale, 1, scale);
  parent.add(g);
}

/** The rectangular domino table (playing surface at y = 0). */
function dominoTable(cafe: Cafe, root: THREE.Group) {
  const surface = cafe === 'ahmedy'
    ? new THREE.MeshPhysicalMaterial({ map: fabricTexture('#16305c'), bumpMap: fabricTexture('#808080'), bumpScale: 0.6, roughness: 0.95, sheen: 0.5, sheenColor: new THREE.Color(0x4a6aa8), sheenRoughness: 0.8 })
    : new THREE.MeshPhysicalMaterial({ map: cafe === 'shams' ? woodTexture('#b9793c', '#5e3112', 1, 7) : woodTexture('#7d3f1f', '#2c0e07', 0.3, 19), roughness: cafe === 'shams' ? 0.6 : 0.48, clearcoat: cafe === 'khediwy' ? 0.2 : 0, clearcoatRoughness: 0.45 });
  mesh(new THREE.BoxGeometry(22, 0.8, 19), surface, 0, -0.4, 0.5, root);
  const frame = new THREE.MeshStandardMaterial({ map: woodTexture(cafe === 'ahmedy' ? '#6b4326' : cafe === 'shams' ? '#7a461f' : '#5a2613', '#1e0b04', 0.4, 3), roughness: 0.4 });
  for (const [w, d, x, z] of [[23.2, 0.7, 0, -9.3], [23.2, 0.7, 0, 10.3], [0.7, 19.6, -11.25, 0.5], [0.7, 19.6, 11.25, 0.5]]) mesh(new RoundedBoxGeometry(w, 1, d, 2, 0.18), frame, x, -0.3, z, root);
}

/** Warm bulbs on sagging wires (outdoor cafes only). */
function stringLights(spans: [THREE.Vector3, THREE.Vector3][], bulb: THREE.Material, root: THREE.Group) {
  const bulbs: THREE.Matrix4[] = [];
  const wire = new THREE.LineBasicMaterial({ color: 0x14100c });
  for (const [a, b] of spans) {
    const mid = a.clone().lerp(b, 0.5); mid.y -= a.distanceTo(b) * 0.14;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(20)), wire));
    const n = Math.max(3, Math.round(a.distanceTo(b) / 1.3));
    for (let i = 0; i <= n; i++) { const p = curve.getPoint(i / n); bulbs.push(at(p.x, p.y - 0.18, p.z)); }
  }
  instanced(new THREE.SphereGeometry(0.19, 8, 6), bulb, bulbs, root);
}

/** A light cone: a cheap stand-in for volumetric light. */
function shaft(color: number, x: number, y: number, z: number, radius: number, height: number, root: THREE.Object3D) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  mesh(new THREE.CylinderGeometry(0.4, radius, height, 24, 1, true), mat, x, y, z, root, false);
  return mat;
}

export function buildEnvironment(cafe: Cafe, detail: number): Environment {
  const root = new THREE.Group();
  const outdoor = cafe !== 'ahmedy';
  const rand = seeded(cafe.length * 977 + 5);

  dominoTable(cafe, root);
  coffeeTable(cafe, 0, 0.5, root);

  const chairMat = cafe === 'shams' ? std(0xb3171c, { roughness: 0.35, metalness: 0.15 })
    : cafe === 'khediwy' ? std(0xf2efe8, { roughness: 0.35 })
      : new THREE.MeshPhysicalMaterial({ map: fabricTexture('#7b7d82'), roughness: 0.95, sheen: 0.4, sheenColor: new THREE.Color(0xbbbbc4) });
  const far = cafe === 'khediwy' ? 1.25 : 1;
  const sideTables: [number, number][] = [[-30 * far, -26], [31 * far, -23]];
  chairs(chairMat, [
    [0, -13.6, 0], [-15, 0, Math.PI / 2], [15, 0, -Math.PI / 2],
    ...sideTables.flatMap(([x, z]): [number, number, number][] => [[x + 9, z + 1, -Math.PI / 2], [x - 9, z, Math.PI / 2]]),
  ], root);
  for (const [x, z] of sideTables) {
    coffeeTable(cafe, x, z, root, cafe === 'ahmedy' ? 0.3 : 0.38);
    mesh(new THREE.CylinderGeometry(0.45, 0.35, 1.2, 14), std(0x8a2f08, { roughness: 0.15 }), x + 1, -0.2, z, root);
  }

  const floorMat = new THREE.MeshStandardMaterial({ map: floorTexture(cafe), roughness: cafe === 'ahmedy' ? 0.35 : 0.9 });
  mesh(new THREE.PlaneGeometry(180, 180), floorMat, 0, -9.6, 0, root).rotation.x = -Math.PI / 2;

  const bulb = new THREE.MeshStandardMaterial({ color: 0x8a7a55, emissive: 0xffc062, emissiveIntensity: 0 });
  const shafts: THREE.MeshBasicMaterial[] = [];
  const night: THREE.PointLight[] = [];
  const pointLight = (x: number, y: number, z: number, reach: number) => {
    if (detail < 1) return;                              // phones keep the glow, not the extra lights
    const l = new THREE.PointLight(0xffb45c, 0, reach, 1.6); l.position.set(x, y, z); root.add(l); night.push(l);
  };
  let sky: Sky | null = null;
  let windows: THREE.MeshBasicMaterial | null = null;

  if (outdoor) {
    sky = new Sky();                                   // Rayleigh scattering sky
    sky.scale.setScalar(200);
    root.add(sky);
    // garden wall
    const wall = std(cafe === 'shams' ? 0xc79352 : 0xe9e2d0, { roughness: 0.95 });
    mesh(new THREE.BoxGeometry(100, 8, 1.5), wall, 0, -5.6, -40, root, false);
    mesh(new THREE.BoxGeometry(100, 0.8, 2.2), std(cafe === 'shams' ? 0x2f6b60 : 0xbfa57a), 0, -1.4, -40, root, false);
    // trees: instanced trunks and leaf clusters
    const spots: [number, number][] = cafe === 'shams'
      ? [[-17, -27], [16, -29], [-35, -9], [36, -6]]
      : [[-20, -30], [0, -37], [21, -31], [-42, -10], [43, -8]];
    instanced(new THREE.CylinderGeometry(0.6, 1.1, 17, 8), std(0x4b2f18, { roughness: 1 }), spots.map(([x, z]) => at(x, -1, z)), root, true);
    const leaves: THREE.Matrix4[] = [];
    for (const [x, z] of spots) for (let i = 0; i < Math.round(26 * detail); i++) {
      const a = rand() * Math.PI * 2, r = rand() * 4.6;
      leaves.push(at(x + Math.cos(a) * r, 3.2 + rand() * 6, z + Math.sin(a) * r, rand() * 6, 0.6 + rand() * 0.8));
    }
    instanced(new THREE.IcosahedronGeometry(2, 1), std(0x2f5a22, { roughness: 0.9, flatShading: true }), leaves, root);
    // hedge and flowers along the wall
    const bushes: THREE.Matrix4[] = [], flowers: THREE.Matrix4[] = [];
    for (let x = -46; x <= 46; x += 3.4 / detail) {
      const z = -37.5 + rand() * 2, s = 0.8 + rand() * 0.7;
      bushes.push(at(x, -7 + rand(), z, rand() * 6, s));
      for (let i = 0; i < 4; i++) flowers.push(at(x + rand() * 3 - 1.5, -6 + rand() * 2, z + 1.8, 0, 1));
    }
    instanced(new THREE.IcosahedronGeometry(2.4, 1), std(0x3c6a2a, { roughness: 0.95, flatShading: true }), bushes, root);
    instanced(new THREE.SphereGeometry(0.28, 8, 6), std(cafe === 'shams' ? 0xd5352f : 0xf6f0ff), flowers, root);
    // string lights: wrapped round the trunks and strung between the trees
    const spans: [THREE.Vector3, THREE.Vector3][] = [];
    for (const [x, z] of spots) for (let k = 0; k < 7; k++) {
      const p = (i: number) => new THREE.Vector3(x + Math.cos(i * 2.1) * 1.3, -2 + i * 1.3, z + Math.sin(i * 2.1) * 1.3);
      spans.push([p(k), p(k + 1)]);
    }
    const tops = [...spots].sort((a, b) => a[0] - b[0]).map(([x, z]) => new THREE.Vector3(x, 7.5, z + 2));
    for (let i = 1; i < tops.length; i++) spans.push([tops[i - 1], tops[i]]);
    spans.push([new THREE.Vector3(-24, 6, -16), new THREE.Vector3(0, 7, -20)], [new THREE.Vector3(0, 7, -20), new THREE.Vector3(24, 6, -16)]);
    stringLights(spans, bulb, root);
    if (cafe === 'khediwy') for (const x of [-12, 12]) {          // hanging lamps over the garden
      mesh(new THREE.CylinderGeometry(0.06, 0.06, 6, 6), std(0x222222), x, 9.5, -16, root, false);
      mesh(new THREE.ConeGeometry(1.5, 1.2, 20, 1, true), std(0xc39a4e, { metalness: 0.7, side: THREE.DoubleSide }), x, 6.8, -16, root, false);
      mesh(new THREE.SphereGeometry(0.55, 12, 10), bulb, x, 6.3, -16, root, false);
      shafts.push(shaft(0xffc878, x, 1.5, -16, 4.5, 9.6, root));
    }
    for (const [x, z] of [[-16, -12], [16, -12]]) pointLight(x, 8, z, 45);
    for (const x of [-9, 11]) { const m = shaft(0xffd28a, x, 8, -22, 4, 30, root); m.userData.sun = true; m.visible = true; shafts.push(m); }
  } else {
    windows = new THREE.MeshBasicMaterial({ color: 0xffffff });
    mesh(new THREE.PlaneGeometry(110, 40), new THREE.MeshStandardMaterial({ map: wallTexture('ahmedy'), roughness: 0.85 }), 0, 8, -38, root, false);
    for (const x of [-22, 0, 22]) mesh(new THREE.PlaneGeometry(10, 9), windows, x, 4, -37.9, root, false);
    for (const x of [-22, 0, 22]) for (const [w, h, ox, oy] of [[0.4, 9, 0, 0], [10, 0.4, 0, 0], [10.8, 0.5, 0, 4.6], [10.8, 0.5, 0, -4.6]]) mesh(new THREE.BoxGeometry(w, h, 0.3), std(0x1a1512), x + ox, 4 + oy, -37.7, root, false);
    for (const x of [-11, 11]) {                                   // wall lights
      mesh(new THREE.BoxGeometry(1, 2.4, 0.7), std(0xb08d57, { metalness: 0.8, roughness: 0.3 }), x, 5, -37.6, root, false);
      mesh(new THREE.SphereGeometry(0.7, 12, 10), bulb, x, 6.6, -37.2, root, false);
      pointLight(x, 6, -34, 30);
    }
    for (const x of [-13, 13]) {                                   // ceiling pendants
      mesh(new THREE.CylinderGeometry(0.06, 0.06, 8, 6), std(0x111111), x, 13, -15, root, false);
      mesh(new THREE.SphereGeometry(2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), std(0x18181a, { metalness: 0.6, side: THREE.DoubleSide }), x, 8, -15, root, false);
      mesh(new THREE.SphereGeometry(0.8, 16, 12), bulb, x, 7.9, -15, root, false);
      shafts.push(shaft(0xffc878, x, 2.5, -15, 5, 11, root));
      pointLight(x, 7, -13, 40);
    }
  }

  // ashtray or small plant beside the domino table
  if (cafe !== 'ahmedy') {
    const ash = std(cafe === 'shams' ? 0xaab0b5 : 0x9a6a2a, { metalness: 0.8, roughness: 0.3 });
    mesh(new THREE.CylinderGeometry(0.75, 0.6, 0.3, 24), ash, -9.9, 0.15, -7.9, root);
    mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.05, 24), std(0x333030), -9.9, 0.31, -7.9, root);
  }

  const hemi = new THREE.HemisphereLight(0xffffff, 0x2a180c, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(detail < 1 ? 1024 : 2048);
  sun.shadow.bias = -0.0005;
  Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 18, bottom: -18, far: 90 });
  const lamp = new THREE.PointLight(0xffd08a, 0, 60, 1.6);          // over the table so tiles stay readable
  lamp.position.set(0, 11, 1);
  root.add(hemi, sun, lamp);

  let lampBase = 0;
  return {
    root,
    setLighting(mode, renderer, scene) {
      const dusk = mode === 'asri';
      const bg = new THREE.Color(dusk ? (outdoor ? 0xd99a5c : 0x4b342a) : (outdoor ? 0x0a1024 : 0x171010));
      scene.background = bg;
      scene.fog = new THREE.Fog(bg, 75, 170);
      // golden hour: low sun, long soft shadows. Night: faint cool moon, warm lamps.
      hemi.color.set(dusk ? 0xffe3b8 : cafe === 'shams' ? 0xd9c3a4 : cafe === 'khediwy' ? 0xc9c4cc : 0xdcc4ac);
      hemi.groundColor.set(dusk ? 0x5a3416 : 0x4a3020);
      hemi.intensity = dusk ? 1.05 : detail < 1 ? 1.05 : 0.88;       // phones have no extra lamps
      sun.color.set(dusk ? 0xffb765 : 0x9fb0e8);
      sun.intensity = dusk ? (outdoor ? 2 : 1.3) : 0.6;
      sun.shadow.intensity = dusk ? 0.75 : 0.6;
      sun.position.set(...(dusk ? [-22, 15, -6] : [8, 26, 8]) as [number, number, number]);
      lampBase = dusk ? 50 : 200;
      lamp.intensity = lampBase;
      night.forEach((l) => { l.intensity = 140; l.visible = !dusk; });
      bulb.emissiveIntensity = dusk ? 0.15 : 2.6;
      shafts.forEach((m) => { m.opacity = m.userData.sun ? (dusk ? 0.045 : 0) : (dusk ? 0 : 0.05); });
      windows?.color.set(dusk ? 0xf2b56a : 0x101c36);
      if (sky) {
        sky.visible = dusk;
        const u = sky.material.uniforms;
        u.turbidity.value = 8; u.rayleigh.value = 3; u.mieCoefficient.value = 0.006; u.mieDirectionalG.value = 0.8;
        u.sunPosition.value.set(-0.8, 0.12, -0.6);
      }
      scene.environmentIntensity = dusk ? 0.35 : 0.22;
      renderer.toneMappingExposure = dusk ? 0.92 : 1.1;
    },
    animate(t) { lamp.intensity = lampBase * (1 + Math.sin(t * 2.3) * 0.02); },
  };
}
