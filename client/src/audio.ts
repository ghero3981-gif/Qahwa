// All effects, ambience and music are synthesised here (nothing licensed to clear).
// Voice lines are real recordings only: drop files into client/public/voice/. No robot voice is ever used.
import type { Cafe } from '../../shared/protocol.ts';

export interface Volumes { master: number; sfx: number; voice: number; ambience: number; music: number; waiter: number; muted: boolean }
const DEFAULTS: Volumes = { master: 0.8, sfx: 0.9, voice: 1, ambience: 0.5, music: 0, waiter: 0.8, muted: false };

export const volumes: Volumes = (() => {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('qm.vol') ?? '{}') }; } catch { return { ...DEFAULTS }; }
})();

let ctx: AudioContext | null = null;
let bus: Record<'master' | 'sfx' | 'voice' | 'ambience' | 'music' | 'waiter', GainNode>;
let noiseBuf: AudioBuffer;
/** Names of the sounds requested, so tests can check what was triggered. */
export const played: string[] = [];

export function applyVolumes() {
  try { localStorage.setItem('qm.vol', JSON.stringify(volumes)); } catch { /* private window */ }
  if (!ctx) return;
  bus.master.gain.value = volumes.muted ? 0 : volumes.master;
  for (const k of ['sfx', 'voice', 'ambience', 'music', 'waiter'] as const) bus[k].gain.value = volumes[k];
}

/** Browsers only allow audio after a tap. */
export function unlock() {
  if (!ctx) {
    ctx = new AudioContext();
    const g = () => ctx!.createGain();
    bus = { master: g(), sfx: g(), voice: g(), ambience: g(), music: g(), waiter: g() };
    bus.master.connect(ctx.destination);
    for (const k of ['sfx', 'voice', 'ambience', 'music', 'waiter'] as const) bus[k].connect(bus.master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    applyVolumes();
    if (wantedCafe) startAmbience(wantedCafe);
  }
  if (ctx.state === 'suspended') void ctx.resume();
}

function tone(freq: number, at: number, dur: number, gain: number, type: OscillatorType = 'sine', out: AudioNode = bus.sfx, glide?: number) {
  const o = ctx!.createOscillator(), g = ctx!.createGain();
  const t = ctx!.currentTime + at;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + dur + 0.05);
}
function noise(at: number, dur: number, gain: number, freq: number, q = 1, type: BiquadFilterType = 'bandpass', out: AudioNode = bus.sfx) {
  const s = ctx!.createBufferSource(), f = ctx!.createBiquadFilter(), g = ctx!.createGain();
  const t = ctx!.currentTime + at;
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random()); s.stop(t + dur + 0.05);
}
/** Bone on wood: a sharp click plus a low table body. */
const knock = (at: number, v: number, body = 180) => {
  noise(at, 0.035, v * 0.8, 3200, 1.4);
  tone(body, at, 0.09, v * 0.55, 'sine', bus.sfx, body * 0.6);
  tone(1150, at, 0.03, v * 0.18, 'triangle');
};

const SFX = {
  place: () => knock(0, 0.45),
  raz3: () => { knock(0, 1.4, 120); noise(0, 0.25, 0.9, 600, 0.7, 'lowpass'); tone(70, 0, 0.35, 0.9, 'sine', bus.sfx, 40); knock(0.13, 0.35); knock(0.2, 0.15); },
  slide: () => noise(0, 0.22, 0.18, 1400, 0.8),
  handle: () => { knock(0, 0.12, 320); },
  rotate: () => { noise(0, 0.07, 0.15, 2600, 2); knock(0.07, 0.1, 400); },
  draw: () => { noise(0, 0.2, 0.2, 1100, 0.8); knock(0.2, 0.25, 250); },
  magalli: () => { knock(0, 0.8, 140); knock(0.16, 0.8, 140); },
  pass: () => { knock(0, 0.3, 160); knock(0.12, 0.2, 160); },
  start: () => { for (let i = 0; i < 26; i++) knock(i * 0.035 + Math.random() * 0.02, 0.1 + Math.random() * 0.15, 200 + Math.random() * 200); },
  join: () => { tone(520, 0, 0.14, 0.25); tone(780, 0.11, 0.2, 0.25); },
  leave: () => { tone(620, 0, 0.14, 0.2); tone(390, 0.11, 0.22, 0.2); },
  win: () => [392, 494, 587, 784].forEach((f, i) => tone(f, i * 0.12, 0.35, 0.25, 'triangle')),
  lose: () => [392, 370, 311].forEach((f, i) => tone(f, i * 0.2, 0.4, 0.22, 'triangle')),
  invite: () => { for (const at of [0, 0.22]) { tone(1320, at, 0.12, 0.2); tone(1760, at + 0.06, 0.14, 0.2); } },
  turn: () => tone(880, 0, 0.18, 0.18),
  shuffle: () => { for (let i = 0; i < 4; i++) knock(i * 0.04 + Math.random() * 0.02, 0.08 + Math.random() * 0.1, 260 + Math.random() * 200); noise(0, 0.18, 0.12, 1300, 0.8); },
  step: () => { noise(0, 0.07, 0.3, 260, 1, 'lowpass', bus.waiter); tone(90, 0, 0.06, 0.14, 'sine', bus.waiter); },
  serve: () => { tone(2100, 0, 0.14, 0.14, 'sine', bus.waiter); tone(3150, 0.015, 0.1, 0.08, 'sine', bus.waiter); noise(0, 0.05, 0.25, 900, 1, 'bandpass', bus.waiter); },
  sip: () => { noise(0, 0.32, 0.12, 2400, 3, 'bandpass', bus.waiter); noise(0.12, 0.2, 0.09, 3400, 4, 'bandpass', bus.waiter); },
  collect: () => { tone(2500, 0, 0.1, 0.12, 'sine', bus.waiter); tone(1900, 0.07, 0.12, 0.1, 'sine', bus.waiter); },
};
export type Sfx = keyof typeof SFX;

