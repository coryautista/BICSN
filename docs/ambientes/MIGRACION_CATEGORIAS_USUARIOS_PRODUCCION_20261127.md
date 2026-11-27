# Migracion a Produccion: categorias y usuarios de IAPEMI, UNITI y AMOVEA — 2026-11-27

## Alcance

Produccion (`SII-ISSSSPEA-PROD`). Solo catalogos, categorias y usuarios. **No** se migraron
afiliados, relaciones vigentes ni se toco Firebird.

## 1. Catalogos y categorias

Origen: Calidad (`SII-ISSSSPEA`), conservando ids.

| Elemento | Calidad | Produccion antes | Produccion despues |
| --- | ---: | ---: | ---: |
| `afi.CategoriaPuestoCatalogo` | 4 | 1 | **3** |
| `afi.CategoriaPuestoOrg` | 134 | 45 | **74** |
| Categorias `04/B1/01/01` (UNITI) | 4 | 0 | **4** |
| Categorias `04/B2/01/01` (AMOVEA) | 25 | 0 | **25** |

- Catalogos migrados: **10002** (UNITI) y **10003** (AMOVEA), version 2026/1, activos.
- El catalogo `1` de Calidad (IAPEMI) **no** se copio: en Produccion el id 1 es de ISSSSPEA.
- Verificacion fila a fila contra Calidad sin diferencias.
- Script: `scripts/migrar-categorias-amovea-uniti-produccion.sql` (ensayo con ROLLBACK y COMMIT).
- Respaldos: `afi.BAK_MIGRA_BU_Catalogo_20261127` (1) y `afi.BAK_MIGRA_BU_CategoriaOrg_20261127` (45).
- Reversion: borrar categorias 50114-50142 y catalogos 10002/10003.

## 2. Usuarios creados

| Usuario | Correo | Organica | Rol |
| --- | --- | --- | --- |
| Responsable_IAPEMI | responsable.iapemi@temporal.invalid | 04/A2/01/01 | JefeDepartamento |
| Captura_IAPEMI | captura.iapemi@temporal.invalid | 04/A2/01/01 | Capturista |
| Responsable_UNITI | responsable.uniti@temporal.invalid | 04/B1/01/01 | JefeDepartamento |
| Captura_UNITI | captura.uniti@temporal.invalid | 04/B1/01/01 | Capturista |
| Responsable_AMOVEA | responsable.amovea@temporal.invalid | 04/B2/01/01 | JefeDepartamento |
| Captura_AMOVEA | captura.amovea@temporal.invalid | 04/B2/01/01 | Capturista |

- Contrasenas: las proporcionadas por el usuario, con hash **argon2id**.
- Correo marcado como confirmado (`isEmailConfirmed = 1`) porque `@temporal.invalid` no recibe
  correo; las cuentas no estan bloqueadas.
- Verificacion: inicio de sesion correcto contra la API de Produccion (9090) para las seis.

## 3. Pendiente

- **IAPEMI en Produccion no tiene categorias** (`04/A2`), solo UNITI y AMOVEA. Sus usuarios
  pueden entrar, pero no podran asignar categoria en un alta hasta migrar esas 25 categorias.
- Firebird `04/A2` si existe en Produccion (`DT_04_A2`).
- Contrasenas compartidas por chat: rotarlas cuando el usuario lo decida.