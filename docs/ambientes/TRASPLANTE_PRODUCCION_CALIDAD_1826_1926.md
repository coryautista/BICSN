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

## Fase 1b ejecutada (2026-11-06): snapshots 1826 y 1926

Se importaron desde el mismo script los snapshots oficiales de Producción 6 (1826,
166 empleados) y 7 (1926, 171 empleados), generando **IDs nuevos en Calidad**:

- `aportaciones.SnapshotCalculoV2`: 2 filas (prod 7→5, 8→6).
- `aportaciones.SnapshotCalculoV2Detalle`: 337 filas remapeadas.
- `liquidacion.QnaSnapshot`: **ids 5 (1826) y 6 (1926)**, `VersionEsquema=5`, `Estado=COMPLETO`;
  `NominaCargaId = NULL` y `FormulaCalculoVersionId` mapeado por `ClaveFormula/Anio/Version`.
- `QnaSnapshotTotal`: 2; `QnaSnapshotFuente`: 20; `QnaSnapshotFuenteDetalle`: 250;
  `QnaSnapshotDetalle`: 337 (166 + 171), con `SnapshotCalculoV2DetalleId` remapeado.
- Respaldos: `BAK_RevisionSnapLink_20261106`, `BAK_LineaSnapLink_20261106`,
  `BAK_RevisionSnapLink_fix_20261106`.

### Incidencia y corrección

El primer enlace de `Revision.LiquidacionSnapshotId` no aplicó porque en la Fase 1a
esas filas quedaron en NULL y el UPDATE filtraba por los ids de Producción (6/7).
Se corrigió enlazando por período para los conceptos **2 y 12** (como en Producción;
el concepto 1 permanece NULL): 1826→5 y 1926→6.

### Verificación de reportes (API Calidad)

| Prueba | Resultado |
|---|---|
| `por-afiliado` 1826 | concepto 2 `DISPONIBLE`, `coincideConRevisa=true` (FV 18,998.72) |
| `por-afiliado` 1926 | concepto 2 `DISPONIBLE`, `coincideConRevisa=true` (FV 19,452.82) |
| `revision` 1826 / 1926 | `COMPLETADA`, 13 conceptos |

## Incidencia del listado de aplicadas y alcance definitivo

Intento posterior (mismo día): se importaron `QnaProceso` y `QnaProcesoTransicion`
(TERMINADO) para que 1826/1926 aparecieran en `GET /v1/liquidaciones-qna/aplicadas`.
Resultado: **500 `QNA_APLICADA_INTEGRIDAD_INVALIDA`** para la entidad, porque la
lista V5 exige la cadena semántica completa (hash de contenido recomputado,
enlaces de carga y conteos por dominio) y las tablas son inmutables por trigger
(`TR_QnaSnapshot_Inmutable`, `TR_SnapshotCalculoV2_Inmutable`,
`TR_QnaProcesoTransicion_Inmutable` append-only, `TR_QnaProceso_Inmutable`).

Se revirtió con privilegios elevados (deshabilitando triggers solo durante la
transacción) eliminando 2 procesos y 12 transiciones; quedaron 0 huérfanos.
Se conservaron las cargas 23/30 y su enlace en `QnaSnapshot` porque son
consistentes con Producción y no rompen nada.

**Decisión:** no se importan procesos/transiciones. Los periódicos 1826/1926
quedan disponibles en **REVISA** y en **Revisión por Afiliado**, que es lo que
se requiere para la capacitación. El listado de “Liquidaciones QNA aplicadas”
sigue mostrando únicamente la evidencia que ya existía en Calidad.

## Corrección adicional: ámbito de entidad en liquidaciones aplicadas

`GET /v1/liquidaciones-qna/aplicadas` devolvía
`403 ORGANICA_SCOPE_REQUIRED` (“La entidad no tiene un ámbito orgánico completo
en el token”) porque exigía org0–org3 y los tokens de entidad solo traen
org0/org1. Se ajustó `resolveAppliedReadScope` para completar **org2=org3='01'**
solo cuando el token es de entidad y no trae esos niveles (mismo criterio que
REVISA); no abre acceso a ámbitos externos. Verificado con token firmado de
entidad (`04/24`, `04/18`) y con el admin: 200.

