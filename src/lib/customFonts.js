// Fuentes importadas por la persona (.ttf, .otf, .woff, .woff2). Se guardan en este dispositivo.
import { listFonts, putFont, deleteFont } from './db.js';
import { registerFont, unregisterFont } from './presets.js';
import { engine } from './engine.js';

export const IMPORTED_GROUP = 'Importadas';

async function activate(rec) {
  const face = new FontFace(rec.family, rec.data);
  await face.load();
  document.fonts.add(face);
  registerFont({ id: rec.id, label: rec.name, group: IMPORTED_GROUP, css: `"${rec.family}", sans-serif`, web: false, custom: true });
  engine.markDirty();
}

/** Carga al arrancar las fuentes importadas antes. Nunca rechaza. */
export async function loadCustomFonts() {
  try {
    for (const rec of await listFonts()) {
      try {
        await activate(rec);
      } catch {
        /* archivo dañado */
      }
    }
  } catch {
    /* sin IndexedDB */
  }
}

const cleanName = (n) => n.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Fuente';

/** Importa un archivo de fuente. Devuelve el id (para usarla enseguida). */
export async function importFontFile(file) {
  if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error('Usa un archivo .ttf, .otf, .woff o .woff2');
  const data = await file.arrayBuffer();
  const name = cleanName(file.name);
  const id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${data.byteLength.toString(36)}`;
  const rec = { id, name, family: `HZ ${id}`, data };
  try {
    await activate(rec);
  } catch {
    throw new Error('No pude leer esa fuente; prueba con otro archivo');
  }
  try {
    await putFont(rec);
  } catch {
    /* sigue funcionando esta sesión */
  }
  return id;
}

export async function removeCustomFont(id) {
  unregisterFont(id);
  try {
    await deleteFont(id);
  } catch {
    /* nada */
  }
  engine.markDirty();
}
