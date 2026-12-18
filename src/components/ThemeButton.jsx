import { useState } from 'react';
import { LuPalette, LuX, LuCheck, LuRotateCcw, LuImage, LuTrash2 } from 'react-icons/lu';
import { ACCENTS, BACKGROUNDS, DEFAULT_THEME, applyTheme, loadTheme, saveTheme, setBgImage, clearBgImage, hasBgImage } from '../lib/theme.js';

function ThemeDialog({ onClose }) {
  const [t, setT] = useState(loadTheme);
  const [err, setErr] = useState('');
  const update = (patch) => {
    const n = { ...t, ...patch };
    setT(n);
    saveTheme(n);
  };
  return (
    <div className="anim-fade fixed inset-0 z-[80] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div
        className="anim-pop safe-bottom max-h-[85dvh] w-full max-w-[420px] overflow-y-auto rounded-t-2xl border border-line bg-panel p-4 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <span className="flex items-center gap-2 text-[15px] font-semibold"><LuPalette size={18} /> Personalizar colores</span>
          <button onClick={onClose} aria-label="Cerrar" className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/10">
            <LuX size={18} />
          </button>
        </div>

        <div className="mb-1.5 text-[12px] font-semibold text-muted">Color principal</div>
        <div className="mb-2 flex flex-wrap gap-2.5">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              title={a.label}
              aria-label={a.label}
              onClick={() => update({ accent: a.color })}
              style={{ background: a.color }}
              className="flex h-9 w-9 items-center justify-center rounded-full ring-offset-2 ring-offset-[var(--color-panel)] active:scale-95"
            >
              {t.accent.toLowerCase() === a.color && <LuCheck size={18} className="text-black/70 mix-blend-difference" />}
            </button>
          ))}
          <label
            title="Color a tu gusto"
            className="relative flex h-9 w-9 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-muted text-[18px] text-muted"
            style={{ background: 'conic-gradient(red,yellow,lime,aqua,blue,magenta,red)' }}
          >
            <input
              type="color"
              value={t.accent}
              onChange={(e) => update({ accent: e.target.value })}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>
        </div>

        <div className="mb-1.5 mt-3 text-[12px] font-semibold text-muted">Fondo</div>
        <div className="grid grid-cols-3 gap-2">
          {BACKGROUNDS.map((b) => (
            <button
              key={b.id}
              onClick={() => update({ bg: b.id })}
              style={{ background: b.app, borderColor: t.bg === b.id ? t.accent : b.line }}
              className="flex h-14 flex-col items-start justify-between rounded-lg border-2 p-1.5 text-left active:scale-95"
            >
              <span className="flex gap-1">
                <i className="block h-3 w-5 rounded-sm" style={{ background: b.panel }} />
                <i className="block h-3 w-3 rounded-sm" style={{ background: t.accent }} />
              </span>
              <span className="text-[11px] text-[#d7d7df]">{b.label}</span>
            </button>
          ))}
        </div>

        <div className="mb-1.5 mt-4 text-[12px] font-semibold text-muted">Imagen de fondo</div>
        <div className="flex gap-2">
          <label className="flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-accent/60 text-[13px] text-accent active:bg-accent/10">
            <LuImage size={16} /> {t.img ? 'Cambiar imagen' : 'Elegir de la galería'}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setErr('');
                try {
                  await setBgImage(f);
                  update({ img: true });
                } catch (x) {
                  setErr(x.message || 'No pude usar esa imagen');
                }
              }}
            />
          </label>
          {t.img && (
            <button
              onClick={async () => { await clearBgImage(); update({ img: false }); }}
              aria-label="Quitar imagen"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-line text-[#e58]"
            >
              <LuTrash2 size={16} />
            </button>
          )}
        </div>
        {err && <div className="mt-1 text-[11px] text-[#b7b7b7]">{err}</div>}
        {t.img && hasBgImage() && (
          <label className="mt-2 flex items-center gap-2 text-[12px] text-[#b7b7c2]">
            <span className="w-[96px] shrink-0">Oscurecer</span>
            <input
              type="range"
              min={35}
              max={95}
              value={t.dim}
              onChange={(e) => update({ dim: Number(e.target.value) })}
              className="flex-1 accent-[var(--color-accent)]"
            />
          </label>
        )}

        <button
          onClick={() => { clearBgImage(); setT({ ...DEFAULT_THEME }); saveTheme({ ...DEFAULT_THEME }); }}
          className="mt-4 flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-line text-[13px] text-[#cfcfd8] hover:bg-white/5"
        >
          <LuRotateCcw size={15} /> Restablecer colores
        </button>
      </div>
    </div>
  );
}

export function ThemeButton({ className = '', size = 20, round = false }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        title="Personalizar colores"
        aria-label="Personalizar colores"
        className={`flex items-center justify-center text-[#cfcfd8] hover:bg-white/10 active:bg-white/10 ${round ? 'rounded-full' : 'rounded-lg'} ${className}`}
      >
        <LuPalette size={size} />
      </button>
      {open && <ThemeDialog onClose={() => { setOpen(false); applyTheme(loadTheme()); }} />}
    </>
  );
}
