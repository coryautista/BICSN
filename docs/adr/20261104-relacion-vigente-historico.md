# ADR: Separar relación vigente del histórico de movimientos

Fecha: 2026-11-04
Estado: aceptado; implementación en código pendiente de ejecutar migraciones y validar en base.

## Contexto

`afi.AfiliadoOrg` mezcla movimientos y estado actual. La categoría capturada para
un CS no debe hacerse efectiva antes de aprobar y la baja seguida de reingreso
debe conservar las relaciones anteriores.

## Decisión

Usar `afi.AfiliadoOrgVigente` como única fuente de categoría actual y
`afi.AfiliadoOrgVigenteCategoriaHistorico` para su trazabilidad de estados.
`afi.AfiliadoOrg` conserva su función histórica y su categoría se congela sin
doble escritura. La unicidad de la relación ACTIVA se limita a interno y orgánica
completa mediante índice filtrado. El movimiento pendiente no modifica la vigente.

`AfiliadoId` en `afi.AfiliadoOrgVigente` es nullable: la identidad operativa es
interno + orgánica completa y el módulo debe permitir asignar categoría a un
afiliado sin relación previa creando **solo** la relación vigente. No se crea ni
duplica `afi.Afiliado` ni `afi.AfiliadoOrg`, ni se genera un alta. Si al capturar se
requiere un movimiento CS, el detalle exige `AfiliadoId`/`AfiliadoOrgId`; sin un
vínculo resoluble se responde 409 en lugar de inventar un alta.

### Orden obligatorio de despliegue

Ejecutar y verificar, en este orden, **antes** de desplegar backend/frontend:

1. `20261104_39_create_afiliado_org_vigente.sql`
2. `20261104_40_verify_afiliado_org_vigente.sql`
3. `20261104_41_backfill_afiliado_org_vigente.sql`
4. `20261104_42_verify_backfill_afiliado_org_vigente.sql`

Si falta el esquema, las rutas del módulo responden 503
`ESQUEMA_RELACION_VIGENTE_AUSENTE` y `/health/detailed` reporta la dependencia
`relacion_vigente_schema` como `unhealthy`.

## Alternativas descartadas

1. **Doble escritura en `AfiliadoOrg` y en la tabla vigente.** Duplicaría la fuente
   de verdad y permitiría divergencias durante la captura o la aprobación.
2. **Reutilizar `AfiliadoOrg` como estado vigente y solo agregar estados.**
   Mantendría mezclados movimientos y relación actual; no permitiría separar la
   categoría pendiente de la efectiva sin reescribir el histórico existente.
3. **Crear una fila nueva de `AfiliadoOrg` por cada reingreso como fuente de la
   relación vigente.** Obligaría a deduplicar por interno y orgánica en cada
   lectura y no resolvería la unicidad de la relación ACTIVA.

## Consecuencias

Se requiere backfill con diagnóstico de ambigüedad y despliegue coordinado de
consumidores. El código anterior no es compatible con el corte porque sigue
escribiendo la categoría histórica. Es necesario validar concurrencia, triggers,
reconciliación idempotente y recuperación entre SQL Server y Firebird antes de
activar el rediseño.

Las migraciones `20261104_39`–`20261104_42` fueron creadas como archivos, pero
**no se autorizó ni se ejecutó** ninguna migración ni escritura en base de datos.
El código del módulo está implementado (incluida la creación de la relación vigente
para `SIN_RELACION`); la validación en base y las pruebas E2E quedan pendientes.

## Extensión F5/F6 (2026-11-04)

Se completa el ciclo de vida de la relación vigente:

- **Toda alta (tipo 1, interno positivo)**: antes de crear el alta se valida en Firebird que
  el interno no esté activo (`ACTIVO IN ('A','L')`) en otra orgánica. Si hay otra
  entidad activa se responde 409 `INTERNO_ACTIVO_OTRA_ENTIDAD`; si falta la
  credencial de alguna orgánica configurada se responde 503
  `INTERNO_VALIDACION_ENTIDAD_INCOMPLETA`, porque el silencio de una credencial no
  equivale a inactividad. Las claves configuradas inválidas también son no
  verificables; actividad confirmada tiene prioridad (409) sobre 503.
  `esCambioEntidad` solo habilita la excepción de sueldo menor, nunca omite esta
  validación, ni en el composite. El alta aplica la categoría y el snapshot de sueldo,
  porcentaje y `Bc` en `afi.AfiliadoOrgVigente`.
