// Voz a texto dentro de la app (Whisper en el propio dispositivo, vía WebAssembly).
// La librería y el modelo se descargan la primera vez (hace falta internet) y se guardan en caché.
import { getState } from '../store/store.js';

const LIB_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.2';

export const ASR_MODELS = {
  fast: { id: 'Xenova/whisper-tiny', label: 'Rápido (40 MB)', words: false },
  good: { id: 'onnx-community/whisper-base_timestamped', label: 'Preciso (90 MB)', words: true },
  best: { id: 'Xenova/whisper-small', label: 'Máxima precisión (250 MB)', words: false },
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
let local = null;

/** Qué IA vienen dentro de la app (las pone el empaquetado). En la web normal no hay ninguna. */
export async function bundled() {
  if (local) return local;
  try {
    const r = await fetch(new URL('ai/manifest.json', document.baseURI));
    diag.manifest = `HTTP ${r.status}`;
    local = r.ok ? await r.json() : { lib: false, models: [] };
  } catch (e) {
    diag.manifest = `error: ${errText(e)}`;
    local = { lib: false, models: [] };
  }
  if (!Array.isArray(local.models)) local = { lib: false, models: [] };
  return local;
}

/** Lo que pasó al preparar la IA incluida (se muestra en el asistente para poder diagnosticar). */
export const diag = { manifest: '', lib: '', wasm: '', mode: '' };

const errText = (e) => String(e?.message || e).slice(0, 180);

async function blobUrl(url, type) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${url.split('/').pop()}`);
  return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type }));
}

export async function loadLib() {
  if (lib) return lib;
  const b = await bundled();
  diag.manifest = b.lib ? `incluida (${b.models.length} modelos)` : 'no incluida';
  if (b.lib) {
    const base = new URL('ai/lib/', document.baseURI).href;
    // 1) importar directo; 2) por si el servidor de la app da mal el tipo de archivo, importar desde un blob
    for (const how of ['directo', 'blob']) {
      try {
        const u = how === 'directo' ? base + 'transformers.min.js' : await blobUrl(base + 'transformers.min.js', 'text/javascript');
        lib = await import(/* @vite-ignore */ u);
        diag.mode = how;
        break;
      } catch (e) {
        diag.lib += `${how}: ${errText(e)} · `;
        lib = null;
      }
    }
    if (lib) {
      try {
        lib.env.localModelPath = new URL('ai/models/', document.baseURI).href;
        // el motor wasm también se carga desde blobs: no depende del tipo de archivo que sirva la app
        const mjs = await blobUrl(base + 'ort-wasm-simd-threaded.jsep.mjs', 'text/javascript');
        const wasm = await blobUrl(base + 'ort-wasm-simd-threaded.jsep.wasm', 'application/wasm');
        lib.env.backends.onnx.wasm.wasmPaths = { mjs, wasm };
        lib.env.backends.onnx.wasm.numThreads = 1;
      } catch (e) {
        diag.wasm = errText(e);
        lib.env.backends.onnx.wasm.wasmPaths = base; // intento clásico
      }
    }
  }
  if (!lib) {
    diag.mode = 'internet';
    const url = LIB_URL; // variable: el empaquetador no intenta resolver la dirección
    try {
      lib = await import(/* @vite-ignore */ url);
    } catch (e) {
      throw new Error(`No se pudo iniciar la IA${b.lib ? ' incluida (' + diag.lib + ')' : ''} ni descargarla (revisa internet): ${errText(e)}`.slice(0, 400));
    }
  }
  lib.env.useBrowserCache = true;
  return lib;
}

/** Elige entre la copia incluida en la app y la descarga, según el modelo. */
export async function prepareModel(L, modelId) {
  const b = await bundled();
  const here = b.lib && b.models.includes(modelId) && String(L.env.localModelPath || '').includes('/ai/models/');
  L.env.allowLocalModels = !!here;
  L.env.allowRemoteModels = !here;
  L.env.useBrowserCache = !here; // lo incluido no se duplica en la caché
  return !!here;
}

/** Marca con «incluido» las IA que ya vienen dentro de la app. */
export async function markBundled(models) {
  const b = await bundled();
  for (const m of Object.values(models)) if (b.lib && b.models.includes(m.id) && !m.label.includes('incluid')) m.label += ' · incluido';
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

/** Sube el volumen de audios flojos (sin pasar de 0.95) para que Whisper los entienda mejor. */
function normalize(a) {
  let peak = 0;
  for (let i = 0; i < a.length; i += 7) peak = Math.max(peak, Math.abs(a[i]));
  if (peak < 0.02 || peak > 0.6) return a;
  const g = Math.min(8, 0.9 / peak);
  const o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) o[i] = a[i] * g;
  return o;
}

async function getPipe(modelKey, onStatus) {
  if (pipes.has(modelKey)) return pipes.get(modelKey);
  const L = await loadLib();
  const model = ASR_MODELS[modelKey];
  await prepareModel(L, model.id);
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
  const audio = normalize(await clipAudio16k(clip));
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
  const voiced = voicedMask(audio);
  const junk = /^[\s\[\(♪\-–—*]*(música|music|aplausos|applause|silencio|risas|laughter)?[\s\]\)♪\-–—*.]*$/i;
  const spam = /(amara\.org|subtítulos realizados|suscríbete|subscribe|thanks for watching|gracias por ver)/i;
  const sec = (c) => [c.timestamp[0] ?? 0, c.timestamp[1] ?? (c.timestamp[0] ?? 0) + 0.5];
  const raw = (res.chunks || []).filter((c) => c.timestamp && c.text?.trim());
  const dur = audio.length / 16000;

  if (ASR_MODELS[model].words && raw.length && raw.every((c) => c.text.trim().split(/\s+/).length === 1)) {
    const words = raw
      .filter((c) => !junk.test(c.text) && !spam.test(c.text))
      .map((c) => {
        const [a, b] = sec(c);
        return { w: c.text.trim(), s: map(a), e: map(Math.max(b, a + 0.1)) };
      });
    return { kind: 'words', words };
  }

  // Segmentos: se filtra lo inventado en silencios y se reparten las palabras solo sobre el habla real
  let segs = raw.map((c) => {
    const [a, b] = sec(c);
    return { text: c.text.trim(), a, b: Math.min(Math.max(b, a + 0.3), dur) };
  });
  if (!segs.length && res.text?.trim()) segs = [{ text: res.text.trim(), a: 0, b: dur }];
  segs = segs.filter((g) => !junk.test(g.text) && !spam.test(g.text) && voicedRatio(voiced, g.a, g.b) > 0.06);
  segs = segs.filter((g, i) => i === 0 || g.text.toLowerCase() !== segs[i - 1].text.toLowerCase());
  const words = [];
  for (const g of segs) {
    for (const w of alignWords(g.text, g.a, g.b, voiced)) words.push({ w: w.w, s: map(w.s), e: map(w.e) });
  }
  return { kind: 'words', words };
}

// --- Alineación con la energía real del audio -------------------------------------------------
const FR = 320; // 20 ms a 16 kHz

/** true por cada trozo de 20 ms donde hay voz (umbral relativo, huecos cortos rellenados). */
export function voicedMask(audio) {
  const n = Math.floor(audio.length / FR);
  const rms = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = i * FR; j < (i + 1) * FR; j++) sum += audio[j] * audio[j];
    rms[i] = Math.sqrt(sum / FR);
  }
  const sorted = Float32Array.from(rms).sort();
  const p90 = sorted[Math.floor(n * 0.9)] || 0;
  const thr = Math.max(0.004, p90 * 0.14);
  const v = new Uint8Array(n);
  for (let i = 0; i < n; i++) v[i] = rms[i] > thr ? 1 : 0;
  // rellena huecos de menos de 160 ms (consonantes, respiraciones)
  let i = 0;
  while (i < n) {
    if (v[i]) { i++; continue; }
    let j = i;
    while (j < n && !v[j]) j++;
    if (i > 0 && j < n && j - i < 8) for (let k = i; k < j; k++) v[k] = 1;
    i = j;
  }
  return v;
}

function voicedRatio(v, a, b) {
  const fa = Math.max(0, Math.floor(a / 0.02));
  const fb = Math.min(v.length, Math.ceil(b / 0.02));
  if (fb <= fa) return 0;
  let c = 0;
  for (let i = fa; i < fb; i++) c += v[i];
  return c / (fb - fa);
}

const wWeight = (w) => Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length);

/** Reparte las palabras de un texto sobre los trozos con voz del intervalo [a,b] (segundos del audio). */
function alignWords(text, a, b, v) {
  const toks = text.split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  const fa = Math.max(0, Math.floor(a / 0.02));
  const fb = Math.min(v.length, Math.ceil(b / 0.02));
  const idx = [];
  for (let i = fa; i < fb; i++) if (v[i]) idx.push(i);
  if (idx.length < toks.length * 3) {
    // casi sin energía detectable: reparto proporcional simple
    const tot = toks.reduce((x, t) => x + wWeight(t), 0);
    let acc = 0;
    return toks.map((w) => {
      const s = a + (acc / tot) * (b - a);
      acc += wWeight(w);
      return { w, s, e: Math.max(s + 0.12, a + (acc / tot) * (b - a) - 0.03) };
    });
  }
  const tot = toks.reduce((x, t) => x + wWeight(t), 0);
  let acc = 0;
  return toks.map((w) => {
    const f0 = acc / tot;
    acc += wWeight(w);
    const f1 = acc / tot;
    const i0 = idx[Math.min(idx.length - 1, Math.floor(f0 * idx.length))];
    const i1 = idx[Math.min(idx.length - 1, Math.max(0, Math.ceil(f1 * idx.length) - 1))];
    const s = i0 * 0.02;
    // si la palabra cruza una pausa larga, termina donde se acaba el habla antes de la pausa
    let end = i1;
    const k0 = idx.indexOf(i0);
    for (let k = k0; k < idx.length - 1 && idx[k] < i1; k++) {
      if (idx[k + 1] - idx[k] > 15) { end = idx[k]; break; }
    }
    return { w, s, e: Math.max(s + 0.12, (end + 1) * 0.02) };
  });
}
