# Spec-Driven Development (SDD) en BICSN

Regla de trabajo vigente para este repositorio (y referencia para los frontends
`ISS-F-Entidad` e `ISS-F-Administrador`, donde se replica la misma secuencia).

## Principio

**La especificación es la fuente de verdad y precede al código.** No se implementa
primero y se documenta después: si la spec y el código discrepan, se corrige la
spec y se vuelve a implementar.

## Secuencia obligatoria

```
1. Spec        → 2. Implementación → 3. Validación con evidencia → 4. Documentación
```

### 1. Spec

- Ubicación: `docs/<modulo>/` en el repositorio donde vive el cambio.
- Contenido mínimo: alcance, contratos (API/UI), reglas de negocio, invariantes,
  criterios de aceptación y riesgos.
- Si el módulo ya tiene spec, se **actualiza**; no se crea un documento paralelo.
- Ejemplos vigentes: `docs/asignaciones/ESPECIFICACION_MODULO_ASIGNACIONES.md`,
  `docs/categoriaPuesto/REGLAS_EDICION_BORRADO_CATEGORIA_PUESTO.md`,
  `docs/afiliado/PLAN_IDENTIDAD_AFILIADO_MOVIMIENTOS_LABORALES.md`.

### 2. Implementación

- Se sigue la spec; cualquier desviación se documenta en ella antes de continuar.
- Convenciones de código por repo:
  - Backend: módulos CQRS (`application`/`domain`/`infrastructure`), Awilix con
    **nombres de parámetro iguales al registro** en `container.ts`, rutas en
    `routeRegistrar.ts`.
  - Frontends: App Router, contratos en `src/entities`, consumo HTTP solo en
    `src/services`.
- Cambios de contrato o payload: se documentan en la spec.

### 3. Validación con evidencia

Una fase no está cerrada sin evidencia reproducible:

| Tipo de cambio | Evidencia mínima |
|---|---|
| Backend | `npm run build` + pruebas del repo + E2E por HTTP o ensayo con `ROLLBACK` |
| Frontend | `npm run typecheck` + `eslint --max-warnings=0` + `npm run build` |
| Escritura en bases | Preview + respaldo + verificación de integridad (sin residuos) |

Reglas de validación:

- Preferir **ensayos con `ROLLBACK`** para no dejar rastro de prueba en Calidad.
- E2E por HTTP: los casos que **no escriben** se pueden ejecutar siempre; los que
  escriben requieren autorización explícita.
- Tras cualquier validación, comprobar los contadores de las tablas afectadas para
  confirmar que no quedaron residuos.
- Antes de operar entre bases: `npm run verify:database:environments`.

### 4. Documentación

- Actualizar la bitácora de la spec con: qué se validó, incidencias encontradas,
  correcciones aplicadas y evidencia (comandos/marcadores).
- Documentar también los **módulos nuevos** (contratos, reglas, componentes,
  validación) y las decisiones de arquitectura (ADR) cuando apliquen.

## Puertas

- Toda escritura en bases (migraciones, backfills, activaciones de catálogo)
  exige preview previo, respaldo y autorización explícita del usuario.
- Producción: nunca por defecto. En el backend se debe preguntar y seleccionar
  explícitamente `AFILIADOS` o `QNA1326` antes de cada despliegue.
- No mezclar en un mismo commit trabajo de flujos distintos (póliza, auth,
  catálogo,etc.): cada fase va en su commit.

## Bitácora de fases (ejemplo)

| Fecha | Módulo | Fase | Estado | Evidencia |
|---|---|---|---|---|
| 2026-10-29 | asignaciones | 1 | COMPLETADA | E2E HTTP 200/400/409/403 + ensayo con `ROLLBACK` sin residuos |
| 2026-10-29 | categoriaPuesto | 1 | COMPLETADA | E2E CRUD 409/404/403 + ruta legacy con `ROLLBACK` |
