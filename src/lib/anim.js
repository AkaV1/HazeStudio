// GIF / WebP / APNG animados: se decodifican todos los fotogramas una vez (ImageDecoder) y se
// elige el fotograma según el tiempo del clip, así se ven animados en la vista previa y al exportar.
const cache = new Map(); // mediaId -> { state, frames, starts, total, w, h }
const MAX_SIDE = 640;
const MAX_FRAMES = 400;

export const canDecodeAnim = () => typeof ImageDecoder !== 'undefined';

async function decode(blob) {
  const dec = new ImageDecoder({ data: blob.stream(), type: blob.type });
  await dec.tracks.ready;
  const track = dec.tracks.selectedTrack;
  const n = track.frameCount;
  if (!n || n < 2) {
    dec.close();
    return null;
  }
  const frames = [];
  const starts = [];
  let t = 0;
  const step = Math.max(1, Math.ceil(n / MAX_FRAMES));
  for (let i = 0; i < n; i += step) {
    const { image } = await dec.decode({ frameIndex: i });
    const k = Math.min(1, MAX_SIDE / Math.max(image.displayWidth, image.displayHeight));
    const bmp = await createImageBitmap(image, {
      resizeWidth: Math.round(image.displayWidth * k),
      resizeHeight: Math.round(image.displayHeight * k),
      resizeQuality: 'medium',
    });
    // duración en segundos (los GIF sin retardo usan 0,1 s como los navegadores)
    let d = (image.duration || 0) / 1e6;
    if (d < 0.02) d = 0.1;
    d *= step;
    image.close();
    frames.push(bmp);
    starts.push(t);
    t += d;
  }
  dec.close();
  return { frames, starts, total: t, w: frames[0].width, h: frames[0].height, state: 'ready' };
}

/** Intenta decodificar `blob` como imagen animada. Devuelve {total,...} o null si es estática. */
export async function loadAnim(mediaId, blob) {
  if (cache.has(mediaId)) return cache.get(mediaId).state === 'ready' ? cache.get(mediaId) : null;
  if (!canDecodeAnim() || !/^image\/(gif|webp|apng|png)$/.test(blob.type || '')) {
    cache.set(mediaId, { state: 'none' });
    return null;
  }
  cache.set(mediaId, { state: 'loading' });
  try {
    const a = await decode(blob);
    cache.set(mediaId, a || { state: 'none' });
    return a;
  } catch {
    cache.set(mediaId, { state: 'none' });
    return null;
  }
}

export const animFor = (mediaId) => {
  const a = cache.get(mediaId);
  return a && a.state === 'ready' ? a : null;
};
export const animState = (mediaId) => cache.get(mediaId)?.state;

/** Fotograma {el,w,h} para el instante local `local` (en bucle). */
export function animFrame(a, local) {
  const t = a.total > 0 ? ((local % a.total) + a.total) % a.total : 0;
  let lo = 0;
  let hi = a.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a.starts[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  return { el: a.frames[lo], w: a.w, h: a.h };
}

export function dropAnim(mediaId) {
  const a = cache.get(mediaId);
  a?.frames?.forEach((f) => f.close?.());
  cache.delete(mediaId);
}
