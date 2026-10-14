"""Pagina de resumen: estado general y accesos directos."""

from __future__ import annotations

from PySide6.QtWidgets import QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from ...ui.components import fila, tarjeta
from ...ui.context import ContextoApp


class PaginaResumen(QWidget):
    navegar = None  # se asigna desde main: Callable[[str], None]

    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        layout = QVBoxLayout(self)
        layout.setSpacing(12)

        titulo = QLabel("Resumen")
        titulo.setObjectName("encabezado")
        layout.addWidget(titulo)

        marco, contenido = tarjeta("Estado del servicio", "")
        self.estado_layout = QVBoxLayout()
        contenido.addLayout(self.estado_layout)
        layout.addWidget(marco)

        accesos, accesos_layout = tarjeta("Accesos directos", "")
        botones = QHBoxLayout()
        for clave, texto in [
            ("bajas", "Reversión de bajas"),
            ("operaciones", "Seguir operación"),
            ("sesion", "Sesión"),
        ]:
            btn = QPushButton(texto)
            btn.clicked.connect(lambda _=False, c=clave: self.navegar(c) if self.navegar else None)
            botones.addWidget(btn)
        botones.addStretch(1)
        accesos_layout.addLayout(botones)
        layout.addWidget(accesos)
        layout.addStretch(1)

    def al_mostrar(self) -> None:
        while self.estado_layout.count():
            hijo = self.estado_layout.takeAt(0).widget()
            if hijo:
                hijo.deleteLater()
        amb = self.ctx.ambiente
        sesion = self.ctx.sesion
        self.estado_layout.addWidget(fila("Ambiente:", f"{amb.nombre} · {amb.base_url}"))
        self.estado_layout.addWidget(fila("Base SQL:", amb.base_sql, mono=True))
        if sesion.token:
            mins = sesion.segundos_restantes() // 60
            self.estado_layout.addWidget(fila("Sesión:", f"{sesion.usuario} · ~{mins} min restantes"))
            self.estado_layout.addWidget(fila("Roles:", ", ".join(sesion.roles) or "—"))
        else:
            self.estado_layout.addWidget(fila("Sesión:", "No iniciada — vaya a Sesión"))
