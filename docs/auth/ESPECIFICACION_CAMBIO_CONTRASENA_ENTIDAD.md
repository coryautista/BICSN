# Especificacion: cambio de contrasena en Front Entidad

## Metadatos

| Campo                        | Valor                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------- |
| ID                           | AUTH-CPWD-001                                                                |
| Estado                       | `IMPLEMENTADO` (pendiente E2E y despliegue en Calidad)                       |
| Fecha de definicion          | 2026-10-26                                                                   |
| Backend                      | `D:\Proyectos\Isssspea_v2.0\back\BICSN`                                      |
| Frontend                     | `D:\Proyectos\Isssspea_v2.0\front\Entidad\ISS-F-Entidad`                     |
| Ambientes habilitados        | Calidad (`SII-ISSSSPEA`)                                                     |
| Produccion                   | Bloqueada hasta autorizacion explicita                                       |
| Documento de diseno asociado | `docs/auth/CAMBIO_CONTRASENA_ENTIDAD.md` (se crea en implementacion)         |
| ADR frontend                 | `docs/adr/ADR-0001-cambio-contrasena-entidad.md` (se crea en implementacion) |

## 1. Objetivo

Permitir que un usuario autenticado del portal Entidad cambie su propia
contrasena desde el header, con verificacion de la contrasena actual, politica
minima de seguridad y cierre de sesiones posterior al cambio.

### Alcance

Incluye:

- endpoint autenticado `POST /v1/auth/change-password`;
- comando de aplicacion y actualizacion de `auth.[user]`;
- conteo de intentos fallidos por contrasena actual incorrecta;
- revocacion de refresh tokens y denylist del JWT actual;
- boton de llave en el header, modal de cambio y cierre de sesion guiado;
- documentacion, ADR y pruebas de contrato/E2E en Calidad.

No incluye:

- recuperacion de contrasena por correo (el flujo actual de "Olvide mi clave"
  sigue simulado y fuera de alcance);
- administracion de contrasenas de terceros;
- modulo de perfiles, dashboard o mantenimiento de usuarios en el front Entidad;
- cambios al esquema de base de datos.

## 2. Decisiones aprobadas

| Tema                    | Decision                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| Punto de acceso         | Icono de llave en `HeaderDependencia` + modal; no se crea ruta ni modulo de perfiles              |
| Sesiones                | Revocar todos los refresh tokens, denylistar el JWT actual y forzar re-login                      |
| Politica                | Minimo 8 caracteres, maximo 128, distinta a la actual; sin reglas de complejidad adicionales      |
| Clave actual incorrecta | Cuenta para bloqueo: 5 intentos fallidos / 15 minutos, reutilizando `auth.uspRegisterFailedLogin` |
| Confirmacion            | Solo en frontend (`nueva` vs `confirmar`); el backend recibe `currentPassword` y `newPassword`    |
| Hash                    | Argon2id mediante `hashPassword` existente                                                        |
| Migracion de BD         | No requiere; `auth.[user].passwordUpdatedAt` ya existe                                            |

## 3. Actores

| Actor           | Descripcion                                                                    |
| --------------- | ------------------------------------------------------------------------------ |
| Usuario Entidad | `Capturista` o `JefeDepartamento` autenticado con `entidades=[true]`           |
| API BICSN       | Valida sesion, aplica politica, actualiza hash y revoca sesiones               |
| Soporte/DBA     | No participa en el flujo; solo en recuperacion administrativa fuera de alcance |

## 4. Requisitos y criterios de aceptacion

Cada requisito debe quedar cubierto por al menos una tarea y una evidencia.

### REQ-01 Acceso visible y usable

**Como** usuario Entidad **quiero** un acceso claro desde el header **para**
cambiar mi contrasena sin navegar fuera del flujo.

Criterios:

- [ ] AC-01.1 El header muestra un boton con icono de llave, `aria-label` y
      tooltip "Cambiar contrasena" junto a "Cerrar sesion".
