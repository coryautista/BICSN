"""Seguimiento de expedientes por UUID con linea de tiempo de eventos."""

from __future__ import annotations

from PySide6.QtWidgets import (
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from ...api.models import Expediente
from ...domain.states import color_estado, etiqueta_estado
from ...ui.components import aviso, fila, insignia, tarjeta
from ...ui.context import ContextoApp


class PaginaOperaciones(QWidget):
    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        self._expediente: Expediente | None = None

        layout = QVBoxLayout(self)
        layout.setSpacing(12)
        titulo = QLabel("Operaciones")
        titulo.setObjectName("encabezado")
        layout.addWidget(titulo)

        buscar, bl = tarjeta("Buscar expediente", "Ingrese el UUID de la operación.")
        fila_buscar = QHBoxLayout()
        self.uuid_txt = QLineEdit()
        self.uuid_txt.setPlaceholderText("xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx")
        self.uuid_txt.setObjectName("mono")
        buscar_btn = QPushButton("Buscar")
        buscar_btn.setObjectName("primario")
        buscar_btn.clicked.connect(lambda: self.buscar(self.uuid_txt.text().strip()))
        fila_buscar.addWidget(self.uuid_txt, 1)
        fila_buscar.addWidget(buscar_btn)
        bl.addLayout(fila_buscar)
        layout.addWidget(buscar)

        detalle, self.detalle_layout = tarjeta("Detalle", "")
        layout.addWidget(detalle, 2)

        self.estado_lbl = aviso("")
        layout.addWidget(self.estado_lbl)

    def al_mostrar(self) -> None:
        self.estado_lbl.setText("")

    def buscar(self, uuid: str) -> None:
        if not uuid:
            self.estado_lbl.setText("Capture un UUID.")
            return
        token = self.ctx.sesion.token
        if not token:
            self.estado_lbl.setText("Inicie sesión primero.")
            return
        self.uuid_txt.setText(uuid)
        cliente = self.ctx.cliente()

        def ok(expediente: Expediente) -> None:
            self._expediente = expediente
            self._pintar(expediente)
            self.estado_lbl.setText("")

        def error(codigo: str, mensaje: str) -> None:
            self.estado_lbl.setText(f"[{codigo}] {mensaje}")

        self.ctx.tareas.ejecutar(lambda: cliente.obtener_operacion(token, uuid), ok, error, self)

    def _pintar(self, expediente: Expediente) -> None:
        while self.detalle_layout.count():
            hijo = self.detalle_layout.takeAt(0).widget()
            if hijo:
                hijo.deleteLater()
        op = expediente.operacion
        cabecera = QHBoxLayout()
        cabecera.addWidget(insignia(etiqueta_estado(op.estado_actual), color_estado(op.estado_actual)))
        cabecera.addStretch(1)
        refrescar = QPushButton("Actualizar")
        refrescar.clicked.connect(lambda: self.buscar(op.operacion_uuid))
        seguir = QPushButton("Agregar a seguimiento")
        seguir.clicked.connect(lambda: self.ctx.agregar_seguimiento(op.operacion_uuid))
        cabecera.addWidget(refrescar)
        cabecera.addWidget(seguir)
        self.detalle_layout.addLayout(cabecera)
        self.detalle_layout.addWidget(fila("UUID:", op.operacion_uuid, mono=True))
        self.detalle_layout.addWidget(fila("Tipo / ambiente:", f"{op.tipo_operacion} · {op.ambiente}"))
        self.detalle_layout.addWidget(fila("Periodo / orgánica:", f"{op.periodo} · {op.organica}"))
        self.detalle_layout.addWidget(
            fila("Afiliado / movimiento:", f"{op.afiliado_id} / {op.movimiento_id}")
        )
        self.detalle_layout.addWidget(fila("Ticket / actor:", f"{op.ticket} · {op.actor}"))
        linea = QListWidget()
        linea.setObjectName("lineaTiempo")
        for evento in expediente.eventos:
            marca = "●" if evento.tipo_evento not in ("FALLIDA",) else "✖"
            item = QListWidgetItem(
                f"{marca} {evento.fecha_creacion} — {evento.tipo_evento}\n    {evento.actor} · {evento.detalle or ''}"
            )
            linea.addItem(item)
        self.detalle_layout.addWidget(QLabel("<b>Línea de tiempo</b>"))
        self.detalle_layout.addWidget(linea, 1)
