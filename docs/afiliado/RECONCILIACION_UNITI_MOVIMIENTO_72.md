# Reconciliación UNITI: movimiento 72

Calidad, únicamente. La baja efectiva del 31/10/2026 (QNA 20) ya fue confirmada por Firebird. SQL revirtió su actualización porque la única asignación registrada (64) comienza el 10/11/2026. No existe una fila anterior para cerrar al 31/10.

Se conserva la fecha efectiva del movimiento. Como el modelo solo admite ACTIVA e INACTIVA y exige fin no anterior al inicio, para esta asignación posterior se registra una inactivación técnica al propio inicio, con motivo explícito en auditoría. No representa la fecha de baja laboral. Se completa únicamente la aplicación SQL del afiliado, conservando el estatus del movimiento (A) y sin cerrar la quincena.

La operación debe validar los estados esperados, respaldar las filas y ensayarse con rollback antes de confirmar. No se vuelve a aplicar en Firebird.

## Evidencia del 25/11/2026

El ensayo con `Cierre=ROLLBACK` confirmó la transición de Aprobado a Aplicado sin alterar la fecha del movimiento. Se ejecutó después con `Cierre=COMMIT` y se comprobó en otra conexión: movimiento 72 en QNA 2026-20 con fecha efectiva 31/10/2026 y estatus A; afiliado 416 con `numValidacion=7` y `afiliadosComplete=1`; asignación 64 INACTIVA con cierre técnico al 10/11/2026. Se verificaron cinco tablas de respaldo `afi.BAK_UNITI72_*`.
