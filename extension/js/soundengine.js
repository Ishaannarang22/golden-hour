// The soundscape synthesizer: Web Audio scenes (no audio files) and a custom stream URL, one at a time.
// It runs where the sound should live: in the extension, the offscreen document (offscreen.js), so it outlasts a
// reload of the tab; on the bridge-served page, the page itself. The dashboard talks to sounds.js, never to this.

export const SCENES = [
  { id: 'rain', label: 'Rainfall', color: '#2f5560' },
  { id: 'thunder', label: 'Thunderstorm', color: '#3b4150' },
  { id: 'ocean', label: 'Ocean', color: '#245a73' },
  { id: 'creek', label: 'Creek', color: '#2e6a66' },
  { id: 'forest', label: 'Forest', color: '#2f5a37' },
  { id: 'wind', label: 'Wind', color: '#58646b' },
  { id: 'fire', label: 'Campfire', color: '#7a3b22' },
  { id: 'train', label: 'Train', color: '#5d5a55' },
  { id: 'binaural', label: 'Binaural', color: '#4b3470' },
  { id: 'white', label: 'White noise', color: '#6b6f72' },
  { id: 'pink', label: 'Pink noise', color: '#7b5f68' },
  { id: 'brown', label: 'Brown noise', color: '#5f4a3a' },
];

let ctx;
let master;
let active = null;     // { id, url, bus, stops, el, wired, startedAt }
let paused = false;
const buffers = {};

function audio() {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function noiseBuffer(type) {
  if (buffers[type]) return buffers[type];
  const len = ctx.sampleRate * 8;
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (type === 'white') d[i] = w * 0.5;
      else if (type === 'pink') {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      } else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
  }
  return (buffers[type] = buf);
}

function noise(type, out, { gain = 1, filters = [] } = {}) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(type);
  src.loop = true;
  src.loopStart = Math.random() * 4;
  let node = src;
  const made = filters.map(([kind, freq, q = 0.7]) => {
    const f = ctx.createBiquadFilter();
    f.type = kind; f.frequency.value = freq; f.Q.value = q;
    node.connect(f); node = f;
    return f;
  });
  const g = ctx.createGain();
  g.gain.value = gain;
  node.connect(g).connect(out);
  src.start(0, Math.random() * 6);
  return { src, gain: g, filters: made };
}

function lfo(param, rate, depth, base) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.value = rate;
  g.gain.value = depth;
  if (base != null) param.value = base;
  o.connect(g).connect(param);
  o.start();
  return o;
}

// Repeats fn at a random interval; returns a stopper.
function every(minMs, maxMs, fn) {
  let t;
  let alive = true;
  const loop = () => {
    if (!alive) return;
    fn();
    t = setTimeout(loop, minMs + Math.random() * (maxMs - minMs));
  };
  t = setTimeout(loop, Math.random() * maxMs);
  return () => { alive = false; clearTimeout(t); };
}

function burst(out, { type = 'white', dur = 0.02, freq = 3000, q = 1, kind = 'bandpass', level = 0.3, attack = 0.002 }) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(type);
  const f = ctx.createBiquadFilter();
  f.type = kind; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  const now = ctx.currentTime;
  g.gain.setValueAtTime(0, now);
  g.gain.linearRampToValueAtTime(level, now + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, now + attack + dur);
  src.connect(f).connect(g).connect(out);
  src.start(now, Math.random() * 6, attack + dur + 0.05);
}

function chirp(out) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const now = ctx.currentTime;
  const base = 2600 + Math.random() * 1800;
  o.type = 'sine';
  const notes = 2 + Math.floor(Math.random() * 3);
  g.gain.setValueAtTime(0, now);
  for (let i = 0; i < notes; i++) {
    const t = now + i * 0.13;
    o.frequency.setValueAtTime(base, t);
    o.frequency.exponentialRampToValueAtTime(base * (1.25 + Math.random() * 0.3), t + 0.08);
    g.gain.linearRampToValueAtTime(0.035, t + 0.01);
    g.gain.linearRampToValueAtTime(0, t + 0.09);
  }
  o.connect(g).connect(out);
  o.start(now);
  o.stop(now + notes * 0.13 + 0.1);
}

