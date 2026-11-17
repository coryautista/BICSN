# Depuracion de archivos de expediente duplicados (Calidad) — 2026-11-17

## Contexto

Durante los reintentos del alta sin interno de la CURP `PALA040906HASLPNA3` (folio 180,
afiliado 415), el front subio varias veces el mismo juego de documentos. `doc.ExpedienteArchivo`
no tiene restriccion unica por documento, por lo que quedaron 19 filas (4 documentos logicos
repetidos) y 15 archivos fisicos huerfanos en el SFTP.

## Procedimiento

Script: `scripts/depurar-expediente-duplicados.ts`

- Agrupa por documento logico: normaliza el prefijo numerico del titulo y lo clasifica como
  `CURP`, `CARTA_TESTAMENTARIA`, `SOLICITUD_ALTA` o `ENTREGA_RENDIMIENTO`.
- Conserva el registro **mas antiguo** de cada grupo (subida original) y elimina el resto.
- Preview por defecto; `--execute` requiere confirmacion (`--confirm-quality=SII-ISSSSPEA`,
  o `--confirm-prod=SII-ISSSSPEA-PROD` en Produccion).
- Respalda en `doc.BAK_ExpedienteArchivo_dup_<CURP>_20261117` antes de borrar y ejecuta el
  DELETE en transaccion.

```bash
npx tsx scripts/depurar-expediente-duplicados.ts --curp=PALA040906HASLPNA3
npx tsx scripts/depurar-expediente-duplicados.ts --curp=PALA040906HASLPNA3 --execute --confirm-quality=SII-ISSSSPEA
```

Los archivos fisicos huerfanos se eliminaron desde el contenedor de Calidad (tiene acceso al
SFTP `10.20.1.17:22`; desde la estacion de trabajo el servidor rechaza la autenticacion).

## Resultado (Calidad)

| Documento | Antes | Conservado | Eliminados |
|---|---:|---:|---|
| CURP | 8 | 40353 | 40354, 40355, 40359, 40365, 40366, 40367, 40368 |
| Carta testamentaria | 4 | 40356 | 40361, 40363, 40369 |
| Solicitud de alta | 4 | 40357 | 40360, 40364, 40370 |
| Entrega de rendimiento | 3 | 40358 | 40362, 40371 |

- Filas finales para la CURP: **4** (`40353`, `40356`, `40357`, `40358`).
- Respaldo: `doc.BAK_ExpedienteArchivo_dup_PALA040906HASLPNA3_20261117` con **19** filas.
- SFTP: `del=15 miss=0 err=0`; quedan exactamente los 4 archivos referenciados por la BD.

## Reversion

Si se requiriera, reinsertar desde el respaldo:

```sql
INSERT INTO doc.ExpedienteArchivo
SELECT * FROM doc.BAK_ExpedienteArchivo_dup_PALA040906HASLPNA3_20261117 b
WHERE NOT EXISTS (SELECT 1 FROM doc.ExpedienteArchivo a WHERE a.ArchivoId = b.ArchivoId);
```

Los archivos fisicos eliminados tendrian que volver a subirse desde el front.