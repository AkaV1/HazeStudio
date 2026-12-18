// Asistente de edición: convierte frases en acciones del editor.
// 1) Reglas en español (instantáneas, sin descargar nada). 2) Si hay un modelo de IA cargado, entiende frases libres.
import {
  store, findClip, seek, undo, redo, splitAtPlayhead, deleteSelected, duplicateClip, setClipSpeed, patchGroup,
  applyFilter, applyTransition, detachAudio, cleanVoice, freezeFrame, addMarker, setProject, makeTextClip, insertClip, subtitleTrack, applySubtitles,
  restyleSubtitles, removeSubtitles, replaceWithSegments, clipEnd,
} from '../store/store.js';
import { LUTS, TRANSITIONS, RATIOS } from './presets.js';
import { SUB_STYLES, wordsFromSegments } from './subtitles.js';
import { clipAudio16k, transcribeClip, voicedMask, diag, bundled } from './asr.js';
import { chat, nativeStatus } from './llm.js';

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function selClip() {
  const s = store.getState();
  const f = s.selectedId ? findClip(s.tracks, s.selectedId) : null;
  return f?.clip ?? null;
}

/** Clip de video/audio sobre el que actuar: el seleccionado o el que está bajo el cabezal. */
function mediaTarget() {
  const s = store.getState();
  const c = selClip();
  if (c && c.mediaId) return c;
  for (const t of s.tracks) {
    if (t.kind === 'text') continue;
    const h = t.clips.find((x) => x.mediaId && s.currentTime >= x.start && s.currentTime < clipEnd(x));
    if (h) return h;
  }
  for (const t of s.tracks) {
    const f = t.clips.find((x) => x.mediaId && s.media[x.mediaId]?.kind !== 'image');
    if (f) return f;
  }
  return null;
}

function needClip(loose = false) {
  const c = selClip() ?? (loose ? mediaTarget() : null);
  if (!c) throw new Error('Primero toca un clip para seleccionarlo');
  return c;
}

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

