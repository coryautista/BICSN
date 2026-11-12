# Estatus de movimientos y reglas de reconciliacion

Documento de referencia para evitar que una reconciliacion o un script oculten
movimientos en las pantallas operativas.

## Estatus de `afi.Movimiento.estatus`

| Estatus | Significado | Visible en `dependencia/autorizacion` |
|---|---|---|
| `A` | Movimiento capturado / operativo (pendiente de aplicacion o aprobacion) | **Si** |
| `L` | Estatus legacy incluido en el mismo filtro operativo | **Si** |
| `C` | **Cancelado / rechazado** | **No** |

El endpoint `GET /afiliado/obtener-movimientos-quincenales` (usado por
`dependencia/autorizacion`) filtra:

```sql
WHERE ao.claveOrganica0 = @org0
  AND ao.claveOrganica1 = @org1
  AND a.estatus = 1
  AND m.estatus IN ('A','L')
```

Por lo tanto, **cambiar un movimiento a `C` lo oculta de la pantalla**.

## Estatus del afiliado (`afi.Afiliado.numValidacion`)

| numValidacion | Nombre | Uso |
|---|---|---|
| 1 | Registrado | Alta/captura |
| 2 | Aprobado | Listo para aplicar |
| 6 | Cancelado | Baja/cancelacion |
| 7 | Aplicado | Firebird ya recibio los movimientos |

## Regla de oro

- **“Aplicado” NO es un estatus de movimiento.** Se representa con
  `Afiliado.numValidacion = 7`.
- Un movimiento aplicado en Firebird **conserva `estatus 'A'`** (o `'L'` legacy).
  Solo se usa `'C'` cuando el movimiento se cancela/rechaza realmente.
- Nunca cambiar `estatus` a `'C'` como sinónimo de “procesado”.

## Procedimiento de reconciliacion (Firebird aplico, SQL fallo)

1. Confirmar en Firebird (`ORG_PERSONAL`) que el importe ya quedo aplicado.
2. **No reenviar** el movimiento (`DP_EDITA_ENTIDAD` duplicaria el cambio).
3. Respaldar `afi.Movimiento`, `afi.Afiliado` y `afi.AfiliadoStatusHistory`.
4. En una transaccion SQL:
   - `spCambiarStatusAfiliado` (o las mismas actualizaciones) a `numValidacion = 7`.
   - `afiliadosComplete = 1`.
   - Insertar el historial de estatus.
   - **No** tocar `afi.Movimiento.estatus`.
5. Verificar:
   - `SELECT ... WHERE m.estatus IN ('A','L')` devuelve el movimiento.
   - `GET /afiliado/obtener-movimientos-quincenales?quincena=QQ&anio=AAAA` lo incluye.
   - El afiliado aparece con estado **Aplicado (7)**.

## Checklist antes de cualquier UPDATE de estatus

- [ ] ¿Entiendo que `C` = cancelado y que oculta el movimiento?
- [ ] ¿El respaldo existe y esta verificado?
- [ ] ¿El script es idempotente y tiene modo preview?
- [ ] ¿La verificacion consulta el endpoint real o replica su filtro?
- [ ] ¿No se esta llamando a Firebird si ya se aplico?

## Scripts relacionados

- `scripts/reconciliar-movimiento-cs-produccion.ts`
- `scripts/restaurar-estatus-movimiento-cs-produccion.ts`
