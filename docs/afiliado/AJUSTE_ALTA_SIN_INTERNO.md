# Ajuste — alta de afiliado sin interno (2026-11-10)

Ambientes: Calidad (`SII-ISSSSPEA`) y Producción (`SII-ISSSSPEA-PROD`, Firebird `Afiliados`).

## Síntoma

En Producción, el alta de la CURP `EARB931128HTSSMR08` (usuario CMARTINEZ, 04/24/01/01)
falló con:

```
VALIDATION_ERROR · createCompleteAfiliado
"El alta requiere un interno válido para registrar la relación vigente."
```

## Causa

1. La persona **no existe** en Firebird (`PERSONAL` y `ORG_PERSONAL` sin filas para esa CURP),
   por lo que el lookup del front no obtiene `interno`.
2. El front contempla ese caso: muestra “El alta se registrará **sin interno**…” y envía
   `interno`/`internoOrg = 0` (`TabValidacion.tsx`).
3. El guard del alta versionada (commit `8d0dea6`, F5) exigía `interno > 0` y rechazaba el caso,
   contradiciendo el flujo documentado en la UI.

## Decisión

Se permite el alta sin interno, como se manejaba antes, con estas reglas:

- Si el front no envía interno, el backend **lo resuelve por CURP** contra Firebird
  (`ORG_PERSONAL`/`PERSONAL`).
- Si no existe en el padrón: alta sin interno, **sin** `AfiliadoOrgVigente`; la categoría
  seleccionada se conserva en `afi.AfiliadoOrg.CategoriaPuestoOrgId` (el trigger de
  categoría la valida contra el catálogo activo).
- Deduplicación: con interno se conserva el guard actual (por interno/orgánica); **sin**
  interno se rechaza por CURP existente (`AFILIADO_YA_EXISTE`, fuente `AFILIADO_CURP`).
- La baja y el cambio de sueldo quedan disponibles cuando Asignaciones registre el interno.

## Cambios

- `CreateCompleteAfiliadoCommand.ts`: interno nullable, resolución por CURP vía
  `orgPersonalRepo`, omisión de `validarEntidadAlta`/guard por interno cuando no hay interno,
  dedupe por CURP y categoría en `AfiliadoOrg` para el alta sin vigente.
- `AfiliadoCompositeCreationService.ts`: misma tolerancia (sin throw de interno; sin vigente
  cuando falta; categoría en `AfiliadoOrg`).
- `afiliado.routes.ts`: normaliza `interno`/`internoOrg` `<= 0 → null`.
- `domain/errors.ts`: `AfiliadoYaExisteError` admite `interno` nulo y fuente `AFILIADO_CURP`.
- `scripts/verificar-alta-sin-interno-rollback.ts`: prueba con `ROLLBACK`.

## Evidencia (ROLLBACK, sin persistir)

Calidad y Producción:

```
ALTA_SIN_INTERNO_ESTADO {"afiliadoOrgConCategoria":1,"vigentes":0}
DEDUPE_POR_CURP OK
ALTA_SIN_INTERNO_ROLLBACK_OK
persistidos_despues_rollback 0
```

Producción (alta con interno y baja):

```
categorias_invalidas_trigger 0
ROLLBACK_TEST_OK
persistidos_despues_rollback {"vigentes":0,"afiliadoorg":0}
```

Resolución por CURP validada en Calidad: `repo_inyectado=true`, `interno_resuelto=50203`
para CURP registrada. DI (`createCompleteAfiliadoCommand`) resuelve `orgPersonalRepo`.

## Despliegues

| Ambiente | Artefacto |
|---|---|
| Calidad | `BICSN-calidad-20261110T210634Z.tar.gz` |
| Producción | `BICSN-produccion-20261110T210829Z.tar.gz` (`firebird_target=AFILIADOS`) |

Sin cambios de front ni de esquema.

## Riesgos / notas

- Alta sin interno queda incompleta por diseño (sin relación vigente) hasta asignar interno.
- La fecha de movimiento debe ser compatible con la vigencia del catálogo (2026-01-01).
- Dedupe por CURP evita altas repetidas cuando no hay interno.
- Rollback de código: redesplegar `BICSN-produccion-20261110T200208Z.tar.gz`; no hay datos
  que revertir (pruebas con ROLLBACK).
