import { useEffect, useState } from 'react';
import { LuLoader, LuTrash2, LuMic, LuTextCursorInput } from 'react-icons/lu';
import {
  store, useStore, toast, applySubtitles, restyleSubtitles, removeSubtitles, subtitleTrack, findClip, editSubtitleLine, seek,
} from '../store/store.js';
import {
  SUB_STYLES, SUB_POSITIONS, HL_MODES, SUB_ANIMS, defaultHighlight, getSubStyle, wordsFromText, wordsFromSegments,
} from '../lib/subtitles.js';
import { ASR_MODELS, ASR_LANGS, transcribeClip, markBundled } from '../lib/asr.js';
import { fontCss, FONTS, FONT_GROUPS } from '../lib/presets.js';
import { importFontFile } from '../lib/customFonts.js';
import { Segmented, Slider } from './ui.jsx';

function Preview({ st, active, onClick }) {
  const f = st.style;
  const stroke = Math.max(1, Math.round((f.strokeWidth || 0) / 12));
  const shadow = f.shadow ? `${Math.round((f.shadowX || 0) / 3)}px ${Math.round((f.shadowY || 0) / 3)}px 0 ${f.shadowColor || '#000'}` : 'none';
  const word = (t, i) => (
    <span key={i} style={{ color: st.colors[i % st.colors.length] }}>{t} </span>
  );
  const sample = st.upper ? ['ASÍ', 'SE', 'VE'] : ['Así', 'se', 've'];
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-[74px] w-[110px] shrink-0 flex-col items-center justify-between overflow-hidden rounded-lg border bg-gradient-to-br from-[#3f3f3f] to-[#1d1d1d] ${active ? 'border-accent ring-1 ring-accent' : 'border-line'}`}
    >
      <div className="flex flex-1 items-center px-1">
        <span
          style={{
            fontFamily: fontCss(f.font),
            fontWeight: f.bold ? 700 : 400,
            fontSize: Math.min(26, Math.max(14, f.size / 6)),
            WebkitTextStroke: f.strokeWidth ? `${stroke}px ${f.strokeColor}` : undefined,
            paintOrder: 'stroke fill',
            textShadow: shadow,
            background: f.bgEnabled ? f.bgColor : undefined,
            padding: f.bgEnabled ? '0 4px' : undefined,
            lineHeight: 1.1,
            textAlign: 'center',
          }}
        >
          {sample.slice(0, st.words > 2 ? 3 : 2).map(word)}
        </span>
      </div>
      <span className="w-full bg-black/40 py-0.5 text-center text-[10px] text-[#d7d7df]">{st.label}</span>
    </button>
  );
}

function Swatch({ label, value, onChange }) {
  return (
    <label className="flex items-center gap-1.5 text-[12px] text-[#b7b7c2]">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent p-0" />
      {label}
    </label>
  );
}

function Toggle({ label, value, onChange }) {
  return (
    <button type="button" onClick={() => onChange(!value)} className="flex items-center gap-1.5 text-[12px] text-[#b7b7c2]">
      <span className={`flex h-5 w-5 items-center justify-center rounded border text-[12px] ${value ? 'border-accent bg-accent text-on-accent' : 'border-line'}`}>{value ? '✓' : ''}</span>
      {label}
    </button>
  );
}

