"""Configuracion no sensible de la aplicacion (sin credenciales ni secretos)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Ambiente:
    clave: str
    nombre: str
    base_url: str
    base_sql: str
    firebird_destino: str


AMBIENTES: tuple[Ambiente, ...] = (
    Ambiente(
        clave="desarrollo",
        nombre="Desarrollo",
        base_url="http://localhost:4000",
        base_sql="SII-ISSSSPEA-DES",
        firebird_destino="10.20.1.9:3050:/db/db/dbRestaura.fdb",
    ),
    Ambiente(
        clave="calidad",
        nombre="Calidad",
        base_url="http://10.20.1.92:8080",
        base_sql="SII-ISSSSPEA",
        firebird_destino="10.20.1.9:3050:/db/db/dbQna1426.fdb",
    ),
    Ambiente(
        clave="produccion",
        nombre="Producción",
        base_url="http://10.20.1.92:9090",
        base_sql="SII-ISSSSPEA-PROD",
        firebird_destino="10.20.1.8:3050:Afiliados",
    ),
)

AMBIENTE_POR_CLAVE = {a.clave: a for a in AMBIENTES}

ROL_REQUERIDO = "ajustes_sistemas"
APP_NOMBRE = "Determina Ajustes"
APP_VERSION = "0.1.0"
KEYRING_SERVICIO = "determina-ajustes"
SESION_TIMEOUT_MIN = 30
