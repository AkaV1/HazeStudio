"""Animaciones al abrir: fundido de diálogos y menús, y de las vistas (inicio ⇄ editor)."""
from PySide6.QtCore import QEasingCurve, QPropertyAnimation
from PySide6.QtWidgets import QDialog, QGraphicsOpacityEffect, QMenu, QWidget


def fade_window(w, ms=170):
    try:
        w.setWindowOpacity(0.0)
        a = QPropertyAnimation(w, b"windowOpacity", w)
        a.setDuration(ms)
        a.setStartValue(0.0)
        a.setEndValue(1.0)
        a.setEasingCurve(QEasingCurve.OutCubic)
        a.finished.connect(lambda: w.setWindowOpacity(1.0))
        a.start()
        w._fade = a
    except Exception:
        w.setWindowOpacity(1.0)


def fade_view(w: QWidget, ms=240):
    """Fundido de una vista dentro de la ventana (el efecto se quita al terminar para no frenar el editor)."""
    eff = QGraphicsOpacityEffect(w)
    eff.setOpacity(0.0)
    w.setGraphicsEffect(eff)
    a = QPropertyAnimation(eff, b"opacity", w)
    a.setDuration(ms)
    a.setStartValue(0.0)
    a.setEndValue(1.0)
    a.setEasingCurve(QEasingCurve.OutCubic)
    a.finished.connect(lambda: w.setGraphicsEffect(None))
    a.start()
    w._fade_view = a


_installed = False


def install_dialog_fade():
    """Todos los diálogos y menús aparecen con un fundido (se envuelve showEvent una sola vez)."""
    global _installed
    if _installed:
        return
    _installed = True
    for cls in (QDialog, QMenu):
        orig = cls.showEvent

        def make(orig):
            def showEvent(self, e):
                orig(self, e)
                if self.isWindow():
                    fade_window(self)
            return showEvent

        cls.showEvent = make(orig)
