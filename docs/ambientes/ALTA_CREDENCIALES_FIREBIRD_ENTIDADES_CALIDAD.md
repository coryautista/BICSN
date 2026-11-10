# Alta de credenciales Firebird por entidad — Calidad (2026-11-10)

Ambiente: **Calidad** (`SII-ISSSSPEA` + Firebird `/db/db/dbQna1426.fdb`).
Producción **no fue modificada**.

## Alcance

Se dieron de alta las 4 credenciales faltantes en `config.FirebirdOrganicaCredential`,
por instrucción del usuario (solo las faltantes; las 4 existentes no se tocaron):

| Orgánica | Entidad | Usuario Firebird | Rol |
|---|---|---|---|
| 04/56 | Sría. Ejecutiva Sistema Anticorrupción | `DT_04_56` | `R_DETERMINA` |
| 04/57 | UTMA – Univ. Tecnológica Metropolitana | `DT_04_57` | `R_DETERMINA` |
| 04/B0 | Agencia de Energía | `DT_04_B0` | `R_DETERMINA` |
| 04/26 | UTC – Univ. Tecnológica de Calvillo | `DT_04_26` | `R_DETERMINA` |

Ya existentes (sin cambios): `DT_04_24`, `DT_04_A2`, `DT_04_B1`, `DT_04_B2`.

## Método

- Cifrado y alta con el script oficial, ambiente Calidad:
  `tsx scripts/firebird-credential-encrypt.ts --org0=04 --org1=<clave> --environment=CALIDAD --apply --confirm-quality=SII-ISSSSPEA "BAK_FirebirdOrganicaCredential_20261110"`
- Secretos cifrados con `FIREBIRD_CATALOG_MASTER_KEY` del ambiente; las contraseñas no se
  registran en este documento.
- Respaldo previo: `dbo.BAK_FirebirdOrganicaCredential_20261110` (4 filas originales).

## Verificación

Catálogo en Calidad: 8 filas activas (24, 26, 56, 57, A2, B0, B1, B2).

Conexión real a Firebird por cada entidad (lease del catálogo + `SELECT CURRENT_USER`):

| Orgánica | Resultado |
|---|---|
| 04/24 | OK — usuario `DT_04_24` |
| 04/A2 | OK — `DT_04_A2` |
| 04/B1 | OK — `DT_04_B1` |
| 04/B2 | OK — `DT_04_B2` |
| 04/56 | OK — `DT_04_56` |
| 04/57 | OK — `DT_04_57` |
| 04/B0 | OK — `DT_04_B0` |
| 04/26 | OK — `DT_04_26` |

Esto confirma que los usuarios existen en Firebird con su contraseña y que el rol
`R_DETERMINA` es aceptado.

## Observaciones

- `ORGANICA_1` tiene **dos descripciones para 56** (F.O.G.A.P.R.O. y Sría. Ejecutiva
  Sistema Anticorrupción) y **dos para 57** (Fundación p/Excelencia Educativa y UTMA);
  no bloquea la credencial, pero conviene revisar la duplicidad con DELPHI.
- **Producción** sigue con solo 4 credenciales (24, A2, B1, B2); las 4 nuevas deberán
  publicarse allá cuando el usuario lo autorice.

## Rollback

Eliminar las 4 filas nuevas (`Org1 IN ('26','56','57','B0')`) o restaurar la tabla desde
`dbo.BAK_FirebirdOrganicaCredential_20261110`.