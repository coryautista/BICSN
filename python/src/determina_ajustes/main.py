"""Punto de entrada de la aplicacion de escritorio."""

from __future__ import annotations

import sys

from PySide6.QtWidgets import QApplication, QMessageBox

from .config import APP_NOMBRE, APP_VERSION
from .features.auditoria.page import PaginaAuditoria
from .features.bajas.page import PaginaBajas
from .features.conexion.page import PaginaConexion
from .features.inicio.page import PaginaResumen
from .features.operaciones.page import PaginaOperaciones
from .features.pendientes.page import PaginaPendientes
from .features.sesion.page import PaginaSesion
from .ui.context import ContextoApp
from .ui.shell import VentanaPrincipal


def construir() -> tuple[QApplication, VentanaPrincipal, ContextoApp]:
    app = QApplication.instance() or QApplication(sys.argv)
    app.setApplicationName(APP_NOMBRE)
    app.setApplicationVersion(APP_VERSION)
    app.setOrganizationName("ISSSSPEA")
    ctx = ContextoApp()

    ventana = VentanaPrincipal(ctx)
    resumen = PaginaResumen(ctx)
    bajas = PaginaBajas(ctx)
    operaciones = PaginaOperaciones(ctx)
    pendientes = PaginaPendientes(ctx)
    auditoria = PaginaAuditoria(ctx)
    conexion = PaginaConexion(ctx)
    sesion = PaginaSesion(ctx)

    resumen.navegar = ventana.mostrar
    bajas.operacion_creada.connect(lambda uid: (operaciones.buscar(uid), ventana.mostrar("operaciones")))
    pendientes.ver_operacion = lambda uid: (operaciones.buscar(uid), ventana.mostrar("operaciones"))

    for clave, pagina in [
        ("resumen", resumen),
        ("bajas", bajas),
        ("operaciones", operaciones),
        ("pendientes", pendientes),
        ("auditoria", auditoria),
        ("conexion", conexion),
        ("sesion", sesion),
    ]:
        ventana.registrar_pagina(clave, pagina)

    ctx.sesion.sesion_cambiada.connect(lambda: ventana._actualizar_estado())
    ventana._actualizar_estado()
    ventana.mostrar("resumen")
    ctx.sesion.restaurar(ctx.ambiente_clave)
    if not ctx.sesion.token:
        ventana.mostrar("sesion")
    return app, ventana, ctx


def main() -> int:
    if "--smoke" in sys.argv:
        import os

        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    try:
        app, ventana, _ctx = construir()
    except Exception as exc:  # noqa: BLE001 - error visible al operador
        if "--smoke" in sys.argv:
            print(f"SMOKE_FAIL: {exc}")
            return 1
        QMessageBox.critical(None, APP_NOMBRE, f"No se pudo iniciar la aplicación:\n{exc}")
        return 1
    if "--smoke" in sys.argv:
        print("SMOKE_OK")
        return 0
    ventana.show()
    return app.exec()


if __name__ == "__main__":
    raise SystemExit(main())
