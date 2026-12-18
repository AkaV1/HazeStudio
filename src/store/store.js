// Estado global de LineCut: pequeño store propio (sin dependencias) con
// historial deshacer/rehacer y todas las acciones de edición.
import { useRef, useSyncExternalStore } from 'react';
import {
  RATIOS,
  DEFAULT_TEXT_STYLE,
  DEFAULT_TRANSFORM,
  DEFAULT_CROP,
  DEFAULT_COLOR,
  DEFAULT_AUDIO,
  TEXT_TEMPLATES,
} from '../lib/presets.js';
import { clamp, uid } from '../lib/time.js';
import { buildLines, wordsFromText, getSubStyle } from '../lib/subtitles.js';
import { getAnim } from '../lib/fx/anim.js';
import {
  KF_PROPS, EPS, valueAt, setKf, kfIndexAt, hasKeyframes, localTime, splitKeyframes, shiftKeyframes,
  scaleKeyframes, propsFor, allTimes,
} from '../lib/keyframes.js';

// ------------------------------------------------------------------ store
function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    getState: () => state,
    setState(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      if (!next) return;
      state = { ...state, ...next };
      listeners.forEach((l) => l());
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

const newTrack = (kind, name) => ({
  id: uid('trk'),
  kind, // 'text' | 'video' | 'audio'
  name,
  muted: false,
  hidden: false,
  locked: false,
  clips: [],
});

const portrait = typeof window !== 'undefined' && window.innerHeight > window.innerWidth;

export const freshDocument = () => ({
  project: { name: 'Proyecto sin título', ratio: portrait ? '9:16' : '16:9', res: 1080, fps: 30 },
  tracks: [newTrack('text', 'Texto'), newTrack('video', 'Video'), newTrack('audio', 'Audio')],
  markers: [],
});

export const store = createStore({
  // --- pantalla y proyecto abierto
  view: 'home', // 'home' | 'editor'
  projectId: null,
  saveState: 'saved', // 'saved' | 'pending' | 'error'
  // --- documento (entra en el historial)
  ...freshDocument(),
  // --- biblioteca
  media: {},
  // --- transporte
  currentTime: 0,
  duration: 0,
  isPlaying: false,
  // --- vista
  zoom: 60, // píxeles por segundo en la línea de tiempo
  snapping: true,
  tool: 'select', // 'select' | 'cut'
  selectedId: null,
  previewZoom: 1,
  // --- UI
  assetTab: 'media',
  historyOpen: false,
  transSide: 'in', // transiciones: 'in' entrada | 'out' salida
  inspectorTab: null,
  appendMedia: false, // móvil: los medios nuevos van al final de la pista de video
  panel: null, // diseño compacto: 'assets' | 'inspector' | null
  drag: null, // arrastre de recursos hacia la línea de tiempo
  toast: null,
  exporting: null, // { progress, status, result }
  // --- historial
  past: [],
  future: [],
});

export const getState = store.getState;
if (typeof window !== 'undefined') window.__linecut = { getState: store.getState, setState: store.setState };

export function useStore(selector, eq = Object.is) {
  const ref = useRef(null);
  const get = () => {
    const v = selector(store.getState());
    if (ref.current && eq(ref.current.v, v)) return ref.current.v;
    ref.current = { v };
    return v;
  };
  return useSyncExternalStore(store.subscribe, get, get);
}

export const shallowEqual = (a, b) => {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is(a[k], b[k]));
};

// ---------------------------------------------------------------- helpers
export const trackKindFor = (type) =>
  type === 'audio' ? 'audio' : type === 'video' || type === 'image' ? 'video' : 'text';

export const clipEnd = (c) => c.start + c.duration;

export function calcDuration(tracks) {
  let d = 0;
  for (const t of tracks) for (const c of t.clips) d = Math.max(d, clipEnd(c));
  return d;
}

export function findClip(tracks, id) {
  if (!id) return null;
  for (let ti = 0; ti < tracks.length; ti++) {
    const ci = tracks[ti].clips.findIndex((c) => c.id === id);
    if (ci >= 0) return { clip: tracks[ti].clips[ci], track: tracks[ti], ti, ci };
  }
  return null;
}

const mapClip = (tracks, id, fn) =>
  tracks.map((t) =>
    t.clips.some((c) => c.id === id)
      ? { ...t, clips: t.clips.map((c) => (c.id === id ? fn(c) : c)) }
      : t,
  );

const isFree = (track, start, dur, ignoreId) =>
  track.clips.every(
    (c) => c.id === ignoreId || clipEnd(c) <= start + 1e-6 || c.start >= start + dur - 1e-6,
  );

/** Posición válida más cercana a `start` dentro de la pista (sin solapar clips). */
export function resolveStart(track, ignoreId, start, dur) {
  start = Math.max(0, start);
  if (isFree(track, start, dur, ignoreId)) return start;
  const cands = [];
  for (const c of track.clips) {
    if (c.id === ignoreId) continue;
    cands.push(clipEnd(c), c.start - dur);
  }
  let best = null;
  for (const cand of cands) {
    if (cand < 0) continue;
    if (!isFree(track, cand, dur, ignoreId)) continue;
    if (best === null || Math.abs(cand - start) < Math.abs(best - start)) best = cand;
  }
  return best;
}

