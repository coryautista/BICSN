# Ajuste — liquidaciones aplicadas con nómina nula (2026-11-10)

Ambiente verificado: **Calidad** (`SII-ISSSSPEA`). El mismo código y la migración
se desplegaron a Producción en el mismo pase.

## Síntoma

`front Entidad → dependencia/aportaciones-proceso-verificacion` mostraba error.
`GET /v1/liquidaciones-qna/aplicadas` devolvía **500**:

```
TypeError: The value of '#/properties/data/properties/items/items'
  at liquidacionQna.routes.js:85
```

## Causa

1. Q20/2026 en Calidad se aplicó **sin nómina** (`NominaCargaId = NULL`). El
   contrato de respuesta (`liquidacionQna.applied.openapi.ts`) exigía
   `nominaCargaId` no nulo para `SNAPSHOT_OFICIAL`; ninguna variante del `oneOf`
   validaba y Fastify fallaba al serializar.
2. La proyección legacy V5 fallaba con
   `Cannot insert the value NULL into column 'sueldo_base'` porque
   `liquidacion.spProyectarLegacyDesdeSnapshotV5Core` insertaba
   `BaseCotizacionSueldoD6` sin `COALESCE` en AHORRO, VIVIENDA y CAIR (sin nómina
   ese campo viene NULL). La proyección quedaba en `ERROR`.
3. La advertencia de conciliación puede referirse a `RESUMEN`/`REVISION`, valores
   que no estaban en el enum de `advertencias.dominio`, causando un segundo fallo
   de serialización.

## Correcciones

- Backend (`liquidacionQna.applied.openapi.ts`, `QnaAppliedRead.ts`,
  `LiquidacionQnaRepository.ts`):
  `nominaCargaId` nullable; `organica2/3` nullable; `advertencias.dominio` libre;
  normalización de orgánicas nulas (`orgKey`).
- Front Entidad (`liquidacion-qna-aplicada.types.ts`): mismos campos opcionales.
- Migración `20261110_45_fix_qna_legacy_projection_sueldo_base.sql`:
  `spConstruirOracleLegacyV5` y `spProyectarLegacyDesdeSnapshotV5Core` usan
  `COALESCE(BaseCotizacionSueldoD6, 0)` (igual que PRESTACIONES).
- Operación: proyección Q20 re-ejecutada (`spProyectarLegacyDesdeSnapshotV5 7`),
  resultado `COMPLETE` con los 12 dominios conciliados.

## Decisión

Se permite aplicar QNA sin nómina. En la proyección legacy el `sueldo_base` se
registra como `0` para las cuatro aportaciones, manteniendo consistencia entre el
oráculo esperado y los históricos escritos.

## Evidencia

- Calidad: `/aplicadas` 200 (6 periodos), `/resumen` 200, `/detalles/AHORRO` 200.
- Proyección Q20: AHORRO 172/172, PRESTACIONES 172/172, VIVIENDA 172/172,
  CAIR 172/172, GUARDERIAS 8/8, PCP 90/90, PMP 19/19, HIP 12/12,
  RESUMEN 7/7, REVISION 1/1.
- Producción: `/aplicadas` 200; sin errores en logs.

## Pendiente conocido

Q20 conserva una fila `ERROR` de conciliación generada por los intentos previos.
`liquidacion.QnaLegacyReconciliacion` es append-only; la advertencia es informativa
y no bloquea la consulta.
