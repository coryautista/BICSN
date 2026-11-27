# Reporte de revision: aviso y regeneracion de conceptos faltantes (2026-11-27)

## Problema 1: el aviso no llegaba al usuario

El backend informaba `reporteRevisionPendiente`, pero el front de Entidad recargaba la pantalla
al completar la aplicacion y descartaba el mensaje.

Cambio (`resumen-autorizacion.tsx`): si la respuesta trae `reporteRevisionPendiente`, no
recarga; muestra un bloque **"Reporte de revision pendiente"** con el mensaje del backend y un
boton **Entendido** que recarga. El esquema Zod de la respuesta acepta los dos campos nuevos.

## Problema 2: no habia forma de completar el reporte sin reaplicar

### Opcion implementada: B limitada

`POST /v1/reportes/revision/regenerar` (rol `admin`):

- Cuerpo: `{ periodo, org0, org1, org2?, org3?, confirmar: true }`; sin `confirmar` responde 400.
- Calcula **solo los conceptos 1, 3, 4 y 5 ausentes**; **nunca** reemplaza los existentes.
- **No** aplica movimientos en Firebird: reutiliza `calcularSaldoAnterior` y
  `calcularAltasBajas` y guarda con `guardarRevisiones`.
- Reutiliza el `LiquidacionSnapshotId` del reporte existente cuando hay uno (p. ej. concepto 2/12).
- No modifica el bloqueo de `GenerarRevisionMovimientosService`; esta es una via administrativa
  explícita y separada.

Componentes:

- `RegenerarReporteRevisionService` (aplicacion) + registro `regenerarReporteRevisionService`.
- `RevisionRepository.obtenerConceptosVigentes` (nuevo) para detectar faltantes.

## Pruebas

`npm run test:revision:regenerar` -> `REGENERAR_REPORTE_REVISION_OK`

| Caso | Resultado |
| --- | --- |
| Faltan 1/3/4/5 (escenario IAPEMI) | Genera los cuatro y reutiliza snapshot 10008 |
| Todos existen | No calcula, no guarda, devuelve `yaExistian` |
| Faltan solo 3/4/5 | Genera exactamente esos tres |
| Fallo de calculo (Firebird caido) | Propaga el error sin guardar |

`npm run test:revision:movimientos` -> `REVISION_MOVIMIENTOS_OK`; `tsc --noEmit` sin errores.

## Pendiente de validacion con datos reales

IAPEMI `04/A2/01/01` 2026 tiene exactamente el hueco (solo 2 y 6-13). Ejecutar la regeneracion
ahi requiere autorizacion explicita porque escribe en Calidad; aun no se ejecuto.

## Validacion del concepto 3 de IAPEMI (2026-11-27)

El concepto 3 (alta/reingreso) quedo en 0.00 al regenerar. Se comprobo contra las fuentes:

| Consulta (Calidad, solo lectura) | Resultado |
| --- | --- |
| `AP_G_FONDOS_ALTBAJ('04','A2','2026','AL')` | 0 registros, todos los fondos en 0 |
| `AP_G_FONDOS_ALTBAJ('04','A2','2026','BA')` | 0 registros |
| `AP_G_FONDOS_ALTBAJ('04','A2','2026','LB')` | 0 registros |
| `HISTORIAL_MOVIMIENTOS_QUIN_IND('2026','04','A2')` | sin filas |
| `afi.Movimiento` para `04/A2` en `2026-20` | sin movimientos |

Conclusion: **el 0.00 del concepto 3 es correcto**; IAPEMI no tuvo altas ni movimientos en ese
periodo. Coincide con que la aplicacion de su QNA reporto 0 movimientos aplicados.

Queda como unico valor provisional el **concepto 1 (saldo anterior) en cero**, por falta de
cierre registrado de la quincena 19.