export function SubtitlesPanel() {
  const track = useStore((s) => s.tracks.find((t) => t.subs) ?? null);
  const selected = useStore((s) => {
    const f = s.selectedId ? findClip(s.tracks, s.selectedId) : null;
    return f?.clip ?? null;
  });
  const [styleId, setStyleId] = useState(track?.subs.styleId ?? 'beast');
  const [pos, setPos] = useState(track?.subs.opts.pos ?? 'bottom');
  const [size, setSize] = useState(track?.subs.opts.size ?? 100);
  const [perLine, setPerLine] = useState(track?.subs.opts.perLine ?? getSubStyle(styleId).words);
  const [source, setSource] = useState('auto');
  const [lang, setLang] = useState('spanish');
  const [model, setModel] = useState('fast');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [font, setFont] = useState(track?.subs.opts.font ?? '');
  const [, bump] = useState(0);
  const [showLines, setShowLines] = useState(false);
  const [err, setErr] = useState('');
  const [adv, setAdv] = useState(() => {
    const o = track?.subs.opts ?? {};
    const { pos: _p, size: _s, perLine: _l, font: _f, ...rest } = o;
    return rest;
  });
  const [showAdv, setShowAdv] = useState(false);
  const st0 = getSubStyle(styleId);
  const dh = defaultHighlight(styleId);
  const A = {
    color: adv.color ?? st0.colors[0],
    strokeColor: adv.strokeColor ?? st0.style.strokeColor ?? '#000000',
    strokeW: adv.strokeW ?? (st0.style.strokeWidth || 0),
    shadow: adv.shadow ?? !!st0.style.shadow,
    shadowColor: adv.shadowColor ?? st0.style.shadowColor ?? '#000000',
    upper: adv.upper ?? !!st0.upper,
    letterSpacing: adv.letterSpacing ?? (st0.style.letterSpacing || 0),
    bg: !!adv.bg,
    bgColor: adv.bgColor ?? '#000000',
    bgOpacity: adv.bgOpacity ?? 70,
    anim: adv.anim ?? '',
    yOff: adv.yOff ?? 0,
    hlMode: adv.hlMode ?? dh.mode,
    hlColor: adv.hlColor ?? dh.color,
    hlDim: !!adv.hlDim,
    bold: adv.bold ?? !!st0.style.bold,
    italic: !!adv.italic,
  };
  const setA = (patch) => {
    setAdv((a) => ({ ...a, ...patch }));
    live(patch);
  };
  const resetAdv = () => {
    setAdv({});
    if (subtitleTrack()) {
      const keys = ['color', 'strokeColor', 'strokeW', 'shadow', 'shadowColor', 'upper', 'letterSpacing', 'bg', 'bgColor', 'bgOpacity', 'anim', 'yOff', 'hlMode', 'hlColor', 'hlDim', 'bold', 'italic'];
      restyleSubtitles(styleId, Object.fromEntries(keys.map((k2) => [k2, undefined])));
    }
  };

  useEffect(() => { markBundled(ASR_MODELS).then(() => bump((n) => n + 1)); }, []);

  const opts = () => ({ ...adv, pos, size, perLine, font });
  const live = (patch, nextStyle) => {
    if (subtitleTrack()) restyleSubtitles(nextStyle ?? styleId, patch);
  };

  const pickStyle = (id) => {
    const pl = getSubStyle(id).words;
    setStyleId(id);
    setAdv({});
    setPerLine(pl);
    live({ perLine: pl, color: undefined, strokeColor: undefined, strokeW: undefined, shadow: undefined, shadowColor: undefined, upper: undefined, letterSpacing: undefined, bg: undefined, bgColor: undefined, bgOpacity: undefined, anim: undefined, hlMode: undefined, hlColor: undefined, hlDim: undefined, bold: undefined, italic: undefined }, id);
  };

  const projectEnd = () => store.getState().tracks.reduce(
    (m, t) => (t.subs ? m : Math.max(m, ...t.clips.map((c) => c.start + c.duration), 0)), 0,
  );

  const generate = async () => {
    setErr('');
    try {
      let words;
      if (source === 'text') {
        if (!text.trim()) return toast('Escribe o pega el texto');
        const t0 = selected && !selected.text ? selected.start : 0;
        const t1 = selected && !selected.text ? selected.start + selected.duration : projectEnd();
        if (t1 <= t0) return toast('Añade primero un video a la línea de tiempo');
        words = wordsFromText(text, t0, t1);
      } else {
        const st = store.getState();
        let targets = [];
        if (selected && (selected.mediaId)) targets = [selected];
        else {
          for (const t of st.tracks) {
            if (t.kind === 'text' || t.subs) continue;
            for (const c of t.clips) if (c.mediaId && !c.muted && st.media[c.mediaId]?.type !== 'image') targets.push(c);
          }
          targets.sort((a, b) => a.start - b.start);
        }
        if (!targets.length) return toast('Añade un video o audio a la línea de tiempo');
        words = [];
        for (let i = 0; i < targets.length; i++) {
          const pre = targets.length > 1 ? `Clip ${i + 1}/${targets.length}: ` : '';
          const r = await transcribeClip(targets[i], { model, lang, onStatus: (m) => setBusy(pre + m) });
          words.push(...(r.kind === 'words'
            ? r.words
            : wordsFromSegments(r.segments)));
        }
        if (!words.length) throw new Error('No se detectó voz');
      }
      setBusy('Creando subtítulos…');
      const n = applySubtitles(words, styleId, opts());
      toast(`${n} subtítulos creados`);
    } catch (e) {
      setErr(e?.message || 'No se pudo generar');
      toast('No se pudo generar');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="h-full overflow-y-auto overscroll-contain pb-6">
      <div className="px-3 pt-3 pb-1.5 text-[12px] font-semibold text-[#d7d7df]">Estilo</div>
      <div className="flex gap-2 overflow-x-auto px-3 pb-2">
        {SUB_STYLES.map((s) => <Preview key={s.id} st={s} active={s.id === styleId} onClick={() => pickStyle(s.id)} />)}
      </div>

      <div className="space-y-2.5 px-3 py-2">
        <Segmented
          value={pos}
          options={SUB_POSITIONS.map((p) => ({ value: p.id, label: p.label }))}
          onChange={(v) => { setPos(v); live({ pos: v }); }}
        />
        <Slider label="Tamaño" value={size} min={50} max={150} unit="%" onChange={(v) => { setSize(v); live({ size: v }); }} />
        <Slider label="Palabras" value={perLine} min={1} max={6} onChange={(v) => { setPerLine(v); live({ perLine: v }); }} />
        <div className="flex items-center gap-2">
          <span className="w-[84px] shrink-0 text-[12px] text-[#b7b7c2]">Fuente</span>
          <select
            value={font}
            onChange={(e) => { setFont(e.target.value); live({ font: e.target.value }); }}
            className="min-w-0 flex-1 rounded-md border border-line bg-app px-2 py-2 text-[13px]"
            style={{ fontFamily: font ? fontCss(font) : undefined }}
          >
            <option value="">La del estilo</option>
            {FONT_GROUPS.map((g) => (
              <optgroup key={g} label={g}>
                {FONTS.filter((f) => f.group === g).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </optgroup>
            ))}
          </select>
          <label className="flex h-9 shrink-0 cursor-pointer items-center rounded-md border border-dashed border-accent/60 px-2.5 text-[12px] text-accent active:bg-accent/10">
            ＋ Importar
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2,font/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  const id = await importFontFile(f);
                  setFont(id);
                  bump((n) => n + 1);
                  live({ font: id });
                } catch (x) {
                  setErr(x.message);
                }
              }}
            />
          </label>
        </div>
      </div>


      <div className="px-3 pb-2">
        <div className="mb-1.5 text-[12px] font-semibold text-[#d7d7df]">Resaltar palabra que se dice</div>
        <Segmented value={A.hlMode} options={HL_MODES.map((m) => ({ value: m.id, label: m.label }))} onChange={(v) => setA({ hlMode: v })} />
        {A.hlMode !== 'none' && (
          <div className="mt-2 flex items-center gap-3">
            <Swatch label="Color" value={A.hlColor} onChange={(v) => setA({ hlColor: v })} />
            <Toggle label="Atenuar el resto" value={A.hlDim} onChange={(v) => setA({ hlDim: v })} />
          </div>
        )}
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={() => setShowAdv(!showAdv)}
          className="flex h-9 w-full items-center justify-between rounded-lg border border-line px-3 text-[13px] text-[#d7d7df]"
        >
          <span>Personalizar (colores, borde, sombra, caja…)</span>
          <span className="text-[10px] text-muted">{showAdv ? '▲' : '▼'}</span>
        </button>
        {showAdv && (
          <div className="mt-2 space-y-2.5 rounded-lg border border-line/70 p-2.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Swatch label="Texto" value={A.color} onChange={(v) => setA({ color: v })} />
              <Swatch label="Borde" value={A.strokeColor} onChange={(v) => setA({ strokeColor: v })} />
              <Swatch label="Sombra" value={A.shadowColor} onChange={(v) => setA({ shadowColor: v, shadow: true })} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Toggle label="MAYÚSCULAS" value={A.upper} onChange={(v) => setA({ upper: v })} />
              <Toggle label="Negrita" value={A.bold} onChange={(v) => setA({ bold: v })} />
              <Toggle label="Cursiva" value={A.italic} onChange={(v) => setA({ italic: v })} />
              <Toggle label="Sombra" value={A.shadow} onChange={(v) => setA({ shadow: v })} />
              <Toggle label="Caja de fondo" value={A.bg} onChange={(v) => setA({ bg: v })} />
            </div>
            <Slider label="Grosor borde" value={A.strokeW} min={0} max={30} onChange={(v) => setA({ strokeW: v })} />
            <Slider label="Espaciado" value={A.letterSpacing} min={-5} max={30} onChange={(v) => setA({ letterSpacing: v })} />
            <Slider label="Altura" value={A.yOff} min={-300} max={300} onChange={(v) => setA({ yOff: v })} />
            {A.bg && (
              <>
                <div className="flex items-center gap-3"><Swatch label="Fondo" value={A.bgColor} onChange={(v) => setA({ bgColor: v })} /></div>
                <Slider label="Opacidad" value={A.bgOpacity} min={10} max={100} unit="%" onChange={(v) => setA({ bgOpacity: v })} />
              </>
            )}
            <div className="flex items-center gap-2">
              <span className="w-[84px] shrink-0 text-[12px] text-[#b7b7c2]">Animación</span>
              <select value={A.anim} onChange={(e) => setA({ anim: e.target.value })} className="min-w-0 flex-1 rounded-md border border-line bg-app px-2 py-2 text-[13px]">
                {SUB_ANIMS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </div>
            <button type="button" onClick={resetAdv} className="h-8 w-full rounded-md border border-line text-[12px] text-[#b7b7c2]">Restablecer el estilo</button>
          </div>
        )}
      </div>

      <div className="border-t border-line/70 px-3 pt-3 space-y-2.5">
        <Segmented
          value={source}
          options={[{ value: 'auto', label: 'Automático (voz)' }, { value: 'text', label: 'Escribir texto' }]}
          onChange={setSource}
        />
        {source === 'auto' ? (
          <>
            <div className="flex gap-2">
              <select value={lang} onChange={(e) => setLang(e.target.value)} className="min-w-0 flex-1 rounded-md border border-line bg-app px-2 py-2 text-[13px]">
                {ASR_LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
              </select>
              <select value={model} onChange={(e) => setModel(e.target.value)} className="min-w-0 flex-[1.4] rounded-md border border-line bg-app px-2 py-2 text-[13px]">
                {Object.entries(ASR_MODELS).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
              </select>
            </div>
            <p className="text-[11px] leading-snug text-muted">
              {selected?.mediaId ? 'Se transcribe el clip seleccionado.' : 'Se transcriben todos los videos/audios de la línea de tiempo.'}
              {' '}La primera vez descarga el modelo (necesita internet); luego queda guardado.
            </p>
          </>
        ) : (
          <>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              placeholder="Pega aquí lo que se dice. Se reparte en el tiempo del clip seleccionado (o de todo el proyecto)."
              className="w-full resize-none rounded-md border border-line bg-app p-2 text-[13px] outline-none focus:border-accent"
            />
          </>
        )}
        <button
          type="button"
          disabled={!!busy}
          onClick={generate}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[14px] font-semibold text-on-accent disabled:opacity-60"
        >
          {busy ? <LuLoader className="animate-spin" size={18} /> : source === 'auto' ? <LuMic size={18} /> : <LuTextCursorInput size={18} />}
          {busy || (track ? 'Volver a generar' : 'Generar subtítulos')}
        </button>
        {err && <p className="rounded-md border border-[#e58]/50 bg-[#e58]/10 p-2 text-[12px] leading-snug text-[#cccccc] select-text">{err}</p>}
        {track && (
          <div>
            <button
              type="button"
              onClick={() => setShowLines(!showLines)}
              className="flex h-9 w-full items-center justify-between rounded-lg border border-line px-3 text-[13px] text-[#d7d7df]"
            >
              <span>Corregir el texto ({track.clips.length} líneas)</span>
              <span className="text-[10px] text-muted">{showLines ? '▲' : '▼'}</span>
            </button>
            {showLines && (
              <div className="mt-1.5 max-h-[220px] space-y-1.5 overflow-y-auto">
                {[...track.clips].sort((a, b) => a.start - b.start).map((c) => (
                  <div key={c.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => seek(c.start + 0.05)}
                      className="w-[44px] shrink-0 text-left text-[11px] text-muted tabular-nums"
                    >
                      {Math.floor(c.start / 60)}:{String(Math.floor(c.start % 60)).padStart(2, '0')}
                    </button>
                    <input
                      key={c.id + c.text}
                      defaultValue={c.text}
                      onBlur={(e) => e.target.value.trim() !== c.text && editSubtitleLine(c.id, e.target.value)}
                      className="h-8 min-w-0 flex-1 rounded border border-line bg-app px-2 text-[13px] outline-none focus:border-accent"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {track && (
          <button
            type="button"
            onClick={() => removeSubtitles()}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-line text-[13px] text-[#e58]"
          >
            <LuTrash2 size={15} /> Quitar subtítulos
          </button>
        )}
      </div>
    </div>
  );
}
