# Catálogo versionado 2026-A de 04/24 — Calidad (2026-11-10)

Ambiente: **Calidad** (`SII-ISSSSPEA`). Producción no fue modificada.

## Motivo

El alta de afiliado fallaba con:

```
AFILIADO_ORG_VIGENTE_CATEGORIA_INVALIDA: la categoria destino no esta activa,
no respeta vigencia o no coincide con el ambito organico exacto.
```

Causa: el trigger `afi.TR_AfiliadoOrgVigente_CategoriaVersionada` exige categoría
versionada (catálogo activo, vigencia y ámbito exacto). En Calidad, 04/24 tenía
**26 categorías legacy (CatalogoId NULL) y ningún catálogo**.

## Acción aplicada

- Se creó el catálogo `CategoriaPuestoCatalogoId = 10004`:
  `04/24/01/01`, `AnioVigencia=2026`, `NumeroVersion=1` (LetraVersion `A`),
  `VigenciaInicio=2026-01-01`, `VigenciaFin=NULL`, `Activo=1`,
  `FuenteVigenciaVisible=2026-01-01`, `FuenteFechaCorte=2026-11-10`,
  `CreatedBy=ADOPCION_LEGACY_04_24`.
- Hashes deterministas (SHA-256):
  - Fuente: `0044CD342B2B8154C066FFAE2CA9A8290275D4198661C29631809BF12D697C7F`
  - Tabulador: `B1F6DA6A404AD434356F360E0907BD669899C01C204CAC24B81FE56D464515C4`
  - Asignaciones: `4F53CDA18C2BAA0C0354BB5F9A3ECBE5ED12AB4D8E11BA873C2F11161202B945`
- Se enlazaron las **26 categorías legacy** al catálogo (`CategoriaPuestoCatalogoId=10004`).
- Respaldo: `dbo.BAK_CategoriaPuestoCatalogo_20261110` y
  `dbo.BAK_CategoriaPuestoOrg_0424_20261110`.
- Script: `scripts/crear-catalogo-04-24-calidad.ts`
  (`npm run catalogo:04-24:calidad`), con preview, applock, transacción serializable
  y verificación.

## Verificación

- `catalogosActivos=1`, `categoriasVersionadas=26`, `categoriasLegacyRestantes=0`.
- Replicando la condición exacta del trigger para todas las categorías de 04/24:
  **0 inválidas** → el alta con categoría queda habilitada.

## Rollback

Restaurar desde las tablas `BAK_*_20261110`. Nota: el desenlace categoría→catálogo es
inmutable por trigger; revertir el enlace requiere deshabilitar el trigger temporalmente
con privilegios elevados (mismo procedimiento usado antes en otras correcciones).

## Pendiente

- Que el usuario reintente el alta (CURP RUCG721023MASZRB09) en Calidad.
- Producción no tiene aún el esquema versionado; no aplica allí.
- El cambio de front para permitir alta sin categoría ya no es necesario.