- [ ] AC-01.2 El boton funciona en desktop y mobile sin romper el layout actual.
- [ ] AC-01.3 Al pulsarlo se abre un modal con titulo, descripcion y campos.
- [ ] AC-01.4 El modal cierra con boton, overlay (si no hay envio en curso) y
      tecla `Escape`.

### REQ-02 Validacion local del formulario

Criterios:

- [ ] AC-02.1 Campos: contrasena actual, nueva y confirmacion.
- [ ] AC-02.2 Nueva debe tener 8â€“128 caracteres.
- [ ] AC-02.3 Confirmacion debe coincidir con la nueva.
- [ ] AC-02.4 Nueva debe ser distinta a la actual (validacion temprana).
- [ ] AC-02.5 Errores inline accesibles (`aria-live="polite"`), sin perder el
      foco ni limpiar los campos.
- [ ] AC-02.6 Cada campo permite mostrar/ocultar la clave.
- [ ] AC-02.7 `autocomplete` correcto: `current-password` y `new-password`.

### REQ-03 Contrato backend de cambio

`POST /v1/auth/change-password`, protegido con `requireAuth`.

Solicitud:

```json
{ "currentPassword": "string", "newPassword": "string" }
```

Respuesta 200:

```json
{ "ok": true, "data": { "changed": true, "sessionsRevoked": true } }
```

Criterios:

- [ ] AC-03.1 Sin token valido responde `401 UNAUTHORIZED` y no toca la cuenta.
- [ ] AC-03.2 Con datos invalidos responde `400` con codigo estable.
- [ ] AC-03.3 No se aceptan campos extra ni se devuelven hashes.
- [ ] AC-03.4 Los errores de negocio no usan `401` para evitar que el
      interceptor de refresh del front cierre la sesion por error.

### REQ-04 Verificacion de contrasena actual

Criterios:

- [ ] AC-04.1 Si la actual es incorrecta: `400 INVALID_CURRENT_PASSWORD`.
- [ ] AC-04.2 El intento se registra con `registerFailedLogin` (contador y
      bloqueo de 5/15).
- [ ] AC-04.3 Si la cuenta esta bloqueada: `423 ACCOUNT_LOCKED` antes de
      verificar la clave.
- [ ] AC-04.4 El mensaje no revela si el usuario existe ni detalles del hash.

### REQ-05 Politica y actualizacion

Criterios:

- [ ] AC-05.1 Nueva menor a 8 o mayor a 128: `400 WEAK_PASSWORD`.
- [ ] AC-05.2 Nueva igual a la actual: `400 PASSWORD_REUSE`.
- [ ] AC-05.3 Se actualizan `passwordHash`, `passwordAlgo='argon2id'` y
      `passwordUpdatedAt=SYSUTCDATETIME()`.
- [ ] AC-05.4 Se limpian `accessFailedCount`, `isLockedOut` y `lockoutEndAt`.
- [ ] AC-05.5 La actualizacion es atomica y falla si el usuario no existe.

### REQ-06 Cierre de sesiones

Criterios:

- [ ] AC-06.1 Tras un cambio exitoso se ejecuta
      `revokeAllRefreshTokensForUser`.
- [ ] AC-06.2 Se denylista el `jti` del token actual con `denylistAccessToken`.
- [ ] AC-06.3 Se limpian `refresh_token` y `access_token` del servidor.
- [ ] AC-06.4 El front limpia cookies/localStorage y redirige a `/login`.
- [ ] AC-06.5 La contrasena anterior deja de autenticar y la nueva funciona.

### REQ-07 Retroalimentacion al usuario

Criterios:

- [ ] AC-07.1 Exito: mensaje "Contrasena actualizada. Inicia sesion de nuevo"
      con boton "Ir a iniciar sesion".
