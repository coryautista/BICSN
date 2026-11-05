# Módulo de Asignación de Puesto a Afiliado

> **Regla vigente de comparación:** para decidir si la asignación requiere CS
> y si el sueldo propuesto es menor, comparar el sueldo bruto mensual resultante
> de la categoría o el sueldo manual con `ORG_PERSONAL.SUELDO`, redondeados a
> centavos. Se conserva la tolerancia existente de 0.01. Esta regla sustituye
> las referencias históricas a «base contra base» para esta decisión. El valor
> enviado a `DP_EDITA_ENTIDAD` en AL/CS conserva el cálculo de la regla 17:
> bruto × porcentaje / 100.
>
> **Validación pendiente:** comprobar en un entorno controlado qué valor queda
> en Firebird tras aplicar un CS en quincena y cómo se comporta la comparación
> posterior; los datos legacy observados coinciden con bruto. El cambio de esta
> comparación no modifica el procedimiento ni el flujo de aplicación.
>
> **Bitácora:** comparación y vista previa ajustadas; backend `npm run build`,
> frontend `npm run typecheck`, ESLint del componente y `npm run build` correctos.
> Sin prueba de movimiento real ni despliegue.
>
> **Aprobación sin Firebird (2026-11-05):** el estado del histórico pasa a
> `PENDIENTE → AUTORIZADO` al autorizar en el módulo. `AprobarMovimientoAsignacionCommand`
> ya **no** invoca `DP_EDITA_ENTIDAD` ni actualiza `afi.AfiliadoOrgVigente`.
> La categoría y el sueldo se aplican cuando la quincena procesa el movimiento:
> `consumirCategoriasAutorizadas` actualiza la vigente y marca `EFECTIVA` con
> `FechaEfectivaAplicada`. Los movimientos legacy sin histórico no se alteran.
> Migraciones nuevas: `20261104_43` (estado AUTORIZADO) y `20261104_44` (verify).
> Orden obligatorio: 39 → 44 antes de desplegar el código.

Estado: IMPLEMENTADO, VALIDADO Y PUBLICADO EN CALIDAD (2026-11-04)
Fecha: 2026-11-04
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
| La **base de cotización calculada** coincide con el `SUELDO` vigente en Firebird (tolerancia 0.01) | Se actualiza `afi.AfiliadoOrg` (categoría, porcentaje y bc) y el trigger escribe el histórico **solo si cambió la categoría**. Firebird no se toca y **no** se genera movimiento. Diferencias de porcentaje o base/confianza no generan movimiento por sí solas. |
| La **base de cotización calculada difiere** del `SUELDO` vigente en Firebird (más de 0.01) | Con `confirmarMovimiento=true` se inserta un movimiento `CS` (tipo 5) con estatus `A` y su snapshot en `afi.MovimientoLaboralDetalle`. **No** se actualiza `afi.AfiliadoOrg` ni el histórico en este paso: el movimiento queda **pendiente de aprobación**. |
| El movimiento pendiente se aprueba | Se aplica el snapshot a Firebird (`DP_EDITA_ENTIDAD`), se actualiza `afi.AfiliadoOrg` dentro de la transacción y el trigger escribe el histórico. |
| El movimiento pendiente se rechaza | Dentro de una transacción se bloquea `afi.Movimiento` (`UPDLOCK, HOLDLOCK`), se valida tipo/estatus y se consulta `ORG_PERSONAL` antes del `UPDATE ... SET estatus='C'`. Si Firebird ya refleja el cambio objetivo, responde 409 y rollback; si no, marca `C` y commit. `afi.AfiliadoOrg` no se toca. |

**Base contra base (Regla 17).** `afi.AfiliadoOrg.sueldo` conserva el ingreso bruto
mensual, pero para `AL`/`CS` Firebird recibe la base de cotización:

```text
base = round2(AfiliadoOrg.sueldo * AfiliadoOrg.porcentaje / 100)
```

Por tanto, la decisión de generar el movimiento `CS` compara `base objetivo`
(calculada con el bruto y porcentaje resultantes) contra `ORG_PERSONAL.SUELDO`, no
el bruto contra la base. El campo `diferencias[campo="sueldo"].sql` reporta la base
calculada. `propuesta.sueldoPropuesto` sigue siendo el bruto (`AfiliadoOrg.sueldo`).

La generación del movimiento CS es de **doble aprobación**: la UI exige confirmación
explícita antes del `POST` cuando la base difiere y, además, el movimiento queda
pendiente hasta que un administrador lo apruebe. El servidor exige
`confirmarMovimiento: true`; si determina que se requiere CS y el flag no llega,
responde 409 `ASIGNACION_CONFIRMACION_REQUERIDA` con la propuesta y **no escribe**.

**Estados (sin inventar uno nuevo).** `afi.Movimiento.estatus` mantiene `'A'`
(activo/pendiente) y `'C'` (cancelado en ajustes operativos). No existe estado
"aprobado": la aplicación se evidencia por `afiliado.numValidacion=7` y el lote
BDIsspea selecciona movimientos `estatus='A'`. Por eso la idempotencia de la
aprobación no marca el movimiento: se apoya en el estado de Firebird. Si
`ORG_PERSONAL.SUELDO` ya coincide con la base objetivo (tolerancia 0.01), la
aprobación responde `idempotente: true` y, bajo los mismos bloqueos, reconcilia
`afi.AfiliadoOrg` con el snapshot objetivo si todavía estaba en el estado anterior
(`reconciliado: true`); si ya está en el estado objetivo es un no-op real
(`reconciliado: false`); si está en otro estado, 409. Así el movimiento pendiente
no queda atascado cuando Firebird ya fue aplicado pero SQL no.

El módulo es **solo de Administración** (`requireAuth` + `requireRole('admin')`).

## 2. Endpoints

### Búsqueda por orgánica — especificación 2026-11-04

El 500 `DATABASE_ERROR` en 04/24 se debe a que la credencial técnica no tiene
SELECT sobre PERSONAL ni ORG_PERSONAL. Todas las lecturas Firebird de este módulo
usan `executeSafeQuery` con la credencial de `{ org0, org1 }`. No se modifican grants.
La búsqueda parte de PERSONAL y ORG_PERSONAL en esa orgánica con `ACTIVO = 'A'`;
excluir B–E es una decisión de negocio pendiente de revisión, sin parámetro nuevo.
En 04/24 se observaron A=173, B=376, C=52, D=10, E=205; las 28 relaciones SQL
activas observadas tenían categoría nula. Estos datos son contexto, no una prueba
de esta implementación.

Los internos encontrados se enriquecen en una sola consulta SQL Server a
`afi.AfiliadoOrg`, `afi.Afiliado` y `afi.CategoriaPuestoOrg`, sin JOIN entre bases.
Se consideran relaciones activas por interno y orgánica. Por interno:

Las claves orgánicas 0 y 1 se recortan, convierten a mayúsculas y rellenan a
dos caracteres antes de consultar ambas bases. Sin credencial Firebird activa
para la orgánica se responde 503 `ASIGNACION_CREDENCIAL_ORGANICA`, solicitando
contactar al DBA, sin recurrir a la credencial técnica. La búsqueda elige una
sola fila activa de `ORG_PERSONAL` por interno, con la fecha de movimiento más
reciente. Solo cuenta como categoría la fila que resuelve el JOIN con
`CategoriaPuestoOrg`; una referencia inexistente se trata como sin categoría.
El aviso MULTIPLE indica «más de una relación activa con categoría».