// --------------------------------------------------------------- historial
let lastKey = null;
let lastTs = 0;
const snapshot = (s) => ({ project: s.project, tracks: s.tracks, markers: s.markers });

/** Aplica un cambio al documento. `key` agrupa cambios continuos (sliders, arrastres). */
function mutate(fn, key = null) {
  const s = store.getState();
  const doc = snapshot(s);
  const patch = fn(doc);
  if (!patch) return false;
  const now = Date.now();
  let past = s.past;
  if (!(key && key === lastKey && now - lastTs < 1200)) past = [...s.past, doc].slice(-100);
  lastKey = key;
  lastTs = now;
  const tracks = patch.tracks ?? s.tracks;
  const selectedId = s.selectedId && findClip(tracks, s.selectedId) ? s.selectedId : null;
  const duration = calcDuration(tracks);
  store.setState({
    ...patch,
    past,
    future: [],
    duration,
    selectedId,
    currentTime: Math.min(s.currentTime, duration),
  });
  return true;
}

/** Sustituye todo el documento (abrir / crear / cerrar proyecto). */
export function loadDocument({ projectId, project, tracks, markers, media, view }) {
  lastKey = null;
  store.setState({
    view,
    projectId,
    saveState: 'saved',
    project,
    tracks,
    markers,
    media,
    past: [],
    future: [],
    duration: calcDuration(tracks),
    currentTime: 0,
    isPlaying: false,
    selectedId: null,
    panel: null,
    drag: null,
    exporting: null,
    previewZoom: 1,
  });
}

export function undo() {
  const s = store.getState();
  if (!s.past.length) return;
  const prev = s.past[s.past.length - 1];
  lastKey = null;
  store.setState({
    ...prev,
    past: s.past.slice(0, -1),
    future: [snapshot(s), ...s.future].slice(0, 100),
    duration: calcDuration(prev.tracks),
    selectedId: findClip(prev.tracks, s.selectedId) ? s.selectedId : null,
  });
}

export function redo() {
  const s = store.getState();
  if (!s.future.length) return;
  const next = s.future[0];
  lastKey = null;
  store.setState({
    ...next,
    past: [...s.past, snapshot(s)].slice(-100),
    future: s.future.slice(1),
    duration: calcDuration(next.tracks),
    selectedId: findClip(next.tracks, s.selectedId) ? s.selectedId : null,
  });
}

/** Salta a un punto del historial (0 = inicio) deshaciendo o rehaciendo los pasos necesarios. */
export function jumpHistory(i) {
  let guard = 300;
  while (guard--) {
    const s = store.getState();
    const cur = s.past.length;
    if (i < cur) undo();
    else if (i > cur) redo();
    else break;
  }
}

// ------------------------------------------------------------------- toast
let toastTimer = null;
export function toast(msg) {
  store.setState({ toast: msg });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => store.setState({ toast: null }), 2200);
}

// ---------------------------------------------------------------- proyecto
export const projectSize = (project = store.getState().project) => RATIOS[project.ratio] ?? RATIOS['16:9'];

export function setProject(patch) {
  mutate((d) => ({ project: { ...d.project, ...patch } }), 'project');
}

// ----------------------------------------------------------------- medios
export function addMedia(item) {
  store.setState((s) => ({ media: { ...s.media, [item.id]: item } }));
  return item.id;
}
export function updateMedia(id, patch) {
  store.setState((s) => (s.media[id] ? { media: { ...s.media, [id]: { ...s.media[id], ...patch } } } : null));
}

// ----------------------------------------------------------------- clips
const baseClip = (type, extra) => ({
  id: uid('clip'),
  type,
  name: '',
  start: 0,
  duration: 3,
  trimStart: 0,
  speed: 1,
  reverse: false,
  transform: { ...DEFAULT_TRANSFORM },
  crop: { ...DEFAULT_CROP },
  color: { ...DEFAULT_COLOR },
  audio: { ...DEFAULT_AUDIO },
  transitionIn: null, // { type, duration }
  transitionOut: null,
  keyframes: {},
  ...extra,
});

export function makeMediaClip(media, start) {
  return baseClip(media.kind, {
    mediaId: media.id,
    name: media.name,
    start,
    duration: media.kind === 'image' ? 5 : Math.max(0.1, media.duration || 5),
  });
}

export function makeTextClip(template, start) {
  const tpl = template ?? TEXT_TEMPLATES[0];
  return baseClip('text', {
    name: tpl.label,
    text: tpl.text,
    style: { ...DEFAULT_TEXT_STYLE, ...tpl.style },
    start,
    duration: 3,
  });
}

export function makeStickerClip(emoji, start) {
  return baseClip('sticker', {
    name: 'Sticker',
    text: emoji,
    style: { ...DEFAULT_TEXT_STYLE, size: 160, bold: false },
    start,
    duration: 3,
  });
}

export function makeEffectClip(effectId, start) {
  return baseClip('effect', { name: 'Efecto', effectId, intensity: 100, start, duration: 3 });
}

