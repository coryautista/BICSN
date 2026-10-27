# Registro: migracion AMOVEA y usuarios Entidad en Calidad

## Estado

**COMPLETADO EN CALIDAD** el `2026-10-26`. Produccion no autorizada.

## Objetivo

Replicar para AMOVEA (`04/B2/01/01`) el flujo de catalogo versionado,
categorias, afiliados, relaciones con historicos, usuarios del portal Entidad,
verificacion e idempotencia.

## Fuente

```text
docs/categoriaPuesto/AMOVEA ISSSSPEA OCTUBRE 2026..xlsx
```

| Evidencia         | Valor                                                              |
| ----------------- | ------------------------------------------------------------------ |
| SHA-256           | `9B199DBCD978B439449987FCAA8E141F5D3F7EE93C5ED58A8C97AEF369CE6291` |
| Entidad           | AGENCIA DE MOVILIDAD DEL ESTADO DE AGUASCALIENTES (`TABULADOR!B6`) |
| Vigencia visible  | `2026-08-01`                                                       |
| Corte             | `2026-10-12`                                                       |
| Version           | `2026-A` oficial `2026-01-01`                                      |
| Categorias        | 25 unicas, sin duplicados                                          |
| Personas          | 110 (CURP/RFC completos, sin duplicados)                           |
| Categorias usadas | 21 (4 sin asignacion, conservadas por ser tabulador oficial)       |

Hashes logicos: categorias
`3A42820A809BC948B5E065B0E489532570F4A0B34B108A1E7D12EA33B8CF2FA6`,
asignaciones
`8E3DA2D82437D45712A704CD34F732BE7FA11DC5823D56F45EDDA873B67E3AED`.

## Decisiones autorizadas

- Catalogo `2026-A` con vigencia oficial `2026-01-01`.
- 11 categorias de CONFIANZA con 60% de cotizacion: se persisten tal cual
  (la plantilla sugiere minimo 70%).
- NSS conservados exactamente:
  - 9 de 10 digitos.
  - 94 de 11 digitos.
  - 7 con prefijo literal `´` (U+00B4) y 11 digitos.
  - Sin relleno, truncamiento ni correccion.
- Ayudas vacias o `-` interpretadas como 0; conciliacion total y cotizacion
  validada en las 25 categorias.
- Usuarios con datos genericos temporales acordados para reemplazo posterior.

## Ejecucion

Scripts: `scripts/amovea-source.ts` (fuente y validaciones),
`scripts/migrate-amovea-calidad.ts` (`--stage=catalog|people`),
`scripts/verify-amovea-calidad.ts` y
`scripts/create-usuarios-amovea-calidad.ts`. Patron: transaccion SERIALIZABLE,
`SET XACT_ABORT ON`, `sp_getapplock`, preview con rollback, confirmacion
`--confirm-quality=SII-ISSSSPEA` y respaldo verificado por SHA-256 y contenido.

Respaldo logico (previo a la carga, incluye UNITI):

```text
C:\Users\Cory GTX\Documents\script-25-10-26_4.sql
SHA-256 56E8BCA249D37610581A1765D51732ABD735E2CB596322DB332F1E96B9ADF44D
Generado 2026-10-25 23:48 contra SII-ISSSSPEA (UTF-16LE).
```

Resultado:

| Evidencia                                      |                                 Resultado |
| ---------------------------------------------- | ----------------------------------------: |
| Catalogo AMOVEA `2026-A` (id 10003)            |                                         1 |
| Categorias persistidas / unicas                |                                     25/25 |
| Afiliados creados                              |                                       109 |
| AfiliadoOrg `04/B2/01/01`                      |                                       109 |
| Relaciones afiliado-categoria                  |                                       109 |
| Historicos `BOOTSTRAP AMOVEA 2026-A AFILIADOS` |                                       109 |
| Personas excluidas                             |                              1 (fila 119) |
| Relaciones fuera de organica                   |                                         0 |
| Categorias invalidas                           |                                         0 |
| Reejecucion (idempotencia)                     | 109 `YA_EXISTE_SIN_CAMBIOS`, 0 escrituras |
| Firebird / Movimiento / nomina                 |                            No modificados |

