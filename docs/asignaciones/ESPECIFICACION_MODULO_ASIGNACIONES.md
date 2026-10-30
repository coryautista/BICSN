# Módulo de Asignación de Puesto a Afiliado

Estado: IMPLEMENTADO (backend + Front Administrador), pendiente de despliegue y validación E2E
Fecha: 2026-10-29
Ambiente de desarrollo: Calidad (`SII-ISSSSPEA` + `/db/db/dbQna1426.fdb`)

## 1. Objetivo

Firebird (`PERSONAL` + `ORG_PERSONAL`) almacena los datos operativos del afiliado
(sueldo, porcentaje, base/confianza) pero **no conoce el concepto de puesto**. La
relación afiliado-puesto y su trazabilidad viven en SQL Server
(`afi.AfiliadoOrg.CategoriaPuestoOrgId` + `afi.AfiliadoOrgCategoriaHistorico`).

Este módulo permite **asociar y cambiar el puesto de un afiliado desde la
Administración**, con estas reglas:

| Situación | Resultado |
|---|---|
| Los datos resultantes coinciden con Firebird | Solo se actualiza SQL Server (relación + histórico). Firebird no se toca y **no** se genera movimiento. |
| Hay cualquier diferencia (sueldo, porcentaje o base/confianza) | Se actualiza SQL Server y se genera un movimiento `CS` (tipo 5) para el **flujo existente** (`aplicar BDIsspea`), con su snapshot en `afi.MovimientoLaboralDetalle`. |

El módulo es **solo de Administración** (`requireAuth` + `requireRole('admin')`).

## 2. Endpoints

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/asignaciones/afiliados?q&org0&org1&limite` | Busca afiliados en Firebird (`PERSONAL` + `ORG_PERSONAL` activo) por interno, CURP, RFC o nombre. |
| GET | `/v1/asignaciones/relacion-actual?interno&org0&org1[&curp][&rfc]` | Relación vigente (SQL), datos de Firebird, diferencias, histórico y categorías disponibles del catálogo activo. |
| POST | `/v1/asignaciones/asignar` | Asigna o cambia la categoría de puesto. |

### Contrato de `POST /v1/asignaciones/asignar`

```json
{
  "interno": 70134,
  "org0": "04",
  "org1": "A2",
  "curp": "AESM740807MCMVLR07",
  "rfc": "AESM740807UH9",
  "categoriaPuestoOrgId": 40101,
  "aplicarSueldoCategoria": true,
  "sueldoManual": null,
  "periodo": "2126",
  "fechaMovimiento": "2026-10-29",
  "motivo": "Reasignación de puesto por cambio de área"
}
```

Respuesta (extracto):

```json
{
  "ok": true,
  "data": {
    "resolucion": "INTERNO",
    "internoSincronizado": false,
    "firebirdCambio": true,
    "diferencias": [{ "campo": "sueldo", "sql": 68512.72, "firebird": 18757.85 }],
    "categoriaAnterior": { "categoria": "85 C", "...": "..." },
    "categoriaNueva": { "categoria": "60 D", "...": "..." },
    "historicoGenerado": { "fechaEfectiva": "2026-10-29", "motivo": "..." },
    "movimiento": { "id": 123, "quincenaId": "2026-21", "tipoMovimientoId": 5 },
    "detalle": 45
  }
}
```

## 3. Reglas de negocio

1. **Resolución de la afiliación**: primero por `interno` en `afi.AfiliadoOrg`; si SQL
   aún no tiene el interno (caso IAPEMI previo al backfill), se resuelve por
   `CURP`/`RFC` dentro de la misma orgánica. En ese caso se **sincroniza el interno
   desde Firebird** en la misma transacción (`AfiliadoOrg.interno` y
   `Afiliado.interno` si estaba NULL). La respuesta informa `resolucion` e
   `internoSincronizado`.
2. **Categoría destino**: debe pertenecer a un **catálogo versionado activo** y estar
   **vigente** en `fechaMovimiento`. Las categorías legacy (sin catálogo) no son
   asignables (el trigger de `afi.AfiliadoOrg` las rechaza).
3. **Orgánica exacta**: la categoría debe coincidir en `Org0..Org3` con la afiliación.
4. **Valores resultantes**:
   - `sueldo` = ingreso de la categoría si `aplicarSueldoCategoria`, si no el
     `sueldoManual` indicado (obligatorio en ese caso), si no el sueldo vigente.
   - `porcentaje` y `base/confianza` provienen de la categoría; si la categoría no los
     define, se conservan los actuales.
5. **Diferencia con Firebird**: se comparan `sueldo`, `porcentaje` y `bc` con
   tolerancia 0.01 en importes. Si no hay diferencias: **solo SQL Server**.
6. **Ventana de calendario**: `ALTA_BAJA_CAMBIO` / `BA_MOVIMIENTO` del día actual solo
   es exigida cuando se genera movimiento CS (es decir, cuando hay cambio en
   Firebird). En el caso "solo asociación SQL" no se requiere.
7. **Unicidad de movimiento**: si hay movimiento CS se valida
   `validarMovimientoUnicoEnPeriodo` (interno + año + quincena) y
   `validarMovimientoAntesDeTxt` (no capturar después de un TXT aplicado).
8. **Trazabilidad**: el trigger `TR_AfiliadoOrg_CategoriaVersionada` escribe el
   histórico (`AfiliadoOrgCategoriaHistorico`) con anterior/nuevo, fecha efectiva,
   motivo y actor; el comando pasa además `CategoriaPuestoOperacionUuid`.

## 4. Transacción

```
BEGIN
  validarMovimientoAntesDeTxt
  validarMovimientoUnicoEnPeriodo          (solo si hay cambio en Firebird)
  UPDATE afi.AfiliadoOrg SET CategoriaPuestoOrgId, sueldo, porcentaje, bc
     (con contexto: CategoriaPuestoFechaEfectiva / Motivo / Actor)
     -> el trigger valida y escribe el histórico
  INSERT afi.Movimiento (tipo 5)          (solo si hay cambio en Firebird)
  INSERT afi.MovimientoLaboralDetalle      (solo si hay cambio en Firebird)
