"""Servicio de miniaturas en segundo plano para las bibliotecas.

Todo el cálculo (numpy/PIL) ocurre en un hilo propio: la interfaz solo recibe imágenes ya hechas.
 - Cola estática con prioridad (lo visible primero) y caché en disco: la segunda vez que se abre la app no se recalcula nada.
 - Ranura «en vivo» (animación al pasar el ratón / vista previa): gana siempre la última petición y se descartan las viejas.
"""
from __future__ import annotations

import hashlib
import threading
from collections import deque
from pathlib import Path

import numpy as np
from PySide6.QtCore import QObject, Signal

from ..util import data_dir

THUMB_VER = 3


def _stamp() -> str:
    """Cambia cuando cambia el código de los efectos, para no usar miniaturas viejas."""
    h = hashlib.md5(str(THUMB_VER).encode())
    base = Path(__file__).resolve().parent.parent / "fxlib"
    for n in ("kernels.py", "registry.py", "shatter.py", "particles.py", "textfx.py", "anim.py"):
        try:
            h.update(str((base / n).stat().st_size).encode())
        except OSError:
            pass
    return h.hexdigest()[:8]


class ThumbService(QObject):
    ready = Signal(object, object)   # clave estática, ndarray (h,w,3)
    live = Signal(object, object)    # clave en vivo, ndarray

    def __init__(self, parent=None):
        super().__init__(parent)
        self._cv = threading.Condition()
        self._q: deque = deque()
        self._queued: set = set()
        self._live: dict = {}
        self._stop = False
        self.dir = data_dir() / "fxthumbs" / _stamp()
        try:
            self.dir.mkdir(parents=True, exist_ok=True)
            # limpia versiones antiguas
            for old in self.dir.parent.iterdir():
                if old.is_dir() and old != self.dir:
                    for f in old.glob("*.png"):
                        f.unlink(missing_ok=True)
                    try:
                        old.rmdir()
                    except OSError:
                        pass
        except OSError:
            pass
        self._th = threading.Thread(target=self._run, name="linecut-thumbs", daemon=True)
        self._th.start()

    # ------------------------------------------------------------------ API
    def request(self, keys: list, front: bool = False):
        """keys: lista de (kind, id). Con front=True pasan por delante (lo visible)."""
        with self._cv:
            new = [k for k in keys if k not in self._queued]
            if front:
                # lo que ya estaba en cola pero ahora es visible también sube
                for k in reversed(keys):
                    if k in self._queued:
                        try:
                            self._q.remove(k)
                        except ValueError:
                            continue
                        self._q.appendleft(k)
                for k in reversed(new):
                    self._q.appendleft(k)
            else:
                self._q.extend(new)
            self._queued.update(new)
            self._cv.notify()

    def clear_pending(self):
        with self._cv:
            self._q.clear()
            self._queued.clear()

    def request_live(self, chan, tag, kind, id, params, t, W, H):
        """chan: canal independiente («hover», «pv»); en cada canal solo cuenta la última petición."""
        with self._cv:
            self._live[chan] = (tag, kind, id, dict(params) if params else None, t, W, H)
            self._cv.notify()

    def cancel_live(self, chan=None):
        with self._cv:
            if chan is None:
                self._live.clear()
            else:
                self._live.pop(chan, None)

    def close(self):
        with self._cv:
            self._stop = True
            self._cv.notify()

    # --------------------------------------------------------------- hilo
    def _path(self, key) -> Path:
        return self.dir / f"{key[0]}_{key[1]}.png"

    def _run(self):
        from PIL import Image
        from ..fxlib import preview, catalog
        while True:
            with self._cv:
                while not self._stop and not self._live and not self._q:
                    self._cv.wait()
                if self._stop:
                    return
                live = None
                if self._live:
                    live = self._live.pop(next(iter(self._live)))
                key = None
                if live is None:
                    key = self._q.popleft()
                    self._queued.discard(key)
            try:
                if live is not None:
                    tag, kind, id, params, t, W, H = live
                    arr = preview.thumb(kind, id, params, t, W, H)
                    if arr is not None:
                        self.live.emit(tag, np.ascontiguousarray(arr))
                    continue
                kind, id = key
                p = self._path(key)
                arr = None
                if p.exists():
                    try:
                        arr = np.asarray(Image.open(p).convert("RGB"))
                    except Exception:
                        arr = None
                if arr is None:
                    it = catalog.get(kind, id)
                    if it is None:
                        continue
                    arr = preview.thumb(kind, id, None, preview.static_t(kind, it), 160, 90)
                    if arr is None:
                        continue
                    try:
                        Image.fromarray(arr).save(p)
                    except Exception:
                        pass
                self.ready.emit(key, np.ascontiguousarray(arr))
            except Exception:
                continue
