# Plan: Identidad de Afiliado y Movimientos Laborales

Estado: EN EJECUCION (Fases 0-1 activas)
Fecha: 2026-10-28
Ambiente de trabajo: Calidad (`SII-ISSSSPEA` + `/db/db/dbQna1426.fdb`)

## 1. Problema

### 1.1 Duplicados de CURP en afi.Afiliado

En Calidad existen 5 CURP duplicadas (12 filas). Causa confirmada con datos:

- `afi.Afiliado` no tiene unicidad por CURP, RFC ni interno/periodo.
- Alta completa, bajas y cambio de sueldo ejecutan `INSERT afi.Afiliado + INSERT afi.AfiliadoOrg + INSERT afi.Movimiento` en cada captura.
- La unica proteccion vigente es `validarMovimientoUnicoEnPeriodo` (interno+anio+quincena), que se omite si `interno` es NULL/0.

Caso emblematico 74/361 (CURP `AESM740807MCMVLR07`):

| Fila | Origen | Interno | Categoria | Movimiento |
|---|---|---:|---:|---|
| 74 | Migracion IAPEMI 26/oct | NULL | 40106 | ninguno |
| 361 | Baja permanente 28/oct | 70134 | NULL | tipo 2 (Renuncia) 2026-16 |

Conclusion: 361 es una captura de baja, no el registro canonico. La fila base IAPEMI es la 74. El backfill de internos NO debe excluir la 74 por compartir CURP con una captura de movimiento.

### 1.2 Categoria-puesto efimera

- El alta exige `categoriaPuestoOrgId` pero ningun INSERT de `afi.AfiliadoOrg` lo persistia: `CreateCompleteAfiliadoCommand.ts` y `AfiliadoCompositeCreationService.ts` omitian la columna.
- El trigger `TR_AfiliadoOrg_CategoriaVersionada` (validacion + historico) nunca se disparaba por operaciones HTTP.
- El selector de edicion (baja/cambio sueldo) cambia sueldo/porcentaje/bc en pantalla pero no envia el ID de categoria.
- No existe operacion de cambio de puesto; solo AL, BA, LI, LT, CS, LB.

## 2. Decision funcional (aprobada por el usuario)

Cambios de categoria/puesto y sueldo son INDEPENDIENTES. Puede cambiar solo categoria, solo sueldo, o ambos. El backend determina el subtipo comparando valores actuales vs nuevos:

| Subtipo | Categoria | Sueldo |
|---|---|---|
| `CATEGORIA` | cambia | se conserva |
| `SUELDO` | se conserva | cambia |
| `CATEGORIA_SUELDO` | cambia | cambia |

Firebird no tiene codigo propio para cambio de puesto; los tres subtipos se envian como `CS` via `DP_EDITA_ENTIDAD` (pendiente prueba de contrato en Calidad).

## 3. Modelo objetivo

```text
afi.Afiliado                          persona (hoy: snapshot por movimiento)
afi.AfiliadoOrg                       relacion laboral vigente (sueldo, organica, interno,
                                      CategoriaPuestoOrgId)  <-- NO requiere tabla nueva
afi.AfiliadoOrgCategoriaHistorico     historico de categoria (ya existe, inmutable)
afi.Movimiento                        evento (alta/baja/suspension/cambio)
  + AfiliadoOrgId                     FK nueva: relacion exacta usada por el movimiento
afi.MovimientoLaboralDetalle (NUEVA)  snapshot inmutable del movimiento:
                                      categoria anterior/nueva, sueldo anterior/nuevo,
                                      porcentaje, bc, organica, interno, subtipo
```

No se crea otra tabla de relacion afiliado-categoria: la vigente vive en `AfiliadoOrg.CategoriaPuestoOrgId` y el historico ya existe.

## 4. Migracion SQL Server

- `database/migrations/20261028_37_movimiento_laboral_detalle.sql`: idempotente.
  - `afi.Movimiento.AfiliadoOrgId BIGINT NULL` + FK + indice filtrado.
  - `afi.MovimientoLaboralDetalle` con FKs a Movimiento/Afiliado/AfiliadoOrg/CategoriaPuestoOrg, CK de subtipo, CK de cambio real (al menos categoria o sueldo deben diferir), unica por MovimientoId, trigger de inmutabilidad.
- `database/migrations/20261028_38_verify_movimiento_laboral_detalle.sql`: verificacion post-apply.
- Executor: `scripts/migrate-movimiento-laboral-calidad.ts` (preview/apply con `--execute --confirm-quality=SII-ISSSSPEA`).

## 5. Fases

### Fase 0 - Contencion y diagnostico (COMPLETADA)
- [x] Pausar UPDATE de internos hasta reclasificar duplicados.
- [x] Preview backfill distingue afiliacion base vs captura de movimiento (usa conteo de movimientos): 74 pasa a MATCH con flag `curpCompartidaConCaptura`.
- [x] Inventario de CURP repetidas: 5 CURP / 12 filas (tipos 1, 2 y 5).

