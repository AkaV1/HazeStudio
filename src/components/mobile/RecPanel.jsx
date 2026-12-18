import { useEffect, useRef, useState } from 'react';
import { LuMic, LuSquare } from 'react-icons/lu';
import { getState, insertClip, makeMediaClip, pause, play, seek, toast } from '../../store/store.js';
import { importFile } from '../../lib/media.js';
import { canRecord, startRecording } from '../../lib/voiceover.js';

export default function RecPanel({ onDone }) {
  const [rec, setRec] = useState(null);
  const [lvl, setLvl] = useState(0);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState('');
  const startAt = useRef(0);

  useEffect(() => {
    if (!rec) return undefined;
    const id = setInterval(() => {
      setLvl(rec.level());
      setSecs(rec.seconds());
    }, 80);
    return () => clearInterval(id);
  }, [rec]);
  useEffect(() => () => rec?.stop().catch(() => {}), []); // eslint-disable-line

  const start = async () => {
    setErr('');
    try {
      startAt.current = getState().currentTime;
      const r = await startRecording();
      setRec(r);
      play(); // el video avanza mientras narras
    } catch (e) {
      setErr(e?.name === 'NotAllowedError' ? 'Permite el micrófono para grabar tu voz.' : e?.message || String(e));
    }
  };
  const stop = async () => {
    const r = rec;
    setRec(null);
    pause();
    const file = await r.stop();
    const id = await importFile(file);
    const m = getState().media[id];
    insertClip(makeMediaClip(m, startAt.current));
    seek(startAt.current);
    toast('Locución añadida');
    onDone?.();
  };

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-4">
      {!canRecord() && <div className="text-[12.5px] text-muted">Este dispositivo no permite grabar audio.</div>}
      <div className="h-2 w-48 overflow-hidden rounded-full bg-line">
        <div className="h-full bg-accent transition-[width] duration-75" style={{ width: `${Math.round(lvl * 100)}%` }} />
      </div>
      <div className="font-mono text-[22px] tabular-nums">{secs.toFixed(1)} s</div>
      <button
        type="button"
        onClick={rec ? stop : start}
        disabled={!canRecord()}
        className={`flex h-16 w-16 items-center justify-center rounded-full text-on-accent active:scale-95 ${rec ? 'bg-[#e5333f]' : 'bg-accent'}`}
        aria-label={rec ? 'Detener' : 'Grabar'}
      >
        {rec ? <LuSquare size={24} /> : <LuMic size={28} />}
      </button>
      <p className="max-w-[260px] text-center text-[12px] text-muted">
        {rec ? 'Grabando… el video avanza mientras hablas. Pulsa para terminar.' : 'Se graba desde donde está el cabezal y se añade como audio. Usa auriculares para evitar eco.'}
      </p>
      {err && <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-[12.5px] text-red-300">{err}</div>}
    </div>
  );
}
