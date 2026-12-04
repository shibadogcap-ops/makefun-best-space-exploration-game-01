// STARLIGHT DRIFT — procedural audio.
// WebAudio synthesis only: no audio files. The AudioContext is created lazily on
// the first sound call (which always originates from a user gesture). Press N
// to mute. Every function is a no-op when audio is unavailable (e.g. tests).

let ctx = null;
let master = null;
let muted = false;
const hum = { osc: null, gain: null, lfo: null };

function ensureCtx() {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.5;
}

function toggleMute() {
  setMuted(!muted);
  return muted;
}

function isMuted() {
  return muted;
}

/** One enveloped oscillator note. */
function blip({ freq = 440, freqEnd = null, dur = 0.15, type = 'sine', vol = 0.2, delay = 0 }) {
  const c = ensureCtx();
  if (!c || muted) return;
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + dur);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

/** Filtered noise burst for whooshes/zaps. */
function noiseBurst({ dur = 0.3, vol = 0.25, freq = 1200, q = 1, delay = 0 }) {
  const c = ensureCtx();
  if (!c || muted) return;
  const t0 = c.currentTime + delay;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  const gain = c.createGain();
  gain.gain.setValueAtTime(vol, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

/** Start (or keep) the engine thrust hum. */
function thrustHum(on) {
  const c = ensureCtx();
  if (!c) return;
  if (on && !hum.osc) {
    hum.osc = c.createOscillator();
    hum.osc.type = 'sawtooth';
    hum.osc.frequency.value = 55;
    const lfo = c.createOscillator();
    lfo.frequency.value = 9;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 8;
    lfo.connect(lfoGain).connect(hum.osc.frequency);
    hum.gain = c.createGain();
    hum.gain.gain.value = 0;
    hum.gain.gain.linearRampToValueAtTime(muted ? 0 : 0.06, c.currentTime + 0.15);
    hum.osc.connect(hum.gain).connect(master);
    hum.osc.start();
    lfo.start();
    hum.lfo = lfo;
  } else if (!on && hum.osc) {
    const old = hum.osc;
    const oldGain = hum.gain;
    const oldLfo = hum.lfo;
    hum.osc = null;
    hum.gain = null;
    hum.lfo = null;
    if (oldGain) oldGain.gain.linearRampToValueAtTime(0, c.currentTime + 0.2);
    setTimeout(() => {
      try { old.stop(); } catch { /* already stopped */ }
      try { oldLfo && oldLfo.stop(); } catch { /* already stopped */ }
    }, 300);
  }
}

function scanPing() {
  blip({ freq: 880, freqEnd: 1320, dur: 0.25, type: 'sine', vol: 0.18 });
  blip({ freq: 1760, dur: 0.12, type: 'sine', vol: 0.08, delay: 0.08 });
}

function discoveryChime() {
  blip({ freq: 523, dur: 0.18, type: 'triangle', vol: 0.22 });
  blip({ freq: 659, dur: 0.18, type: 'triangle', vol: 0.22, delay: 0.12 });
  blip({ freq: 784, dur: 0.34, type: 'triangle', vol: 0.24, delay: 0.24 });
}

function alarm() {
  blip({ freq: 220, freqEnd: 180, dur: 0.3, type: 'square', vol: 0.12 });
  blip({ freq: 220, freqEnd: 180, dur: 0.3, type: 'square', vol: 0.12, delay: 0.35 });
}

function jumpWhoosh() {
  noiseBurst({ dur: 1.1, vol: 0.3, freq: 600, q: 0.8 });
  blip({ freq: 120, freqEnd: 900, dur: 1.0, type: 'sawtooth', vol: 0.12 });
  blip({ freq: 240, freqEnd: 1800, dur: 0.9, type: 'sine', vol: 0.1, delay: 0.1 });
}

function laserZap() {
  blip({ freq: 1400, freqEnd: 220, dur: 0.12, type: 'square', vol: 0.1 });
  noiseBurst({ dur: 0.08, vol: 0.08, freq: 2400, q: 2 });
}

function coinBlip() {
  blip({ freq: 990, dur: 0.08, type: 'square', vol: 0.12 });
  blip({ freq: 1320, dur: 0.14, type: 'square', vol: 0.12, delay: 0.07 });
}

function explosion() {
  noiseBurst({ dur: 0.5, vol: 0.35, freq: 300, q: 0.6 });
  blip({ freq: 120, freqEnd: 40, dur: 0.4, type: 'sawtooth', vol: 0.18 });
}

export const Audio = {
  ensureCtx,
  setMuted,
  toggleMute,
  isMuted,
  thrustHum,
  scanPing,
  discoveryChime,
  alarm,
  jumpWhoosh,
  laserZap,
  coinBlip,
  explosion,
};

export default Audio;