Verificador final: `AMOVEA_CALIDAD_VERIFICACION_OK` (hash de archivo fuente
coincide con el catalogo).

### Exclusion autorizada (fila 119)

La persona de la fila 119 (`afi.Afiliado` id 18) ya
tenia una afiliacion activa en `04/24/01/01`. El indice filtrado
`UX_AfiliadoOrg_unoActivoPorAfiliado` permite un solo `AfiliadoOrg` activo por
persona, por lo que se excluyo de la carga AMOVEA sin modificar su afiliacion
existente. Para incorporarla se requiere decision de negocio y mover o
reemplazar su afiliacion.

## Usuarios Entidad (temporales)

| Usuario              | Nombre temporal              | Rol sistema        | Correo temporal                       |
| -------------------- | ---------------------------- | ------------------ | ------------------------------------- |
| `Captura_AMOVEA`     | `USUARIO CAPTURA AMOVEA`     | `Capturista`       | `captura.amovea@temporal.invalid`     |
| `Responsable_AMOVEA` | `USUARIO RESPONSABLE AMOVEA` | `JefeDepartamento` | `responsable.amovea@temporal.invalid` |

Los correos usan el dominio reservado `.invalid` (no entregable). El script de
alta es idempotente: al reejecutarlo con nombre y correo definitivos actualiza
las mismas cuentas sin duplicarlas.

Contrasenas en archivo local fuera del repositorio:

```text
C:\Users\Cory GTX\Documents\BICSN-CALIDAD-USUARIOS-AMOVEA.txt
```

Login verificado contra Calidad (`POST /v1/auth/login`) y alcance organico
(`GET /v1/categoria-puesto-org/me`):

| Usuario              | Login | Roles              | Entidades | Organica      | Categorias visibles |
| -------------------- | ----- | ------------------ | --------- | ------------- | ------------------: |
| `Captura_AMOVEA`     | OK    | `Capturista`       | `true`    | `04/B2/01/01` |                  25 |
| `Responsable_AMOVEA` | OK    | `JefeDepartamento` | `true`    | `04/B2/01/01` |                  25 |

## Credencial Firebird `04/B2` en Calidad

Registrada el `2026-10-26` en `config.FirebirdOrganicaCredential` de
`SII-ISSSSPEA`, despues de preview aprobado. La contrasena se cifro con
`FIREBIRD_CATALOG_MASTER_KEY` de Calidad y no se guardo en el repositorio, logs
ni documentacion.

| Campo             | Valor                  |
| ----------------- | ---------------------- |
| Organica          | `04/B2`                |
| Usuario Firebird  | `DT_04_B2`             |
| Rol operativo     | `R_DETERMINA`          |
| Rol Entidad       | `R_DETERMINA`          |
| Secreto cifrado   | 43 bytes               |
| Activa            | Si                     |
| Fecha de alta     | `2026-10-26T23:40:54Z` |
| Fecha de rotacion | Sin rotacion           |

Evidencia de verificacion:

- `FIREBIRD_ORGANICA_CREDENTIALS_VERIFY_OK`: fila activa y descifrable.
- `FIREBIRD_CATALOG_CONNECTION_OK` contra `/db/db/dbQna1426.fdb`:
  `connected=true`, `organicaReadable=true`, `ORGANICA_1` con 1 fila.
- Prueba de solo lectura; no se imprimieron secretos.

## Pendientes

1. Reemplazar los datos temporales de ambas cuentas por nombre y correo
   definitivos (mismo script, actualiza en sitio).
2. Resolver con negocio el caso de la fila 119.
3. La credencial `04/B2` ya se registro en Produccion sobre `AFILIADOS`
   (`2026-10-26`, evidencia en `docs/ALTA_CREDENCIALES_FIREBIRD.md`). Falta el
   despliegue autorizado del catalogo, afiliados y usuarios AMOVEA en Produccion.
4. Produccion del catalogo solo con autorizacion explicita, preview y respaldo
   propios.
