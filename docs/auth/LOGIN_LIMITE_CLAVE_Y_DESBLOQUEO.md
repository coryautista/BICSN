# Login: limite de longitud de la clave y desbloqueo de cuenta — 2026-11-23

## Sintoma

`Responsable_UNITI` no podia iniciar sesion con la clave asignada
(`Uniti!d1Y-zZeyJqhD6ntZ9a`, 24 caracteres). El campo del login cortaba la clave.

## Causa

Los formularios de login del Administrador y de Entidad tenian `maxLength={20}` en el campo
de clave y `maxLength={18}` en el usuario. La clave de 24 caracteres se truncaba y el backend
recibia una clave incompleta. El backend no limita la longitud: `/auth/login` solo exige
`minLength: 1`.

Adicionalmente la cuenta estaba bloqueada por 5 intentos fallidos (`isLockedOut = true`,
`lockoutEndAt` vigente), lo que impedia el acceso incluso con la clave correcta porque
`LoginCommand` valida el bloqueo antes de verificar el hash.

## Cambios

- `src/features/auth/components/login-form.tsx` (Administrador y Entidad):
  clave `maxLength={128}`, usuario `maxLength={64}`.

## Desbloqueo (solo Calidad)

```sql
UPDATE auth.[user]
   SET isLockedOut = 0, accessFailedCount = 0, lockoutEndAt = NULL
 WHERE username = 'Responsable_UNITI';
```

Respaldo previo: `auth.BAK_Responsable_UNITI_unlock_20261123` (id, username, isLockedOut,
accessFailedCount, lockoutEndAt).

## Evidencia

- `POST /v1/auth/login` con `Responsable_UNITI` y la clave completa -> **HTTP 200**,
  `ok: true`, token emitido (456 caracteres).
- Fronts desplegados en Calidad; los bundles contienen `maxLength:128` en el chunk del login.
- `/login` del Administrador y `/` de Entidad responden 200 despues del despliegue.

## Notas

- La clave restablecida existe solo en Calidad; Produccion conserva la original.
- Si se restablece una clave con caracteres especiales, recordar que `!` puede ser
  interpretado por la shell del usuario al copiarla; conviene pegarla con el boton de mostrar
  clave para verificar.