/** Coloca un clip en una pista compatible; si no hay hueco crea una pista nueva. */
function placeClip(tracks, clip, preferTrackId) {
  const kind = trackKindFor(clip.type);
  const idxs = tracks.map((t, i) => (t.kind === kind ? i : -1)).filter((i) => i >= 0);
  // la pista principal de video es la más baja; las demás son superposiciones
  const ordered = kind === 'video' ? [...idxs].reverse() : idxs;
  if (preferTrackId) {
    const pi = tracks.findIndex((t) => t.id === preferTrackId);
    if (pi >= 0 && tracks[pi].kind === kind) ordered.unshift(pi);
  }
  for (const i of ordered) {
    const t = tracks[i];
    if (t.locked) continue;
    const start = resolveStart(t, clip.id, clip.start, clip.duration);
    if (start !== null && Math.abs(start - clip.start) < 1e-6) {
      const placed = { ...clip, start };
      const out = tracks.map((tr, j) => (j === i ? { ...tr, clips: [...tr.clips, placed] } : tr));
      return { tracks: out, trackId: t.id, clip: placed };
    }
  }
  // hueco no disponible: pista nueva
  const count = tracks.filter((t) => t.kind === kind).length + 1;
  const nt = newTrack(kind, kind === 'video' ? `Capa ${count}` : kind === 'audio' ? `Audio ${count}` : `Texto ${count}`);
  nt.clips = [clip];
  let out;
  if (kind === 'audio') out = [...tracks, nt];
  else if (kind === 'text') out = [nt, ...tracks];
  else {
    const firstVideo = tracks.findIndex((t) => t.kind === 'video');
    out = [...tracks.slice(0, firstVideo), nt, ...tracks.slice(firstVideo)];
  }
  return { tracks: out, trackId: nt.id, clip };
}

export function insertClip(clip, preferTrackId = null) {
  let placedId = null;
  mutate((d) => {
    const r = placeClip(d.tracks, clip, preferTrackId);
    placedId = r.clip.id;
    return { tracks: r.tracks };
  });
  if (placedId) store.setState({ selectedId: placedId });
  return placedId;
}

/** Punto único para añadir recursos desde cualquier panel o desde el arrastre. */
export function addAsset(payload, { time = null, trackId = null } = {}) {
  const s = store.getState();
  // en el móvil los medios se encadenan al final (como en las apps de edición de teléfono)
  const chain = s.appendMedia && time === null && payload.kind === 'media';
  const start = chain ? mainEnd(s) : time ?? s.currentTime;
  let clip = null;
  if (payload.kind === 'media') {
    const m = s.media[payload.id];
    if (!m) return;
    clip = makeMediaClip(m, start);
  } else if (payload.kind === 'text') {
    clip = makeTextClip(TEXT_TEMPLATES.find((t) => t.id === payload.id), start);
  } else if (payload.kind === 'sticker') {
    clip = makeStickerClip(payload.emoji, start);
  } else if (payload.kind === 'effect') {
    clip = makeEffectClip(payload.id, start);
  } else if (payload.kind === 'audio') {
    const m = s.media[payload.id];
    if (!m) return;
    clip = makeMediaClip(m, start);
  } else if (payload.kind === 'filter') {
    return applyFilter(payload.id, payload.clipId);
  } else if (payload.kind === 'transition') {
    return applyTransition(payload.id, payload.clipId, payload.side);
  }
  if (clip) return insertClip(clip, trackId);
}

/** Superpone un medio (imagen o video) en el cabezal, en una capa por encima de la pista principal. */
export function addOverlay(mediaId) {
  const s = store.getState();
  const m = s.media[mediaId];
  if (!m || m.kind === 'audio') return null;
  const clip = makeMediaClip(m, s.currentTime);
  clip.transform = { ...clip.transform, scale: 60 }; // más pequeño que el fondo para que se note
  let placed = null;
  mutate((d) => {
    const vids = d.tracks.map((t, i) => (t.kind === 'video' ? i : -1)).filter((i) => i >= 0);
    const main = vids[vids.length - 1];
    // reutiliza una capa superior libre; si no hay, crea una nueva encima de todas
    for (const i of vids) {
      if (i === main || d.tracks[i].locked) continue;
      const st = resolveStart(d.tracks[i], clip.id, clip.start, clip.duration);
      if (st !== null && Math.abs(st - clip.start) < 1e-6) {
        placed = clip.id;
        return { tracks: d.tracks.map((t, j) => (j === i ? { ...t, clips: [...t.clips, clip] } : t)) };
      }
    }
    const nt = newTrack('video', `Capa ${vids.length + 1}`);
    nt.clips = [clip];
    placed = clip.id;
    const first = vids.length ? vids[0] : d.tracks.length;
    return { tracks: [...d.tracks.slice(0, first), nt, ...d.tracks.slice(first)] };
  });
  if (placed) store.setState({ selectedId: placed });
  return placed;
}

// ------------------------------------------------------------ subtítulos
const animDefaults = (id) => {
  const o = {};
  for (const d of getAnim(id)?.params || []) o[d.id] = d.def;
  return o;
};

