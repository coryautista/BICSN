# Registro: usuarios Entidad IAPEMI en Calidad

## Estado

**COMPLETADO EN CALIDAD** el `2026-10-25`. Produccion no autorizada.

## Objetivo

Crear dos accesos al portal Entidad para IAPEMI (`04/A2/01/01`), ambos a nombre
de Villegas Mora Olga Lidia, separando la responsabilidad de captura y la de
validacion/aplicacion.

## Cuentas creadas

| Usuario              | Rol sistema        | Tipo funcional      | Correo                                      |
| -------------------- | ------------------ | ------------------- | ------------------------------------------- |
| `Captura_IAPEMI`     | `Capturista`       | Captura_Entidad     | `contabilidad.iapemi@aguascalientes.gob.mx` |
| `Responsable_IAPEMI` | `JefeDepartamento` | Responsable_Entidad | `olga.lidia@aguascalientes.gob.mx`          |

Ambas con `idOrganica0..3 = 04/A2/01/01` y un unico rol cada una en
`auth.userRole`. Los roles `Capturista` y `JefeDepartamento` tienen
`isEntidad=1` en Calidad, por lo que el token emite `entidades=[true]` (contexto
Firebird `ENTIDAD`).

## Contrasenas

Generadas aleatoriamente y entregadas en archivo local fuera del repositorio:

```text
C:\Users\Cory GTX\Documents\BICSN-CALIDAD-USUARIOS-IAPEMI.txt
```

El script lee las contrasenas desde variables de sesion
(`USER_CAPTURA_IAPEMI_PASSWORD`, `USER_RESPONSABLE_IAPEMI_PASSWORD`); nunca se
versionan. Tras la entrega inicial, la rotacion se hace con el mismo mecanismo.

## Cambio de codigo requerido: organicas alfanumericas

`OrganicaScopePolicy.normalizeScopeValue` rechazaba claves no numericas, por lo
que el alcance `A2` habria sido bloqueado (`ORGANICA_SCOPE_REQUIRED`) aunque el
usuario tuviera la organica correcta en su token.

Correccion aplicada: la validacion acepta `[A-Z0-9]{2}` en lugar de solo
digitos.

- Archivo: `src/modules/auth/domain/policies/OrganicaScopePolicy.ts`
- Regresion: `scripts/test-organica-scope-policy.ts` ahora cubre resolucion
  exitosa de `04/A2/01/01` y rechazo de acceso cruzado hacia `04/24`.
- `ORGANICA_SCOPE_POLICY_TESTS_OK` y `npm run build` aprobados.

### Despliegue pendiente

~~La correccion vive en el repositorio; el backend desplegado en Calidad aun
no la incluye~~: desplegado el `2026-10-26` con commit `cfeae6a` (artefacto
`BICSN-calidad-20261026T050335Z.tar.gz`, `/health` 200). Verificado con token
de `Captura_IAPEMI`: `GET /v1/categoria-puesto-org/me` devuelve exactamente
las 22 categorias de `04/A2/01/01`, sin `ORGANICA_SCOPE_REQUIRED`.

## Evidencia de ejecucion

Script: `scripts/create-usuarios-iapemi-calidad.ts` (patron transaccional con
`sp_getapplock`, preview con rollback y confirmacion
`--confirm-quality=SII-ISSSSPEA`).

```text
CREATE_USUARIOS_IAPEMI_CALIDAD_PREVIEW_OK  (2 INSERT, roles isEntidad=1)
CREATE_USUARIOS_IAPEMI_CALIDAD_OK          (2 usuarios, 2 userRole)
Persistido: Captura_IAPEMI/CAPTURISTA y Responsable_IAPEMI/JEFEDEPARTAMENTO,
ambos 04/A2/01/01, isEntidad=1.
```

Verificacion de login contra Calidad (`POST /v1/auth/login`):

| Usuario              | Login | Roles              | Entidades | Organica (claims) |
| -------------------- | ----- | ------------------ | --------- | ----------------- |
| `Captura_IAPEMI`     | OK    | `Capturista`       | `true`    | `04/A2/01/01`     |
| `Responsable_IAPEMI` | OK    | `JefeDepartamento` | `true`    | `04/A2/01/01`     |

Restriccion verificada por diseno: el portal admin (`/v1/auth/admin/login`)
solo admite `04/24`, por lo que estas cuentas no pueden entrar al backend
administrativo.

## Pendientes

1. Desplegar el backend corregido (politica alfanumerica) en Calidad.
2. Prueba funcional en el frontend Entidad con ambas cuentas (captura, linea de
   captura, autorizacion/validacion y aplicacion) sobre datos IAPEMI.
3. Alta equivalente en Produccion solo con autorizacion explicita y respaldo.
