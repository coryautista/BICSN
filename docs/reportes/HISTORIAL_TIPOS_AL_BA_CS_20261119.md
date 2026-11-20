# Historial de movimientos: tipos permitidos (AL, BA, CS) — 2026-11-19

## Requisito

El historial de movimientos por quincena debe mostrar unicamente los movimientos
**AL (alta)**, **BA (baja)** y **CS (cambio de sueldo)**. Antes se mostraban todos los
tipos que devuelve el procedimiento `HISTORIAL_MOVIMIENTOS_QUIN_IND`, lo que hizo visible
otros tipos en quincenas recientes.

## Alcance

Aplica a las dos pantallas que consumen el historial:

| Endpoint | Front |
|---|---|
| `/v1/afiliado/historial-movimientos-quincena-firebird` | Entidad (`dependencia/historial/movimientos`) |
| `/v1/reportes/afiliacion/historial-movimientos` | Administrador (`bitacora/SeccionMedia/Afiliacion/Reportes`) |

## Implementacion

`src/modules/afiliado/application/queries/GetHistorialMovimientosQuincenaFirebirdQuery.ts`
(metodo compartido):

- Se agrego la constante `TIPOS_MOVIMIENTO_HISTORIAL = ['AL','BA','CS']` y el helper
  exportado `esTipoHistorialPermitido(cveMovimiento)` (normaliza trim + mayusculas).
- El filtro se aplica **antes** de la busqueda y de la paginacion, de modo que
  `meta.total` y `meta.totalPages` reflejen solo los movimientos permitidos.
- La metadata incluye `tiposIncluidos` para trazabilidad.

No se cambio el procedimiento Firebird ni las lecturas de `PERSONAL`/`ORG_PERSONAL`.
La fecha mostrada sigue la regla previa: fecha del movimiento si cae dentro de la
quincena; en caso contrario, la fecha de aplicacion de la QNA
(`afec.BitacoraAfectacionOrg`).

## Pruebas

| Comando | Resultado |
|---|---|
| `npm run test:historial:tipos` | `HISTORIAL_TIPOS_AL_BA_CS_OK` (permite AL/BA/CS con espacios y minusculas; excluye AS, TC, RE, vacios y cadenas largas) |
| `npm run test:historial:fecha-aplicacion` | `HISTORIAL_FECHA_APLICACION_OK` |
| `npx tsc --noEmit` | sin errores |

## Evidencia funcional esperada

- QNA 2126, organica 04/24: la tabla muestra solo AL, BA y CS (6 registros en la captura
  original) con la fecha corregida para BA/CS.
- QNA 1926: ya no aparecen movimientos de otros tipos.

## Despliegue

| Componente | Ambiente | Estado |
|---|---|---|
| Backend BICSN | Calidad | desplegado (`BICSN-calidad-20261120T...`) |
| Admin / Entidad front | — | sin cambios (el filtro es de backend) |

Produccion: pendiente de autorizacion.