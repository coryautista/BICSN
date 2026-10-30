# Plan: catálogo de categorías de puesto versionado por año

Estado: **PENDIENTE — NO EJECUTAR AÚN**. Este documento no autoriza ninguna
escritura en bases de datos ni despliegues. Cada fase requerirá confirmación
explícita antes de ejecutarse.

Plan operativo por entidad: la migracion del tabulador y de las relaciones
afiliado-puesto de IAPEMI `04/A2/01/01` se detalla en
`docs/categoriaPuesto/PLAN_MIGRACION_IAPEMI_CATEGORIA_PUESTO.md`. Ese documento
hereda este modelo y agrega las puertas de Calidad y Produccion; no autoriza su
ejecucion.

## Objetivo

Versionar el catálogo de categorías de puesto por orgánica completa
`Org0/Org1/Org2/Org3` con identificador `Anio + LetraVersion` (`A-Z`), conservar
el histórico de versiones y de relaciones afiliado-categoría, y administrar todo
desde el frontend de Administrador.

## Decisiones confirmadas

| Tema                           | Decisión                                                                                                                                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alcance de versión             | Orgánica completa `Org0/Org1/Org2/Org3`                                                                                                                                                                     |
| Primera versión de un año      | Letra `A`                                                                                                                                                                                                   |
| Regeneración en el mismo año   | Letra siguiente `B`, `C`, … hasta `Z`; después rechazar                                                                                                                                                     |
| Vigencias                      | `VigenciaInicio` = fecha oficial de entrada en vigor; `VigenciaFin` se cierra un día antes de la nueva vigencia                                                                                             |
| Fecha inicial oficial          | `2026-01-01` para `04/24/01/01` (versión `2026-A`)                                                                                                                                                          |
| Nueva versión                  | Copia el catálogo anterior; sólo se editan las categorías que cambien                                                                                                                                       |
| Relaciones al versionar        | Se remapean al nuevo `CategoriaPuestoOrgId` y se guarda histórico del cambio                                                                                                                                |
| Categorías del listado inicial | Ya existen en `afi.CategoriaPuestoOrg` (26 para `04/24/01/01`); no se crean nuevas                                                                                                                          |
| Eliminación                    | Prohibida para categorías o versiones con relaciones; preferir cierre de vigencia. Excepción: categorías **legacy** (sin catálogo) sin ninguna referencia pueden borrarse físicamente con confirmación (ver `docs/categoriaPuesto/REGLAS_EDICION_BORRADO_CATEGORIA_PUESTO.md`) |
| Carga de relaciones inicial    | Se recibió un listado externo de usuarios de `04/24/01/01` con categoría asignada; se procesará sólo con `RFC`/`CURP` + categoría; el listado con datos personales **no se versionará en este repositorio** |
| Asociación de puesto           | La relación afiliado-puesto se administra desde Administración con el módulo `asignaciones` (`docs/asignaciones/ESPECIFICACION_MODULO_ASIGNACIONES.md`): SQL Server es la fuente de verdad, Firebird solo recibe el movimiento `CS` cuando hay diferencias |

## Modelo de datos

### 1. Cabecera de catálogo (nueva)

```text
afi.CategoriaPuestoCatalogo
---------------------------
CategoriaPuestoCatalogoId   BIGINT IDENTITY PK
Org0                        CHAR(2) NOT NULL
Org1                        CHAR(2) NOT NULL
Org2                        CHAR(2) NOT NULL
Org3                        CHAR(2) NOT NULL
Anio                        SMALLINT NOT NULL
LetraVersion                CHAR(1) NOT NULL   -- A-Z
VigenciaInicio              DATE NOT NULL
VigenciaFin                 DATE NULL
Activo                      BIT NOT NULL DEFAULT 1
CatalogoOrigenId            BIGINT NULL        -- versión copiada
CreatedAt                   DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
CreatedBy                   NVARCHAR(100) NULL

UQ: (Org0, Org1, Org2, Org3, Anio, LetraVersion)
Regla: una sola versión Activo=1 por orgánica
```

### 2. Categorías (modificación)

```text
afi.CategoriaPuestoOrg
  + CategoriaPuestoCatalogoId BIGINT NULL  -- FK a afi.CategoriaPuestoCatalogo
```

Cada versión tiene sus propias filas con nuevos `CategoriaPuestoOrgId`. Las
filas de versiones cerradas no se modifican. El bootstrap `2026-A` asociará las
26 categorías existentes sin cambiar sus IDs.

### 3. Relación vigente (modificación)

```text
afi.AfiliadoOrg
  + CategoriaPuestoOrgId BIGINT NULL  -- FK a afi.CategoriaPuestoOrg
```

Consulta rápida de la categoría vigente del afiliado. La validación de que la
categoría pertenece a la misma orgánica se hará en backend al asignar.

### 4. Histórico de relaciones (nueva)

```text
afi.AfiliadoOrgCategoriaHistorico
---------------------------------
AfiliadoOrgCategoriaHistoricoId  BIGINT IDENTITY PK
AfiliadoOrgId                    BIGINT NOT NULL FK
CategoriaPuestoOrgIdAnterior     BIGINT NULL
CategoriaPuestoOrgIdNuevo        BIGINT NULL
CatalogoIdAnterior               BIGINT NULL
CatalogoIdNuevo                  BIGINT NULL
VigenciaInicio                   DATE NOT NULL
VigenciaFin                      DATE NULL
Motivo                           NVARCHAR(300) NOT NULL
CreatedAt                        DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
CreatedBy                        NVARCHAR(100) NULL
```

