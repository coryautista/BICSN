# Alta de usuarios de entidad — AGEEA, SESA, UTC, UTMA (Calidad)

Ambiente: **Calidad** (`SII-ISSSSPEA`). Producción no fue modificada.

## Usuarios creados (8)

Patrón existente: `Responsable_<ENTIDAD>` (JefeDepartamento) y `Captura_<ENTIDAD>` (Capturista),
con orgánica completa 04/xx/01/01 y correo placeholder `@temporal.invalid`.

| Usuario | Entidad | Orgánica | Rol |
|---|---|---|---|
| Responsable_AGEEA | AGEEA (Agencia de Energía) | 04/B0/01/01 | JefeDepartamento |
| Captura_AGEEA | AGEEA | 04/B0/01/01 | Capturista |
| Responsable_SESA | SESA (Sría. Ejecutiva Anticorrupción) | 04/56/01/01 | JefeDepartamento |
| Captura_SESA | SESA | 04/56/01/01 | Capturista |
| Responsable_UTC | UTC (Univ. Tecnológica de Calvillo) | 04/26/01/01 | JefeDepartamento |
| Captura_UTC | UTC | 04/26/01/01 | Capturista |
| Responsable_UTMA | UTMA (Univ. Tec. Metropolitana) | 04/57/01/01 | JefeDepartamento |
| Captura_UTMA | UTMA | 04/57/01/01 | Capturista |

Contraseñas: temporales, generadas al momento; no se registran en el repositorio (se
entregaron al solicitante por canal directo).

## Método

`npm run create:usuarios:entidades:calidad` (preview) y
`tsx scripts/create-usuarios-entidades-calidad.ts --execute --confirm-quality=SII-ISSSSPEA`
con las variables `USER_<ROL>_<ENTIDAD>_PASSWORD`.

El script: transacción SERIALIZABLE, applock exclusivo, verificación de conflictos de
usuario/correo/orgánica, hash argon2id, asignación del rol y verificación posterior.

## Verificación

Login real por API en Calidad (`POST /v1/auth/login`) para las 8 cuentas: **200 con token**.

Prerrequisito ya cumplido: credenciales Firebird de 04/B0, 04/56, 04/26 y 04/57 registradas
y probadas (`docs/ambientes/ALTA_CREDENCIALES_FIREBIRD_ENTIDADES_CALIDAD.md`).

## Pendiente

- Producción: usuarios y credenciales Firebird de estas entidades siguen sin publicarse.
- Correos reales: hoy son placeholders; se actualizan cuando el solicitante los proporcione.