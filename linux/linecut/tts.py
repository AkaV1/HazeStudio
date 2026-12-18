"""Texto a voz con las voces del sistema: SAPI en Windows, espeak-ng en Linux."""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

LANGS = [("es", "Español"), ("en", "English"), ("pt", "Português"), ("fr", "Français"), ("de", "Deutsch"), ("it", "Italiano")]


def available() -> bool:
    if sys.platform == "win32":
        return True
    return shutil.which("espeak-ng") is not None or shutil.which("espeak") is not None


def synth(text: str, lang: str, rate: float, out_wav: str) -> None:
    """rate: 0.5–2.0 (1 = normal). Escribe un WAV en out_wav."""
    if sys.platform == "win32":
        # System.Speech viene con Windows; elige una voz del idioma si existe
        ps = (
            "Add-Type -AssemblyName System.Speech;"
            "$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;"
            f"$v=$s.GetInstalledVoices()|Where-Object {{$_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '{lang}'}}|Select-Object -First 1;"
            "if($v){$s.SelectVoice($v.VoiceInfo.Name)};"
            f"$s.Rate={max(-10, min(10, round((rate - 1) * 10)))};"
            "$s.SetOutputToWaveFile($env:HAZE_TTS_OUT);"
            "$s.Speak($env:HAZE_TTS_TEXT);$s.Dispose()"
        )
        import os
        env = {**os.environ, "HAZE_TTS_OUT": out_wav, "HAZE_TTS_TEXT": text}
        r = subprocess.run(["powershell", "-NoProfile", "-Command", ps], env=env, capture_output=True, text=True,
                           creationflags=0x08000000)
        if r.returncode != 0 or not Path(out_wav).exists():
            raise RuntimeError((r.stderr or "No se pudo generar la voz").strip().splitlines()[-1])
        return
    exe = shutil.which("espeak-ng") or shutil.which("espeak")
    if not exe:
        raise RuntimeError("Falta el motor de voz. Instálalo con: sudo dnf install espeak-ng  (o apt install espeak-ng)")
    r = subprocess.run([exe, "-v", lang, "-s", str(int(150 * rate)), "-w", out_wav, "--", text], capture_output=True, text=True)
    if r.returncode != 0 or not Path(out_wav).exists():
        raise RuntimeError((r.stderr or "espeak-ng falló").strip().splitlines()[-1])