| Estado | Condición | puedeAsignar |
|---|---|---|
| SIN_RELACION | ninguna fila | true |
| SIN_CATEGORIA | filas sin categoría; seleccionar id más reciente | true |
| CON_CATEGORIA | exactamente una fila con categoría | true |
| MULTIPLE | más de una fila con categoría | false |

El contrato agrega `activoFirebird`, `afiliadoOrgId`, `afiliadoId`, `folio`,
`tieneRelacion`, `categoriaPuestoOrgId`, `categoria`, `nombreCategoria`,
`estadoRelacion` y `puedeAsignar`; identificadores y datos de categoría ausentes
son null. El límite solicitado por la pantalla es 200. **Regla de negocio
confirmada (2026-11-04):** para `SIN_RELACION` el módulo permite asignar la
categoría creando únicamente la fila de `afi.AfiliadoOrgVigente`; no crea ni
duplica `afi.Afiliado` ni `afi.AfiliadoOrg` y no genera un alta. `AfiliadoId` de
la relación vigente puede quedar `NULL` cuando `afi.Afiliado` no tiene una fila
inequívoca por interno. `relacion-actual` devuelve una relación vacía con las
categorías disponibles para ese caso. El flujo existente de movimientos CS se
conserva sin cambios.

### Bitácora de esta iteración (2026-11-04)

Especificación registrada antes de implementar. Implementado: credencial por
orgánica, filtro de búsqueda A, enriquecimiento SQL por lote y estados del contrato.
`npm run build` del backend y `npm run typecheck`, `npx eslint` y `npm run build`
del frontend finalizaron correctamente; el primer lint agotó 120 segundos y el
reintento terminó sin salida. `git diff --check` terminó sin errores en ambos
repositorios, con avisos de conversión LF a CRLF. No se ejecutó prueba HTTP
autenticada, despliegue, escritura en base ni cambio de permisos. Pendiente validar
la consulta y los estados con datos reales y decidir el tratamiento de B–E.
El Zod del frontend requiere los campos nuevos: publicar backend antes del frontend
o coordinadamente; el frontend nuevo no es compatible con el backend anterior.

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/v1/asignaciones/afiliados?q&org0&org1&limite` | Busca afiliados en Firebird (`PERSONAL` + `ORG_PERSONAL` activo) por interno, CURP, RFC o nombre. |
| GET | `/v1/asignaciones/relacion-actual?interno&org0&org1` | Relación vigente (SQL), datos de Firebird, diferencias informativas, histórico, movimiento pendiente y categorías disponibles del catálogo activo. Expone `baseCalculable` (m5). |
| POST | `/v1/asignaciones/asignar` | Asigna o cambia la categoría de puesto. |
| POST | `/v1/asignaciones/movimientos/:movimientoId/aprobar` | Aprueba un movimiento CS pendiente (estatus `A`): aplica a Firebird y actualiza `afi.AfiliadoOrg`. Idempotente si Firebird ya refleja la base objetivo (`idempotente: true`); en esa ruta reconcilia `AfiliadoOrg` si hacía falta (`reconciliado: true`). |
| POST | `/v1/asignaciones/movimientos/:movimientoId/rechazar` | Rechaza un movimiento CS pendiente: estatus `C` sin tocar `afi.AfiliadoOrg`. Serializado con la aprobación (bloqueo del movimiento dentro de la transacción); responde 409 si Firebird ya refleja el cambio objetivo. |

> La relación activa se resuelve **solo** por `interno` + `org0` + `org1` + activo.
> Si hay varias filas `ACTIVA` que solo difieren en `org2`/`org3`, se responde 409
> indicando que la relación debe resolverse por la orgánica completa; no se elige
> una fila en silencio. `curp` y `rfc` no se aceptan como entrada; solo se devuelven
> como dato informativo.

> **m5 — base no calculable**: cuando el bruto o el porcentaje de la relación no
> permiten calcular la base de cotización, `relacion-actual` no compara sueldo
> contra Firebird ni sugiere movimiento: responde `requiereMovimiento: false`,
> `baseCalculable: false` y `estado: 'DETERMINADO_POR_PORCENTAJE'`. Las
> diferencias de porcentaje/BC siguen reportándose como informativas.

### Contrato de `POST /v1/asignaciones/asignar`

```json
{
  "interno": 70134,
  "org0": "04",
  "org1": "A2",
  "categoriaPuestoOrgId": 40101,
  "aplicarSueldoCategoria": true,
  "sueldoManual": null,
  "periodo": "2126",
  "fechaMovimiento": "2026-10-29",
  "motivo": "Reasignación de puesto por cambio de área",
  "confirmarMovimiento": true
}
```

`confirmarMovimiento` es obligatorio en la práctica cuando el servidor determina
`requiereMovimiento`: si falta o es `false`, responde 409
`ASIGNACION_CONFIRMACION_REQUERIDA` con `details.propuesta` y `details.diferencias`,
sin insertar el movimiento. La UI lo envía en `true` solo después de Confirmar en el
modal.

Respuesta (extracto):

```json
{
  "ok": true,
  "data": {
    "requiereMovimiento": true,
    "pendienteAprobacion": true,
    "propuesta": {
      "sueldoActualFirebird": 18757.85,
      "sueldoPropuesto": 68512.72,
      "porcentajePropuesto": 60,
      "bcPropuesto": "C"
    },
    "diferencias": [
      { "campo": "sueldo", "sql": 41107.63, "firebird": 18757.85 },
      { "campo": "porcentaje", "sql": 60, "firebird": 55 }
    ],
    "categoriaAnterior": { "categoria": "85 C", "...": "..." },
    "categoriaNueva": { "categoria": "60 D", "...": "..." },
    "historicoGenerado": null,
    "movimiento": { "id": 123, "quincenaId": "2026-21", "tipoMovimientoId": 5, "estatus": "A" },
    "detalle": 45
  }
}
```

## 3. Reglas de negocio

1. **Resolución de la afiliación**: se resuelve **exclusivamente** por
   `interno` + `claveOrganica0` + `claveOrganica1` + `activo = 1` en
   `afi.AfiliadoOrgVigente`. No existe fallback por CURP/RFC ni sincronización de
   interno.
   - En `POST /asignar`, sin relación activa **se crea la relación vigente** con la
     categoría; no se responde 404, no se crea `Afiliado`/`AfiliadoOrg` y no se
     genera un alta. `AfiliadoId` se resuelve por interno solo si hay exactamente
     una fila en `afi.Afiliado`; con 0 o varias queda `NULL`.
   - En `GET /relacion-actual`, sin relación activa se devuelve una relación vacía
     (identificador 0, `activo: false`) para permitir la captura desde la pantalla.
   - Más de una fila activa **con categoría asignada** para el mismo
     interno/orgánica → **409**; si solo difieren por `org2`/`org3`, también 409
     con el mensaje de resolver por orgánica completa.
   - CURP y RFC solo se devuelven como dato informativo de la relación.
2. **Categoría destino**: debe pertenecer a un **catálogo versionado activo** y estar
   **vigente** en `fechaMovimiento`. Las categorías legacy (sin catálogo) no son
   asignables (el trigger de `afi.AfiliadoOrg` las rechaza).
3. **Orgánica exacta**: la categoría debe coincidir en `Org0..Org3` con la afiliación.
   Esta validación no cambia.
4. **Valores resultantes**:
   - `sueldo` = ingreso de la categoría si `aplicarSueldoCategoria`, si no el
     `sueldoManual` indicado (obligatorio en ese caso), si no el sueldo vigente.
   - `porcentaje` y `base/confianza` provienen de la categoría; si la categoría no los
     define, se conservan los actuales.
5. **Generación del movimiento CS (base contra base)**: el movimiento se genera
   **solo** si `baseObjetivo = resolverSueldoFirebirdCategoriaPuesto('CS', bruto,
   porcentaje)` difiere de `ORG_PERSONAL.SUELDO` con tolerancia `0.01`. Si coincide,
   **no** se crea movimiento aunque difieran el porcentaje o la base/confianza. Esas
   diferencias se devuelven solo como dato informativo en `diferencias`.
   - El guard de "sin cambios" solo aplica cuando `!requiereMovimiento &&
     !categoriaCambio && !sueldoCambio && porcentaje igual && bc igual`. Si SQL ya
     está igual pero Firebird difiere, sí se puede crear el CS.
   - Antes de insertar el movimiento se valida `nuevoPorcentaje` finito en `(0, 100]`
     y `nuevoBc` en `('B','C')`; si no, 409 con mensaje claro.
6. **Doble aprobación**:
   - **UI**: antes del `POST`, si la base difiere, se muestra un modal accesible con
     afiliado, categoría, base actual en Firebird, base calculada y diferencia; el
     usuario debe pulsar *Confirmar* (Cancelar no envía la solicitud).
   - **Backend**: si `requiereMovimiento` y `confirmarMovimiento !== true`, responde
     409 `ASIGNACION_CONFIRMACION_REQUERIDA` con la propuesta, sin escribir.
   - El movimiento se inserta con estatus `A` y queda pendiente. La aprobación
     (`POST .../aprobar`) aplica a Firebird y actualiza `afi.AfiliadoOrg`; el rechazo
     (`POST .../rechazar`) deja el movimiento en `C` sin tocar la relación.
7. **Ventana de calendario**: `ALTA_BAJA_CAMBIO` / `BA_MOVIMIENTO` del día actual solo
   se exige cuando se genera movimiento CS. En el caso "solo asociación SQL" no se
   requiere.
8. **Unicidad y TXT de movimiento**: solo se validan
   `validarMovimientoUnicoEnPeriodo` (interno + año + quincena) y
   `validarMovimientoAntesDeTxt` (no capturar después de un TXT aplicado) cuando se
   genera movimiento CS.
9. **Trazabilidad**: en la rama sin movimiento, el trigger
   `TR_AfiliadoOrg_CategoriaVersionada` escribe el histórico
   (`AfiliadoOrgCategoriaHistorico`) con anterior/nuevo, fecha efectiva, motivo y
   actor; el comando pasa además `CategoriaPuestoOperacionUuid` (UUID nuevo por
   operación). El histórico solo se genera cuando cambiar la categoría; los cambios
   solo de porcentaje o BC no lo generan. En la rama con movimiento, el histórico se
   escribe al aprobar, cuando se actualiza `afi.AfiliadoOrg` con el snapshot.
10. **Aprobación concurrente e idempotente**:
    - El movimiento y `afi.AfiliadoOrg` se leen dentro de la transacción con
      `WITH (UPDLOCK, ROWLOCK)`.
    - Se valida `activo=1`, `interno = InternoSnapshot`, categoría/sueldo/porcentaje/BC
      anteriores coincidentes con el detalle (tolerancia 0.01) y orgánica exacta. Si
      no coincide → 409.
    - Esas condiciones también viajan en el `WHERE` del `UPDATE`; se exige
      `@@ROWCOUNT = 1`.
    - Antes de aplicar se consulta `ORG_PERSONAL` dentro de la transacción; si la
      base actual ya coincide con la objetivo: si `AfiliadoOrg` sigue en el estado
      anterior del detalle se reconcilia con el snapshot objetivo (UPDATE con
      contexto de trigger y `@@ROWCOUNT = 1`, sin relanzar Firebird) y se responde
      `idempotente: true, reconciliado: true`; si ya está en el estado objetivo es
      un no-op real (`reconciliado: false`); en otro estado, 409 con detalle.
    - Si Firebird responde duplicado/"ya está activo" (`cveError 23`), la
      aprobación se acepta y responde `idempotente: true`.
    - El rechazo es serializado con la aprobación: dentro de la transacción bloquea
      `afi.Movimiento` (`UPDLOCK, HOLDLOCK, ROWLOCK`), valida tipo 5/estatus `A`,
      consulta `ORG_PERSONAL` y solo entonces marca `estatus='C'`
      (`@@ROWCOUNT = 1`); si Firebird ya refleja el cambio objetivo, responde 409
      y rollback; no toca `AfiliadoOrg`.
    - La categoría destino se revalida (catálogo activo, vigencia en `fechaEfectiva`,
      `Org0..Org3` exactos). Los errores de los triggers de categoría se mapean a 409.
    - El periodo se deriva de `movimiento.quincenaId` (`YYYY-QQ` → `QQYY`) y debe
      coincidir con la bitácora vigente; si no, 409.
    - El BC del detalle debe ser `B` o `C`; si es `null` se conserva el BC actual y,
      si tampoco es válido, 409. No se normaliza un valor desconocido a `B`.

## 4. Transacción (dos ramas)

### Rama A — sin diferencia de sueldo (solo SQL Server)

```
BEGIN
  UPDATE afi.AfiliadoOrg SET CategoriaPuestoOrgId, sueldo, porcentaje, bc
     (con contexto: CategoriaPuestoFechaEfectiva / Motivo / Actor)
     -> el trigger valida y escribe el histórico
