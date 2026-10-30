# Especificación: Versionado anual de catálogos de puesto

Estado: BACKEND IMPLEMENTADO Y VALIDADO EN CALIDAD (front del wizard + Excel pendiente)
Fecha: 2026-10-30
Ambiente: Calidad (`SII-ISSSSPEA` + `/db/db/dbQna1426.fdb`)

## 1. Objetivo

Cada actualización anual (o regeneración) del catálogo de puestos de una orgánica
se hace creando una **nueva versión** que parte de la anterior:

1. **Preview**: carga la versión anterior como base y muestra conservadas /
   modificadas / agregadas / retiradas, con bloqueos y avisos.
2. **Activación** (transaccional, con `sp_getapplock` por orgánica): crea la
   cabecera nueva (letra siguiente A-Z), **copia las categorías con IDs nuevos**,
   cierra la vigencia de la versión anterior y **remapea las afiliaciones** a los
   nuevos IDs (el trigger `TR_AfiliadoOrg_CategoriaVersionada` registra el
   histórico por afiliado).
3. **Lote de aplicación**: lista los afiliados de la versión con su sueldo
   actual vs propuesto (y vs Firebird), permite descargar/editar/re-subir un
   **Excel** y aplicar en lote: actualiza la relación laboral y genera el
   movimiento `CS` hacia Firebird **solo donde hay diferencias**.

## 2. Endpoints (todos `admin`)

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/categoria-puesto-catalogos?org0&org1` | Versiones de la orgánica |
| GET | `/v1/categoria-puesto-catalogos/:id` | Cabecera + categorías |
| POST | `/v1/categoria-puesto-catalogos/generar-version/preview` | Preview del diff + bloqueos |
| POST | `/v1/categoria-puesto-catalogos/generar-version` | Crea y activa la versión |
| GET | `/v1/categoria-puesto-catalogos/:id/lote` | Cambios pendientes vs Firebird |
| POST | `/v1/categoria-puesto-catalogos/lote/preview` | Valida las decisiones del Excel |
| POST | `/v1/categoria-puesto-catalogos/lote/aplicar` | Aplica el lote (relación + movimiento CS + snapshot) |

## 3. Reglas

- Solo se versiona la versión **activa** de la orgánica.
- Las categorías **retiradas con afiliados asignados bloquean** la activación:
  primero se reasigna el puesto de cada afiliado (módulo de Asignación de
  Puestos) y el servidor reverifica dentro de la transacción.
- Las categorías copiadas reciben **IDs nuevos**; las filas de versiones cerradas
  quedan inmutables (trigger `TR_CategoriaPuestoOrg_CatalogoProtegido`).
- El remapeo usa contexto de sesión (`FechaEfectiva` = inicio de la nueva
  versión, `Motivo` = `VERSION <letra>-<año>: <motivo>`, `Actor`); el trigger
  escribe `afi.AfiliadoOrgCategoriaHistorico`.
- hashes (`FuenteHash`, `TabuladorHash`, `AsignacionesHash`) = SHA-256 del
  contenido copiado (trazabilidad de la fuente).
- Lote: valida interno existente en la versión, sueldo > 0, porcentaje 0-100,
  BC de un carácter, motivo ≥ 5; advierte si no hay `ORG_PERSONAL` activo en
  Firebird o si no hay diferencias.
- Aplicar lote exige ventana `ALTA_BAJA_CAMBIO`/`BA_MOVIMIENTO` vigente y
  respeta unicidad de movimiento por interno+quincena.

## 4. Validación en Calidad

| Prueba | Resultado |
|---|---|
| `GET /categoria-puesto-catalogos?org0=04&org1=A2` | 200 — versión A-2026 (cat 1, 22 categorías, 29 asignaciones, activa) |
| `GET /categoria-puesto-catalogos/10002` | 200 — letra A, 4 categorías con detalle completo |
| Preview con retiro de categoría con 1 asignación | 200 — **bloqueo** correcto ("Reasigna su puesto primero") |
| Preview modifica + agrega | 200 — resumen del diff sin bloqueos |
| `GET /categoria-puesto-catalogos/1/lote` | 200 — 29 filas, 29 con cambio, 4 sin Firebird |
| `POST lote/preview` decisión válida | 200 — `aAplicar: 1`, sin errores |
| Sin rol admin | 403 |
| DI (scope) | Repo + 2 servicios resuelven |
| Despliegue | `CALIDAD_ONLY_DEPLOY_OK` (artefacto `BICSN-calidad-20261030T164015Z.tar.gz`), Producción intacta |

La **activación real** de una versión nueva en Calidad no se ejecutó (es una
decisión de negocio: cerraría la versión A-2026 y remapearía afiliaciones); el
flujo SQL completo quedó validado con `ROLLBACK` en las pruebas del módulo de
asignación (mismo patrón de UPDATE + contexto + histórico).

## 5. Incidencia crítica corregida durante la validación

**El login de Calidad dejó de funcionar** (`500 LOGIN_FAILED` /
`Connection is closed`). Causa raíz: los servicios nuevos de
`categoriaPuestoCatalogo` llamaban `closeDatabaseConnection()` al terminar cada
operación; ese método **cierra el pool compartido de MSSQL de toda la
aplicación** (es para scripts CLI). Tras la primera operación de catálogo, el
pool muerto rompía login, `/me` y cualquier endpoint.

Corrección: los servicios de aplicación **nunca** cierran el pool
(`connectDatabase()` es idempotente y el pool vive mientras la app viva).
Adicionalmente se corrigió `ao.folio` → `a.folio` en el query del lote (la
columna está en `afi.Afiliado`).

## 6. Pendiente (front)

- Página `/categoria-puesto/catalogos` en el Administrador: listado de
  versiones, wizard de nueva versión (preview → activar) y lote con
  **Excel** (descargar con exceljs → editar → subir → preview → aplicar).
- Menú y accesos rápidos correspondientes.