- **Baja definitiva** (`tipoMovimientoId` 2 y 6): tras aplicar en Firebird y marcar
  `numValidacion` en la misma transacción SQL, la vigente de la orgánica completa
  (org0..org3 con equivalencia NULL/vacío) pasa a `INACTIVA` con `FechaFin`. Suspensiones y
  término de suspensión no la inactivan. Si la identidad no tiene vigente se
  registra el faltante y la baja continúa.
- **Reversa de baja**: reactiva de forma idempotente creando una nueva fila
  `ACTIVA` desde la última `INACTIVA` (o desde `afi.AfiliadoOrg` si no hay
  histórica). Nunca reutiliza la inactiva ni duplica una activa. La categoría se
  revalida contra el catálogo activo; si la versión se cerró después de la baja,
  el trigger rechaza la reactivación y se requiere regularización. La reversa real
  está en `AjustesOperativosRepository.revertirBajaSql`;
  `RecuperarBaMovimientoCommand` solo administra eventos de calendario.
  Se registra resultado y motivo; la reversa operativa falla sin fuente para
  restablecer la vigente requerida y revierte la transacción.
- **Consumidores**: la versión de catálogo remapea la vigente, el lote de cambios
  actualiza la vigente y crea histórico `PENDIENTE` cuando genera CS, y los
  conteos de uso suman vigente activa + legacy activa. El CRUD legacy
  `AfiliadoOrgRepository.update` no se modifica porque pertenece a la tabla
  histórica, no a la fuente vigente.

### Corrección de revisión F5/F6 — 2026-11-04

Antes de insertar afiliado, ambos flujos protegen duplicidad por interno y
orgánica completa en la transacción: afiliado existente o vigente ACTIVA implica
409 `AFILIADO_YA_EXISTE`. El folio usa `UPDLOCK, HOLDLOCK` desde la transacción.
Las validaciones y el inicio están bajo manejo de errores sin perder el error
primario por rollback; interno u org0/org1 inválidos implican 400.
La categoría del alta no se inserta en `AfiliadoOrg` desde el comando completo;
solo se escribe en la vigente. Si se actualiza una vigente, se enlazan las
identidades del alta. Sin quincena determinable o sin registro de bitácora, el
alta falla. El lote consulta Firebird con scope y credencial por orgánica.

Se retiran del resultado masivo los campos SQL de auditoría interpolados
`sqlCambioEstado`/`sqlMarcarCompleto` (cambio de contrato intencional; alternativa:
métricas y logs internos). IDs SQL parametrizados y 500 final genérico.
Validación prevista al especificar: build y diff-check locales exclusivamente;
no representa evidencia de integración o concurrencia.

### Bitácora 2026-11-04 — corrección de revisión

Implementados los guards, manejo transaccional y ajustes de contrato descritos.
La baja usa la orgánica realmente aplicada en Firebird, no valores por defecto,
y comparte la transacción SQL del cambio de estado. La reversión registra
resultado y motivo en el JSON del evento existente
`SQL_REVERTIDO_FIREBIRD_PENDIENTE`, sin introducir tipos de evento incompatibles
con la restricción actual. No hay transacción distribuida con Firebird:
reconciliación sigue siendo necesaria si Firebird se aplicó y SQL falló.

Validación local: dos intentos de build detectaron TS2488/TS7053 en los guards;
se corrigió el estrechamiento de `recordsets`. El build posterior (`npm run
build`, `tsc`) terminó sin errores; `git diff --check` no detectó errores de
whitespace, solo avisos LF→CRLF del árbol de trabajo. No se reejecutó frontend,
lint ni integración; no hubo revisión independiente por otro agente disponible.
No se ejecutó SQL, no se conectó a bases, no se desplegó ni se hizo commit.

No se ejecutaron SQL, conexiones a bases de datos, despliegues ni commits como
parte de esta extensión. La validación se limita a compilación, lint, build y
`git diff --check`: backend `npm run build` sin errores, frontend `npm run
typecheck`, `npx eslint` del archivo nuevo y `npm run build` correctos, y
`git diff --check` sin errores en ambos repos (solo avisos LF→CRLF).

## Autorizacion sin Firebird (2026-11-05)

El modulo de asignaciones agrega el estado `AUTORIZADO` al historico. Autorizar
un CS ya no invoca `DP_EDITA_ENTIDAD` ni cambia `afi.AfiliadoOrgVigente`: solo
habilita el movimiento para el flujo existente de quincena. Al aplicar la
quincena, `consumirCategoriasAutorizadas` actualiza la vigente con el snapshot
del historico y lo marca `EFECTIVA` con `FechaEfectivaAplicada`. El proceso
de aplicacion a Firebird no cambia. Migraciones: `20261104_43` y `_44`.