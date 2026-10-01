# Usuario habilitado para modo contingencia

## Alcance

El endpoint autenticado `GET /me` expone el campo `username` junto con `sub` y `roles`.
El dato se obtiene del usuario vigente en la base de datos durante la validacion del token; no se
agrega al JWT ni modifica cookies, expiracion o renovacion de sesiones.

El frontend de entidad usa este identificador para mostrar el modo contingencia exclusivamente al
usuario cuyo nombre normalizado es `manuel` y que tiene el rol `JefeDepartamento`. La regla aplica
sin restriccion de organica.

## Contrato

```json
{
  "ok": true,
  "data": {
    "sub": "uuid",
    "username": "manuel",
    "roles": ["JefeDepartamento"]
  }
}
```

## Consideraciones de seguridad

- El cambio es aditivo y no expone credenciales ni secretos.
- La omision de validaciones se controla tambien al calcular el estado habilitado, no solo al
  ocultar el control visual.
- Las validaciones y autorizaciones del backend permanecen activas.
