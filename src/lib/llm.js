// Modelo de lenguaje pequeño que corre en el propio dispositivo (transformers.js, de código abierto).
import { registerPlugin, Capacitor } from '@capacitor/core';
import { loadLib, prepareModel, diag } from './asr.js';

// ---- IA nativa (Android): plugin HazeLlm con MediaPipe; el modelo viene dentro del APK
const Native = registerPlugin('HazeLlm');
let nativeInfo = null;
export async function nativeStatus() {
  if (nativeInfo) return nativeInfo;
  try {
    nativeInfo = Capacitor?.isNativePlatform?.() ? await Native.status() : { available: false };
  } catch {
    nativeInfo = { available: false };
  }
  return nativeInfo;
}
let nativeReady = null;
export function nativeLoad() {
  if (!nativeReady) nativeReady = Native.load().catch((e) => { nativeReady = null; throw new Error(`IA nativa: ${String(e?.message || e).slice(0, 220)}`); });
  return nativeReady;
}

/** Texto de la conversación en el formato de Qwen (ChatML). */
export function qwenPrompt(messages) {
  return messages.map((m) => `<|im_start|>${m.role}\n${m.content}<|im_end|>\n`).join('') + '<|im_start|>assistant\n';
}

/** Conversa con la IA que haya: nativa (Android) o, si no, la de wasm elegida. Devuelve el texto. */
export async function chat(messages, { key = null, onStatus } = {}) {
  if ((await nativeStatus()).available) {
    onStatus?.('Preparando la IA (la primera vez tarda un poco)…');
    await nativeLoad();
    onStatus?.('Pensando…');
    const r = await Native.generate({ prompt: qwenPrompt(messages) });
    return String(r.text || '').replace(/<\|im_end\|>.*$/s, '').trim();
  }
  if (!key) throw new Error('NO_LLM');
  return askLlmChat(key, messages, onStatus);
}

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

async function askLlmChat(key, messages, onStatus) {
  const pipe = await loadLlm(key, onStatus);
  onStatus?.('Pensando…');
  const q3 = /qwen3/i.test(LLM_MODELS[key].id);
  const msgs = q3 ? messages.map((m, i) => (i === messages.length - 1 ? { ...m, content: `${m.content} /no_think` } : m)) : messages;
  const out = await pipe(msgs, { max_new_tokens: 300, do_sample: true, temperature: 0.7, top_p: 0.9, return_full_text: false });
  const g = out?.[0]?.generated_text;
  const txt = typeof g === 'string' ? g : g?.at?.(-1)?.content ?? '';
  return txt.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}
