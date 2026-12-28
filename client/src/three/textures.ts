// Procedural textures: wood with scratches and worm holes, domino faces, walls.
import * as THREE from 'three';

const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}
const tex = (c: HTMLCanvasElement) => {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};

export function woodTexture(base: string, grain: string, wear: number, seed = 7) {
  const [c, g] = canvas(1024, 768);
  const r = seeded(seed);
  g.fillStyle = base; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = grain;
  for (let i = 0; i < 220; i++) {
    const y = r() * c.height;
    g.globalAlpha = 0.05 + r() * 0.22; g.lineWidth = 1 + r() * 4;
    g.beginPath(); g.moveTo(0, y);
    for (let x = 0; x <= 1024; x += 128) g.lineTo(x, y + Math.sin(x / 190 + i) * 7 + r() * 5);
    g.stroke();
  }
  // scratches
  for (let i = 0; i < wear * 260; i++) {
    const x = r() * 1024, y = r() * 768, a = r() * Math.PI, l = 8 + r() * 70;
    g.globalAlpha = 0.08 + r() * 0.2; g.lineWidth = 0.6 + r();
    g.strokeStyle = r() < 0.6 ? '#f3d9b0' : '#1c0d05';
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  // small holes and glass rings
  for (let i = 0; i < wear * 45; i++) {
    g.globalAlpha = 0.7; g.fillStyle = '#160a04';
    g.beginPath(); g.ellipse(r() * 1024, r() * 768, 1 + r() * 3, 1 + r() * 2, r() * 3, 0, 7); g.fill();
  }
  for (let i = 0; i < wear * 7; i++) {
    g.globalAlpha = 0.13; g.strokeStyle = '#1c0d05'; g.lineWidth = 3;
    g.beginPath(); g.arc(r() * 1024, r() * 768, 24 + r() * 10, r() * 6, r() * 6 + 4.5); g.stroke();
  }
  return tex(c);
}

const PIPS: [number, number][][] = [
  [], [[1, 1]], [[0, 0], [2, 2]], [[0, 0], [1, 1], [2, 2]], [[0, 0], [2, 0], [0, 2], [2, 2]],
  [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
];

const faces = new Map<string, THREE.CanvasTexture>();
/** Portrait face: `a` in the upper half, `b` in the lower. Also used by the DOM for small previews. */
export function faceCanvas(a: number, b: number) {
  const [c, g] = canvas(128, 256);
  const grad = g.createLinearGradient(0, 0, 128, 256);
  grad.addColorStop(0, '#fbf5e3'); grad.addColorStop(1, '#e9ddbd');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 256);
  const r = seeded(a * 7 + b + 3);
  g.fillStyle = '#7a6645';
  for (let i = 0; i < 90; i++) { g.globalAlpha = r() * 0.14; g.fillRect(r() * 128, r() * 256, 1 + r() * 2, 1); }
  g.globalAlpha = 1;
  g.fillStyle = '#8c7a57'; g.fillRect(16, 126, 96, 4);
  const half = (n: number, top: number) => PIPS[n].forEach(([x, y]) => {
    g.fillStyle = '#14100c';
    g.beginPath(); g.arc(30 + x * 34, top + 30 + y * 34, 12.5, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = 2;
    g.beginPath(); g.arc(30 + x * 34, top + 30 + y * 34, 12.5, 0.3, 2.2); g.stroke();
  });
  half(a, 0); half(b, 128);
  return c;
}
export function faceTexture(a: number, b: number) {
  const key = `${a}-${b}`;
  if (!faces.has(key)) faces.set(key, tex(faceCanvas(a, b)));
  return faces.get(key)!;
}

export function backTexture() {
  const [c, g] = canvas(64, 128);
  g.fillStyle = '#efe4c6'; g.fillRect(0, 0, 64, 128);
  g.strokeStyle = '#c9b891'; g.lineWidth = 3; g.strokeRect(6, 6, 52, 116);
  return tex(c);
}

/** Wall behind the table: windows, shutters, arches and frames per cafe. */
export function wallTexture(cafe: 'shams' | 'ahmedy' | 'khediwy') {
  const [c, g] = canvas(2048, 768);
  const r = seeded(cafe.length * 991);
  const rect = (x: number, y: number, w: number, h: number, fill: string) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
  const frame = (x: number, y: number, w: number, h: number) => {
    rect(x - 10, y - 10, w + 20, h + 20, '#4a2a14'); rect(x, y, w, h, '#d8c296');
    for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(80,45,20,${0.25 + r() * 0.3})`; g.beginPath(); g.arc(x + r() * w, y + h * 0.4 + r() * h * 0.6, 6 + r() * 18, 0, 7); g.fill(); }
  };
  if (cafe === 'shams') {
    rect(0, 0, 2048, 768, '#c99a55'); rect(0, 500, 2048, 268, '#2f6b60');
    for (let x = 140; x < 2048; x += 640) {
      rect(x, 90, 330, 500, '#3b2414'); rect(x + 18, 108, 294, 464, '#f1c46c');          // street door
      rect(x + 40, 330, 90, 242, '#8d6231'); rect(x + 180, 260, 110, 312, '#a9763a');
      for (const sx of [x - 90, x + 340]) { rect(sx, 90, 80, 500, '#24766a'); for (let y = 110; y < 570; y += 28) rect(sx + 8, y, 64, 10, '#17514a'); }
    }
    frame(560, 160, 150, 120); frame(1210, 190, 120, 150); frame(1850, 160, 140, 110);
  } else if (cafe === 'ahmedy') {
    rect(0, 0, 2048, 768, '#4b342a'); rect(0, 520, 2048, 248, '#2c1d17');
    for (let x = 0; x < 2048; x += 64) rect(x, 520, 30, 248, '#3a271e');
    for (let x = 180; x < 2048; x += 500) {
      rect(x, 120, 300, 340, '#1d2b33'); for (let i = 0; i < 40; i++) rect(x + r() * 290, 130 + r() * 320, 5, 5, '#ffd58a');
      rect(x + 147, 120, 6, 340, '#b08d57'); rect(x, 286, 300, 6, '#b08d57');
    }
    rect(0, 70, 2048, 6, '#b08d57');
  } else {
    rect(0, 0, 2048, 768, '#5d2f25'); rect(0, 540, 2048, 228, '#341a11');
    for (let x = 0; x < 2048; x += 80) for (let y = 30; y < 520; y += 90) { g.fillStyle = '#74402f'; g.beginPath(); g.arc(x + ((y / 90) % 2) * 40, y, 9, 0, 7); g.fill(); }
    for (let x = 110; x < 2048; x += 480) {
      g.fillStyle = '#c39a4e'; g.beginPath(); g.arc(x + 130, 220, 140, Math.PI, 0); g.lineTo(x + 270, 500); g.lineTo(x - 10, 500); g.fill();
      g.fillStyle = '#8aa0a0'; g.beginPath(); g.arc(x + 130, 220, 118, Math.PI, 0); g.lineTo(x + 248, 480); g.lineTo(x + 12, 480); g.fill();
      rect(x + 126, 102, 8, 378, '#c39a4e');
      frame(x + 320, 200, 90, 130);
    }
  }
  return tex(c);
}

export function floorTexture(cafe: 'shams' | 'ahmedy' | 'khediwy') {
  const [c, g] = canvas(512, 512);
  const [a, b] = { shams: ['#8a5a3a', '#75492e'], ahmedy: ['#3d2c22', '#46332a'], khediwy: ['#8f8a6e', '#7d7a5f'] }[cafe];   // garden paving
  for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { g.fillStyle = (x + y) % 2 ? a : b; g.fillRect(x * 128, y * 128, 128, 128); }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(10, 10);
  return t;
}

/** Woven cloth: used for the navy domino surface and the grey chairs. */
export function fabricTexture(base: string) {
  const [c, g] = canvas(256, 256);
  g.fillStyle = base; g.fillRect(0, 0, 256, 256);
  const r = seeded(77);
  for (let i = 0; i < 256; i += 3) {
    g.fillStyle = `rgba(255,255,255,${0.04 + r() * 0.07})`; g.fillRect(i, 0, 1, 256);
    g.fillStyle = `rgba(0,0,0,${0.08 + r() * 0.1})`; g.fillRect(0, i, 256, 1);
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(4, 4);
  return t;
}