export const ACTIONS = {
  say: { desc: 'responder con un texto', run: ({ text }) => String(text || '') },
  diag: {
    desc: 'diagnóstico de la IA',
    run: async () => {
      const b = await bundled();
      const mem = navigator.deviceMemory ? `${navigator.deviceMemory} GB de RAM` : 'RAM desconocida';
      return `Diagnóstico de la IA\n· Incluida en la app: ${b.lib ? 'sí' : 'no'} (${(b.models || []).join(', ') || 'sin modelos'})\n· Manifest: ${diag.manifest || '—'}\n· Librería: ${diag.mode || 'sin cargar'} ${diag.lib}\n· Motor wasm: ${diag.wasm || 'ok'}\n· WebGPU: ${navigator.gpu ? 'sí' : 'no'} · ${mem}`;
    },
  },
  split: { desc: 'cortar/dividir el clip en la posición actual', run: () => { splitAtPlayhead(); return 'Corté el clip en la posición actual'; } },
  delete: { desc: 'borrar el clip seleccionado', run: () => { needClip(); deleteSelected(); return 'Borré el clip seleccionado'; } },
  duplicate: { desc: 'duplicar el clip seleccionado', run: () => { duplicateClip(needClip().id); return 'Dupliqué el clip'; } },
  undo: { desc: 'deshacer', run: () => { undo(); return 'Deshecho'; } },
  redo: { desc: 'rehacer', run: () => { redo(); return 'Rehecho'; } },
  speed: {
    desc: 'velocidad del clip seleccionado; args: value (0.25 a 8, 1 es normal)',
    run: ({ value }) => { const v = Math.min(8, Math.max(0.1, num(value, 1))); setClipSpeed(needClip(true).id, v); return `Velocidad ${v}x`; },
  },
  volume: {
    desc: 'volumen del clip seleccionado; args: value (0 a 200, 100 es normal)',
    run: ({ value }) => { const v = Math.min(200, Math.max(0, num(value, 100))); patchGroup(needClip(true).id, 'audio', { volume: v }); return `Volumen ${v}%`; },
  },
  mute: { desc: 'silenciar el audio del clip seleccionado', run: () => { patchGroup(needClip(true).id, 'audio', { volume: 0 }); return 'Audio silenciado'; } },
  filter: {
    desc: `aplicar filtro de color; args: id (${LUTS.map((l) => l.id).join(', ')})`,
    run: ({ id }) => {
      const l = LUTS.find((x) => x.id === id || norm(x.label) === norm(String(id)));
      if (!l) throw new Error('No conozco ese filtro');
      applyFilter(l.id, needClip(true).id);
      return `Filtro ${l.label}`;
    },
  },
  transition: {
    desc: `transición al empezar el clip seleccionado; args: id (${TRANSITIONS.map((t) => t.id).join(', ')})`,
    run: ({ id }) => {
      const t = TRANSITIONS.find((x) => x.id === id || norm(x.label) === norm(String(id)));
      if (!t) throw new Error('No conozco esa transición');
      applyTransition(t.id, needClip(true).id, 'in');
      return `Transición ${t.label}`;
    },
  },
  add_text: {
    desc: 'añadir un texto en la posición actual; args: text',
    run: ({ text }) => {
      const c = makeTextClip(null, store.getState().currentTime);
      c.text = String(text || 'Texto').slice(0, 120);
      c.name = c.text.slice(0, 20);
      insertClip(c);
      return `Añadí el texto «${c.text}»`;
    },
  },
  ratio: {
    desc: `formato del video; args: value (${Object.keys(RATIOS).join(', ')})`,
    run: ({ value }) => {
      const r = String(value).replace('/', ':');
      if (!RATIOS[r]) throw new Error('Formatos: ' + Object.keys(RATIOS).join(', '));
      setProject({ ratio: r });
      return `Formato ${r}`;
    },
  },
  detach_audio: { desc: 'separar el audio del video seleccionado', run: () => { detachAudio(needClip(true).id); return 'Separé el audio'; } },
  freeze: { desc: 'congelar el fotograma del cabezal 2 segundos', run: () => { freezeFrame(2); return 'Congelando el fotograma'; } },
  clean_voice: { desc: 'limpiar la voz / quitar el ruido de fondo del clip seleccionado', run: () => { cleanVoice(needClip(true).id); return 'Limpiando la voz, te aviso cuando esté'; } },
  marker: { desc: 'poner un marcador en la posición actual', run: () => { addMarker(store.getState().currentTime); return 'Marcador puesto'; } },
  goto: {
    desc: 'ir a un momento; args: time (segundos) o "start"/"end"',
    run: ({ time }) => {
      const d = store.getState().duration;
      seek(time === 'start' ? 0 : time === 'end' ? d : num(time, 0));
      return 'Listo';
    },
  },
  remove_silences: {
    desc: 'quitar los silencios del clip de video/audio; args opcional: seconds (pausa mínima, 0.4 por defecto)',
    run: async ({ seconds }, ui) => removeSilences(mediaTarget(), num(seconds, 0.4), ui),
  },
  subtitles: {
    desc: `generar subtítulos automáticos escuchando el audio; args: style (${SUB_STYLES.map((s) => s.id).join(', ')}), lang (spanish, english...)`,
    run: async ({ style, lang }, ui) => autoSubtitles(style, lang || 'spanish', ui),
  },
  subtitle_style: {
    desc: `cambiar el estilo de los subtítulos ya creados; args: style (${SUB_STYLES.map((s) => s.id).join(', ')})`,
    run: ({ style }) => {
      if (!subtitleTrack()) throw new Error('Todavía no hay subtítulos; pídeme generarlos');
      const st = SUB_STYLES.find((s) => s.id === style || norm(s.label) === norm(String(style)));
      if (!st) throw new Error('No conozco ese estilo');
      restyleSubtitles(st.id);
      return `Estilo ${st.label}`;
    },
  },
  remove_subtitles: { desc: 'quitar los subtítulos', run: () => { removeSubtitles(); return 'Quité los subtítulos'; } },
};

