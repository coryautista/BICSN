# Secuencias `afi.seq_afi_*` y PK duplicada en el alta

## Sintoma

Alta de afiliado en Calidad fallo con `DATABASE_ERROR` y se revirtio:

```
Violation of PRIMARY KEY constraint 'PK_Movimiento'.
The duplicate key value is (70).
```

## Causa raiz

`afi.Movimiento.id` (y `Afiliado`, `AfiliadoOrg`, `TipoMovimiento`) no son `IDENTITY`:
su default es `NEXT VALUE FOR afi.seq_afi_<tabla>_id`. Si la secuencia queda **rezagada**
(`current_value < MAX(id)` de la tabla), el siguiente `INSERT` recibe un id ya usado y
choca con la PK. Las secuencias **no se revierten** con la transaccion: el intento fallido
consume el valor, por lo que un segundo intento suele funcionar.

Caso Calidad (2026-11-17): `seq_afi_Movimiento_id` estaba en 69 mientras `MAX(id)=70`
(fila 70 = baja del afiliado 71, quincena 2026-14). El intento uso 70 -> duplicado; la
transaccion se revirtio (afiliado 414 no persistio) y la secuencia quedo en 70.

## Prevencion

### 1. Auditoria de secuencias (Calidad y Produccion)

`scripts/auditar-secuencias-afi.ts` compara cada secuencia `afi.seq_*` contra `MAX(id)`:

```bash
npm run audit:afi:secuencias                                    # auditoria Calidad (solo lectura)
npm run audit:afi:secuencias -- --environment=PRODUCCION        # auditoria Produccion (solo lectura)
npm run audit:afi:secuencias -- --fix --confirm-quality=SII-ISSSSPEA
npm run audit:afi:secuencias -- --environment=PRODUCCION --fix --confirm-prod=SII-ISSSSPEA-PROD
```

- `OK` si `current_value >= MAX(id)`.
- `REZAGADA` si `current_value < MAX(id)` (riesgo de PK duplicada).
- `--fix` realinea solo las rezagadas con `ALTER SEQUENCE afi.<seq> RESTART WITH <MAX(id)+1>`.
  Si el usuario no tiene permisos, reporta `REQUIERE_DBA` con el comando para el DBA.

Evidencia 2026-11-17:

| Ambiente | Secuencia | current | MAX(id) | Estado |
|---|---|---:|---:|---|
| CALIDAD | seq_afi_Afiliado_id | 414 | 367 | OK |
| CALIDAD | seq_afi_AfiliadoOrg_id | 364 | 333 | OK |
| CALIDAD | seq_afi_Movimiento_id | 70 | 70 | OK |
| CALIDAD | seq_afi_TipoMovimiento_id | 7 | 6 | OK |
| PRODUCCION | seq_afi_Afiliado_id | 137 | 93 | OK |
| PRODUCCION | seq_afi_AfiliadoOrg_id | 137 | 99 | OK |
| PRODUCCION | seq_afi_Movimiento_id | 136 | 91 | OK |
| PRODUCCION | seq_afi_TipoMovimiento_id | 7 | 6 | OK |

Resultado: `RESULTADO_SECUENCIAS_OK` en ambos ambientes.

### 2. Reintento automatico en el alta

`src/modules/afiliado/application/utils/movimientoPkRetry.ts`
(`reintentarUnaVezPkMovimiento`) envuelve el `INSERT` de `afi.Movimiento` en
`CreateCompleteAfiliadoCommand`:

- Si falla con `2627`/`2601` y el mensaje contiene `PK_Movimiento` -> reintenta **una sola vez**
  (el intento fallido ya consumio un valor de la secuencia). Deja advertencia en log.
- Cualquier otro error se propaga sin reintento.
- Si el segundo intento tambien falla, se propaga como `DATABASE_ERROR`.

Prueba unitaria: `npm run test:afiliado:movimiento-pk-retry` -> `AFILIADO_MOVIMIENTO_PK_RETRY_OK`
(6 escenarios: sin error, 2627, 2601, doble fallo, constraint distinto, error envuelto por mssql).

## Ajuste UI relacionado (front Entidad, solo Calidad)

En la validacion del alta (`dependencia/alta?tipo=alta`, `TabValidacion.tsx`) el RFC se
muestra en un bloque destacado (fondo ambar, borde grueso, iconos `AlertTriangle` e `IdCard`,
RFC en monoespaciado rojo) con el texto "Verifique el RFC: es el dato mas importante; un RFC
mal capturado genera duplicados y rechazos". El cambio se desplego solo en Calidad.