/** Crea (o rehace) la pista «Subtítulos» a partir de una lista de palabras con tiempo. */
export function applySubtitles(words, styleId, opts = {}) {
  const [W, H] = projectSize();
  const lines = buildLines(words, styleId, opts, W, H);
  if (!lines.length) return 0;
  mutate((d) => {
    const clips = lines.map((l) => {
      const c = makeTextClip(null, l.start);
      c.name = 'Subtítulo';
      c.text = l.text;
      c.duration = l.duration;
      c.style = l.style;
      c.words = l.words;
      c.transform = { ...c.transform, y: l.y, rotation: l.rot };
      if (l.anim) c.anim = { in: { id: l.anim.id, duration: l.anim.duration, p: animDefaults(l.anim.id) } };
      return c;
    });
    const nt = newTrack('text', 'Subtítulos');
    nt.clips = clips;
    nt.subs = { words, styleId, opts };
    return { tracks: [nt, ...d.tracks.filter((t) => !t.subs)] };
  });
  return lines.length;
}

export const subtitleTrack = (s = store.getState()) => s.tracks.find((t) => t.subs) ?? null;

/** Cambia estilo/opciones de los subtítulos ya creados (se regeneran desde las palabras guardadas). */
export function restyleSubtitles(styleId, optsPatch = {}) {
  const t = subtitleTrack();
  if (!t) return 0;
  return applySubtitles(t.subs.words, styleId ?? t.subs.styleId, { ...t.subs.opts, ...optsPatch });
}

/** Corrige el texto de una línea ya creada (y las palabras guardadas, para que no se pierda al cambiar de estilo). */
export function editSubtitleLine(clipId, text) {
  const t = subtitleTrack();
  const c = t?.clips.find((x) => x.id === clipId);
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (!c || !clean) return;
  const t0 = c.start - 0.001;
  const t1 = c.start + c.duration;
  const words = t.subs.words;
  const inside = words.filter((w) => w.s >= t0 && w.s < t1);
  const a = inside.length ? inside[0].s : c.start;
  const b = inside.length ? inside[inside.length - 1].e : t1;
  const repl = wordsFromText(clean, a, b);
  const firstIdx = inside.length ? words.indexOf(inside[0]) : words.findIndex((w) => w.s >= t1);
  const nw = [...words.slice(0, Math.max(0, firstIdx)), ...repl, ...words.slice(Math.max(0, firstIdx) + inside.length)];
  mutate((d) => ({
    tracks: d.tracks.map((tr) => (tr.subs
      ? { ...tr, subs: { ...tr.subs, words: nw }, clips: tr.clips.map((x) => (x.id === clipId ? { ...x, text: getSubStyle(tr.subs.styleId).upper ? clean.toLocaleUpperCase('es') : clean } : x)) }
      : tr)),
  }));
  restyleSubtitles();
}

export function removeSubtitles() {
  mutate((d) => (d.tracks.some((t) => t.subs) ? { tracks: d.tracks.filter((t) => !t.subs) } : null));
}

/**
 * Sustituye un clip por varios trozos seguidos (los tramos {a,b} son segundos del medio, desde el inicio del recorte).
 * Los clips siguientes de la pista se acercan para no dejar el hueco (como «quitar silencios»).
 */
export function replaceWithSegments(id, segs) {
  let removed = 0;
  mutate((d) => {
    const f = findClip(d.tracks, id);
    if (!f || !segs.length) return null;
    const c = f.clip;
    let t = c.start;
    const out = segs.map((g) => {
      const dur = (g.b - g.a) / c.speed;
      const n = { ...c, id: uid('clip'), start: t, trimStart: c.trimStart + g.a, duration: dur, keyframes: {}, transitionIn: null, transitionOut: null };
      t += dur;
      return n;
    });
    removed = c.duration - (t - c.start);
    if (removed < 0.05) return null;
    const end = clipEnd(c);
    return {
      tracks: d.tracks.map((tr) => (tr.id !== f.track.id
        ? tr
        : { ...tr, clips: [...tr.clips.filter((x) => x.id !== id).map((x) => (x.start >= end - 1e-6 ? { ...x, start: x.start - removed } : x)), ...out] })),
    };
  });
  return removed;
}

/** Curva de velocidad: multiplicador relativo a la velocidad del clip en cada punto de la fuente (u en 0..1). */
export function speedAt(points, u) {
  const p = [...points].sort((a, b) => a.t - b.t);
  if (u <= p[0].t) return p[0].v;
  for (let i = 1; i < p.length; i++) {
    if (u <= p[i].t) {
      const k = (u - p[i - 1].t) / Math.max(1e-6, p[i].t - p[i - 1].t);
      // interpolación en escala logarítmica: 0.5x→2x pasa por 1x a mitad de camino
      return Math.exp(Math.log(p[i - 1].v) * (1 - k) + Math.log(p[i].v) * k);
    }
  }
  return p[p.length - 1].v;
}

/**
 * Rampa de velocidad: trocea el clip en tramos cortos de la fuente y da a cada uno la velocidad de la curva.
 * Los clips siguientes de la pista se desplazan según el cambio de duración. Se deshace con un solo paso.
 * @returns duración nueva en segundos, o 0 si no se pudo.
 */
