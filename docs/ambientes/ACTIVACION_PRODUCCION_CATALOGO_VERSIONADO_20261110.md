# Activación de Producción — catálogo versionado y alta de afiliado (2026-11-10)

Ambiente: **Producción** (`SII-ISSSSPEA-PROD`, Firebird `Afiliados`).
Autorización: explícita del responsable (aplicar pendientes, catálogo solo 04/24,
prueba de alta con ROLLBACK, incluir filtro de puestos y fix de baja).

## Motivo

El código desplegado el 2026-11-09 ya consultaba `afi.CategoriaPuestoCatalogo` y
`afi.AfiliadoOrgVigente`, objetos que **no existían** en Producción. Consecuencia:

- `GET /v1/categoria-puesto-org/me` fallaba con `Invalid object name
  'afi.CategoriaPuestoCatalogo'` → el selector de categorías de la alta quedaba vacío.
- El alta quedaba bloqueada y la baja fallaba al crear el histórico
  (`FK_AfiliadoOrg_CategoriaPuestoOrg` en Calidad por `categoriaPuestoOrgId = 0`).

## Respaldos

- `BACKUP DATABASE [SII-ISSSSPEA-PROD]` →
  `/var/opt/mssql/data/SII-ISSSSPEA-PROD_20261110_pre_catalogo.bak`
  (`RESTORE VERIFYONLY` OK; sin compresión: SQL Server Express).
- Tablas: `dbo.BAK_CategoriaPuestoOrg_20261110` (45),
  `dbo.BAK_AfiliadoOrg_20261110` (39), `dbo.BAK_Movimiento_20261110` (39).

## Migraciones aplicadas (en orden, `sqlcmd -I -b`)

| Migración | Resultado |
|---|---|
| `20261025_32_create_categoria_puesto_versionado.sql` | OK |
| `20261025_33_verify_...` | OK |
| `20261025_34_widen_afiliado_org_precision.sql` | OK |
| `20261025_35_verify_...` | OK |
| `20261028_37_movimiento_laboral_detalle.sql` | OK |
| `20261028_38_verify_...` | OK |
| `20261104_39_create_afiliado_org_vigente.sql` | OK |
| `20261104_40_verify_...` | OK |
| `20261104_41_backfill_afiliado_org_vigente.sql` | 39 filas origen, 24 identidades, **24 ACTIVA** insertadas |
| `20261104_42_verify_...` | `AFILIADO_ORG_VIGENTE_BACKFILL_VERIFICACION_OK` |
| `20261104_43_autorizacion_categoria_vigente.sql` | OK |
| `20261104_44_verify_...` | OK |
| `20261110_45_fix_qna_legacy_projection_sueldo_base.sql` | OK |

Se omitieron `20261025_36/37` (re-secuencias): las secuencias
`afi.seq_afi_Afiliado_id` (87) y `afi.seq_afi_AfiliadoOrg_id` (87) ya están
alineadas con `MAX(id)`; no se reiniciaron para evitar saltos innecesarios.

## Catálogo 2026-A de 04/24

Script generalizado: `scripts/crear-catalogo-04-24-calidad.ts`
(`--environment=PRODUCCION --confirm-prod=SII-ISSSSPEA-PROD`).

- Catálogo `CategoriaPuestoCatalogoId = 1`: `04/24/01/01`, 2026, versión 1 (`A`),
  `VigenciaInicio=2026-01-01`, `Activo=1`.
- Hashes: fuente `0044CD34…`, tabulador `B1F6DA6A…`, asignaciones `4F53CDA1…`
  (idénticos a Calidad; las 26 categorías son iguales).
- **26/26 categorías enlazadas**, 0 legacy restantes.
- Respaldos: `dbo.BAK_CategoriaPuestoCatalogo_20261110`,
  `dbo.BAK_CategoriaPuestoOrg_0424_20261110`.

## Cambios de código desplegados

1. `nominaCargaId` nullable en el contrato de liquidaciones aplicadas (lista,
   resumen y detalles) y `organica2/3` nullable; `advertencias.dominio` libre
   (permite `RESUMEN`/`REVISION`). Mapper normaliza orgánicas nulas.
2. Migración 45: `COALESCE(BaseCotizacionSueldoD6,0)` en el oráculo esperado y en
   los inserts legacy (AHORRO/VIVIENDA/CAIR) de
   `liquidacion.spProyectarLegacyDesdeSnapshotV5Core`, para QNA aplicada sin nómina.
3. `categoriaPuestoOrgId <= 0` se normaliza a `NULL` (servicio, schema y bind SQL):
   elimina el error de FK en baja, cambio de sueldo, suspensión y terminación.
4. `/categoria-puesto-org/me` filtra `CategoriaPuestoCatalogoId IS NOT NULL AND
   cat.Activo = 1`: el selector de alta solo ofrece categorías utilizables.

## Despliegues

| Artefacto | Detalle |
|---|---|
| Backend Calidad | `BICSN-calidad-20261110T193725Z.tar.gz`, `BICSN-calidad-20261110T194911Z.tar.gz` |
| Backend Producción | `BICSN-produccion-20261110T200208Z.tar.gz` (`firebird_target=AFILIADOS`) |
| Front Entidad Calidad | `ISS-F-Entidad-calidad-20261110-135116.rar` (tipo nullable) |

## Validación

Producción:

- `GET /health` → 200.
- `GET /v1/categoria-puesto-org/me` (usuario 04/24) → **200 con 26 categorías**.
- `GET /v1/liquidaciones-qna/aplicadas?page=1&pageSize=50` → 200.
- `scripts/verificar-alta-produccion-rollback.ts`:
  `categorias_invalidas_trigger=0`, `ALTA_VIGENTE_OK`, `ROLLBACK_TEST_OK`,
  `persistidos_despues_rollback={vigentes:0, afiliadoorg:0}`.
- Logs de `bicsn-prod-api`: sin errores tras el despliegue.

Calidad:

- `GET /v1/liquidaciones-qna/aplicadas?page=1&pageSize=500` → **200**, 6 periodos
  (2026-15 … 2026-20), con `nominaCargaId = null` en Q20 tolerado.
- `GET /v1/liquidaciones-qna/aplicada/resumen?anio=2026&quincena=20` → 200.
- `GET /v1/liquidaciones-qna/aplicada/detalles/AHORRO?...` → 200.
- Proyección legacy Q20 re-ejecutada: estado **COMPLETE**, 12 dominios conciliados
  (AHORRO 172/172, RESUMEN 7/7, REVISION 1/1).

## Notas y pendientes

- Q20 de Calidad conserva una advertencia de conciliación de intentos fallidos
  previos; `liquidacion.QnaLegacyReconciliacion` es append-only (no se elimina).
- El alta real en Producción queda a cargo del usuario; el ensayo con ROLLBACK
  valida el trigger de categoría versionada y la FK con `NULL`.
- Producción no requiere el cambio de front de Entidad: el filtro de categorías
  es del backend. El front de Calidad ya se actualizó por el contrato nullable.
- `docs/POLIZA.pdf` permanece sin versionar (ajeno a este cambio).

## Rollback

- Código: redesplegar el artefacto anterior (`BICSN-produccion-20261109T060818Z.tar.gz`).
- Esquema/datos: restaurar `dbo.BAK_*_20261110`; para revertir el catálogo usar el
  respaldo; el desenlace categoría→catálogo exige deshabilitar temporalmente
  `TR_CategoriaPuestoOrg_CatalogoProtegido` con privilegios elevados.
- Respaldo completo: `/var/opt/mssql/data/SII-ISSSSPEA-PROD_20261110_pre_catalogo.bak`.
