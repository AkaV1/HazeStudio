"""Pantalla del editor: medios, vista previa, línea de tiempo e inspector."""
from __future__ import annotations

import copy
import atexit
import hashlib
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PySide6.QtCore import QBuffer, QByteArray, QIODevice, QMimeData, QSize, Qt, QTimer, Signal
from PySide6.QtGui import QAction, QIcon, QKeySequence, QPixmap, QShortcut, QDrag
from PySide6.QtWidgets import (QApplication, QComboBox, QMenu, QFileDialog, QHBoxLayout, QLabel, QLineEdit, QListWidget, QListWidgetItem,
                               QMessageBox, QPushButton, QSlider, QSplitter, QTabWidget, QToolButton, QVBoxLayout,
                               QWidget, QListView)

from .. import audio, storage
from ..media import FrameProvider, kind_of
from ..model import (RATIOS, TEXT_TEMPLATES, Document, clip_end, media_clip, text_clip)
from ..util import fmt_time
from .assets_cache import AssetCache
from .fxlibrary import FxLibrary
from .inspector import Inspector
from .preview import PreviewView
from .subtitles import SubtitlesPanel
from .timeline import Timeline


class MediaList(QListWidget):
    remove_requested = Signal(str)

    def __init__(self):
        super().__init__()
        self.setUniformItemSizes(True)
        self.setVerticalScrollMode(QListWidget.ScrollMode.ScrollPerPixel)
        self.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.setViewMode(QListView.ViewMode.IconMode)
        self.setIconSize(QSize(88, 56))
        self.setGridSize(QSize(104, 92))
        self.setResizeMode(QListView.ResizeMode.Adjust)
        self.setMovement(QListView.Movement.Static)
        self.setWordWrap(True)
        self.setDragEnabled(True)
        self.setSelectionMode(QListWidget.SelectionMode.SingleSelection)

    def keyPressEvent(self, e):
        if e.key() in (Qt.Key.Key_Delete, Qt.Key.Key_Backspace) and self.currentItem() is not None:
            self.remove_requested.emit(self.currentItem().data(Qt.ItemDataRole.UserRole))
            return
        if e.key() in (Qt.Key.Key_Return, Qt.Key.Key_Enter) and self.currentItem() is not None:
            self.itemDoubleClicked.emit(self.currentItem())
            return
        super().keyPressEvent(e)

    def mimeData(self, items):
        md = QMimeData()
        if items:
            md.setData("application/x-linecut-media", QByteArray(items[0].data(Qt.ItemDataRole.UserRole).encode()))
        return md


def _find_players() -> list[list[str]]:
    """Reproductores de sistema que aceptan PCM crudo por stdin (PipeWire, PulseAudio o ALSA), por orden."""
    import shutil
    out = []
    if shutil.which("pw-cat"):
        out.append([shutil.which("pw-cat"), "-p", "--rate", str(audio.SR), "--channels", "2", "--format", "s16", "-"])
    if shutil.which("paplay"):
        out.append([shutil.which("paplay"), "--raw", f"--rate={audio.SR}", "--channels=2", "--format=s16le"])
    if shutil.which("aplay"):
        out.append([shutil.which("aplay"), "-q", "-t", "raw", "-f", "S16_LE", "-r", str(audio.SR), "-c", "2"])
    return out


_LIVE: set = set()


def _kill_live():
    for p in list(_LIVE):
        try:
            p.kill()
        except Exception:
            pass
    _LIVE.clear()


atexit.register(_kill_live)


def _clean_env() -> dict:
    """Entorno para los reproductores del sistema: sin las librerías empaquetadas de la app (AppImage/PyInstaller),
    que pueden romper pw-cat/paplay/aplay."""
    env = dict(os.environ)
    root = env.get("APPDIR", "")
    parts = [x for x in env.get("LD_LIBRARY_PATH", "").split(":")
             if x and not (root and x.startswith(root)) and "_internal" not in x and "/usr/extra" not in x]
    if parts:
        env["LD_LIBRARY_PATH"] = ":".join(parts)
    else:
        env.pop("LD_LIBRARY_PATH", None)
    env.pop("LD_PRELOAD", None)
    return env


def _log_path() -> Path:
    from ..util import data_dir
    return data_dir() / "audio.log"


def _log_file():
    try:
        f = _log_path()
        if f.exists() and f.stat().st_size > 200_000:
            f.unlink()
        return open(f, "ab")
    except Exception:
        return subprocess.DEVNULL


def _log(msg: str):
    try:
        with open(_log_path(), "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%H:%M:%S')} {msg}\n")
    except Exception:
        pass


def _die_with_parent():
    """El reproductor muere si la app se cierra (también si se cierra a la fuerza): no queda sonando ni ocupando el dispositivo."""
    try:
        import ctypes
        ctypes.CDLL("libc.so.6").prctl(1, 9)  # PR_SET_PDEATHSIG, SIGKILL
    except Exception:
        pass