export function applySpeedRamp(id, points, steps = 16) {
  let newDur = 0;
  const f0 = findClip(store.getState().tracks, id);
  if (!f0 || f0.clip.reverse || !['video', 'audio'].includes(f0.clip.type) || points.length < 2) return 0;
  mutate((d) => {
    const f = findClip(d.tracks, id);
    const c = f.clip;
    const S = c.duration * c.speed;
    const n = Math.max(4, Math.min(steps, Math.round(c.duration / 0.12)));
    let t = c.start;
    const out = [];
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      const sp = clamp(c.speed * speedAt(points, u), 0.1, 100);
      const dur = S / n / sp;
      out.push({
        ...c,
        id: uid('clip'),
        start: t,
        trimStart: c.trimStart + (S * i) / n,
        duration: dur,
        speed: sp,
        keyframes: i === 0 ? c.keyframes : {},
        transitionIn: i === 0 ? c.transitionIn : null,
        transitionOut: i === n - 1 ? c.transitionOut : null,
        ramp: { group: c.ramp?.group ?? c.id, i, n },
      });
      t += dur;
    }
    newDur = t - c.start;
    const delta = newDur - c.duration;
    const end = clipEnd(c);
    return {
      tracks: d.tracks.map((tr) => (tr.id !== f.track.id
        ? tr
        : { ...tr, clips: [...tr.clips.filter((x) => x.id !== id).map((x) => (x.start >= end - 1e-6 ? { ...x, start: x.start + delta } : x)), ...out] })),
    };
  });
  return newDur;
}

/** Duplica un clip justo después del original. */
export function duplicateClip(id) {
  const f = findClip(store.getState().tracks, id);
  if (!f) return;
  const c = JSON.parse(JSON.stringify(f.clip));
  c.id = uid('clip');
  c.start = clipEnd(f.clip);
  insertClip(c, f.track.id);
}

/** Final de lo que ya hay en las pistas de video/imagen (donde se «encadena» el siguiente medio). */
export function mainEnd(s = store.getState()) {
  let e = 0;
  for (const t of s.tracks) if (t.kind === 'video') for (const c of t.clips) if (c.type !== 'effect') e = Math.max(e, clipEnd(c));
  return e;
}

export function selectClip(id) {
  store.setState({ selectedId: id });
}

export function patchClip(id, fn, key = null) {
  mutate((d) => {
    if (!findClip(d.tracks, id)) return null;
    return { tracks: mapClip(d.tracks, id, fn) };
  }, key ? `${key}:${id}` : null);
}

/**
 * Cambia un grupo de propiedades: patchGroup(id,'transform',{x:10}).
 * Si la propiedad tiene keyframes, el cambio se guarda como keyframe en el cabezal.
 */
export function patchGroup(id, group, patch) {
  const key = `${group}:${Object.keys(patch).join(',')}`;
  const s = store.getState();
  patchClip(
    id,
    (c) => {
      const local = localTime(c, s.currentTime);
      const base = {};
      let kfs = c.keyframes;
      for (const [k, v] of Object.entries(patch)) {
        if (KF_PROPS[k] === group && hasKeyframes(c, k)) kfs = { ...kfs, [k]: setKf(kfs[k], local, v) };
        else base[k] = v;
      }
      return { ...c, [group]: { ...c[group], ...base }, ...(kfs !== c.keyframes ? { keyframes: kfs } : {}) };
    },
    key,
  );
}

// ---------------------------------------------------------------- keyframes
/** Activa/quita el keyframe de una propiedad en el cabezal. */
export function toggleKeyframe(id, prop) {
  const s = store.getState();
  patchClip(id, (c) => {
    const local = localTime(c, s.currentTime);
    const list = c.keyframes?.[prop];
    const i = kfIndexAt(list, local);
    const group = KF_PROPS[prop];
    if (i >= 0) {
      const rest = list.filter((_, j) => j !== i);
      const kfs = { ...c.keyframes };
      if (rest.length) kfs[prop] = rest;
      else delete kfs[prop];
      // si era el último, la propiedad conserva el valor que tenía en este instante
      return { ...c, keyframes: kfs, ...(rest.length ? {} : { [group]: { ...c[group], [prop]: valueAt(c, prop, local) } }) };
    }
    return { ...c, keyframes: { ...c.keyframes, [prop]: setKf(list, local, valueAt(c, prop, local)) } };
  });
}

/** Añade (o quita, si ya están todos) un keyframe de todas las propiedades del clip en el cabezal. */
export function toggleAllKeyframes(id) {
  const s = store.getState();
  const f = findClip(s.tracks, id);
  if (!f) return toast('Selecciona un clip primero');
  const props = propsFor(f.clip);
  if (!props.length) return toast('Este clip no admite keyframes');
  const local = localTime(f.clip, s.currentTime);
  const allOn = props.every((p) => kfIndexAt(f.clip.keyframes?.[p], local) >= 0);
  patchClip(id, (c) => {
    const kfs = { ...c.keyframes };
    const base = { ...c };
    for (const p of props) {
      const list = kfs[p];
      if (allOn) {
        const rest = (list || []).filter((k) => Math.abs(k.t - local) >= EPS);
        if (rest.length) kfs[p] = rest;
        else {
          delete kfs[p];
          const g = KF_PROPS[p];
          base[g] = { ...base[g], [p]: valueAt(c, p, local) };
        }
      } else kfs[p] = setKf(list, local, valueAt(c, p, local));
    }
    return { ...base, keyframes: kfs };
  });
}

