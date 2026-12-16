"""Biblioteca de efectos: categorías, búsqueda, favoritos, miniaturas animadas y panel de detalle con parámetros."""
from __future__ import annotations

import json
import time

import numpy as np
from PySide6.QtCore import QByteArray, QEvent, QMimeData, QSize, Qt, QTimer, Signal
from PySide6.QtGui import QColor, QIcon, QPainter, QPixmap
from PySide6.QtWidgets import (QApplication, QCheckBox, QComboBox, QHBoxLayout, QLabel, QLineEdit, QListView,
                               QListWidget, QListWidgetItem, QMenu, QPushButton, QScrollArea, QSplitter, QToolButton,
                               QVBoxLayout, QWidget)

from ..fxlib import catalog, ops, preview
from ..fxlib import runtime as RT
from ..fxlib.params import defaults
from ..util import data_dir
from .assets_cache import to_pixmap
from . import theme as T
from .thumbs import ThumbService
from .widgets import ColorButton, PropSlider

FX_MIME = "application/x-linecut-fx"
ICON_W, ICON_H = 104, 58


def _dec(step) -> int:
    s = float(step)
    if s.is_integer():
        return 0
    return max(1, len(str(s).split(".")[1]))


class ParamEditor(QWidget):
    """Controles generados a partir de los descriptores de parámetros de un elemento."""
    changed = Signal(dict)

    def __init__(self, item: dict, values: dict | None = None, parent=None):
        super().__init__(parent)
        self.item = item
        self.vals = {**defaults(item), **(values or {})}
        self.ctrls: dict = {}
        lay = QVBoxLayout(self)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(5)
        for d in item.get("params", []):
            if not d:
                continue
            pid = d["id"]
            typ = d.get("type")
            if typ == "select":
                row = QHBoxLayout()
                lb = QLabel(d["label"])
                lb.setStyleSheet("color:#b7b7c2;font-size:12px;")
                lb.setFixedWidth(110)
                cb = QComboBox()
                for v, l in d["options"]:
                    cb.addItem(l, v)
                cb.setCurrentIndex(max(0, cb.findData(str(self.vals.get(pid, d["def"])))))
                cb.currentIndexChanged.connect(lambda _i, p=pid, c=cb: self._set(p, c.currentData()))
                row.addWidget(lb)
                row.addWidget(cb, 1)
                lay.addLayout(row)
                self.ctrls[pid] = cb
            elif typ == "color":
                row = QHBoxLayout()
                lb = QLabel(d["label"])
                lb.setStyleSheet("color:#b7b7c2;font-size:12px;")
                lb.setFixedWidth(110)
                cbtn = ColorButton(str(self.vals.get(pid, d["def"])))
                cbtn.changed.connect(lambda v, p=pid: self._set(p, v))
                row.addWidget(lb)
                row.addWidget(cbtn)
                row.addStretch(1)
                lay.addLayout(row)
                self.ctrls[pid] = cbtn
            else:
                step = d.get("step") or (1 if d["max"] - d["min"] > 20 else 0.05)
                sl = PropSlider(d["label"], d["min"], d["max"], step, d.get("unit", ""), _dec(step))
                sl.label.setFixedWidth(110)
                sl.set_value(float(self.vals.get(pid, d["def"])))
                sl.changed.connect(lambda v, p=pid: self._set(p, v))
                lay.addWidget(sl)
                self.ctrls[pid] = sl

    def _set(self, pid, v):
        self.vals[pid] = v
        self.changed.emit(dict(self.vals))

    def values(self) -> dict:
        return dict(self.vals)

    def set_values(self, values: dict):
        """Actualiza los controles sin emitir señales."""
        self.vals = {**defaults(self.item), **(values or {})}
        for d in self.item.get("params", []):
            if not d:
                continue
            c = self.ctrls.get(d["id"])
            v = self.vals.get(d["id"], d["def"])
            if isinstance(c, QComboBox):
                c.blockSignals(True); c.setCurrentIndex(max(0, c.findData(str(v)))); c.blockSignals(False)
            elif isinstance(c, ColorButton):
                c.set_color(str(v))
            elif isinstance(c, PropSlider):
                try:
                    c.set_value(float(v))
                except (TypeError, ValueError):
                    pass

    def reset(self):
        self.set_values({})
        self.changed.emit(dict(self.vals))


