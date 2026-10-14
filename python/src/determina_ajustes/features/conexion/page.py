"""Pagina de conexion: ambiente, URLs y salud del servicio."""

from __future__ import annotations

from PySide6.QtWidgets import (
    QComboBox,
    QFormLayout,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from ...config import AMBIENTES
from ...ui.components import aviso, fila, tarjeta
from ...ui.context import ContextoApp


class PaginaConexion(QWidget):
    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        layout = QVBoxLayout(self)
        layout.setSpacing(12)

        titulo = QLabel("Conexión")
        titulo.setObjectName("encabezado")
        layout.addWidget(titulo)

        marco, contenido = tarjeta("Servicio BICSN", "Solo cambie el ambiente con autorización; al cambiar se cierra la sesión.")
        form = QFormLayout()
        self.ambiente_cbo = QComboBox()
        for amb in AMBIENTES:
            self.ambiente_cbo.addItem(amb.nombre, amb.clave)
        form.addRow("Ambiente:", self.ambiente_cbo)
        contenido.addLayout(form)

        self.detalle = QVBoxLayout()
        contenido.addLayout(self.detalle)

        botones = QHBoxLayout()
        self.guardar_btn = QPushButton("Guardar ambiente")
        self.guardar_btn.clicked.connect(self._guardar)
        self.salud_btn = QPushButton("Probar salud (/health)")
        self.salud_btn.setObjectName("primario")
        self.salud_btn.clicked.connect(self._probar)
        botones.addWidget(self.guardar_btn)
        botones.addWidget(self.salud_btn)
        botones.addStretch(1)
        contenido.addLayout(botones)
        layout.addWidget(marco)

        self.estado_lbl = aviso("")
        layout.addWidget(self.estado_lbl)
        layout.addStretch(1)

    def al_mostrar(self) -> None:
        amb = self.ctx.ambiente
        idx = self.ambiente_cbo.findData(amb.clave)
        if idx >= 0:
            self.ambiente_cbo.setCurrentIndex(idx)
        self._pintar_detalle()
        self.estado_lbl.setText("")

    def _pintar_detalle(self) -> None:
        while self.detalle.count():
            hijo = self.detalle.takeAt(0).widget()
            if hijo:
                hijo.deleteLater()
        amb = self.ctx.ambiente
        self.detalle.addWidget(fila("URL base:", amb.base_url, mono=True))
        self.detalle.addWidget(fila("Base SQL:", amb.base_sql, mono=True))
        self.detalle.addWidget(fila("Firebird esperado:", amb.firebird_destino, mono=True))

    def _guardar(self) -> None:
        self.ctx.fijar_ambiente(str(self.ambiente_cbo.currentData()))
        self._pintar_detalle()
        self.estado_lbl.setText(f"Ambiente activo: {self.ctx.ambiente.nombre}. Sesión anterior cerrada si existía.")

    def _probar(self) -> None:
        self.salud_btn.setEnabled(False)
        cliente = self.ctx.cliente()

        def ok(data: dict) -> None:
            self.salud_btn.setEnabled(True)
            self.estado_lbl.setText(f"Servicio saludable: {data}")

        def error(codigo: str, mensaje: str) -> None:
            self.salud_btn.setEnabled(True)
            self.estado_lbl.setText(f"[{codigo}] {mensaje}")

        self.ctx.tareas.ejecutar(cliente.health, ok, error, self)