/** Cambia la suavidad del tramo que sale de los keyframes situados en el cabezal. */
export function setKeyframeEase(id, ease) {
  const s = store.getState();
  patchClip(id, (c) => {
    const local = localTime(c, s.currentTime);
    const kfs = {};
    for (const [p, list] of Object.entries(c.keyframes || {})) {
      kfs[p] = list.map((k) => (Math.abs(k.t - local) < EPS ? { ...k, e: ease } : k));
    }
    return { ...c, keyframes: kfs };
  });
}

export function clearKeyframes(id, prop = null) {
  patchClip(id, (c) => {
    const props = prop ? [prop] : Object.keys(c.keyframes || {});
    const kfs = { ...c.keyframes };
    const out = { ...c };
    const local = localTime(c, store.getState().currentTime);
    for (const p of props) {
      if (!kfs[p]) continue;
      const g = KF_PROPS[p];
      out[g] = { ...out[g], [p]: valueAt(c, p, local) };
      delete kfs[p];
    }
    return { ...out, keyframes: kfs };
  });
}

/** Mueve el cabezal al keyframe anterior/siguiente del clip. dir = -1 | 1 */
export function seekKeyframe(id, dir) {
  const s = store.getState();
  const f = findClip(s.tracks, id);
  if (!f) return;
  const times = allTimes(f.clip).map((t) => f.clip.start + t);
  const now = s.currentTime;
  const target = dir > 0 ? times.find((t) => t > now + EPS) : [...times].reverse().find((t) => t < now - EPS);
  if (target !== undefined) seek(target);
}

export function deleteClip(id) {
  mutate((d) => ({
    tracks: d.tracks.map((t) => (t.clips.some((c) => c.id === id) ? { ...t, clips: t.clips.filter((c) => c.id !== id) } : t)),
  }));
}
export function deleteSelected() {
  const s = store.getState();
  if (!s.selectedId) return toast('Selecciona un clip primero');
  deleteClip(s.selectedId);
}

export function splitClip(id, t) {
  mutate((d) => {
    const f = findClip(d.tracks, id);
    if (!f) return null;
    const c = f.clip;
    if (t <= c.start + 0.05 || t >= clipEnd(c) - 0.05) return null;
    const d1 = t - c.start;
    const d2 = clipEnd(c) - t;
    const isMedia = c.type === 'video' || c.type === 'audio';
    const [kl, kr] = splitKeyframes(c, d1);
    const left = { ...c, duration: d1, keyframes: kl, transitionOut: null, audio: { ...c.audio, fadeOut: 0 } };
    const right = {
      ...c,
      keyframes: kr,
      id: uid('clip'),
      start: t,
      duration: d2,
      transitionIn: null,
      audio: { ...c.audio, fadeIn: 0 },
    };
    if (isMedia || c.type === 'image') {
      if (!c.reverse) right.trimStart = c.trimStart + d1 * c.speed;
      else left.trimStart = c.trimStart + d2 * c.speed;
    }
    const tracks = d.tracks.map((tr, i) =>
      i === f.ti ? { ...tr, clips: tr.clips.flatMap((x) => (x.id === id ? [left, right] : [x])) } : tr,
    );
    return { tracks };
  });
}

export function splitAtPlayhead() {
  const s = store.getState();
  let target = s.selectedId ? findClip(s.tracks, s.selectedId) : null;
  if (!target || s.currentTime <= target.clip.start || s.currentTime >= clipEnd(target.clip)) {
    // sin selección válida: corta el clip visible/audible en el cabezal (el de la pista más alta)
    target = null;
    for (const t of s.tracks) {
      if (t.locked) continue;
      const c = t.clips.find((c) => s.currentTime > c.start + 0.05 && s.currentTime < clipEnd(c) - 0.05);
      if (c) {
        target = { clip: c };
        break;
      }
    }
  }
  if (!target) return toast('No hay ningún clip bajo el cabezal');
  splitClip(target.clip.id, s.currentTime);
}

/** Congela el fotograma del cabezal durante `dur` segundos (corta el clip y empuja lo que sigue). */
export async function freezeFrame(dur = 2) {
  const s = store.getState();
  const t = s.currentTime;
  const f = s.tracks.flatMap((tr) => tr.clips.filter((c) => c.type === 'video' && t > c.start + 0.05 && t < clipEnd(c) - 0.05).map((c) => ({ c, tr })))[0];
  if (!f) return toast('Pon el cabezal sobre un clip de video');
  try {
    const [{ engine }, { importFile }] = await Promise.all([import('../lib/engine.js'), import('../lib/media.js')]);
    const [W, H] = projectSize(s.project);
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    engine.drawTo(cv.getContext('2d'), W, H, s, t);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    const id = await importFile(new File([blob], `Fotograma congelado ${t.toFixed(1)}s.png`, { type: 'image/png' }));
    splitClip(f.c.id, t);
    mutate((d) => {
      const m = store.getState().media[id];
      const still = { ...makeMediaClip(m, t), duration: dur };
      const tracks = d.tracks.map((tr) => ({
        ...tr,
        clips: tr.clips.map((c) => (c.start >= t - 1e-6 && !tr.locked ? { ...c, start: c.start + dur } : c)),
      }));
      const placed = placeClip(tracks, still, f.tr.id);
      return { tracks: placed.tracks };
    });
    toast('Fotograma congelado');
  } catch (e) {
    toast('No se pudo congelar el fotograma');
  }
}