export function sfx(name: Sfx) {
  played.push(name);
  if (ctx?.state === 'running') SFX[name]();
}

export type Voice = 'domina' | 'dorak' | 'afalet' | 'mabrook' | 'yalla' | `waiter-${Cafe}`;
const voiceCache = new Map<Voice, Promise<AudioBuffer | null>>();
export function voice(name: Voice) {
  played.push(`voice:${name}`);
  if (!ctx) return;
  if (!voiceCache.has(name)) {
    voiceCache.set(name, fetch(`/voice/${name}.mp3`)
      .then((r) => (r.status === 200 ? r.arrayBuffer().then((b) => ctx!.decodeAudioData(b)) : null))
      .catch(() => null));
  }
  void voiceCache.get(name)!.then((buf) => {
    if (!buf) return;
    const s = ctx!.createBufferSource();
    s.buffer = buf; s.connect(name.startsWith('waiter') ? bus.waiter : bus.voice); s.start();
  });
}

// ---- ambience ------------------------------------------------------------
let wantedCafe: Cafe | null = null;
let stop: (() => void) | null = null;

export function startAmbience(cafe: Cafe | null) {
  if (cafe === wantedCafe && stop) return;
  wantedCafe = cafe;
  stop?.(); stop = null;
  if (!ctx || !cafe) return;
  const nodes: AudioScheduledSourceNode[] = [];
  const out = ctx.createGain();
  out.connect(bus.ambience);
  // murmur: several noise bands in the voice range, each swelling at its own pace
  const level = cafe === 'shams' ? 1 : cafe === 'khediwy' ? 0.75 : 0.45;
  for (const f of [240, 380, 520, 750]) {
    const s = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    const lfo = ctx.createOscillator(), depth = ctx.createGain();
    s.buffer = noiseBuf; s.loop = true; bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 5;
    g.gain.value = 0.09 * level; lfo.frequency.value = 0.4 + Math.random() * 2.5; depth.gain.value = 0.06 * level;
    lfo.connect(depth).connect(g.gain);
    s.connect(bp).connect(g).connect(out);
    s.start(0, Math.random()); lfo.start();
    nodes.push(s, lfo);
  }
  const events = setInterval(() => {
    if (ctx!.state !== 'running') return;
    const r = Math.random();
    if (r < 0.3) { const f = cafe === 'ahmedy' ? 2900 : 2300; tone(f, 0, 0.16, 0.05, 'sine', out); tone(f * 1.48, 0.012, 0.12, 0.03, 'sine', out); } // glass or cup
    else if (r < 0.36 && cafe === 'shams') { for (const at of [0, 0.22]) tone(410, at, 0.14, 0.025, 'square', out); }   // street horn
    else if (r < 0.42 && cafe === 'khediwy') tone(130, 0, 0.3, 0.05, 'sawtooth', out, 95);                              // creaking chair
  }, 900);
  const scale = [146.8, 155.6, 185, 196, 220, 233.1, 261.6, 293.7];    // hijaz on D
  let note = 0;
  const music = setInterval(() => {
    if (ctx!.state !== 'running' || volumes.music === 0) return;
    note = Math.max(0, Math.min(scale.length - 1, note + Math.floor(Math.random() * 5) - 2));
    tone(scale[note] * (cafe === 'khediwy' ? 1 : 2), 0, 1.1, 0.12, 'triangle', bus.music);
  }, 560);
  stop = () => { clearInterval(events); clearInterval(music); nodes.forEach((n) => n.stop()); out.disconnect(); };
}
