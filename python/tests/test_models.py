"""Pruebas de modelos y errores de la API."""

from determina_ajustes.api.models import (
    ApiError,
    BajaCandidato,
    Expediente,
    Operacion,
    PreviewReversion,
    ResultadoReversion,
)


def test_baja_candidato_alias_y_organica():
    cand = BajaCandidato.desde_api(
        {
            "afiliadoId": 84,
            "folio": 36,
            "nombreCompletoEnmascarado": "DA*** ME*** GO***",
            "interno": 85013,
            "movimientoId": 83,
            "movimientoEstatus": "A",
            "periodo": "1926",
            "numValidacion": 7,
        },
        "04/24/01/01",
    )
    assert cand.afiliado_id == 84
    assert cand.movimiento_id == 83
    assert cand.organica == "04/24/01/01"
    assert cand.operacion_uuid is None


def test_preview_reversion():
    preview = PreviewReversion.model_validate(
        {
            "estadoActual": {"movimiento": {"movimientoId": 83}},
            "accionesPropuestas": {"afiliado": ["MODIFICA"]},
            "evidenciaHash": "A" * 64,
            "advertencias": ["cuidado"],
        }
    )
    assert preview.evidencia_hash == "A" * 64
    assert preview.advertencias == ["cuidado"]


def test_resultado_y_expediente():
    resultado = ResultadoReversion.model_validate(
        {"operacionUuid": "u-1", "estado": "SQL_REVERTIDO_FIREBIRD_PENDIENTE"}
    )
    assert resultado.operacion_uuid == "u-1"
    expediente = Expediente.model_validate(
        {
            "operacion": {"operacionUuid": "u-1", "estadoActual": "COMPLETADA", "afiliadoId": 1, "movimientoId": 2},
            "eventos": [{"tipoEvento": "CREADA", "actor": "x"}],
        }
    )
    assert expediente.operacion.estado_actual == "COMPLETADA"
    assert len(expediente.eventos) == 1


def test_api_error_atributos():
    err = ApiError("CODIGO", "mensaje", 409)
    assert err.code == "CODIGO"
    assert err.status == 409
    assert "mensaje" in str(err)
