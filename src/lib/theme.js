// Personalización de colores de la app (se guarda en este dispositivo).
import { getPref, putPref, deletePref } from './db.js';

const KEY = 'linecut_theme_v2';

export const ACCENTS = [
  { id: 'blanco', label: 'Blanco', color: '#ffffff' },
  { id: 'rojo', label: 'Rojo', color: '#f2323f' },
  { id: 'naranja', label: 'Naranja', color: '#ff7a1a' },
  { id: 'amarillo', label: 'Amarillo', color: '#ffc933' },
  { id: 'verde', label: 'Verde', color: '#22c55e' },
  { id: 'cian', label: 'Cian', color: '#17c3d6' },
  { id: 'azul', label: 'Azul', color: '#3b82f6' },
  { id: 'violeta', label: 'Violeta', color: '#8b5cf6' },
  { id: 'rosa', label: 'Rosa', color: '#ec4899' },
  { id: 'plata', label: 'Plata', color: '#7b84a0' },
];

export const BACKGROUNDS = [
  { id: 'oscuro', label: 'Oscuro', app: '#121214', panel: '#1e1e24', panel2: '#25252b', line: '#2d2d35', hdr: '#16161a' },
  { id: 'negro', label: 'Negro', app: '#000000', panel: '#101010', panel2: '#1a1a1a', line: '#2c2c2c', hdr: '#000000' },
  { id: 'grafito', label: 'Grafito', app: '#1c1c20', panel: '#2a2a30', panel2: '#33333a', line: '#3d3d45', hdr: '#232327' },
  { id: 'noche', label: 'Azul noche', app: '#0e1320', panel: '#171e30', panel2: '#1e2740', line: '#2a3552', hdr: '#111827' },
  { id: 'bosque', label: 'Bosque', app: '#0f1512', panel: '#18211c', panel2: '#1f2b24', line: '#2b3a31', hdr: '#121a16' },
  { id: 'vino', label: 'Vino', app: '#160f13', panel: '#241920', panel2: '#2d202a', line: '#3b2a35', hdr: '#1b1217' },
];

export const DEFAULT_THEME = { accent: '#ffffff', bg: 'negro', img: false, dim: 70 };

function hex2rgb(h) {
  const n = parseInt(h.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgb2hex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
const mix = (a, b, t) => hex2rgb(a).map((v, i) => v + (hex2rgb(b)[i] - v) * t);

let bgUrl = null;

/** Carga la imagen de fondo guardada (si hay) y reaplica el tema. */
export async function initBgImage() {
  try {
    const blob = await getPref('bgimage');
    if (blob) {
      bgUrl = URL.createObjectURL(blob);
      applyTheme(loadTheme());
    }
  } catch {
    /* sin IndexedDB */
  }
}

/** Reduce la imagen elegida (máx. 1600 px) y la guarda como fondo. */
export async function setBgImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
  if (!blob) throw new Error('No pude leer esa imagen');
  try {
    await putPref('bgimage', blob);
  } catch {
    /* se usa solo esta sesión */
  }
  if (bgUrl) URL.revokeObjectURL(bgUrl);
  bgUrl = URL.createObjectURL(blob);
}

export async function clearBgImage() {
  if (bgUrl) URL.revokeObjectURL(bgUrl);
  bgUrl = null;
  try {
    await deletePref('bgimage');
  } catch {
    /* nada */
  }
}

export const hasBgImage = () => !!bgUrl;

export function loadTheme() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (t && /^#[0-9a-f]{6}$/i.test(t.accent) && BACKGROUNDS.some((b) => b.id === t.bg)) return { ...DEFAULT_THEME, ...t };
  } catch {
    /* sin almacenamiento */
  }
  return { ...DEFAULT_THEME };
}

export function applyTheme(t) {
  const bg = BACKGROUNDS.find((b) => b.id === t.bg) || BACKGROUNDS[0];
  const st = document.documentElement.style;
  const set = (k, v) => st.setProperty(`--color-${k}`, v);
  const on = !!t.img && !!bgUrl;
  st.setProperty('--app-solid', bg.app);
  st.setProperty('--bg-image', on ? `url("${bgUrl}")` : 'none');
  // con imagen de fondo, las superficies de la app se vuelven translúcidas para dejarla ver
  set('app', on ? `color-mix(in srgb, ${bg.app} ${t.dim ?? 70}%, transparent)` : bg.app);
  set('panel', bg.panel);
  set('panel2', bg.panel2);
  set('line', bg.line);
  set('hdr', bg.hdr);
  set('accent', t.accent);
  const [r, g, b] = hex2rgb(t.accent);
  set('on-accent', 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#000000' : '#ffffff');
  set('accent2', rgb2hex(mix(t.accent, '#ffffff', 0.35)));
  set('brand', rgb2hex(mix(t.accent, '#000000', 0.08)));
  // la barra de estado del navegador / PWA
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg.app);
}

export function saveTheme(t) {
  try {
    localStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    /* sin almacenamiento */
  }
  applyTheme(t);
}
