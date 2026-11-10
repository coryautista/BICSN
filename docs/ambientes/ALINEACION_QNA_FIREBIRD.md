# Alineación de QNA con Firebird (2026-11-10)

Fuente de verdad: **Firebird**. El procedimiento `AP_G_APLICADO_TIPO(org0,org1,org2,org3)`
toma la última `FECHA_APLICACION` con movimientos aplicados (`aportacion_quincenal_resumen`,
`tipo IN ('AN','AC')`, o `'AF'` si no hay) y devuelve `fn_quincena_futura(periodo, +1)`, es
decir, la **siguiente quincena a trabajar**.

## Alcance

Solo empresas con credencial Firebird activa (`config.FirebirdOrganicaCredential`).
`04/24` está protegida y no se modifica. No se alteran filas históricas: únicamente se
inserta la QNA objetivo cuando falta, vía `afec.usp_RegistrarAfectacionOrg`.

## Calidad (aplicado)

| Empresa | Firebird | SQL antes | SQL después |
|---|---|---|---|
| 04/A2 | 2026 (2026-10-31) | Q16 | **Q20** |
| 04/B1 | 2026 | Q16 | **Q20** |
| 04/B2 | 2026 | Q16 | **Q20** |
| 04/24 | 2126 (2026-11-15) | Q21 | sin cambios (protegida) |
| 04/26, 04/56, 04/57, 04/B0 | 2026 | Q20 | sin cambios |
| 04/18, 04/23, 04/44, 04/60 | — | — | fuera de alcance (sin credencial) |

- Respaldo: `dbo.BAK_BitacoraAfectacionOrg_20261110b` (47 filas).
- Mensaje insertado: `QNA 2026 alineada desde Firebird` (`APLICAR`, `OK`).
- Script: `scripts/alinear-qna-firebird.ts` (preview por defecto; `--execute --confirm-quality=SII-ISSSSPEA`).

## Verificación (Calidad)

`GET /v1/aplicaciones-qna/periodo-trabajo`:

| Org | periodo | quincena | fechas |
|---|---|---|---|
| 04/A2, 04/B1, 04/B2 | 2026 | 20 | 2026-10-16 → 2026-10-31 |
| 04/B0, 04/56, 04/26, 04/57 | 2026 | 20 | 2026-10-16 → 2026-10-31 |
| 04/24 | 2126 | 21 | 2026-11-01 → 2026-11-15 |

Preview posterior: todas `SIN_CAMBIOS` (idempotente). `fechaFin` coincide con
`FECHAS_APLICACION` de Firebird.

## Producción (preparado, NO ejecutado)

```bash
# preview (solo lectura)
npx tsx scripts/alinear-qna-firebird.ts --environment=PRODUCCION
# ejecución (requiere autorización explícita)
npx tsx scripts/alinear-qna-firebird.ts --environment=PRODUCCION --execute --confirm-prod=SII-ISSSSPEA-PROD
```

Preview actual: credenciales Prod = `24, A2, B1, B2`; Firebird devuelve **2126 (Q21,
2026-11-15)** porque la última aplicación es Q20; `04/24` ya está en Q21 (protegida) y
`A2/B1/B2` no tienen bitácora 2026 → se alinearían a **Q21**. Respaldo previsto:
`dbo.BAK_BitacoraAfectacionOrg_20261110`. No se hizo ninguna escritura en Producción.

## Notas

- Solo cambia el periodo de trabajo; no genera líneas de captura, snapshots ni pagos.
- Las empresas alineadas siguen sin `lineaCapturaVigente` (igual que antes).
- El sync oficial continuará requiriendo cerrar la QNA actual (`TERMINADO` + línea) para
  avanzar a la siguiente.