const BUILD = {
  white: (out) => { noise('white', out, { gain: 0.35, filters: [['lowpass', 9000]] }); },
  pink: (out) => { noise('pink', out, { gain: 0.7 }); },
  brown: (out) => { noise('brown', out, { gain: 0.8 }); },
  rain: (out) => {
    noise('pink', out, { gain: 0.55, filters: [['highpass', 500], ['lowpass', 6500]] });
    noise('brown', out, { gain: 0.25, filters: [['lowpass', 400]] });
    return [every(15, 90, () => burst(out, { freq: 2500 + Math.random() * 4000, q: 2, level: 0.08 + Math.random() * 0.12, dur: 0.015 }))];
  },
  thunder: (out) => {
    const stops = BUILD.rain(out);
    stops.push(every(12000, 32000, () => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer('brown');
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.frequency.value = 140;
      const g = ctx.createGain();
      const now = ctx.currentTime;
      const len = 4 + Math.random() * 4;
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(1.6, now + 0.6 + Math.random());
      g.gain.exponentialRampToValueAtTime(0.001, now + len);
      src.connect(f).connect(g).connect(out);
      src.start(now, Math.random() * 4, len + 0.1);
    }));
    return stops;
  },
  ocean: (out) => {
    const body = noise('brown', out, { gain: 0.5, filters: [['lowpass', 700]] });
    const foam = noise('white', out, { gain: 0.04, filters: [['highpass', 2200], ['lowpass', 8000]] });
    const a = lfo(body.gain.gain, 0.075, 0.45, 0.55);
    const b = lfo(foam.gain.gain, 0.075, 0.035, 0.04);
    const c = lfo(body.filters[0].frequency, 0.075, 350, 700);
    return [() => [a, b, c].forEach((o) => o.stop())];
  },
  creek: (out) => {
    const water = noise('white', out, { gain: 0.16, filters: [['bandpass', 1500, 0.5], ['lowpass', 5000]] });
    noise('pink', out, { gain: 0.18, filters: [['highpass', 300]] });
    const stop = every(60, 220, () => {
      water.filters[0].frequency.setTargetAtTime(900 + Math.random() * 1800, ctx.currentTime, 0.05);
    });
    return [stop, every(80, 300, () => burst(out, { freq: 1200 + Math.random() * 2500, q: 6, level: 0.05, dur: 0.04 }))];
  },
  wind: (out) => {
    const w = noise('pink', out, { gain: 0.6, filters: [['bandpass', 450, 0.9]] });
    const a = lfo(w.filters[0].frequency, 0.05, 260, 450);
    const b = lfo(w.gain.gain, 0.09, 0.3, 0.55);
    return [() => [a, b].forEach((o) => o.stop())];
  },
  forest: (out) => {
    const stops = BUILD.wind(out);
    stops.push(every(1800, 6000, () => chirp(out)));
    return stops;
  },
  fire: (out) => {
    noise('brown', out, { gain: 0.6, filters: [['lowpass', 450]] });
    noise('pink', out, { gain: 0.05, filters: [['highpass', 1800]] });
    return [
      every(40, 260, () => burst(out, { freq: 2000 + Math.random() * 3000, q: 0.8, level: 0.15 + Math.random() * 0.3, dur: 0.006 })),
      every(800, 3000, () => burst(out, { type: 'pink', freq: 600, q: 0.6, level: 0.35, dur: 0.12, attack: 0.01 })),
    ];
  },
  train: (out) => {
    const hum = noise('brown', out, { gain: 0.65, filters: [['lowpass', 260]] });
    const sway = lfo(hum.gain.gain, 0.2, 0.08, 0.65);
    noise('pink', out, { gain: 0.07, filters: [['bandpass', 1200, 0.5]] });
    let beat = 0;
    const id = setInterval(() => {
      const accent = beat % 4 < 2;
      burst(out, { type: 'brown', kind: 'lowpass', freq: 380, level: accent ? 0.9 : 0.5, dur: 0.09, attack: 0.004 });
      beat++;
    }, 210);
    return [() => { clearInterval(id); sway.stop(); }];
  },
  binaural: (out) => {
    const merger = ctx.createChannelMerger(2);
    const l = ctx.createOscillator();
    const r = ctx.createOscillator();
    l.frequency.value = 200; r.frequency.value = 210;   // 10 Hz alpha beat
    const g = ctx.createGain();
    g.gain.value = 0.12;
    l.connect(merger, 0, 0); r.connect(merger, 0, 1);
    merger.connect(g).connect(out);
    l.start(); r.start();
    noise('pink', out, { gain: 0.12, filters: [['lowpass', 1200]] });
    return [() => { l.stop(); r.stop(); }];
  },
};


