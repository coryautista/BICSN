# Historial de movimientos: fecha de aplicacion y retiro de "Ver detalle" — 2026-11-18

## 1. Fecha correcta en el historial (solo reporte del Administrador)

### Sintoma

En `Reportes → Historial de movimientos` (Admin) los movimientos **BA (baja)** y
**CS (cambio de sueldo)** mostraban `12/03/2025` y `09/04/2025` dentro de la QNA 2126
(01–15 nov 2026). La fecha venia de `ORG_PERSONAL.FECHA_MOV_ALT` (dato legacy), que para
esos movimientos guarda la fecha real capturada en el sistema anterior.

### Causa

El historial lo sirve `GetHistorialMovimientosQuincenaFirebirdQuery`, compartido por dos
endpoints:

| Endpoint | Front |
|---|---|
| `/afiliado/historial-movimientos-quincena-firebird` | Entidad |
| `/reportes/afiliacion/historial-movimientos` | Administrador |

Como el metodo se comparte, **no se modifico**. Se creo:

`src/modules/reportes/afiliacionReportes/application/queries/GetHistorialMovimientosQuincenaConFechaAplicacionQuery.ts`

- Compone la query existente y agrega por fila `fechaAplicacion` y `fechaMostrada`.
- `fechaAplicacion`: `afec.BitacoraAfectacionOrg` (`Accion='APLICAR'`,
  `Resultado IN ('OK','TERMINADO')`, org0/org1/anio/quincena, la mas reciente -> `CreatedAt`).
  Para 04/24 Q21-2026 = **2026-11-10 18:56:43**.
- `fechaMostrada`: conserva `fechaMovAlt` si cae dentro de la quincena (1–15 o 16–fin de
  mes); si esta fuera, usa `fechaAplicacion`; si no hay ninguna, deja la fecha legada.
- Registrada en el contenedor y usada **solo** por el endpoint del Administrador.

### Front Admin

- `afiliacion-reportes.schema.ts`: se aceptan `fechaAplicacion` y `fechaMostrada`.
- `HistorialMovimientosReport.tsx` (tabla y PDF): usa
  `fechaMostrada ?? orgPersonal.fechaMovAlt`.

Resultado esperado en QNA 2126: AL conserva `10/11/2026`; BA y CS muestran `10/11/2026`.

Prueba: `npm run test:historial:fecha-aplicacion` -> `HISTORIAL_FECHA_APLICACION_OK`
(rangos par/impar, febrero bisiesto, limites 15/16, fallback sin fecha de aplicacion).

## 2. Retiro de "Ver detalle" (solo Admin)

En `AportacionesProcesoReport.tsx` (Reportes -> Aportaciones y Retenciones) se elimino:

- la columna y el boton "Ver detalle";
- el modal de detalle;
- el PDF de detalle (`exportarDetalle`) y el estado asociado;
- constantes/helpers que quedaron sin uso.

Motivo: ese desglose ya se consulta en `Estado de Cuenta de Fondos` (antes Revision por
Afiliado).

**La Entidad no se modifico** (ni su historial ni sus botones de detalle).

## Evidencia

- Backend: `npx tsc --noEmit` sin errores; prueba unitaria en verde.
- Admin: `typecheck` y `eslint` sin errores ni warnings en los archivos tocados.

## Despliegue

| Componente | Ambiente | Estado |
|---|---|---|
| Backend BICSN | Calidad | pendiente de desplegar |
| Admin front | Calidad | pendiente de desplegar |

Produccion: pendiente de autorizacion.