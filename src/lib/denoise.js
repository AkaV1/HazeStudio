// Limpieza de voz con RNNoise (red neuronal de código abierto, BSD-3 / vía @jitsi/rnnoise-wasm, Apache-2.0).
// Todo se procesa en el dispositivo, sin internet.
const RATE = 48000;
const FRAME = 480;

async function decodeMono(blob) {
  const buf = await blob.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const ab = await ctx.decodeAudioData(buf);
  const n = ab.length;
  const out = new Float32Array(n);
  for (let ch = 0; ch < ab.numberOfChannels; ch++) {
    const d = ab.getChannelData(ch);
    for (let i = 0; i < n; i++) out[i] += d[i] / ab.numberOfChannels;
  }
  return out;
}

export function floatToWav(samples, rate = RATE) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return new Blob([buf], { type: 'audio/wav' });
}

/** Aplica RNNoise a un Float32Array mono a 48 kHz (en el rango -1..1). */
export async function denoiseSamples(input, onProgress) {
  const { default: create } = await import('../vendor/rnnoise-sync.js');
  const mod = await create();
  const state = mod._rnnoise_create(0);
  const inPtr = mod._malloc(FRAME * 4);
  const outPtr = mod._malloc(FRAME * 4);
  const inIdx = inPtr >> 2;
  const outIdx = outPtr >> 2;
  const out = new Float32Array(input.length);
  const frames = Math.ceil(input.length / FRAME);
  for (let f = 0; f < frames; f++) {
    const o = f * FRAME;
    for (let i = 0; i < FRAME; i++) mod.HEAPF32[inIdx + i] = (input[o + i] || 0) * 32768;
    mod._rnnoise_process_frame(state, outPtr, inPtr);
    const len = Math.min(FRAME, input.length - o);
    for (let i = 0; i < len; i++) out[o + i] = mod.HEAPF32[outIdx + i] / 32768;
    if (f % 400 === 0) {
      onProgress?.(f / frames);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  mod._free(inPtr);
  mod._free(outPtr);
  mod._rnnoise_destroy(state);
  return out;
}

/** Devuelve un File WAV con la voz limpia del medio indicado. */
export async function cleanVoiceFile(url, name, onProgress) {
  const blob = await (await fetch(url)).blob();
  const mono = await decodeMono(blob);
  const clean = await denoiseSamples(mono, onProgress);
  return new File([floatToWav(clean)], `${name} (voz limpia).wav`, { type: 'audio/wav' });
}