export async function removeSilences(clip, minGap, ui) {
  if (!clip) throw new Error('Añade un video o audio a la línea de tiempo');
  ui?.status('Analizando el audio…');
  const audio = await clipAudio16k(clip);
  const v = voicedMask(audio);
  const FR = 0.02;
  const need = Math.round(minGap / FR);
  const pad = 0.1;
  const segs = [];
  let i = 0;
  const n = v.length;
  let start = -1;
  let lastVoiced = -1;
  for (i = 0; i < n; i++) {
    if (v[i]) {
      if (start < 0) start = i;
      lastVoiced = i;
    } else if (start >= 0 && i - lastVoiced >= need) {
      segs.push([start, lastVoiced + 1]);
      start = -1;
    }
  }
  if (start >= 0) segs.push([start, lastVoiced + 1]);
  const total = (audio.length / 16000);
  const merged = [];
  for (const [a, b] of segs) {
    const A = Math.max(0, a * FR - pad);
    const B = Math.min(total, b * FR + pad);
    if (merged.length && A <= merged[merged.length - 1].b) merged[merged.length - 1].b = Math.max(B, merged[merged.length - 1].b);
    else merged.push({ a: A, b: B });
  }
  if (!merged.length) throw new Error('No encontré voz en este clip');
  const removed = replaceWithSegments(clip.id, merged);
  if (!removed) return 'No encontré silencios largos que quitar';
  return `Quité ${removed.toFixed(1)} s de silencios (${merged.length} tramos)`;
}

export async function autoSubtitles(styleId, lang, ui) {
  const st = store.getState();
  let targets = [];
  const c = selClip();
  if (c && c.mediaId) targets = [c];
  else {
    for (const t of st.tracks) {
      if (t.kind === 'text' || t.subs) continue;
      for (const x of t.clips) if (x.mediaId && !x.muted && st.media[x.mediaId]?.kind !== 'image') targets.push(x);
    }
    targets.sort((a, b) => a.start - b.start);
  }
  if (!targets.length) throw new Error('Añade un video o audio a la línea de tiempo');
  const words = [];
  for (const [i, t] of targets.entries()) {
    const pre = targets.length > 1 ? `Clip ${i + 1}/${targets.length}: ` : '';
    const r = await transcribeClip(t, { model: 'fast', lang, onStatus: (m) => ui?.status(pre + m) });
    words.push(...(r.kind === 'words' ? r.words : wordsFromSegments(r.segments)));
  }
  if (!words.length) throw new Error('No se detectó voz');
  const sid = SUB_STYLES.find((s) => s.id === styleId)?.id ?? 'beast';
  const n = applySubtitles(words, sid, { pos: 'bottom', size: 100 });
  return `Creé ${n} subtítulos`;
}

// ------------------------------------------------------------------ reglas en español
const STYLE_WORDS = {
  beast: ['mrbeast', 'mister beast', 'mr beast', 'beast'], beastGold: ['dorado', 'amarillo grande'], hormozi: ['hormozi'],
  comic: ['comic', 'comico'], classic: ['clasico'], minimal: ['minimalista', 'minimal'], neon: ['neon'], alert: ['alerta', 'rojo'], pastel: ['pastel', 'rosa'],
};
const LANG_WORDS = { english: ['ingles', 'english'], portuguese: ['portugues'], french: ['frances'], german: ['aleman'], italian: ['italiano'] };
const FILTER_WORDS = { bw: ['blanco y negro', 'b/n', 'gris'], vivid: ['vivido', 'vivo', 'colorido'], warm: ['calido'], cool: ['frio'], vintage: ['vintage', 'retro', 'antiguo'] };

function pickStyle(q) {
  for (const [id, ws] of Object.entries(STYLE_WORDS)) if (ws.some((w) => q.includes(w))) return id;
  return null;
}

