// Texto a voz: en Android usa el motor del teléfono (plugin HazeTts), sin internet si la voz está instalada.
import { registerPlugin, Capacitor } from '@capacitor/core';

const Native = registerPlugin('HazeTts');
export const ttsAvailable = () => Capacitor.isNativePlatform();

export const TTS_LANGS = [
  { id: 'es', label: 'Español' },
  { id: 'es-MX', label: 'Español (México)' },
  { id: 'en', label: 'English' },
  { id: 'pt', label: 'Português' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'it', label: 'Italiano' },
];

/** Devuelve un File WAV con la locución. */
export async function speakToFile(text, { lang = 'es', rate = 1, pitch = 1 } = {}) {
  if (!ttsAvailable()) throw new Error('El texto a voz solo está disponible en la app de Android por ahora');
  const { data } = await Native.speak({ text, lang, rate, pitch });
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const name = text.trim().slice(0, 24) || 'Locución';
  return new File([bytes], `Voz - ${name}.wav`, { type: 'audio/wav' });
}