def _fav_path():
    return data_dir() / "fx_favorites.json"


def load_favs() -> set:
    try:
        return set(json.loads(_fav_path().read_text(encoding="utf-8")))
    except Exception:
        return set()


def save_favs(favs: set):
    try:
        _fav_path().write_text(json.dumps(sorted(favs)), encoding="utf-8")
    except Exception:
        pass


class FxList(QListWidget):
    """Rejilla de miniaturas; se pueden arrastrar elementos hasta un clip de la línea de tiempo."""

    def __init__(self):
        super().__init__()
        self.setViewMode(QListView.ViewMode.IconMode)
        self.setIconSize(QSize(ICON_W, ICON_H))
        self.setGridSize(QSize(118, 94))
        self.setResizeMode(QListView.ResizeMode.Adjust)
        self.setMovement(QListView.Movement.Static)
        self.setWordWrap(True)
        self.setMouseTracking(True)
        self.setUniformItemSizes(True)
        self.setDragEnabled(True)
        self.setVerticalScrollMode(QListWidget.ScrollMode.ScrollPerPixel)
        self.verticalScrollBar().setSingleStep(24)
        self.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)

    def mimeData(self, items):
        md = QMimeData()
        if items:
            kk, id = items[0].data(Qt.ItemDataRole.UserRole)
            md.setData(FX_MIME, QByteArray(f"{kk}:{id}".encode()))
        return md

    def mimeTypes(self):
        return [FX_MIME]


def _placeholder() -> QIcon:
    pm = QPixmap(ICON_W * 2, ICON_H * 2)
    pm.fill(QColor("#1c1c23"))
    return QIcon(pm)


