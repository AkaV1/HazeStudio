from PySide6.QtCore import Qt
from PySide6.QtWidgets import QDialog, QLabel, QListWidget, QListWidgetItem, QVBoxLayout

from ..history import describe_change


class HistoryDialog(QDialog):
    """Lista de acciones; hacer doble clic (o Enter) vuelve a ese punto, y se puede rehacer después."""

    def __init__(self, doc, parent=None):
        super().__init__(parent)
        self.doc = doc
        self.setWindowTitle("Historial de acciones")
        self.resize(360, 480)
        l = QVBoxLayout(self)
        self.lst = QListWidget()
        l.addWidget(self.lst)
        hint = QLabel("Doble clic para volver a ese punto. Nada se pierde hasta que hagas una acción nueva.")
        hint.setWordWrap(True)
        l.addWidget(hint)
        self.lst.itemActivated.connect(self._go)
        self.lst.itemDoubleClicked.connect(self._go)
        self.refresh()

    def refresh(self):
        d = self.doc
        states = list(d.past) + [d._snapshot()] + list(reversed(d.future))
        idx = len(d.past)
        self.lst.clear()
        for i in range(len(states) - 1, -1, -1):
            label = describe_change(states[i - 1] if i else None, states[i])
            it = QListWidgetItem(f"{i:>3}   {label}" + ("      ← actual" if i == idx else ""))
            it.setData(Qt.UserRole, i)
            if i == idx:
                f = it.font(); f.setBold(True); it.setFont(f)
            elif i > idx:
                it.setForeground(Qt.gray)
            self.lst.addItem(it)

    def _go(self, it):
        self.doc.jump(it.data(Qt.UserRole))
        self.refresh()
