# BICSN – Guía para agentes

Backend API con **Fastify**, **TypeScript**, **MSSQL** y **Firebird**. Arquitectura por módulos con **CQRS** (Commands/Queries) y **Awilix** para inyección de dependencias.

## Matriz obligatoria de bases

No intercambiar bases SQL Server y Firebird entre ambientes:

| Ambiente | SQL Server | Firebird |
|---|---|---|
| Desarrollo | `SII-ISSSSPEA-DES` | `/db/db/dbRestaura.fdb` |
| Calidad | `SII-ISSSSPEA` | `/db/db/dbQna1426.fdb` |
| Producción | `SII-ISSSSPEA-PROD` | Principal `10.20.1.8:3050:Afiliados`; reversión `10.20.1.9:3050:/db/db/dbQna1326.fdb` |

Antes de scripts de recuperación, migraciones o pruebas cruzadas ejecutar `npm run verify:database:environments`. La explicación operativa está en `DATABASE_ENVIRONMENTS.md` y la matriz reutilizable en `src/config/databaseEnvironments.ts`. No modificar las parejas de los scripts de despliegue sin autorización explícita. Antes de cada despliegue del backend a Producción se debe preguntar y seleccionar explícitamente `AFILIADOS` o `QNA1326`; nunca asumir un destino por defecto.

## Regla de trabajo: Spec-Driven Development (SDD)

En este repositorio se trabaja **spec-driven**: la especificación es la fuente de verdad y precede al código.

1. **Especificar antes de implementar.** Todo cambio funcional (módulo, ruta, regla de negocio, migración o ajuste de UI) se documenta primero en `docs/<modulo>/` (especificación/plan con alcance, contratos, reglas y criterios de aceptación). Si no existe, se crea o se actualiza.
2. **Implementar contra la especificación.** El código sigue la spec; si la spec y el código discrepan, se corrige la spec primero y se vuelve a implementar.
3. **Validar contra la especificación.** Cada fase se valida con evidencia reproducible: build, lint, typecheck, pruebas y, cuando aplica, E2E por HTTP o ensayo con `ROLLBACK` en Calidad. Sin evidencia, la fase no está cerrada.
4. **Documentar el resultado.** La bitácora de la spec se actualiza con lo validado, las incidencias encontradas y las correcciones aplicadas.
5. **Puertas.** Toda escritura en bases (migraciones, backfills, activaciones) exige preview previo, respaldo y autorización explícita; Producción siempre con selección explícita de Firebird.

Resumen: **Spec → Implementación → Validación con evidencia → Documentación**.

Guía canónica de la secuencia, tipos de evidencia y puertas: `docs/ai/SPEC_DRIVEN_DEVELOPMENT.md`.

## Skills del proyecto

Usar las skills según el tipo de cambio:

| Situación | Skill |
|-----------|--------|
| Crear o modificar **módulos**, rutas, comandos, consultas, repositorios o registro en el contenedor de BICSN | **bicsn-backend** (`.cursor/skills/bicsn-backend/SKILL.md`) |
| Patrones generales Node/Fastify, manejo de errores, seguridad, buenas prácticas de API | **nodejs-backend-patterns** (`.cursor/skills/nodejs-backend-patterns/SKILL.md`) |
| Trabajar con GPT-5.4 minimizando contexto, costo de tokens y riesgo de tocar archivos incorrectos | **bicsn-token-guard** (`.cursor/skills/bicsn-token-guard/SKILL.md`) |

Para cambios en la estructura de módulos, rutas o DI, seguir siempre la skill **bicsn-backend** para respetar las convenciones del repo (application/domain/infrastructure, Awilix, registro en `routeRegistrar` y `container`).

## Documentación AI / MCP

- Guía central para prompts, contexto, arquitectura AI y trabajo con GPT-5.4: `docs/PROMPTS_AI_PATRONES_CODIGO.md`
- Plantilla MCP local: `.cursor/mcp.json.example`
