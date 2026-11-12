# Reconciliacion de CS aplicado en Firebird y fallido en SQL (Produccion, 2026-11-12)

## Sintoma

Al aplicar el cambio de sueldo del afiliado **93** (interno **77675**, 04/24, QNA 21/2026)
la operacion termino con **500**:

```
Invalid column name 'AfiliadoOrgCategoriaHistoricoId'.
```

## Causa

`AfiliadoOrgVigenteLifecycleService.consumirCategoriasAutorizadas` y
`AsignacionesRepository` consultaban el identificador del historico con el nombre
equivocado; la columna real es `AfiliadoOrgVigenteCategoriaHistoricoId`.
El error ocurria **despues** de que Firebird confirmo el movimiento
(`DP_EDITA_ENTIDAD`, cveError 0), por lo que Firebird quedo actualizado y SQL no.

## Correccion de codigo

- `AfiliadoOrgVigenteLifecycleService` y `AsignacionesRepository`: se usa la columna
  correcta (commit `34e31cd`).
- Desplegado en Calidad (`BICSN-calidad-20261112T031353Z.tar.gz`) y Produccion
  (`BICSN-produccion-20261112T031953Z.tar.gz`, `firebird_target=AFILIADOS`).
- Verificado en el contenedor: 5 usos de la columna correcta, 0 del nombre erroneo.

## Reconciliacion (solo SQL, sin reenviar a Firebird)

Estado detectado:
- Firebird `ORG_PERSONAL` 04/24 ACTIVO: `SUELDO 11,093.64` (= 15,848.06 x 70%), BC B.
- SQL: movimiento 91 `estatus 'A'`, afiliado 93 `numValidacion 2`, `afiliadosComplete 0`.

Acciones correctas:
- Afiliado 93 -> `numValidacion 7` (Aplicado), `afiliadosComplete = 1`.
- Historial en `afi.AfiliadoStatusHistory` (usuario `RECONCILIACION_CS`).
- **El movimiento 91 se queda en `estatus 'A'`.** No se cambia a `'C'`.
- **Sin** llamadas a Firebird ni movimientos nuevos.

### Incidencia durante la primera reconciliacion

En la primera ejecucion se marco el movimiento como `'C'`, interpretandolo como
"aplicado". En este sistema **`'C'` significa CANCELADO** y el endpoint
`GET /afiliado/obtener-movimientos-quincenales` (pantalla `dependencia/autorizacion`)
filtra `m.estatus IN ('A','L')`; por eso el movimiento desaparecio de la pantalla.

Se restauro a `'A'` con `scripts/restaurar-estatus-movimiento-cs-produccion.ts`
(respaldo `dbo.BAK_Movimiento_20261112b`). Verificado por HTTP:

```
status=200 items=6 mov91=1
{"folio":44,"afiliadoId":93,"numValidacion":7,"estatus":"A","tipo":5,"quincena":"2026-21"}
```

## Respaldos

- `dbo.BAK_Movimiento_20261112`
- `dbo.BAK_Afiliado_20261112`
- `dbo.BAK_AfiliadoStatusHistory_20261112`
- `dbo.BAK_Movimiento_20261112b` (antes de restaurar el estatus)

## Scripts

- `scripts/reconciliar-movimiento-cs-produccion.ts` — completa el estado SQL del CS
  aplicado por Firebird (**no** modifica el estatus del movimiento).
- `scripts/restaurar-estatus-movimiento-cs-produccion.ts` — revierte un `'C'`/`'L'`
  puesto por error a `'A'`.

## Referencia obligatoria

Antes de cualquier actualizacion de estatus de movimientos, revisar
`docs/afiliado/ESTATUS_MOVIMIENTOS_Y_RECONCILIACION.md`.
