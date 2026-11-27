# Seguimiento operativo REVISA: movimientos y QNA

## Objetivo

Conservar el contexto operativo de REVISA para los conceptos 1, 3, 4 y 5: se generan exclusivamente al finalizar la aplicación de movimientos y el worker posterior a QNA los conserva sin cambios.

La implementación local es la fuente de verdad para el estado de este documento. `IMPLEMENTADO_LOCAL` significa que el código y las pruebas aisladas existen en el repositorio; no implica despliegue, migración aplicada ni prueba contra SQL Server o Firebird reales.

## Decisiones vigentes

- La aplicación de movimientos y la aplicación QNA son procesos separados.
- La generación ocurre cuando la aplicación de movimientos queda finalizada, incluso si la QNA no tenía movimientos elegibles.
- Esa generación calcula únicamente los conceptos 1, 3, 4 y 5.
- Esa generación no crea ni reclama una fila en `conciliacion.RevisionTarea`.
- La aplicación QNA no aplica movimientos de afiliados.
- Después de QNA, el worker persistente completa el reporte automático sin calcular ni guardar 1, 3, 4 y 5.
- La generación de movimientos usa la persistencia vigente de `conciliacion.Revision` y `conciliacion.RevisionHistorico`.
- La primera captura parcial no representa un reporte REVISA completo.
- El frontend Entidad ejecuta esta primera generación de forma silenciosa al aplicar o finalizar movimientos; no muestra conceptos ni resultados REVISA.
- El reporte REVISA se consulta y presenta únicamente en el frontend Administrador.
- El frontend Entidad no registra ruta, widget, servicio ni contratos visuales REVISA; la antigua ruta directa `/dependencia/revision` fue retirada por no tener navegación ni consumidores activos.

## No alcance

- Cambiar fuentes, filtros o fórmulas de los conceptos.
- Incorporar `AP_S_MINIMOS`.
- Activar los conceptos 15 y 16 o incluir `LPF`.
- Aplicar movimientos durante la aplicación QNA.
- Crear una tarea REVISA durante la primera generación.
- Reprocesar períodos históricos.
- Definir o implementar la exportación oficial del reporte.
- Corregir automáticamente diferencias históricas, incluida la diferencia `FAT` de `0.04`.

## Flujos separados

### Finalización de movimientos

```text
POST /v1/afiliado/aplicar-bdisssspea-lote
-> resolver QNA y orgánica completa desde BitacoraAfectacionOrg
-> aplicar los movimientos elegibles
-> finalizar la aplicación de movimientos
-> calcular conceptos 1, 3, 4 y 5
-> guardar INSERT, UPDATE o SIN_CAMBIOS
-> responder revisionMovimientos
```

Este flujo es síncrono respecto de la respuesta del endpoint. `GenerarRevisionMovimientosService` construye un contexto de revisión sin tarea persistente y guarda los cuatro conceptos en una sola transacción SQL Server.

Entidad conserva el mismo endpoint y la misma acción. Cuando existen aprobados muestra `APLICAR MOVIMIENTOS`; cuando no hay aprobados pendientes muestra `FINALIZAR MOVIMIENTOS`. La respuesta puede incluir `revisionMovimientos`, pero Entidad no la presenta al usuario.

### Regla de cero movimientos

Si no existen afiliados o movimientos elegibles, la bitácora de aplicación de movimientos se finaliza mediante la rama sin procesamiento. Esto incluye una lista vacía, sólo cancelados, sólo aplicados o una mezcla sin aprobados pendientes. Cuando esa finalización es efectiva, se ejecuta de todos modos la primera generación de los conceptos 1, 3, 4 y 5.

El frontend Entidad permite `FINALIZAR MOVIMIENTOS` en esos casos siempre que la bitácora aún no esté finalizada y todos los registros estén en estados permitidos. No se crea un botón, endpoint ni etapa adicional.

Los conceptos 3, 4 y 5 se persisten con los nueve fondos en `0.00` cuando su condición no devuelve registros. El concepto 1 conserva su propia regla de saldo anterior y puede fallar si falta el antecedente requerido.

### Aplicación QNA y worker

```text
aplicación QNA independiente
-> COMMIT Firebird
-> generar o reutilizar Línea de Pago
-> programar o reutilizar RevisionTarea
-> responder sin esperar REVISA
-> worker calcula los demás conceptos del reporte automático
-> worker conserva conceptos 1, 3, 4 y 5 sin cambios
-> guardar INSERT, UPDATE o SIN_CAMBIOS
```