function fadeTo(v, secs = 1.2) {
  const now = ctx.currentTime;
  master.gain.cancelScheduledValues(now);
  master.gain.setValueAtTime(master.gain.value, now);
  master.gain.linearRampToValueAtTime(v, now + secs);
}

let volume = 0.5;
let report = () => {};
// Where errors go, such as a custom URL that will not play: report({ error }).
export const onError = (fn) => { report = fn; };

// Plays a scene. Asking for the one already playing keeps it going (and unpauses it) instead of starting over.
export async function start(id, url, { vol = volume, fade = 1.6 } = {}) {
  volume = vol;
  if (active && active.id === id && (id !== 'custom' || active.url === url)) {
    if (paused) resume();
    fadeTo(volume, 0.15);
    if (active.el && !active.wired) active.el.volume = volume;
    return;
  }
  audio();
  await stop(0.6);
  const bus = ctx.createGain();
  bus.connect(master);
  let stops = [];
  let el;
  let wired = false;
  if (id === 'custom') {
    el = new Audio(url);
    el.crossOrigin = 'anonymous';
    el.loop = true;
    try {
      ctx.createMediaElementSource(el).connect(bus);
      wired = true;
    } catch {
      el.volume = volume;
    }
    el.play().catch(() => report({ error: 'That URL could not be played.' }));
  } else {
    stops = BUILD[id]?.(bus) || [];
  }
  active = { id, url: id === 'custom' ? url : '', bus, stops, el, wired, startedAt: Date.now() };
  paused = false;
  fadeTo(volume, fade);
}

export function stop(secs = 1.2) {
  if (!active) return Promise.resolve();
  const was = active;
  paused = false;
  if (ctx.state === 'suspended') ctx.resume();
  active = null;
  fadeTo(0, secs);
  return new Promise((resolve) => setTimeout(() => {
    was.stops.forEach((s) => s());
    was.el?.pause();
    was.bus.disconnect();
    resolve();
  }, secs * 1000 + 30));
}

export function setVolume(v) {
  volume = v;
  if (!active) return;
  fadeTo(v, 0.15);
  if (active.el && !active.wired) active.el.volume = v;
}

// Pause keeps the scene loaded; stop() ends it.
export function pause() {
  if (!active || paused) return;
  paused = true;
  ctx.suspend();
  active.el?.pause();
}
export function resume() {
  if (!active || !paused) return;
  paused = false;
  ctx.resume();
  active.el?.play().catch(() => {});
}

// True while a scene should be sounding but the browser holds the audio back until the person clicks or types.
export async function held() {
  if (!active || paused) return false;
  await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
  return ctx.state !== 'running';
}

// running: the audio clock is moving (false while paused, or held back by the browser).
export const state = () => ({ id: active?.id || null, url: active?.url || '', paused, volume, startedAt: active?.startedAt || 0, running: ctx?.state === 'running' });
export const sceneLabel = (id) => (id === 'custom' ? 'Custom' : SCENES.find((s) => s.id === id)?.label || id);
