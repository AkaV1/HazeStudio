// La biblioteca de audio sintetizado fue retirada.
// LineCut ahora permite explorar colecciones de Pixabay e importar archivos propios.
export const AUDIO_LIBRARY = Object.freeze([]);

export async function ensureLibraryAudio() {
  throw new Error('La biblioteca de audio sintetizado ya no está disponible. Importa un archivo de audio.');
}

export async function previewLibraryAudio() {
  return false;
}

// Conservado para los componentes que detienen la vista previa al cambiar de panel.
export function stopPreview() {}
