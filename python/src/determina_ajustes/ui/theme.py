"""Tema visual 'Bitácora de Operaciones' (ver python/DESIGN.md)."""

from __future__ import annotations

AZUL_PETROLEO = "#0f2a3a"
AZUL_PETROLEO_CLARO = "#16394f"
SUPERFICIE = "#eef1f3"
TARJETA = "#fdfcf9"
TEXTO = "#1c2430"
TEXTO_SUAVE = "#5f6b7a"
PRIMARIO = "#0e9b8b"
AMBAR = "#b7791f"
ROJO_OXIDO = "#a83a2a"
AZUL_INFO = "#1d6fd1"
BORDE = "#c8d0d8"

FUENTE_UI = "Segoe UI, Verdana, sans-serif"
FUENTE_MONO = "Consolas, 'Cascadia Mono', monospace"


def hoja_estilo() -> str:
    return f"""
    QWidget {{ font-family: {FUENTE_UI}; font-size: 13px; color: {TEXTO}; }}
    QMainWindow, QWidget#areaTrabajo {{ background: {SUPERFICIE}; }}
    QListWidget#menuLateral {{
        background: {AZUL_PETROLEO}; border: none; outline: none;
        font-size: 13px; padding: 8px 4px;
    }}
    QListWidget#menuLateral::item {{
        color: #cfe0ea; padding: 10px 12px; margin: 2px 6px; border-radius: 6px;
        border-left: 3px solid transparent;
    }}
    QListWidget#menuLateral::item:selected {{
        background: {AZUL_PETROLEO_CLARO}; color: #ffffff;
        border-left: 3px solid {PRIMARIO}; font-weight: bold;
    }}
    QListWidget#menuLateral::item:hover {{ background: #1a3245; }}
    QLabel#tituloMenu {{ color: #8fb4c7; font-size: 11px; font-weight: bold; padding: 10px 12px 2px 12px; }}
    QLabel#estadoMenu {{ color: #cfe0ea; font-size: 11px; padding: 6px 12px; }}
    QFrame#tarjeta {{
        background: {TARJETA}; border: 1px solid {BORDE}; border-radius: 8px;
    }}
    QLabel#encabezado {{ font-size: 17px; font-weight: bold; }}
    QLabel#subtitulo {{ color: {TEXTO_SUAVE}; font-size: 12px; }}
    QLabel#mono {{ font-family: {FUENTE_MONO}; font-size: 12px; }}
    QLineEdit, QComboBox, QSpinBox, QTextEdit {{
        background: #ffffff; border: 1px solid {BORDE}; border-radius: 6px; padding: 7px;
    }}
    QLineEdit:focus, QComboBox:focus, QTextEdit:focus {{ border: 1px solid {PRIMARIO}; }}
    QPushButton {{
        background: #ffffff; border: 1px solid {BORDE}; border-radius: 6px; padding: 8px 14px;
    }}
    QPushButton:hover {{ border: 1px solid {PRIMARIO}; }}
    QPushButton#primario {{ background: {PRIMARIO}; color: #ffffff; border: none; font-weight: bold; }}
    QPushButton#primario:disabled {{ background: #9db8b4; }}
    QPushButton#peligro {{ background: {ROJO_OXIDO}; color: #ffffff; border: none; font-weight: bold; }}
    QPushButton#peligro:disabled {{ background: #c9a39b; }}
    QTableWidget {{ background: #ffffff; border: 1px solid {BORDE}; border-radius: 6px; gridline-color: {BORDE}; }}
    QHeaderView::section {{ background: {AZUL_PETROLEO}; color: #ffffff; padding: 6px; border: none; }}
    QListWidget#lineaTiempo {{ background: transparent; border: none; outline: none; }}
    QListWidget#lineaTiempo::item {{ padding: 6px 4px; }}
    QProgressBar {{ border: 1px solid {BORDE}; border-radius: 6px; background: #ffffff; height: 14px; text-align: center; }}
    QProgressBar::chunk {{ background: {PRIMARIO}; border-radius: 6px; }}
    """


def estilo_insignia(color_fondo: str) -> str:
    return (
        f"background: {color_fondo}; color: #ffffff; font-weight: bold; font-size: 12px; "
        "padding: 4px 10px; border-radius: 6px;"
    )


def estilo_alerta_produccion(activo: bool) -> str:
    if not activo:
        return ""
    return (
        f"background: {ROJO_OXIDO}; color: #ffffff; font-weight: bold; "
        "padding: 6px 10px; border-radius: 6px;"
    )