/** Devuelve [{name,args}] si reconoce la frase; si no, null. */
export function parseRules(text) {
  const q = norm(text);
  const out = [];
  if (/^(hola|buenas|hey|buenos dias|buenas tardes|buenas noches|que tal)\b/.test(q)) return [{ name: 'say', args: { text: 'Hola 👋 Dime qué quieres hacer con tu video: «quita los silencios», «ponle subtítulos estilo MrBeast», «corta aquí», «velocidad 2x»…' } }];
  if (/(que puedes|que sabes|ayuda|como funciona|comandos)/.test(q)) return [{ name: 'say', args: { text: 'Puedo: quitar silencios, generar subtítulos (MrBeast, Hormozi, cómic…), cortar, borrar, duplicar, deshacer, cambiar velocidad y volumen, silenciar, separar audio, poner filtros, transiciones y textos, y cambiar el formato (vertical, cuadrado, horizontal).' } }];
  if (/^(gracias|ok|vale|listo|perfecto)\b/.test(q)) return [{ name: 'say', args: { text: 'De nada 🙂' } }];
  if (/^diagnostico/.test(q)) return [{ name: 'diag', args: {} }];
  const has = (...ws) => ws.some((w) => q.includes(w));
  const speedM = q.match(/(\d+(?:[.,]\d+)?)\s*x\b/) || q.match(/(?:velocidad|a)\s*(\d+(?:[.,]\d+)?)/);
  if (has('silencio', 'pausas') && has('quita', 'quitar', 'elimina', 'corta', 'cortar', 'borra', 'remueve')) out.push({ name: 'remove_silences', args: {} });
  else if (has('subtitul') && has('quita', 'quitar', 'borra', 'elimina')) out.push({ name: 'remove_subtitles', args: {} });
  else if (has('subtitul')) {
    const style = pickStyle(q);
    const hasSubs = !!subtitleTrack();
    if (hasSubs && style && has('cambia', 'pon el estilo', 'estilo')) out.push({ name: 'subtitle_style', args: { style } });
    else {
      let lang = 'spanish';
      for (const [l, ws] of Object.entries(LANG_WORDS)) if (ws.some((w) => q.includes(w))) lang = l;
      out.push({ name: 'subtitles', args: { style: style || 'beast', lang } });
    }
  } else if (has('deshaz', 'deshacer')) out.push({ name: 'undo', args: {} });
  else if (has('rehaz', 'rehacer')) out.push({ name: 'redo', args: {} });
  else if (has('duplica')) out.push({ name: 'duplicate', args: {} });
  else if (has('congela', 'congelar', 'freeze')) out.push({ name: 'freeze', args: {} });
  else if (has('ruido', 'limpia la voz', 'limpiar la voz', 'limpia el audio', 'mejora el audio', 'mejora la voz')) out.push({ name: 'clean_voice', args: {} });
  else if (has('separa') && has('audio')) out.push({ name: 'detach_audio', args: {} });
  else if (has('marcador', 'marca aqui')) out.push({ name: 'marker', args: {} });
  else if (has('silencia', 'mutea', 'quita el audio', 'quitar audio', 'sin audio', 'sin sonido')) out.push({ name: 'mute', args: {} });
  else if (has('corta', 'cortar', 'divide', 'dividir', 'parte aqui') && !has('silencio')) out.push({ name: 'split', args: {} });
  else if (has('borra', 'elimina', 'quita el clip', 'quitar el clip', 'borrar')) out.push({ name: 'delete', args: {} });
  else if (has('velocidad', 'rapido', 'rapida', 'acelera', 'lento', 'lenta', 'camara lenta', 'desacelera', 'ralentiza')) {
    let v = speedM ? Number(speedM[1].replace(',', '.')) : null;
    if (v == null) v = has('lento', 'lenta', 'camara lenta', 'desacelera', 'ralentiza') ? 0.5 : 2;
    out.push({ name: 'speed', args: { value: v } });
  } else if (has('volumen', 'sube el audio', 'baja el audio')) {
    const m = q.match(/(\d+)\s*%?/);
    out.push({ name: 'volume', args: { value: m ? Number(m[1]) : has('baja') ? 50 : 150 } });
  } else if (has('filtro', 'color')) {
    for (const [id, ws] of Object.entries(FILTER_WORDS)) if (ws.some((w) => q.includes(w))) out.push({ name: 'filter', args: { id } });
  } else if (has('transicion')) {
    for (const t of TRANSITIONS) if (t.id !== 'none' && q.includes(norm(t.label.replace(/[←→↑↓+−]/g, '').trim()))) { out.push({ name: 'transition', args: { id: t.id } }); break; }
    if (!out.length) out.push({ name: 'transition', args: { id: 'fade' } });
  } else if (has('formato', 'vertical', 'horizontal', 'cuadrado', 'tiktok', 'reels', 'shorts', 'youtube')) {
    const r = has('vertical', 'tiktok', 'reels', 'shorts', '9:16') ? '9:16' : has('cuadrado', '1:1', 'instagram') ? '1:1' : '16:9';
    out.push({ name: 'ratio', args: { value: r } });
  } else if (/(escribe|pon|agrega|anade|añade)\s+(un\s+)?texto/.test(q)) {
    const m = text.match(/["“«](.+?)["”»]/) || text.match(/texto[: ]+(.+)$/i);
    if (m) out.push({ name: 'add_text', args: { text: m[1].trim() } });
  } else if (has('al inicio', 'al principio', 've al inicio')) out.push({ name: 'goto', args: { time: 'start' } });
  else if (has('al final', 've al final')) out.push({ name: 'goto', args: { time: 'end' } });
  return out.length ? out : null;
}