La aplicación QNA ejecuta sus procedimientos de QNA, pero no crea, recupera ni aplica movimientos de afiliados. El worker posterior reconoce 1, 3, 4 y 5 como conceptos gestionados por movimientos y completa únicamente los demás conceptos automáticos activos.

## Conceptos 1, 3, 4 y 5

Las fuentes y fórmulas se mantienen sin cambios:

| Concepto | Nombre | Fuente o filtro |
| ---: | --- | --- |
| 1 | Saldo anterior | Concepto 12 activo del período anterior y misma orgánica completa. |
| 3 | Alta o reingreso | `AP_G_FONDOS_ALTBAJ(org0, org1, periodo)` con `CVE_MOVIMIENTO = 'AL'`. |
| 4 | Baja | `AP_G_FONDOS_ALTBAJ(org0, org1, periodo)` con `CVE_MOVIMIENTO = 'BA'`. |
| 5 | Suspensión y baja | `AP_G_FONDOS_ALTBAJ(org0, org1, periodo)` con `CVE_MOVIMIENTO = 'LB'`. |

La clave persistida usa `Organica0` a `Organica3`, período y catálogo. Existe una asimetría pendiente: `AP_G_FONDOS_ALTBAJ` recibe y filtra por orgánicas 0 y 1, mientras la fila REVISA se identifica por orgánicas 0 a 3. No se corrige ni se compensa dentro de este alcance.

## Persistencia e histórico

Para cada concepto, el guardado produce:

| Operación | Comportamiento |
| --- | --- |
| `INSERT` | Crea la fila vigente; no crea histórico. |
| `UPDATE` | Copia primero la versión vigente a `conciliacion.RevisionHistorico` y actualiza la fila. |
| `SIN_CAMBIOS` | Conserva la fila vigente; no actualiza ni crea histórico cuando coinciden importes, estatus activo, usuario y, cuando aplica, snapshot. |

Los cuatro guardados de la primera generación se ejecutan en una sola transacción SQL Server. El worker usa la misma operación transaccional para los conceptos automáticos calculados en su ejecución.

La primera generación toma el mismo `acquireQnaScopeLock` exclusivo de la aplicación QNA, usando `EntidadId`, año, quincena y orgánicas 0-3. La transacción `SERIALIZABLE` que posee el applock permanece abierta durante los cálculos Firebird y el guardado de las cuatro revisiones. Antes de calcular consulta el último estado de `QnaProcesoTransicion` del proceso más reciente del scope: permite ausencia de proceso, `OFICIAL`, `FIREBIRD_REVERTIDO`, `FIREBIRD_CONFIRMADO` y `LINEA_CONFIRMADA`; bloquea `APLICANDO_FIREBIRD`, `APLICACION_INCIERTA`, `REVISA_PROGRAMADA` y `TERMINADO` con `REVISION_MOVIMIENTOS_QNA_NO_DISPONIBLE` (HTTP 409), sin calcular ni guardar. En los dos últimos estados el worker QNA ya es autoritativo y no debe ser sobrescrito por una reparación tardía de movimientos.

## Recuperación idempotente

- Si la generación de 1/3/4/5 falla después de finalizar movimientos, el endpoint devuelve `REVISION_MOVIMIENTOS_GENERACION_ERROR`.
- Una repetición del endpoint detecta que los movimientos ya estaban finalizados y vuelve a ejecutar la generación sin reaplicar los movimientos, siempre que REVISA QNA todavía no esté programada o terminada.
- La repetición converge mediante `INSERT`, `UPDATE` o `SIN_CAMBIOS`; este último exige coincidencia de importes, estatus, usuario y snapshot cuando aplica.
- La primera generación no tiene reintentos en `RevisionTarea`; su recuperación depende de repetir explícitamente la operación de movimientos.
- El worker posterior conserva su tarea persistente, reclamación exclusiva, recuperación de posesión vencida y máximo de tres intentos.
- La programación del worker se reutiliza por orgánica completa y período; no autoriza reproceso histórico general.

## Archivos de implementación

