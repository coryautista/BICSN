# Reversion SQL de una QNA aplicada

## Alcance

Este procedimiento alinea exclusivamente SQL Server cuando Firebird ya fue revertido por un proceso externo. El script nunca escribe en Firebird: solo consulta la QNA vigente como precondicion.

## Garantias

- Dry-run por defecto.
- Confirmacion explicita de SQL Server y destino Firebird.
- Lock transaccional por ambito QNA.
- Auditoria append-only con evidencia SHA-256.
- Conserva snapshot, nomina, historicos, linea de captura, REVISA e intentos anteriores.
- Elimina la bitacora de la QNA siguiente solo si no tiene dependencias.

## Diagnostico

```powershell
$env:FIREBIRD_CATALOG_MASTER_KEY = '<clave-configurada>'
npm run verify:database:environments
npx tsx scripts/revert-qna-application-sql.ts --environment=PRODUCCION --org0=04 --org1=24 --org2=01 --org3=01 --periodo=1826 --expected-firebird-period=1826
```

## Ejecucion

Respaldar SQL Server y conservar la referencia operativa antes de ejecutar.

```powershell
npm run verify:database:environments
npx tsx scripts/revert-qna-application-sql.ts --environment=PRODUCCION --org0=04 --org1=24 --org2=01 --org3=01 --periodo=1826 --expected-firebird-period=1826 --execute --confirm-sql=SII-ISSSSPEA-PROD --confirm-firebird=AFILIADOS --reason="Firebird revertido administrativamente a 1826" --actor="operador-identificado"
```

## Resultado esperado

- La bitacora objetivo vuelve a `APLICAR/OK` con movimientos finalizados.
- El proceso recibe la transicion `TERMINADO -> FIREBIRD_REVERTIDO`.
- El intento terminado permanece inmutable y recibe un evento administrativo.
- La bitacora vacia de la QNA siguiente se elimina.
- El flujo normal puede volver a aplicar el mismo snapshot.

## Reaplicacion

Usar el endpoint normal con el snapshot oficial. La reaplicacion crea un intento nuevo y reutiliza linea y REVISA sin duplicarlas.

## Abortos esperados

El script aborta si Firebird no coincide, hay claims activos, el snapshot no es V5 completo, la QNA siguiente tiene dependencias o linea/REVISA no son unicas.
