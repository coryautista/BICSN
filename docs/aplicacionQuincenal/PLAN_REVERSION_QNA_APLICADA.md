# Reversion SQL de una QNA aplicada

## Alcance

Este procedimiento alinea exclusivamente SQL Server cuando Firebird ya fue revertido por un proceso externo. El script nunca escribe en Firebird: solo consulta la QNA vigente como precondicion.

## Garantias

- Dry-run por defecto.
- Confirmacion explicita de SQL Server y destino Firebird.
- Lock transaccional por ambito QNA.
- Auditoria append-only con evidencia SHA-256.
- Conserva el snapshot historico, historicos fuente, saga, intentos anteriores y auditorias inmutables.
- Elimina los artefactos regenerables: linea de captura, revisiones 1-13 y tarea REVISA.
- Reabre la etapa de aplicacion de movimientos en la bitacora objetivo.
- Retira la seleccion del snapshot oficial, elimina detalles/staging/sincronizacion TXT y desactiva su cabecera historica.
- Elimina la bitacora de la QNA siguiente solo si no tiene dependencias.

## Diagnostico

```powershell
$env:FIREBIRD_CATALOG_MASTER_KEY = '<clave-configurada>'
npm run verify:database:environments
npx tsx scripts/revert-qna-application-sql.ts --environment=PRODUCCION --firebird-target=QNA1326 --org0=04 --org1=24 --org2=01 --org3=01 --periodo=1826 --expected-firebird-period=1826
```

## Ejecucion

Respaldar SQL Server y conservar la referencia operativa antes de ejecutar.

```powershell
npm run verify:database:environments
npx tsx scripts/revert-qna-application-sql.ts --environment=PRODUCCION --firebird-target=QNA1326 --org0=04 --org1=24 --org2=01 --org3=01 --periodo=1826 --expected-firebird-period=1826 --execute --confirm-sql=SII-ISSSSPEA-PROD --confirm-firebird=QNA1326 --reason="Firebird revertido administrativamente a 1826" --actor="operador-identificado"
```

## Resultado esperado

- La bitacora objetivo vuelve a `APLICAR/OK` con la aplicacion de movimientos pendiente.
- El proceso recibe la transicion `TERMINADO -> FIREBIRD_REVERTIDO`.
- El intento terminado permanece inmutable y recibe un evento administrativo.
- La bitacora vacia de la QNA siguiente se elimina.
- La linea de pago, las revisiones 1-13 y la tarea REVISA se eliminan para regenerarse.
- Los registros TXT dejan de estar visibles y la carga anterior queda no vigente; su cabecera se conserva por integridad referencial con el snapshot historico.
- El flujo normal puede cargar el TXT y generar un snapshot oficial nuevo.

## Reaplicacion

Primero cargar nuevamente el TXT y generar/aprobar un snapshot oficial nuevo. Despues ejecutar la aplicacion de movimientos y usar el endpoint normal con el nuevo snapshot. La reaplicacion crea un intento, una linea de pago y una tarea REVISA nuevos.

## Correccion de una reversion incompleta

Si la reversion administrativa ya fue ejecutada pero quedaron artefactos SQL, usar primero dry-run y luego ejecutar:

El corrector admite tanto el estado completo (conceptos 1-13) como un estado parcial donde la aplicacion de movimientos haya regenerado los conceptos 1, 3, 4 y 5.

```powershell
npx tsx scripts/cleanup-qna-application-artifacts-sql.ts --environment=PRODUCCION --firebird-target=QNA1326 --org0=04 --org1=24 --org2=01 --org3=01 --periodo=1826 --expected-firebird-period=1826
npx tsx scripts/cleanup-qna-application-artifacts-sql.ts --environment=PRODUCCION --firebird-target=QNA1326 --org0=04 --org1=24 --org2=01 --org3=01 --periodo=1826 --expected-firebird-period=1826 --execute --confirm-sql=SII-ISSSSPEA-PROD --confirm-firebird=QNA1326 --reason="Completar limpieza SQL de QNA revertida" --actor="operador-identificado"
```

## Abortos esperados

El script aborta si Firebird no coincide, hay claims activos, el snapshot no es V5 completo, la QNA siguiente tiene dependencias o los artefactos esperados son ambiguos o incompletos.
