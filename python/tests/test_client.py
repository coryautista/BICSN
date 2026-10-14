"""Pruebas del cliente HTTP con transporte simulado (sin red)."""

import httpx
import pytest

from determina_ajustes.api.client import BicsnClient
from determina_ajustes.api.models import ApiError


def _cliente(handler) -> BicsnClient:
    return BicsnClient("http://localhost:9", transport=httpx.MockTransport(handler))


def test_health_ok():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/health"
        return httpx.Response(200, json={"ok": True})

    assert _cliente(handler).health() == {"ok": True}


def test_login_ok():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/v1/auth/login"
        return httpx.Response(200, json={"ok": True, "data": {"accessToken": "t", "username": "omg"}})

    data = _cliente(handler).login("omg", "x")
    assert data["accessToken"] == "t"


def test_buscar_404_genera_api_error():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            404, json={"ok": False, "error": {"code": "AJUSTE_BAJA_NO_ENCONTRADA", "message": "No existe"}}
        )

    with pytest.raises(ApiError) as exc:
        _cliente(handler).buscar_bajas("tok", "04", "24")
    assert exc.value.code == "AJUSTE_BAJA_NO_ENCONTRADA"
    assert exc.value.status == 404


def test_revertir_409_y_401():
    def handler_409(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            409, json={"ok": False, "error": {"code": "AJUSTE_HASH_PREVIEW_INVALIDO", "message": "hash"}}
        )

    with pytest.raises(ApiError) as exc:
        _cliente(handler_409).revertir_sql("t", 1, "04", "24", "01", "01", "motivo largo x", "T-1", "A" * 64, "k", "DB")
    assert exc.value.status == 409

    def handler_401(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"ok": False, "error": {"code": "X", "message": "Y"}})

    with pytest.raises(ApiError) as exc2:
        _cliente(handler_401).obtener_operacion("t", "u")
    assert exc2.value.code == "NO_AUTORIZADO"


def test_operacion_ok():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"ok": True, "data": {"operacion": {"operacionUuid": "u", "estadoActual": "COMPLETADA"}, "eventos": []}},
        )

    exp = _cliente(handler).obtener_operacion("t", "u")
    assert exp.operacion.estado_actual == "COMPLETADA"
