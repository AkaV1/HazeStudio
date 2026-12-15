"""Pestaña «Subtítulos»: estilos virales, resaltado de palabra y personalización."""
from __future__ import annotations

from PySide6.QtCore import QThread, Signal
from PySide6.QtWidgets import (QCheckBox, QComboBox, QHBoxLayout, QLabel, QPlainTextEdit, QPushButton, QScrollArea,
                               QVBoxLayout, QWidget)

from .. import asr
from ..model import project_size
from ..render import font_families
from ..subtitles import HL_MODES, POSITIONS, SUB_STYLES, get_style, words_from_text
from .widgets import ColorButton, PropSlider, section_label


class _Worker(QThread):
    done = Signal(object, str)
    status = Signal(str)

    def __init__(self, fn):
        super().__init__()
        self.fn = fn

    def run(self):
        try:
            self.done.emit(self.fn(self.status.emit), "")
        except Exception as e:  # noqa: BLE001
            self.done.emit(None, str(e) or e.__class__.__name__)


def _row(label: str, *widgets) -> QWidget:
    w = QWidget()
    h = QHBoxLayout(w)
    h.setContentsMargins(0, 0, 0, 0)
    lb = QLabel(label)
    lb.setMinimumWidth(78)
    h.addWidget(lb)
    for x in widgets:
        h.addWidget(x)
    h.addStretch(1)
    return w