- [ ] AC-07.2 `INVALID_CURRENT_PASSWORD` muestra mensaje comprensible y permite
      reintentar.
- [ ] AC-07.3 `ACCOUNT_LOCKED` explica el bloqueo temporal.
- [ ] AC-07.4 Error de red no cierra la sesion ni pierde el formulario.
- [ ] AC-07.5 Durante el envio se deshabilitan campos y botones.

### REQ-08 Seguridad y privacidad

Criterios:

- [ ] AC-08.1 Nunca se registran contrasenas, hashes ni cuerpos de solicitud.
- [ ] AC-08.2 Logs solo con `userId`, resultado y codigo de error.
- [ ] AC-08.3 El endpoint no acepta cambiar el usuario objetivo; siempre usa
      `req.user.sub`.
- [ ] AC-08.4 No se agregan dependencias npm para hashing ni validacion.
- [ ] AC-08.5 No se modifica el esquema de BD ni Firebird.

### REQ-09 Documentacion y despliegue

Criterios:

- [ ] AC-09.1 Documento de contrato en `docs/auth/CAMBIO_CONTRASENA_ENTIDAD.md`.
- [ ] AC-09.2 ADR en el front con las decisiones de sesion, politica y acceso.
- [ ] AC-09.3 Build, typecheck y lint sin errores.
- [ ] AC-09.4 E2E validado en Calidad con cuenta temporal.
- [ ] AC-09.5 Produccion solo con autorizacion, respaldo y preview propios.

## 5. Diseno de UX

### Flujo principal

```text
Header (icono llave)
  -> Modal "Cambiar contrasena"
     -> Validacion local
     -> POST /auth/change-password
        -> 200: estado exito -> "Ir a iniciar sesion" -> logout -> /login
        -> 400/423: mensaje inline, se conserva el formulario
```

### Copy propuesto

| Elemento          | Texto                                                       |
| ----------------- | ----------------------------------------------------------- |
| Tooltip           | `Cambiar contrasena`                                        |
| Titulo            | `Cambiar contrasena`                                        |
| Descripcion       | `Por seguridad, al guardar se cerraran todas tus sesiones.` |
| Campo 1           | `Contrasena actual`                                         |
| Campo 2           | `Nueva contrasena`                                          |
| Campo 3           | `Confirmar nueva contrasena`                                |
| Ayuda             | `Minimo 8 caracteres.`                                      |
| Boton primario    | `Guardar contrasena`                                        |
| Boton secundario  | `Cancelar`                                                  |
| Exito             | `Contrasena actualizada. Inicia sesion de nuevo.`           |
| Error actual      | `La contrasena actual no es correcta.`                      |
| Error reutilizada | `La nueva contrasena debe ser distinta a la actual.`        |
| Error bloqueo     | `Cuenta bloqueada temporalmente por intentos fallidos.`     |
| Error debil       | `La contrasena debe tener al menos 8 caracteres.`           |

### Reglas visuales

- Reutilizar `Modal`, `Button`, `Input` y la paleta institucional
  (`#003DA5`, `#3CB4E5`, `#c2d500`).
- Panel blanco redondeado, overlay oscuro, `max-w-lg`, padding `p-4` en mobile.
- Botones apilados en mobile y alineados a la derecha en desktop.
- Sin textos largos dentro de botones.

## 6. Diseno tecnico

### 6.1 Backend

