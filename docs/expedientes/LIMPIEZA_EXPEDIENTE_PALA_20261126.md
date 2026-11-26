# Limpieza del expediente de PALA040906HASLPNA3 en Calidad — 2026-11-26

## Motivo

El alta de esa CURP quedó registrada sin aprobar (afiliado 415, movimiento 71) y sus
reintentos acumularon 34 archivos en el expediente. Antes de repetir la prueba manual desde el
navegador se eliminaron **solo** los registros del expediente en SQL Server para evitar
duplicados.

## Alcance ejecutado

- Ambiente: `SII-ISSSSPEA` (Calidad), validado con `npm run verify:database:environments`.
- Eliminados: 34 filas de `doc.ExpedienteArchivo` de la CURP.
- **No** se tocaron: `doc.Expediente` (permanece ABIERTO), `afi.Afiliado` 415,
  `afi.Movimiento` 71, `afi.AfiliadoOrg` 365, históricos, catálogo ni Firebird.
- **No** se borraron archivos físicos del SFTP.

## Respaldos

- `doc.BAK_ExpedienteArchivo_20261126` (34 filas).
- `doc.BAK_Expediente_20261126` (1 fila).

## Script

`scripts/limpiar-expediente-pala-calidad.sql` valida ambiente y CURP, respalda si no existe el
respaldo, borra en transacción y verifica que el expediente siga existiendo y sin archivos.

## Verificación posterior

```
archivos=0  expedientes=1  afiliados=1  movimientos=1  relaciones=1  respaldoArchivos=34
```

## Notas

- Los archivos del SFTP quedan huérfanos (no se eliminaron por instrucción expresa). Si se
  desea depurarlos después, están listados en el respaldo (`StoragePath`).
- Al repetir la prueba, las nuevas cargas quedarán dentro del mismo expediente ABIERTO.