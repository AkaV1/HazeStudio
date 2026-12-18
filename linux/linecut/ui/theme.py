"""Tema de la app (colores de acento, fondos e imagen propia). Se guarda en theme.json."""
from __future__ import annotations

import json

from PySide6.QtCore import Qt
from PySide6.QtGui import QImage, QPainter, QPixmap

from ..util import data_dir

ACCENTS = [("Blanco", "#ffffff"), ("Rojo", "#f2323f"), ("Naranja", "#ff7a1a"), ("Amarillo", "#ffc933"), ("Verde", "#22c55e"), ("Cian", "#17c3d6"),
           ("Azul", "#3b82f6"), ("Violeta", "#8b5cf6"), ("Rosa", "#ec4899"), ("Plata", "#7b84a0")]
BACKGROUNDS = {
    "oscuro": ("Oscuro", "#121214", "#1e1e24", "#25252b", "#2d2d35"),
    "negro": ("Negro", "#000000", "#101010", "#1a1a1a", "#2c2c2c"),
    "grafito": ("Grafito", "#1c1c20", "#2a2a30", "#33333a", "#3d3d45"),
    "noche": ("Azul noche", "#0e1320", "#171e30", "#1e2740", "#2a3552"),
    "bosque": ("Bosque", "#0f1512", "#18211c", "#1f2b24", "#2b3a31"),
    "vino": ("Vino", "#160f13", "#241920", "#2d202a", "#3b2a35"),
}
DEFAULT = {"accent": "#ffffff", "bg": "negro", "img": False, "dim": 70}

# Valores vigentes (los reasigna apply_theme; el resto de módulos leen T.ACCENT, T.PANEL…)
ACCENT = "#ffffff"
ACCENT_HOVER = "#e6e6e6"
BG = "#000000"
PANEL = "#101010"
PANEL2 = "#1a1a1a"
LINE = "#2c2c2c"
MUTED = "#8b8b97"
TEXT = "#e8e8ee"
HAS_IMAGE = False

CLIP_COLORS = {
    "video": ("#393939", "#616161"),
    "image": ("#444444", "#6b6b6b"),
    "audio": ("#525252", "#949494"),
    "text": ("#4a4a4a", "#707070"),
    "effect": ("#505050", "#7f7f7f"),
}

_theme = dict(DEFAULT)
_bg_pm: QPixmap | None = None


def _rgb(h: str):
    h = h.lstrip("#")
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def mix(a: str, b: str, t: float) -> str:
    x, y = _rgb(a), _rgb(b)
    return "#" + "".join(f"{max(0, min(255, round(p + (q - p) * t))):02x}" for p, q in zip(x, y))


def rgba(h: str, a: float) -> str:
    r, g, b = _rgb(h)
    return f"rgba({r},{g},{b},{a:.2f})"


def bg_image_path():
    return data_dir() / "background.jpg"


def load() -> dict:
    try:
        t = {**DEFAULT, **json.loads((data_dir() / "theme2.json").read_text())}
    except Exception:
        t = dict(DEFAULT)
    if t["bg"] not in BACKGROUNDS:
        t["bg"] = "oscuro"
    return t


def current() -> dict:
    return dict(_theme)


def save(t: dict):
    try:
        (data_dir() / "theme2.json").write_text(json.dumps(t))
    except OSError:
        pass


def set_bg_image(path: str) -> bool:
    img = QImage(path)
    if img.isNull():
        return False
    if max(img.width(), img.height()) > 1920:
        img = img.scaled(1920, 1920, Qt.AspectRatioMode.KeepAspectRatio, Qt.TransformationMode.SmoothTransformation)
    return img.save(str(bg_image_path()), "JPG", 88)


def remove_bg_image():
    try:
        bg_image_path().unlink()
    except OSError:
        pass


