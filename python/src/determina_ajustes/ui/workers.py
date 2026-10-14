"""Ejecucion de llamadas de red en hilos para no congelar la interfaz."""

from __future__ import annotations

from typing import Any, Callable

from PySide6.QtCore import QObject, QRunnable, QThreadPool, Signal


class _SenalesWorker(QObject):
    terminado = Signal(object)
    error = Signal(str, str)


class _Worker(QRunnable):
    def __init__(self, funcion: Callable[[], Any]):
        super().__init__()
        self._funcion = funcion
        self.senales = _SenalesWorker()

    def run(self) -> None:  # noqa: D102 - ejecutado por QThreadPool
        try:
            self.senales.terminado.emit(self._funcion())
        except Exception as exc:  # noqa: BLE001 - se reporta a la UI
            codigo = getattr(exc, "code", "ERROR")
            self.senales.error.emit(str(codigo), str(exc))


class GestorTareas:
    def __init__(self) -> None:
        self._pool = QThreadPool.globalInstance()

    def ejecutar(
        self,
        funcion: Callable[[], Any],
        al_terminar: Callable[[Any], None],
        al_error: Callable[[str, str], None],
        padre: QObject,
    ) -> None:
        worker = _Worker(funcion)
        worker.setAutoDelete(True)
        worker.senales.terminado.connect(al_terminar)
        worker.senales.error.connect(al_error)
        # Anclar el worker al padre para evitar que el GC lo destruya.
        worker.setParent(padre)
        self._pool.start(worker)
