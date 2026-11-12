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
- No existia `AfiliadoOrgVigente` para el interno (el CS se capturo desde el modulo de
  cambio de sueldo).

Acciones (script `scripts/reconciliar-movimiento-cs-produccion.ts --movimiento=91`):
- Movimiento 91 -> `estatus 'C'`.
- Afiliado 93 -> `numValidacion 7` (Aplicado), `afiliadosComplete = 1`.
- Historial en `afi.AfiliadoStatusHistory` (usuario `RECONCILIACION_CS`).
- **Sin** llamadas a Firebird ni movimientos nuevos.

Respaldos: `dbo.BAK_Movimiento_20261112`, `dbo.BAK_Afiliado_20261112`,
`dbo.BAK_AfiliadoStatusHistory_20261112`.

Verificacion: `RECONCILIAR_CS_OK` (movimiento `C`, `numValidacion 7`,
`afiliadosComplete 1`, historial 1).

## Pendiente (no incluido en este ajuste)

- Revisar el flujo de **cambio de sueldo** para que no aplique movimientos sin aprobacion
  (el aplicar individual toma todo movimiento con estatus `A`).
- Fix del front Entidad para el mensaje de alta (esquema `interno` nullable).
