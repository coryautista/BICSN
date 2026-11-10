# Sincronización de período de trabajo por entidad — Calidad (2026-11-10)

Objetivo: que los usuarios de entidad dejen de ver “sin período” en `/dependencia`,
registrando en SQL Server la QNA que Firebird reporta cuando la bitácora no existe.

## Acciones aplicadas (Calidad)

Se registró la QNA **2020 (Q20/2026)** vía `afec.usp_RegistrarAfectacionOrg`
(misma ruta del endpoint oficial), para las entidades sin historial:

| Entidad | Orgánica | Resultado |
|---|---|---|
| AGEEA | 04/B0/01/01 | INSERTADA (`APLICAR`, “QNA 2026 sincronizada desde Firebird”) |
| SESA | 04/56/01/01 | INSERTADA |
| UTC | 04/26/01/01 | INSERTADA |
| UTMA | 04/57/01/01 | INSERTADA |

Respaldo previo: `dbo.BAK_BitacoraAfectacionOrg_20261110` (42 filas).

Script: `scripts/sincronizar-periodo-entidades-calidad.ts` (preview/execute, idempotente,
valida quincena anterior pendiente como el endpoint).

## Verificación

`GET /v1/aplicaciones-qna/periodo-trabajo` con el usuario Responsable de cada entidad:

| Usuario | Resultado |
|---|---|
| Responsable_AGEEA | 200 · periodo `2026` · Q20/2026 · APLICAR |
| Responsable_SESA | 200 · Q20/2026 · APLICAR |
| Responsable_UTC | 200 · Q20/2026 · APLICAR |
| Responsable_UTMA | 200 · Q20/2026 · APLICAR |

`dependencia = null` porque la credencial de entidad aún no tiene SELECT sobre `ORGANICA_1`.

## Cambio de código

`GET /periodo-trabajo`: el lookup de `dependencia` (ORGANICA_1 vía Firebird de la entidad)
ahora es tolerante a fallos; antes un grant faltante devolvía 500 y ocultaba el período.
Commit `8bee470`.

## Bloqueos detectados (requieren acción externa / decisión)

1. **Grants Firebird de los usuarios de entidad** (`DT_04_B0`, `DT_04_56`, `DT_04_26`,
   `DT_04_57`; también `DT_04_B2`): autentican, pero **no tienen SELECT** sobre
   `FECHAS_APLICACION` ni `ORGANICA_1` (y probablemente falten más objetos del flujo QNA).
   Sin esos GRANT, la captura/aplicación de la Q20 en esas entidades fallará.
   → Solicitarlo al DBA (equivalente a los permisos del rol `R_DETERMINA`/usuario técnico).
2. **A2 (IAPEMI), B1 (UNITI), B2 (AMOVEA)**: su bitácora está en **Q16/2026 APLICAR**
   sin línea de captura `1626`; la sincronización oficial queda bloqueada por esa
   quincena anterior pendiente (su cabecera muestra Q16, no Q20).
   → Decidir: cerrar Q16 (generar línea 1626 + TERMINADO) o ajustar en periodos posteriores.
3. **04/18 ICA, 04/23 ISEA, 04/44 IAM, 04/60 Pensiones**: se dejaron fuera por instrucción
   (sin credenciales Firebird registradas).

## Pendiente

- Reproducir todo en Producción cuando se autorice (allí Firebird reporta `2126` = Q21).
- Tras los GRANT del DBA, validar la captura/aplicación de una entidad en Calidad.