"""Pruebas de dominio, sesion (sin llavero real) y tema."""

import base64
import json

from determina_ajustes.api.session import _decodificar_payload
from determina_ajustes.config import AMBIENTE_POR_CLAVE, ROL_REQUERIDO
from determina_ajustes.domain.states import color_estado, etiqueta_estado
from determina_ajustes.ui import theme


def _jwt_falso(payload: dict) -> str:
    cuerpo = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    return f"h.{cuerpo}.f"


def test_decodificar_payload():
    payload = _decodificar_payload(_jwt_falso({"sub": "u", "roles": ["a"], "exp": 9}))
    assert payload["roles"] == ["a"]
    assert _decodificar_payload("invalido") == {}


def test_estados_etiquetas_y_colores():
    assert etiqueta_estado("SQL_REVERTIDO_FIREBIRD_PENDIENTE").startswith("SQL revertido")
    assert etiqueta_estado(None) == "Sin expediente"
    assert color_estado("FALLIDA").startswith("#")
    assert color_estado("DESCONOCIDO").startswith("#")


def test_config_ambientes():
    assert AMBIENTE_POR_CLAVE["calidad"].base_sql == "SII-ISSSSPEA"
    assert AMBIENTE_POR_CLAVE["produccion"].base_sql == "SII-ISSSSPEA-PROD"
    assert ROL_REQUERIDO == "ajustes_sistemas"


def test_tema_contiene_paleta():
    qss = theme.hoja_estilo()
    assert "#0f2a3a" in qss
    assert "#0e9b8b" in qss
    assert "menuLateral" in qss
