import { useRef, useState } from 'react';
import { applySpeedRamp, speedAt, toast } from '../store/store.js';
import { Section } from './ui.jsx';

const PRESETS = [
  { label: 'Cámara lenta al centro', pts: [[0, 1], [0.3, 1], [0.5, 0.25], [0.7, 1], [1, 1]] },
  { label: 'Frenazo', pts: [[0, 2.5], [0.55, 2], [0.8, 0.4], [1, 0.25]] },
  { label: 'Aceleración', pts: [[0, 0.4], [0.5, 1], [1, 3]] },
  { label: 'Impulso (rápido, lento, rápido)', pts: [[0, 3], [0.25, 3], [0.4, 0.3], [0.6, 0.3], [0.75, 3], [1, 3]] },
  { label: 'Pulso', pts: [[0, 1], [0.2, 0.3], [0.4, 1], [0.6, 0.3], [0.8, 1], [1, 0.5]] },
];
const W = 300, H = 120, LO = Math.log(0.1), HI = Math.log(4);
const X = (t) => 8 + t * (W - 16);
const Y = (v) => 8 + (1 - (Math.log(Math.min(4, Math.max(0.1, v))) - LO) / (HI - LO)) * (H - 16);
const unX = (x) => Math.min(1, Math.max(0, (x - 8) / (W - 16)));
const unY = (y) => Math.exp(LO + (1 - Math.min(1, Math.max(0, (y - 8) / (H - 16)))) * (HI - LO));

/** Editor de rampa de velocidad: arrastra los puntos, toca para añadir, doble toque para quitar. */
export default function SpeedRamp({ clip }) {
  const [pts, setPts] = useState(PRESETS[0].pts.map(([t, v]) => ({ t, v })));
  const svg = useRef(null);
  const drag = useRef(-1);
  const pos = (e) => {
    const r = svg.current.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };
  const sorted = [...pts].sort((a, b) => a.t - b.t);
  const path = Array.from({ length: 61 }, (_, i) => `${i ? 'L' : 'M'}${X(i / 60).toFixed(1)},${Y(speedAt(pts, i / 60)).toFixed(1)}`).join('');
  const unsupported = clip.reverse || !['video', 'audio'].includes(clip.type);
  // duración resultante aproximada
  const S = clip.duration * clip.speed;
  let out = 0;
  for (let i = 0; i < 32; i++) out += S / 32 / (clip.speed * speedAt(pts, (i + 0.5) / 32));
  return (
    <Section title="Rampa de velocidad">
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p.label} onClick={() => setPts(p.pts.map(([t, v]) => ({ t, v })))} className="rounded border border-line px-2 py-1 text-[11.5px] text-[#cfcfd8] hover:bg-white/10">
            {p.label}
          </button>
        ))}
      </div>
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none rounded border border-line bg-black/20"
        onPointerDown={(e) => {
          const [x, y] = pos(e);
          const hit = pts.findIndex((p) => Math.hypot(X(p.t) - x, Y(p.v) - y) < 14);
          if (hit >= 0) { drag.current = hit; e.currentTarget.setPointerCapture(e.pointerId); }
          else { setPts([...pts, { t: unX(x), v: unY(y) }]); drag.current = pts.length; e.currentTarget.setPointerCapture(e.pointerId); }
        }}
        onPointerMove={(e) => {
          if (drag.current < 0) return;
          const [x, y] = pos(e);
          setPts((p) => p.map((q, i) => (i === drag.current ? { t: unX(x), v: unY(y) } : q)));
        }}
        onPointerUp={() => { drag.current = -1; }}
        onDoubleClick={(e) => {
          const [x, y] = pos(e);
          const hit = pts.findIndex((p) => Math.hypot(X(p.t) - x, Y(p.v) - y) < 14);
          if (hit >= 0 && pts.length > 2) setPts(pts.filter((_, i) => i !== hit));
        }}
      >
        {[0.25, 0.5, 1, 2, 4].map((v) => (
          <g key={v}>
            <line x1="8" x2={W - 8} y1={Y(v)} y2={Y(v)} stroke={v === 1 ? '#666' : '#333'} strokeDasharray={v === 1 ? '' : '3 3'} />
            <text x="10" y={Y(v) - 2} fontSize="8" fill="#888">{v}x</text>
          </g>
        ))}
        <path d={path} fill="none" stroke="var(--color-accent)" strokeWidth="2" />
        {sorted.map((p, i) => (
          <circle key={i} cx={X(p.t)} cy={Y(p.v)} r="6" fill="var(--color-accent)" stroke="#fff" strokeWidth="1.5" />
        ))}
      </svg>
      <p className="text-[11px] leading-snug text-muted">
        Horizontal: avance del video original. Vertical: velocidad (arriba rápido, abajo lento). Toca para añadir un punto; doble toque para quitarlo.
        Duración resultante: {out.toFixed(1)} s (ahora {clip.duration.toFixed(1)} s).
      </p>
      <button
        disabled={unsupported}
        onClick={() => {
          const d = applySpeedRamp(clip.id, pts);
          toast(d ? `Rampa aplicada (${d.toFixed(1)} s). Se deshace con un paso.` : 'No se pudo aplicar la rampa a este clip');
        }}
        className="h-8 rounded bg-accent px-3 text-[12.5px] font-medium text-on-accent disabled:opacity-40"
      >
        Aplicar rampa
      </button>
      {unsupported && <p className="text-[11px] text-muted">Quita «Invertir» para usar la rampa. Solo vale para video y audio.</p>}
      <p className="text-[11px] leading-snug text-muted">La rampa trocea el clip en tramos de distinta velocidad; vuelve atrás con Deshacer o el historial.</p>
    </Section>
  );
}
