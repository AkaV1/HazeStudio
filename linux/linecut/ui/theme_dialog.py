"""Diálogo «Personalizar»: color de acento, fondo e imagen propia."""
from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (QColorDialog, QDialog, QFileDialog, QGridLayout, QHBoxLayout, QLabel, QPushButton, QSlider,
                               QVBoxLayout, QToolButton)

from . import theme as T


class ThemeDialog(QDialog):
    def __init__(self, win):
        super().__init__(win)
        self.win = win
        self.setWindowTitle("Personalizar Haze Studio")
        self.setMinimumWidth(420)
        self.t = T.current()
        lay = QVBoxLayout(self)
        lay.setSpacing(10)

        lay.addWidget(self._title("Color de acento"))
        g = QGridLayout()
        for i, (name, col) in enumerate(T.ACCENTS):
            b = QToolButton()
            b.setToolTip(name)
            b.setFixedSize(34, 34)
            b.setStyleSheet(f"QToolButton{{background:{col};border-radius:17px;border:2px solid transparent;}}"
                            f"QToolButton:hover{{border-color:white;}}")
            b.clicked.connect(lambda _=False, c=col: self.set(accent=c))
            g.addWidget(b, i // 9, i % 9)
        lay.addLayout(g)
        cb = QPushButton("Otro color…")
        cb.clicked.connect(self.pick)
        lay.addWidget(cb, 0, Qt.AlignmentFlag.AlignLeft)

        lay.addWidget(self._title("Fondo"))
        row = QHBoxLayout()
        for key, (name, bg, panel, _p2, line) in T.BACKGROUNDS.items():
            b = QToolButton()
            b.setText(name)
            b.setStyleSheet(f"QToolButton{{background:{bg};color:white;border:1px solid {line};border-radius:6px;padding:8px 6px;}}"
                            f"QToolButton:hover{{border-color:white;}}")
            b.clicked.connect(lambda _=False, k=key: self.set(bg=k))
            row.addWidget(b)
        lay.addLayout(row)

        lay.addWidget(self._title("Imagen de fondo propia"))
        ir = QHBoxLayout()
        pick = QPushButton("Elegir imagen…")
        pick.clicked.connect(self.pick_image)
        rm = QPushButton("Quitar")
        rm.clicked.connect(self.remove_image)
        ir.addWidget(pick)
        ir.addWidget(rm)
        ir.addStretch(1)
        lay.addLayout(ir)
        dr = QHBoxLayout()
        dr.addWidget(QLabel("Oscurecer"))
        self.dim = QSlider(Qt.Orientation.Horizontal)
        self.dim.setRange(20, 95)
        self.dim.setValue(int(self.t.get("dim", 70)))
        self.dim.valueChanged.connect(lambda v: self.set(dim=v))
        dr.addWidget(self.dim, 1)
        lay.addLayout(dr)

        foot = QHBoxLayout()
        rs = QPushButton("Restablecer")
        rs.clicked.connect(self.reset)
        ok = QPushButton("Listo")
        ok.setObjectName("accent")
        ok.clicked.connect(self.accept)
        foot.addWidget(rs)
        foot.addStretch(1)
        foot.addWidget(ok)
        lay.addLayout(foot)

    @staticmethod
    def _title(t):
        l = QLabel(t)
        l.setStyleSheet("font-weight:600;margin-top:4px;")
        return l

    def set(self, **kw):
        self.t.update(kw)
        T.save(self.t)
        T.apply_theme(self.win_app(), self.win, self.t)

    def win_app(self):
        from PySide6.QtWidgets import QApplication
        return QApplication.instance()

    def pick(self):
        c = QColorDialog.getColor(self.t["accent"], self, "Color de acento")
        if c.isValid():
            self.set(accent=c.name())

    def pick_image(self):
        f, _ = QFileDialog.getOpenFileName(self, "Imagen de fondo", "", "Imágenes (*.png *.jpg *.jpeg *.webp *.bmp)")
        if f and T.set_bg_image(f):
            self.set(img=True)

    def remove_image(self):
        T.remove_bg_image()
        self.set(img=False)

    def reset(self):
        T.remove_bg_image()
        self.t = dict(T.DEFAULT)
        self.dim.setValue(self.t["dim"])
        self.set()