COMMIT
```

No se valida ventana, TXT ni unicidad de movimiento porque no se captura ningún
movimiento.

### Rama B — con diferencia de sueldo (movimiento CS pendiente)

```
BEGIN
  validarMovimientoAntesDeTxt
  validarMovimientoUnicoEnPeriodo
  INSERT afi.Movimiento (tipo 5, estatus 'A')
  INSERT afi.MovimientoLaboralDetalle (snapshot de categoría/sueldo/%/bc)
  -- NO se actualiza afi.AfiliadoOrg ni el histórico
COMMIT
```

La ventana de calendario se valida antes de abrir la transacción. El movimiento
queda pendiente y no aplica el cambio en Firebird en este momento.

### Aprobación del movimiento pendiente

```
BEGIN
  bloquear movimiento (UPDLOCK, ROWLOCK); exigir tipo 5 y estatus 'A'
  revalidar categoría destino (catálogo activo, vigencia, Org0..Org3)
  derivar periodo de movimiento.quincenaId y comparar con bitácora (si no, 409)
  leer AfiliadoOrg (UPDLOCK, ROWLOCK); exigir activo=1 y orgánica exacta
  consultar ORG_PERSONAL (dentro de la transacción):
    si base actual == base objetivo:
      resolver BC final ('B'/'C')
      si AfiliadoOrg sigue en el estado anterior del detalle:
        UPDATE AfiliadoOrg con el snapshot objetivo (contexto de trigger,
        @@ROWCOUNT=1) SIN relanzar Firebird -> COMMIT; idempotente+reconciliado
      si ya está en el estado objetivo -> COMMIT; no-op real (reconciliado=false)
      si está en otro estado -> 409 y ROLLBACK
  validar estado previo (interno, categoría, sueldo, %, BC) vs detalle; si no, 409
  resolver BC final ('B'/'C'; null conserva el actual)
  set session context (fecha, motivo, actor, CategoriaPuestoOperacionUuid)
  UPDATE afi.AfiliadoOrg ... WHERE id + activo=1 + estado previo; exigir @@ROWCOUNT=1
  DP_EDITA_ENTIDAD en Firebird con la base calculada (CS)
  -- duplicado/"ya está activo" -> se acepta como idempotente
  -- si Firebird falla o el rowcount != 1: ROLLBACK de SQL Server
