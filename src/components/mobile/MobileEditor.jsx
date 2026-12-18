// Editor para teléfono en vertical, con el mismo esquema que las apps de edición móviles:
//  · vista previa arriba, controles de reproducción debajo
//  · línea de tiempo con el cabezal FIJO al centro (se desliza el video, no el cabezal)
//  · barra de herramientas inferior con iconos grandes que cambia al seleccionar un clip
//  · cada herramienta abre una hoja inferior con un ✓ para terminar
import { ThemeButton } from '../ThemeButton.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  LuX, LuCheck, LuPlus, LuPlay, LuPause, LuUndo2, LuRedo2, LuMaximize, LuHistory, LuChevronLeft, LuChevronDown,
  LuImport, LuMusic, LuMic, LuSnowflake, LuType, LuSticker, LuSparkles, LuWandSparkles, LuScissors, LuGauge, LuVolume2,
  LuMove, LuCrop, LuPalette, LuArrowLeftRight, LuAudioLines, LuTrash2, LuCopy, LuSlidersHorizontal,
  LuLayers, LuUpload, LuMusic2, LuFilm, LuImage, LuRepeat2, LuCaptions, LuBrain, LuDiamond,
} from 'react-icons/lu';
import {
  store, useStore, getState, undo, redo, togglePlay, seek, pause, selectClip, splitAtPlayhead, deleteSelected,
  duplicateClip, toggleAllKeyframes, addOverlay, detachAudio, cleanVoice, freezeFrame, findClip, setProject, trimLeft, trimRight, moveClip, setZoom, mainEnd, setClipReverse,
} from '../../store/store.js';
import { engine } from '../../lib/engine.js';
import { goHome } from '../../lib/projects.js';
import { openExportDialog } from '../../lib/exporter.js';
import { importFiles } from '../../lib/media.js';
import { RESOLUTIONS, RATIOS, effectLabel, transitionLabel } from '../../lib/presets.js';
import { stopPreview } from '../../lib/synth.js';
import { timecode, rulerLabel, clamp } from '../../lib/time.js';
import { snapTime, rowAtClientY } from '../../lib/snap.js';
import { allTimes, propsFor, kfIndexAt, localTime } from '../../lib/keyframes.js';
import TtsPanel from './TtsPanel.jsx';
import RecPanel from './RecPanel.jsx';
import { Monitor } from '../Preview.jsx';
import Inspector from '../Inspector.jsx';
import { AssetsPanel } from '../AssetsPanel.jsx';
import { Dropdown, MenuItem } from '../ui.jsx';

// ------------------------------------------------------------------ barra superior
function TopBar() {
  const res = useStore((s) => s.project.res);
  return (
    <header className="safe-top safe-x shrink-0 bg-app">
      <div className="flex h-12 items-center justify-between px-2">
        <button
          onClick={goHome}
          aria-label="Salir al inicio"
          className="flex h-10 w-10 items-center justify-center rounded-full text-white active:bg-white/10"
        >
          <LuX size={22} />
        </button>
        <Dropdown
          align="center"
          trigger={() => (
            <button className="flex h-8 items-center gap-1 rounded-full bg-[#2a2a31] px-3 text-[12px] font-semibold">
              {res}P <LuChevronDown size={14} className="text-muted" />
            </button>
          )}
        >
          <div className="px-3 pb-1 pt-1.5 text-[10px] font-semibold uppercase text-muted">Calidad del video</div>
          {RESOLUTIONS.map((r) => (
            <MenuItem key={r} active={r === res} onClick={() => setProject({ res: r })}>
              {r}P
            </MenuItem>
          ))}
        </Dropdown>
        <ThemeButton className="h-8 w-8 bg-[#2a2a31]" size={16} round />
        <button
          onClick={openExportDialog}
          className="flex h-8 items-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-bold text-on-accent active:brightness-90"
        >
          <LuUpload size={15} /> Exportar
        </button>
      </div>
    </header>
  );
}

