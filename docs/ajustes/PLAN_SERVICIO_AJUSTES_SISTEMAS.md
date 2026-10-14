# Plan del servicio de ajustes para el area de Sistemas

## Objetivo

Construir un servicio controlado para corregir incidencias operativas que ya
afectaron SQL Server y, cuando corresponda, Firebird. La primera operacion sera
la reversion de una baja permanente aplicada por error.

El servicio sera consumido por una aplicacion de escritorio desarrollada en
Python y ubicada en `python/`. Solo el area de Sistemas podra utilizarla.

## Limites de la solucion

- Python sera la interfaz de escritorio.
- BICSN conservara las reglas, transacciones y acceso a las bases de datos.
- Python nunca recibira credenciales de SQL Server o Firebird.
- Python no enviara SQL ni nombres arbitrarios de procedimientos almacenados.
- Los usuarios operativos de Determina no tendran acceso al modulo.
- Cada ajuste tendra preview, confirmacion, idempotencia y auditoria inmutable.

## Caso inicial

Produccion, organica `04/24/01/01`:

| Dato | Valor |
|---|---|
| Referencia | Caso interno BA-1926-04-24-001 |
| Periodo | `1926` |
| Movimiento | Baja permanente |
| Motivo capturado | Renuncia |
| Estado actual | Aplicado, `numValidacion=7` |
| Dependencias conocidas | Nomina sintetica, bitacora y REVISA concepto 4 |

La baja no debe existir en QNA 1926. Aun no existe proceso ni snapshot oficial
para Q19, por lo que se puede realizar una reversion individual sin revertir
toda la quincena.

Los datos personales, RFC e INTERNO se resolveran durante el preview y quedaran
en la auditoria protegida. No deben copiarse a documentacion versionada, logs de
aplicacion ni mensajes de error.

## Arquitectura

```text
Usuario autorizado de Sistemas
        |
        v
Aplicacion Python de escritorio
        |
        | HTTPS + JWT de servicio + identidad humana
        v
API BICSN
        |
        +-- SQL Server
        |
        +-- SP Firebird autorizado
```

## Seguridad

- Rol exclusivo `ajustes_sistemas`.
- JWT de servicio para identificar la instalacion Python.
- Identidad humana obligatoria en cada operacion.
- Autorizacion validada por el backend en cada endpoint; ocultar opciones en la
  interfaz no sustituye el control de acceso.
- Lista permitida de redes o equipos de Sistemas.
- Motivo, ticket e idempotency key obligatorios.
- Confirmacion explicita del ambiente y la base SQL.
- Segundo paso de confirmacion para ejecutar una escritura.
- Auditoria append-only con JSON previo, JSON posterior y SHA-256.
- Sin secretos de base de datos en el cliente Python.
- Sin endpoints registrados en el frontend operativo normal.
- Credenciales de instalacion con emision individual, expiracion, rotacion,
  revocacion y respuesta documentada ante compromiso del equipo.
- La identidad de instalacion y la sesion humana son independientes y ambas
  deben estar vigentes para autorizar una escritura.

## Modelo de auditoria

Crear el esquema `ajustes` y las tablas:

### `ajustes.Operacion`

- `OperacionId` y `OperacionUuid`.
- `IdempotencyKey` unica.
- tipo, ambiente y base SQL.
- destino Firebird esperado.
- IDs de afiliado, organica y movimiento.
- INTERNO, RFC, periodo y organica completa.
- motivo, ticket y actor.
- evidencia previa y posterior en JSON.
- hash SHA-256 de la evidencia.
- nombre y version del SP Firebird permitido.
- resultado y referencia de ejecucion Firebird.
- fechas de creacion y terminacion.

### `ajustes.OperacionEvento`

Registrar cada transicion, actor, fecha, motivo y evidencia. Las tablas de
auditoria tendran un trigger que rechace `UPDATE` y `DELETE`.

El estado actual se derivara del ultimo evento valido. `ajustes.Operacion` no se
actualizara para guardar estado mutable; conservara la cabecera y evidencia
originales. Los resultados posteriores se agregaran como eventos inmutables.

Estados permitidos:

```text
PREVISUALIZADA
SQL_REVERTIDO_FIREBIRD_PENDIENTE
EJECUTANDO_FIREBIRD
FIREBIRD_CONFIRMADO
REVISA_RECONCILIADA
COMPLETADA
FALLIDA
CANCELADA
```

## Contrato HTTP

```http
GET  /v1/sistemas/ajustes/bajas?movimientoId={id}
GET  /v1/sistemas/ajustes/bajas?afiliadoId={id}
GET  /v1/sistemas/ajustes/bajas?interno={interno}
GET  /v1/sistemas/ajustes/bajas?rfc={rfc}
POST /v1/sistemas/ajustes/bajas/{movimientoId}/preview
POST /v1/sistemas/ajustes/bajas/{movimientoId}/revertir-sql
GET  /v1/sistemas/ajustes/operaciones/{uuid}
GET  /v1/sistemas/ajustes/operaciones
POST /v1/sistemas/ajustes/operaciones/{uuid}/ejecutar-firebird
POST /v1/sistemas/ajustes/operaciones/{uuid}/reconciliar-revisa
```