Sin `UPDATE` ni `DELETE` (trigger de inmutabilidad, patrón `ajustes.Operacion`).

## Algoritmo de generación de versión

Transaccional, con `sp_getapplock` por `Org0-Org3`:

1. Localizar versión activa (origen).
2. Determinar letra: sin catálogo del año → `A`; existente → siguiente.
3. Validar `VigenciaInicio` nueva > vigencia del origen.
4. Cerrar origen: `VigenciaFin = nueva - 1 día`, `Activo = 0`.
5. Crear cabecera nueva `Activo = 1`, `CatalogoOrigenId = origen`.
6. Copiar categorías → nuevos IDs.
7. Construir mapa `idAnterior → idNuevo`.
8. Por cada `AfiliadoOrg.CategoriaPuestoOrgId` en el mapa:
   insertar histórico y actualizar el ID vigente.
9. Si una categoría del origen no se copia, exigir sustituto por categoría;
   mientras existan relaciones sin equivalencia, la activación se bloquea.
10. Verificar: una sola versión activa, sin vigencias solapadas, relaciones
    remapeadas 1:1; commit sólo si todo cuadra.

## Bootstrap inicial `04/24/01/01`

1. Crear cabecera `2026-A`, `VigenciaInicio=2026-01-01`, `VigenciaFin=NULL`.
2. Asociar las 26 categorías existentes a esa cabecera (sin cambiar IDs).
3. Importar relaciones del listado externo:
   - resolver afiliado por `RFC` y/o `CURP` + orgánica `04/24/01/01` + activo;
   - resolver categoría por texto exacto (ej. `20 A`, `30 F`, `85 C`);
   - actualizar `AfiliadoOrg.CategoriaPuestoOrgId`;
   - registrar cada asociación en histórico con motivo `BOOTSTRAP 2026-A`.
4. Reporte previo obligatorio sin escritura: coincidencias, no encontrados,
   ambiguos, fuera de orgánica, categorías inexistentes, afiliados activos sin
   categoría, registros del listado sin afiliado activo, duplicados.
5. Advertencia conocida: categoría `30 F` tiene `IngresoBrutoMensual=314888.11`,
   muy superior a categorías cercanas; no se corrige automáticamente.

## Backend (módulo CQRS `categoriaPuestoCatalogo`)

```text
GET  /v1/categoria-puesto-catalogos                         lista por orgánica
GET  /v1/categoria-puesto-catalogos/:id                     detalle + comparación con origen
POST /v1/categoria-puesto-catalogos/bootstrap               cabecera inicial + asociación de categorías existentes
POST /v1/categoria-puesto-catalogos/generar-version         clonado + remapeo + histórico
POST /v1/categoria-puesto-catalogos/:id/importar-asignaciones/preview
POST /v1/categoria-puesto-catalogos/:id/importar-asignaciones
GET  /v1/afiliado-org/:id/categorias                        histórico por afiliado
```

Escrituras: rol `admin`, motivo, confirmación de ambiente, idempotency key.
Migraciones idempotentes numeradas + archivo `verify` + ejecutores con preview
por ambiente (Desarrollo → Calidad → Producción), ejecutando siempre
`npm run verify:database:environments` antes de operaciones cruzadas.

Integración con el flujo existente: el alta de afiliado persistirá
`AfiliadoOrg.CategoriaPuestoOrgId` (hoy el dato es efímero) y la nómina tomará
la categoría desde la relación vigente en lugar del dato temporal del request.

## Frontend Administrador (`ISS-F-Administrador`)

Ruta propuesta: `/categoria-puesto/catalogos` (protegida, rol `admin`).

- Selección de orgánica completa (cascada Org0-Org3 existente).
- Versión activa: año, letra, vigencia.
- Generar nueva versión con preview (letra nueva, cierre de vigencia, categorías
  y relaciones que se copiarán).
- Edición de categorías sólo en versión activa; comparación con versión origen.
- Asignación manual de categoría a afiliados y carga con preview.
- Historial de relaciones por afiliado.
- Bloqueo de activación con relaciones sin equivalencia.
- Reutilizar `PageCardLayout`, cliente Axios central, cascada de orgánicas y
  patrón del CRUD de categorías; no copiar el componente monolítico.

## Fases (todas pendientes)

1. Commit de cambios operativos previos pendientes (ajustes 1926) para aislar
   este trabajo.
2. Migraciones + verificaciones; aplicar en Desarrollo.
3. Módulo backend + pruebas; ensayo completo en Desarrollo.
4. Aplicar en Calidad; ensayar bootstrap, versionado e importación.
5. Frontend Administrador.
6. Preview de importación en Producción (sólo lectura) y corrección de
   inconsistencias del listado.
7. Ejecución en Producción con autorización explícita del usuario.

## Puertas de seguridad

- `npm run verify:database:environments` antes de cada operación cruzada.
- Ningún script versionado contendrá CURP, RFC, nombres ni domicilios del
  listado; la carga usará archivos/entradas temporales no versionados.
- Preview obligatorio antes de cada escritura.
- Confirmación explícita de base y ambiente en cada ejecutor.
- Prohibido borrar categorías, versiones o históricos.