class FxLibrary(QWidget):
    def __init__(self, editor, parent=None):
        super().__init__(parent)
        self.ed = editor
        self.favs = load_favs()
        self.icons: dict = {}
        self.items: dict = {}
        self.cur: tuple | None = None
        self.editor_w: ParamEditor | None = None
        self.hover_key: tuple | None = None
        self.hover_t0 = 0.0
        self.pv_t0 = 0.0
        self.pv_base = 0.0
        self._inflight: dict = {}
        self._ph = _placeholder()
        self.svc = ThumbService(self)
        self.svc.ready.connect(self._on_thumb)
        self.svc.live.connect(self._on_live)

        lay = QVBoxLayout(self)
        lay.setContentsMargins(8, 8, 8, 8)
        lay.setSpacing(6)
        self.kind = QComboBox()
        for k, label in catalog.KINDS:
            self.kind.addItem(f"{label} ({len(catalog.items(k))})", k)
        self.kind.addItem("★ Favoritos", "fav")
        self.kind.currentIndexChanged.connect(self._kind_changed)
        lay.addWidget(self.kind)
        r2 = QHBoxLayout()
        self.cat = QComboBox()
        self.cat.currentIndexChanged.connect(self._fill)
        self.search = QLineEdit()
        self.search.setPlaceholderText("Buscar…")
        self.search.setClearButtonEnabled(True)
        self._deb = QTimer(self)
        self._deb.setSingleShot(True)
        self._deb.setInterval(140)
        self._deb.timeout.connect(self._fill)
        self.search.textChanged.connect(lambda _t: self._deb.start())
        r2.addWidget(self.cat, 1)
        r2.addWidget(self.search, 1)
        lay.addLayout(r2)

        self.list = FxList()
        self.list.itemEntered.connect(self._hover)
        self.list.viewport().installEventFilter(self)
        self.list.currentItemChanged.connect(self._select)
        self.list.itemDoubleClicked.connect(lambda _it: self._apply_default())
        self.list.itemActivated.connect(lambda _it: self._apply_default())
        self.list.customContextMenuRequested.connect(self._ctx)
        self.list.verticalScrollBar().valueChanged.connect(lambda _v: self._vis_timer.start())
        self._vis_timer = QTimer(self)
        self._vis_timer.setSingleShot(True)
        self._vis_timer.setInterval(50)
        self._vis_timer.timeout.connect(self._prioritize)

        # detalle (con desplazamiento propio: en ventanas bajas nada queda aplastado)
        det = QWidget()
        dl = QVBoxLayout(det)
        dl.setContentsMargins(0, 4, 0, 0)
        dl.setSpacing(6)
        self.title = QLabel("Elige un elemento")
        self.title.setStyleSheet("font-weight:600;")
        self.title.setWordWrap(True)
        dl.addWidget(self.title)
        self.pv = QLabel()
        self.pv.setFixedHeight(126)
        self.pv.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.pv.setStyleSheet("background:#14141a;border-radius:6px;color:#8b8b97;")
        self.pv.setText("Pasa el ratón por una miniatura para verla animada\no arrástrala hasta un clip.")
        dl.addWidget(self.pv)
        self.params_host = QVBoxLayout()
        dl.addLayout(self.params_host)
        self.btn_row = QHBoxLayout()
        dl.addLayout(self.btn_row)
        r3 = QHBoxLayout()
        self.anim_cb = QCheckBox("Animar")
        self.anim_cb.setChecked(True)
        self.low_cb = QCheckBox("Bajo rendimiento")
        self.low_cb.setToolTip("Desactiva efectos pesados (partículas de humo, fuego, niebla y estelas) para ir más fluido")
        self.low_cb.toggled.connect(self._low)
        r3.addWidget(self.anim_cb)
        r3.addWidget(self.low_cb)
        r3.addStretch(1)
        dl.addLayout(r3)
        self.status = QLabel("")
        self.status.setStyleSheet(f"color:{T.MUTED};font-size:11px;")
        self.status.setWordWrap(True)
        dl.addWidget(self.status)
        dl.addStretch(1)
        self.scroll = QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.scroll.setFrameShape(QScrollArea.Shape.NoFrame)
        self.scroll.setWidget(det)

        sp = QSplitter(Qt.Orientation.Vertical)
        sp.setChildrenCollapsible(False)
        sp.addWidget(self.list)
        sp.addWidget(self.scroll)
        sp.setStretchFactor(0, 3)
        sp.setStretchFactor(1, 2)
        sp.setSizes([320, 260])
        lay.addWidget(sp, 1)

        self.timer = QTimer(self)
        self.timer.setInterval(90)
        self.timer.timeout.connect(self._tick)
        self.timer.start()
        self._kind_changed()

    # ------------------------------------------------------------ listado
    def _cur_kind(self) -> str:
        return self.kind.currentData()

    def _kind_changed(self, _i=None):
        k = self._cur_kind()
        self.cat.blockSignals(True)
        self.cat.clear()
        self.cat.addItem("Todas las categorías", "")
        if k != "fav":
            for cid, label in catalog.CATS.get(k, []):
                self.cat.addItem(label, cid)
        self.cat.setVisible(self.cat.count() > 1)
        self.cat.blockSignals(False)
        self._fill()

    def _entries(self) -> list:
        k = self._cur_kind()
        q = self.search.text()
        if k == "fav":
            out = []
            for kk, _ in catalog.KINDS:
                for it in catalog.search(kk, q, ""):
                    if f"{kk}:{it['id']}" in self.favs:
                        out.append((kk, it))
            return out
        return [(k, it) for it in catalog.search(k, q, self.cat.currentData() or "")]

    def _label(self, kk, it) -> str:
        return ("★ " if f"{kk}:{it['id']}" in self.favs else "") + it["label"]

    def _fill(self, _i=None):
        keep = self.cur
        self.svc.clear_pending()
        self.svc.cancel_live()
        self._inflight.clear()
        self.list.setUpdatesEnabled(False)
        self.list.blockSignals(True)
        self.list.clear()
        self.items = {}
        self._restore_hover(reset_only=True)
        ents = self._entries()
        for kk, it in ents:
            li = QListWidgetItem(self._label(kk, it))
            key = (kk, it["id"])
            li.setData(Qt.ItemDataRole.UserRole, key)
            li.setToolTip(f"{it['label']}\n" + (", ".join(it.get("tags", [])) if it.get("tags") else ""))
            if kk == "audio":
                li.setText("♪ " + li.text())
            else:
                li.setIcon(self.icons.get(key) or self._ph)
            self.list.addItem(li)
            self.items[key] = li
        self.list.blockSignals(False)
        self.list.setUpdatesEnabled(True)
        # conserva la selección si el elemento sigue en la lista
        if keep and keep in self.items:
            self.list.blockSignals(True)
            self.list.setCurrentItem(self.items[keep])
            self.list.blockSignals(False)
        elif keep:
            self.cur = None
        n = len(ents)
        self._count_msg = f"{n} elemento{'s' if n != 1 else ''}" if n else "Sin resultados"
        self.status.setText(self._count_msg)
        QTimer.singleShot(0, self._prioritize)

    def _prioritize(self):
        """Pide miniaturas: primero lo visible, luego el resto."""
        vp = self.list.viewport().rect()
        vis, rest = [], []
        for key, li in self.items.items():
            if key[0] == "audio" or key in self.icons:
                continue
            (vis if self.list.visualItemRect(li).intersects(vp) else rest).append(key)
        if vis:
            self.svc.request(vis, front=True)
        if rest:
            self.svc.request(rest)

    def _on_thumb(self, key, arr):
        pm = to_pixmap(arr)
        ic = QIcon(pm)
        self.icons[key] = ic
        li = self.items.get(key)
        if li is not None and key != self.hover_key:
            li.setIcon(ic)

    # ---------------------------------------------------- miniatura animada
    def _hover(self, li):
        key = li.data(Qt.ItemDataRole.UserRole)
        if key != self.hover_key:
            self._restore_hover()
            self.hover_key = key
            self.hover_t0 = time.monotonic()
            self._inflight.pop("hover", None)

    def _restore_hover(self, reset_only=False):
        key = self.hover_key
        self.hover_key = None
        self.svc.cancel_live("hover")
        self._inflight.pop("hover", None)
        if key and not reset_only:
            li, ic = self.items.get(key), self.icons.get(key)
            if li is not None and ic is not None:
                li.setIcon(ic)

    def eventFilter(self, obj, ev):
        if obj is self.list.viewport() and ev.type() == QEvent.Type.Leave:
            self._restore_hover()
        return super().eventFilter(obj, ev)

    def resizeEvent(self, e):
        super().resizeEvent(e)
        self._vis_timer.start()

    def _active(self) -> bool:
        """Solo se anima con la biblioteca visible, la app en primer plano y sin reproducir (así no resta fluidez)."""
        return (self.isVisible() and not getattr(self.ed, "playing", False)
                and QApplication.activeWindow() is not None)

    def _tick(self):
        if not self._active():
            return
        now = time.monotonic()
        for chan in list(self._inflight):
            if now - self._inflight[chan] > 1.5:   # petición perdida: no bloquear la animación
                self._inflight.pop(chan, None)
        if self.hover_key and self.hover_key[0] != "audio" and "hover" not in self._inflight:
            kk, id = self.hover_key
            self._inflight["hover"] = now
            self.svc.request_live("hover", ("hover", self.hover_key), kk, id, None, now - self.hover_t0, 160, 90)
        if (self.cur and self.cur[0] != "audio" and self.anim_cb.isChecked() and self.editor_w is not None
                and "pv" not in self._inflight):
            self._request_pv(self.pv_base + (now - self.pv_t0))

    def _request_pv(self, t):
        kk, id = self.cur
        self._inflight["pv"] = time.monotonic()
        self.svc.request_live("pv", ("pv", self.cur), kk, id, self.editor_w.values(), t, 224, 126)

    def _on_live(self, tag, arr):
        chan = tag[0]
        self._inflight.pop(chan, None)
        pm = to_pixmap(arr)
        if chan == "hover":
            if tag[1] == self.hover_key:
                li = self.items.get(tag[1])
                if li is not None:
                    li.setIcon(QIcon(pm))
        elif chan == "pv" and tag[1] == self.cur:
            self.pv.setPixmap(pm)

    # ------------------------------------------------------------ detalle
    def _select(self, li, _prev=None):
        if li is None:
            return
        kk, id = li.data(Qt.ItemDataRole.UserRole)
        self.cur = (kk, id)
        it = catalog.get(kk, id)
        self.title.setText(f"{catalog.KIND_LABEL[kk]} · {it['label']}")
        if self.editor_w is not None:
            self.params_host.removeWidget(self.editor_w)
            self.editor_w.deleteLater()
        self.editor_w = ParamEditor(it)
        self.editor_w.changed.connect(self._params_changed)
        self.params_host.addWidget(self.editor_w)
        self.pv_base = preview.static_t(kk, it)
        self.pv_t0 = time.monotonic()
        self._inflight.pop("pv", None)
        if kk == "audio":
            self.svc.cancel_live("pv")
            self.pv.setPixmap(QPixmap())
            self.pv.setText("♪  Se escucha al reproducir o exportar")
        else:
            self.pv.setText("")
            ic = self.icons.get((kk, id))
            if ic is not None:
                self.pv.setPixmap(ic.pixmap(QSize(224, 126)))
            self._request_pv(self.pv_base)
        self._build_buttons(kk, it)
        self.refresh()

    def _params_changed(self, _v):
        if self.cur and self.cur[0] != "audio":
            self._request_pv(self.pv_base + (time.monotonic() - self.pv_t0) if self.anim_cb.isChecked() else self.pv_base)

    def _clear_buttons(self):
        while self.btn_row.count():
            w = self.btn_row.takeAt(0).widget()
            if w:
                w.deleteLater()

    def _btn(self, text, fn, tip=""):
        b = QPushButton(text)
        b.setToolTip(tip)
        b.clicked.connect(lambda _=False: fn())
        self.btn_row.addWidget(b)
        return b

    def _build_buttons(self, kk, it):
        self._clear_buttons()
        self.need_clip: list = []
        self._btn("↺", lambda: self.editor_w and self.editor_w.reset(), "Restablecer parámetros")
        fav = QToolButton()
        fav.setText("★" if f"{kk}:{it['id']}" in self.favs else "☆")
        fav.setToolTip("Favorito")
        fav.clicked.connect(self._toggle_fav)
        self.btn_row.addWidget(fav)
        if kk in ("fx", "filter"):
            self.need_clip.append(self._btn("Aplicar al clip", self.apply_clip))
            self._btn("Como capa", self.apply_layer, "Efecto sobre todo lo que hay debajo, como un clip propio")
        elif kk == "particles":
            self._btn("Añadir capa", self.apply_layer)
        elif kk == "transition":
            self.need_clip.append(self._btn("Entrada", lambda: self.apply_clip("in")))
            self.need_clip.append(self._btn("Salida", lambda: self.apply_clip("out")))
        elif kk == "anim":
            for s in it["slots"]:
                self.need_clip.append(self._btn(catalog.SLOT_LABEL[s], lambda s=s: self.apply_clip(s)))
        elif kk == "text":
            self.need_clip.append(self._btn("Aplicar al texto", self.apply_clip))
        elif kk == "audio":
            self.need_clip.append(self._btn("Aplicar al audio", self.apply_clip))

    def refresh(self):
        """Activa/desactiva los botones según el clip seleccionado."""
        if not self.cur:
            return
        ok = ops.applicable(self.cur[0], self.ed.selected_clip())
        for b in getattr(self, "need_clip", []):
            try:
                b.setEnabled(ok)
            except RuntimeError:
                pass
        if ok or self.cur[0] == "particles":
            self.status.setText(getattr(self, "_count_msg", ""))
        else:
            self.status.setText("Selecciona un clip compatible en la línea de tiempo, o arrastra el elemento hasta un clip.")

    def _toggle_fav(self, key=None):
        key = key if isinstance(key, tuple) else self.cur
        if not key:
            return
        k = f"{key[0]}:{key[1]}"
        if k in self.favs:
            self.favs.discard(k)
        else:
            self.favs.add(k)
        save_favs(self.favs)
        li = self.items.get(key)
        if li is not None:
            it = catalog.get(*key)
            li.setText(("♪ " if key[0] == "audio" else "") + self._label(key[0], it))
        for b in self.findChildren(QToolButton):
            if b.toolTip() == "Favorito" and self.cur == key:
                b.setText("★" if k in self.favs else "☆")
        if self._cur_kind() == "fav":
            self._fill()

    def _ctx(self, pos):
        li = self.list.itemAt(pos)
        if li is None:
            return
        self.list.setCurrentItem(li)
        kk, id = li.data(Qt.ItemDataRole.UserRole)
        it = catalog.get(kk, id)
        m = QMenu(self)
        acts = {}
        sel = self.ed.selected_clip()
        ok = ops.applicable(kk, sel)

        def add(label, fn, enabled=True):
            a = m.addAction(label)
            a.setEnabled(enabled)
            acts[a] = fn

        if kk in ("fx", "filter"):
            add("Aplicar al clip seleccionado", self.apply_clip, ok)
            add("Añadir como capa", self.apply_layer)
        elif kk == "particles":
            add("Añadir como capa", self.apply_layer)
        elif kk == "transition":
            add("Poner como entrada del clip", lambda: self.apply_clip("in"), ok)
            add("Poner como salida del clip", lambda: self.apply_clip("out"), ok)
        elif kk == "anim":
            for s in it["slots"]:
                add(f"Animación de {catalog.SLOT_LABEL[s].lower()}", lambda s=s: self.apply_clip(s), ok)
        else:
            add("Aplicar al clip seleccionado", self.apply_clip, ok)
        m.addSeparator()
        isfav = f"{kk}:{id}" in self.favs
        add("Quitar de favoritos" if isfav else "Añadir a favoritos", lambda: self._toggle_fav((kk, id)))
        act = m.exec(self.list.viewport().mapToGlobal(pos))
        if act in acts:
            acts[act]()

    # ------------------------------------------------------------ aplicar
    def _apply_default(self):
        if not self.cur:
            return
        kk = self.cur[0]
        if kk == "particles" or (kk in ("fx", "filter") and not ops.applicable(kk, self.ed.selected_clip())):
            self.apply_layer()
        else:
            self.apply_clip()

    def apply_clip(self, slot: str = "in"):
        c = self.ed.selected_clip()
        if not self.cur or not ops.applicable(self.cur[0], c):
            return
        kk, id = self.cur
        vals = self.editor_w.values() if self.editor_w is not None else None
        self._apply(kk, id, c["id"], slot, vals)

    def _apply(self, kk, id, cid, slot, vals):
        doc = self.ed.doc
        if kk in ("fx", "filter", "text", "audio"):
            ops.add_clip_fx(doc, cid, kk, id, vals)
        elif kk == "transition":
            ops.set_transition(doc, cid, slot, id, vals)
        elif kk == "anim":
            ops.set_anim(doc, cid, slot, id, vals)

    def apply_dropped(self, key: str, cid: str | None, frac: float, t: float) -> str:
        """Soltar un elemento sobre la línea de tiempo. Devuelve un mensaje para la barra de estado."""
        kk, _, id = key.partition(":")
        it = catalog.get(kk, id)
        if it is None:
            return ""
        vals = None
        if cid:
            c = self.ed.doc.clip(cid)
            if ops.applicable(kk, c):
                slot = "in"
                if kk == "transition":
                    slot = "in" if frac < 0.5 else "out"
                elif kk == "anim":
                    slots = it["slots"]
                    slot = "loop" if "loop" in slots else ("out" if "out" in slots and frac > 0.66 else "in")
                self._apply(kk, id, cid, slot, vals)
                return f"«{it['label']}» aplicado al clip"
        if kk in ("fx", "filter", "particles"):
            new = ops.add_layer(self.ed.doc, max(0.0, t), kk, id)
            if new:
                self.ed.select(new)
                return f"«{it['label']}» añadido como capa"
        return "Suelta el elemento sobre un clip compatible"

    def apply_layer(self):
        if not self.cur or self.cur[0] not in ("fx", "filter", "particles"):
            return
        kk, id = self.cur
        cid = ops.add_layer(self.ed.doc, self.ed.t, kk, id, self.editor_w.values())
        if cid:
            self.ed.select(cid)

    def _low(self, on):
        RT.perf["low"] = bool(on)
        self.ed.render_now()

    def shutdown(self):
        self.svc.close()
