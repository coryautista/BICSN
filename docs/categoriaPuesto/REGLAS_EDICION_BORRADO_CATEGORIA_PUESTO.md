# Reglas de edición y borrado de Categorías de Puesto

Estado: IMPLEMENTADO en backend y Front Administrador
Fecha: 2026-10-29

Este documento fija el ciclo de vida de `afi.CategoriaPuestoOrg` y los ajustes
técnicos aplicados al CRUD, que fallaba al **actualizar** y al **eliminar**.

## 1. Causa de los errores anteriores

`afi.CategoriaPuestoOrg` tiene el trigger `TR_CategoriaPuestoOrg_CatalogoProtegido`
(`AFTER UPDATE, DELETE`). El CRUD usaba:

- `UPDATE ... OUTPUT INSERTED.*` y `DELETE ... OUTPUT DELETED.*`: con triggers
  activos, SQL Server rechaza el `OUTPUT` sin `INTO`, por lo que ambas operaciones
  fallaban siempre.
- Sin contexto `CategoriaPuestoAllowUpdate`: el trigger exige contexto autorizado
  para modificar categorías que pertenecen a un catálogo versionado.
- Sin verificación de referencias: el borrado físico de una categoría en uso
  chocaba con las FK de `afi.AfiliadoOrg` y `afi.AfiliadoOrgCategoriaHistorico`.
- Front: los `catch` mostraban "Error al actualizar"/"Error al eliminar" sin el
  mensaje real del backend.

## 2. Ciclo de vida

| Estado | Editar | Eliminar |
|---|---|---|
| Categoría **legacy** (sin catálogo) | Sí | Sí, solo si **no tiene ninguna referencia** y con confirmación |
| Categoría de **catálogo activo** | Sí, con contexto autorizado | **No**: se retira en una nueva versión del catálogo |
| Categoría de **catálogo cerrado** | No (inmutable para trazabilidad) | **No** |

Referencias que bloquean el borrado (se cuentan en servidor, dentro de la misma
operación):

- `afi.AfiliadoOrg.CategoriaPuestoOrgId` (asignación vigente).
- `afi.AfiliadoOrgCategoriaHistorico` (anterior o nueva).
- `afi.MovimientoLaboralDetalle` (anterior o nueva).

Cerrar la vigencia de una categoría versionada también se bloquea si tiene
afiliados asignados: primero debe reasignarse el puesto de cada afiliado.

"Retirar" una categoría **no** es borrarla: significa que no se copia a la nueva
versión del catálogo; la fila original permanece para conservar la trazabilidad.

## 3. Ajustes técnicos aplicados

### Backend (`src/modules/categoriaPuestoOrg/`)

- `infrastructure/persistence/CategoriaPuestoOrgRepository.ts`
  - `OUTPUT` directo sustituido por `OUTPUT INSERTED.id INTO @tabla` + `SELECT`
    (create, update y delete) por la existencia de triggers.
  - `UPDATE` con alias en el destino (`UPDATE c SET ... FROM afi.CategoriaPuestoOrg c`).
  - Contexto de sesión `CategoriaPuestoAllowUpdate` established y limpiado dentro
    del mismo batch, solo para categorías versionadas.
  - Nueva consulta `contarReferencias()`.
  - `SELECT` ampliado con `CategoriaPuestoCatalogoId` y `CatalogoActivo` (join a
    `afi.CategoriaPuestoCatalogo`).
  - `Porcentaje` como `INT` y `IngresoBrutoMensual` como `DECIMAL(18,2)`.
- `application/commands/UpdateCategoriaPuestoOrgCommand.ts`
  - Rechaza editar categorías de catálogo cerrado.
  - Rechaza cerrar vigencia con afiliados asignados.
- `application/commands/DeleteCategoriaPuestoOrgCommand.ts`
  - Bloquea el borrado de categorías versionadas (`CategoriaPuestoOrgVersionedError`).
  - Bloquea el borrado con referencias (`CategoriaPuestoOrgInUseError`).
