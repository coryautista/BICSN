"""Modelos tipados de las respuestas del backend BICSN."""

from __future__ import annotations

from pydantic import BaseModel, Field


class BajaCandidato(BaseModel):
    afiliado_id: int = Field(alias="afiliadoId")
    folio: int | None = None
    nombre_enmascarado: str = Field(default="", alias="nombreCompletoEnmascarado")
    interno: int = 0
    no_empleado: str | None = Field(default=None, alias="noEmpleado")
    rfc_enmascarado: str | None = Field(default=None, alias="rfcEnmascarado")
    periodo: str = ""
    num_validacion: int = Field(default=0, alias="numValidacion")
    afiliados_complete: int = Field(default=0, alias="afiliadosComplete")
    organica: str = ""

    movimiento_id: int = Field(alias="movimientoId")
    movimiento_estatus: str = Field(default="", alias="movimientoEstatus")
    fecha_movimiento: str | None = Field(default=None, alias="fechaMovimiento")
    operacion_uuid: str | None = Field(default=None, alias="operacionUuid")
    operacion_estado: str | None = Field(default=None, alias="operacionEstado")

    model_config = {"populate_by_name": True}

    @classmethod
    def desde_api(cls, data: dict, organica: str) -> "BajaCandidato":
        copia = dict(data)
        copia["organica"] = organica
        return cls.model_validate(copia)


class PreviewReversion(BaseModel):
    estado_actual: dict = Field(default_factory=dict, alias="estadoActual")
    acciones_propuestas: dict = Field(default_factory=dict, alias="accionesPropuestas")
    evidencia_hash: str = Field(default="", alias="evidenciaHash")
    advertencias: list[str] = Field(default_factory=list)

    model_config = {"populate_by_name": True}


class ResultadoReversion(BaseModel):
    operacion_uuid: str = Field(default="", alias="operacionUuid")
    estado: str = ""
    afiliado_id: int = Field(default=0, alias="afiliadoId")
    movimiento_id: int = Field(default=0, alias="movimientoId")
    evidencia_hash: str = Field(default="", alias="evidenciaHash")

    model_config = {"populate_by_name": True}


class OperacionEvento(BaseModel):
    tipo_evento: str = Field(default="", alias="tipoEvento")
    detalle: str | None = None
    evidencia_hash: str | None = Field(default=None, alias="evidenciaHash")
    actor: str = ""
    fecha_creacion: str = Field(default="", alias="fechaCreacion")

    model_config = {"populate_by_name": True}


class Operacion(BaseModel):
    operacion_uuid: str = Field(default="", alias="operacionUuid")
    tipo_operacion: str = Field(default="", alias="tipoOperacion")
    ambiente: str = ""
    base_sql: str = Field(default="", alias="baseSql")
    periodo: str = ""
    organica: str = ""
    afiliado_id: int = Field(default=0, alias="afiliadoId")
    movimiento_id: int = Field(default=0, alias="movimientoId")
    motivo: str = ""
    ticket: str = ""
    actor: str = ""
    estado_actual: str = Field(default="", alias="estadoActual")
    fecha_creacion: str = Field(default="", alias="fechaCreacion")

    model_config = {"populate_by_name": True}


class Expediente(BaseModel):
    operacion: Operacion
    eventos: list[OperacionEvento] = Field(default_factory=list)


class ApiError(Exception):
    def __init__(self, code: str, message: str, status: int = 0):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