| Archivo                                                          | Cambio                                                                                  |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `src/modules/auth/auth.schemas.ts`                               | `ChangePasswordSchema` (`currentPassword` 1â€“128, `newPassword` 8â€“128, refine distintas) |
| `src/modules/auth/application/commands/ChangePasswordCommand.ts` | Nuevo comando: bloqueo, verificacion, reutilizacion, hash, actualizacion                |
| `src/modules/auth/domain/errors.ts`                              | `InvalidCurrentPasswordError` y `PasswordReuseError`                                    |
| `src/modules/auth/infrastructure/errorHandler.ts`                | Mapeo 400 de los nuevos errores                                                         |
| `src/modules/auth/domain/repositories/IAuthRepository.ts`        | `updatePassword(userId, hash, algo)`                                                    |
| `src/modules/auth/infrastructure/persistence/AuthRepository.ts`  | `UPDATE auth.[user]` con reset de bloqueo y `passwordUpdatedAt`                         |
| `src/modules/auth/auth.repo.ts`                                  | Wrapper `updatePassword`                                                                |
| `src/modules/auth/auth.routes.ts`                                | `POST /auth/change-password`, revocacion y limpieza de cookies                          |
| `src/di/container.ts`                                            | Registro `changePasswordCommand`                                                        |
| `scripts/test-auth-change-password-contracts.ts`                 | Prueba de contrato con repositorio falso                                                |

Flujo del comando:

```text
1. findUserById(userId) -> si no existe, error de sistema
2. si isLockedOut y lockoutEndAt > now -> AccountLockedError
3. verifyPassword(hash, currentPassword)
   -> false: registerFailedLogin + InvalidCurrentPasswordError
4. verifyPassword(hash, newPassword)
   -> true: PasswordReuseError
5. hashPassword(newPassword)
6. updatePassword(...)
7. return { changed: true }
```

La ruta, despues del comando, revoca sesiones y limpia cookies. El comando no
maneja HTTP.

### 6.2 Frontend

| Archivo                                                  | Cambio                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------- |
| `src/entities/auth/auth.schema.ts`                       | `ChangePasswordOkSchema` y tipo                             |
| `src/services/auth/auth.api.ts`                          | `changePassword()` con Bearer, parseo Zod y errores tipados |
| `src/features/auth/service.ts`                           | Exportar `changePassword`                                   |
| `src/features/auth/components/change-password-modal.tsx` | Modal, formulario, estados y mensajes                       |
| `src/widgets/Header/HeaderDependencia.tsx`               | Boton de llave + estado del modal + logout al exito         |
| `docs/auth/CAMBIO_CONTRASENA_ENTIDAD.md`                 | Contrato y flujo (front)                                    |
| `docs/adr/ADR-0001-cambio-contrasena-entidad.md`         | ADR de decisiones                                           |

Mapeo de errores a UI:

| Codigo                     | Tratamiento                           |
| -------------------------- | ------------------------------------- |
| `INVALID_CURRENT_PASSWORD` | Error inline en campo actual          |
| `WEAK_PASSWORD`            | Error inline en campo nueva           |
| `PASSWORD_REUSE`           | Error inline en campo nueva           |
| `ACCOUNT_LOCKED`           | Banner de bloqueo, deshabilita envio  |
| `UNAUTHORIZED`             | Cerrar sesion y redirigir a `/login`  |
| Red/timeout                | Mensaje general, conservar formulario |

## 7. Contrato de datos

Sin migraciones. Verificacion previa (solo lectura):

```sql
SELECT COL_LENGTH('auth.user', 'passwordUpdatedAt') AS Existe;
SELECT COL_LENGTH('auth.user', 'accessFailedCount') AS Existe;
SELECT COL_LENGTH('auth.user', 'lockoutEndAt') AS Existe;
```

Resultado esperado: tres columnas con valor distinto de `NULL` en Desarrollo,
Calidad y Produccion. Si falta alguna, detener implementacion y abrir decision.

## 8. Tareas de implementacion

### Fase 0 - Preparacion

- [x] T-01 Verificar columnas de `auth.[user]` en Desarrollo/Calidad (solo lectura).
- [x] T-02 Confirmar que el backend desplegado en Calidad incluye `passwordUpdatedAt`
      y los SP de bloqueo (`uspRegisterFailedLogin`).

### Fase 1 - Backend

