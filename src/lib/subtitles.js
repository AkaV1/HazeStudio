// Generador de subtítulos: estilos, reparto de palabras en líneas y creación de los clips de texto.
import { DEFAULT_TEXT_STYLE } from './presets.js';

/**
 * Cada estilo: tipografía/colores + animación de entrada + cuántas palabras por línea.
 * `colors`: colores que se van alternando palabra a palabra (el truco de los subtítulos «virales»).
 * Los tamaños están pensados para un lienzo de 1080 px de ancho y se escalan solos.
 */
export const SUB_STYLES = [
  {
    id: 'beast',
    label: 'MrBeast',
    words: 2,
    upper: true,
    colors: ['#ffffff', '#ffe500'],
    style: { font: 'anton', size: 150, bold: false, strokeWidth: 16, strokeColor: '#000000', shadow: true, shadowColor: '#000000', shadowBlur: 0, shadowX: 6, shadowY: 8, letterSpacing: 2 },
    anim: { id: 'bounceScaleA', duration: 0.28 },
    y: 0.2,
  },
  {
    id: 'beastGold',
    label: 'Amarillo grande',
    words: 2,
    upper: true,
    colors: ['#ffd400'],
    style: { font: 'anton', size: 160, bold: false, strokeWidth: 18, strokeColor: '#000000', shadow: true, shadowColor: '#000000', shadowBlur: 0, shadowX: 7, shadowY: 9, letterSpacing: 2 },
    anim: { id: 'bounceScaleA', duration: 0.25 },
    y: 0.2,
  },
  {
    id: 'hormozi',
    label: 'Hormozi',
    words: 3,
    upper: true,
    colors: ['#ffffff', '#ffffff', '#27f56b'],
    style: { font: 'archivoblack', size: 104, bold: false, strokeWidth: 12, strokeColor: '#000000', shadow: true, shadowColor: '#000000', shadowBlur: 10, shadowX: 0, shadowY: 6 },
    anim: { id: 'bounceScaleA', duration: 0.2 },
    y: 0.14,
  },
  {
    id: 'comic',
    label: 'Cómic',
    words: 2,
    upper: true,
    colors: ['#fff200', '#ffffff'],
    style: { font: 'bangers', size: 140, bold: false, strokeWidth: 14, strokeColor: '#d1001f', shadow: true, shadowColor: '#000000', shadowBlur: 0, shadowX: 7, shadowY: 7, letterSpacing: 3 },
    anim: { id: 'bounceScaleA', duration: 0.3 },
    tilt: 4,
    y: 0.18,
  },
  {
    id: 'classic',
    label: 'Clásico',
    words: 5,
    upper: false,
    colors: ['#ffffff'],
    style: { font: 'sans', size: 58, bold: true, bgEnabled: true, bgColor: '#000000', bgOpacity: 65 },
    anim: null,
    y: 0.38,
  },
  {
    id: 'minimal',
    label: 'Minimalista',
    words: 6,
    upper: false,
    colors: ['#ffffff'],
    style: { font: 'montserrat', size: 52, bold: false, shadow: true, shadowColor: '#000000', shadowBlur: 14, shadowX: 0, shadowY: 3 },
    anim: null,
    y: 0.4,
  },
  {
    id: 'neon',
    label: 'Neón',
    words: 3,
    upper: true,
    colors: ['#00f2fe', '#ff3df2'],
    style: { font: 'rounded', size: 100, bold: true, strokeWidth: 3, strokeColor: '#ffffff', shadow: true, shadowColor: '#00f2fe', shadowBlur: 28, shadowX: 0, shadowY: 0 },
    anim: { id: 'bounceScaleA', duration: 0.3 },
    y: 0.2,
  },
  {
    id: 'alert',
    label: 'Alerta roja',
    words: 3,
    upper: true,
    colors: ['#ffffff'],
    style: { font: 'impact', size: 96, bold: false, bgEnabled: true, bgColor: '#e8112d', bgOpacity: 100, strokeWidth: 0 },
    anim: { id: 'bounceScaleA', duration: 0.22 },
    y: 0.2,
  },
  {
    id: 'pastel',
    label: 'Rosa',
    words: 3,
    upper: false,
    colors: ['#ffffff'],
    style: { font: 'poppins', size: 84, bold: true, bgEnabled: true, bgColor: '#ff3d8b', bgOpacity: 100 },
    anim: { id: 'bounceScaleA', duration: 0.25 },
    y: 0.22,
  },
];
export const getSubStyle = (id) => SUB_STYLES.find((s) => s.id === id) ?? SUB_STYLES[0];

