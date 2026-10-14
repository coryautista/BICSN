"""Cliente HTTP sincrono hacia el backend BICSN (sin secretos embebidos)."""

from __future__ import annotations

import json
from datetime import datetime, timezone

import httpx

from .models import ApiError, BajaCandidato, Expediente, Operacion, OperacionEvento, PreviewReversion, ResultadoReversion


class BicsnClient:
    def __init__(self, base_url: str, timeout_s: float = 30.0, transport: httpx.BaseTransport | None = None):
        self._base_url = base_url.rstrip("/")
        self._client = httpx.Client(base_url=self._base_url, timeout=timeout_s, transport=transport)

    def close(self) -> None:
        self._client.close()

    # -- salud -----------------------------------------------------------------
    def health(self) -> dict:
        respuesta = self._client.get("/health")
        respuesta.raise_for_status()
        return respuesta.json()

    # -- auth ------------------------------------------------------------------
    def login(self, username_or_email: str, password: str) -> dict:
        respuesta = self._client.post(
            "/v1/auth/login",
            json={"usernameOrEmail": username_or_email, "password": password},
        )
        return self._extraer_data(respuesta, "login")

    def logout(self, token: str) -> None:
        try:
            respuesta = self._client.post("/v1/auth/logout", headers=self._auth(token))
            respuesta.raise_for_status()
        except httpx.HTTPError:
            pass

    # -- ajustes ---------------------------------------------------------------
    def buscar_bajas(
        self,
        token: str,
        org0: str,
        org1: str,
        org2: str = "01",
        org3: str = "01",
        **criterio: object,
    ) -> list[BajaCandidato]:
        params: dict[str, object] = {"org0": org0, "org1": org1, "org2": org2, "org3": org3}
        for clave in ("movimientoId", "afiliadoId", "interno", "rfc"):
            if criterio.get(clave) not in (None, ""):
                params[clave] = criterio[clave]
        respuesta = self._client.get("/v1/sistemas/ajustes/bajas", params=params, headers=self._auth(token))
        data = self._extraer_data(respuesta, "buscar bajas")
        organica = f"{org0}/{org1}/{org2}/{org3}"
        return [BajaCandidato.desde_api(item, organica) for item in data.get("resultados", [])]

    def preview_reversion(
        self, token: str, movimiento_id: int, org0: str, org1: str, org2: str = "01", org3: str = "01"
    ) -> PreviewReversion:
        respuesta = self._client.post(
            f"/v1/sistemas/ajustes/bajas/{movimiento_id}/preview",
            json={"org0": org0, "org1": org1, "org2": org2, "org3": org3},
            headers=self._auth(token),
        )
        return PreviewReversion.model_validate(self._extraer_data(respuesta, "preview"))

    def revertir_sql(
        self,
        token: str,
        movimiento_id: int,
        org0: str,
        org1: str,
        org2: str,
        org3: str,
        motivo: str,
        ticket: str,
        evidencia_hash: str,
        idempotency_key: str,
        confirmacion_base_sql: str,
    ) -> ResultadoReversion:
        respuesta = self._client.post(
            f"/v1/sistemas/ajustes/bajas/{movimiento_id}/revertir-sql",
            json={
                "org0": org0,
                "org1": org1,
                "org2": org2,
                "org3": org3,
                "motivo": motivo,
                "ticket": ticket,
                "evidenciaHash": evidencia_hash,
                "idempotencyKey": idempotency_key,
                "confirmacionBaseSql": confirmacion_base_sql,
            },
            headers={**self._auth(token), "X-Idempotency-Key": idempotency_key},
        )
        return ResultadoReversion.model_validate(self._extraer_data(respuesta, "revertir SQL"))

    def obtener_operacion(self, token: str, uuid: str) -> Expediente:
        respuesta = self._client.get(f"/v1/sistemas/ajustes/operaciones/{uuid}", headers=self._auth(token))
        data = self._extraer_data(respuesta, "consultar operación")
        return Expediente(
            operacion=Operacion.model_validate(data.get("operacion", {})),
            eventos=[OperacionEvento.model_validate(e) for e in data.get("eventos", [])],
        )

    # -- utilidades ------------------------------------------------------------
    @staticmethod
    def _auth(token: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {token}"}

    @staticmethod
    def _extraer_data(respuesta: httpx.Response, operacion: str) -> dict:
        try:
            cuerpo = respuesta.json()
        except (json.JSONDecodeError, ValueError):
            raise ApiError("RESPUESTA_NO_JSON", f"El servidor devolvió una respuesta no válida ({respuesta.status_code}).", respuesta.status_code)
        if respuesta.status_code == 401:
            raise ApiError("NO_AUTORIZADO", "Sesión vencida o inválida. Inicie sesión nuevamente.", 401)
        if isinstance(cuerpo, dict) and cuerpo.get("ok") is False:
            error = cuerpo.get("error", {}) or {}
            raise ApiError(str(error.get("code", "ERROR")), str(error.get("message", f"No se pudo {operacion}.")), respuesta.status_code)
        try:
            respuesta.raise_for_status()
        except httpx.HTTPStatusError as exc:
            raise ApiError("HTTP_ERROR", f"No se pudo {operacion} (HTTP {respuesta.status_code}).", respuesta.status_code) from exc
        if not isinstance(cuerpo, dict) or "data" not in cuerpo:
            raise ApiError("RESPUESTA_INESPERADA", f"Respuesta inesperada al {operacion}.", respuesta.status_code)
        data = cuerpo["data"]
        return data if isinstance(data, dict) else {"resultados": data}

    @staticmethod
    def ahora_iso() -> str:
        return datetime.now(timezone.utc).isoformat()
