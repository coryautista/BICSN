"""Sesion: token en el llavero del sistema y lectura de roles desde el JWT (sin verificar firma; el backend autoriza)."""

from __future__ import annotations

import base64
import json
import time

import keyring
from PySide6.QtCore import QObject, Signal

from ..config import KEYRING_SERVICIO


class SessionManager(QObject):
    sesion_cambiada = Signal()

    def __init__(self, parent: QObject | None = None):
        super().__init__(parent)
        self._ambiente: str | None = None
        self._token: str | None = None
        self._usuario: str = ""
        self._roles: list[str] = []
        self._expira_en: int = 0

    @property
    def autenticado(self) -> bool:
        return bool(self._token) and self._expira_en > int(time.time())

    @property
    def ambiente(self) -> str | None:
        return self._ambiente

    @property
    def usuario(self) -> str:
        return self._usuario

    @property
    def roles(self) -> list[str]:
        return list(self._roles)

    @property
    def token(self) -> str | None:
        return self._token if self.autenticado else None

    def tiene_rol(self, rol: str) -> bool:
        return rol in self._roles

    def iniciar(self, ambiente: str, usuario: str, token: str, expira_en: int = 0, roles: list[str] | None = None) -> None:
        self._ambiente = ambiente
        self._usuario = usuario
        self._token = token
        payload = _decodificar_payload(token)
        self._roles = list(roles if roles is not None else payload.get("roles", []))
        self._expira_en = int(expira_en or payload.get("exp", 0))
        keyring.set_password(KEYRING_SERVICIO, f"{ambiente}/access_token", token)
        self.sesion_cambiada.emit()

    def restaurar(self, ambiente: str) -> bool:
        try:
            token = keyring.get_password(KEYRING_SERVICIO, f"{ambiente}/access_token")
        except Exception:
            return False
        if not token:
            return False
        payload = _decodificar_payload(token)
        if int(payload.get("exp", 0)) <= int(time.time()):
            self.cerrar(ambiente)
            return False
        self._ambiente = ambiente
        self._token = token
        self._usuario = str(payload.get("username", payload.get("sub", "")))
        self._roles = list(payload.get("roles", []))
        self._expira_en = int(payload.get("exp", 0))
        self.sesion_cambiada.emit()
        return True

    def cerrar(self, ambiente: str | None = None) -> None:
        objetivo = ambiente or self._ambiente
        if objetivo:
            try:
                keyring.delete_password(KEYRING_SERVICIO, f"{objetivo}/access_token")
            except Exception:
                pass
        self._ambiente = None
        self._token = None
        self._usuario = ""
        self._roles = []
        self._expira_en = 0
        self.sesion_cambiada.emit()

    def segundos_restantes(self) -> int:
        if not self._token:
            return 0
        return max(0, self._expira_en - int(time.time()))


def _decodificar_payload(token: str) -> dict:
    try:
        partes = token.split(".")
        if len(partes) != 3:
            return {}
        cuerpo = partes[1] + "=" * (-len(partes[1]) % 4)
        return json.loads(base64.urlsafe_b64decode(cuerpo).decode("utf-8"))
    except Exception:
        return {}
