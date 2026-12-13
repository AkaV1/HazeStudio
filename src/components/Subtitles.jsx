import { useState } from 'react';
import { LuLoader, LuTrash2, LuMic, LuTextCursorInput } from 'react-icons/lu';
import {
  store, useStore, toast, applySubtitles, restyleSubtitles, removeSubtitles, subtitleTrack, findClip,
} from '../store/store.js';
import {
  SUB_STYLES, SUB_POSITIONS, getSubStyle, wordsFromText, wordsFromSegments,
} from '../lib/subtitles.js';
import { ASR_MODELS, ASR_LANGS, transcribeClip } from '../lib/asr.js';
import { fontCss } from '../lib/presets.js';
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
      className={`flex h-[74px] w-[110px] shrink-0 flex-col items-center justify-between overflow-hidden rounded-lg border bg-gradient-to-br from-[#3a3a4a] to-[#1b1b24] ${active ? 'border-accent ring-1 ring-accent' : 'border-line'}`}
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
  const [err, setErr] = useState('');

  const opts = () => ({ pos, size, perLine });
  const live = (patch, nextStyle) => {
    if (subtitleTrack()) restyleSubtitles(nextStyle ?? styleId, patch);
  };

  const pickStyle = (id) => {
    const pl = getSubStyle(id).words;
    setStyleId(id);
    setPerLine(pl);
    live({ perLine: pl }, id);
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
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[14px] font-semibold text-black disabled:opacity-60"
        >
          {busy ? <LuLoader className="animate-spin" size={18} /> : source === 'auto' ? <LuMic size={18} /> : <LuTextCursorInput size={18} />}
          {busy || (track ? 'Volver a generar' : 'Generar subtítulos')}
        </button>
        {err && <p className="rounded-md border border-[#e58]/50 bg-[#e58]/10 p-2 text-[12px] leading-snug text-[#ffb3c6] select-text">{err}</p>}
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
