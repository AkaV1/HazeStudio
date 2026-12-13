// Voz a texto dentro de la app (Whisper en el propio dispositivo, vía WebAssembly).
// La librería y el modelo se descargan la primera vez (hace falta internet) y se guardan en caché.
import { getState } from '../store/store.js';

const LIB_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.2';

export const ASR_MODELS = {
  fast: { id: 'Xenova/whisper-tiny', label: 'Rápido (≈40 MB)', words: false },
  good: { id: 'onnx-community/whisper-base_timestamped', label: 'Preciso, palabra a palabra (≈90 MB)', words: true },
};
export const ASR_LANGS = [
  { id: 'spanish', label: 'Español' },
  { id: 'english', label: 'Inglés' },
  { id: 'portuguese', label: 'Portugués' },
  { id: 'french', label: 'Francés' },
  { id: 'german', label: 'Alemán' },
  { id: 'italian', label: 'Italiano' },
  { id: 'auto', label: 'Detectar idioma' },
];

let lib = null;
const pipes = new Map();

async function loadLib() {
  if (!lib) {
    const url = LIB_URL; // variable: el empaquetador no intenta resolver la dirección
    try {
      lib = await import(/* @vite-ignore */ url);
    } catch (e) {
      throw new Error(`No se pudo descargar la librería de voz (revisa internet): ${e?.message || e}`.slice(0, 200));
    }
    lib.env.allowLocalModels = false;
    lib.env.useBrowserCache = true;
  }
  return lib;
}

/** Audio de un clip (con su recorte y velocidad) como Float32 mono a 16 kHz. */
export async function clipAudio16k(clip) {
  const m = getState().media[clip.mediaId];
  if (!m?.url) throw new Error('No encuentro el archivo de este clip');
  const buf = await (await fetch(m.url)).arrayBuffer();
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  let dec;
  try {
    dec = await ctx.decodeAudioData(buf.slice(0));
  } catch {
    throw new Error('Este clip no tiene audio que pueda leer');
  } finally {
    ctx.close?.();
  }
  const from = Math.max(0, clip.trimStart);
  const srcLen = clip.duration * clip.speed;
  const to = Math.min(dec.duration, from + srcLen);
  const len = Math.max(1, Math.round((to - from) * 16000));
  const off = new OfflineAudioContext(1, len, 16000);
  const src = off.createBufferSource();
  src.buffer = dec;
  src.connect(off.destination);
  src.start(0, from, to - from);
  const out = await off.startRendering();
  return out.getChannelData(0);
}

async function getPipe(modelKey, onStatus) {
  if (pipes.has(modelKey)) return pipes.get(modelKey);
  const L = await loadLib();
  const model = ASR_MODELS[modelKey];
  const files = {};
  const cb = {
    progress_callback: (p) => {
      if (p.status === 'progress' && p.file) {
        files[p.file] = p.progress;
        const vals = Object.values(files);
        onStatus?.(`Descargando modelo… ${Math.round(vals.reduce((a, b) => a + b, 0) / vals.length)}%`);
      } else if (p.status === 'ready') onStatus?.('Modelo listo');
    },
  };
  // prueba varias combinaciones (cuantizado / completo, wasm / automático) hasta que una cargue
  let pipe = null;
  let lastErr = null;
  for (const o of [{ dtype: 'q8', device: 'wasm' }, { dtype: 'fp32', device: 'wasm' }, {}]) {
    try {
      pipe = await L.pipeline('automatic-speech-recognition', model.id, { ...o, ...cb });
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!pipe) throw lastErr;
  pipes.set(modelKey, pipe);
  return pipe;
}

/**
 * Transcribe un clip. Devuelve palabras con tiempos de la LÍNEA DE TIEMPO:
 * [{ w, s, e }] o, si el modelo no da palabras, segmentos [{ text, s, e }] (kind: 'segments').
 */
export async function transcribeClip(clip, { model = 'fast', lang = 'spanish', onStatus } = {}) {
  onStatus?.('Preparando audio…');
  const audio = await clipAudio16k(clip);
  if (audio.length < 1600) throw new Error('El clip es demasiado corto');
  let pipe;
  try {
    pipe = await getPipe(model, onStatus);
  } catch (e) {
    const m = String(e?.message || e);
    throw new Error(`No se pudo cargar el modelo de voz: ${m}`.slice(0, 220));
  }
  onStatus?.('Escuchando…');
  const opts = { chunk_length_s: 30, stride_length_s: 5, task: 'transcribe', return_timestamps: ASR_MODELS[model].words ? 'word' : true };
  if (lang !== 'auto') opts.language = lang;
  let res;
  try {
    res = await pipe(audio, opts);
  } catch (e) {
    if (!ASR_MODELS[model].words) throw e;
    // el modelo no dio tiempos por palabra: reintenta con segmentos
    res = await pipe(audio, { ...opts, return_timestamps: true });
  }
  const map = (t) => clip.start + t / clip.speed;
  const chunks = (res.chunks || []).filter((c) => c.timestamp && c.text?.trim());
  const sec = (c) => [c.timestamp[0] ?? 0, c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 0.5];
  if (ASR_MODELS[model].words && chunks.length && chunks.every((c) => c.text.trim().split(/\s+/).length === 1)) {
    return {
      kind: 'words',
      words: chunks.map((c) => {
        const [a, b] = sec(c);
        return { w: c.text.trim(), s: map(a), e: map(Math.max(b, a + 0.1)) };
      }),
    };
  }
  if (!chunks.length && res.text?.trim()) {
    return { kind: 'segments', segments: [{ text: res.text.trim(), s: clip.start, e: clip.start + clip.duration }] };
  }
  return {
    kind: 'segments',
    segments: chunks.map((c) => {
      const [a, b] = sec(c);
      return { text: c.text.trim(), s: map(a), e: map(b) };
    }),
  };
}
