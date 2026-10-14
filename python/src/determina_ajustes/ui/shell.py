"""Ventana principal: menu lateral izquierdo y area de trabajo derecha."""

from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import (
    QHBoxLayout,
    QLabel,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QMessageBox,
    QStackedWidget,
    QVBoxLayout,
    QWidget,
)

from ..config import APP_NOMBRE, APP_VERSION, ROL_REQUERIDO
from .context import ContextoApp
from .theme import AZUL_PETROLEO, estilo_alerta_produccion, hoja_estilo

MENU = [
    ("__grupo__", "DETERMINA / AJUSTES"),
    ("resumen", "Resumen"),
    ("bajas", "Reversión de bajas"),
    ("operaciones", "Operaciones"),
    ("pendientes", "Pendientes Firebird"),
    ("auditoria", "Auditoría"),
    ("__grupo__", "SISTEMA"),
    ("conexion", "Conexión"),
    ("sesion", "Sesión"),
]


class VentanaPrincipal(QMainWindow):
    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        self.setWindowTitle(f"{APP_NOMBRE} {APP_VERSION}")
        self.resize(1280, 800)
        self.setStyleSheet(hoja_estilo())

        raiz = QWidget()
        self.setCentralWidget(raiz)
        layout = QHBoxLayout(raiz)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)

        lateral = QWidget()
        lateral.setFixedWidth(260)
        lateral.setStyleSheet(f"background: {AZUL_PETROLEO};")
        col = QVBoxLayout(lateral)
        col.setContentsMargins(0, 8, 0, 8)
        col.setSpacing(0)

        self.menu = QListWidget()
        self.menu.setObjectName("menuLateral")
        self.menu.setFocusPolicy(Qt.FocusPolicy.NoFocus)
        for clave, texto in MENU:
            item = QListWidgetItem(texto)
            if clave == "__grupo__":
                item.setFlags(Qt.ItemFlag.NoItemFlags)
                item.setText(f"  {texto}")
                fuente = item.font()
                fuente.setBold(True)
                fuente.setPointSize(9)
                item.setFont(fuente)
            else:
                item.setData(Qt.ItemDataRole.UserRole, clave)
            self.menu.addItem(item)
        self.menu.currentRowChanged.connect(self._al_cambiar_pagina)
        col.addWidget(self.menu, 1)

        self.estado_lbl = QLabel()
        self.estado_lbl.setObjectName("estadoMenu")
        self.estado_lbl.setWordWrap(True)
        col.addWidget(self.estado_lbl)

        layout.addWidget(lateral)

        centro = QWidget()
        centro.setObjectName("areaTrabajo")
        centro_layout = QVBoxLayout(centro)
        centro_layout.setContentsMargins(18, 14, 18, 14)
        self.alerta_prod = QLabel("AMBIENTE: PRODUCCIÓN — toda escritura queda auditada")
        self.alerta_prod.setStyleSheet(estilo_alerta_produccion(True))
        self.alerta_prod.setVisible(False)
        centro_layout.addWidget(self.alerta_prod)
        self.paginas = QStackedWidget()
        centro_layout.addWidget(self.paginas, 1)
        layout.addWidget(centro, 1)

        self._paginas: dict[str, QWidget] = {}
        self._claves: list[str] = []
        ctx.sesion.sesion_cambiada.connect(self._actualizar_estado)

    def registrar_pagina(self, clave: str, pagina: QWidget) -> None:
        self._paginas[clave] = pagina
        self.paginas.addWidget(pagina)

    def mostrar(self, clave: str) -> None:
        pagina = self._paginas.get(clave)
        if pagina is None:
            return
        self.paginas.setCurrentWidget(pagina)
        for fila in range(self.menu.count()):
            item = self.menu.item(fila)
            if item.data(Qt.ItemDataRole.UserRole) == clave:
                self.menu.setCurrentRow(fila)
                break
        if hasattr(pagina, "al_mostrar"):
            pagina.al_mostrar()

    def _al_cambiar_pagina(self, fila: int) -> None:
        item = self.menu.item(fila)
        if item is None:
            return
        clave = item.data(Qt.ItemDataRole.UserRole)
        if not clave:
            return
        if clave in ("bajas", "operaciones", "pendientes", "auditoria") and not self._acceso_ajustes():
            QMessageBox.warning(
                self,
                "Acceso restringido",
                f"Se requiere el rol «{ROL_REQUERIDO}» y sesión vigente para esta sección.",
            )
            self.mostrar("sesion")
            return
        pagina = self._paginas.get(clave)
        if pagina is not None:
            self.paginas.setCurrentWidget(pagina)
            if hasattr(pagina, "al_mostrar"):
                pagina.al_mostrar()

    def _acceso_ajustes(self) -> bool:
        sesion = self.ctx.sesion
        return bool(sesion.token) and sesion.tiene_rol(ROL_REQUERIDO)

    def _actualizar_estado(self) -> None:
        amb = self.ctx.ambiente
        sesion = self.ctx.sesion
        self.alerta_prod.setVisible(amb.clave == "produccion")
        if sesion.token:
            mins = sesion.segundos_restantes() // 60
            roles = ", ".join(sesion.roles) if sesion.roles else "sin roles"
            self.estado_lbl.setText(
                f"Ambiente: {amb.nombre}\nUsuario: {sesion.usuario}\nRoles: {roles}\nSesión: ~{mins} min"
            )
        else:
            self.estado_lbl.setText(f"Ambiente: {amb.nombre}\nSin sesión iniciada")
