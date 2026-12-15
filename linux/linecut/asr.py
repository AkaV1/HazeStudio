"""Voz a texto con palabras y tiempos (faster-whisper; el modelo se descarga la primera vez)."""
from __future__ import annotations

import os
import subprocess
import tempfile

from .util import ffmpeg_path

MODELS = [("tiny", "Rápido (tiny, 75 MB)"), ("base", "Equilibrado (base, 140 MB)"), ("small", "Preciso (small, 460 MB)")]
LANGS = [("es", "Español"), ("en", "English"), ("pt", "Português"), ("fr", "Français"), ("de", "Deutsch"), ("it", "Italiano"), (None, "Detectar")]


def available() -> bool:
    try:
        import faster_whisper  # noqa: F401
        return True
    except Exception:
        return False


def transcribe_clip(clip: dict, path: str, model: str = "base", lang: str | None = "es", progress=None) -> list[dict]:
    """Palabras [{w,s,e}] con tiempos de la línea de tiempo para un clip de video/audio."""
    from faster_whisper import WhisperModel
    speed = clip.get("speed", 1.0) or 1.0
    length = clip["duration"] * speed
    fd, wav = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        subprocess.run([ffmpeg_path(), "-v", "error", "-y", "-ss", f"{clip.get('trimStart', 0):.3f}", "-t", f"{length:.3f}",
                        "-i", path, "-vn", "-ac", "1", "-ar", "16000", wav], check=True,
                       stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if progress:
            progress("Cargando el modelo (la primera vez se descarga)…")
        wm = WhisperModel(model, device="cpu", compute_type="int8")
        if progress:
            progress("Transcribiendo…")
        segs, _info = wm.transcribe(wav, language=lang, word_timestamps=True, vad_filter=True)
        out = []
        for sg in segs:
            for w in (sg.words or []):
                t = w.word.strip()
                if t:
                    out.append({"w": t, "s": clip["start"] + w.start / speed, "e": clip["start"] + max(w.end, w.start + 0.05) / speed})
        return out
    finally:
        try:
            os.remove(wav)
        except OSError:
            pass