```text
src/modules/afiliado/afiliado.routes.ts
src/modules/afiliado/application/commands/AplicarBDIsspeaLoteCommand.ts
src/modules/afiliado/domain/repositories/IAfiliadoRepository.ts
src/modules/afiliado/infrastructure/services/AfiliadoBdiSspeaLoteService.ts
src/modules/reportes/revision/application/GenerarRevisionMovimientosService.ts
src/modules/reportes/revision/application/RevisionWorker.ts
src/modules/reportes/revision/infrastructure/persistence/RevisionRepository.ts
src/di/container.ts
scripts/test-revision-movimientos.ts
scripts/test-revision-movimientos-integration-desarrollo.ts
scripts/verify-revision-movimientos-desarrollo.ts
../../front/Entidad/ISS-F-Entidad/src/widgets/dependencia/autorizacion/resumen-autorizacion.tsx
```

Archivos residuales retirados del frontend Entidad:

```text
../../front/Entidad/ISS-F-Entidad/src/app/dependencia/revision/page.tsx
../../front/Entidad/ISS-F-Entidad/src/widgets/revision/RevisionWidget.tsx
../../front/Entidad/ISS-F-Entidad/src/services/revision/revision.api.ts
../../front/Entidad/ISS-F-Entidad/src/entities/revision/revision.types.ts
```

La eliminación se limita a la presentación no navegable de Entidad. No elimina endpoints, comandos, persistencia, tareas ni worker REVISA del backend.

## Fases y checklist

| Fase | Estado real | Evidencia local o pendiente |
| --- | --- | --- |
| Separar movimientos de QNA | `IMPLEMENTADO_LOCAL` | La aplicación de movimientos usa su comando en lote; la saga QNA no aplica movimientos. |
| Finalizar la rama de cero movimientos | `IMPLEMENTADO_LOCAL` | La rama sin elegibles actualiza la bitácora y devuelve finalización efectiva. |
| Habilitar cierre desde Entidad sin aprobados pendientes | `IMPLEMENTADO_LOCAL` | `FINALIZAR MOVIMIENTOS` permanece disponible con lista vacía, cancelados o aplicados, sin agregar botones ni endpoints. |
| Mantener REVISA silencioso en Entidad | `IMPLEMENTADO_LOCAL` | Entidad ignora `revisionMovimientos`; el reporte se presenta únicamente en Administrador. |
| Retirar módulo visual residual de Entidad | `IMPLEMENTADO_LOCAL` | Eliminadas la ruta `/dependencia/revision`, su widget, servicio y contratos exclusivos; no existían enlaces ni consumidores activos. |
| Resolver comando con Awilix `CLASSIC` | `PASS_LOCAL` | Se eliminó la colisión que renombraba el parámetro a `revisionMovimientosQnaRunner2`; la prueba construye el comando mediante un contenedor Awilix real. |
| Compatibilidad `EntidadId` de bitácora legacy | `PASS_LOCAL` | Sólo `NULL` o ausente se resuelve como `EntidadId=1`; valores presentes inválidos continúan bloqueados. |
| Generar conceptos 1/3/4/5 al finalizar movimientos | `IMPLEMENTADO_LOCAL` | Servicio dedicado invocado por `AplicarBDIsspeaLoteCommand`. |
| Omitir tarea en la primera generación | `IMPLEMENTADO_LOCAL` | El servicio no invoca `encolar` ni inserta `RevisionTarea`. |
| Excluir 1/3/4/5 del worker QNA | `IMPLEMENTADO_LOCAL` | `RevisionWorker` los reconoce como gestionados por movimientos, sin calcularlos ni guardarlos. |
| Persistencia e histórico idempotentes | `IMPLEMENTADO_LOCAL` | Guardado transaccional compartido con `INSERT`, `UPDATE` y `SIN_CAMBIOS`. |
| Exponer contexto en respuesta de movimientos | `IMPLEMENTADO_LOCAL` | Respuesta incluye `EntidadId`, finalización, orgánicas 2/3 y resultados de revisión. |
| Excluir carrera con aplicación QNA y worker | `IMPLEMENTADO_LOCAL` | Applock durante cálculo/guardado; estados Firebird activos/inciertos y REVISA ya programada/terminada responden 409. |
| Excluir DEFUNCION del concepto 6 | `DESPLEGADO_PRODUCCION` | `calcularTraspasos` filtra `TRIM(ACTIVO) <> 'X'`; las QNAs nuevas lo aplican automáticamente. El reproceso autorizado de `1926` actualizó `IdRevision=94`, conservó los importes previos en `IdRevisionHistorico=5` y una previsualización posterior devolvió `SIN_CAMBIOS`. |
| Prueba aislada automatizada | `IMPLEMENTADO_LOCAL` | Existe `npm run test:revision:movimientos`. |
| Build y prueba aislada en este seguimiento | `PASS_LOCAL` | `npm run build` y `npm run test:revision:movimientos` correctos. |
| Regresiones REVISA y QNA | `PASS_LOCAL` | Concepto 2/días, FTP opcional, estado FTP, concepto 13/AP_DN y phase11 correctos. |
| Prueba con SQL Server y Firebird reales | `PASS_DESARROLLO` | Además de la prueba rollback-only, el endpoint funcional finalizó `04/24/01/01`, QNA `1526`, aplicó 4 movimientos y persistió REVISA 1/3/4/5. |
| Despliegue en Desarrollo, Calidad o Producción | `NO_AFIRMADO` | Este documento no acredita despliegues. |

