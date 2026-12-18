// Describe en español qué cambió entre dos estados del documento (para el panel de historial).
const TYPE = { video: 'video', image: 'imagen', audio: 'audio', text: 'texto', sticker: 'sticker', effect: 'efecto' };

const clipsOf = (d) => {
  const m = new Map();
  (d.tracks || []).forEach((t) => (t.clips || []).forEach((c) => m.set(c.id, c)));
  return m;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function describeChange(prev, next) {
  if (!prev) return 'Estado inicial';
  const a = clipsOf(prev), b = clipsOf(next);
  const added = [...b.keys()].filter((id) => !a.has(id));
  const removed = [...a.keys()].filter((id) => !b.has(id));
  if (added.length && removed.length) return added.length > 1 ? 'Reemplazar clips' : 'Reemplazar clip';
  if (added.length >= 2 && added.every((id) => b.get(id).type === 'text' && b.get(id).words)) return 'Generar subtítulos';
  if (added.length) {
    const c = b.get(added[0]);
    if (added.length === 1 && [...b.values()].some((o) => o.id !== c.id && o.mediaId && o.mediaId === c.mediaId && Math.abs(o.start + o.duration - c.start) < 0.02)) return 'Dividir clip';
    return added.length > 1 ? `Añadir ${added.length} clips` : `Añadir ${TYPE[c.type] || 'clip'}`;
  }
  if (removed.length) return removed.length > 1 ? `Eliminar ${removed.length} clips` : `Eliminar ${TYPE[a.get(removed[0]).type] || 'clip'}`;
  const nt = (next.tracks || []).length - (prev.tracks || []).length;
  if (nt > 0) return 'Añadir pista';
  if (nt < 0) return 'Eliminar pista';
  const changed = [...b.keys()].filter((id) => !same(a.get(id), b.get(id)));
  if (changed.length) {
    const o = a.get(changed[0]), c = b.get(changed[0]);
    const k = (f) => !same(o[f], c[f]);
    const many = changed.length > 1;
    if (many && changed.every((id) => b.get(id).words)) return 'Cambiar estilo de subtítulos';
    if (k('keyframes')) return 'Fotogramas clave';
    if (k('fx') || k('effects') || k('effectId')) return 'Efecto';
    if (k('transitionIn') || k('transitionOut')) return 'Transición';
    if (k('transform')) return 'Transformar (posición, escala, giro)';
    if (k('color')) return 'Corrección de color';
    if (k('crop')) return 'Recortar encuadre';
    if (k('audio')) return 'Audio del clip';
    if (k('speed') || k('reverse')) return 'Velocidad';
    if (k('text') || k('style')) return 'Editar texto';
    if (k('duration') || k('trimStart')) return 'Recortar clip';
    if (k('start')) return many ? 'Mover clips' : 'Mover clip';
    return 'Editar propiedades';
  }
  if (!same(prev.project, next.project)) return 'Ajustes del proyecto';
  if (!same(prev.markers, next.markers)) return 'Marcadores';
  if (!same(prev.tracks, next.tracks)) return 'Pistas (orden, silencio, bloqueo)';
  return 'Cambio';
}
