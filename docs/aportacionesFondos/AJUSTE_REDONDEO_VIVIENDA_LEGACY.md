# Ajuste de redondeo Vivienda (FH/FV) para alinear con Firebird legacy

Estado: **diagnóstico cerrado y validado en Producción; implementación aprobada (Opción A)**.
Fecha: 2026-11-02. Ambiente validado: Producción (`SII-ISSSSPEA-PROD` + Firebird `Afiliados`, rol `R_DETERMINA`), solo lectura.

## 1. Problema reportado

En la última QNA aplicada de Producción, órgano `04-24-01-01`, período **2026** (Q20/2026), el fondo de vivienda no cuadraba:

| Fuente | FH | FV | Vivienda (FH+FV) |
|---|---|---|---|
| Snapshot oficial BICSN (y `conciliacion.Revision`, `RevisionAplicacionHistorico`) | 4,878.68 | **19,514.52** | **24,393.20** |
| REVISA de DELPHI (lee Firebird aplicado) | 4,878.68 | **19,514.39** | **24,393.07** |
| Excel DELPHI recalculado sin redondeo por empleado | — | — | 24,393.29 |
| Suma exacta SBC×1.75% (171 empleados) | — | — | 24,393.2876 |

Diferencia a explicar: **FV −0.13** (19,514.52 vs 19,514.39). FH coincide exacto en los 171. DELPHI tampoco es consistente consigo mismo: su REVISA (24,393.07) difiere de su Excel recalculado (24,393.29) en 0.22.

## 2. Causa raíz (verificada al centavo)

Se ejecutaron sondas de solo lectura contra `FONDOS_ACT_CALC` (procedimiento escalar de Firebird que calcula los fondos por empleado; es el que usa `AP_S_FONDOS` y, por tanto, el que alimenta el REVISA de DELPHI).

Firma: `FONDOS_ACT_CALC(UNICO, SUELDO, OP, Q)` → `SARE, FRA, FRE, FHE, FVE, FAA, FAE, FAT, SQ, OPQ, QQ`. Depende de `FONDOS_PARAMETROS_ACTUALES`.

Sondas con bases conocidas (`UNICO=1`, devuelve `SQ = SUELDO` sin proporcionalizar):

| SUELDO | exacto FV (×1.40%) | FVE legacy | redondeo simple |
|---|---|---|---|
| 23,154.72 | 324.166080 | 324.17 | 324.17 |
| 6,410.38 | 89.745320 | **89.74** | 89.75 |
| 6,400.35 | 89.604900 | **89.61** | 89.60 |
| 3,512.50 | 49.175000 | 49.18 | 49.18 |
| 100.43 | 1.406020 | 1.41 | 1.41 |

**Fórmula legacy identificada:**

```text
FH_legacy  = round(SBC × 0.35%, 2)
VIV_legacy = round(SBC × 1.75%, 2)          -- vivienda combinada
FV_legacy  = VIV_legacy − FH_legacy          -- por diferencia
```

**Nuestro kernel** (`src/modules/aportacionesFondos/domain/services/AportacionesMonetaryKernel.ts`, líneas 75-76) redondea cada fondo de forma independiente:

```ts
const fh = component(proportionalSalary, parameters.FH_SUELDO);
const fv = component(proportionalSalary, parameters.FV_SUELDO);
```

La diferencia por empleado es `round(a+b) − round(a) − round(b) ∈ {−0.01, 0, +0.01}`.

## 3. Validación de la fórmula contra los datos reales

Aplicando `FV_legacy = round(SBC×1.75%) − round(SBC×0.35%)` a los 171 empleados del snapshot oficial 8 (`liquidacion.QnaSnapshotDetalle`):

| Concepto | Nuestro | Legacy | REVISA DELPHI | Coincide |
|---|---|---|---|---|
| FH | 4,878.68 | 4,878.68 | 4,878.68 | Sí |
| FV | 19,514.52 | **19,514.39** | **19,514.39** | Sí |
| Vivienda | 24,393.20 | **24,393.07** | **24,393.07** | Sí |

- Empleados con diferencia en FV: **15 de 171**, ±0.01 cada uno.
- Empleados con diferencia en FH: **0**.
- Efecto neto: **−0.13** en FV. **Causa probada al centavo.**

