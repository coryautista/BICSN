"""Auditoria: eventos del expediente y exportacion generada por el backend."""

from __future__ import annotations

import json

from PySide6.QtWidgets import (
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from ...api.models import Expediente
from ...ui.components import aviso, tarjeta
from ...ui.context import ContextoApp


class PaginaAuditoria(QWidget):
    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        self._expediente: Expediente | None = None

        layout = QVBoxLayout(self)
        layout.setSpacing(12)
        titulo = QLabel("Auditoría")
        titulo.setObjectName("encabezado")
        layout.addWidget(titulo)

        buscar, bl = tarjeta("Eventos del expediente", "La exportación la genera esta aplicación solo con lo visible en pantalla.")
        fila_buscar = QHBoxLayout()
        self.uuid_txt = QLineEdit()
        self.uuid_txt.setPlaceholderText("UUID de la operación")
        self.uuid_txt.setObjectName("mono")
        cargar = QPushButton("Cargar eventos")
        cargar.setObjectName("primario")
        cargar.clicked.connect(lambda: self.cargar(self.uuid_txt.text().strip()))
        fila_buscar.addWidget(self.uuid_txt, 1)
        fila_buscar.addWidget(cargar)
        bl.addLayout(fila_buscar)
        layout.addWidget(buscar)

        self.tabla = QTableWidget(0, 5)
        self.tabla.setHorizontalHeaderLabels(["Fecha", "Evento", "Actor", "Detalle", "Hash"])
        self.tabla.horizontalHeader().setStretchLastSection(True)
        self.tabla.setEditTriggers(self.tabla.EditTrigger.NoEditTriggers)
        layout.addWidget(self.tabla, 1)

        botones = QHBoxLayout()
        self.exportar_btn = QPushButton("Exportar evidencia (JSON)")
        self.exportar_btn.clicked.connect(self._exportar)
        botones.addWidget(self.exportar_btn)
        botones.addStretch(1)
        layout.addLayout(botones)

        self.estado_lbl = aviso("")
        layout.addWidget(self.estado_lbl)

    def al_mostrar(self) -> None:
        self.estado_lbl.setText("")

    def cargar(self, uuid: str) -> None:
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
        self.tabla.setRowCount(len(expediente.eventos))
        for idx, ev in enumerate(expediente.eventos):
            self.tabla.setItem(idx, 0, QTableWidgetItem(ev.fecha_creacion))
            self.tabla.setItem(idx, 1, QTableWidgetItem(ev.tipo_evento))
            self.tabla.setItem(idx, 2, QTableWidgetItem(ev.actor))
            self.tabla.setItem(idx, 3, QTableWidgetItem(ev.detalle or ""))
            self.tabla.setItem(idx, 4, QTableWidgetItem(ev.evidencia_hash or ""))
        self.tabla.resizeColumnsToContents()

    def _exportar(self) -> None:
        if not self._expediente:
            QMessageBox.warning(self, "Exportar", "Cargue primero un expediente.")
            return
        ruta, _ = QFileDialog.getSaveFileName(
            self, "Exportar evidencia", f"ajuste_{self._expediente.operacion.operacion_uuid}.json", "JSON (*.json)"
        )
        if not ruta:
            return
        op = self._expediente.operacion
        contenido = {
            "operacion_uuid": op.operacion_uuid,
            "tipo": op.tipo_operacion,
            "ambiente": op.ambiente,
            "base_sql": op.base_sql,
            "periodo": op.periodo,
            "organica": op.organica,
            "afiliado_id": op.afiliado_id,
            "movimiento_id": op.movimiento_id,
            "motivo": op.motivo,
            "ticket": op.ticket,
            "actor": op.actor,
            "estado_actual": op.estado_actual,
            "eventos": [
                {
                    "tipo": e.tipo_evento,
                    "detalle": e.detalle,
                    "actor": e.actor,
                    "fecha": e.fecha_creacion,
                    "hash": e.evidencia_hash,
                }
                for e in self._expediente.eventos
            ],
        }
        try:
            with open(ruta, "w", encoding="utf-8") as fh:
                json.dump(contenido, fh, ensure_ascii=False, indent=2)
        except OSError as exc:
            QMessageBox.critical(self, "Exportar", f"No se pudo escribir el archivo: {exc}")
            return
        QMessageBox.information(self, "Exportar", f"Evidencia guardada en:\n{ruta}\n\nGuarde el archivo en almacenamiento institucional cifrado.")
