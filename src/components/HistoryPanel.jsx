import { LuX, LuHistory } from 'react-icons/lu';
import { useStore, store, jumpHistory } from '../store/store.js';
import { describeChange } from '../lib/history.js';

/** Lista de acciones del proyecto; tocar una vuelve a ese punto (se puede rehacer después). */
export default function HistoryPanel() {
  const open = useStore((s) => s.historyOpen);
  const past = useStore((s) => s.past);
  const future = useStore((s) => s.future);
  const cur = useStore((s) => ({ project: s.project, tracks: s.tracks, markers: s.markers }), (a, b) => a.tracks === b.tracks && a.project === b.project && a.markers === b.markers);
  if (!open) return null;
  const states = [...past, cur, ...future];
  const idx = past.length;
  const rows = states.map((st, i) => ({ i, label: describeChange(i ? states[i - 1] : null, st) }));
  return (
    <div className="anim-fade fixed inset-0 z-[140] flex items-end justify-center bg-black/50 sm:items-center" onClick={() => store.setState({ historyOpen: false })}>
      <div className="anim-pop flex max-h-[80vh] w-full max-w-sm flex-col rounded-t-2xl border border-line bg-panel sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <LuHistory size={18} />
          <b className="flex-1 text-[14px]">Historial de acciones</b>
          <button aria-label="Cerrar" onClick={() => store.setState({ historyOpen: false })} className="rounded-full p-1 hover:bg-white/10"><LuX size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {[...rows].reverse().map((r) => (
            <button
              key={r.i}
              onClick={() => jumpHistory(r.i)}
              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-[13px] hover:bg-white/5 ${r.i === idx ? 'bg-accent/15 text-accent' : r.i > idx ? 'text-muted' : ''}`}
            >
              <span className="w-6 text-right font-mono text-[11px] opacity-60">{r.i}</span>
              <span className="flex-1">{r.label}</span>
              {r.i === idx && <span className="text-[11px]">actual</span>}
            </button>
          ))}
        </div>
        <p className="border-t border-line px-4 py-2 text-[11px] text-muted">Los cambios se guardan solos. Al volver atrás no se pierde nada hasta que hagas una acción nueva.</p>
      </div>
    </div>
  );
}