Las respuestas incluiran siempre UUID, estado, eventos, hash de evidencia y
acciones disponibles. Nunca incluiran contrasenas, cadenas de conexion o SQL.

Todos los endpoints requeriran `Authorization: Bearer`, `X-Idempotency-Key` en
escrituras y una version de contrato. La ejecucion SQL recibira el hash de
preview como precondicion, el ambiente, la confirmacion de base y el ticket.
OpenAPI definira cuerpos, respuestas, codigos `400/401/403/404/409/422/500` y
errores funcionales tipados antes de generar el cliente Python.

## Reversion SQL del caso inicial

La ejecucion usara una transaccion `SERIALIZABLE` y `sp_getapplock`.

1. Resolver los IDs desde el caso y revalidar que conservan el estado del
   preview.
2. Crear el expediente de ajuste y guardar la imagen previa.
3. Cambiar el afiliado de `Aplicado (7)` a `Cancelado (6)`.
4. Registrar la transicion en `afi.AfiliadoStatusHistory`.
5. Cambiar `afiliadosComplete` de `1` a `0`.
6. Cambiar el movimiento de `A` a `C` sin eliminarlo.
7. Definir `C` como `Cancelado por ajuste operativo` en código y
   documentacion.
8. Guardar el detalle de nomina objetivo en la evidencia.
9. Eliminar solo el detalle sintetico validado por el preview.
10. Eliminar su carga solo si queda vacia y sin dependencias.
11. Ajustar los contadores de la bitacora validada conservando el total.
12. Registrar el UUID del ajuste en las observaciones operativas.
13. Marcar `SQL_REVERTIDO_FIREBIRD_PENDIENTE`.
14. Validar cantidades exactas de filas antes del commit.

No se modificara Firebird ni REVISA concepto 4 en esta fase.

El bloqueo de QNA y la auditoria deben estar desplegados y verificados antes de
ejecutar esta reversion SQL. El endpoint y sus pruebas pueden desarrollarse
antes de recibir el SP, pero la escritura en Produccion queda prohibida hasta
que el contrato Firebird, permisos, idempotencia, consulta de verificacion,
procedimiento de contingencia y prueba integral en Calidad esten aprobados.

## Bloqueo de QNA

Mientras exista un ajuste Firebird pendiente para `04/24/01/01`, periodo
`1926`, BICSN debe impedir:

- generar o promover el snapshot oficial;
- aplicar QNA;
- volver a cerrar movimientos;
- recalcular automaticamente conceptos asociados a movimientos.

El error funcional sera:

```text
AJUSTE_OPERATIVO_FIREBIRD_PENDIENTE
```

## Integracion futura del SP Firebird

El backend integrara el SP cuando el DBA entregue formalmente:

- nombre y version;
- parametros y tipos;
- codigos de exito y error;
- reglas de idempotencia;
- permisos requeridos;
- consulta de verificacion posterior.

El procedimiento permitido se configurara en BICSN. La aplicacion Python no
podra elegir ni enviar un nombre de SP.

En Produccion, cada preview y ejecucion Firebird exigira seleccionar y confirmar
explicitamente el destino `AFILIADOS` (`10.20.1.8:3050:Afiliados`). El servicio
de ajustes no tendra un destino productivo predeterminado y rechazara
`QNA1326` para este expediente.

El backend ejecutara la reversion con el INTERNO, organica, periodo, tipo y
fecha registrados en el expediente. Una segunda solicitud con la misma
idempotency key no podra revertir dos veces el movimiento.

## Reconciliacion REVISA

Despues de verificar la reversion en Firebird:

1. Recalcular solo el concepto 4 de `1926` desde la fuente oficial de bajas.
2. Resolver y bloquear la fila vigente de concepto 4.
3. Copiar su valor actual a `conciliacion.RevisionHistorico`.
4. Actualizar la misma fila con el nuevo agregado.
5. Registrar `TipoOperacion='REVERSION_BAJA'`.
6. Mantener sin cambios los conceptos 1, 3 y 5.
7. Marcar `REVISA_RECONCILIADA` y despues `COMPLETADA`.
8. Retirar el bloqueo de QNA 1926.

## Fases de entrega

### Fase 1: endpoints BICSN

- Migraciones y auditoria inmutable.
- Modulo `ajustesOperativos` con CQRS y Awilix.
- Rol `ajustes_sistemas`.
- Preview read-only.
- Reversion SQL transaccional.
- Consulta de operaciones y eventos.
- Bloqueos de QNA por ajuste pendiente.
- OpenAPI y pruebas automatizadas.
- Prueba integral en Calidad.
- Despliegue y verificacion del bloqueo QNA antes de cualquier reversion SQL.
- Ejecutar `npm run verify:database:environments` antes de migraciones, pruebas
  cruzadas y operaciones de recuperacion.
- Dejar la ejecucion productiva deshabilitada por feature flag hasta completar
  la Fase 3.

