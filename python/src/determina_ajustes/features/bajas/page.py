"""Flujo de reversion de bajas: localizar, preview, confirmar y seguimiento."""

from __future__ import annotations

import uuid

from PySide6.QtCore import Signal
from PySide6.QtWidgets import (
    QCheckBox,
    QComboBox,
    QFormLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from ...api.models import BajaCandidato, PreviewReversion
from ...domain.states import color_estado, etiqueta_estado
from ...ui.components import aviso, fila, insignia, tarjeta
from ...ui.context import ContextoApp
from ...ui.theme import ROJO_OXIDO


class PaginaBajas(QWidget):
    operacion_creada = Signal(str)

    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        self._resultados: list[BajaCandidato] = []
        self._preview_data: PreviewReversion | None = None
        self._seleccion: BajaCandidato | None = None

        layout = QVBoxLayout(self)
        layout.setSpacing(12)
        titulo = QLabel("Reversión de bajas")
        titulo.setObjectName("encabezado")
        layout.addWidget(titulo)

        # Paso 1: localizar
        paso1, p1 = tarjeta("Paso 1 · Localizar la baja", "Resuelva una identidad única antes de solicitar el preview.")
        form = QFormLayout()
        orgs = QHBoxLayout()
        self.org_txt: list[QLineEdit] = []
        for valor in ("04", "24", "01", "01"):
            txt = QLineEdit(valor)
            txt.setMaximumWidth(60)
            txt.setMaxLength(2)
            self.org_txt.append(txt)
            orgs.addWidget(txt)
        orgs.addStretch(1)
        form.addRow("Orgánica:", orgs)
        self.criterio_cbo = QComboBox()
        self.criterio_cbo.addItems(["movimientoId", "afiliadoId", "interno", "rfc"])
        self.criterio_txt = QLineEdit()
        self.criterio_txt.setPlaceholderText("valor del criterio")
        crit = QHBoxLayout()
        crit.addWidget(self.criterio_cbo)
        crit.addWidget(self.criterio_txt, 1)
        form.addRow("Criterio:", crit)
        p1.addLayout(form)
        self.buscar_btn = QPushButton("Buscar")
        self.buscar_btn.setObjectName("primario")
        self.buscar_btn.clicked.connect(self._buscar)
        p1.addWidget(self.buscar_btn)
        layout.addWidget(paso1)

        self.tabla = QTableWidget(0, 6)
        self.tabla.setHorizontalHeaderLabels(["Movimiento", "Afiliado", "Nombre", "Periodo", "EXPEDIENTE", "Acción"])
        self.tabla.horizontalHeader().setStretchLastSection(True)
        self.tabla.setSelectionBehavior(self.tabla.SelectionBehavior.SelectRows)
        self.tabla.setEditTriggers(self.tabla.EditTrigger.NoEditTriggers)
        layout.addWidget(self.tabla, 1)

        # Paso 2: preview
        self.paso2, self.p2 = tarjeta("Paso 2 · Preview (solo lectura)", "")
        self.p2_estado = QVBoxLayout()
        self.p2.addLayout(self.p2_estado)
        self.preview_btn = QPushButton("Solicitar preview")
        self.preview_btn.clicked.connect(self._preview)
        self.p2.addWidget(self.preview_btn)
        layout.addWidget(self.paso2)

        # Paso 3: confirmar
        self.paso3, self.p3 = tarjeta("Paso 3 · Confirmar y ejecutar", "")
        confirm = QFormLayout()
        self.motivo_txt = QTextEdit()
        self.motivo_txt.setMaximumHeight(70)
        self.motivo_txt.setPlaceholderText("Motivo operativo (mínimo 10 caracteres)")
        self.ticket_txt = QLineEdit()
        self.ticket_txt.setPlaceholderText("Ticket institucional")
        self.base_txt = QLineEdit()
        self.idem_txt = QLineEdit()
        self.idem_txt.setReadOnly(True)
        idem_fila = QHBoxLayout()
        idem_fila.addWidget(self.idem_txt, 1)
        regen = QPushButton("Regenerar")
        regen.clicked.connect(lambda: self.idem_txt.setText(str(uuid.uuid4())))
        idem_fila.addWidget(regen)
        confirm.addRow("Motivo:", self.motivo_txt)
        confirm.addRow("Ticket:", self.ticket_txt)
        confirm.addRow("Confirmación base SQL:", self.base_txt)
        confirm.addRow("Idempotency-Key:", idem_fila)
        self.p3.addLayout(confirm)
        self.check_fb = QCheckBox("Entiendo que la baja permanecerá activa en Firebird hasta integrar el SP (Fase 3)")
        self.p3.addWidget(self.check_fb)
        self.ejecutar_btn = QPushButton("Revertir SQL y abrir expediente")
        self.ejecutar_btn.setObjectName("peligro")
        self.ejecutar_btn.clicked.connect(self._ejecutar)
        self.p3.addWidget(self.ejecutar_btn)
        layout.addWidget(self.paso3)

        self.estado_lbl = aviso("")
        layout.addWidget(self.estado_lbl)
        self._reiniciar_pasos()

    def al_mostrar(self) -> None:
        self.base_txt.setText(self.ctx.ambiente.base_sql)
        if not self.idem_txt.text():
            self.idem_txt.setText(str(uuid.uuid4()))

    # -- paso 1 ----------------------------------------------------------------
    def _org(self) -> tuple[str, str, str, str]:
        return tuple(t.text().strip() or "01" for t in self.org_txt)  # type: ignore[return-value]

    def _buscar(self) -> None:
        criterio = self.criterio_cbo.currentText()
        valor = self.criterio_txt.text().strip()
        if not valor:
            QMessageBox.warning(self, "Buscar", "Capture el valor del criterio.")
            return
        token = self.ctx.sesion.token
        if not token:
            QMessageBox.warning(self, "Buscar", "Inicie sesión primero.")
            return
        org0, org1, org2, org3 = self._org()
        self.buscar_btn.setEnabled(False)
        cliente = self.ctx.cliente()

        def trabajo():
            return cliente.buscar_bajas(token, org0, org1, org2, org3, **{criterio: valor})

        def ok(resultados: list) -> None:
            self.buscar_btn.setEnabled(True)
            self._resultados = resultados
            self._pintar_tabla()
            self._reiniciar_pasos(mantener_tabla=True)
            self.estado_lbl.setText(f"Se encontraron {len(resultados)} candidato(s). Seleccione uno y solicite el preview.")

        def error(codigo: str, mensaje: str) -> None:
            self.buscar_btn.setEnabled(True)
            self.estado_lbl.setText(f"[{codigo}] {mensaje}")

        self.ctx.tareas.ejecutar(trabajo, ok, error, self)

    def _pintar_tabla(self) -> None:
        self.tabla.setRowCount(len(self._resultados))
        for fila_idx, cand in enumerate(self._resultados):
            self.tabla.setItem(fila_idx, 0, QTableWidgetItem(str(cand.movimiento_id)))
            self.tabla.setItem(fila_idx, 1, QTableWidgetItem(str(cand.afiliado_id)))
            self.tabla.setItem(fila_idx, 2, QTableWidgetItem(cand.nombre_enmascarado))
            self.tabla.setItem(fila_idx, 3, QTableWidgetItem(cand.periodo))
            estado = cand.operacion_estado or "—"
            self.tabla.setItem(fila_idx, 4, QTableWidgetItem(estado))
            btn = QPushButton("Preview")
            btn.clicked.connect(lambda _=False, c=cand: self._seleccionar(c))
            self.tabla.setCellWidget(fila_idx, 5, btn)
        self.tabla.resizeColumnsToContents()

    def _seleccionar(self, cand: BajaCandidato) -> None:
        self._seleccion = cand
        self._preview_data = None
        self._pintar_preview_vacio(
            f"Seleccionado movimiento {cand.movimiento_id} (afiliado {cand.afiliado_id}, periodo {cand.periodo})."
        )
        self.estado_lbl.setText("Candidato seleccionado. Solicite el preview.")

    def _reiniciar_pasos(self, mantener_tabla: bool = False) -> None:
        if not mantener_tabla:
            self.tabla.setRowCount(0)
            self._resultados = []
        self._seleccion = None
        self._preview_data = None
        self._pintar_preview_vacio("Sin preview.")

    def _pintar_preview_vacio(self, texto: str) -> None:
        while self.p2_estado.count():
            hijo = self.p2_estado.takeAt(0).widget()
            if hijo:
                hijo.deleteLater()
        self.p2_estado.addWidget(aviso(texto))

    # -- paso 2 ----------------------------------------------------------------
    def _preview(self) -> None:
        if not self._seleccion:
            QMessageBox.warning(self, "Preview", "Seleccione primero un candidato de la tabla.")
            return
        token = self.ctx.sesion.token
        if not token:
            return
        org0, org1, org2, org3 = self._org()
        mov = self._seleccion.movimiento_id
        self.preview_btn.setEnabled(False)
        cliente = self.ctx.cliente()

        def ok(preview: PreviewReversion) -> None:
            self.preview_btn.setEnabled(True)
            self._preview_data = preview
            self._pintar_preview(preview)
            self.estado_lbl.setText("Preview generado. Revise el impacto antes de confirmar.")

        def error(codigo: str, mensaje: str) -> None:
            self.preview_btn.setEnabled(True)
            self.estado_lbl.setText(f"[{codigo}] {mensaje}")

        self.ctx.tareas.ejecutar(lambda: cliente.preview_reversion(token, mov, org0, org1, org2, org3), ok, error, self)

    def _pintar_preview(self, preview: PreviewReversion) -> None:
        self._pintar_preview_vacio("")
        estado = preview.estado_actual or {}
        mov = estado.get("movimiento", {})
        nomina = estado.get("nomina")
        bitacora = estado.get("bitacora")
        self.p2_estado.addWidget(fila("Movimiento:", f"{mov.get('movimientoId')} · baja permanente · {mov.get('periodo')}"))
        self.p2_estado.addWidget(fila("Afiliado:", f"{mov.get('afiliadoId')} · estado {mov.get('numValidacion')}"))
        if isinstance(nomina, dict):
            self.p2_estado.addWidget(
                fila("Nómina:", f"detalle {nomina.get('detalleId')} · carga {nomina.get('cargaId')} · BA")
            )
        if isinstance(bitacora, dict):
            self.p2_estado.addWidget(
                fila(
                    "Bitácora:",
                    f"afectación {bitacora.get('afectacionId')} · aplicados {bitacora.get('aplicados')} · "
                    f"cancelados {bitacora.get('cancelados')}",
                )
            )
        self.p2_estado.addWidget(
            fila("Snapshots oficiales / procesos QNA:", f"{estado.get('snapshotsOficiales')} / {estado.get('procesosQna')}")
        )
        acciones = preview.acciones_propuestas or {}
        lineas = []
        for grupo, items in acciones.items():
            if isinstance(items, list):
                lineas.extend(f"[{grupo}] {i}" for i in items)
        if lineas:
            detalle = QLabel("<br>".join(f"• {l}" for l in lineas))
            detalle.setWordWrap(True)
            self.p2_estado.addWidget(detalle)
        self.p2_estado.addWidget(fila("Hash de evidencia:", preview.evidencia_hash, mono=True))
        for adv in preview.advertencias or []:
            self.p2_estado.addWidget(aviso(f"⚠ {adv}"))

    # -- paso 3 ----------------------------------------------------------------
    def _ejecutar(self) -> None:
        if not self._seleccion or not self._preview_data:
            QMessageBox.warning(self, "Ejecutar", "Genere primero el preview.")
            return
        motivo = self.motivo_txt.toPlainText().strip()
        ticket = self.ticket_txt.text().strip()
        base = self.base_txt.text().strip()
        if len(motivo) < 10:
            QMessageBox.warning(self, "Ejecutar", "El motivo requiere mínimo 10 caracteres.")
            return
        if len(ticket) < 3:
            QMessageBox.warning(self, "Ejecutar", "Capture el ticket institucional.")
            return
        if base != self.ctx.ambiente.base_sql:
            QMessageBox.warning(self, "Ejecutar", f"La confirmación debe ser exactamente «{self.ctx.ambiente.base_sql}».")
            return
        if not self.check_fb.isChecked():
            QMessageBox.warning(self, "Ejecutar", "Confirme que entiende el estado pendiente de Firebird.")
            return
        if self.ctx.ambiente.clave == "produccion":
            resp = QMessageBox.question(
                self,
                "Confirmar producción",
                "Está por escribir en PRODUCCIÓN. ¿Desea continuar?",
                QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No,
            )
            if resp != QMessageBox.StandardButton.Yes:
                return
        token = self.ctx.sesion.token
        if not token:
            return
        org0, org1, org2, org3 = self._org()
        mov = self._seleccion.movimiento_id
        idem = self.idem_txt.text().strip() or str(uuid.uuid4())
        self.ejecutar_btn.setEnabled(False)
        cliente = self.ctx.cliente()

        def trabajo():
            return cliente.revertir_sql(
                token, mov, org0, org1, org2, org3, motivo, ticket,
                self._preview_data.evidencia_hash, idem, base,
            )

        def ok(resultado) -> None:
            self.ejecutar_btn.setEnabled(True)
            self.idem_txt.setText(str(uuid.uuid4()))
            uuid_op = resultado.operacion_uuid
            self.ctx.agregar_seguimiento(uuid_op)
            self.estado_lbl.setText(f"Expediente {uuid_op} en estado {resultado.estado}.")
            QMessageBox.information(
                self, "Expediente creado",
                f"UUID: {uuid_op}\nEstado: {etiqueta_estado(resultado.estado)}\n\n"
                "Firebird queda pendiente hasta la Fase 3.",
            )
            self.operacion_creada.emit(uuid_op)

        def error(codigo: str, mensaje: str) -> None:
            self.ejecutar_btn.setEnabled(True)
            self.estado_lbl.setText(f"[{codigo}] {mensaje}")

        self.ctx.tareas.ejecutar(trabajo, ok, error, self)

    @staticmethod
    def _color_texto() -> str:
        return ROJO_OXIDO