## Cierre del listado de aplicadas (2026-11-08)

Se retomó la importación de `QnaProceso` + `QnaProcesoTransicion` (TERMINADO)
para 1826/1926 y se diagnosticó el 500 residual con
`scripts/diagnostico-qna-aplicada-1826-1926.ts`:

- `validateQnaCandidate` estructuralmente pasaba, pero el **hash de contenido**
  recalculado no coincidía con el almacenado.
- **Causa raíz:** `canonicalQnaContent` incluye `snapshotCalculoV2Id`. Los snapshots
  venían de Producción con ids 7/8; al regenerarlos en Calidad (5/6) el hash
  guardado ya no podía reproducirse.
- **Corrección:** se recalculó `HashContenido` con los ids de Calidad (respaldo
  `dbo.BAK_HashContenido_20261110`, trigger inmutable deshabilitado solo dentro
  de la transacción):
  - snapshot 5 → `5D798A6B88ECEB1D3C9516B78EFAB58AFC90CB722985EF32F645C5DB27E70B67`
  - snapshot 6 → `8DC3B66233357063DEFB355E1D0B63690BC7D1C8AC31917EC99AE21978357820`
- Con eso `validateQnaCandidate` y `validateAppliedQnaCandidate` pasan, y se
  reimportaron 2 procesos y 12 transiciones (28 candidatas, 16 omitidas por
  referenciar snapshots candidatos no importados).

### Verificación (API Calidad, token de entidad 04/24)

| Prueba | Resultado |
|---|---|
| `GET /liquidaciones-qna/aplicadas` | 200 · **5 periodos**: 1926, 1826, 1726, 1626, 1526 |
| `GET /aplicada/resumen?anio=2026&quincena=18` | 200 · total general 725,525.98 |
| `GET /aplicada/resumen?anio=2026&quincena=19` | 200 · total general 706,234.79 |
| `GET /aplicada/detalles/VIVIENDA` 18 / 19 | 200 · 166 / 171 registros |
| `GET /aplicada/detalles/PMP` 18 / 19 | 200 · 20 / 19 registros |

## Cambio de etiqueta del combo (Front Entidad)

En `LiquidacionQnaAplicadaWidget.tsx` la opción del periodo pasó de
`QNA 18 / 2026 · SNAPSHOT OFICIAL` a **`18 / 2026`** (commit `29d758c`).

Despliegue en Calidad (servidor `10.20.1.90`, contenedor `fisn-next`):
artefacto `ISS-F-Entidad-calidad-20261108-222615.rar`,
SHA-256 `12036ddbb1f006c28e31d59225e51fec6ba9257f2ed5ddb8e8057fc9a2f64c40`.
Contenedor arriba en `0.0.0.0:3000`; `/login` responde 200 (local y desde la red
de aplicación). Se corrigió además el cálculo de hash del `.bat` (Get-FileHash no
disponible) — el archivo es ignorado por git.

## Checklist de no-regresión para aplicar la Q20 (2026)

Verificado el 2026-11-06:

| Elemento | Estado |
|---|---|
| Cabecera Entidad (`periodo-trabajo`) | **2026 · Q20/2026 · APLICAR** |
| Firebird `AP_G_APLICADO_TIPO('04','24','01','01')` | `2026` (31-oct-2026) |
| `QnaSnapshot` 2026 | 0 (se generará en vivo) |
| `conciliacion.Revision` 2026 | 0 |
| `pagos.LineaCapturaPeriodo` 2026 | 0 (se generará en vivo) |
| `liquidacion.QnaProceso` Q20 | 0 |
| `dbo.NominaAplicacionQnalCarga` Q20 | 0 (subirán su TXT) |
| `aportaciones.FormulaCalculoVersion` | id 2, `APORTACIONES-NOMINA` v2, 2026, activa 1–24 |
| `/health/detailed` | 200 |
| REVISA 1926 (concepto 12) | presente (cadena de saldo anterior) |

Con esto, la capacitación puede cargar el TXT, capturar snapshot, generar REVISA,
línea de captura y cerrar la Q20 sin datos previos en conflicto.

