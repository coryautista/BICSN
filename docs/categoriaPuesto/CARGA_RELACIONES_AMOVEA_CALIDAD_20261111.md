# Carga de relaciones de categoria — AMOVEA 04/B2 en Calidad (2026-11-11)

## Regla aplicada

- Solo se crea la relación (`afi.AfiliadoOrgVigente` ACTIVA) cuando el **sueldo de
  Firebird coincide exacto al centavo** con el sueldo de la categoría calculado con la
  regla nueva: `round2(ingresoBrutoMensual × porcentaje / 100)`.
- Sin tolerancia: una diferencia de un centavo excluye el caso.
- `FechaInicio` = `2026-01-01` (vigencia oficial del catálogo 2026-A).
- Se actualiza `afi.AfiliadoOrg.interno` con el interno obtenido de Firebird.
- No se modifica Firebird.

## Resultado

| Concepto | Cantidad |
|---|---|
| Afiliados AMOVEA con categoría | 110 |
| Relaciones vigentes previas | 4 |
| **Relaciones creadas** | **46** |
| Total vigentes 04/B2 tras la carga | **50** |
| Pendientes por monto distinto | 57 |
| Pendientes en otra orgánica | 2 |
| Pendientes sin registro en PERSONAL | 2 |
| AfiliadoOrg con interno tras la carga | 47 |

Verificación: las 46 nuevas tienen `SueldoBrutoMensual` igual a
`ROUND(ingreso × porcentaje / 100, 2)`; se generaron 46 históricos
`EFECTIVA` con motivo `BOOTSTRAP AMOVEA 2026-A AFILIADOS` y fecha efectiva
`2026-01-01`. La reejecución del preview devuelve 0 elegibles (idempotente).

## Pendientes

- **57** con monto distinto, patrón dominante: Firebird guarda `9,577.22` mientras la
  categoría calcula cotizaciones distintas (p. ej. `8,894.07`, `7,809.29`, `8,336.79`) y
  casos de diferencia de un centavo. Se excluyen por la regla de exactitud.
- **2** con registro únicamente en otra orgánica de Firebird.
- **2** sin registro en `PERSONAL`.
- Observación: 3 relaciones vigentes existentes (`14450`, `73484`, `73694`) tienen
  `AfiliadoId` NULL (fueron creadas desde la pantalla de asignaciones); no se tocaron.

## Respaldos y ejecución

- Respaldos: `dbo.BAK_AfiliadoOrgVigente_20261111`, `dbo.BAK_AfiliadoOrg_20261111`.
- Script: `scripts/cargar-relaciones-amovea-calidad.ts`
  (`--fb-json=<json>` para preview; `--execute --confirm-quality=SII-ISSSSPEA` para aplicar),
  con `sp_getapplock`, transacción SERIALIZABLE y contexto
  `CategoriaPuestoFechaEfectiva/Motivo/Actor/OperacionUuid`.
- Fuente Firebird: `PERSONAL` + `ORG_PERSONAL` de Calidad (`dbQna1426`), fila ACTIVO A/L
  de `04/B2`.