export const SUB_POSITIONS = [
  { id: 'bottom', label: 'Abajo', mul: 1 },
  { id: 'center', label: 'Centro', mul: 0 },
  { id: 'top', label: 'Arriba', mul: -1.15 },
];

// ------------------------------------------------------------- palabras → líneas
const PUNCT_END = /[.!?…]+["')\]]*$/;
const PUNCT_SOFT = /[,;:]+["')\]]*$/;

/**
 * words: [{ w, s, e }] con tiempos absolutos en la línea de tiempo.
 * Devuelve líneas [{ words:[...], start, end }] con como máximo `perLine` palabras;
 * corta además tras un punto o una pausa larga para que el texto siga a la voz.
 */
export function chunkWords(words, perLine = 2) {
  const out = [];
  let cur = [];
  const flush = () => {
    if (cur.length) out.push(cur);
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = cur[cur.length - 1];
    if (prev && w.s - prev.e > 0.7) flush();
    cur.push(w);
    const last = cur.length >= perLine;
    const endSentence = PUNCT_END.test(w.w);
    const softBreak = PUNCT_SOFT.test(w.w) && cur.length >= Math.max(1, perLine - 1) && perLine > 2;
    if (last || endSentence || softBreak) flush();
  }
  flush();
  return out.map((ws) => ({ words: ws, start: ws[0].s, end: ws[ws.length - 1].e }));
}

/** Reparte un texto escrito a mano a lo largo de [t0, t1] según la longitud de cada palabra. */
export function wordsFromText(text, t0, t1) {
  const lines = String(text)
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const toks = [];
  for (const line of lines) {
    const ws = line.split(/\s+/).filter(Boolean);
    ws.forEach((w, i) => toks.push({ w, weight: Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length) + (PUNCT_END.test(w) ? 3 : PUNCT_SOFT.test(w) ? 1.5 : 0) + (i === ws.length - 1 ? 2 : 0) }));
  }
  if (!toks.length) return [];
  const total = toks.reduce((a, t) => a + t.weight, 0);
  const span = Math.max(0.5, t1 - t0);
  let acc = 0;
  return toks.map((t) => {
    const s = t0 + (acc / total) * span;
    acc += t.weight;
    const e = t0 + (acc / total) * span;
    return { w: t.w, s, e: Math.max(s + 0.12, e - 0.04) };
  });
}

/** Convierte segmentos {text, s, e} (voz a texto sin tiempos por palabra) en palabras con tiempo estimado. */
export function wordsFromSegments(segments) {
  const out = [];
  for (const seg of segments) {
    const txt = String(seg.text || '').trim();
    if (!txt) continue;
    out.push(...wordsFromText(txt.replace(/\n/g, ' '), seg.s, Math.max(seg.e, seg.s + 0.4)));
  }
  return out;
}

// -------------------------------------------------------------------- clips
/** Datos de un clip de texto por cada línea; los pasa a `makeTextClip` el almacén. */
/** Resaltado por defecto de cada estilo (se puede cambiar en «Personalizar»). */
const HL_DEFAULT = {
  beast: { mode: 'pop', color: '#39ff6a' },
  beastGold: { mode: 'pop', color: '#ffffff' },
  hormozi: { mode: 'color', color: '#ffe500' },
  comic: { mode: 'pop', color: '#ff3d71' },
  classic: { mode: 'pill', color: '#ffd400' },
  minimal: { mode: 'underline', color: '#ffffff' },
  neon: { mode: 'color', color: '#ffffff' },
  alert: { mode: 'pill', color: '#ffffff' },
  pastel: { mode: 'pop', color: '#ff7ab8' },
};

export const HL_MODES = [
  { id: 'none', label: 'Ninguno' },
  { id: 'color', label: 'Color' },
  { id: 'pop', label: 'Salto' },
  { id: 'pill', label: 'Caja' },
  { id: 'underline', label: 'Subrayado' },
];

export const SUB_ANIMS = [
  { id: '', label: 'La del estilo' },
  { id: 'none', label: 'Ninguna' },
  { id: 'bounceScaleA', label: 'Rebote' },
  { id: 'appear', label: 'Aparecer' },
  { id: 'growA', label: 'Ampliar' },
  { id: 'zoomInA', label: 'Acercar' },
  { id: 'slideA', label: 'Deslizar' },
  { id: 'flyA', label: 'Volar' },
  { id: 'swingA', label: 'Péndulo' },
];

export const defaultHighlight = (styleId) => HL_DEFAULT[styleId] ?? { mode: 'color', color: '#ffe500' };

export function buildLines(words, styleId, opts, projectW, projectH) {
  const st = getSubStyle(styleId);
  const perLine = opts.perLine ?? st.words;
  const k = projectW / 1080;
  const lines = chunkWords(words, perLine);
  const pos = SUB_POSITIONS.find((p) => p.id === (opts.pos ?? 'bottom')) ?? SUB_POSITIONS[0];
  const sizeMul = (opts.size ?? 100) / 100;
  const yBottom = Math.round(projectH * (0.5 - st.y));
  const yPos = (pos.id === 'bottom' ? yBottom : pos.id === 'center' ? 0 : -yBottom) + (opts.yOff || 0);
  const upper = opts.upper ?? st.upper;
  const dh = defaultHighlight(styleId);
  const hl = { mode: opts.hlMode ?? dh.mode, color: opts.hlColor ?? dh.color, dim: !!opts.hlDim };
  const strokeBase = opts.strokeW ?? (st.style.strokeWidth || 0);
  return lines.map((ln, i) => {
    const toks = ln.words.map((w) => (upper ? w.w.toLocaleUpperCase('es') : w.w));
    const text = toks.join(' ');
    const color = opts.color || st.colors[i % st.colors.length];
    const next = lines[i + 1];
    let end = ln.end + 0.12;
    if (next && next.start - ln.end < 0.35) end = next.start;
    const dur = Math.max(0.3, end - ln.start);
    const base = Math.round(st.style.size * sizeMul * k);
    const em = ['anton', 'bebas', 'oswald'].includes(opts.font || st.style.font) ? 0.5 : 0.62;
    const fit = Math.floor((projectW * 0.8) / Math.max(1, text.length * em + strokeBase * 0.02));
    const size = Math.max(20, Math.min(base, fit));
    const sc = size / base;
    const shadowOn = opts.shadow ?? st.style.shadow;
    const anim = opts.anim === 'none' ? null : opts.anim ? { id: opts.anim, duration: 0.28 } : st.anim;
    return {
      text,
      start: ln.start,
      duration: dur,
      words: ln.words.map((w, j) => ({ w: toks[j], s: Math.max(0, w.s - ln.start), e: Math.max(0, w.e - ln.start) })),
      style: {
        ...DEFAULT_TEXT_STYLE,
        ...st.style,
        ...(opts.font ? { font: opts.font } : {}),
        ...(opts.bold != null ? { bold: opts.bold } : {}),
        ...(opts.italic != null ? { italic: opts.italic } : {}),
        ...(opts.letterSpacing != null ? { letterSpacing: opts.letterSpacing } : {}),
        ...(opts.bg ? { bgEnabled: true, bgColor: opts.bgColor || '#000000', bgOpacity: opts.bgOpacity ?? 70 } : {}),
        ...(opts.strokeColor ? { strokeColor: opts.strokeColor } : {}),
        size,
        strokeWidth: Math.round(strokeBase * sizeMul * k * sc),
        shadow: !!shadowOn,
        shadowX: (st.style.shadow ? st.style.shadowX || 0 : 3) * k,
        shadowY: (st.style.shadow ? st.style.shadowY || 0 : 4) * k,
        shadowColor: opts.shadowColor || st.style.shadowColor || '#000000',
        color,
        hl,
      },
      y: yPos,
      rot: st.tilt ? (i % 2 ? st.tilt : -st.tilt) : 0,
      anim,
    };
  });
}
