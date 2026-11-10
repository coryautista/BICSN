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
## Causa raíz de los permisos (verificada 2026-11-10)

No falta ningún privilegio al rol. `R_DETERMINA` tiene **342 objetos** con los permisos
necesarios en Calidad (`ORGANICA_1` D/S/U, `FECHAS_APLICACION` S, `AP_G_APLICADO_TIPO` X,
`AP_S_FONDOS` X, `AP_G_SALDO_FONDO` X, `ORG_PERSONAL`/`PERSONAL`, `AP_G_FONDOS_ALTBAJ` X,
`FONDOS_INICIALES_IND`, `RENDIMIENTOS_ANUALES`, `AP_G_FONDOS_REINGRESO_ORD` X, etc.).

Lo que falta es la **pertenencia al rol en la base de Calidad** (`dbQna1426.fdb`):

| Base | Usuarios con `R_DETERMINA` |
|---|---|
| Calidad | `DT_04_24`, `DT_04_A2`, `DT_04_B1` |
| Calidad (faltan) | **`DT_04_B2`, `DT_04_B0`, `DT_04_56`, `DT_04_26`, `DT_04_57`** |
| Producción (`Afiliados`) | los 8 usuarios ya lo tienen |

Al conectar sin la membresía, Firebird deja `CURRENT_ROLE = NONE` y las lecturas fallan con
`no permission for SELECT access to TABLE ...`. El usuario técnico `DES` funciona porque es
miembro del rol, pero **no tiene ADMIN OPTION** para otorgarlo.

### Acción requerida (DBA, base de Calidad)

```sql
GRANT R_DETERMINA TO USER DT_04_B0;
GRANT R_DETERMINA TO USER DT_04_56;
GRANT R_DETERMINA TO USER DT_04_26;
GRANT R_DETERMINA TO USER DT_04_57;
GRANT R_DETERMINA TO USER DT_04_B2;
```

Verificación posterior: `SELECT CURRENT_ROLE FROM RDB$DATABASE` con cada credencial debe
devolver `R_DETERMINA`, y `AP_G_APLICADO_TIPO`/`ORGANICA_1` deben responder.