No iniciar la aplicacion Python hasta estabilizar y versionar este contrato.

### Fase 2: aplicacion Python

- Crear el proyecto dentro de `python/`.
- Generar o implementar el cliente desde OpenAPI.
- Autenticacion del equipo y del usuario de Sistemas.
- Busqueda, preview, confirmacion y seguimiento.
- Manejo visible de errores e idempotencia.
- Empaquetado de escritorio y actualizacion controlada.
- Consumir en esta fase busqueda, preview, consulta y seguimiento. La accion de
  escritura permanecera deshabilitada mientras el backend no habilite la
  feature flag productiva.

### Fase 3: SP Firebird

- Integrar el contrato entregado por el DBA.
- Probar idempotencia, timeout y reintentos en Calidad.
- Habilitar ejecucion Firebird en Python solo cuando el backend este aprobado.
- Reconciliar REVISA y cerrar expedientes.
- Habilitar la reversion SQL productiva solo despues del ensayo integral del
  flujo SQL, Firebird, REVISA y contingencia en Calidad.

### Fase 4: crecimiento

- Incorporar nuevos tipos de ajuste mediante comandos separados.
- Mantener un catalogo cerrado de operaciones permitidas.
- Agregar panel de metricas, exportacion de evidencia y alertas.
- Nunca convertir el modulo en un ejecutor generico de SQL o procedimientos.

## Criterios de aceptacion

- Solo Sistemas puede autenticarse y operar.
- Preview no escribe datos.
- La ejecucion requiere el hash vigente del preview.
- Reintentos no duplican operaciones.
- Cada cambio tiene evidencia anterior y posterior.
- QNA queda bloqueada durante una inconsistencia SQL/Firebird.
- Python no contiene credenciales de base de datos.
- El SP Firebird esta en una lista cerrada del backend.
- REVISA se reconcilia antes de cerrar el expediente.
- HTTPS esta habilitado y validado antes de autorizar uso productivo desde
  Python.

## Datos pendientes antes de Produccion

- Ticket institucional del caso inicial.
- Respaldo actualizado de SQL Server Produccion.
- Usuarios y equipos autorizados de Sistemas.
- Contrato del SP Firebird.
- Ventana coordinada de ejecucion y reversion.

## Estado de implementacion (Fase 1)

Implementado en el backend:

- Esquema `ajustes` con `ajustes.Operacion` (cabecera inmutable) y
  `ajustes.OperacionEvento` (append-only) y triggers de inmutabilidad.
- Vista `ajustes.vOperacionEstado` que deriva el estado actual del ultimo evento.
- Modulo `src/modules/ajustesOperativos` con CQRS y registro en Awilix.
- Rutas bajo `/v1/sistemas/ajustes` protegidas por `requireAuth` y rol
  `ajustes_sistemas`:
  - `GET /ajustes/bajas` (busqueda con datos personales enmascarados);
  - `POST /ajustes/bajas/:movimientoId/preview`;
  - `POST /ajustes/bajas/:movimientoId/revertir-sql`;
  - `GET /ajustes/operaciones/:uuid`.
- Guarda `AJUSTE_OPERATIVO_FIREBIRD_PENDIENTE` insertada en la promocion de
  snapshot y el inicio de aplicacion QNA (`LiquidacionQnaRepository`) y en la
  generacion de linea de captura. Tolerante a esquema `ajustes` ausente para no
  romper QNA antes de migrar.
- La ejecucion de escritura esta deshabilitada por defecto mediante
  `AJUSTES_OPERATIVOS_EXECUTE_ENABLED=true` (pendiente de la Fase 3).

Migraciones y comandos:

```powershell
npm run migrate:ajustes:operativo:calidad
npm run apply:ajustes:operativo:calidad
npm run migrate:ajustes:operativo:produccion
npm run apply:ajustes:operativo:produccion
npm run seed:rol:ajustes:sistemas
npm run create:usuario:ajustes
npm run test:ajustes:operativos
```

Estado de la base por ambiente:

| Ambiente | Esquema `ajustes` | Triggers | Rol `ajustes_sistemas` | Usuario `omg` |
|---|---|---|---|---|
| Desarrollo | Aplicado | Aplicados | Creado | Creado |
| Calidad | Aplicado | Aplicados | Creado | Creado |
| Produccion | Aplicado | Aplicados | Creado | Creado |

El usuario `omg` (organica `04/24/01/01`, rol `ajustes_sistemas`) se creo en
Desarrollo, Calidad y Produccion para pruebas del modulo. La contrasena es debil
y debe rotarse antes de cualquier uso sostenido.

Pendiente de fases siguientes:

- Asignar el rol `ajustes_sistemas` a los usuarios reales de Sistemas en
  `auth.userRole` por ambiente y retirar el usuario temporal de Produccion.
- Ejecucion del SP Firebird (Fase 3) y reconciliacion de REVISA.
- Integracion del cliente Python (Fase 2).
- Prueba integral del caso inicial en Calidad y luego Produccion con respaldo y
  ticket.
- Confirmacion explicita de destino Firebird `AFILIADOS` para la fase del SP.
