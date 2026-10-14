"""Estados del expediente de ajuste operativo (reflejan el backend BICSN)."""

from __future__ import annotations

ESTADOS: tuple[str, ...] = (
    "CREADA",
    "SQL_REVERTIDO_FIREBIRD_PENDIENTE",
    "EJECUTANDO_FIREBIRD",
    "FIREBIRD_CONFIRMADO",
    "REVISA_RECONCILIADA",
    "COMPLETADA",
    "FALLIDA",
    "CANCELADA",
)

ESTADOS_TERMINALES: frozenset[str] = frozenset(
    {"FIREBIRD_CONFIRMADO", "REVISA_RECONCILIADA", "COMPLETADA", "FALLIDA", "CANCELADA"}
)

COLOR_POR_ESTADO: dict[str, str] = {
    "CREADA": "#1d6fd1",
    "SQL_REVERTIDO_FIREBIRD_PENDIENTE": "#b7791f",
    "EJECUTANDO_FIREBIRD": "#1d6fd1",
    "FIREBIRD_CONFIRMADO": "#0e9b8b",
    "REVISA_RECONCILIADA": "#1f8a4c",
    "COMPLETADA": "#14532d",
    "FALLIDA": "#b3261e",
    "CANCELADA": "#5f6368",
}

ETIQUETA_POR_ESTADO: dict[str, str] = {
    "CREADA": "Creada",
    "SQL_REVERTIDO_FIREBIRD_PENDIENTE": "SQL revertido · Firebird pendiente",
    "EJECUTANDO_FIREBIRD": "Ejecutando Firebird",
    "FIREBIRD_CONFIRMADO": "Firebird confirmado",
    "REVISA_RECONCILIADA": "REVISA reconciliada",
    "COMPLETADA": "Completada",
    "FALLIDA": "Fallida",
    "CANCELADA": "Cancelada",
}


def etiqueta_estado(estado: str | None) -> str:
    if not estado:
        return "Sin expediente"
    return ETIQUETA_POR_ESTADO.get(estado, estado)


def color_estado(estado: str | None) -> str:
    if not estado:
        return "#5f6368"
    return COLOR_POR_ESTADO.get(estado, "#5f6368")