class AudioPlayer:
    """Reproduce la mezcla del proyecto con el reproductor del sistema; si uno falla prueba el siguiente
    y, como último recurso, QAudioSink."""

    def __init__(self):
        self.proc = None
        self.sink = None
        self.buf = None
        self.mix_key = None
        self.pcm: bytes = b""
        self.started = 0.0
        self.last_t = 0.0
        self.fails = 0
        self.reset()

    def reset(self):
        """Vuelve a detectar los reproductores (por si el servidor de audio cambió) y olvida la mezcla."""
        self.stop()
        self.cands = _find_players()
        self.idx = 0
        self.fails = 0
        self.mix_key = None
        self.sink = None
        self.qt_ok = False
        try:
            from PySide6.QtMultimedia import QAudioFormat, QAudioSink, QMediaDevices
            dev = QMediaDevices.defaultAudioOutput()
            if not dev.isNull():
                fmt = QAudioFormat()
                fmt.setSampleRate(audio.SR)
                fmt.setChannelCount(2)
                fmt.setSampleFormat(QAudioFormat.SampleFormat.Int16)
                self.sink = QAudioSink(dev, fmt)
                self.qt_ok = True
        except Exception:
            self.sink = None

    @property
    def backend(self) -> str:
        if self.idx < len(self.cands):
            return Path(self.cands[self.idx][0]).name
        return "qt" if self.qt_ok else "ninguno"

    def prepare(self, doc: Document, paths: dict[str, str]):
        key = hashlib.md5((doc.to_json()).encode()).hexdigest()
        if key == self.mix_key:
            return
        proj = doc.data
        if not audio.has_audio_clips(proj, proj["media"]):
            self.pcm = b""
        else:
            m = audio.mix(proj, proj["media"], paths)
            self.pcm = (np.clip(m, -1, 1) * 32767).astype("<i2").tobytes()
        self.mix_key = key

    def play(self, t: float, fresh: bool = False):
        self.stop()
        if fresh:  # el usuario pulsa «reproducir»: se vuelve a probar desde el primer reproductor
            self.idx = 0
            self.fails = 0
        self.last_t = t
        if not self.pcm:
            return
        off = int(t * audio.SR) * 4
        if off >= len(self.pcm):
            return
        data = self.pcm[off:]
        if self.idx < len(self.cands):
            import subprocess
            import threading
            try:
                kw = {"preexec_fn": _die_with_parent} if sys.platform.startswith("linux") else {}
                p = subprocess.Popen(self.cands[self.idx], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                     stderr=_log_file(), env=_clean_env(), **kw)
                _log(f"play {self.cands[self.idx][0]} t={t:.2f} bytes={len(data)}")
            except OSError as ex:
                _log(f"no se pudo lanzar {self.cands[self.idx][0]}: {ex}")
                self.idx += 1
                return self.play(t)
            self.proc = p
            _LIVE.add(p)
            self.started = time.monotonic()

            def feed():
                try:
                    p.stdin.write(data)
                    p.stdin.close()
                except (BrokenPipeError, OSError, ValueError):
                    pass
            threading.Thread(target=feed, daemon=True).start()
        elif self.sink is not None:
            self.buf = QBuffer()
            self.buf.setData(QByteArray(data))
            self.buf.open(QIODevice.OpenModeFlag.ReadOnly)
            self.sink.start(self.buf)

    def check(self, t: float) -> bool:
        """Si el reproductor murió nada más empezar con error, pasa al siguiente. True si cambió de reproductor."""
        p = self.proc
        if p is not None and p.poll() not in (None, 0) and time.monotonic() - self.started < 3.0:
            self.proc = None
            _LIVE.discard(p)
            _log(f"el reproductor terminó con código {p.returncode}")
            self.fails += 1
            if self.fails >= 2:  # un fallo suelto (dispositivo ocupado un instante) no descarta el reproductor
                self.idx += 1
                self.fails = 0
            self.play(t)
            return True
        return False

    def stop(self):
        if self.proc is not None:
            try:
                self.proc.kill()
                self.proc.wait(timeout=1)
            except Exception:
                pass
            _LIVE.discard(self.proc)
            self.proc = None
        if self.sink is not None:
            try:
                self.sink.stop()
            except Exception:
                pass
        self.buf = None