## Pruebas y comandos

Prueba aislada del ciclo de movimientos:

```bash
npm run test:revision:movimientos
```

Compilación general, si se requiere validar el estado local del backend:

```bash
npm run build
```

Antes de cualquier prueba cruzada o con bases reales:

```bash
npm run verify:database:environments
```

Integración rollback-only en Desarrollo:

```bash
npm run test:revision:movimientos:desarrollo
```

Verificación read-only posterior a la aplicación funcional:

```bash
npm run verify:revision:movimientos:desarrollo -- 04 24 2026 15
```

Validación documental y de formato ejecutada para este cambio:

```bash
git diff --check -- docs
```

La integración de Desarrollo no aplica movimientos ni QNA, no ejecuta `DELETE` y configura Firebird en modo de solo lectura. Las escrituras REVISA de prueba se ejecutan en una única transacción SQL Server con aislamiento `SERIALIZABLE`; al finalizar se ejecuta `ROLLBACK` y se comprueba que los conteos de revisión e histórico regresen exactamente a su línea base.

Evidencia local del 2026-08-28:

```text
npm run build                                      PASS
npm run test:revision:movimientos                  REVISION_MOVIMIENTOS_OK
npm run test:revision:concepto2:dias               REVISION_CONCEPTO2_DIAS_OK
npm run test:revision:ftp:opcional                 REVISION_FTP_OPCIONAL_OK
npm run test:revision:estado:ftp:opcional          REVISION_ESTADO_FTP_OPCIONAL_OK
npm run test:revision:concept13:ap-dn              REVISION_CONCEPT13_AP_DN_CONTRACTS_OK
npm run test:qna:phase11                           PASS
npm run test:revision:movimientos:desarrollo       REVISION_MOVIMIENTOS_INTEGRATION_ROLLBACK_DESARROLLO_OK
npm run verify:revision:movimientos:desarrollo     REVISION_MOVIMIENTOS_DESARROLLO_VERIFICADA
git diff --check                                   PASS
```

### Incidente de resolución DI del 2026-08-29

La primera solicitud funcional de `POST /v1/afiliado/aplicar-bdisssspea-lote` fue rechazada antes de ejecutar el comando porque Awilix no pudo resolver `revisionMovimientosQnaRunner2`. En `InjectionMode.CLASSIC`, la constante exportada y el parámetro del constructor compartían nombre; la transformación de TypeScript renombró el parámetro a `revisionMovimientosQnaRunner2`, mientras el contenedor registraba `revisionMovimientosQnaRunner`.

La constante se renombró a `defaultRevisionMovimientosQnaRunner` y la clave DI permaneció como `revisionMovimientosQnaRunner`. El JavaScript compilado conserva ahora ese nombre exacto en el constructor. `npm run test:revision:movimientos` incluye una resolución del comando mediante Awilix para prevenir la regresión. La solicitud fallida no alcanzó `AplicarBDIsspeaLoteCommand.execute()` y no aplicó movimientos ni generó REVISA.

La siguiente solicitud alcanzó el comando, pero se detuvo en `getBitacoraAplicarQna` porque la fila legacy no tenía `EntidadId`. Antes de REVISA, Aplicar movimientos no necesitaba ese identificador; ahora forma parte del scope exacto compartido con Aplicar QNA y su applock. Para conservar el comportamiento de Entidad, una bitácora con `EntidadId IS NULL` se interpreta como la entidad legacy predeterminada `1`. No se sustituyen valores presentes: cero, negativos, texto o vacío producen `BITACORA_APLICAR_ENTIDAD_INVALIDA`. Esta solicitud también falló antes de consultar elegibles o migrar movimientos.

Después de ambas correcciones se completó la aplicación funcional en Desarrollo para `EntidadId=1`, orgánica `04/24/01/01`, QNA `1526`. La verificación read-only confirmó una bitácora finalizada con total `4`, aplicados `4`, cancelados `0`; no quedaron aprobados pendientes y existen activas las cuatro filas REVISA 1, 3, 4 y 5.