COMMIT
```

El movimiento CS **no** aplica el cambio en Firebird en el momento: se captura y se
aplica con el flujo existente (`aplicar BDIsspea`) en su quincena, con la misma
semántica de los cambios de sueldo de Entidad.

## 5. Componentes

Backend (`src/modules/asignaciones/`):

```
asignaciones.routes.ts              Rutas /v1/asignaciones/*
asignaciones.schemas.ts             Zod: búsqueda, relación y asignación
domain/entities/Asignacion.ts       Tipos de dominio
domain/errors.ts                    Errores (404/400/409/500)
application/queries/BuscarAfiliadosAsignacionQuery.ts
application/queries/GetRelacionActualAsignacionQuery.ts
application/commands/AsignarCategoriaCommand.ts
infrastructure/persistence/AsignacionesRepository.ts   SQL Server (relación, histórico, categorías)
infrastructure/firebird/AsignacionesFirebirdService.ts  Firebird (búsqueda y ORG_PERSONAL)
infrastructure/errorHandler.ts
```

Registro: `src/di/container.ts` (scoped) y `src/app/routeRegistrar.ts` (prefix `/v1`).

Front Administrador (`ISS-F-Administrador`):

```
src/entities/asignaciones/asignaciones.types.ts        Contratos Zod
src/services/asignaciones/asignaciones.api.ts           Cliente HTTP tipado
src/features/asignaciones/components/AsignacionPuestosUI.tsx
src/app/(private)/categoria-puesto/asignaciones/page.tsx  Ruta /categoria-puesto/asignaciones
```

La ruta queda cubierta por el middleware existente de rutas protegidas
(`/categoria-puesto/:path*`).

## 6. Validación ejecutada (Calidad)

### Visibilidad en el menú (escritura autorizada)

El menú del Administrador es dinámico (`GET /v1/menus` → `dbo.Menu`). La fila se
creó **por la API** (no por SQL directo), que valida nombre único, padre
existente, ausencia de ciclos y `orden ≥ 0`.

| Campo | Valor |
|---|---|
| `id` | 35 |
| `nombre` | Asignación de Puestos |
| `componente` | `categoria-puesto/asignaciones` |
| `parentId` | 14 (Catálogos) |
| `icono` | `faUserCheck` |
| `orden` | 26 (justo debajo de *Categoria Puesto*, orden 25) |
| Rol | `admin` (`537E433E-F36B-1410-80A6-00A5CBF95890`) vía `auth.RoleMenu` (vínculo 321) |

Verificación:

| Prueba | Resultado |
|---|---|
| `POST /v1/menus` | 201 con la fila 35 |
| `POST /v1/roles/{roleId}/menus` | 201 (vínculo 321) |
| `GET /v1/menus` | 26 → 27 menús; la fila 35 presente |
| Orden bajo *Catálogos* | `… 25:Categoria Puesto \| 26:Asignación de Puestos` |
| `GET /v1/roles/{roleId}/menus` | 25 → 26 menús del rol |
| Front publicado → proxy → `GET /v1/menus` | 200 con 27 menús, incluida la fila 35 |
| Conteos en BD | `dbo.Menu` 27 (1 nuevo), `auth.RoleMenu` 45 (1 nuevo) |

Rollback: `DELETE /v1/menus/35` y quitar el vínculo del rol.

### Validación funcional por HTTP| Prueba | Resultado |
|---|---|
| Búsqueda Firebird por interno (`70134`) | 1 resultado: CURP/RFC/nombre/sueldo/%/BC |
| Búsqueda por nombre | 5 resultados |
| Relación actual por interno | `CONSISTENTE`, 22 categorías disponibles |
| Relación actual por CURP (sin interno en SQL) | Resuelve la afiliación y su Firebird |
| UPDATE con contexto de trigger | `AfiliadoOrg` actualizado (categoría 40101, sueldo 68512.72) |
| Histórico | Fila creada con `Motivo`, `CreatedBy` y `FechaEfectiva` |
| Movimiento CS | Fila creada (tipo 5, quincena `2026-21`) |
| Snapshot `MovimientoLaboralDetalle` | Insertado con subtipo `CATEGORIA_SUELDO` |
| Rollback | Sin residuos: `MovimientoLaboralDetalle` = 0 y el histórico sin incremento |
| Resolución DI (scope) | Las 5 dependencias del módulo resuelven |
| Despliegue a Calidad | `CALIDAD_ONLY_DEPLOY_OK` (artefacto `BICSN-calidad-20261030T052538Z.tar.gz`), Producción sin cambios |
| Salud post-deploy | `/health/detailed` 200; `mssql`, `firebird`, `dependencies` y `qna_legacy_dual_write` OK |
| Rutas nuevas | `/v1/asignaciones/afiliados`, `/v1/asignaciones/relacion-actual` respondiendo (401 sin token, igual que el resto de rutas protegidas) |

### Validación E2E por HTTP (token admin firmado con el secreto local, sin escribir en la BD)

| Caso | Resultado |
|---|---|
| `GET /asignaciones/afiliados?org0=04&org1=A2&q=70134` | 200 — 1 afiliado (CURP, RFC, nombre, sueldo, %, BC) |
| `GET /asignaciones/relacion-actual?interno=70134&org0=04&org1=A2` | 200 — `CONSISTENTE`, Firebird 18757.85/60/C, 22 categorías disponibles, sin diferencias |
| `POST /asignaciones/asignar` con motivo corto | 400 `FST_ERR_VALIDATION` |
| `POST /asignaciones/asignar` con fecha fuera de la quincena | 400 `ASIGNACION_INVALID_DATA` |
| `POST /asignaciones/asignar` con categoría de otra orgánica | 409 `ASIGNACION_CONFLICT` |
| `GET /asignaciones/afiliados` sin rol admin | 403 `FORBIDDEN` |

### Incidencias detectadas y corregidas por la E2E

1. **Errores de validación como 500**: `parsePeriodoMovimiento` y
   `validarFechaMovimientoPeriodo` se ejecutaban fuera del `try` del comando, por lo
   que `MOVIMIENTO_FECHA_FUERA_QUINCENA` terminaba como error interno. Ahora se
   traducen a `AsignacionValidationError` (400).
2. **Origen de `fail()` invertido**: la firma es `fail(mensaje, codigo)` y los
   handlers de `categoriaPuestoOrg` y `asignaciones` llamaban `fail(codigo, mensaje)`,
   de modo que el front recibía el código en el campo `message` y el mensaje real en
   `code`. Se corrigió en ambos handlers para que la UI muestre el texto real.
3. **Trampa de la quincena**: la política de backend mapea quincenas impares al 1-15
   del mes y pares al 16-fin (octubre = 19 y 20). El front ahora **calcula el
   periodo QQAA a partir de la fecha del movimiento** con la misma regla, para
   evitar el rechazo por fecha fuera de quincena.

### Incidencia durante el despliegue

El primer despliegue falló el health check con `Failed to register modules routes`:
Awilix resuelve las dependencias **por nombre de parámetro** y las clases del módulo
usaban `repo`/`firebird` mientras el contenedor registraba
`asignacionesRepo`/`asignacionesFirebirdService`. Se corrigieron los nombres y se
validó la resolución del scope antes de redesplegar.

## 7. Riesgos y pendientes

- **Residuo de contexto de sesión**: si el `UPDATE` falla dentro del batch, la
  bandera `CategoriaPuestoAllowUpdate` puede quedar activa en la conexión del pool.
  Se limpia al inicio y al final de cada batch; el riesgo residual está documentado
  en el plan del módulo.
- **Ventana de calendario**: en Calidad no hay ventanas activas; el flujo con
  movimiento CS solo podrá probarse cuando exista una ventana.
- **IAPEMI sin interno en SQL**: el módulo resuelve por CURP/RFC y sincroniza el
  interno, pero el backfill masivo de internos sigue pendiente de autorización.
- **Fase 2 pendiente**: el movimiento CS captura una fila nueva en `afi.Afiliado`
  (patrón actual del sistema). El plan de identidad
  (`docs/afiliado/PLAN_IDENTIDAD_AFILIADO_MOVIMIENTOS_LABORALES.md`) sigue
  pendiente para dejar de duplicar la persona.
- **Versionado anual**: la generación de nuevas versiones de catálogo (con Excel
  descargable/editable y lote) queda para la siguiente fase; este módulo es el
  insumo manual para resolver las asociaciones antes de activar una versión.