- `domain/errors.ts`: nuevo `CategoriaPuestoOrgVersionedError`.
- `infrastructure/errorHandler.ts`: mapea a `409` con mensaje comprensible y traduce
  los errores de trigger (contexto autorizado, catálogo cerrado, ámbito orgánico,
  borrado de versionada) a mensajes claros.
- `categoriaPuestoOrg.routes.ts`: los listados exponen `categoriaPuestoCatalogoId` y
  `catalogoActivo`.

### Front Administrador (`ISS-F-Administrador`)

- `features/categoria-puesto/components/CategoriaPuestoUI.tsx`
  - Columna **Origen** con etiqueta *Versionada* / *Legacy* (y "cerrada" si el
    catálogo no está activo).
  - Botón **Eliminar** deshabilitado para categorías versionadas, con explicación
    en el tooltip.
  - Los `catch` muestran ahora el mensaje real del backend (`{ error: { message } }`).
- `entities/categoria-puesto/categoria-puesto.schema.ts`: campos de catálogo en el
  contrato.

## 4. Filtro de tipos de entidad con `estatus = 'A'`

En Calidad, `ORGANICA_0` contiene claves inactivas llamadas `PRUEBA` (05 y 06),
además de `HISTORIAL ORGANICAS` (07) y `HUARACHUDA` (08). Los combos mostraban
todas.

Ajuste aplicado en `CategoriaPuestoUI.tsx` (filtros y modal de alta) para los cuatro
niveles: `estatus === 'A'`. El criterio es el **estatus**, no el nombre, para no
ocultar entidades legítimas ni depender de claves fijas.

El catálogo de mantenimiento de Tipo de Entidad (`/catalogos/organica/tipoEntidad`)
se mantiene sin filtro para que el administrador pueda consultar inactivos.

## 5. Acentos en los combos

Diagnóstico: el backend decodifica Firebird con `decodeFirebirdObject`
(`src/db/firebird.ts`), pero en `ORGANICA_1` existen filas con el carácter de
reemplazo ya almacenado (dato dañado en origen, p. ej. `HOSPITAL PSIQUIATR�A`).

Ajuste aplicado en el front (`src/shared/utils/encoding.ts`):

- Nueva función `fixMojibakeText()` que corrige texto UTF-8 leído como Latin-1
  (`Ã¡` → `á`) mediante decodificación por bytes, en hasta dos pasadas para casos
  doblemente codificados.
- **No** sustituye el carácter de reemplazo (U+FFFD): ese dato está dañado en
  origen y no se puede saber a qué carácter corresponde. La función existente
  `fixTextEncoding`, que sí lo hacía, se dejó intacta pero ya no se usa en estos
  servicios.
- Se aplica en `services/catalogos/organica.api.ts`,
  `services/organica-area/organica-area.api.ts` y
  `services/organica-dependencia/organica-dependencia.api.ts` sobre los campos de
  descripción.

## 6. Validación E2E del CRUD (Calidad)

Validación por HTTP con token de administrador (firmado con el secreto local, sin
escribir datos de prueba) y validación de la ruta legacy en transacción con
`ROLLBACK`.

### Rutas que no escriben (HTTP)

| Caso | Resultado |
|---|---|
| `GET /v1/categoria-puesto-org/40094` (versionada con 2 asignaciones) | 200 — expone `categoriaPuestoCatalogoId=1` y `catalogoActivo=true` |
| `DELETE /v1/categoria-puesto-org/40094` (versionada) | 409 `CATEGORIA_PUESTO_ORG_VERSIONED` — “No se puede eliminar la categoría 40094 porque pertenece a un catálogo versionado. Retírela en una nueva versión del catálogo.” |
| `PUT /v1/categoria-puesto-org/40094` cerrando `vigenciaFin` | 400 `INVALID_CATEGORIA_PUESTO_ORG_DATA` — “No se puede cerrar la vigencia: 2 afiliado(s) tienen esta categoría asignada. Primero reasigne su puesto.” |
| `PUT /v1/categoria-puesto-org/999999` | 404 `CATEGORIA_PUESTO_ORG_NOT_FOUND` |
| `DELETE /v1/categoria-puesto-org/999999` | 404 `CATEGORIA_PUESTO_ORG_NOT_FOUND` |
| `DELETE` sin rol `admin` | 403 `FORBIDDEN` |
| `PUT` con `baseConfianza` de 2 caracteres | 400 `FST_ERR_VALIDATION` |