// ---------------------------------------------------------------- controles de reproducción
function Controls() {
  const t = useStore((s) => s.currentTime);
  const d = useStore((s) => s.duration);
  const fps = useStore((s) => s.project.fps);
  const playing = useStore((s) => s.isPlaying);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const round = 'flex h-9 w-9 items-center justify-center rounded-full active:bg-white/10 disabled:opacity-30';
  return (
    <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center px-3 py-1.5">
      <div className="font-mono text-[12px] tabular-nums">
        <span className="text-white">{timecode(t, fps).slice(0, 8)}</span>
        <span className="text-muted"> / {timecode(d, fps).slice(0, 8)}</span>
      </div>
      <button
        onClick={() => {
          engine.ensureAudio();
          togglePlay();
        }}
        aria-label={playing ? 'Pausa' : 'Reproducir'}
        className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-black active:scale-95"
      >
        {playing ? <LuPause size={20} /> : <LuPlay size={20} className="translate-x-px" />}
      </button>
      <div className="flex items-center justify-end">
        <button className={round} onClick={undo} disabled={!canUndo} aria-label="Deshacer">
          <LuUndo2 size={19} />
        </button>
        <button className={round} onClick={redo} disabled={!canRedo} aria-label="Rehacer">
          <LuRedo2 size={19} />
        </button>
        <button className={round} aria-label="Historial de acciones" onClick={() => store.setState({ historyOpen: true })}>
          <LuHistory size={18} />
        </button>
        <button
          className={round}
          aria-label="Pantalla completa"
          onClick={() => {
            try {
              document.querySelector('[data-monitor]')?.requestFullscreen?.();
            } catch {
              /* no disponible */
            }
          }}
        >
          <LuMaximize size={18} />
        </button>
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- línea de tiempo
const ROW_H = { text: 30, video: 56, audio: 36 };
const RULER_H = 22;
const CLIP_STYLE = {
  video: { bg: '#3a3a44', border: '#55555f' },
  image: { bg: '#444444', border: '#6b6b6b' },
  audio: { bg: '#555555', border: '#7f7f7f' },
  text: { bg: '#575757', border: '#828282' },
  sticker: { bg: '#545454', border: '#828282' },
  effect: { bg: '#525252', border: '#7f7f7f' },
};

function Waveform({ peaks, mediaDur, clip, width, height }) {
  const ref = useRef(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const w = Math.max(1, Math.min(3000, Math.floor(width)));
    cv.width = w;
    cv.height = Math.max(1, Math.floor(height));
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, w, cv.height);
    const mid = cv.height / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (let x = 0; x < w; x += 2) {
      const local = (x / w) * clip.duration;
      const src = clip.trimStart + (clip.reverse ? clip.duration - local : local) * clip.speed;
      const idx = clamp(Math.floor((src / mediaDur) * peaks.length), 0, peaks.length - 1);
      const v = (peaks[idx] / 255) * (mid - 2);
      ctx.fillRect(x, mid - v, 1.5, Math.max(1, v * 2));
    }
  }, [peaks, mediaDur, clip.trimStart, clip.duration, clip.speed, clip.reverse, width, height]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" />;
}

function MClip({ clip, track, zoom, height, pad }) {
  const selected = useStore((s) => s.selectedId === clip.id);
  const media = useStore((s) => (clip.mediaId ? s.media[clip.mediaId] : null));
  const left = pad + clip.start * zoom;
  const width = Math.max(10, clip.duration * zoom);
  const st = CLIP_STYLE[clip.type] ?? CLIP_STYLE.video;
  const mediaDur = media?.duration ?? Infinity;

  const beginDrag = (e, mode) => {
    const startX = e.clientX;
    const startY = e.clientY;
    const o = { start: clip.start, duration: clip.duration };
    const z = getState().zoom;
    let started = false;
    const move = (ev) => {
      const dx = ev.clientX - startX;
      if (!started) {
        if (Math.hypot(dx, ev.clientY - startY) < 6) return;
        started = true;
      }
      if (ev.cancelable) ev.preventDefault();
      if (mode === 'move') {
        const ns = snapTime(o.start + dx / z, { excludeId: clip.id, duration: o.duration });
        moveClip(clip.id, ns, rowAtClientY(ev.clientY));
      } else if (mode === 'left') {
        trimLeft(clip.id, snapTime(o.start + dx / z, { excludeId: clip.id }), mediaDur);
      } else {
        trimRight(clip.id, snapTime(o.start + o.duration + dx / z, { excludeId: clip.id }), mediaDur);
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const onDown = (e) => {
    if (track.locked) return;
    if (!selected) {
      // el primer toque solo selecciona (así el dedo puede seguir desplazando la línea de tiempo)
      const sx = e.clientX;
      const sy = e.clientY;
      const up = (ev) => {
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) {
          pause();
          selectClip(clip.id);
        }
      };
      const cancel = () => {
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
      };
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      return;
    }
    beginDrag(e, 'move');
  };
  const handleDown = (mode) => (e) => {
    e.stopPropagation();
    pause();
    beginDrag(e, mode);
  };

  let tiles = null;
  if ((clip.type === 'video' || clip.type === 'image') && media?.thumbs?.length) {
    const aspect = media.width && media.height ? media.width / media.height : 16 / 9;
    const th = height - 4;
    const tileW = Math.max(28, Math.round(th * aspect));
    const count = Math.min(120, Math.ceil(width / tileW));
    const eff = width / count;
    tiles = (
      <div className="pointer-events-none absolute inset-0 flex">
        {Array.from({ length: count }, (_, i) => {
          const local = ((i + 0.5) * eff) / zoom;
          const src = clip.trimStart + (clip.reverse ? clip.duration - local : local) * clip.speed;
          const idx =
            clip.type === 'image'
              ? 0
              : clamp(Math.floor((src / (media.duration || 1)) * media.thumbs.length), 0, media.thumbs.length - 1);
          return <img key={i} src={media.thumbs[idx]} alt="" draggable={false} className="h-full shrink-0 object-cover" style={{ width: eff }} />;
        })}
      </div>
    );
  }
  const label =
    clip.type === 'text' ? clip.text || 'Texto'
      : clip.type === 'sticker' ? clip.text
      : clip.type === 'effect' ? effectLabel(clip.effectId)
      : clip.name;
  const thin = clip.type === 'text' || clip.type === 'sticker' || clip.type === 'audio' || clip.type === 'effect';
  return (
    <div
      data-clip-id={clip.id}
      onPointerDown={onDown}
      className={`absolute overflow-hidden ${thin ? 'rounded-md' : 'rounded-lg'} ${track.hidden ? 'opacity-40' : ''}`}
      style={{
        left,
        top: 3,
        width,
        height: height - 6,
        background: st.bg,
        outline: selected ? '2px solid #fff' : `1px solid ${st.border}`,
        outlineOffset: selected ? 0 : -1,
        touchAction: selected ? 'none' : 'pan-x pan-y',
        zIndex: selected ? 5 : 1,
      }}
    >
      {tiles}
      {media?.peaks && clip.type === 'audio' && (
        <Waveform peaks={media.peaks} mediaDur={media.duration} clip={clip} width={width} height={height - 6} />
      )}
      {allTimes(clip).map((kt) => (
        <span
          key={kt}
          className="pointer-events-none absolute bottom-1 z-[2] h-2 w-2 -translate-x-1/2 rotate-45 border border-black/70 bg-[#ffffff]"
          style={{ left: Math.min(width - 6, Math.max(6, kt * zoom)) }}
        />
      ))}
      <div className="pointer-events-none relative flex items-center gap-1 px-1.5 pt-0.5 text-[10px] leading-none text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
        {clip.type === 'text' && <LuType size={10} />}
        {clip.type === 'audio' && <LuMusic2 size={10} />}
        <span className="truncate">{label}</span>
        {clip.speed !== 1 && <span className="shrink-0 rounded bg-black/55 px-1">{clip.speed}x</span>}
        {clip.reverse && <LuRepeat2 size={10} />}
      </div>
      {selected && !track.locked && (
        <>
          <div
            onPointerDown={handleDown('left')}
            className="absolute inset-y-0 left-0 z-10 flex w-[18px] items-center justify-center rounded-l-lg bg-white"
            style={{ touchAction: 'none' }}
          >
            <span className="h-4 w-[3px] rounded bg-black/50" />
          </div>
          <div
            onPointerDown={handleDown('right')}
            className="absolute inset-y-0 right-0 z-10 flex w-[18px] items-center justify-center rounded-r-lg bg-white"
            style={{ touchAction: 'none' }}
          >
            <span className="h-4 w-[3px] rounded bg-black/50" />
          </div>
        </>
      )}
    </div>
  );
}

function Ruler({ zoom, pad, total }) {
  const fps = useStore((s) => s.project.fps);
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s * zoom >= 56) ?? 300;
  const ticks = [];
  for (let t = 0; t <= total + 1e-6; t += step) ticks.push(t);
  return (
    <div className="pointer-events-none sticky top-0 z-20 bg-app" style={{ height: RULER_H, width: pad * 2 + total * zoom + 120 }}>
      {ticks.map((t) => (
        <div key={t} className="absolute top-0 flex items-center gap-1" style={{ left: pad + t * zoom, height: RULER_H }}>
          <span className="h-1 w-1 rounded-full bg-[#6a6a76]" />
          <span className="whitespace-nowrap text-[9.5px] tabular-nums text-muted">{t === 0 ? '00:00' : rulerLabel(t, fps, step)}</span>
        </div>
      ))}
    </div>
  );
}

function Timeline({ onOpenSheet }) {
  const tracks = useStore((s) => s.tracks);
  const zoom = useStore((s) => s.zoom);
  const duration = useStore((s) => s.duration);
  const t = useStore((s) => s.currentTime);
  const ref = useRef(null);
  const prog = useRef(-1);
  const [vw, setVw] = useState(360);
  const pad = vw / 2;

  useEffect(() => {
    const el = ref.current;
    const ro = new ResizeObserver(() => setVw(el.clientWidth));
    ro.observe(el);
    setVw(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // el tiempo manda: el contenido se desplaza bajo el cabezal fijo
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = t * zoom;
    if (Math.abs(el.scrollLeft - target) > 0.6) {
      prog.current = target;
      el.scrollLeft = target;
    }
  }, [t, zoom, vw, duration]);

  const onScroll = (e) => {
    const x = e.currentTarget.scrollLeft;
    if (Math.abs(x - prog.current) < 1.5) return; // lo movió el código, no el dedo
    if (getState().isPlaying) pause();
    seek(x / getState().zoom);
  };

  // pellizco para acercar / alejar
  useEffect(() => {
    const el = ref.current;
    let d0 = 0;
    let z0 = 1;
    const dist = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const start = (e) => {
      if (e.touches.length === 2) {
        d0 = dist(e);
        z0 = getState().zoom;
      }
    };
    const move = (e) => {
      if (e.touches.length === 2 && d0) setZoom(z0 * (dist(e) / d0));
    };
    const end = () => {
      d0 = 0;
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
    };
  }, []);

  const mainTrack = useMemo(() => [...tracks].reverse().find((x) => x.kind === 'video'), [tracks]);
  const rows = tracks.filter((x) => x.clips.length > 0 || x === mainTrack);
  const total = Math.max(duration, 0);

  // botones de transición entre clips pegados
  const joints = [];
  for (const tr of rows) {
    if (tr.kind !== 'video') continue;
    const cs = [...tr.clips].filter((c) => c.type !== 'effect').sort((a, b) => a.start - b.start);
    for (let i = 0; i < cs.length - 1; i++) {
      if (Math.abs(cs[i].start + cs[i].duration - cs[i + 1].start) < 0.05) joints.push({ a: cs[i], b: cs[i + 1], tr });
    }
  }
  let y = RULER_H;
  const tops = {};
  for (const r of rows) {
    tops[r.id] = y - RULER_H;
    y += ROW_H[r.kind];
  }
  const bodyH = Math.max(0, y - RULER_H);

  return (
    <div className="relative min-h-0 flex-1 bg-[#161619]" data-timeline-area>
      <div
        ref={ref}
        onScroll={onScroll}
        className="h-full overflow-auto"
        style={{ scrollbarWidth: 'none' }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget || e.target.dataset.empty) {
            /* tocar el fondo no cambia nada: solo desplaza */
          }
        }}
      >
        <div className="relative" style={{ width: pad * 2 + total * zoom + 100, minHeight: '100%' }}>
          <Ruler zoom={zoom} pad={pad} total={total + 1} />
          <div
            className="relative"
            style={{ height: bodyH }}
            onClick={(e) => {
              if (e.target === e.currentTarget) selectClip(null);
            }}
          >
            <div data-timeline-content className="absolute top-0" style={{ left: pad, width: total * zoom, height: bodyH }} />
            {rows.map((tr) => (
              <div
                key={tr.id}
                data-track-row={tr.id}
                className="absolute"
                style={{ top: tops[tr.id], left: 0, width: pad * 2 + total * zoom + 100, height: ROW_H[tr.kind] }}
                onClick={(e) => e.target === e.currentTarget && selectClip(null)}
              >
                {tr.clips.map((c) => (
                  <MClip key={c.id} clip={c} track={tr} zoom={zoom} height={ROW_H[tr.kind]} pad={pad} />
                ))}
                {tr === mainTrack && (
                  <button
                    onClick={() => onOpenSheet({ kind: 'assets', tab: 'media', title: 'Añadir medios' })}
                    aria-label="Añadir medios"
                    className="absolute z-[6] flex items-center justify-center rounded-lg bg-white text-black shadow-lg active:scale-95"
                    style={{ left: pad + Math.max(mainEnd(), 0) * zoom + 10, top: 6, width: 44, height: ROW_H.video - 12 }}
                  >
                    <LuPlus size={22} />
                  </button>
                )}
              </div>
            ))}
            {joints.map(({ a, b, tr }) => (
              <button
                key={a.id}
                onClick={() => {
                  selectClip(b.id);
                  store.setState({ transSide: 'in' });
                  onOpenSheet({ kind: 'assets', tab: 'transitions', title: 'Transición' });
                }}
                aria-label="Añadir transición"
                className="absolute z-[8] flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full bg-white text-black shadow ring-1 ring-black/40 active:scale-90"
                style={{ left: pad + b.start * zoom, top: tops[tr.id] + ROW_H.video / 2 - 12 }}
              >
                <LuArrowLeftRight size={13} />
              </button>
            ))}
          </div>
        </div>
      </div>
      {/* cabezal fijo en el centro */}
      <div className="pointer-events-none absolute inset-y-0 left-1/2 z-30 w-[2px] -translate-x-1/2 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]" />
    </div>
  );
}

// --------------------------------------------------------------------- barra inferior
function Tool({ icon: Icon, label, onClick, danger = false, active = false }) {
  return (
    <button
      onClick={onClick}
      className={`flex min-w-[68px] shrink-0 flex-col items-center justify-center gap-1 px-1 py-2 active:opacity-60 ${
        danger ? 'text-[#ff7b7b]' : active ? 'text-accent' : 'text-[#e6e6ee]'
      }`}
    >
      <Icon size={22} strokeWidth={1.8} />
      <span className="text-[10.5px] leading-none">{label}</span>
    </button>
  );
}

const ROOT_TOOLS = [
  { icon: LuImport, label: 'Medios', sheet: { kind: 'assets', tab: 'media', title: 'Medios' } },
  { icon: LuMusic, label: 'Audio', sheet: { kind: 'assets', tab: 'audio', title: 'Audio' } },
  { icon: LuMic, label: 'Grabar voz', sheet: { kind: 'rec', title: 'Grabar voz' } },
  { icon: LuMic, label: 'Texto a voz', sheet: { kind: 'tts', title: 'Texto a voz' } },
  { icon: LuType, label: 'Texto', sheet: { kind: 'assets', tab: 'text', title: 'Texto' } },
  { icon: LuLayers, label: 'Superponer', sheet: { kind: 'overlay', title: 'Superponer foto o video' } },
  { icon: LuBrain, label: 'Asistente IA', sheet: { kind: 'assets', tab: 'ai', title: 'Asistente IA' } },
  { icon: LuCaptions, label: 'Subtítulos', sheet: { kind: 'assets', tab: 'subs', title: 'Subtítulos' } },
  { icon: LuSticker, label: 'Stickers', sheet: { kind: 'assets', tab: 'stickers', title: 'Stickers' } },
  { icon: LuSparkles, label: 'Efectos', sheet: { kind: 'assets', tab: 'effects', title: 'Filtros y efectos' } },
  { icon: LuWandSparkles, label: 'Biblioteca', sheet: { kind: 'assets', tab: 'fxlib', title: 'Biblioteca de efectos' } },
  { icon: LuSlidersHorizontal, label: 'Formato', sheet: { kind: 'inspector', tab: null, title: 'Formato del proyecto' } },
];

function clipTools(clip, open) {
  const ins = (tab, title) => () => open({ kind: 'inspector', tab, title });
  const asset = (tab, title) => () => open({ kind: 'assets', tab, title });
  const split = { icon: LuScissors, label: 'Dividir', run: () => splitAtPlayhead() };
  const del = { icon: LuTrash2, label: 'Eliminar', run: () => deleteSelected(), danger: true };
  const dup = { icon: LuCopy, label: 'Duplicar', run: () => duplicateClip(clip.id) };
  const fxs = { icon: LuWandSparkles, label: 'Efectos', run: ins('fx', 'Efectos del clip') };
  switch (clip.type) {
    case 'video':
      return [
        split,
        { icon: LuGauge, label: 'Velocidad', run: ins('speed', 'Velocidad') },
        { icon: LuVolume2, label: 'Volumen', run: ins('audio', 'Volumen') },
        { icon: LuMove, label: 'Ajustar', run: ins('video', 'Posición y tamaño') },
        { icon: LuArrowLeftRight, label: 'Transición', run: asset('transitions', 'Transición') },
        { icon: LuSparkles, label: 'Filtros', run: asset('effects', 'Filtros y efectos') },
        fxs,
        { icon: LuPalette, label: 'Color', run: ins('color', 'Ajustes de color') },
        { icon: LuCrop, label: 'Recortar', run: ins('crop', 'Recorte') },
        { icon: LuAudioLines, label: 'Separar audio', run: () => detachAudio() },
        { icon: LuAudioLines, label: 'Limpiar voz', run: () => cleanVoice() },
        { icon: LuSnowflake, label: 'Congelar', run: () => freezeFrame() },
        { icon: LuLayers, label: 'Superponer', run: () => open({ kind: 'overlay', title: 'Superponer foto o video' }) },
        { icon: LuRepeat2, label: 'Invertir', run: () => setClipReverse(clip.id, !clip.reverse) },
        dup,
        del,
      ];
    case 'image':
      return [
        split,
        { icon: LuMove, label: 'Ajustar', run: ins('video', 'Posición y tamaño') },
        { icon: LuArrowLeftRight, label: 'Transición', run: asset('transitions', 'Transición') },
        { icon: LuSparkles, label: 'Filtros', run: asset('effects', 'Filtros y efectos') },
        fxs,
        { icon: LuPalette, label: 'Color', run: ins('color', 'Ajustes de color') },
        { icon: LuCrop, label: 'Recortar', run: ins('crop', 'Recorte') },
        { icon: LuLayers, label: 'Superponer', run: () => open({ kind: 'overlay', title: 'Superponer foto o video' }) },
        dup,
        del,
      ];
    case 'text':
      return [
        { icon: LuType, label: 'Editar', run: ins('text', 'Texto') },
        split,
        { icon: LuMove, label: 'Posición', run: ins('basic', 'Posición y tamaño') },
        { icon: LuArrowLeftRight, label: 'Transición', run: asset('transitions', 'Transición') },
        fxs,
        dup,
        del,
      ];
    case 'sticker':
      return [{ icon: LuMove, label: 'Posición', run: ins('basic', 'Posición y tamaño') }, split, fxs, dup, del];
    case 'audio':
      return [{ icon: LuVolume2, label: 'Volumen', run: ins('audio', 'Volumen') }, split, fxs, dup, del];
    case 'effect':
      return [{ icon: LuSlidersHorizontal, label: 'Ajustes', run: ins('effect', 'Efecto') }, split, dup, del];
    default:
      return [del];
  }
}

/** Elegir una foto o video para ponerlo encima del video principal, en el punto donde está el cabezal. */
function OverlayPicker({ onDone }) {
  const media = useStore((s) => s.media);
  const inputRef = useRef(null);
  const items = Object.values(media).filter((m) => !m.library && m.kind !== 'audio');
  const put = (id) => {
    if (addOverlay(id)) onDone();
  };
  return (
    <div className="h-full overflow-y-auto p-3">
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="video/*,image/*"
        className="hidden"
        onChange={async (e) => {
          const files = e.target.files;
          const ids = await importFiles(files, { add: false });
          e.target.value = '';
          if (ids.length) {
            ids.forEach((id, i) => {
              if (i === 0) addOverlay(id);
            });
            onDone();
          }
        }}
      />
      <button
        onClick={() => inputRef.current?.click()}
        className="mb-3 flex w-full items-center justify-center gap-2 rounded-xl bg-accent py-3 text-[14px] font-semibold text-on-accent active:brightness-90"
      >
        <LuImport size={18} /> Elegir de la galería
      </button>
      <p className="mb-2 text-[11.5px] leading-snug text-muted">
        Se coloca encima del video donde está la línea blanca. Luego arrástrala en la vista previa para moverla y usa las
        esquinas para cambiar su tamaño.
      </p>
      {items.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {items.map((m) => (
            <button key={m.id} onClick={() => put(m.id)} className="relative aspect-square overflow-hidden rounded-lg bg-black active:scale-95">
              {m.thumbs?.[0] ? (
                <img src={m.thumbs[0]} alt="" className="h-full w-full object-cover" draggable={false} />
              ) : (
                <span className="flex h-full items-center justify-center text-muted">{m.kind === 'image' ? <LuImage /> : <LuFilm />}</span>
              )}
              {m.kind === 'video' && (
                <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10px]">{Math.round(m.duration)}s</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function BottomBar({ onOpenSheet }) {
  const clip = useStore((s) => findClip(s.tracks, s.selectedId)?.clip ?? null);
  const t = useStore((s) => s.currentTime);
  const kfOn = !!clip && propsFor(clip).some((p) => kfIndexAt(clip.keyframes?.[p], localTime(clip, t)) >= 0);
  let tools = clip ? clipTools(clip, onOpenSheet) : null;
  if (tools && propsFor(clip).length) {
    // botón rápido: añade/quita un keyframe de todas las propiedades en el cabezal
    tools = [{ icon: LuDiamond, label: kfOn ? 'Quitar ◆' : 'Keyframe', active: kfOn, run: () => toggleAllKeyframes(clip.id) }, ...tools];
  }
  return (
    <nav className="safe-bottom safe-x shrink-0 border-t border-line bg-[#101013]">
      <div className="flex items-stretch">
        {clip && (
          <button
            onClick={() => selectClip(null)}
            aria-label="Volver"
            className="flex w-11 shrink-0 items-center justify-center border-r border-line text-white active:bg-white/10"
          >
            <LuChevronLeft size={24} />
          </button>
        )}
        <div className="flex min-w-0 flex-1 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
          {clip
            ? tools.map((t) => <Tool key={t.label} icon={t.icon} label={t.label} onClick={t.run} danger={t.danger} active={t.active} />)
            : ROOT_TOOLS.map((t) => <Tool key={t.label} icon={t.icon} label={t.label} onClick={() => onOpenSheet(t.sheet)} />)}
        </div>
      </div>
    </nav>
  );
}

// ------------------------------------------------------------------- hoja inferior
function Sheet({ sheet, onClose }) {
  const hasClip = useStore((s) => !!s.selectedId);
  return (
    <div className={`anim-sheet safe-bottom safe-x flex ${(sheet.tab === 'subs' || sheet.tab === 'ai') ? 'h-[52dvh]' : 'h-[44dvh]'} shrink-0 flex-col border-t border-line bg-panel`}>
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line/70 px-3">
        <span className="text-[13px] font-semibold">{sheet.title}</span>
        <button
          onClick={() => {
            stopPreview();
            onClose();
          }}
          aria-label="Listo"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-on-accent active:brightness-90"
        >
          <LuCheck size={18} />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        {sheet.kind === 'rec' ? (
          <RecPanel onDone={onClose} />
        ) : sheet.kind === 'tts' ? (
          <TtsPanel onDone={onClose} />
        ) : sheet.kind === 'overlay' ? (
          <OverlayPicker onDone={onClose} />
        ) : sheet.kind === 'assets' ? (
          <AssetsPanel />
        ) : (
          <Inspector hideTabs forceTab={sheet.tab} key={`${hasClip}:${sheet.tab}`} />
        )}
      </div>
    </div>
  );
}

// -------------------------------------------------------------------- principal
export default function MobileEditor() {
  const [sheet, setSheet] = useState(null);
  const hasClips = useStore((s) => s.duration > 0);
  const selected = useStore((s) => s.selectedId);
  const fileRef = useRef(null);
  const [tip, setTip] = useState(() => {
    try {
      return localStorage.getItem('linecut_mobile_tip') !== '1';
    } catch {
      return true;
    }
  });
  const closeTip = () => {
    setTip(false);
    try {
      localStorage.setItem('linecut_mobile_tip', '1');
    } catch {
      /* sin almacenamiento */
    }
  };
  useEffect(() => {
    if (selected && tip) closeTip();
  }, [selected]); // eslint-disable-line

  // en el móvil los medios se encadenan al final de la pista
  useEffect(() => {
    store.setState({ appendMedia: true, panel: null });
    return () => store.setState({ appendMedia: false });
  }, []);

  // si se quita la selección, se cierra la hoja de propiedades del clip
  useEffect(() => {
    if (!selected && sheet?.kind === 'inspector' && sheet.tab) setSheet(null);
  }, [selected, sheet]);

  const open = (s) => {
    stopPreview();
    if (s.kind === 'assets') store.setState({ assetTab: s.tab });
    setSheet(s);
  };

  return (
    <div className="relative flex h-full flex-col bg-app">
      <TopBar />
      <div className="relative min-h-0 flex-1" data-monitor>
        <MonitorWrap onAdd={() => fileRef.current?.click()} />
      </div>
      <Controls />
      <div className="flex shrink-0 flex-col" style={{ height: sheet ? 132 : 188 }}>
        <Timeline onOpenSheet={open} />
      </div>
      {sheet ? <Sheet sheet={sheet} onClose={() => setSheet(null)} /> : <BottomBar onOpenSheet={open} />}
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/*"
        className="hidden"
        onChange={(e) => {
          importFiles(e.target.files);
          e.target.value = '';
        }}
      />
      {hasClips && tip && !sheet && !selected && (
        <button
          onClick={closeTip}
          className="absolute inset-x-4 bottom-[290px] z-50 rounded-xl bg-white px-4 py-3 text-left text-[12.5px] leading-snug text-black shadow-2xl"
        >
          <b>Consejo:</b> desliza la línea de tiempo para moverte por el video, pellizca para acercar y toca un clip
          para ver sus herramientas (dividir, velocidad, volumen…).
          <span className="mt-1 block text-right font-semibold text-accent">Entendido</span>
        </button>
      )}
    </div>
  );
}

function MonitorWrap({ onAdd }) {
  return (
    <div className="flex h-full flex-col">
      <Monitor emptyAction={onAdd} />
    </div>
  );
}