def build_qss() -> str:
    global ACCENT, ACCENT_HOVER, BG, PANEL, PANEL2, LINE
    t = _theme
    _n, BG, PANEL, PANEL2, LINE = BACKGROUNDS[t["bg"]]
    ACCENT = t["accent"]
    ACCENT_HOVER = mix(ACCENT, "#ffffff", 0.25)
    sel = mix(ACCENT, BG, 0.72)
    dis = mix(ACCENT, BG, 0.65)
    hov = mix(PANEL2, "#ffffff", 0.05)
    grip = mix(LINE, "#ffffff", 0.1)
    img = HAS_IMAGE
    base = "transparent" if img else BG
    pnl = rgba(PANEL, 0.86) if img else PANEL
    btn_txt = "#111111" if sum(_rgb(ACCENT)) > 520 else "white"
    return f"""
* {{ font-size: 13px; }}
QWidget {{ background: {base}; color: {TEXT}; }}
QMainWindow {{ background: {BG}; }}
QDialog, QMessageBox {{ background: {BG}; }}
QLabel {{ background: transparent; }}
QFrame#panel, QWidget#panel {{ background: {pnl}; }}
QToolTip {{ background: {PANEL2}; color: {TEXT}; border: 1px solid {LINE}; padding: 4px; }}
QPushButton {{ background: {PANEL2}; border: 1px solid {LINE}; border-radius: 6px; padding: 6px 12px; }}
QPushButton:hover {{ background: {hov}; }}
QPushButton:disabled {{ color: #5a5a64; }}
QPushButton#accent {{ background: {ACCENT}; border: none; color: {btn_txt}; font-weight: 600; }}
QPushButton#accent:hover {{ background: {ACCENT_HOVER}; }}
QPushButton#accent:disabled {{ background: {dis}; color: #aaa; }}
QToolButton {{ background: transparent; border: none; border-radius: 6px; padding: 5px; }}
QToolButton:hover {{ background: {hov}; }}
QToolButton:checked {{ background: {sel}; color: {ACCENT_HOVER}; }}
QLineEdit, QPlainTextEdit, QSpinBox, QDoubleSpinBox, QComboBox {{
    background: {BG}; border: 1px solid {LINE}; border-radius: 5px; padding: 3px 6px; selection-background-color: {ACCENT};
}}
QLineEdit:focus, QPlainTextEdit:focus, QSpinBox:focus, QDoubleSpinBox:focus, QComboBox:focus {{ border-color: {ACCENT}; }}
QComboBox QAbstractItemView {{ background: {PANEL2}; selection-background-color: {ACCENT}; border: 1px solid {LINE}; }}
QComboBox::drop-down {{ border: none; width: 18px; }}
QTabBar::tab {{ background: transparent; padding: 8px 12px; color: {MUTED}; border-bottom: 2px solid transparent; }}
QTabBar::tab:selected {{ color: {ACCENT_HOVER}; border-bottom: 2px solid {ACCENT}; }}
QTabWidget::pane {{ border: none; background: {pnl}; }}
QScrollArea {{ background: transparent; }}
QSlider::groove:horizontal {{ height: 4px; background: {grip}; border-radius: 2px; }}
QSlider::sub-page:horizontal {{ background: {ACCENT}; border-radius: 2px; }}
QSlider::handle:horizontal {{ width: 14px; height: 14px; margin: -5px 0; border-radius: 7px; background: white; }}
QScrollBar:vertical {{ background: transparent; width: 10px; }}
QScrollBar::handle:vertical {{ background: {grip}; border-radius: 5px; min-height: 24px; }}
QScrollBar:horizontal {{ background: transparent; height: 10px; }}
QScrollBar::handle:horizontal {{ background: {grip}; border-radius: 5px; min-width: 24px; }}
QScrollBar::add-line, QScrollBar::sub-line {{ width: 0; height: 0; }}
QListWidget {{ background: {pnl}; border: none; outline: none; }}
QListWidget::item {{ border-radius: 8px; padding: 4px; }}
QListWidget::item:selected {{ background: {sel}; }}
QListWidget::item:hover {{ background: {hov}; }}
QMenu {{ background: {PANEL2}; border: 1px solid {LINE}; padding: 4px; }}
QMenu::item {{ padding: 6px 18px; border-radius: 4px; }}
QMenu::item:selected {{ background: {ACCENT}; }}
QProgressBar {{ background: {LINE}; border: none; border-radius: 4px; height: 8px; text-align: center; color: transparent; }}
QProgressBar::chunk {{ background: {ACCENT}; border-radius: 4px; }}
QCheckBox::indicator {{ width: 16px; height: 16px; border-radius: 4px; border: 1px solid {grip}; background: {BG}; }}
QCheckBox::indicator:checked {{ background: {ACCENT}; border-color: {ACCENT}; }}
QSplitter::handle {{ background: {LINE}; }}
"""


def apply_theme(app, window=None, t: dict | None = None):
    """Aplica (y opcionalmente guarda) el tema. `window` pinta la imagen de fondo."""
    global _theme, HAS_IMAGE, _bg_pm
    _theme = {**DEFAULT, **(t or load())}
    pm = QPixmap(str(bg_image_path())) if _theme.get("img") else QPixmap()
    _bg_pm = pm if not pm.isNull() else None
    HAS_IMAGE = _bg_pm is not None
    app.setStyleSheet(build_qss())
    if window is not None:
        window.update()
        for w in window.findChildren(__import__("PySide6.QtWidgets", fromlist=["QWidget"]).QWidget):
            w.update()


def paint_background(widget, painter: QPainter):
    """Dibuja la imagen de fondo (modo «cubrir») oscurecida según el ajuste."""
    painter.fillRect(widget.rect(), Qt.GlobalColor.black)
    if _bg_pm is None:
        return
    s = _bg_pm.scaled(widget.size(), Qt.AspectRatioMode.KeepAspectRatioByExpanding, Qt.TransformationMode.SmoothTransformation)
    painter.drawPixmap((widget.width() - s.width()) // 2, (widget.height() - s.height()) // 2, s)
    painter.fillRect(widget.rect(), __import__("PySide6.QtGui", fromlist=["QColor"]).QColor(0, 0, 0, int(255 * _theme.get("dim", 70) / 100)))


def has_image() -> bool:
    return _bg_pm is not None


QSS = ""  # compatibilidad
