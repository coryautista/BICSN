# Registro: migracion UNITI y usuarios Entidad en Calidad

## Estado

**COMPLETADO EN CALIDAD** el `2026-10-26`. Produccion no autorizada.

## Objetivo

Replicar para UNITI (`04/B1/01/01`) el flujo aplicado a IAPEMI: catalogo
versionado `2026-A`, categorias, afiliados, relaciones con historicos,
usuarios del portal Entidad, verificacion e idempotencia.

## Fuente

```text
docs/categoriaPuesto/UNITI (4).xlsxPLANTILLA 2027 (1).xlsx
```

| Evidencia        | Valor                                                              |
| ---------------- | ------------------------------------------------------------------ |
| SHA-256          | `A2785CCF8C5165719A9125E9EB9F7A9BFC2564B804C0D2F5EB1BC42D28CC729E` |
| Entidad          | UNITI (hoja `TABULADOR!B6`)                                        |
| Vigencia visible | `2026-06-30`                                                       |
| Corte            | `2026-10-12`                                                       |
| Version          | `2026-A` oficial `2026-01-01`                                      |
| Categorias       | 4: `70AA`, `85C`, `80C`, `20D`                                     |
| Personas         | 10 (CURP/RFC completos, sin duplicados)                            |

Hashes logicos: categorias
`FCAD6A9BFC5277260DF36270B7D3B2C374EC12C15CD5DF45CB03A8850B1FB233`,
asignaciones
`AA480D43F13350EACB584636A265B2362C933E77A8CFCAC392834E902ACB9727`.

## Decisiones autorizadas

- Catalogo `2026-A` pese al nombre "PLANTILLA 2027" (fechas internas 2026).
- Categorias de CONFIANZA con 60% de cotizacion: excepcion autorizada, se
  persiste tal cual (la plantilla sugiere minimo 70%).
- NSS de 10 digitos de una persona conservado exactamente, sin rellenar ceros.
- Ayudas `-`/vacio interpretadas como 0.
- Categorias repetidas en el tabulador deduplicadas solo cuando sus valores
  normalizados coinciden; la fila residual 88 (`A` sin importes) se ignora.
- Relacion laboral tomada del tabulador (las formulas de `BASE INFORMACION`
  no traen resultado almacenado).
- Correos distintos para las dos cuentas (evita login ambiguo por correo).

## Ejecucion

Scripts: `scripts/migrate-uniti-catalogo-calidad.ts`,
`scripts/migrate-uniti-afiliados-calidad.ts` y verificador
`scripts/verify-uniti-calidad.ts`. Patron IAPEMI: transaccion SERIALIZABLE,
`SET XACT_ABORT ON`, `sp_getapplock`, preview con rollback, confirmacion
`--confirm-quality=SII-ISSSSPEA` y referencia de respaldo obligatoria.

Respaldo logico usado (previo a la carga):

```text
C:\Users\Cory GTX\Documents\script-25-10-26_3.sql
SHA-256 1911E9C4C1B4F089F86560DC7AB423E187AA51203DAFC577313EE1A8461C3DB6
Generado 2026-10-25 22:41 contra SII-ISSSSPEA (incluye carga IAPEMI).
```

Resultado:

| Evidencia                                     |                                Resultado |
| --------------------------------------------- | ---------------------------------------: |
| Catalogo UNITI `2026-A` (id 10002)            |                                        1 |
| Categorias persistidas                        |                                        4 |
| Categorias unicas                             |                                        4 |
| Afiliados creados                             |                                       10 |
| AfiliadoOrg `04/B1/01/01`                     |                                       10 |
| Relaciones afiliado-categoria                 |                                       10 |
| Historicos `BOOTSTRAP UNITI 2026-A AFILIADOS` |                                       10 |
| Relaciones fuera de organica                  |                                        0 |
| Categorias invalidas                          |                                        0 |
| Reejecucion (idempotencia)                    | 10 `YA_EXISTE_SIN_CAMBIOS`, 0 escrituras |
| Firebird / Movimiento / nomina                |                           No modificados |

Verificador final: `UNITI_CALIDAD_VERIFICACION_OK` (hash de archivo fuente
coincide con el catalogo).

Firebird: credencial `DT_04_B1` verificada
(`FIREBIRD_ORGANICA_CREDENTIALS_VERIFY_OK`,
`FIREBIRD_CATALOG_CONNECTION_OK` lectura a `/db/db/dbQna1426.fdb`).

## Usuarios Entidad

| Usuario             | Rol sistema        | Tipo funcional      | Correo                            |
| ------------------- | ------------------ | ------------------- | --------------------------------- |
| `Captura_UNITI`     | `Capturista`       | Captura_Entidad     | `administracion2@uniitags.edu.mx` |
| `Responsable_UNITI` | `JefeDepartamento` | Responsable_Entidad | `administracion@uniitags.edu.mx`  |

Titular de ambas: `FRANCISCO JAVIER VALDES REYES` (hoja `USUARIOS`).
Alcance `04/B1/01/01`, rol unico por cuenta, `isEntidad=1`.

Login verificado contra Calidad (`POST /v1/auth/login`):

| Usuario             | Login | Roles              | Entidades | Organica (claims) |
| ------------------- | ----- | ------------------ | --------- | ----------------- |
| `Captura_UNITI`     | OK    | `Capturista`       | `true`    | `04/B1/01/01`     |
| `Responsable_UNITI` | OK    | `JefeDepartamento` | `true`    | `04/B1/01/01`     |

Contrasenas en archivo local fuera del repositorio:

```text
C:\Users\Cory GTX\Documents\BICSN-CALIDAD-USUARIOS-UNITI.txt
```

El portal admin (`/v1/auth/admin/login`) sigue vetado para estas cuentas
(requiere `04/24`).

## Pendientes

1. ~~Desplegar el backend corregido en Calidad~~: completado el `2026-10-26`
   (`subir.bat calidad`, artefacto `BICSN-calidad-20261026T050335Z.tar.gz`,
   commit `cfeae6a`, `/health` 200, contenedor Produccion sin cambios).
   Verificado: `GET /v1/categoria-puesto-org/me` con token `Captura_UNITI`
   devuelve exactamente las 4 categorias de `04/B1/01/01` (el alcance
   alfanumerico `B1` resuelve sin `ORGANICA_SCOPE_REQUIRED`).
2. Prueba funcional completa en el frontend Entidad con ambas cuentas (el
   frontend sigue sin publicarse por Pageant/llave en `des@10.20.1.90`).
3. Produccion solo con autorizacion explicita, preview y respaldo propios.