/** Mueve un clip (con cambio de pista opcional). Devuelve la posición final. */
export function moveClip(id, start, trackId) {
  mutate((d) => {
    const f = findClip(d.tracks, id);
    if (!f) return null;
    const c = f.clip;
    let target = d.tracks.find((t) => t.id === trackId) ?? f.track;
    if (target.kind !== f.track.kind || target.locked) target = f.track;
    const pos = resolveStart(target, id, start, c.duration);
    if (pos === null) return null;
    if (target.id === f.track.id && Math.abs(pos - c.start) < 1e-9) return null;
    const moved = { ...c, start: pos };
    const tracks = d.tracks.map((t) => {
      if (t.id === f.track.id && t.id === target.id) return { ...t, clips: t.clips.map((x) => (x.id === id ? moved : x)) };
      if (t.id === f.track.id) return { ...t, clips: t.clips.filter((x) => x.id !== id) };
      if (t.id === target.id) return { ...t, clips: [...t.clips, moved] };
      return t;
    });
    return { tracks };
  }, `move:${id}`);
}

/*
 * Mapa tiempo-del-clip -> tiempo-de-la-fuente:
 *   normal : trimStart + local * speed
 *   inversa: trimStart + (duration - local) * speed
 * En ambos casos el rango de fuente usado es [trimStart, trimStart + duration * speed].
 */

/** Recorta por la izquierda: `time` = nuevo inicio en la línea de tiempo. */
export function trimLeft(id, time, mediaDuration = Infinity) {
  mutate((d) => {
    const f = findClip(d.tracks, id);
    if (!f) return null;
    const c = f.clip;
    const isMedia = c.type === 'video' || c.type === 'audio';
    const prevEnd = Math.max(0, ...f.track.clips.filter((x) => x.id !== id && clipEnd(x) <= c.start + 1e-6).map(clipEnd));
    let minStart = prevEnd;
    if (isMedia) {
      // normal: no puede ir antes del inicio de la fuente; inversa: no puede pasar del final de la fuente
      minStart = c.reverse
        ? Math.max(minStart, clipEnd(c) - (mediaDuration - c.trimStart) / c.speed)
        : Math.max(minStart, c.start - c.trimStart / c.speed);
    }
    const ns = clamp(time, minStart, clipEnd(c) - 0.1);
    const delta = ns - c.start;
    const trimStart = isMedia && !c.reverse ? c.trimStart + delta * c.speed : c.trimStart;
    const nd = clipEnd(c) - ns;
    return {
      tracks: mapClip(d.tracks, id, (x) => ({
        ...x,
        start: ns,
        duration: nd,
        trimStart,
        keyframes: shiftKeyframes(x.keyframes, -delta, nd),
      })),
    };
  }, `trimL:${id}`);
}

/** Recorta por la derecha: `time` = nuevo final en la línea de tiempo. */
export function trimRight(id, time, mediaDuration = Infinity) {
  mutate((d) => {
    const f = findClip(d.tracks, id);
    if (!f) return null;
    const c = f.clip;
    const isMedia = c.type === 'video' || c.type === 'audio';
    const next = Math.min(Infinity, ...f.track.clips.filter((x) => x.id !== id && x.start >= clipEnd(c) - 1e-6).map((x) => x.start));
    let maxEnd = next;
    if (isMedia) maxEnd = Math.min(maxEnd, c.start + Math.max(0.1, (mediaDuration - c.trimStart) / c.speed));
    const ne = clamp(time, c.start + 0.1, Math.max(c.start + 0.1, maxEnd));
    return { tracks: mapClip(d.tracks, id, (x) => ({ ...x, duration: ne - c.start })) };
  }, `trimR:${id}`);
}

export function setClipSpeed(id, speed) {
  speed = clamp(speed, 0.1, 100);
  mutate((d) => {
    const f = findClip(d.tracks, id);
    if (!f) return null;
    const c = f.clip;
    let dur = Math.max(0.1, (c.duration * c.speed) / speed);
    const next = Math.min(Infinity, ...f.track.clips.filter((x) => x.id !== id && x.start >= clipEnd(c) - 1e-6).map((x) => x.start));
    dur = Math.min(dur, next - c.start);
    return {
      tracks: mapClip(d.tracks, id, (x) => ({
        ...x,
        speed,
        duration: dur,
        keyframes: scaleKeyframes(x.keyframes, dur / c.duration),
      })),
    };
  }, `speed:${id}`);
}