- [x] T-10 Agregar `ChangePasswordSchema`.
- [x] T-11 Crear `ChangePasswordCommand`.
- [x] T-12 Agregar errores `InvalidCurrentPasswordError` y `PasswordReuseError`.
- [x] T-13 Mapear errores en `handleAuthError`.
- [x] T-14 Extender `IAuthRepository` y `AuthRepository` con `updatePassword`.
- [x] T-15 Exponer `updatePassword` en `auth.repo.ts`.
- [x] T-16 Implementar ruta `POST /auth/change-password` con revocacion y cookies.
- [x] T-17 Registrar `changePasswordCommand` en el contenedor Awilix.
- [x] T-18 Crear `scripts/test-auth-change-password-contracts.ts`.
- [x] T-19 `npm run build` y prueba de contrato en verde.

### Fase 2 - Frontend

- [x] T-20 Agregar `ChangePasswordOkSchema`.
- [x] T-21 Implementar `changePassword()` en `auth.api.ts` y exportarlo.
- [x] T-22 Crear `change-password-modal.tsx` con validaciones y estados.
- [x] T-23 Integrar boton de llave y modal en `HeaderDependencia`.
- [x] T-24 Ejecutar `logout()` al confirmar exito.
- [x] T-25 `npm run typecheck`, `npm run lint` y `npm run build` en verde.

### Fase 3 - Documentacion

- [x] T-30 Crear `docs/auth/CAMBIO_CONTRASENA_ENTIDAD.md`.
- [x] T-31 Crear ADR `ADR-0001-cambio-contrasena-entidad.md`.
- [x] T-32 Actualizar este documento con estado, commits y evidencia.

### Fase 4 - Validacion en Calidad

- [ ] T-40 Desplegar backend en Calidad con respaldo y artefacto identificado.
- [ ] T-41 Cambio con clave actual incorrecta -> 400 + contador incrementado.
- [ ] T-42 Nueva igual a la actual -> 400 `PASSWORD_REUSE`.
- [ ] T-43 Nueva menor a 8 -> 400 `WEAK_PASSWORD`.
- [ ] T-44 Cambio exitoso -> 200 y sesion cerrada.
- [ ] T-45 Login con clave anterior -> falla; con nueva -> funciona.
- [ ] T-46 Evidencia sin secretos en logs ni documentacion.

### Fase 5 - Produccion (bloqueada)

- [ ] T-50 Autorizacion explicita del responsable.
- [ ] T-51 Respaldo productivo con SHA-256.
- [ ] T-52 Preview y despliegue con destino Firebird seleccionado (no aplica
      Firebird para este cambio, pero el despliegue general lo exige).
- [ ] T-53 Repetir matriz T-41..T-46 en Produccion.

## 9. Matriz de trazabilidad

| Requisito | Tareas                       | Archivos principales                                       | Evidencia                           |
| --------- | ---------------------------- | ---------------------------------------------------------- | ----------------------------------- |
| REQ-01    | T-22, T-23                   | `change-password-modal.tsx`, `HeaderDependencia.tsx`       | Captura desktop/mobile              |
| REQ-02    | T-22                         | `change-password-modal.tsx`                                | Prueba manual de validaciones       |
| REQ-03    | T-10, T-16, T-21             | `auth.schemas.ts`, `auth.routes.ts`, `auth.api.ts`         | Contrato 200/400/401                |
| REQ-04    | T-11, T-12, T-13             | `ChangePasswordCommand.ts`, `errors.ts`, `errorHandler.ts` | T-41 y contador en BD               |
| REQ-05    | T-11, T-14, T-15             | `ChangePasswordCommand.ts`, `AuthRepository.ts`            | Hash cambiado y `passwordUpdatedAt` |
| REQ-06    | T-16, T-24                   | `auth.routes.ts`, `auth-context`                           | Refresh revocado y re-login         |
| REQ-07    | T-22, T-23                   | `change-password-modal.tsx`                                | Capturas de estados                 |
| REQ-08    | T-11, T-18                   | Backend completo                                           | Revision de logs y contrato         |
| REQ-09    | T-30, T-31, T-32, T-40..T-53 | Docs y despliegue                                          | Enlaces y commits                   |