COMMIT
```

El rechazo es serializado con la aprobación: dentro de la transacción bloquea
`afi.Movimiento` (`UPDLOCK, HOLDLOCK, ROWLOCK`), valida tipo 5 y estatus `A`,
consulta `ORG_PERSONAL` y solo entonces marca `estatus='C'` (exigiendo
`@@ROWCOUNT=1`); no toca `afi.AfiliadoOrg`. Si Firebird ya refleja la base
objetivo, responde 409 (ya aplicado) y rollback; la consulta de Firebird previa
fuera de la transacción ya no existe, eliminando la carrera aprobar/rechazar. Al
ser Firebird otra base, si `DP_EDITA_ENTIDAD` ya confirmó y el `COMMIT` de SQL
Server falla, el reintento es idempotente vía la comparación de la base en
`ORG_PERSONAL` y la detección de duplicado de Firebird; el riesgo se documenta
abajo (M10).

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
application/commands/AprobarMovimientoAsignacionCommand.ts  Aprobación/rechazo del CS pendiente
infrastructure/persistence/AsignacionesRepository.ts   SQL Server (relación, histórico, categorías, movimiento pendiente)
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
| ~~Relación actual por CURP (sin interno en SQL)~~ | **Prueba histórica eliminada (2026-11-04)**: el fallback por CURP/RFC ya no existe; la resolución es solo por `interno` + orgánica. |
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
- **Sin rescate por CURP/RFC**: si un afiliado todavía no tiene `interno` en
  `afi.AfiliadoOrg`, el módulo responde 404. Ya no se resuelve por CURP/RFC ni se
  sincroniza el interno; el backfill masivo de internos sigue pendiente de
  autorización.
- **Ambigüedad de relaciones**: si existen varias filas activas con categoría para el
  mismo interno/orgánica, la operación responde 409 y requiere revisión operativa; no
  se elige una fila en silencio.
- **M10 — Consistencia Firebird↔SQL si falla el `COMMIT`**: la actualización de
  `afi.AfiliadoOrg` se revierte si Firebird falla, pero si Firebird confirma y el
  `COMMIT` de SQL Server falla, el reintento se apoya en la comparación de la base en
  `ORG_PERSONAL` y en la detección exacta de duplicado de Firebird. Queda como riesgo
  residual documentado; no se implementó una compensación distribuida.
- **M14 — Alcance orgánico del admin**: la aprobación/rechazo valida la orgánica del
  detalle contra la relación, pero no se valida que el token del administrador tenga
  alcance orgánico. Si el token no expone orgánica de forma fiable, queda como
  pendiente de seguridad; no se agregó una validación especulativa.
- **m15 — Motivo/actor del rechazo**: el motivo recibido en `rechazar` no se persiste
  porque `afi.Movimiento` no tiene una columna adecuada para el actor/motivo del
  rechazo. Queda documentado como pendiente; no se agregaron columnas.
- **m7 — Bloqueos SQL retenidos durante la llamada a Firebird**: la aprobación
  mantiene `UPDLOCK` sobre `afi.Movimiento` y `afi.AfiliadoOrg` mientras se ejecuta
  `DP_EDITA_ENTIDAD`, y el rechazo mantiene el bloqueo del movimiento durante su
  consulta a `ORG_PERSONAL`. Esto serializa aprobar/rechazar correctamente, pero un
  Firebird lento extiende la retención de locks en SQL Server. Pendiente: acotar el
  timeout de la llamada a Firebird y evaluar un patrón saga/compensación en lugar de
  la transacción larga. Documentado; no se implementó.
- **m8 — Fecha UTC para categorías disponibles**: `GetRelacionActualAsignacionQuery`
  calcula `hoy` con `new Date().toISOString()` (UTC). Cerca de medianoche, la fecha
  UTC puede diferir de la fecha local (Ciudad de México) y desplazar un día la
  vigencia de las categorías disponibles. Pendiente: usar la zona local del servidor
  o un parámetro explícito de fecha. Documentado; no se implementó.
- **Fase 2 pendiente**: el movimiento CS captura una fila nueva en `afi.Afiliado`
  (patrón actual del sistema). El plan de identidad
  (`docs/afiliado/PLAN_IDENTIDAD_AFILIADO_MOVIMIENTOS_LABORALES.md`) sigue
  pendiente para dejar de duplicar la persona.
- **Versionado anual**: la generación de nuevas versiones de catálogo (con Excel
  descargable/editable y lote) queda para la siguiente fase; este módulo es el
  insumo manual para resolver las asociaciones antes de activar una versión.

## 8. Bitácora SDD

### 2026-11-04 — Revisión de búsqueda y orgánicas

Se especifican normalización uniforme, diagnóstico de credenciales, deduplicación
de Firebird, categoría válida y aviso MULTIPLE. Pendientes: decidir el tratamiento
de estatus B–E y agregar pruebas automatizadas; la consulta requiere validación
con datos reales. Implementados los cambios y la limitación defensiva de resultados.
Validación: compilación del backend y typecheck, lint y build del frontend correctos;
`git diff --check` sin errores, con avisos LF/CRLF. No se ejecutaron pruebas HTTP,
escrituras en base ni despliegue.

### 2026-11-04 — Reglas de negocio aprobadas

- Especificación actualizada antes del código: resolución de la relación
  exclusivamente por `interno` + `org0` + `org1` + activo (404/409), movimiento CS
  solo por diferencia de sueldo (`0.01`), doble aprobación (confirmación en UI +
  movimiento pendiente con aprobación/rechazo en backend), ramas de transacción
  separadas y eliminación del fallback/sincronización por CURP/RFC.

### 2026-11-04 — Corrección de hallazgos de revisión (implementado, sin despliegue)

- **B1** idempotencia por Firebird: la aprobación compara la base objetivo contra
  `ORG_PERSONAL`; si coincide responde no-op (`idempotente: true`) sin marcar el
  movimiento (no se agregó estado). El rechazo responde 409 si Firebird ya refleja el
  cambio. Documentado que `estatus='A'` sigue siendo el marcador pendiente.
- **B2** comparación base contra base en `AsignarCategoriaCommand`,
  `GetRelacionActualAsignacionQuery` y preview del front; `diferencias["sueldo"]`
  reporta la base calculada.
- **B3** `UPDATE` de `AfiliadoOrg` en request separado con `@@ROWCOUNT` explícito y
  validación `=1` en aprobación y en la rama sin movimiento.
- **M4–M9** bloqueo `UPDLOCK/ROWLOCK`, validación de estado previo en el `WHERE`,
  revalidación de categoría, guard de "sin cambios" corregido, validación de
  porcentaje/BC y periodo derivado de `quincenaId` contra la bitácora.
- **M11–M13** acciones de aprobar/rechazar en UI con contratos Zod, modal accesible
  (foco, trampa de Tab, Escape, `aria-describedby`, fondo `inert`/`aria-hidden`) y
  `confirmarMovimiento` exigido por el servidor.
- **m16–m24** filas afectadas/`activo=1`, `CategoriaPuestoOperacionUuid`, mensaje real
  en 404, validación de fecha real, mensaje de éxito sin histórico si no cambia la
  categoría, validación del payload antes del `POST`, filtro `ao.activo=1` y
  `rollback` protegido.
- **Validación de esta entrada**: `npm run build` (backend) correcto. No se ejecutó
  despliegue, ni escrituras en base, ni pruebas E2E con token. M10, M14 y m15 quedan
  documentados como pendientes.

### 2026-11-04 — Corrección de hallazgos O1/O2 y menores (implementado, sin despliegue)

- **O1 — Rechazo serializado**: `rechazar` abre la transacción, bloquea
  `afi.Movimiento` con `UPDLOCK, HOLDLOCK, ROWLOCK`, valida tipo 5/estatus `A` y
  consulta `ORG_PERSONAL` dentro de la transacción antes del
  `UPDATE ... SET estatus='C'`. Si Firebird ya refleja la base objetivo → 409 y
  rollback. Se eliminó la consulta de Firebird previa fuera de la transacción
  (carrera aprobar/rechazar).
- **O2 — Reconciliación en la ruta idempotente**: si Firebird ya coincide con la
  base objetivo, bajo los mismos bloqueos (movimiento y `AfiliadoOrg` con
  `UPDLOCK`) se compara `AfiliadoOrg` contra el snapshot del detalle: en estado
  anterior → UPDATE con el snapshot objetivo (categoría, sueldo bruto, porcentaje,
  bc) con contexto de trigger, sin relanzar Firebird y exigiendo `@@ROWCOUNT=1`,
  respondiendo `idempotente: true, reconciliado: true`; en estado objetivo → no-op
  real (`reconciliado: false`); en otro estado → 409 con detalle. El movimiento
  pendiente ya no queda atascado. El UPDATE se extrajo al helper
  `actualizarAfiliadoOrgDesdeDetalle`, compartido con la ruta normal.
- **m2**: el panel de éxito del front muestra base contra base (base de cotización
  propuesta calculada con `calcularBaseCotizacion`) y etiqueta el bruto propuesto.
- **m3**: la ruta idempotente valida `bcNuevo` con `resolverBaseConfianza` antes
  de devolverlo o usarlo en la reconciliación.
- **m4**: duplicado de Firebird (`cveError 23` / "ya está activo") responde
  `idempotente: true` en lugar de una aplicación fresca.
- **m5**: `relacion-actual` expone `baseCalculable`; sin base calculable responde
  `requiereMovimiento: false` y `estado: 'DETERMINADO_POR_PORCENTAJE'` (nuevo
  valor del enum, también en el contrato Zod del front, con badge propio en la UI).
- **m6**: en `asignaciones.api.ts` el `parse` del payload va dentro del `try` y
  aprobar/rechazar tratan "Respuesta del API inválida"/sin respuesta como
  resultado incierto (mismo patrón que `asignarCategoria`).
- **m9**: `AsignarCategoriaCommand` valida `movResult.recordset[0]` antes de usar
  el id del movimiento insertado; si falta, lanza `AsignacionCommandError`
  explícito y la transacción hace rollback.
- **Contrato**: `AprobarMovimientoResultado` agrega `reconciliado: boolean`
  (entidad de dominio y `AprobarMovimientoResultadoSchema` del front);
  `RelacionActualResultado` agrega `baseCalculable: boolean` y el estado
  `DETERMINADO_POR_PORCENTAJE`.
- **Documentado sin implementar**: m7 (locks SQL retenidos durante Firebird;
  acotar timeout/evaluar saga) y m8 (fecha UTC para categorías disponibles; usar
  zona local o parámetro) — ver Riesgos y pendientes.
- **Validación de esta entrada**: backend `npm run build` correcto; front
  `npm run typecheck` correcto, `npx eslint` sobre los tres archivos tocados sin
  hallazgos y `npm run build` correcto; `git diff --check` sin errores en ambos
  repos. No se ejecutó despliegue, escrituras en base ni pruebas E2E.

### 2026-11-04 — Publicación en Calidad

- Backend funcional `0600abe`, ajuste de despliegue `38c3b58`/`45df778` y frontend
  `b67a9d0`; backend y frontend builds pasaron.
- `subir.bat calidad` empaquetó el backend (`BICSN-calidad-20261104T165019Z.tar.gz`,
  source commit `45df778`) y recreó `bicsn-des-api`. El primer sondeo de health
  agotó su ventana mientras el contenedor inicializaba Firebird; posteriormente
  quedó `healthy`. Verificación final: `/health` y `/health/detailed` 200, con
  `mssql_database`, `firebird_database` y `dependencies` saludables.
- Frontend publicado exclusivamente en Calidad con
  `ISS-F-Administrador-deploy-20261104-1131.rar`; `/login` y `/api/health` responden
  200. La ruta protegida de lectura de asignaciones devuelve 401 sin token; la ruta
  de aprobación también devuelve 401 sin token. No se ejecutaron escrituras ni
  pruebas E2E autenticadas.
- Producción permanece saludable y sin cambios. Durante el arranque se observó un
  error transitorio de apertura Firebird; no se modificó la base ni sus permisos.
  La API detallada confirma ahora conexión Firebird saludable.

### 2026-11-05 — Búsqueda con estados de relación publicada en Calidad

- Backend commit `55dbd09`, artefacto
  `BICSN-calidad-20261105T023640Z.tar.gz`; el flujo `subir.bat calidad` terminó con
  `CALIDAD_ONLY_DEPLOY_OK`.
- Frontend commit `9762738`, artefacto
  `ISS-F-Administrador-deploy-20261104-2039.rar`; `generar-deploy-rar.bat calidad`
  terminó correctamente.
- Consulta de solo lectura para 04/24: 171 afiliados `ACTIVO='A'`, con 7
  `SIN_CATEGORIA` y 164 `SIN_RELACION`. No se encontraron `CON_CATEGORIA` ni
  `MULTIPLE` en el resultado actual.
- `/health/detailed` responde 200 con SQL Server, Firebird y dependencias saludables;
  la ruta protegida de relación responde 401 sin token. Producción conserva el
  contenedor anterior. No se hicieron escrituras en bases de datos.

## Rediseño de relación vigente — especificación 2026-11-04

**Estado: implementado en código; migraciones creadas y NO ejecutadas; validación en base pendiente.**
Este apartado describe el contrato objetivo y prevalece sobre las descripciones de
la implementación anterior. Las publicaciones en Calidad documentadas arriba
corresponden a la versión anterior, no a este rediseño.

### Modelo de dos tablas

1. `afi.AfiliadoOrgVigente` es la fuente de la relación afiliado–orgánica–categoría
   vigente. Su identidad es `Interno` + `ClaveOrganica0..3`. Tiene estado
   (`ACTIVA`/`INACTIVA`), vigencia y auditoría. `AfiliadoId` es **nullable**: la
   relación puede existir sin una fila inequívoca en `afi.Afiliado`; la identidad
   operativa es interno + orgánica completa.
2. `afi.AfiliadoOrgVigenteCategoriaHistorico` registra cada transición con estados
   `PENDIENTE`, `EFECTIVA` y `RECHAZADA`, snapshots de categoría, sueldo bruto,
   porcentaje y `Bc`, fecha de captura, fecha efectiva, fecha de aplicación,
   vínculo opcional a `afi.Movimiento` y auditoría. Es inmutable salvo la
   transición autorizada de `Estado` y `FechaEfectivaAplicada`.
3. Solo puede existir una fila `ACTIVA` por identidad. El índice único es filtrado
   por `Estado='ACTIVA'`, de modo que una baja conserva su fila `INACTIVA` y un
   reingreso crea una nueva fila `ACTIVA` sin reutilizar la anterior.

### Por qué se separa de `afi.AfiliadoOrg`

`afi.AfiliadoOrg` mezcla hoy la relación vigente con el histórico de movimientos;
su `CategoriaPuestoOrgId` se actualiza en el mismo registro que representa la
asignación. Esa mezcla impide distinguir captura de aplicación y obliga a que el
histórico dependa del trigger de una tabla de movimientos. En el nuevo modelo:

- `afi.AfiliadoOrg` queda como histórico de movimientos y su
  `CategoriaPuestoOrgId` se congela; no hay doble escritura.
- La relación vigente y su categoría viven solo en `afi.AfiliadoOrgVigente`.
- La trazabilidad de la categoría vive en
  `afi.AfiliadoOrgVigenteCategoriaHistorico`, no en
  `afi.AfiliadoOrgCategoriaHistorico`.
- Los consumidores deben leer la vigencia desde la nueva tabla; el código anterior
  no es compatible con el corte hasta completar la fase de implementación.

### Reglas de efectividad

- **Al capturar:** si no existe relación activa, se crea la fila vigente con la
  categoría (sin alta de afiliado ni de `AfiliadoOrg`). Si la base calculada coincide
  con `ORG_PERSONAL.SUELDO` (tolerancia de centavos), se crea o actualiza la fila
  vigente y el trigger registra el histórico `EFECTIVA`; no se genera movimiento CS.
  Si la base difiere y el cambio está permitido, se exige confirmación, se crea el
  movimiento CS con estatus `A` y el histórico queda `PENDIENTE` enlazado al
  movimiento. La fila vigente no cambia y la categoría pendiente no se presenta como
  vigente. Si se requiere CS y no existe una fila de `afi.AfiliadoOrg` de origen (o
  un afiliado inequívoco), se responde 409 porque el detalle del movimiento exige
  ambos vínculos; no se inventa un alta.
- **Al aprobar:** se aplica el snapshot a `afi.AfiliadoOrgVigente`, el histórico
  pendiente pasa a `EFECTIVA` con `FechaEfectivaAplicada` y se exige una fila
  afectada y el estado previo esperado. Al rechazar, el histórico pasa a
  `RECHAZADA` y la vigente no se modifica. Una categoría pendiente bloquea otra
  captura (`CATEGORIA_PENDIENTE`).
- La fecha efectiva del movimiento se conserva; `FechaEfectivaAplicada` registra
  cuándo se aplicó realmente, no la captura.

### Comparación base vs `ORG_PERSONAL.SUELDO` y bloqueo

La comparación usa la Regla 17:

```text
base = round2(AfiliadoOrg.sueldo * AfiliadoOrg.porcentaje / 100)
```

`SueldoBrutoMensual` conserva el bruto mensual; la base calculada se compara con
`ORG_PERSONAL.SUELDO` con tolerancia 0.01. Una base nueva menor fuera de tolerancia
responde 409 `SUELDO_MENOR_BLOQUEADO` e informa ambas bases. La única excepción es
un alta por cambio de entidad con `esAltaCambioEntidad === true`.

### Inactivación en baja y reingreso

Una baja marca la fila vigente como `INACTIVA` con `FechaFin`; no se borra. Un
reingreso posterior crea otra fila `ACTIVA` para la misma identidad. El índice
único filtrado impide dos `ACTIVA` simultáneas, pero permite conservar el
histórico de la relación anterior.

### Plan de migraciones

| Archivo | Propósito |
|---|---|
| `20261104_39_create_afiliado_org_vigente.sql` | Crea las dos tablas, checks, FKs, índices y triggers. |
| `20261104_40_verify_afiliado_org_vigente.sql` | Verifica tablas, columnas, FKs, checks, índices y triggers. Solo lectura. |
| `20261104_41_backfill_afiliado_org_vigente.sql` | Migra `AfiliadoOrg` activo con interno no nulo, aborta ante ambigüedad y es idempotente. |
| `20261104_42_verify_backfill_afiliado_org_vigente.sql` | Concilia conteos, duplicados activos y categorías huérfanas. Solo lectura. |

> **Orden obligatorio de despliegue:** ejecutar y verificar
> `20261104_39` → `20261104_40` → `20261104_41` → `20261104_42` **antes** de
> desplegar backend/frontend. Si falta el esquema, las rutas responden 503
> `ESQUEMA_RELACION_VIGENTE_AUSENTE` y `/health/detailed` reporta la dependencia
> `relacion_vigente_schema` como `unhealthy`.

El backfill prioriza la fila con categoría y después `id DESC`, guarda
`AfiliadoOrgIdOrigen` y `CreatedBy='BACKFILL_20261104'`, y también migra filas sin
categoría como `ACTIVA` con categoría `NULL`. Antes de ejecutar se requiere
preview, respaldo y autorización explícita; este documento no autoriza su
ejecución.

### Bitácora del rediseño (2026-11-04)

- Especificación creada.
- Migraciones `20261104_39`–`20261104_42` creadas como archivos.
- Las migraciones **NO** se ejecutaron contra SQL Server ni Firebird; no hubo
  conexión a bases, escrituras, despliegues ni commit.
- Código backend implementado (F3/F4/F7): lectura de la relación vigente,
  captura con histórico `PENDIENTE`, aprobación/rechazo sobre
  `afi.AfiliadoOrgVigente` y bloqueo `SUELDO_MENOR_BLOQUEADO`. El frontend
  consume `categoriaPendiente`, deshabilita la captura con pendiente y muestra
  ambas bases en el 409.
- `afi.AfiliadoOrg` se conserva como origen de los movimientos
  (`AfiliadoOrgIdOrigen`); el código no escribe su `CategoriaPuestoOrgId` ni sus
  triggers.
- Pendientes: ejecutar y validar migraciones/backfill en un entorno autorizado,
  pruebas de contrato y E2E, y definir el alta por cambio de entidad
  (`esAltaCambioEntidad`) en el flujo de alta correspondiente.
- El cambio requiere despliegue coordinado de esquema, backfill, backend y
  frontend.

### Corrección de hallazgos de revisión (2026-11-04, implementado sin ejecutar SQL)

- **I1 — alta de relación en `SIN_RELACION`:** la migración 39 declara
  `AfiliadoId INT NULL` y la verificación 40 lo exige nullable. `POST /asignar`
  ya no responde 404 cuando no hay vigente: resuelve `AfiliadoId` por interno solo
  si hay una fila inequívoca (0 o varias → `NULL`), crea la fila
  `afi.AfiliadoOrgVigente` con la categoría y continúa con las reglas de sueldo.
  `SIN_RELACION` devuelve `puedeAsignar=true`; la pantalla muestra el formulario y
  el botón «Asignar puesto». Si la captura deriva en CS y no hay
  `AfiliadoOrgId`/`AfiliadoId` resolubles, responde 409 y no inventa un alta.
- **I2 — movimiento aprobado:** `findMovimientoPendiente` exige un histórico
  `PENDIENTE` para el `MovimientoId`; tras aprobar (`EFECTIVA`) o rechazar
  (`RECHAZADA`) deja de aparecer. No se agregaron estados a `afi.Movimiento`.
- **I3 — drift de Firebird:** si `requiereMovimiento` es true pero no hay cambio de
  categoría/sueldo/porcentaje/bc, responde 409
  `ASIGNACION_DRIFT_FIREBIRD` en lugar de insertar un detalle que violaría los
  checks de cambio real.
- **I4 — guard de esquema:** el error SQL 208 sobre `afi.AfiliadoOrgVigente` o su
  histórico se mapea a 503 `ESQUEMA_RELACION_VIGENTE_AUSENTE`;
  `/health/detailed` agrega `relacion_vigente_schema` (solo `OBJECT_ID`).
- **M1/M3:** las banderas `CategoriaPuestoVigenteSkipHistorico` y
  `CategoriaPuestoHistAllowApply` se limpian al inicio y en el `finally`;
  `marcarHistoricoEfectiva`/`marcarHistoricoRechazada` devuelven el rowcount y se
  registra un warning cuando es 0.
- **M4/M5/M6/M7/M8:** el trigger 39 normaliza ambos lados de la comparación
  orgánica; varias filas `ACTIVA` con `org2`/`org3` distintos responden 409; los
  importes se comparan en centavos y los porcentajes a 4 decimales; la aprobación
  revalida tipo 5 dentro de la transacción; se corrigieron el comentario del
  trigger, el mojibake del handler, el JSDoc duplicado y el 404 del response schema
  de `/asignar`.
- **Validación:** `npm run build` (backend) correcto; frontend `typecheck`, eslint
  de archivos tocados y build correctos; `git diff --check` sin errores. No se
  ejecutó SQL, no se conectó a bases, no se desplegó y no se hizo commit.

## F5/F6 — Alta, baja y consumidores restantes (2026-11-04)

**Estado: especificado antes de implementar; migraciones 39–42 siguen sin ejecutar.**

### F5-A — Alta por cambio de entidad

El alta (`POST /afiliado/complete`) acepta el flag opcional `esCambioEntidad`
(default `false`), que solo habilita la excepción de sueldo menor. En toda alta
(`tipoMovimientoId=1`, interno positivo), incluido el servicio composite, la
validación de entidad es obligatoria e independiente del flag, antes de escribir:

1. Se consulta `ORG_PERSONAL` por `INTERNO` y `CLAVE_ORGANICA_0/1`, únicamente con
   `ACTIVO IN ('A','L')`, para la orgánica destino y para cada orgánica activa de
   `config.FirebirdOrganicaCredential`. La consulta usa `executeSafeQuery` con
   credencial por orgánica; nunca la credencial técnica.
2. Si el interno está activo en una orgánica distinta de la destino, responde
   **409 `INTERNO_ACTIVO_OTRA_ENTIDAD`** con la lista de orgánicas activas.
3. Si no hay actividad confirmada y falta la credencial de alguna orgánica
   (destino o configurada), o una clave configurada es inválida, **no se
   asume inactivo**: responde **503 `INTERNO_VALIDACION_ENTIDAD_INCOMPLETA`** con
   la lista de orgánicas no verificables y el código de la credencial.
4. Si no hay otra entidad activa y todas las orgánicas son verificables, el alta
   continúa con el flujo existente.

El alta exige un `interno` positivo: es la identidad de la relación vigente. Sin
interno válido responde 400 antes de insertar. Org0/org1 inválidas responden 400
antes de normalizar o consultar Firebird. La unicidad de movimiento por periodo
usa el mismo `internoAlta` que identifica la vigente. Sin quincena determinable
se rechaza el alta; los errores de registro de bitácora no se silencian.

Al aplicar el alta (`AL`), se crea o actualiza `afi.AfiliadoOrgVigente` para
interno + orgánica destino con categoría y snapshot de sueldo bruto, porcentaje y
`Bc`. Antes de insertar `afi.Afiliado`, dentro de la transacción, se verifica por
interno si ya existe afiliado en la orgánica destino o una vigente `ACTIVA`:
responde 409 `AFILIADO_YA_EXISTE`. La identidad usa org0..org3 con equivalencia
NULL/vacío. No se deduplica por CURP/RFC. Las filas `INACTIVA` no se reutilizan.
Si el upsert actualiza una vigente se enlazan `AfiliadoId` y
`AfiliadoOrgIdOrigen` al alta creada. El folio se calcula en la misma transacción
con `WITH (UPDLOCK, HOLDLOCK)`. Inicio y validaciones quedan bajo `try/catch`;
un fallo de rollback no debe ocultar el error primario.

### F5-B — Baja definitiva y reversa

- La baja definitiva (`tipoMovimientoId` 2 y 6) inactiva la fila vigente después
  de aplicar en Firebird, en la misma transacción SQL que marca `numValidacion`.
  Se filtra por interno y orgánica completa del movimiento (org0..org3 con
  `ISNULL`); no se infieren org2/org3 desde valores por defecto. Se escribe
  `Estado='INACTIVA'`, `FechaFin` = fecha del movimiento y auditoría.
- Suspensiones (`3`), término de suspensión (`4`) y cualquier movimiento que no
  sea baja definitiva **no** inactivan la vigente.
- Si no existe fila vigente para el interno + orgánica, se registra un warning y
  la baja continúa; no se falla por ausencia de relación.
- La reversa de baja reactiva de forma idempotente: si ya existe `ACTIVA` no hace
  nada; si no, copia la última fila `INACTIVA` de la identidad y crea una nueva
  `ACTIVA` (nunca reutiliza la inactiva ni deja dos activas). Si tampoco existe
  una fila histórica, intenta la última `afi.AfiliadoOrg` con categoría de la
  identidad; se registra el resultado y el motivo. Si el flujo exige vigente
  (reversa operativa de baja), la ausencia de fuente falla y revierte la
  transacción; no se informa éxito sin vigente.
- Riesgo documentado: la reactivación vuelve a validar la categoría contra el
  catálogo activo y su vigencia en la fecha original del movimiento. Si la versión
  de catálogo se cerró después de la baja, el trigger rechaza la reactivación y la
  reversa requiere regularización; no se desactiva la validación.
- Aclaración de implementación: `RecuperarBaMovimientoCommand` no revierte bajas;
  solo calcula/crea eventos `BA_MOVIMIENTO` del calendario. La reversa real de la
  baja vive en `AjustesOperativosRepository.revertirBajaSql`, que es donde se
  agregó la reactivación idempotente de la vigente. El comando de ajustes actual
  solo admite bajas de tipo 2; tipo 6 no está soportado por ese flujo.

### F6 — Consumidores restantes

| Consumidor | Tratamiento |
|---|---|
| `CatalogoVersionService` | El remapeo masivo actualiza `afi.AfiliadoOrgVigente` (`Estado='ACTIVA'`) con contexto de trigger; el histórico lo escribe el trigger una sola vez. La verificación de huérfanas también se hace sobre la vigente. |
| `LoteCambiosService` | Lee sueldo/porcentaje/`Bc` de la vigente; actualiza la vigente con guarda de estado previo; al generar CS inserta histórico `PENDIENTE` enlazado al movimiento y omite el histórico `EFECTIVA` del trigger con `CategoriaPuestoVigenteSkipHistorico`. |
| `MovimientoNominaDiasLaboradosService` | Si recibe `categoriaPuestoOrgId`, usa ese snapshot; si no, resuelve la categoría desde `afi.AfiliadoOrgVigente`. La fórmula de días laborados no cambia. |
| `CategoriaPuestoOrgRepository` | El conteo de uso suma `afi.AfiliadoOrgVigente` activa y `afi.AfiliadoOrg` activa legacy. |
| `CatalogoPuestoRepository` | Los conteos de asignaciones suman vigente activa y legacy activa. |
| `AfiliadoCompositeCreationService` | En alta (`tipoMovimientoId=1`) inserta la vigente con categoría y deja `AfiliadoOrg.CategoriaPuestoOrgId = NULL`; en movimientos no alta conserva el comportamiento histórico para no alterar CS/bajas legacy sin diseño de pendientes. |
| `AfiliadoOrgRepository.update` | **No se toca**: es el CRUD legacy de `afi.AfiliadoOrg`; no debe escribir la vigente. |
| `CreateCompleteAfiliadoCommand` | No inserta `CategoriaPuestoOrgId` en `AfiliadoOrg`; la categoría del alta se escribe solo en la vigente. |

Inventario de búsquedas en `src/`:

- `UPDATE afi.AfiliadoOrg`: `AfiliadoOrgRepository.ts` (legacy, no se toca),
  `CatalogoVersionService.ts` y `LoteCambiosService.ts` (migrados a la vigente).
- Lecturas de `CategoriaPuestoOrgId`: `AsignacionesRepository` (ya usa vigente),
  `CatalogoPuestoRepository` y `CategoriaPuestoOrgRepository` (conteos migrados),
  `MovimientoNominaDiasLaboradosService` (fallback a vigente),
  `AfiliadoCompositeCreationService` y `CreateCompleteAfiliadoCommand` (alta),
  `AsignarCategoriaCommand`/`AprobarMovimientoAsignacionCommand` (ya usan vigente) y
  `AfiliadoOrgRepository` (CRUD legacy, no se toca).

### Errores nuevos

| HTTP | Código | Situación |
|---|---|---|
| 409 | `INTERNO_ACTIVO_OTRA_ENTIDAD` | El interno tiene `ORG_PERSONAL.ACTIVO` `'A'` o `'L'` en otra orgánica configurada. |
| 503 | `INTERNO_VALIDACION_ENTIDAD_INCOMPLETA` | Falta credencial Firebird para al menos una orgánica; no se permite alta a ciegas. |
| 409 | `AFILIADO_YA_EXISTE` | Ya existe afiliado o vigente ACTIVA por interno y orgánica destino. |

### Corrección de revisión F5/F6 — contrato (2026-11-04)

- `LoteCambiosService.obtenerLote` usa `executeSafeQuery` con scope org0/org1,
  nunca credencial técnica. Los IDs de ajustes y versión se parametrizan.
- La aplicación masiva no retorna `sqlCambioEstado` ni `sqlMarcarCompleto`:
  conserva métricas de tiempo, sin texto SQL con datos personales interpolados.
  Cambio de contrato deliberado: consumidores de diagnóstico deben usar logs
  internos y métricas, no reconstrucciones SQL del payload.
- No se agregan logs de consola ni se expone el mensaje crudo de excepciones en
  el 500 final. Errores de dominio conservan 400/409/503.
- Validación prevista: solo `npm run build` y `git diff --check` locales. No se
  autorizan SQL, conexiones a bases, despliegue ni commit. Pruebas de integración,
  concurrencia y triggers quedan pendientes; compilación no las sustituye.

### Bitácora 2026-11-04 — F5/F6

- Especificación registrada antes del código.
- Implementado: servicio Firebird de interno activo en otra entidad, flag y errores
  409/503 del alta, creación/actualización de la vigente en alta, inactivación en
  baja definitiva 2/6, reactivación idempotente en la reversa, remapeo de versión
  sobre la vigente, lote de cambios sobre la vigente con histórico `PENDIENTE`, y
  conteos de uso que consideran vigente + legacy sin duplicar identidades ya
  representadas en la vigente.
- Contrato frontend del alta creado en
  `src/entities/afiliado/alta-afiliado.types.ts`; no se agregó pantalla porque no
  existe un flujo de alta en el frontend.
- Validación ejecutada: backend `npm run build` (`tsc`) sin errores; frontend
  `npm run typecheck` (`tsc --noEmit`) sin errores, `npx eslint
  src/entities/afiliado/alta-afiliado.types.ts` sin salida y `npm run build`
  (`next build`) con 132 páginas generadas; `git diff --check` en ambos repos sin
  errores, solo avisos de conversión LF→CRLF. El archivo nuevo del frontend no
  aparece en `git diff --check` por estar sin seguimiento, pero sí compiló en
  typecheck/build.
- No se ejecutó SQL, no se conectó a bases, no se desplegó y no se hizo commit.

### Bitácora 2026-11-04 — Corrección de revisión F5/F6

- Se conservan los cambios previos del árbol de trabajo. Los resultados de
  frontend de la bitácora anterior son históricos: no se reejecutaron aquí.
- B1/B2: validación de entidad independiente del flag en comando y composite;
  duplicidad por interno/orgánica completa antes de insertar, con bloqueos en
  transacción. Se preservan los errores de dominio 400/409/503 en el catch.
- I1/I2/I3/I4/I6/I7/I8: baja e identificación orgánica desde los parámetros
  realmente aplicados en Firebird dentro de la transacción SQL de estado;
  `internoAlta` positivo y único por periodo; inicio/validaciones protegidos por
  catch con rollback que no oculta el error original; claves de catálogo
  inválidas como no verificables; categoría solo en vigente desde el comando
  completo; folio bloqueado en la transacción; lote con consulta Firebird scoped.
- M1/M2/M3/M4/M6/M8/M9/M10: prioridad 409 sobre 503 (también ante fallo operativo
  de una consulta); sin SQL interpolado de auditoría en el payload del servicio
  de lote; reversión registra resultado/motivo en el evento existente
  `SQL_REVERTIDO_FIREBIRD_PENDIENTE` y falla sin fuente; IDs parametrizados;
  validación org0/org1 antes de normalizar; sin fallback de quincena ni errores
  de bitácora silenciados; revinculación de la vigente actualizada al alta;
  logs estructurados en el alcance corregido y 500 final genérico.
- El helper transaccional del lote exige resultados y movimientos; sus dos
  llamadas internas fueron adaptadas. `getQuincenaAplicacion` acepta un executor
  opcional: comando/composite usan la transacción, llamadas previas sin executor
  conservan el pool, pero ya no inventan quincena ni silencian errores.
- Incidencia de compilación: dos intentos fallaron por el tipo unión de
  `mssql.recordsets` (TS2488 y TS7053). Corregido con `Array.isArray` y validación
  de ambos recordsets antes de leerlos; sin casts que omitan el guard.
- Validación local posterior: `npm run build` terminó sin errores (`tsc`);
  `git diff --check` no reportó errores de whitespace, solo avisos LF→CRLF.
  No se ejecutaron lint ni pruebas de integración. No hay herramienta de
  delegación a verifier/reviewer disponible en esta sesión: no se atribuye la
  validación a un agente independiente.
- Pendientes: pruebas de concurrencia, triggers y reconciliación en ambiente
  autorizado. SQL Server y Firebird no comparten transacción distribuida: si
  falla la actualización SQL tras aplicar Firebird, se requiere reconciliación;
  no se informa éxito SQL ni se silencia la inactivación fallida.
- No se ejecutó SQL, no se abrió conexión a bases, no se desplegó ni se hizo
  commit. Migraciones 39–42 siguen sin ejecutar por esta tarea.
