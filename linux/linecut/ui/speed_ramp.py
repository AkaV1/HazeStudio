import math

from PySide6.QtCore import QPointF, QRectF, Qt
from PySide6.QtGui import QColor, QPainter, QPen
from PySide6.QtWidgets import QDialog, QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from ..speedramp import PRESETS, resulting_duration, speed_at
from . import theme as T

LO, HI = math.log(0.1), math.log(4.0)


class Graph(QWidget):
    def __init__(self, pts):
        super().__init__()
        self.pts = [list(p) for p in pts]
        self.drag = -1
        self.setMinimumSize(380, 190)
        self.on_change = lambda: None

    def _r(self):
        return QRectF(26, 8, self.width() - 34, self.height() - 16)

    def _px(self, t, v):
        r = self._r()
        v = min(4.0, max(0.1, v))
        return QPointF(r.left() + t * r.width(), r.top() + (1 - (math.log(v) - LO) / (HI - LO)) * r.height())

    def _un(self, p):
        r = self._r()
        t = min(1.0, max(0.0, (p.x() - r.left()) / r.width()))
        k = min(1.0, max(0.0, (p.y() - r.top()) / r.height()))
        return t, math.exp(LO + (1 - k) * (HI - LO))

    def paintEvent(self, _):
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        p.fillRect(self.rect(), QColor(20, 20, 24))
        r = self._r()
        for v in (0.25, 0.5, 1, 2, 4):
            y = self._px(0, v).y()
            p.setPen(QPen(QColor(110, 110, 120) if v == 1 else QColor(55, 55, 62), 1, Qt.SolidLine if v == 1 else Qt.DashLine))
            p.drawLine(r.left(), y, r.right(), y)
            p.setPen(QColor(140, 140, 150))
            p.drawText(2, int(y) + 4, f"{v}×")
        acc = QColor(T.ACCENT)
        p.setPen(QPen(acc, 2))
        prev = None
        for i in range(81):
            pt = self._px(i / 80, speed_at(self.pts, i / 80))
            if prev is not None:
                p.drawLine(prev, pt)
            prev = pt
        p.setBrush(acc)
        p.setPen(QPen(Qt.white, 1.5))
        for t, v in self.pts:
            p.drawEllipse(self._px(t, v), 6, 6)

    def _hit(self, pos):
        for i, (t, v) in enumerate(self.pts):
            q = self._px(t, v)
            if math.hypot(q.x() - pos.x(), q.y() - pos.y()) < 12:
                return i
        return -1

    def mousePressEvent(self, e):
        i = self._hit(e.position())
        if e.button() == Qt.RightButton:
            if i >= 0 and len(self.pts) > 2:
                self.pts.pop(i)
        elif i >= 0:
            self.drag = i
        else:
            self.pts.append(list(self._un(e.position())))
            self.drag = len(self.pts) - 1
        self.update(); self.on_change()

    def mouseMoveEvent(self, e):
        if self.drag >= 0:
            self.pts[self.drag] = list(self._un(e.position()))
            self.update(); self.on_change()

    def mouseReleaseEvent(self, _):
        self.drag = -1


class SpeedRampDialog(QDialog):
    """Editor de rampa: arrastra puntos, clic en vacío añade, clic derecho sobre un punto lo quita."""

    def __init__(self, doc, cid, parent=None):
        super().__init__(parent)
        self.doc, self.cid = doc, cid
        self.setWindowTitle("Rampa de velocidad")
        l = QVBoxLayout(self)
        row = QHBoxLayout()
        for name, pts in PRESETS.items():
            b = QPushButton(name)
            b.clicked.connect(lambda _=False, pts=pts: self.set_pts(pts))
            row.addWidget(b)
        l.addLayout(row)
        self.g = Graph(PRESETS["Cámara lenta al centro"])
        self.g.on_change = self.info
        l.addWidget(self.g)
        self.lbl = QLabel(); self.lbl.setWordWrap(True)
        l.addWidget(self.lbl)
        h = QLabel("Horizontal: avance del video original. Vertical: velocidad (arriba rápido, abajo lento). "
                   "Clic en vacío: añadir punto. Clic derecho en un punto: quitarlo. Se puede deshacer con un paso.")
        h.setWordWrap(True); l.addWidget(h)
        ok = QPushButton("Aplicar rampa"); ok.clicked.connect(self.apply)
        l.addWidget(ok)
        self.info()

    def set_pts(self, pts):
        self.g.pts = [list(p) for p in pts]; self.g.update(); self.info()

    def info(self):
        c = self.doc.clip(self.cid)
        if c:
            self.lbl.setText(f"Duración resultante: {resulting_duration(c, [tuple(p) for p in self.g.pts]):.1f} s (ahora {c['duration']:.1f} s)")

    def apply(self):
        d = self.doc.apply_speed_ramp(self.cid, [tuple(p) for p in self.g.pts])
        if d:
            self.accept()
        else:
            self.lbl.setText("No se pudo aplicar: quita «Invertir» y usa un clip de video o audio.")
