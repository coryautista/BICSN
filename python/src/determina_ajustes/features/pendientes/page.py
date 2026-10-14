"""Expedientes en seguimiento local con estado Firebird pendiente."""

from __future__ import annotations

from PySide6.QtWidgets import (
    QHBoxLayout,
    QLabel,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QVBoxLayout,
    QWidget,
)

from ...domain.states import color_estado, etiqueta_estado
from ...ui.components import aviso, tarjeta
from ...ui.context import ContextoApp


class PaginaPendientes(QWidget):
    ver_operacion = None  # Callable[[str], None], asignado desde main

    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        self._filas: list[tuple[str, str, str]] = []

        layout = QVBoxLayout(self)
        layout.setSpacing(12)
        titulo = QLabel("Pendientes Firebird")
        titulo.setObjectName("encabezado")
        layout.addWidget(titulo)

        marco, contenido = tarjeta(
            "Seguimiento local",
            "Los UUID se guardan solo en este equipo. Consulte cada expediente para ver su estado actual.",
        )
        botones = QHBoxLayout()
        self.actualizar_btn = QPushButton("Actualizar estados")
        self.actualizar_btn.setObjectName("primario")
        self.actualizar_btn.clicked.connect(self._actualizar)
        botones.addWidget(self.actualizar_btn)
        botones.addStretch(1)
        contenido.addLayout(botones)
        layout.addWidget(marco)

        self.tabla = QTableWidget(0, 4)
        self.tabla.setHorizontalHeaderLabels(["UUID", "Estado", "Actor", "Acción"])
        self.tabla.horizontalHeader().setStretchLastSection(True)
        self.tabla.setSelectionBehavior(self.tabla.SelectionBehavior.SelectRows)
        self.tabla.setEditTriggers(self.tabla.EditTrigger.NoEditTriggers)
        layout.addWidget(self.tabla, 1)

        self.estado_lbl = aviso("")
        layout.addWidget(self.estado_lbl)

    def al_mostrar(self) -> None:
        self._pintar_local()
        self.estado_lbl.setText("")

    def _pintar_local(self) -> None:
        uuids = self.ctx.lista_seguimiento()
        self.tabla.setRowCount(len(uuids))
        for idx, uid in enumerate(uuids):
            self.tabla.setItem(idx, 0, QTableWidgetItem(uid))
            self.tabla.setItem(idx, 1, QTableWidgetItem("sin consultar"))
            self.tabla.setItem(idx, 2, QTableWidgetItem("—"))
            cont = QWidget()
            fila_btns = QHBoxLayout(cont)
            fila_btns.setContentsMargins(0, 0, 0, 0)
            ver = QPushButton("Ver")
            ver.clicked.connect(lambda _=False, u=uid: self.ver_operacion(u) if self.ver_operacion else None)
            quitar = QPushButton("Quitar")
            quitar.clicked.connect(lambda _=False, u=uid: (self.ctx.quitar_seguimiento(u), self._pintar_local()))
            fila_btns.addWidget(ver)
            fila_btns.addWidget(quitar)
            self.tabla.setCellWidget(idx, 3, cont)
        self.tabla.resizeColumnsToContents()

    def _actualizar(self) -> None:
        token = self.ctx.sesion.token
        if not token:
            self.estado_lbl.setText("Inicie sesión primero.")
            return
        uuids = self.ctx.lista_seguimiento()
        if not uuids:
            self.estado_lbl.setText("No hay expedientes en seguimiento.")
            return
        self.actualizar_btn.setEnabled(False)
        cliente = self.ctx.cliente()

        def trabajo():
            resultados = []
            for uid in uuids:
                try:
                    exp = cliente.obtener_operacion(token, uid)
                    resultados.append((uid, exp.operacion.estado_actual, exp.operacion.actor, None))
                except Exception as exc:  # noqa: BLE001 - se muestra por fila
                    resultados.append((uid, "ERROR", "", f"{getattr(exc, 'code', 'ERROR')}: {exc}"))
            return resultados

        def ok(resultados: list) -> None:
            self.actualizar_btn.setEnabled(True)
            self._filas = [(u, e, a) for u, e, a, _ in resultados]
            self.tabla.setRowCount(len(resultados))
            for idx, (uid, estado, actor, err) in enumerate(resultados):
                self.tabla.setItem(idx, 0, QTableWidgetItem(uid))
                etiqueta = etiqueta_estado(estado) if not err else err
                celda = QTableWidgetItem(etiqueta)
                if not err:
                    celda.setForeground(color_estado(estado))
                self.tabla.setItem(idx, 1, celda)
                self.tabla.setItem(idx, 2, QTableWidgetItem(actor))
                ver = QPushButton("Ver")
                ver.clicked.connect(lambda _=False, u=uid: self.ver_operacion(u) if self.ver_operacion else None)
                self.tabla.setCellWidget(idx, 3, ver)
            self.tabla.resizeColumnsToContents()
            pendientes = sum(1 for _, e, _, err in resultados if not err and e == "SQL_REVERTIDO_FIREBIRD_PENDIENTE")
            self.estado_lbl.setText(f"{len(resultados)} expediente(s) · {pendientes} con Firebird pendiente.")

        def error(codigo: str, mensaje: str) -> None:
            self.actualizar_btn.setEnabled(True)
            self.estado_lbl.setText(f"[{codigo}] {mensaje}")

        self.ctx.tareas.ejecutar(trabajo, ok, error, self)