export function setClipReverse(id, reverse) {
  patchClip(id, (c) => ({ ...c, reverse }));
}

export function applyFilter(lutId, clipId) {
  const s = store.getState();
  const id = clipId ?? s.selectedId;
  const f = findClip(s.tracks, id);
  if (!f || !(f.clip.type === 'video' || f.clip.type === 'image')) return toast('Selecciona un clip de video o imagen');
  patchGroup(id, 'color', { lut: lutId });
}

/** side: 'in' (entrada) | 'out' (salida). Sin side usa el modo elegido en el panel. */
export function applyTransition(type, clipId, side) {
  const s = store.getState();
  const key = (side ?? s.transSide) === 'out' ? 'transitionOut' : 'transitionIn';
  const id = clipId ?? s.selectedId;
  const f = findClip(s.tracks, id);
  if (!f || f.clip.type === 'audio' || f.clip.type === 'effect') return toast('Selecciona un clip de video, imagen o texto');
  patchClip(id, (c) => ({
    ...c,
    [key]: type === 'none' ? null : { type, duration: c[key]?.duration ?? Math.min(1, c.duration / 2) },
  }));
}

/** Separa el audio de un clip de video a una pista de audio. */
export function detachAudio(id) {
  const s = store.getState();
  const f = findClip(s.tracks, id ?? s.selectedId);
  if (!f || f.clip.type !== 'video') return toast('Selecciona un clip de video');
  const c = f.clip;
  const audioClip = {
    ...c,
    id: uid('clip'),
    type: 'audio',
    name: `${c.name} (audio)`,
    transitionIn: null,
    audio: { ...c.audio },
  };
  mutate((d) => {
    const placed = placeClip(d.tracks, audioClip, null);
    return {
      tracks: mapClip(placed.tracks, c.id, (x) => ({ ...x, audio: { ...x.audio, volume: 0 } })),
    };
  });
  toast('Audio separado en una pista nueva');
}

/** Limpia el ruido de fondo del audio de un clip (RNNoise) y lo deja en una pista de audio nueva. */
export async function cleanVoice(id) {
  const s = store.getState();
  const f = findClip(s.tracks, id ?? s.selectedId);
  if (!f || (f.clip.type !== 'video' && f.clip.type !== 'audio')) return toast('Selecciona un clip con audio');
  const c = f.clip;
  const m = s.media[c.mediaId];
  if (!m) return;
  toast('Limpiando la voz… puede tardar un poco');
  try {
    const [{ cleanVoiceFile }, { importFile }] = await Promise.all([import('../lib/denoise.js'), import('../lib/media.js')]);
    const file = await cleanVoiceFile(m.url, m.name || 'Audio');
    const mediaId = await importFile(file);
    const audioClip = { ...c, id: uid('clip'), type: 'audio', mediaId, name: `${c.name} (voz limpia)`, transitionIn: null, audio: { ...c.audio } };
    mutate((d) => {
      const placed = placeClip(d.tracks, audioClip, null);
      return { tracks: mapClip(placed.tracks, c.id, (x) => ({ ...x, audio: { ...x.audio, volume: 0 } })) };
    });
    toast('Voz limpia lista en una pista nueva');
  } catch (e) {
    toast('No se pudo limpiar la voz');
  }
}

export function toggleTrack(trackId, prop) {
  mutate((d) => ({ tracks: d.tracks.map((t) => (t.id === trackId ? { ...t, [prop]: !t[prop] } : t)) }));
}

// ---------------------------------------------------------------- marcadores
/** Añade varias marcas a la vez (una sola entrada del historial). */
export function addMarkers(times) {
  mutate((d) => {
    const all = [...d.markers];
    for (const t of times) if (!all.some((m) => Math.abs(m - t) < 0.05)) all.push(t);
    return { markers: all.sort((a, b) => a - b) };
  });
}

export function addMarker(time) {
  mutate((d) => {
    const t = Math.round(time * 100) / 100;
    if (d.markers.some((m) => Math.abs(m - t) < 0.05)) return { markers: d.markers.filter((m) => Math.abs(m - t) >= 0.05) };
    return { markers: [...d.markers, t].sort((a, b) => a - b) };
  });
}

// ---------------------------------------------------------------- transporte
export function seek(t) {
  const s = store.getState();
  store.setState({ currentTime: clamp(t, 0, s.duration) });
}
export function play() {
  const s = store.getState();
  if (s.duration <= 0) return toast('Añade un clip para reproducir');
  const t = s.currentTime >= s.duration - 0.02 ? 0 : s.currentTime;
  store.setState({ isPlaying: true, currentTime: t });
}
export function pause() {
  store.setState({ isPlaying: false });
}
export function togglePlay() {
  store.getState().isPlaying ? pause() : play();
}
export function stepFrames(n) {
  const s = store.getState();
  pause();
  seek(s.currentTime + n / s.project.fps);
}

// ------------------------------------------------------------------- vista
export const setZoom = (z) => store.setState({ zoom: clamp(z, 6, 400) });
export const setTool = (tool) => store.setState({ tool });
export const toggleSnapping = () => store.setState((s) => ({ snapping: !s.snapping }));
