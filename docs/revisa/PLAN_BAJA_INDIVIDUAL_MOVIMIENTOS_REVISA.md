# Plan operativo: baja individual, Firebird y REVISA

## Objetivo

Procesar una baja permanente individual antes de cargar el TXT quincenal, afectar
Firebird mediante el flujo oficial de movimientos y conservar evidencia para los
conceptos REVISA generados durante el cierre de movimientos.

Este procedimiento se aplica cuando debe procesarse solamente un afiliado y no se
autoriza aplicar en lote otros movimientos pendientes de la organica.

## Datos requeridos

- Ambiente y periodo de trabajo.
- Organica completa `Org0/Org1/Org2/Org3`.
- Identidad confirmada por `AfiliadoId`, RFC e `INTERNO`; el nombre no basta.
- Tipo de baja, fecha efectiva y motivo activo del catalogo.
- Autorizacion explicita para escribir en el ambiente indicado.

## Flujo

### 1. Diagnostico read-only

1. Ejecutar `npm run verify:database:environments`.
2. Confirmar la pareja SQL Server/Firebird del ambiente.
3. Resolver la identidad del afiliado y su organica completa.
4. Confirmar el periodo de trabajo en `afec.BitacoraAfectacionOrg`.
5. Confirmar que el motivo de baja este activo.
6. Revisar movimientos existentes y detenerse ante una baja duplicada.
7. Revisar todos los movimientos activos del afiliado: el endpoint individual
   migra todos, no solamente el ultimo.
8. Revisar movimientos aprobados de terceros antes del cierre del lote.

### 2. Registrar y aprobar la baja

1. Registrar Baja permanente con fecha efectiva y motivo autorizados.
2. Verificar la politica de fecha del periodo.
3. Aprobar exclusivamente el movimiento objetivo.
4. Confirmar que el afiliado quede en estado elegible `numValidacion=2` y que el
   movimiento objetivo quede activo `estatus='A'`.

### 3. Aplicacion individual

Usar el endpoint individual:

```text
POST /v1/afiliado/{afiliadoId}/aplicar-bdissspea-individual
```

El servicio resuelve el codigo del movimiento, el `INTERNO`, el periodo y la fecha
efectiva, y ejecuta `DP_EDITA_ENTIDAD` en Firebird. Solo después de una respuesta
exitosa cambia al afiliado al estado 7, `Aplicado a la BDIsspea`.

La aplicacion individual no finaliza `BitacoraAfectacionOrg` ni genera por si sola
los conceptos REVISA.

### 4. Verificacion Firebird

Confirmar por `INTERNO`, periodo y organica:

- movimiento de baja existente;
- fecha efectiva correcta;
- codigo de movimiento correcto;
- ausencia de duplicados;
- respuesta exitosa de `DP_EDITA_ENTIDAD`.

### 5. Cierre controlado de movimientos

Antes de invocar la aplicacion en lote, confirmar que no existan otros afiliados
elegibles. Si existen, detenerse: el lote los procesaria tambien.

Cuando el afiliado objetivo ya fue aplicado y no quedan elegibles, el lote debe
procesar cero afiliados, marcar `AplicacionMovimientosFinalizada=1` y disparar la
generacion sincronica de REVISA para los conceptos:

- 1: saldo anterior;
- 3: altas (`AL`);
- 4: bajas (`BA`);
- 5: licencias/bajas (`LB`).

La baja debe quedar incluida en el concepto 4, calculado desde
`AP_G_FONDOS_ALTBAJ(Org0, Org1, Periodo)` con `CVE_MOVIMIENTO='BA'`.

### 6. Continuacion con TXT y QNA

Cuando exista el TXT:

1. cargar y verificar `AP_D_ORIGEN_TODOS` y `AP_D_ORIGEN_RESUMEN`;
2. generar y aprobar el snapshot oficial;
3. aplicar QNA y ejecutar `AP_DN_APLICAR`;
4. ejecutar el worker REVISA para completar los conceptos restantes;
5. exportar y validar el reporte final.

Los conceptos 1, 3, 4 y 5 generados durante movimientos se conservan; el worker
posterior no debe recalcularlos.

## Puertas de seguridad

Detener la ejecucion ante cualquiera de estas condiciones:

- identidad ambigua;
- ambiente o periodo incorrectos;
- baja duplicada;
- motivo inexistente o inactivo;
- mas de un movimiento activo del afiliado;
- otros afiliados elegibles antes del cierre del lote;
- error de `DP_EDITA_ENTIDAD`;
- baja ausente del concepto 4;
- intento de tocar un ambiente distinto al autorizado.

## Caso Calidad QNA 1726

- Afiliado: JUAREZ PEREA EDUARDO ALEJANDRO.
- Organica esperada: `04/24/01/01`.
- Tipo: Baja permanente.
- Fecha efectiva: `2026-08-31`.
- Motivo: Otro.
- Alcance autorizado: solo el afiliado indicado.
- TXT 1726: pendiente de carga.

La politica actual permite una baja anterior al inicio de la quincena siempre que
no sea posterior a su cierre. Para QNA 1726, `2026-08-31` produce cero dias
laborados; esta consecuencia debe quedar registrada en la evidencia del caso.
