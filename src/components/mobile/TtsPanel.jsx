import { useState } from 'react';
import { LuLoader, LuMic } from 'react-icons/lu';
import { getState, insertClip, makeMediaClip, toast } from '../../store/store.js';
import { importFile } from '../../lib/media.js';
import { speakToFile, ttsAvailable, TTS_LANGS } from '../../lib/tts.js';
import { Slider } from '../ui.jsx';

export default function TtsPanel({ onDone }) {
  const [text, setText] = useState('');
  const [lang, setLang] = useState('es');
  const [rate, setRate] = useState(100);
  const [pitch, setPitch] = useState(100);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const go = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setErr('');
    try {
      const file = await speakToFile(text, { lang, rate: rate / 100, pitch: pitch / 100 });
      const id = await importFile(file);
      const m = getState().media[id];
      insertClip(makeMediaClip(m, getState().currentTime));
      toast('Locución añadida al audio');
      onDone?.();
    } catch (e) {
      setErr(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full space-y-3 overflow-y-auto p-3">
      {!ttsAvailable() && (
        <div className="rounded-lg border border-line bg-panel2 p-2.5 text-[12.5px] text-muted">
          El texto a voz usa el motor del teléfono, así que solo funciona en la app de Android.
        </div>
      )}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        placeholder="Escribe lo que quieres que se diga…"
        className="w-full resize-none rounded-lg border border-line bg-app p-2.5 text-[14px] outline-none focus:border-accent"
      />
      <div className="flex items-center gap-2">
        <span className="w-[84px] shrink-0 text-[12px] text-[#b7b7c2]">Idioma</span>
        <select value={lang} onChange={(e) => setLang(e.target.value)} className="min-w-0 flex-1 rounded-md border border-line bg-app px-2 py-2 text-[13px]">
          {TTS_LANGS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      <Slider label="Velocidad" value={rate} min={50} max={200} unit="%" onChange={setRate} />
      <Slider label="Tono" value={pitch} min={50} max={200} unit="%" onChange={setPitch} />
      <button
        type="button"
        onClick={go}
        disabled={busy || !text.trim() || !ttsAvailable()}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent text-[14px] font-semibold text-on-accent disabled:opacity-40"
      >
        {busy ? <LuLoader className="animate-spin" size={16} /> : <LuMic size={16} />}
        {busy ? 'Generando…' : 'Generar locución'}
      </button>
      {err && <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-[12.5px] text-red-300">{err}</div>}
      <p className="text-[11.5px] text-muted">La voz se coloca como audio en el punto donde está el cabezal. Si no suena en español, instala la voz en Ajustes &gt; Idioma &gt; Texto a voz.</p>
    </div>
  );
}
