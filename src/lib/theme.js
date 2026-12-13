// Personalización de colores de la app (se guarda en este dispositivo).
const KEY = 'linecut_theme_v1';

export const ACCENTS = [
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
  { id: 'negro', label: 'Negro', app: '#000000', panel: '#0d0d10', panel2: '#16161a', line: '#26262c', hdr: '#050506' },
  { id: 'grafito', label: 'Grafito', app: '#1c1c20', panel: '#2a2a30', panel2: '#33333a', line: '#3d3d45', hdr: '#232327' },
  { id: 'noche', label: 'Azul noche', app: '#0e1320', panel: '#171e30', panel2: '#1e2740', line: '#2a3552', hdr: '#111827' },
  { id: 'bosque', label: 'Bosque', app: '#0f1512', panel: '#18211c', panel2: '#1f2b24', line: '#2b3a31', hdr: '#121a16' },
  { id: 'vino', label: 'Vino', app: '#160f13', panel: '#241920', panel2: '#2d202a', line: '#3b2a35', hdr: '#1b1217' },
];

export const DEFAULT_THEME = { accent: '#f2323f', bg: 'oscuro' };

function hex2rgb(h) {
  const n = parseInt(h.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgb2hex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}
const mix = (a, b, t) => hex2rgb(a).map((v, i) => v + (hex2rgb(b)[i] - v) * t);

export function loadTheme() {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (t && /^#[0-9a-f]{6}$/i.test(t.accent) && BACKGROUNDS.some((b) => b.id === t.bg)) return t;
  } catch {
    /* sin almacenamiento */
  }
  return { ...DEFAULT_THEME };
}

export function applyTheme(t) {
  const bg = BACKGROUNDS.find((b) => b.id === t.bg) || BACKGROUNDS[0];
  const st = document.documentElement.style;
  const set = (k, v) => st.setProperty(`--color-${k}`, v);
  set('app', bg.app);
  set('panel', bg.panel);
  set('panel2', bg.panel2);
  set('line', bg.line);
  set('hdr', bg.hdr);
  set('accent', t.accent);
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