const SYSTEM = (state) => `Eres Haze, la asistente de un editor de video en el celular. Hablas en español, con tono amable y breve (máximo 4 frases). Puedes conversar de cualquier tema, explicar cosas y dar ideas de edición.
Si la persona pide hacer algo en el editor, hazlo añadiendo al FINAL una línea que empiece con @@ y un arreglo JSON de acciones. Acciones: split, delete, duplicate, undo, redo, speed{value}, volume{value 0-200}, mute, filter{id}, transition{id}, add_text{text}, ratio{value 9:16|1:1|16:9}, detach_audio, marker, remove_silences, subtitles{style,lang}, subtitle_style{style}, remove_subtitles. Estilos de subtítulos: ${SUB_STYLES.map((x) => x.id).join(', ')}.
Si no hay nada que hacer, no pongas @@.
Estado del editor: ${state}
Ejemplos:
Persona: ponlo en cámara lenta
Haze: Listo, a media velocidad. @@[{"name":"speed","args":{"value":0.5}}]
Persona: hazlo vertical para tiktok
Haze: Formato vertical. @@[{"name":"ratio","args":{"value":"9:16"}}]
Persona: cuéntame un chiste
Haze: ¿Por qué el editor llevó una escalera? Para llegar a la línea de tiempo más alta. 😄`;

// memoria corta de la conversación (para que pueda hablarse de seguido)
const convo = [];

function stateSummary() {
  const s = store.getState();
  const c = selClip();
  return `${s.duration.toFixed(0)} s de video, posición ${s.currentTime.toFixed(1)} s, ${c ? `clip seleccionado: ${c.type}` : 'sin clip seleccionado'}.`;
}

/**
 * Ejecuta una frase. ui = { status(msg) }. Devuelve un texto para mostrar en el chat.
 * llmKey: clave del modelo de IA si la persona lo activó (null = solo reglas).
 */
export async function runPrompt(text, { llmKey = null, ui } = {}) {
  let plan = parseRules(text);
  let say = '';
  if (!plan) {
    const native = (await nativeStatus()).available;
    if (!native && !llmKey) {
      return 'Para charlar y entender frases libres necesito la IA: usa la versión del APK con IA incluida, o elige un modelo arriba. Mientras tanto entiendo órdenes como: «quita los silencios», «ponle subtítulos estilo MrBeast», «corta aquí», «velocidad 2x», «hazlo vertical».';
    }
    const msgs = [{ role: 'system', content: SYSTEM(stateSummary()) }];
    for (const m of convo.slice(-6)) msgs.push(m);
    msgs.push({ role: 'user', content: text });
    const raw = await chat(msgs, { key: llmKey, onStatus: (m) => ui?.status(m) });
    const m = raw.match(/@@\s*(\[[\s\S]*\])/);
    say = (m ? raw.slice(0, m.index) : raw).trim();
    let acts = [];
    if (m) {
      try {
        acts = JSON.parse(m[1]).filter((a) => ACTIONS[a?.name]);
      } catch {
        acts = [];
      }
    }
    convo.push({ role: 'user', content: text }, { role: 'assistant', content: say || '(hecho)' });
    plan = acts;
  } else {
    convo.push({ role: 'user', content: text });
  }
  const results = [];
  for (const a of plan) {
    try {
      results.push(await ACTIONS[a.name].run(a.args || {}, ui));
    } catch (e) {
      results.push(`⚠ ${e.message || e}`);
    }
  }
  if (say) results.unshift(say);
  if (!results.length) return 'Entendido.';
  const out = results.join('\n');
  if (!say) convo.push({ role: 'assistant', content: out });
  return out;
}
