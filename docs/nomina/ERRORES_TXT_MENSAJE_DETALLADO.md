# Especificacion: mensaje detallado en errores de carga TXT (2026-11-16)

## Problema

En `front Entidad`, cuando la carga del TXT fallaba en Firebird, la pantalla mostraba solo:

```
NOMINA_FIREBIRD_NO_APLICADA
```

sin la causa real (por ejemplo `Línea 161: PERSONAL + ORG_PERSONAL no proporciona INTERNO
y PLAZAORIGEN válidos`), aunque el detalle sí quedaba guardado en
`dbo.NominaAplicacionQnalSincronizacion` (`ErrorCodigo`, `ErrorNormalizado`).

## Causa

`CargarNominaAplicacionQnalTxtCommand` recibia del servicio de sincronizacion
`{ outcome, error }`, registraba el error en SQL y luego lanzaba:

```ts
throw new NominaTxtSyncError('NOMINA_FIREBIRD_NO_APLICADA', 503);
```

`NominaTxtSyncError` usa `message = code` por defecto, por lo que la API respondia 503 con el
codigo como mensaje. El front (`aplicacion-qnal-txt.api.ts`) no era el problema: ya extrae
`error.message`.

## Contrato

- `error.code` y el status HTTP **no cambian** (`NOMINA_FIREBIRD_NO_APLICADA` = 503,
  `NOMINA_FIREBIRD_RESULTADO_INCIERTO` = 500).
- `error.message` incluye la causa original y su codigo cuando existe:
  `La carga no se aplicó en Firebird: <mensaje original> (<CODIGO_ORIGINAL>)`.
- Si no hay causa disponible, el mensaje conserva el comportamiento anterior (= codigo).

## Cambios

- `CargarNominaAplicacionQnalTxtCommand`: compone `mensaje` a partir de `execution.error`
  (mensaje + codigo) y lo pasa a `NominaTxtSyncError`.
- `scripts/test-nomina-upload-sync-command.ts`: pruebas unitarias de los 4 escenarios.

## Pruebas unitarias (sin base de datos)

`npm run test:nomina:upload-sync`:

1. COMMIT_CONFIRMADO -> flujo normal (`preparar`, `claim`, `finalizar`).
2. ROLLBACK_CONFIRMADO sin detalle -> mensaje = codigo (compatibilidad).
3. ROLLBACK_CONFIRMADO con error -> mensaje incluye `Línea 161...` y
   `NOMINA_FIREBIRD_PERSONAL_INCOMPLETO`, status 503.
4. RESULTADO_INCIERTO con error -> status 500 con el mismo detalle.

Resultado: `NOMINA_UPLOAD_SYNC_COMMAND_OK`.

## Evidencia de despliegue

- build backend: OK.
- Prueba unitaria: OK.
- Deploy Calidad: `BICSN-calidad-20261116T212131Z.tar.gz`; verificado en el contenedor: `1` ocurrencia de “No se pudo aplicar la carga” y `3` de “catálogo de personal”.