## 4. Qué se cobró realmente (importante)

- Los importes **aplicados y cobrados** en Firebird son los legacy (FV 19,514.39). La aplicación la ejecutan procedimientos de Firebird (`AP_P_APLICAR`, `AP_DN_APLICAR`) que calculan con la fórmula legacy y leen `APORTACION_QUINCENAL`.
- Nuestro backend **no escribe** `APORTACION_QUINCENAL`; solo lee `APORTACION_QUINCENAL_RESUMEN`.
- Los 19,514.52 viven únicamente en registros de cálculo de BICSN (snapshot oficial 8, `conciliacion.Revision`, `RevisionAplicacionHistorico`).
- **No existe error en el dinero cobrado**; existe divergencia entre nuestro registro de cálculo y lo aplicado.

## 5. Decisión tomada

1. **Opción A — alinear el kernel con la fórmula legacy.** Aprobada por el usuario, condicionada a que reproduzca los datos esperados (ya reproducidos: 19,514.39 / 4,878.68 / 24,393.07).
2. **No auditar otros fondos** (FRA, FRE, FAT quedan fuera de alcance por decisión del usuario).
3. **No modificar la QNA 20 ya aplicada.** Se documenta la divergencia conocida; el ajuste aplica de **QNA 21 en adelante**. Motivos:
   - Modificar Firebird implicaría alterar saldos ya cobrados (±0.01 en 15 empleados) y romper la consistencia actual con DELPHI.
   - Los snapshots son inmutables por diseño (triggers `TR_QnaSnapshot_Inmutable`, `TR_QnaSnapshotDetalle_Inmutable` y hash de contenido).
   - Revertir y re-aplicar la QNA es desproporcionado para 0.13.

## 6. Cambio a implementar

Archivo: `src/modules/aportacionesFondos/domain/services/AportacionesMonetaryKernel.ts` (método `calcularProporcionales`).

De:

```ts
const fh = component(proportionalSalary, parameters.FH_SUELDO);
const fv = component(proportionalSalary, parameters.FV_SUELDO);
```

A:

```ts
const fh = component(proportionalSalary, parameters.FH_SUELDO);
const viviendaCombinada = component(
  proportionalSalary,
  parameters.FH_SUELDO + parameters.FV_SUELDO
);
const fv = viviendaCombinada - fh;
```

Notas:
- La suma de tasas en escala interna (bigint ×1e9) es exacta.
- El total de vivienda por empleado se conserva; solo cambia el reparto FH/FV.
- `FAT = FAA + FAE` no se modifica.

## 7. Prueba de contrato a agregar

`scripts/test-aportaciones-vivienda-redondeo-legacy.ts` (registrar en `package.json` como `test:aportaciones:vivienda:legacy`), con casos verificados contra Producción:

| SBC | FH esperado | FV esperado |
|---|---|---|
| 6,410.38 | 22.44 | 89.74 |
| 23,154.72 | 81.04 | 324.17 |
| 3,512.50 | 12.29 | 49.18 |
| 6,400.35 | 22.40 | 89.61 |

Y la suma de los 171 SBC del snapshot 8 debe dar **FH 4,878.68 / FV 19,514.39 / Vivienda 24,393.07**.

## 8. Validación

1. `npm run build`.
2. Prueba de contrato (arriba).
3. Re-ejecución de la reconciliación contra `AP_S_FONDOS` (ver §9) desde el kernel modificado: cero diferencias.
4. Sin despliegue automático: empaquetar y publicar en Calidad para validar una quincena real antes de Producción.

### Estatus de implementación (2026-11-03)

- **Implementado** el cambio en `AportacionesMonetaryKernel.calcularProporcionales`.
- **Creada** la prueba `scripts/test-aportaciones-vivienda-redondeo-legacy.ts`
  (`npm run test:aportaciones:vivienda:legacy`): **OK**, 4 casos y el invariante
  `FH + FV = redondeo(SBC×1.75%)` sobre 8 bases.
- Pruebas de regresión ejecutadas sin cambios: `test:aportaciones:official-calculation`,
  `test:aportaciones:single-source`, `scripts/test-aportaciones-phase1.ts` (valores
  dorados FH 16.41 / FV 65.63 se conservan).
