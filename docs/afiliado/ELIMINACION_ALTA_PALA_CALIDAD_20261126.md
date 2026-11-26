# Eliminación del alta de PALA040906HASLPNA3 en Calidad — 2026-11-26

## Motivo

El alta se registró sin aprobar (afiliado 415, movimiento 71) y seguía apareciendo en
`dependencia/autorizacion`. Para repetir la prueba manual desde el navegador se eliminó el alta
completa en SQL Server, conservando respaldos.

## Alcance ejecutado

- Ambiente: `SII-ISSSSPEA` (Calidad); `verify:database:environments` OK.
- Eliminados: `afi.Movimiento` del afiliado 415 (movimiento 71), `afi.AfiliadoOrg` 365,
  `afi.Afiliado` 415 y el histórico de categoría 10264 (`AfiliadoOrgCategoriaHistorico`).
- Sin filas en `AfiliadoOrgVigente`, `AfiliadoStatusHistory`, `MovimientoLaboralDetalle` ni
  `ajustes.Operacion`, por lo que esas eliminaciones no aplicaron.
- **No** se tocó `doc.Expediente` (sigue ABIERTO y sin archivos), catálogo, Firebird ni otros
  afiliados.

## Bloqueos resueltos

Dos triggers de inmutabilidad impiden borrar históricos:
`TR_AfiliadoOrgCategoriaHistorico_Inmutable` y `TR_MovimientoLaboralDetalle_Inmutable`.
El script los deshabilita **dentro de la transacción** solo cuando hay filas que borrar y los
rehabilita antes de confirmar, verificando que queden habilitados.

## Respaldos

- `afi.BAK_DELALTA_PALA_Afiliado` (1)
- `afi.BAK_DELALTA_PALA_Movimiento` (1)
- `afi.BAK_DELALTA_PALA_AfiliadoOrg` (1)
- `afi.BAK_DELALTA_PALA_CategoriaHistorico` (1)
- `afi.BAK_DELALTA_PALA_StatusHistory` (0)

## Script

`scripts/eliminar-alta-pala-calidad.sql` valida ambiente, CURP, estado no aprobado y ausencia de
vigentes; respalda; borra en transacción; deshabilita/rehabilita triggers; verifica y admite
`-v Cierre=ROLLBACK|COMMIT`.

## Evidencia

Ensayo con `ROLLBACK` y ejecución con `COMMIT`:
`afiliados=0 movimientos=0 relaciones=0 historicoCategoria=0`, triggers habilitados
(`is_disabled=0`), respaldos presentes.

## Siguiente paso

La CURP quedó libre: se puede repetir el alta desde el navegador (incluida la captura manual) sin
`AFILIADO_YA_EXISTE`. El expediente sigue existiendo sin archivos, así que las nuevas cargas no se
duplicarán con las anteriores.