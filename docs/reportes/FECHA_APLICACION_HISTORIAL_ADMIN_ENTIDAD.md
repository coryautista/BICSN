# Fecha de aplicación en historial de movimientos

## Alcance y contrato

En los historiales de Administrador y Entidad, la columna Fecha muestra la fecha de aplicación de la quincena por orgánica, obtenida del registro más reciente `APLICAR` exitoso de `afec.BitacoraAfectacionOrg`. Es una fecha de aplicación por orgánica y período, no una marca individual por movimiento. Si no existe evidencia de aplicación se muestra `—`, sin recurrir a la fecha legacy ni a la fecha de captura.

La consulta Firebird compartida conserva sus datos y filtro AL/BA/CS. La consulta compuesta agrega `fechaAplicacion` y `fechaMostrada` a los resultados de ambas rutas. Esta modificación no crea históricos ni movimientos y no garantiza que existan filas para períodos ya aplicados.

## Criterios de aceptación

- Ambas tablas y el PDF del Administrador usan `fechaMostrada`; null o ausente se presenta como `—`.
- Se conserva la autorización y el alcance orgánico existente de cada ruta.
- Pruebas reproducibles verifican aplicación registrada, ausencia de aplicación y ausencia de fallback legacy; typecheck de los tres proyectos.
- La bitácora registra evidencias reales de pruebas y despliegue, y las limitaciones pendientes.

## Bitácora

- `npx tsc --noEmit`, `npm run test:historial:fecha-aplicacion` y `npm run test:historial:tipos`: correctos en backend.
- `npm run typecheck`: correcto en ambos frontends.
- Pendiente validar mediante HTTP y visualmente en Calidad; una bitácora de aplicación por orgánica no prueba individualmente la aplicación de cada movimiento.
- Desplegados backend y ambos portales en Calidad. Comprobaciones posteriores: `/health` del backend, `/login` de Administrador y `/` de Entidad devolvieron HTTP 200. La transferencia automática de Entidad falló por autenticación SSH y el despliegue se completó mediante el script de Calidad con autenticación.