- `npm run build`: **OK**.
- Regresión cubierta: SBC 6,410.38 ahora produce FV 89.74 (antes 89.75).
- Re-validación agregada contra los 171 empleados del snapshot 8: **OK**.
  `kernelNuevo = { FH: 4,878.68, FV: 19,514.39, Vivienda: 24,393.07 }`,
  idéntico a `esperadoDelphi`; 15 empleados cambian respecto al cálculo anterior.
- **Commits**:
  - `32fb225` — ajuste del kernel, prueba de contrato y este documento.
  - `a15b4f4` — reporte Revisión por Afiliado (necesario para empaquetar).
- **Publicación en Calidad**: artefacto `BICSN-calidad-20261103T083857Z.tar.gz`,
  `CALIDAD_DEPLOY_OK`, contenedor `bicsn-des-api` recreado; `/health/detailed` 200
  con `mssql`, `firebird`, `dependencies` y `qna_legacy_dual_write` sanos.
  `GET /v1/reportes/revision/por-afiliado` responde 401 sin token (ruta presente).
  Producción no fue modificada (`prod=a6e85190...` registrado por el despliegue).
- **Nota de la sombra en Calidad**: la comparación kernel-vs-`AP_S_FONDOS` en
  Calidad para `1726` no es concluyente porque la población y las bases difieren
  (166 filas en snapshot con SBC del TXT frente a 161 filas en Firebird con otro
  estado de datos). La validación válida es la de Producción (§ arriba) y la de
  comportamiento de la regla (prueba de contrato).
- Pendiente: validar una quincena nueva generada en Calidad tras el despliegue y
  decidir la promoción a Producción.

## 9. Reproducción del diagnóstico (solo lectura)

Pareja obligatoria: `SII-ISSSSPEA-PROD` + Firebird `Afiliados` (`10.20.1.8:3050`), rol **`R_DETERMINA`** (usuario `DES`, igual que el Administrador). Verificar siempre con `npm run verify:database:environments`.

Consultas usadas:

```sql
-- Firebird: comportamiento de la fórmula legacy por empleado
SELECT SARE, FRA, FRE, FHE, FVE, FAA, FAE, FAT, SQ, OPQ, QQ
FROM FONDOS_ACT_CALC(1, :sueldo, 0, 0);

-- Firebird: totales aplicados de la quincena (procedimiento pesado, >120 s)
SELECT COUNT(*), SUM(FHE), SUM(FVE) FROM AP_S_FONDOS('04','24','2020');

-- SQL Server: bases y detalle del snapshot oficial
SELECT Interno, BaseCotizacionSueldoD6, FHD6, FVD6
FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId = 8;

-- SQL Server: registro de la aplicación
SELECT * FROM conciliacion.RevisionAplicacionHistorico WHERE Periodo = '2026';
```

Notas operativas:
- El usuario técnico (`FIREBIRD_USER` local) no tiene permisos de datos ni de ejecución de `AP_S_FONDOS`; se requiere el rol `R_DETERMINA`.
- La credencial de órgano del catálogo de Producción no se puede descifrar localmente (otra `FIREBIRD_CATALOG_MASTER_KEY`).
- `AP_S_FONDOS` excede 120 s; para agregados usar `FONDOS_ACT_CALC` por empleado o ampliar timeout.

## 10. Evidencia de contexto (Producción, solo lectura)

Snapshots y detalle por quincena:

| Período | Snapshot REVISA | VersionEsquema | Filas detalle | Concepto 2 concilia |
|---|---|---|---|---|
| 1526 | 1 | 4 | 0 | sin detalle |
| 1626 | 2 | 4 | 0 | sin detalle |
| 1726 | 3 | 4 | 0 | sin detalle |
| 1826 | 6 | 5 | 166 | exacto |
| 1926 | 7 | 5 | 171 | exacto |
| 2026 | 8 | 5 | 171 | exacto |

El detalle por afiliado nace con `VersionEsquema = 5`; en Producción empieza en **1826**.

## 11. Pendientes

- Implementar el cambio del kernel y la prueba de contrato.
- Documentar en el reporte REVISA la nota de divergencia conocida de QNA 20 (−0.13 en FV).
- Evaluar, si se requiere, una nota puntual en “Revisión por Afiliado” para el período 2026.
- Validación en Calidad de una quincena completa antes de promover a Producción.
