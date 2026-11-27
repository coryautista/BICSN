# Alta aplicada: sincronizacion de la relacion vigente (2026-11-27)

## Problema

Una alta sin interno se aplicaba en Firebird (que generaba el interno) pero en SQL Server
quedaban sin actualizar `afi.Afiliado.interno`, `afi.AfiliadoOrg.interno` y sin fila en
`afi.AfiliadoOrgVigente`. Caso real: afiliado 417 de AMOVEA (interno 88681).

Causas:

1. `obtenerInterno` no persistia el interno cuando `DP_EDITA_PERSONAL` lo creaba.
2. `actualizarInternoAfiliado` (implementacion usada por movimientos,
   `afiliado.repo.ts`) solo actualizaba `afi.Afiliado`.
3. El cierre SQL de la aplicacion solo contemplaba bajas; no creaba la vigente del alta.

## Cambios

- Nueva operacion `asegurarVigentePorAltaAplicada` en `AfiliadoOrgVigenteLifecycleService`:
  - Toma interno y organicas 0-3 de `parametersUsed` (identidad realmente aplicada en Firebird)
    y localiza la `AfiliadoOrg` de esa orgánica completa.
  - Dentro de la transaccion: guarda interno en `Afiliado` y en esa `AfiliadoOrg`.
  - Idempotente: si existe ACTIVA equivalente no inserta; si es incompatible devuelve
    `INCOMPATIBLE` y el wrapper aborta la transaccion.
  - Sin categoria: guarda el interno y deja la vigente pendiente (`SIN_CATEGORIA`).
  - Crea la vigente con `FechaInicio = Movimiento.fechaMovimiento` y contexto del trigger
    (`CategoriaPuestoFechaEfectiva/Motivo/Actor/OperacionUuid`).
- `asegurarVigentesDeAltasAplicadas` aplica lo anterior a los movimientos de alta confirmados.
- Invocada en los dos flujos de aplicacion (lote e individual) dentro de la transaccion existente.
- Se retiro la persistencia suelta del interno en `obtenerInterno` y el cambio provisional en
  `AfiliadoPersistenceService` (no lo usa el flujo real).

## Pruebas (Calidad, ROLLBACK)

`npm run verify:alta:vigente:rollback -- --confirm-quality=SII-ISSSSPEA`
-> `ALTA_APLICADA_VIGENTE_ROLLBACK_OK`

| Caso | Cobertura |
| --- | --- |
| 1 | Alta sin interno + categoria: interno en Afiliado y AfiliadoOrg, 1 vigente ACTIVA con fecha del movimiento, 1 historico |
| 2 | Repeticion: `YA_EXISTE`, sin duplicar |
| 3 | Afiliado con otra organica: solo se actualiza la organica aplicada |
| 4 | Sin categoria: interno guardado, 0 vigentes, `SIN_CATEGORIA` |
| 5 | Vigente activa de otro afiliado con el mismo interno: `INCOMPATIBLE` |
| 8 | Alta con interno existente: inserta una vez y no duplica |
| 7 | Verificacion en otra conexion: cero afiliados, vigentes e historicos sinteticos |

Casos ejecutados para **04/B2 (AMOVEA)** y **04/24 (ISSSSPEA)**.

No se incluyo el caso de fecha fuera de la vigencia del catalogo: el trigger de categoria
aborta la transaccion y la deja inutilizable; ese comportamiento ya se validó con los scripts
de reconciliacion con ROLLBACK.

## Limites

- No se valida la ejecucion real contra Firebird (no es reversible desde SQL).
- `npx tsc --noEmit` y `test:revision:movimientos` en verde.

## Decision de cobertura (2026-11-27)

Se acepta la cobertura actual: los 8 casos con **ROLLBACK** en Calidad cubren la logica SQL de
sincronizacion (interno, relacion vigente, historico, idempotencia, incompatible, sin categoria,
otra orgánica y ausencia de persistencia).

**No se crean altas sinteticas para aplicar en Firebird**: aplicar un movimiento escribe la
persona en el padron real y no se revierte desde SQL Server; borrar despues el afiliado en SQL
dejaria la persona en Firebird.

### Como se cerrara la validacion real

En la primera alta real que deba aplicarse en Calidad:

1. Antes: registrar `afi.Afiliado.interno`, `afi.AfiliadoOrg.interno` y la ausencia de
   `AfiliadoOrgVigente` del afiliado.
2. Aplicar los movimientos.
3. Verificar: interno en ambas tablas, una sola relacion vigente `ACTIVA` con `FechaInicio`
   igual a `Movimiento.fechaMovimiento`, un historico de categoria y ausencia de duplicados.
4. Si algo no coincide, reconciliar con el script documentado y registrar el hallazgo.

### Riesgo aceptado

Un fallo de sincronizacion no cubierto por las pruebas apareceria en ese primer alta real y se
detectaria en la verificacion posterior, no antes.