## Riesgos

- Una falla de Firebird al calcular altas y bajas puede ocurrir después de que la aplicación de movimientos ya quedó finalizada; la recuperación exige repetir el endpoint.
- La primera generación es parcial y síncrona. Tratarla como reporte completo puede mostrar datos incompletos antes del worker.
- El concepto 1 depende del concepto 12 anterior; un antecedente faltante impide guardar los cuatro conceptos por la atomicidad del lote.
- `AP_G_FONDOS_ALTBAJ` trabaja con orgánicas 0/1, pero REVISA persiste por orgánicas 0-3; esta asimetría puede requerir decisión funcional.
- La persistencia y los cálculos 1/3/4/5 tienen evidencia rollback-only con SQL Server y Firebird reales de Desarrollo. La exclusión concurrente y los estados permitidos/bloqueados continúan cubiertos sólo por la prueba aislada con runner transaccional falso.
- La aplicación funcional acredita el comportamiento del endpoint y el `COMMIT` de movimientos en Desarrollo. La regresión futura debe confirmar que Aplicar QNA conserva 1/3/4/5 y completa el resto del reporte.

## Pendientes REVISA

- La corrección de `PLAN_CORRECCION_CONCEPTOS_MOVIMIENTOS_QNA_1526.md` fue ejecutada en Desarrollo: el worker dejó de calcular 1/3/4/5 y el concepto 3 de `1526` fue restaurado desde el histórico previo, conservando el estado sustituido en un nuevo histórico.

- Definir la participación funcional de `AP_S_MINIMOS`; actualmente está excluido.
- Confirmar la diferencia histórica `FAT` de `0.04` respecto de `FAA + FAE`.
- Definir la exportación oficial y si corresponde a frontend o backend.
- Mantener `LPF` excluido hasta autorización funcional.
- Mantener inactivos los conceptos 15 y 16 para evitar duplicidad con el concepto 13 consolidado.
- Resolver la asimetría entre la fuente `AP_G_FONDOS_ALTBAJ` por orgánicas 0/1 y la clave REVISA por orgánicas 0-3.
- No reprocesar períodos históricos sin autorización, alcance y fuentes completas.
- Ejecutar validación end-to-end con una QNA controlada y bases reales antes de afirmar disponibilidad operativa.

## Regla de saldo anterior ausente (2026-11-27)

### Requisito

Cuando no exista el concepto 12 (Saldo actual) de la quincena anterior para la orgánica y
período solicitados, la generación de movimientos continúa con un **saldo provisional en
cero** para **todas las entidades y quincenas**. Antes solo el período `1426` tenía ese
permiso y el resto fallaba con `SALDO_ANTERIOR_NO_ENCONTRADO`.

### Implementación

- `RevisionRepository.calcularSaldoAnterior`: si no hay antecedente, devuelve los nueve fondos
  en `0.00` con `provisional: true` y registra
  `SALDO_ANTERIOR_PROVISIONAL_CERO org=<org0>/<org1> periodo=<periodo> anterior=<periodoAnterior>`
  en el log del servidor para conciliación posterior.
- El ajuste administrativo REVISA (`PUT /v1/reportes/revision/ajustes`) y las consultas del
  reporte aceptan orgánicas **alfanuméricas** (`04/B2`), necesarias para AMOVEA; antes el
  esquema exigía solo dígitos.

### Efectos

- El flujo quincenal ya no se bloquea por falta de antecedente.
- El cero es **provisional**: no representa un saldo financiero confirmado. Debe conciliarse
  y, si corresponde, corregirse con el ajuste administrativo (concepto 14) o un procedimiento
  específico que conserve histórico.
- El bloqueo que protege revisiones de QNA `TERMINADO` se mantiene: la recuperación de una
  quincena ya cerrada requiere intervención específica, no un reintento del lote.

### Pruebas

- `npm run test:revision:movimientos` -> `REVISION_MOVIMIENTOS_OK`, incluye caso de saldo
  anterior ausente con `B2` (alfanumérica): `provisional = true`, importes en cero.
- `npx tsc --noEmit` sin errores.

### Pendiente

- Recuperar los conceptos 1/3/4/5 de AMOVEA QNA 20 mediante preview, respaldo y autorización,
  sin volver a aplicar movimientos en Firebird.

## Recuperacion AMOVEA QNA 20 (2026) — 2026-11-27