class Editor(QWidget):
    back = Signal()
    theme_requested = Signal()
    export_requested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.doc: Document | None = None
        self.paths: dict[str, str] = {}
        self.provider: FrameProvider | None = None
        self.t = 0.0
        self.sel: str | None = None
        self.playing = False
        self._play_t0 = 0.0
        self._play_wall = 0.0
        self.assets = AssetCache(self)
        self.audio = AudioPlayer()
        self._rendering = False
        self._pending = False

        root = QVBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)
        root.addWidget(self._topbar())

        # --- zona central
        self.media_list = MediaList()
        self.media_list.itemDoubleClicked.connect(lambda it: self.add_media_clip(it.data(Qt.ItemDataRole.UserRole)))
        self.media_list.remove_requested.connect(self.remove_media)
        self.media_list.customContextMenuRequested.connect(self._media_menu)
        left = QTabWidget()
        mw = QWidget()
        ml = QVBoxLayout(mw)
        ml.setContentsMargins(8, 8, 8, 8)
        imp = QPushButton("＋ Importar medios")
        imp.setObjectName("accent")
        imp.clicked.connect(self.import_dialog)
        ml.addWidget(imp)
        hint = QLabel("Doble clic o arrastra a la línea de tiempo · Supr para quitar")
        hint.setWordWrap(True)
        hint.setStyleSheet("color:#8b8b97;font-size:11px;")
        ml.addWidget(hint)
        ml.addWidget(self.media_list, 1)
        left.addTab(mw, "Medios")
        tw = QWidget()
        tl = QVBoxLayout(tw)
        tl.setContentsMargins(8, 8, 8, 8)
        for tpl in TEXT_TEMPLATES:
            b = QPushButton(f"{tpl[0]}  —  {tpl[1]}")
            b.clicked.connect(lambda _=False, t=tpl: self.add_text(t))
            tl.addWidget(b)
        tl.addStretch(1)
        left.addTab(tw, "Texto")
        self.subpanel = SubtitlesPanel(self)
        left.addTab(self.subpanel, "Subtítulos")
        self.fxlib = FxLibrary(self)
        left.addTab(self.fxlib, "Biblioteca")
        left.setMinimumWidth(270)
        left.setMaximumWidth(400)

        self.preview = PreviewView(self)
        self.preview.select_clip.connect(self.select)
        centre = QWidget()
        cl = QVBoxLayout(centre)
        cl.setContentsMargins(0, 0, 0, 0)
        cl.setSpacing(0)
        cl.addWidget(self.preview, 1)
        cl.addWidget(self._transport())

        self.inspector = Inspector(self)
        self.inspector.setMinimumWidth(310)
        self.inspector.setMaximumWidth(400)

        top = QSplitter(Qt.Orientation.Horizontal)
        top.addWidget(left)
        top.addWidget(centre)
        top.addWidget(self.inspector)
        top.setStretchFactor(1, 1)
        top.setSizes([320, 660, 340])

        self.timeline = Timeline(self)
        self.timeline.canvas.seek.connect(self.set_time)
        self.timeline.canvas.select.connect(self.select)
        self.assets.updated.connect(self.timeline.canvas.update)
        self.assets.updated.connect(self._media_icons)
        bottom = QWidget()
        bl = QVBoxLayout(bottom)
        bl.setContentsMargins(0, 0, 0, 0)
        bl.setSpacing(0)
        bl.addWidget(self._tl_toolbar())
        bl.addWidget(self.timeline, 1)

        vs = QSplitter(Qt.Orientation.Vertical)
        vs.addWidget(top)
        vs.addWidget(bottom)
        vs.setStretchFactor(0, 3)
        vs.setStretchFactor(1, 2)
        vs.setSizes([520, 280])
        root.addWidget(vs, 1)

        self.timer = QTimer(self)
        self.timer.setInterval(15)
        self.timer.timeout.connect(self._tick)
        self._shortcuts()
        self.setAcceptDrops(True)

    # ------------------------------------------------------------- piezas UI
    def _topbar(self) -> QWidget:
        w = QWidget()
        w.setObjectName("panel")
        l = QHBoxLayout(w)
        l.setContentsMargins(10, 6, 10, 6)
        b = QToolButton(); b.setText("‹ Proyectos"); b.clicked.connect(self.back.emit)
        l.addWidget(b)
        self.name_edit = QLineEdit()
        self.name_edit.setFixedWidth(240)
        self.name_edit.editingFinished.connect(self._rename)
        l.addWidget(self.name_edit)
        self.undo_b = QToolButton(); self.undo_b.setText("↶"); self.undo_b.setToolTip("Deshacer (Ctrl+Z)")
        self.redo_b = QToolButton(); self.redo_b.setText("↷"); self.redo_b.setToolTip("Rehacer (Ctrl+Shift+Z)")
        self.undo_b.clicked.connect(lambda: self.doc.undo())
        self.redo_b.clicked.connect(lambda: self.doc.redo())
        l.addWidget(self.undo_b); l.addWidget(self.redo_b)
        self.hist_b = QToolButton(); self.hist_b.setText("🕘"); self.hist_b.setToolTip("Historial de acciones")
        self.hist_b.clicked.connect(self.show_history)
        l.addWidget(self.hist_b)
        l.addStretch(1)
        pb = QToolButton(); pb.setText("🎨"); pb.setToolTip("Personalizar los colores de la app")
        pb.clicked.connect(self.theme_requested.emit)
        l.addWidget(pb)
        self.ratio = QComboBox()
        for r in RATIOS:
            self.ratio.addItem(r, r)
        self.ratio.activated.connect(self._ratio)
        l.addWidget(QLabel("Formato"))
        l.addWidget(self.ratio)
        ex = QPushButton("Exportar")
        ex.setObjectName("accent")
        ex.clicked.connect(self.export_requested.emit)
        l.addWidget(ex)
        return w

    def _transport(self) -> QWidget:
        w = QWidget()
        w.setObjectName("panel")
        l = QHBoxLayout(w)
        l.setContentsMargins(10, 5, 10, 5)
        self.time_lbl = QLabel("00:00.0 / 00:00.0")
        self.time_lbl.setStyleSheet("font-family:monospace;")
        l.addWidget(self.time_lbl)
        l.addStretch(1)
        self.audio_lbl = QLabel("")
        self.audio_lbl.setStyleSheet("color:#8b8b97;font-size:11px;")
        l.addWidget(self.audio_lbl)
        self.perf_lbl = QLabel("")
        self.perf_lbl.setStyleSheet("color:#8b8b97;font-size:11px;")
        self.perf_lbl.setToolTip("Resolución de la vista previa durante la reproducción (se ajusta sola a la velocidad de tu equipo)")
        l.addWidget(self.perf_lbl)
        for txt, tip, fn in (("⏮", "Inicio", lambda: self.set_time(0)),
                             ("◀", "Fotograma anterior", lambda: self.step(-1)),
                             ("▶", "Reproducir / pausa (Espacio)", self.toggle_play),
                             ("▶|", "Fotograma siguiente", lambda: self.step(1))):
            b = QToolButton(); b.setText(txt); b.setToolTip(tip); b.clicked.connect(fn)
            b.setStyleSheet("font-size:16px;padding:4px 10px;")
            if txt == "▶":
                self.play_b = b
            l.addWidget(b)
        l.addStretch(1)
        return w

    def _tl_toolbar(self) -> QWidget:
        w = QWidget()
        w.setObjectName("panel")
        l = QHBoxLayout(w)
        l.setContentsMargins(10, 4, 10, 4)
        for txt, tip, fn in (("✂ Dividir", "Dividir en el cabezal (S)", lambda: self.split_selected()),
                             ("⧉ Duplicar", "Duplicar clip", lambda: self.duplicate_selected()),
                             ("❄ Congelar", "Congelar el fotograma del cabezal 2 segundos", lambda: self.freeze_frame()),
                             ("⏺ Grabar voz", "Grabar tu voz con el micrófono sobre el video (pulsa otra vez para terminar)", lambda: self.toggle_voiceover()),
                             ("🗣 Locución", "Generar una voz a partir de texto", lambda: self.text_to_speech()),
                             ("🎙 Limpiar voz", "Quitar el ruido de fondo del clip (red neuronal RNNoise)", lambda: self.clean_voice()),
                             ("🗑 Eliminar", "Eliminar clip (Supr)", lambda: self.delete_selected())):
            b = QToolButton(); b.setText(txt); b.setToolTip(tip); b.clicked.connect(fn)
            l.addWidget(b)
        l.addStretch(1)
        l.addWidget(QLabel("Zoom"))
        mi = QToolButton(); mi.setText("−"); mi.clicked.connect(lambda: self.timeline.zoom(1 / 1.3))
        pl = QToolButton(); pl.setText("＋"); pl.clicked.connect(lambda: self.timeline.zoom(1.3))
        l.addWidget(mi); l.addWidget(pl)
        return w

    def _shortcuts(self):
        def sc(keys, fn):
            for k in keys if isinstance(keys, list) else [keys]:
                QShortcut(QKeySequence(k), self, activated=fn)
        sc("Space", self.toggle_play)
        sc("S", lambda: self.split_selected())
        sc(["Delete", "Backspace"], lambda: self.delete_selected())
        sc("Ctrl+Z", lambda: self.doc.undo())
        sc(["Ctrl+Shift+Z", "Ctrl+Y"], lambda: self.doc.redo())
        sc("Left", lambda: self.step(-1))
        sc("Right", lambda: self.step(1))
        sc("Home", lambda: self.set_time(0))

    # --------------------------------------------------------------- carga
    def open_doc(self, doc: Document):
        self.stop()
        if self.provider:
            self.provider.close()
        self.doc = doc
        self.t = 0.0
        self.sel = None
        self.paths = storage.media_paths(doc)
        self._refresh_audio_flags(doc)
        self.provider = FrameProvider(self.paths, doc.data["media"], doc.data["fps"])
        self.assets.attach(doc, self.paths)
        doc.on_change(self._on_change)
        self.subpanel.opts = {}
        self.subpanel.load_from_doc()
        self.name_edit.setText(doc.data["name"])
        self.ratio.setCurrentIndex(max(0, self.ratio.findData(doc.data["ratio"])))
        self.inspector.built_for = "x"
        self.timeline.canvas.off = 0
        self._fill_media()
        self._on_change()

    def _refresh_audio_flags(self, doc: Document):
        """Los proyectos guardados pueden traer mal el dato «tiene audio» (versiones anteriores): se vuelve a leer del archivo."""
        from ..media import probe
        for mid, m in doc.data["media"].items():
            p = self.paths.get(mid)
            if not p or m.get("kind") not in ("video", "audio"):
                continue
            try:
                has = bool(probe(p).get("hasAudio", True))
            except Exception:
                continue
            if m.get("hasAudio") != has:
                m["hasAudio"] = has
        self.audio.mix_key = None

    def close_doc(self):
        self.stop()
        try:
            self.preview.worker.cancel()
        except Exception:
            pass
        if self.provider:
            self.provider.close()
            self.provider = None

    def _fill_media(self):
        self.media_list.clear()
        for mid, m in self.doc.data["media"].items():
            if m.get("removed") and not self.doc.media_uses(mid):
                continue
            dur = "" if m["kind"] == "image" else f"\n{fmt_time(m['duration'])}"
            it = QListWidgetItem(m["name"][:14] + dur)
            it.setData(Qt.ItemDataRole.UserRole, mid)
            it.setToolTip(f"{m['name']}  ·  {fmt_time(m['duration'])}" if m["kind"] != "image" else m["name"])
            if m["kind"] == "audio":
                it.setText("♪ " + it.text())
            self.media_list.addItem(it)
        self._media_icons()

    def _sync_media(self):
        """Tras deshacer/rehacer puede volver a hacer falta mostrar (u ocultar) un medio quitado."""
        d = self.doc.data["media"]
        if not any(m.get("removed") for m in d.values()) and self.media_list.count() == len(d):
            return
        want = [mid for mid, m in d.items() if not m.get("removed") or self.doc.media_uses(mid)]
        have = [self.media_list.item(i).data(Qt.ItemDataRole.UserRole) for i in range(self.media_list.count())]
        if want != have:
            self._fill_media()

    def _media_icons(self):
        """Pone las miniaturas que ya están calculadas (se calculan en segundo plano)."""
        if not self.doc:
            return
        for i in range(self.media_list.count()):
            it = self.media_list.item(i)
            if not it.icon().isNull():
                continue
            mid = it.data(Qt.ItemDataRole.UserRole)
            m = self.doc.data["media"].get(mid)
            if m and m["kind"] != "audio":
                pm = self.assets.poster(mid, 56)
                if pm:
                    it.setIcon(QIcon(pm))

    def _media_menu(self, pos):
        it = self.media_list.itemAt(pos)
        if it is None:
            return
        mid = it.data(Qt.ItemDataRole.UserRole)
        m = QMenu(self)
        a_add = m.addAction("Añadir en el cabezal")
        a_end = m.addAction("Añadir al final")
        m.addSeparator()
        a_del = m.addAction("Quitar del proyecto")
        act = m.exec(self.media_list.viewport().mapToGlobal(pos))
        if act is a_add:
            self.add_media_clip(mid)
        elif act is a_end:
            self.add_media_clip(mid, self.doc.duration)
        elif act is a_del:
            self.remove_media(mid)

    def remove_media(self, mid: str):
        m = self.doc.data["media"].get(mid)
        if not m:
            return
        n = self.doc.media_uses(mid)
        if n:
            r = QMessageBox.question(self, "Quitar medio",
                                     f"«{m['name']}» se usa en {n} clip{'s' if n != 1 else ''} de la línea de tiempo.\n"
                                     "Se quitarán también (puedes deshacerlo con Ctrl+Z).")
            if r != QMessageBox.StandardButton.Yes:
                return
        self.doc.remove_media(mid)
        self._fill_media()

    # ------------------------------------------------------------- estado
    def selected_clip(self):
        return self.doc.clip(self.sel) if self.doc and self.sel else None

    def select(self, cid: str):
        self.sel = cid or None
        self._on_change(skip_preview=False)

    def _on_change(self, skip_preview=False):
        if self.doc is None:
            return
        if self.sel and not self.doc.clip(self.sel):
            self.sel = None
        self.t = min(self.t, max(self.doc.duration, 0.0))
        self._sync_media()
        self.undo_b.setEnabled(bool(self.doc.past))
        self.redo_b.setEnabled(bool(self.doc.future))
        r = self.doc.data["ratio"]
        if self.ratio.currentData() != r:
            self.ratio.setCurrentIndex(max(0, self.ratio.findData(r)))
        self.preview.invalidate()
        self.inspector.refresh()
        self.fxlib.refresh()
        self.timeline.canvas.update()
        self.timeline.sync_bar()
        self.timeline.sync_vbar()
        self._update_time()
        if not self.playing:
            self.render_now()

    def _update_time(self):
        self.time_lbl.setText(f"{fmt_time(self.t)} / {fmt_time(self.doc.duration)}")

    def render_now(self):
        if self.doc is None or self.provider is None:
            return
        self.preview.refresh()

    def _rename(self):
        n = self.name_edit.text().strip() or "Proyecto sin título"
        self.doc.mutate(lambda d: d.__setitem__("name", n))

    def _ratio(self, _i):
        r = self.ratio.currentData()
        self.doc.mutate(lambda d: d.__setitem__("ratio", r))

    # ------------------------------------------------------------- tiempo
    def set_time(self, t: float):
        self.t = max(0.0, min(t, max(self.doc.duration, 0.0)))
        if self.playing:
            self._play_t0, self._play_wall = self.t, time.monotonic()
            self.audio.play(self.t)
        self.inspector.refresh()
        self._update_time()
        self.timeline.canvas.update()
        if not self.playing:
            self.render_now()

    def step(self, n: int):
        self.set_time(self.t + n / self.doc.data["fps"])

    def toggle_play(self):
        if self.playing:
            self.stop()
        else:
            self.play()

    def play(self):
        if self.doc.duration <= 0:
            return
        if self.t >= self.doc.duration - 0.05:
            self.t = 0.0
        QApplication_setOverride()
        try:
            self.audio.prepare(self.doc, self.paths)
        finally:
            QApplication_restore()
        if self.audio.pcm and self.audio.backend == "ninguno" and not getattr(self, "_warned_audio", False):
            self._warned_audio = True
            from PySide6.QtGui import QGuiApplication
            if QGuiApplication.platformName() != "offscreen":
                QMessageBox.information(self, "Haze Studio", "No se encontró una salida de audio (pw-cat, paplay o aplay).\n"
                                        "La vista previa se verá sin sonido, pero el video exportado sí lleva audio.")
        self.playing = True
        self._show_audio_state()
        self.play_b.setText("⏸")
        self._play_t0, self._play_wall = self.t, time.monotonic()
        self.audio.play(self.t, fresh=True)
        self.timer.start()

    def _show_audio_state(self):
        a = self.audio
        if not a.pcm:
            self.audio_lbl.setText("")
        elif a.backend == "ninguno":
            self.audio_lbl.setText("🔇 sin salida de audio")
        else:
            secs = len(a.pcm) / (audio.SR * 4)
            self.audio_lbl.setText(f"🔊 {a.backend} · {secs:.1f} s")

    def stop(self):
        was = self.playing
        self.playing = False
        self.timer.stop()
        self.audio.stop()
        if hasattr(self, "play_b"):
            self.play_b.setText("▶")
        if hasattr(self, "perf_lbl"):
            self.perf_lbl.setText("")
        if was and self.doc:
            self.preview.worker.cancel()
            self.render_now()

    def _tick(self):
        """Bucle de reproducción: el tiempo sale del reloj (el audio manda); el render va en otro hilo y se saltan
        fotogramas si hace falta, así la interfaz no se atasca."""
        if self.audio.check(self.t):
            self._show_audio_state()
        now = time.monotonic()
        t = self._play_t0 + (now - self._play_wall)
        if t >= self.doc.duration:
            self.t = self.doc.duration
            self.stop()
            self._update_time()
            self.timeline.canvas.update()
            return
        self.t = t
        pv = self.preview
        if pv.worker.idle():
            pv.refresh(t)
        self._ticks = getattr(self, "_ticks", 0) + 1
        self._update_time()
        if self._ticks % 2 == 0:
            self.timeline.canvas.ensure_visible(t)
            self.timeline.canvas.update()
        if self._ticks % 12 == 0:
            self.inspector.refresh()
        if now - getattr(self, "_adapt_t", 0.0) > 0.7:
            self._adapt_t = now
            pv.adapt(self.doc.data["fps"])
            e = pv.worker.ema
            if e > 0:
                fps = min(self.doc.data["fps"], 1.0 / e)
                self.perf_lbl.setText(f"· {pv.W}×{pv.H} · {fps:.0f} fps")

    # ---------------------------------------------------------- operaciones
    def import_dialog(self):
        exts = "Medios (*.mp4 *.m4v *.mov *.webm *.mkv *.avi *.3gp *.mp3 *.wav *.m4a *.aac *.ogg *.flac *.opus " \
               "*.jpg *.jpeg *.png *.webp *.bmp *.gif);;Todos los archivos (*)"
        files, _ = QFileDialog.getOpenFileNames(self, "Importar medios", str(Path.home()), exts)
        self.import_files(files)

    def import_files(self, files: list[str]) -> list[str]:
        ids = []
        QApplication_setOverride()
        try:
            return self._import_files(files, ids)
        finally:
            QApplication_restore()

    def _import_files(self, files: list[str], ids: list[str]) -> list[str]:
        for f in files:
            QApplication.processEvents()
            if not kind_of(f):
                QMessageBox.warning(self, "Haze Studio", f"Formato no compatible:\n{Path(f).name}")
                continue
            try:
                item = storage.import_media(self.doc, f)
            except Exception as e:  # noqa: BLE001
                QMessageBox.warning(self, "Haze Studio", f"No se pudo importar {Path(f).name}:\n{e}")
                continue
            self.paths = storage.media_paths(self.doc)
            self.provider.paths = self.paths
            self.assets.paths = self.paths
            ids.append(item["id"])
        self._fill_media()
        return ids

    def add_media_clip(self, mid: str, start: float | None = None, track_id: str | None = None):
        m = self.doc.data["media"].get(mid)
        if not m:
            return
        cid = self.doc.insert_clip(media_clip(m, self.t if start is None else start), track_id)
        self.select(cid)

    def add_text(self, tpl):
        cid = self.doc.insert_clip(text_clip(tpl, self.t))
        self.select(cid)

    def split_selected(self):
        c = self.selected_clip()
        if c:
            self.doc.split_clip(c["id"], self.t)

    def delete_selected(self):
        if self.sel:
            self.doc.delete_clip(self.sel)

    def show_history(self):
        from .history_dialog import HistoryDialog
        if getattr(self, "_hist", None) is None:
            self._hist = HistoryDialog(self.doc, self)
            self.doc.on_change(lambda: self._hist.isVisible() and self._hist.refresh())
        self._hist.refresh()
        self._hist.show(); self._hist.raise_()

    def freeze_frame(self, dur: float = 2.0):
        """Congela el fotograma del cabezal: corta el clip, empuja lo que sigue y mete la imagen."""
        import tempfile
        from PIL import Image
        from ..model import clip_end, media_clip, project_size
        from ..render import render_frame
        if not self.doc or not self.provider:
            return
        t = self.t
        hit = None
        for tr in self.doc.data["tracks"]:
            for c in tr["clips"]:
                if c["type"] == "video" and c["start"] + 0.05 < t < clip_end(c) - 0.05:
                    hit = c
        if not hit:
            QMessageBox.information(self, "Haze Studio", "Pon el cabezal sobre un clip de video.")
            return
        W, H = project_size(self.doc.data)
        arr = render_frame(self.doc.data, t, W, H, self.provider)
        png = Path(tempfile.mkdtemp()) / f"Fotograma congelado {t:.1f}s.png"
        Image.fromarray(arr[..., :3]).save(png)
        item = storage.import_media(self.doc, str(png))
        self.paths[item["id"]] = str(storage.media_paths(self.doc)[item["id"]])
        self.doc.split_clip(hit["id"], t)

        def shift(d):
            for tr in d["tracks"]:
                if tr.get("locked"):
                    continue
                for c in tr["clips"]:
                    if c["start"] >= t - 1e-6:
                        c["start"] += dur

        self.doc.mutate(shift)
        still = media_clip(item, t)
        still["duration"] = dur
        self.select(self.doc.insert_clip(still))

    def toggle_voiceover(self):
        """Graba la voz del micrófono mientras el video avanza; al parar se añade como audio."""
        from PySide6.QtCore import QBuffer, QIODevice
        from PySide6.QtMultimedia import QAudioFormat, QAudioSource, QMediaDevices
        if getattr(self, "_rec", None):
            src, buf, t0 = self._rec
            self._rec = None
            src.stop()
            if self.playing:
                self.stop()
            data = bytes(buf.data())
            buf.close()
            if len(data) < 9600:
                return
            import tempfile
            import wave
            out = Path(tempfile.mkdtemp()) / "Locución.wav"
            with wave.open(str(out), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(48000)
                w.writeframes(data)
            from ..model import media_clip
            item = storage.import_media(self.doc, str(out))
            self.paths[item["id"]] = str(storage.media_paths(self.doc)[item["id"]])
            self.select(self.doc.insert_clip(media_clip(item, t0)))
            self.set_time(t0)
            return
        dev = QMediaDevices.defaultAudioInput()
        if dev.isNull():
            QMessageBox.information(self, "Haze Studio", "No se encontró ningún micrófono.")
            return
        fmt = QAudioFormat()
        fmt.setSampleRate(48000)
        fmt.setChannelCount(1)
        fmt.setSampleFormat(QAudioFormat.SampleFormat.Int16)
        if not dev.isFormatSupported(fmt):
            fmt = dev.preferredFormat()
            fmt.setSampleFormat(QAudioFormat.SampleFormat.Int16)
            fmt.setChannelCount(1)
        if fmt.sampleRate() != 48000:
            QMessageBox.information(self, "Haze Studio", f"Tu micrófono usa {fmt.sampleRate()} Hz; se necesita 48 kHz.")
            return
        buf = QBuffer()
        buf.open(QIODevice.OpenModeFlag.WriteOnly)
        src = QAudioSource(dev, fmt)
        src.start(buf)
        self._rec = (src, buf, self.t)
        if self.doc.duration > 0:
            self.play()

    def text_to_speech(self):
        """Genera una locución con la voz del sistema y la pone como audio en el cabezal."""
        from PySide6.QtWidgets import QDialog, QDialogButtonBox, QPlainTextEdit, QSlider
        from .. import tts
        if not self.doc:
            return
        dlg = QDialog(self)
        dlg.setWindowTitle("Texto a voz")
        dlg.setMinimumWidth(420)
        lay = QVBoxLayout(dlg)
        txt = QPlainTextEdit()
        txt.setPlaceholderText("Escribe lo que quieres que se diga…")
        txt.setFixedHeight(110)
        lay.addWidget(txt)
        lang = QComboBox()
        for k, l in tts.LANGS:
            lang.addItem(l, k)
        lay.addWidget(lang)
        rate = QSlider(Qt.Orientation.Horizontal)
        rate.setRange(50, 200)
        rate.setValue(100)
        lay.addWidget(QLabel("Velocidad"))
        lay.addWidget(rate)
        if not tts.available():
            lay.addWidget(QLabel("Falta el motor de voz: instala espeak-ng (sudo dnf install espeak-ng)."))
        bb = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        bb.accepted.connect(dlg.accept)
        bb.rejected.connect(dlg.reject)
        lay.addWidget(bb)
        if not dlg.exec() or not txt.toPlainText().strip():
            return
        import tempfile
        from ..model import media_clip
        out = Path(tempfile.mkdtemp()) / "locucion.wav"
        QApplication_setOverride()
        try:
            tts.synth(txt.toPlainText().strip(), lang.currentData(), rate.value() / 100, str(out))
            item = storage.import_media(self.doc, str(out))
            self.paths[item["id"]] = str(storage.media_paths(self.doc)[item["id"]])
            self.select(self.doc.insert_clip(media_clip(item, self.t)))
        except Exception as e:  # noqa: BLE001
            QMessageBox.warning(self, "Haze Studio", "No se pudo generar la voz:\n" + str(e))
        finally:
            QApplication_restore()

    def clean_voice(self):
        """Quita el ruido de fondo del audio del clip y lo deja en una pista de audio nueva."""
        c = self.selected_clip()
        if not c or c["type"] not in ("video", "audio"):
            QMessageBox.information(self, "Haze Studio", "Selecciona un clip de video o audio.")
            return
        if getattr(self, "_cleaning", None):
            return
        import tempfile
        from PySide6.QtCore import QThread, Signal
        from ..audio import clean_voice_file
        src = self.paths[c["mediaId"]]
        tmp = Path(tempfile.mkdtemp()) / "voz.wav"

        class W(QThread):
            done = Signal(str)

            def run(w):
                try:
                    clean_voice_file(src, str(tmp))
                    w.done.emit("")
                except Exception as e:  # noqa: BLE001
                    w.done.emit(str(e) or "error")

        def finished(err):
            self._cleaning = None
            QApplication_restore()
            if err:
                QMessageBox.warning(self, "Haze Studio", "No se pudo limpiar la voz:\n" + err)
                return
            from ..util import uid
            item = storage.import_media(self.doc, str(tmp))
            n = copy.deepcopy(c)
            n.update(id=uid("clip"), type="audio", mediaId=item["id"], name=f"{c.get('name', 'Audio')} (voz limpia)", transitionIn=None)
            self.doc.patch_group(c["id"], "audio", {"volume": 0.0})
            self.paths[item["id"]] = str(storage.media_paths(self.doc)[item["id"]])
            self.select(self.doc.insert_clip(n))

        QApplication_setOverride()
        self._cleaning = W()
        self._cleaning.done.connect(finished)
        self._cleaning.start()

    def duplicate_selected(self):
        c = self.selected_clip()
        if not c:
            return
        from ..util import uid
        n = copy.deepcopy(c)
        n["id"] = uid("clip")
        n["start"] = clip_end(c)
        self.select(self.doc.insert_clip(n))

    # --------------------------------------------------- soltar archivos
    def dragEnterEvent(self, e):
        if e.mimeData().hasUrls():
            e.acceptProposedAction()

    def dropEvent(self, e):
        files = [u.toLocalFile() for u in e.mimeData().urls() if u.isLocalFile()]
        ids = self.import_files(files)
        t = self.t
        for mid in ids:
            self.add_media_clip(mid, t)
            t += self.doc.data["media"][mid]["duration"] if self.doc.data["media"][mid]["kind"] != "image" else 5.0


def QApplication_setOverride():
    from PySide6.QtGui import QGuiApplication
    QGuiApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)


def QApplication_restore():
    from PySide6.QtGui import QGuiApplication
    QGuiApplication.restoreOverrideCursor()