class SubtitlesPanel(QWidget):
    def __init__(self, editor, parent=None):
        super().__init__(parent)
        self.ed = editor
        self.opts: dict = {}
        self.style_id = "beast"
        self._busy = None
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        sc = QScrollArea()
        sc.setWidgetResizable(True)
        sc.setFrameShape(QScrollArea.Shape.NoFrame)
        outer.addWidget(sc)
        body = QWidget()
        sc.setWidget(body)
        lay = QVBoxLayout(body)
        lay.setContentsMargins(8, 8, 8, 12)
        lay.setSpacing(7)

        lay.addWidget(section_label("Estilo"))
        self.style_cb = QComboBox()
        for s in SUB_STYLES:
            self.style_cb.addItem(s["label"], s["id"])
        self.style_cb.currentIndexChanged.connect(self._style_changed)
        lay.addWidget(self.style_cb)

        lay.addWidget(section_label("Resaltar la palabra que se dice"))
        self.hl_mode = QComboBox()
        for k, l in HL_MODES:
            self.hl_mode.addItem(l, k)
        self.hl_mode.currentIndexChanged.connect(lambda: self._set(hlMode=self.hl_mode.currentData()))
        self.hl_col = ColorButton("#ffffff")
        self.hl_col.changed.connect(lambda c: self._set(hlColor=c))
        self.hl_dim = QCheckBox("Atenuar el resto")
        self.hl_dim.toggled.connect(lambda v: self._set(hlDim=v))
        lay.addWidget(_row("Modo", self.hl_mode, self.hl_col))
        lay.addWidget(self.hl_dim)

        lay.addWidget(section_label("Personalizar"))
        self.pos = QComboBox()
        for k, l in POSITIONS:
            self.pos.addItem(l, k)
        self.pos.currentIndexChanged.connect(lambda: self._set(pos=self.pos.currentData()))
        lay.addWidget(_row("Posición", self.pos))
        self.sl = {}
        for key, label, lo, hi, unit in [("size", "Tamaño", 50, 150, "%"), ("perLine", "Palabras", 1, 6, ""),
                                         ("yOff", "Altura", -300, 300, ""), ("strokeW", "Borde", 0, 30, ""),
                                         ("letterSpacing", "Espaciado", -5, 30, "")]:
            s = PropSlider(label, lo, hi, 1, unit)
            s.changed.connect(lambda v, k=key: self._set(**{k: int(v)}))
            self.sl[key] = s
            lay.addWidget(s)
        self.font = QComboBox()
        self.font.addItem("La del estilo", "")
        for f in font_families():
            self.font.addItem(f, f)
        self.font.currentIndexChanged.connect(lambda: self._set(font=self.font.currentData() or None))
        lay.addWidget(_row("Fuente", self.font))
        self.c_text, self.c_stroke, self.c_shadow, self.c_bg = (ColorButton() for _ in range(4))
        self.c_text.changed.connect(lambda c: self._set(color=c))
        self.c_stroke.changed.connect(lambda c: self._set(strokeColor=c))
        self.c_bg.changed.connect(lambda c: self._set(bgColor=c, bg=True))
        lay.addWidget(_row("Texto", self.c_text))
        lay.addWidget(_row("Borde", self.c_stroke))
        lay.addWidget(_row("Fondo", self.c_bg))
        self.chk = {}
        for key, label in [("upper", "MAYÚSCULAS"), ("bold", "Negrita"), ("italic", "Cursiva"), ("shadow", "Sombra"), ("bg", "Caja de fondo")]:
            cb = QCheckBox(label)
            cb.toggled.connect(lambda v, k=key: self._set(**{k: v}))
            self.chk[key] = cb
            lay.addWidget(cb)
        rs = QPushButton("Restablecer el estilo")
        rs.clicked.connect(self._reset)
        lay.addWidget(rs)

        lay.addWidget(section_label("Texto"))
        self.src = QComboBox()
        self.src.addItem("Automático (voz → texto)", "auto")
        self.src.addItem("Escribir texto", "text")
        lay.addWidget(self.src)
        self.lang = QComboBox()
        for k, l in asr.LANGS:
            self.lang.addItem(l, k)
        self.model = QComboBox()
        for k, l in asr.MODELS:
            self.model.addItem(l, k)
        self.model.setCurrentIndex(1)
        lay.addWidget(_row("Idioma", self.lang))
        lay.addWidget(_row("Modelo", self.model))
        self.text = QPlainTextEdit()
        self.text.setPlaceholderText("Pega aquí lo que se dice (modo «Escribir texto»). Se reparte en el tiempo del clip seleccionado o de todo el proyecto.")
        self.text.setFixedHeight(90)
        lay.addWidget(self.text)
        self.go = QPushButton("Generar subtítulos")
        self.go.setObjectName("accent")
        self.go.clicked.connect(self.generate)
        lay.addWidget(self.go)
        self.msg = QLabel("")
        self.msg.setWordWrap(True)
        self.msg.setStyleSheet("color:#8b8b97;font-size:11px;")
        lay.addWidget(self.msg)
        rm = QPushButton("Quitar subtítulos")
        rm.clicked.connect(lambda: self.ed.doc.remove_subtitles() if self.ed.doc else None)
        lay.addWidget(rm)
        lay.addStretch(1)
        self._sync()

    # ----------------------------------------------------------- estado
    def _sync(self):
        """Pone los controles con los valores efectivos del estilo + personalización."""
        st = get_style(self.style_id)
        o = self.opts
        ctrls = [self.hl_mode, self.hl_col, self.hl_dim, self.pos, self.font, self.c_text, self.c_stroke, self.c_bg,
                 *self.chk.values(), *self.sl.values()]
        for w in ctrls:
            w.blockSignals(True)
        hm, hc = st["hl"]
        self.hl_mode.setCurrentIndex(max(0, self.hl_mode.findData(o.get("hlMode", hm))))
        self.hl_col.set_color(o.get("hlColor", hc))
        self.hl_dim.setChecked(bool(o.get("hlDim")))
        self.pos.setCurrentIndex(max(0, self.pos.findData(o.get("pos", "bottom"))))
        self.font.setCurrentIndex(max(0, self.font.findData(o.get("font") or "")))
        self.c_text.set_color(o.get("color", st["colors"][0]))
        self.c_stroke.set_color(o.get("strokeColor", st["style"].get("strokeColor", "#000000")))
        self.c_bg.set_color(o.get("bgColor", st["style"].get("bgColor", "#000000")))
        self.chk["upper"].setChecked(o.get("upper", st["upper"]))
        self.chk["bold"].setChecked(o.get("bold", st["style"].get("bold", True)))
        self.chk["italic"].setChecked(bool(o.get("italic")))
        self.chk["shadow"].setChecked(o.get("shadow", st["style"].get("shadow", False)))
        self.chk["bg"].setChecked(o.get("bg", st["style"].get("bgEnabled", False)))
        self.sl["size"].set_value(o.get("size", 100))
        self.sl["perLine"].set_value(o.get("perLine", st["words"]))
        self.sl["yOff"].set_value(o.get("yOff", 0))
        self.sl["strokeW"].set_value(o.get("strokeW", st["style"].get("strokeWidth", 0)))
        self.sl["letterSpacing"].set_value(o.get("letterSpacing", st["style"].get("letterSpacing", 0)))
        for w in ctrls:
            w.blockSignals(False)

    def load_from_doc(self):
        t = self.ed.doc.subtitle_track() if self.ed.doc else None
        if t:
            self.style_id = t["subs"]["styleId"]
            self.opts = dict(t["subs"]["opts"])
            self.style_cb.blockSignals(True)
            self.style_cb.setCurrentIndex(max(0, self.style_cb.findData(self.style_id)))
            self.style_cb.blockSignals(False)
            self._sync()

    def _style_changed(self):
        self.style_id = self.style_cb.currentData()
        self.opts = {k: v for k, v in self.opts.items() if k == "font"}
        self._sync()
        if self.ed.doc and self.ed.doc.subtitle_track():
            self.ed.doc.restyle_subtitles(self.style_id, reset=True)

    def _set(self, **kw):
        for k, v in kw.items():
            if v is None:
                self.opts.pop(k, None)
            else:
                self.opts[k] = v
        if self.ed.doc and self.ed.doc.subtitle_track():
            self.ed.doc.restyle_subtitles(self.style_id, kw)

    def _reset(self):
        self.opts = {}
        self._sync()
        if self.ed.doc and self.ed.doc.subtitle_track():
            self.ed.doc.restyle_subtitles(self.style_id, reset=True)

    # --------------------------------------------------------- generar
    def _targets(self):
        ed = self.ed
        sel = ed.selected_clip()
        if sel and sel.get("mediaId"):
            return [sel]
        out = []
        for t in ed.doc.data["tracks"]:
            if t["kind"] == "text" or t.get("subs") or t.get("muted"):
                continue
            out += [c for c in t["clips"] if c.get("mediaId") and ed.doc.data["media"].get(c["mediaId"], {}).get("kind") != "image"]
        return sorted(out, key=lambda c: c["start"])

    def generate(self):
        ed = self.ed
        if not ed.doc or self._busy:
            return
        opts = dict(self.opts)
        if self.src.currentData() == "text":
            txt = self.text.toPlainText().strip()
            if not txt:
                self.msg.setText("Escribe o pega el texto.")
                return
            sel = ed.selected_clip()
            if sel and sel.get("mediaId"):
                t0, t1 = sel["start"], sel["start"] + sel["duration"]
            else:
                t0 = 0.0
                t1 = max([c["start"] + c["duration"] for t in ed.doc.data["tracks"] if not t.get("subs") for c in t["clips"]] + [0])
            if t1 <= t0:
                self.msg.setText("Añade primero un video a la línea de tiempo.")
                return
            n = ed.doc.apply_subtitles(words_from_text(txt, t0, t1), self.style_id, opts)
            self.msg.setText(f"{n} subtítulos creados.")
            return
        if not asr.available():
            self.msg.setText("La voz a texto no está disponible en esta instalación (falta faster-whisper). Usa «Escribir texto» o instala: pip install faster-whisper")
            return
        targets = self._targets()
        if not targets:
            self.msg.setText("Añade un video o audio a la línea de tiempo.")
            return
        model, lang = self.model.currentData(), self.lang.currentData()
        paths = ed.paths

        def job(status):
            words = []
            for i, c in enumerate(targets):
                pre = f"Clip {i + 1}/{len(targets)}: " if len(targets) > 1 else ""
                words += asr.transcribe_clip(c, paths[c["mediaId"]], model, lang, lambda m, p=pre: status(p + m))
            if not words:
                raise RuntimeError("No se detectó voz")
            return words

        self._busy = _Worker(job)
        self._busy.status.connect(self.msg.setText)
        self._busy.done.connect(lambda w, e: self._finished(w, e, opts))
        self.go.setEnabled(False)
        self._busy.start()

    def _finished(self, words, err, opts):
        self._busy = None
        self.go.setEnabled(True)
        if err:
            self.msg.setText("No se pudo generar: " + err)
            return
        n = self.ed.doc.apply_subtitles(words, self.style_id, opts)
        self.msg.setText(f"{n} subtítulos creados.")