Antes de esta recuperacion faltaban los conceptos 1, 3, 4 y 5 de `04/B2/01/01`, periodo 2026.
El bloqueo era `SALDO_ANTERIOR_NO_ENCONTRADO` (sin concepto 12 de `1926`).

Acciones:

1. Regla nueva: saldo anterior ausente -> **cero provisional** para todas las entidades y
   quincenas (`calcularSaldoAnterior`, con log `SALDO_ANTERIOR_PROVISIONAL_CERO`).
2. Esquemas y rutas REVISA aceptan organicas alfanumericas (`B2`), incluido el ajuste
   administrativo (concepto 14).
3. Recuperacion puntual en Calidad con `scripts/recuperar-conceptos-amovea-q20-calidad.sql`:
   - Concepto 1 (saldo anterior): `0.00` **provisional**.
   - Concepto 3 (alta/reingreso): importes de `AP_G_FONDOS_ALTBAJ('04','B2','2026','AL')`
     leidos el 27/11/2026: CAIR 128.21, FRA 288.47, FRE 1,426.31, FH 22.44, FV 89.75,
     FAA 320.52, FAE 160.26, FAT 480.78, FAI 0.
   - Conceptos 4 y 5 (baja y suspension/baja): `0.00` (el procedimiento devolvio 0 registros).
   - `Usuario = RECUPERACION_AMOVEA_Q20`, `LiquidacionSnapshotId = 10008`.
   - Respaldo: `conciliacion.BAK_AmoB2_2026_Conceptos_20261127` (9 filas).
   - Ensayo `ROLLBACK` y ejecucion con `COMMIT`; verificados los 13 conceptos vigentes.

Advertencia: el concepto 1 es provisional y los importes de 3/4/5 se calcularon con datos
vigentes al 27/11/2026, no con una foto historica de la aplicacion. Deben conciliarse; si se
requiere correccion, usar el ajuste administrativo (concepto 14), ya habilitado para `B2`.

## Reporte de revision pendiente tras aplicar movimientos (2026-11-27)

### Problema

`POST /v1/afiliado/aplicar-bdisssspea-lote` aplicaba los movimientos, finalizaba la bitacora y
despues generaba los conceptos 1, 3, 4 y 5 del **reporte de revision**. Si esa generacion
fallaba, el endpoint respondia 500 y el usuario podia interpretar que la aplicacion no ocurrio
y reintentarla.

### Cambio

- `AplicarBDIsspeaLoteCommand` captura el fallo del reporte de revision **sin** re-lanzarlo:
  - `reporteRevisionPendiente = 'NO_DISPONIBLE'` si la QNA ya esta en etapa posterior
    (`REVISION_MOVIMIENTOS_QNA_NO_DISPONIBLE`).
  - `reporteRevisionPendiente = 'ERROR'` para cualquier otra causa.
  - `reporteRevisionMensaje` explica que **los movimientos se aplicaron**, que el **reporte de
    revision** quedo pendiente y que **no se deben volver a aplicar**.
  - Se registra en log el error original con `step = reporteRevisionPendiente`, estado, codigo y
    causa, para diagnostico posterior.
- La respuesta del endpoint incluye `reporteRevisionPendiente` y `reporteRevisionMensaje`, y el
  `message` agrega el aviso al texto de exito.

### Contrato resultante

| Situacion | Respuesta |
| --- | --- |
| Movimientos aplicados y reporte de revision generado | 200 con `revisionMovimientos` |
| Movimientos aplicados y reporte de revision pendiente por error | 200 con `reporteRevisionPendiente = ERROR` y mensaje de no reaplicar |
| Movimientos aplicados y QNA en etapa posterior | 200 con `reporteRevisionPendiente = NO_DISPONIBLE` |
| Movimientos no aplicados | error como antes |

### Pruebas

`npm run test:revision:movimientos` -> `REVISION_MOVIMIENTOS_OK`:

- Fallo de generacion: el comando resuelve con `reporteRevisionPendiente = ERROR`, mensaje con
  "movimientos se aplicaron" y "No vuelvas a aplicar", y sin `revisionMovimientos`.
- QNA `TERMINADO`: resuelve con `reporteRevisionPendiente = NO_DISPONIBLE`.
- `npx tsc --noEmit` sin errores.

### Pendiente

- Recuperacion del reporte de revision de AMOVEA QNA 20 ya se hizo manualmente (conceptos
  1/3/4/5). Falta un mecanismo idempotente para re-generar solo el reporte sin reaplicar.
