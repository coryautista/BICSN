# Trasplante Producción → Calidad (Q18 y Q19, órgano 04/24)

Estado: **Fase 1a ejecutada y verificada (2026-11-05)**.
Objetivo: alinear Calidad con Producción hasta la Q19 para que la entidad
`04/24/01/01` pueda aplicar la **Q20** por el flujo BICSN, sin importar la Q20
aplicada de Producción ni la Q21 en curso.

## Fuente

- `C:\Users\Cory GTX\Documents\script-26-10-26_1-PROD.sql` (UTF-16 LE, 90.7 MB, 83,958 INSERTs).
- Volcado de `SII-ISSSSPEA-PROD` del **26-oct-2026 17:48**, estado: Q19 TERMINADO,
  Q20 solo sincronizada (`APLICAR`, "QNA 2026 sincronizada desde Firebird"),
  sin snapshot/línea/REVISA de Q20 y sin Q21.
- Respaldo de Calidad previo: `C:\Users\Cory GTX\Documents\script-08-11-26-calidad.sql`
  (`SII-ISSSSPEA`, 83 MB, 79,026 INSERTs, generado 08-nov 20:58).

## Restricción encontrada

El usuario de aplicación (`usrISSSSPEA`) **no puede crear bases**
(`IS_SRVROLEMEMBER('dbcreator')=0`, `CREATE ANY DATABASE=0`), por lo que se
descartó la base staging. El trasplante se hizo por **ETL local**: se parsea el
script y se inserta en Calidad con `INSERT` parametrizado; **los IDs se generan
en Calidad** (no se copian de Producción).

## Alcance Fase 1a

| Tabla | Acción | Filas |
|---|---|---|
| `afec.BitacoraAfectacionOrg` (04/24) | **upsert por (Anio, Quincena)** | 19 actualizadas + 2 nuevas |
| `pagos.LineaCapturaPeriodo` (1826, 1926) | insertar | 2 |
| `conciliacion.Revision` (1826, 1926) | reemplazo | 26 (13+13) |

- `IdCatalogoRevision` se mapea por `numeroConcepto` contra `reportes.catalogoRevision` de Calidad (mapeo 1:1 verificado).
- `LiquidacionSnapshotId = NULL` en REVISA y líneas (los snapshots se importan en Fase 1b).
- **No se importó** Q20 ni Q21, ni snapshots, ni sellos de aportaciones.

## Estrategia por FKs

Se detectaron estas dependencias antes de ejecutar:

- `liquidacion.QnaAplicacionIntento.AfectacionId → afec.BitacoraAfectacionOrg`
- `conciliacion.RevisionHistorico.IdRevision → conciliacion.Revision`
- `pagos.LineaCapturaPeriodoAjuste.LineaCapturaPeriodoId → pagos.LineaCapturaPeriodo`

Por eso se cambió el plan original (DELETE de bitácora) a **upsert por
(Anio, Quincena)**: se conservan los `AfectacionId` existentes (la fila atascada
Q18 `APLICAR` se actualizó a `TERMINADO`) y solo se insertan Q19 y Q20. En REVISA
sí se reemplazó, eliminando primero el histórico asociado.

## Respaldos automáticos creados en Calidad

- `dbo.BAK_BitacoraAfectacionOrg_0424_20261105`
- `dbo.BAK_LineaCapturaPeriodo_0424_20261105`
- `dbo.BAK_Revision_0424_1826_1926_20261105`
- `dbo.BAK_RevisionHistorico_0424_1826_1926_20261105`

## Resultado verificado

| Verificación | Resultado |
|---|---|
| Script | `TRASPLANTE_Q18_Q19_OK` |
| Bitácora 04/24 | 21 filas; `MAX(Quincena)=20` para 2026 |
| Líneas 1826/1926 | 2 filas |
| REVISA 1826 / 1926 | 26 filas (13 por período) |
| API `GET /v1/aplicaciones-qna/periodo-trabajo` | **2026 · Q20/2026 · APLICAR** |
| API `GET /v1/reportes/revision?periodo=1826` | `COMPLETADA`, 13 conceptos |
| API `GET /v1/reportes/revision?periodo=1926` | `COMPLETADA`, 13 conceptos |
| API `GET /v1/reportes/revision?periodo=2026` | **404** (no importada) |
| Firebird Calidad | sin cambios (`AP_G_APLICADO_TIPO` = Q20) |

La cabecera de Entidad quedó en **Q20/2026**, coherente con Firebird, y la
entidad puede aplicar la Q20 por el flujo normal.

## Rollback

1. Restaurar filas desde las tablas `BAK_*_20261105` (bitácora por `AfectacionId`,
   REVISA por `IdRevision`, líneas por id).
2. Alternativa total: reejecutar `script-08-11-26-calidad.sql` sobre una base limpia.

## Pendiente (Fase 1b)

- Importar snapshots oficiales de Q18 (prod id 6) y Q19 (prod id 7) con su grafo
  (`SnapshotCalculoV2`/`Detalle`, `QnaSnapshotDetalle` 166+171, `Total`, `Fuente`,
  `FuenteDetalle`, `QnaProceso`, `SeleccionEvento`, `OficialActual`, transiciones,
  `QnaLegacy*`, históricos individuales y retenciones V3) para que
  “Revisión por Afiliado” de 1826/1926 muestre el detalle del concepto 2.
- Al importarlos, actualizar `Revision.LiquidacionSnapshotId` y
  `LineaCapturaPeriodo.LiquidacionSnapshotId` con el mapeo correspondiente.
- Q20 se generará en Calidad por el flujo normal cuando la entidad la aplique.
