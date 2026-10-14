"""Contexto compartido de la aplicacion (sin secretos en disco salvo el llavero)."""

from __future__ import annotations

from PySide6.QtCore import QObject, QSettings

from ..api.client import BicsnClient
from ..api.session import SessionManager
from ..config import AMBIENTE_POR_CLAVE
from .workers import GestorTareas


class ContextoApp(QObject):
    def __init__(self, parent: QObject | None = None):
        super().__init__(parent)
        self.ajustes = QSettings("ISSSSPEA", "DeterminaAjustes")
        self.sesion = SessionManager(self)
        self.tareas = GestorTareas()
        self._clientes: dict[str, BicsnClient] = {}
        if not self.ajustes.value("ambiente", None):
            self.ajustes.setValue("ambiente", "calidad")

    @property
    def ambiente_clave(self) -> str:
        clave = str(self.ajustes.value("ambiente", "calidad"))
        return clave if clave in AMBIENTE_POR_CLAVE else "calidad"

    def fijar_ambiente(self, clave: str) -> None:
        anterior = self.sesion.ambiente
        self.ajustes.setValue("ambiente", clave)
        if anterior and anterior != clave:
            self.sesion.cerrar(anterior)

    @property
    def ambiente(self):
        return AMBIENTE_POR_CLAVE[self.ambiente_clave]

    def cliente(self) -> BicsnClient:
        base = self.ambiente.base_url
        if base not in self._clientes:
            self._clientes[base] = BicsnClient(base)
        return self._clientes[base]

    def lista_seguimiento(self) -> list[str]:
        valor = self.ajustes.value("seguimiento", [])
        return [str(v) for v in valor] if isinstance(valor, list) else []

    def agregar_seguimiento(self, uuid: str) -> None:
        actual = self.lista_seguimiento()
        if uuid not in actual:
            actual.append(uuid)
            self.ajustes.setValue("seguimiento", actual)

    def quitar_seguimiento(self, uuid: str) -> None:
        self.ajustes.setValue("seguimiento", [u for u in self.lista_seguimiento() if u != uuid])