### Ruta legacy (transacción con ROLLBACK, sin escritura)

Categoría legacy `6` (“10 A OFICIAL”, 04/24, sin catálogo y sin referencias):

| Paso | Resultado |
|---|---|
| `UPDATE` (patrón `OUTPUT ... INTO` + `SELECT` + limpieza de contexto) | Fila actualizada (`NombreCategoria`, `Porcentaje=77`) sin rechazo del trigger |
| `DELETE` (conteo por `@@ROWCOUNT`) | 1 fila eliminada |
| Estado durante la transacción | `existe=0`, `total_categorias=102` |
| Tras `ROLLBACK` | `existe=1`, `total_categorias=103` (estado original) |

### Integridad final en Calidad

| Indicador | Valor |
|---|---:|
| `afi.CategoriaPuestoOrg` | 103 |
| `afi.MovimientoLaboralDetalle` | 0 |
| `afi.AfiliadoOrgCategoriaHistorico` | 148 |
| `afi.Movimiento` | 29 |
| Categorías con nombre de prueba | 0 |
| Históricos con motivo de prueba | 0 |

### Publicación del Front Administrador y E2E de cadena completa

| Prueba | Resultado |
|---|---|
| Publicación (`generar-deploy-rar.bat calidad`) | `iss-f-administrador-dev` en puerto host 3001 |
| Rutas `/`, `/categoria-puesto`, `/categoria-puesto/asignaciones`, `/api/health` | 200 |
| Build publicado contiene el módulo nuevo | Sí (chunk con `Aplicar el sueldo de la categoría` y `/asignaciones/*`) |
| Front → proxy → API → SQL/Firebird con token admin | `buscar-afiliados` 200 con datos reales; `relacion-actual` 200 `CONSISTENTE`; `categoria-puesto-org` 200 |

**Incidencia detectada y corregida**: el schema de respuesta del **listado** de
categorías no incluía `categoriaPuestoCatalogoId` ni `catalogoActivo` (solo el
detalle), por lo que la columna “Origen” y el botón Eliminar deshabilitado no se
aplicaban en el listado. Corregido y redesplegado
(`BICSN-calidad-20261030T055515Z.tar.gz`); verificación posterior: 22/22
categorías de `04/A2` con catálogo.

## 7. Observación sobre Firebird y la concatenación de textos

Al construir la búsqueda por nombre se detectó que `CONTAINING` sobre una
expresión concatenada (`p.NOMBRE || ' ' || p.APELLIDO_PATERNO || ...`) falla con
*"Malformed string"* en Firebird (incompatibilidad de charset en la concatenación).
La búsqueda por nombre usa condiciones separadas por campo
(`p.NOMBRE CONTAINING ?`, `p.APELLIDO_PATERNO CONTAINING ?`, etc.).

## 7. Pendiente

- Generación de nuevas versiones de catálogo (carga de la versión anterior,
  edición/agencia/retiro, preview, Excel descargable y re-subible, remapeo
  automático de equivalentes) conforme a
  `docs/categoriaPuesto/PLAN_CATALOGO_PUESTO_VERSIONADO.md`.
- Resolver por qué el trigger exige contexto autorizado para editar categorías
  versionadas y evaluar si el rol `admin` debe obtenerlo de forma explícita por
  operación (hoy se establece dentro del batch del repositorio).
