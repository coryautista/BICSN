# Reconciliacion AMOVEA afiliado 417 (Calidad) — 2026-11-27

## Sintoma

El alta del afiliado **417** (`PALA040906HASLPNA3`, AMOVEA `04/B2/01/01`) se aplico en
Firebird con el interno **88681** y el afiliado quedo en `numValidacion = 7`,
`afiliadosComplete = 1`. Sin embargo en SQL Server:

- `afi.Afiliado.interno` = NULL
- `afi.AfiliadoOrg.interno` = NULL (relacion 367, categoria 50128)
- No existia `afi.AfiliadoOrgVigente` para el afiliado.

## Causa

`obtenerInterno` guardaba en SQL el interno cuando lo **encontraba** en Firebird, pero no cuando
lo **creaba** con `DP_EDITA_PERSONAL`: en ese caso solo lo devolvia en memoria. Ademas
`actualizarInternoAfiliado` solo actualizaba `afi.Afiliado`, dejando `afi.AfiliadoOrg.interno`
en NULL.

## Correccion preventiva (codigo)

- `FirebirdMovimientoService.obtenerInterno`: tras `DP_EDITA_PERSONAL` persiste el interno con
  `actualizarInternoAfiliado` (con try/catch para no bloquear el movimiento).
- `AfiliadoPersistenceService.actualizarInternoAfiliado`: ademas de `afi.Afiliado`, actualiza
  `afi.AfiliadoOrg.interno` cuando estaba NULL para ese afiliado.

## Reconciliacion puntual (Calidad)

Script `scripts/reconciliar-amovea-417-calidad.sql`, con validaciones previas (CURP, estado
aplicado, orgánica exacta, categoria 50128, ausencia de vigente previa, interno no usado por
otro afiliado), respaldos y ensayo `ROLLBACK` antes del `COMMIT`.

| Campo | Resultado |
| --- | --- |
| `afi.Afiliado.interno` | **88681** |
| `afi.AfiliadoOrg.interno` | **88681** |
| `afi.AfiliadoOrgVigente` | **10003**, `ACTIVA`, `FechaInicio 2026-10-16`, categoria **50128**, sueldo 18,315.37, porcentaje 70, BC `B` |
| Historico de categoria | 1 fila generada por el trigger |
| Respaldos | `afi.BAK_AMOVEA417_Afiliado`, `afi.BAK_AMOVEA417_AfiliadoOrg` |

Contexto de trigger usado: `CategoriaPuestoFechaEfectiva = 2026-10-16` (fecha efectiva del
movimiento de alta 73), `CategoriaPuestoMotivo`, `CategoriaPuestoActor` y
`CategoriaPuestoOperacionUuid`. No se reaplico ningun movimiento en Firebird.

## Notas

- La fecha de inicio se tomo del movimiento de alta (16/10/2026); el resto de relaciones
  AMOVEA migradas usan 2026-01-01, por lo que conviene validar con el area si esta relacion
  debe alinearse a esa fecha.