### Fase 1 - Corregir alta y categoria (EN EJECUCION)
- [x] Persistir `CategoriaPuestoOrgId` en INSERT de AfiliadoOrg (alta completa y servicio compuesto).
- [x] Corregir `OUTPUT INSERTED.*` sobre AfiliadoOrg en `CreateCompleteAfiliadoCommand` (rompia por trigger; mismo fix ya aplicado antes al servicio compuesto).
- [x] Configurar contexto de sesion del trigger: `CategoriaPuestoFechaEfectiva` (fechaMovimiento), `CategoriaPuestoMotivo`, `CategoriaPuestoActor`; limpieza posterior.
- [x] Exponer `categoriaPuestoOrgId` en la respuesta del alta.
- [x] Migracion 37 aplicada en Calidad (`MOVIMIENTO_LABORAL_MIGRATION_APPLIED_OK` + `MOVIMIENTO_LABORAL_VERIFY_OK`, archivo 38 sin fallos).
- [ ] Opcion 3a para interno en altas nuevas (buscar por CURP/RFC; NULL si no existe; rechazar ambiguo). Pendiente de implementar en ruta/command.
- [ ] Normalizar CURP/RFC (trim + mayusculas) en rutas/commands. Pendiente.
- [ ] Proteccion idempotente contra reenvio de alta. Pendiente (requiere decision de llave).

### Fase 2 - Corregir baja y cambio de sueldo (PARCIAL)
1. [x] Endpoint `GET /v1/afiliadoOrg/actual?interno&org0&org1` para resolver la relacion vigente.
2. [x] Front Enidad envia `categoriaPuestoOrgId` en cambio de sueldo y las cuatro bajas; el selector preselecciona la categoria vigente.
3. [x] Checkbox "Aplicar el sueldo de la categoria" para cambio solo de categoria vs categoria+sueldo.
4. [ ] Servidor debe crear solo Movimiento + MovimientoLaboralDetalle (hoy sigue insertando una persona por movimiento).
5. [ ] Resolver afiliado/relacion vigente por interno+organica en servidor; no confiar en la copia completa del frontend.
6. [ ] Backfill de internos (27 filas) tras validar el flujo.

### Fase 3 - Cambio de puesto como operacion explicita (PENDIENTE)
1. Nuevo endpoint/flujo con subtipos CATEGORIA/SUELDO/CATEGORIA_SUELDO (seccion 2).
2. Frontend: controles separados + casilla "aplicar sueldo de la nueva categoria".
3. Persistencia: actualizar AfiliadoOrg (categoria y/o sueldo) al aplicar; trigger escribe historico; snapshot en MovimientoLaboralDetalle.
4. Prueba de contrato Firebird `CS` en Calidad.

### Fase 4 - Canonicalizacion gradual (PENDIENTE)
1. Poblar `Movimiento.AfiliadoOrgId` y snapshots retroactivamente.
2. Seleccion canonica por CURP normalizada + interno con reglas auditables.
3. Detener creacion de nuevos Afiliado duplicados (cierre de Fase 2).
4. Unicidad CURP normalizada solo tras saneo.

### Fase 5 - Pruebas (PENDIENTE)
Alta con/sin interno; reenvio; categoria de otra organica (trigger 52025); baja sin duplicar; cambio sueldo conservando categoria; cambio puesto con historico; concurrencia interno+periodo; aplicacion Firebird; regresion nomina/dias laborados; caso 74/361.

## 6. Riesgos conocidos

- Contexto de sesion persiste en la conexion del pool si el INSERT falla; el trigger solo lo consume cuando cambia la categoria, y toda escritura de categoria setea su propio contexto. Riesgo residual documentado.
- El trigger exige coincidencia exacta de organica (Org0-Org3) entre AfiliadoOrg y la categoria: altas con claveOrganica2/3 distintas a las de la categoria fallaran con 52025 (comportamiento deseado, hoy sin mapeo de error amigable).
- `MAX(folio)+1` fuera de transaccion y sin unicidad de periodo en BD siguen abiertos (se cierran en Fase 2/4).

## 7. Bitacora

| Fecha | Fase | Estado | Evidencia |
|---|---|---|---|
| 2026-10-28 | 0 | COMPLETADA | Query duplicados: 5 CURP/12 filas; 74=migracion IAPEMI, 361=captura baja |
| 2026-10-28 | 1 | EN EJECUCION | Migracion 37+38 creadas; codigo alta/compuesto persiste categoria con contexto de trigger; OUTPUT corregido |
| 2026-10-28 | 1 | APLICADA | Migracion 37 aplicada en Calidad con verificacion 38 OK; preview backfill reclasificado: 27 actualizables (74=MATCH con flag de CURP compartida con captura) |
| 2026-10-29 | 1 | DESPLEGADA | Backend desplegado en Calidad (`CALIDAD_ONLY_DEPLOY_OK`, Produccion intacta); `/health/detailed` OK; alta con categoria validada con rollback (historico con motivo/actor/fecha); `/afiliadoOrg/actual` responde 401 sin token y devuelve relacion para interno 70134 |
| 2026-10-29 | 2 | PARCIAL | Front Entidad con commits `feat(auth)`, `fix(categoria-puesto)`, `feat(afiliado)`; typecheck, eslint y build OK; despliegue front pendiente de llave SSH de 10.20.1.90 |
