// Modelo de lenguaje pequeño que corre en el propio dispositivo (transformers.js, de código abierto).
import { loadLib, prepareModel, diag } from './asr.js';

export const LLM_MODELS = {
  light: { id: 'onnx-community/Qwen2.5-0.5B-Instruct', label: 'Ligero · Qwen2.5 0.5B (≈750 MB)' },
  good: { id: 'onnx-community/Qwen3-0.6B-ONNX', label: 'Mejor · Qwen3 0.6B (≈0.9 GB)' },
};

const pipes = new Map();

/** Si la app trae un modelo de lenguaje incluido, lo usa como el de su categoría. */
export function applyBundledLlm(b) {
  if (b?.lib && b.llm && LLM_MODELS[b.llmKey]) {
    LLM_MODELS[b.llmKey].id = b.llm;
    LLM_MODELS[b.llmKey].label = `${b.llmKey === 'good' ? 'Mejor' : 'Ligero'} · ${b.llm.split('/')[1]} · incluido`;
  }
}

export const llmLoaded = (k) => pipes.has(k);

export async function loadLlm(key, onStatus) {
  if (pipes.has(key)) return pipes.get(key);
  const L = await loadLib();
  await prepareModel(L, LLM_MODELS[key].id);
  const files = {};
  const progress_callback = (p) => {
    if (p.status === 'progress' && p.file) {
      files[p.file] = p.progress;
      const v = Object.values(files);
      onStatus?.(`Descargando IA… ${Math.round(v.reduce((a, b) => a + b, 0) / v.length)}%`);
    }
  };
  const combos = [];
  if (typeof navigator !== 'undefined' && navigator.gpu) combos.push({ device: 'webgpu', dtype: 'q4f16' });
  combos.push({ device: 'wasm', dtype: 'q4' }, { device: 'wasm', dtype: 'q8' });
  let last = null;
  for (const o of combos) {
    try {
      const pipe = await L.pipeline('text-generation', LLM_MODELS[key].id, { ...o, progress_callback });
      pipes.set(key, pipe);
      return pipe;
    } catch (e) {
      last = e;
    }
  }
  throw new Error(`No se pudo cargar la IA (${diag.mode || '?'}${diag.lib ? ', ' + diag.lib : ''}${diag.wasm ? ', wasm: ' + diag.wasm : ''}): ${String(last?.message || last).slice(0, 220)}`);
}

/** Extrae el primer objeto JSON del texto (los modelos pequeños añaden palabras alrededor). */
export function parseJsonLoose(text) {
  const i = text.indexOf('{');
  if (i < 0) return null;
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    if (text[j] === '{') depth++;
    else if (text[j] === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(i, j + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function askLlm(key, system, user, onStatus) {
  const pipe = await loadLlm(key, onStatus);
  onStatus?.('Pensando…');
  // Qwen3 «piensa» antes de responder; «/no_think» lo apaga para que conteste directo y rápido
  const q3 = /qwen3/i.test(LLM_MODELS[key].id);
  const out = await pipe(
    [{ role: 'system', content: system }, { role: 'user', content: q3 ? `${user} /no_think` : user }],
    { max_new_tokens: 180, do_sample: false, return_full_text: false },
  );
  const g = out?.[0]?.generated_text;
  const txt = typeof g === 'string' ? g : g?.at?.(-1)?.content ?? '';
  return txt.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}
