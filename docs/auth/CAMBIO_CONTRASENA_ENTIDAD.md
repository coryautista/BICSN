# Contrato: cambio de contraseña desde Front Entidad

## Resumen

| Campo | Valor |
| --- | --- |
| Endpoint | `POST /v1/auth/change-password` |
| Autenticación | `Authorization: Bearer <accessToken>` |
| Portal | Entidad |
| Base de datos | SQL Server `SII-ISSSSPEA` (Calidad) |
| Migración | No requiere |
| Estado | Implementado, pendiente E2E en Calidad |

El endpoint cambia únicamente la contraseña del usuario autenticado. El usuario
objetivo siempre se toma de `req.user.sub`; no se acepta `userId` ni otro
identificador en el cuerpo.

## Solicitud

```http
POST /v1/auth/change-password
Content-Type: application/json
Authorization: Bearer <accessToken>
```

```json
{
  "currentPassword": "clave actual",
  "newPassword": "clave nueva"
}
```

Reglas:

- `currentPassword`: 1–128 caracteres.
- `newPassword`: 8–128 caracteres.
- `newPassword` debe ser distinta a `currentPassword`.
- No se aceptan campos adicionales.
- Las contraseñas nunca se registran en logs.

## Respuesta exitosa

```http
HTTP/1.1 200 OK
```

```json
{
  "ok": true,
  "data": {
    "changed": true,
    "sessionsRevoked": true
  }
}
```

Al finalizar se revocan todos los refresh tokens, se denylista el `jti` del
token actual y se limpian las cookies `refresh_token` y `access_token`.

## Errores

| HTTP | Código | Significado |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Cuerpo inválido, campos extra o contraseña fuera de rango |
| 400 | `INVALID_CURRENT_PASSWORD` | La contraseña actual no coincide; incrementa el contador de fallos |
| 400 | `WEAK_PASSWORD` | La nueva contraseña no cumple la longitud mínima |
| 400 | `PASSWORD_REUSE` | La nueva contraseña es igual a la actual |
| 401 | `UNAUTHORIZED` | Token ausente, expirado o revocado |
| 423 | `ACCOUNT_LOCKED` | Cuenta bloqueada temporalmente por intentos fallidos |
| 500 | `AUTH_SYSTEM_ERROR` | Error interno al actualizar la contraseña |

Formato:

```json
{
  "ok": false,
  "error": {
    "code": "INVALID_CURRENT_PASSWORD",
    "message": "La contraseña actual no es correcta."
  }
}
```

Los errores de negocio usan `400`/`423`, no `401`, para evitar que el
interceptor de refresh del frontend cierre la sesión por error.

## Flujo de seguridad

1. Buscar el usuario por `req.user.sub`.
2. Rechazar si la cuenta está bloqueada y el bloqueo sigue vigente.
3. Verificar la contraseña actual.
4. Registrar intento fallido si la contraseña actual es incorrecta.
5. Rechazar reutilización de la contraseña actual.
6. Generar hash Argon2id.
7. Actualizar `passwordHash`, `passwordAlgo`, `passwordUpdatedAt` y limpiar
   `accessFailedCount`, `isLockedOut`, `lockoutEndAt`.
8. Revocar sesiones y denylistar el token actual.

## Verificación previa (Calidad)

Comprobado el 2026-10-27, solo lectura:

```text
passwordUpdatedAt: OK
accessFailedCount: OK
lockoutEndAt: OK
auth.uspRegisterFailedLogin: OK
auth.uspRevokeAllRefreshTokensForUser: OK
```

## Operación

- No cambiar la matriz de bases ni los scripts de despliegue.
- No desplegar a Producción sin autorización explícita.
- No registrar contraseñas, hashes ni cuerpos de solicitud.
