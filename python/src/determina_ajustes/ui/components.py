"""Componentes reutilizables de la interfaz."""

from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import QFrame, QHBoxLayout, QLabel, QVBoxLayout, QWidget

from .theme import estilo_insignia


def tarjeta(titulo: str, subtitulo: str = "") -> tuple[QFrame, QVBoxLayout]:
    marco = QFrame()
    marco.setObjectName("tarjeta")
    layout = QVBoxLayout(marco)
    layout.setContentsMargins(14, 12, 14, 12)
    layout.setSpacing(6)
    titulo_lbl = QLabel(titulo)
    titulo_lbl.setObjectName("encabezado")
    titulo_lbl.setStyleSheet("font-size: 14px;")
    layout.addWidget(titulo_lbl)
    if subtitulo:
        sub = QLabel(subtitulo)
        sub.setObjectName("subtitulo")
        sub.setWordWrap(True)
        layout.addWidget(sub)
    return marco, layout


def insignia(texto: str, color: str) -> QLabel:
    lbl = QLabel(texto)
    lbl.setStyleSheet(estilo_insignia(color))
    return lbl


def fila(etiqueta: str, valor: str, mono: bool = False) -> QWidget:
    cont = QWidget()
    layout = QHBoxLayout(cont)
    layout.setContentsMargins(0, 2, 0, 2)
    lab = QLabel(f"<b>{etiqueta}</b>")
    lab.setMinimumWidth(190)
    val = QLabel(valor)
    if mono:
        val.setObjectName("mono")
    val.setTextInteractionFlags(
        val.textInteractionFlags() | Qt.TextInteractionFlag.TextSelectableByMouse
    )
    val.setWordWrap(True)
    layout.addWidget(lab)
    layout.addWidget(val, 1)
    return cont


def aviso(texto: str) -> QLabel:
    lbl = QLabel(texto)
    lbl.setWordWrap(True)
    lbl.setObjectName("subtitulo")
    return lbl