## 10. Plan de pruebas

### Contrato backend (automatico)

`npm run test:auth:change-password:contracts` debe validar con repositorio falso:

1. clave actual incorrecta -> `INVALID_CURRENT_PASSWORD` y llamada a fallo;
2. nueva igual -> `PASSWORD_REUSE`;
3. nueva corta -> `WEAK_PASSWORD`;
4. exito -> `updatePassword` recibe hash Argon2id y no la clave plana;
5. ningun log incluye `password`, `hash` ni el cuerpo.

### E2E manual en Calidad

Usar `Responsable_AMOVEA` o `Captura_AMOVEA` (cuentas temporales) y registrar
solo resultado, no contrasenas:

1. abrir header -> icono llave -> modal;
2. clave actual incorrecta -> mensaje inline, sin logout;
3. nueva igual -> mensaje de reutilizacion;
4. nueva valida -> exito + boton de re-login;
5. login con clave anterior -> falla;
6. login con clave nueva -> funciona;
7. restaurar la clave temporal mediante el script de usuarios si aplica.

### Regresion

- Login normal, logout, refresh y `/me` siguen funcionando.
- El interceptor de refresh no se activa con 400/423.
- Cambiar contrasena no afecta Firebird, catalogos ni datos de negocio.

## 11. Riesgos y mitigaciones

| Riesgo                                                            | Impacto | Mitigacion                                            |
| ----------------------------------------------------------------- | ------- | ----------------------------------------------------- |
| Usar 401 para clave incorrecta y cerrar sesion por el interceptor | Alto    | Errores de negocio en 400                             |
| Bloqueo por errores tipograficos                                  | Medio   | Mensajes claros y limite 5/15 ya existente            |
| Enumeracion de usuarios                                           | Medio   | Mensaje generico y sin distinguir usuario inexistente |
| DoS por Argon2 con claves enormes                                 | Medio   | Maximo 128                                            |
| Perdida de acceso de cuentas temporales                           | Bajo    | Archivo local de claves y script idempotente          |
| Cookies no limpiadas segun entorno                                | Medio   | Reutilizar opciones de `logout` y probar Calidad      |
| Diferencias de contrato front/back                                | Medio   | Schemas Zod + contrato documentado                    |

## 12. Supuestos y preguntas abiertas

- El backend desplegado en Calidad se actualizara con el cambio; no hay
  despliegue parcial solo de frontend.
- No se implementa recuperacion por correo en esta iteracion.
- El portal Admin no usa este flujo (solo Entidad).
- Si el negocio exige complejidad adicional, se cambia solo la politica en
  backend y el texto de ayuda del front.

## 13. Registro de avance

| Fecha      | Estado                  | Evidencia                                       | Autor  |
| ---------- | ----------------------- | ----------------------------------------------- | ------ |
| 2026-10-26 | Especificacion aprobada | Decisiones de UX, sesion y politica registradas | Equipo |
| 2026-10-26 | Implementacion iniciada | Backend, frontend, contrato y ADR agregados    | Equipo |
| 2026-10-27 | Preflight Calidad OK    | Columnas y SP de auth verificados (solo lectura) | Equipo |
| 2026-10-27 | Build y contratos OK   | Backend build, contrato de auth y build Entidad | Equipo |

## 14. Definicion de terminado

- [ ] REQ-01 a REQ-09 con criterios marcados.
- [ ] Backend y frontend compilando sin errores.
- [ ] Prueba de contrato y matriz E2E en Calidad aprobadas.
- [ ] Documento y ADR versionados.
- [ ] Sin contrasenas, hashes ni secretos en repositorio, logs o evidencias.
- [ ] Produccion pendiente de autorizacion explicita.


