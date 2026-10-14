"""Pagina de sesion: ingreso, roles y cierre."""

from __future__ import annotations

from PySide6.QtWidgets import (
    QFormLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMessageBox,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from ...api.models import ApiError
from ...config import ROL_REQUERIDO
from ...ui.components import aviso, tarjeta
from ...ui.context import ContextoApp


class PaginaSesion(QWidget):
    def __init__(self, ctx: ContextoApp):
        super().__init__()
        self.ctx = ctx
        layout = QVBoxLayout(self)
        layout.setSpacing(12)

        titulo = QLabel("Sesión")
        titulo.setObjectName("encabezado")
        layout.addWidget(titulo)

        self.info_lbl = QLabel()
        self.info_lbl.setWordWrap(True)
        layout.addWidget(self.info_lbl)

        marco, form_wrap = tarjeta("Ingreso del equipo de Sistemas", "El token se guarda en el llavero del sistema, nunca en archivos.")
        form = QFormLayout()
        self.usuario_txt = QLineEdit()
        self.usuario_txt.setPlaceholderText("usuario")
        self.clave_txt = QLineEdit()
        self.clave_txt.setEchoMode(QLineEdit.EchoMode.Password)
        self.clave_txt.setPlaceholderText("contraseña")
        form.addRow("Usuario:", self.usuario_txt)
        form.addRow("Contraseña:", self.clave_txt)
        form_wrap.addLayout(form)

        botones = QHBoxLayout()
        self.entrar_btn = QPushButton("Iniciar sesión")
        self.entrar_btn.setObjectName("primario")
        self.entrar_btn.clicked.connect(self._ingresar)
        self.salir_btn = QPushButton("Cerrar sesión")
        self.salir_btn.clicked.connect(self._salir)
        botones.addWidget(self.entrar_btn)
        botones.addWidget(self.salir_btn)
        botones.addStretch(1)
        form_wrap.addLayout(botones)
        layout.addWidget(marco)

        self.estado_lbl = aviso("")
        layout.addWidget(self.estado_lbl)
        layout.addStretch(1)
        ctx.sesion.sesion_cambiada.connect(self.al_mostrar)

    def al_mostrar(self) -> None:
        sesion = self.ctx.sesion
        amb = self.ctx.ambiente
        if sesion.token:
            tiene = "SÍ" if sesion.tiene_rol(ROL_REQUERIDO) else "NO"
            self.info_lbl.setText(
                f"Ambiente: {amb.nombre} ({amb.base_url})\n"
                f"Usuario: {sesion.usuario}\nRoles: {', '.join(sesion.roles) or '—'}\n"
                f"Rol «{ROL_REQUERIDO}»: {tiene}"
            )
        else:
            self.info_lbl.setText(f"Ambiente: {amb.nombre} ({amb.base_url})\nSin sesión iniciada.")
        self.estado_lbl.setText("")

    def _ingresar(self) -> None:
        usuario = self.usuario_txt.text().strip()
        clave = self.clave_txt.text()
        if not usuario or not clave:
            QMessageBox.warning(self, "Ingreso", "Capture usuario y contraseña.")
            return
        self.entrar_btn.setEnabled(False)
        cliente = self.ctx.cliente()
        amb = self.ctx.ambiente

        def trabajo():
            data = cliente.login(usuario, clave)
            return data

        def ok(data: dict) -> None:
            self.entrar_btn.setEnabled(True)
            self.clave_txt.clear()
            d = data.get("data", data) if isinstance(data, dict) else {}
            token = d.get("accessToken", "")
            if not token:
                self.estado_lbl.setText("El servidor no devolvió un token.")
                return
            self.ctx.sesion.iniciar(amb.clave, d.get("username", usuario), token, int(d.get("accessExp", 0) or 0))
            self.al_mostrar()

        def error(codigo: str, mensaje: str) -> None:
            self.entrar_btn.setEnabled(True)
            self.estado_lbl.setText(f"[{codigo}] {mensaje}")

        self.ctx.tareas.ejecutar(trabajo, ok, error, self)

    def _salir(self) -> None:
        try:
            token = self.ctx.sesion.token
            if token:
                self.ctx.cliente().logout(token)
        finally:
            if self.ctx.sesion.ambiente:
                self.ctx.sesion.cerrar(self.ctx.sesion.ambiente)
            self.al_mostrar()
