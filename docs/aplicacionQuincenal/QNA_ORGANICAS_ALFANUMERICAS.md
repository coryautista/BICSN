# QNA con organicas alfanumericas (IAPEMI A2)

## Sintoma (Calidad, 2026-11-17)

`POST /v1/liquidaciones-qna/orquestar` con el usuario `Responsable_IAPEMI` fallaba con
HTTP 500 y log `Error no controlado en liquidacion QNA`:

```
Error: QNA_ORGANICA_INVALIDA
  at normalizeOrganica (CreateAndPromoteQnaCandidateCommand.js:80)
```

## Causa

El usuario IAPEMI tiene ambito organico `04 / A2 / 01 / 01` (organica1 = `A2`).

- `OrganicaScopePolicy` acepta claves alfanumericas (`[A-Z0-9]{2}`), por lo que `A2` pasa.
- `CreateAndPromoteQnaCandidateCommand.normalizeOrganica` exigia solo digitos (`\d{2}`)
  y lanzaba `QNA_ORGANICA_INVALIDA` con `Error` generico (sin statusCode) -> 500.
- Ademas, los esquemas JSON de las rutas y el Zod de `liquidacionQna.schemas.ts`
  limitaban las organicas a `\d{1,2}`/`\d{2}`, lo que habria rechazado `A2` en el body.
- En Calidad solo existian snapshots de `04/24`; A2 es el primer ambito alfanumerico.

## Cambios

- `CreateAndPromoteQnaCandidateCommand.normalizeOrganica`: usa `normalizeClaveOrganica`
  (trim + mayusculas + pad a 2) y valida `^[A-Z0-9]{2}$`; los valores invalidos ahora
  producen `LiquidacionQnaError` `QNA_ORGANICA_INVALIDA` con **HTTP 400** (error controlado).
- `liquidacionQna.routes.ts` y `liquidacionQna.applied.openapi.ts`: patrones de organicas
  relajados a `^[A-Za-z0-9]{1,2}$` (orquestar, oficial-actual, applied y openapi).
- `liquidacionQna.schemas.ts`: `organica` acepta `^[A-Za-z0-9]{1,2}$`.

## Evidencia

Prueba unitaria `npm run test:qna:organicas-alfanumericas` -> `QNA_ORGANICAS_ALFANUMERICAS_OK`:

- normaliza `04`, `4`, `A2`, ` a2 `, `B0`;
- `ZZZ`, `A2B`, vacio -> `QNA_ORGANICA_INVALIDA` 400;
- el comando entrega `organica1='A2'` al repositorio sin error.

Captura read-only `npm run verify:qna:captura:alfanumerica` (Calidad, `04/A2/01/01`, Q20-2026):

```
periodo: 2026, hipProcedure: AP_S_HIP_QNA
AHORRO 31 registros totalA2 23187.51
VIVIENDA 31 registros totalA2 5410.40
PRESTACIONES 31 registros totalA2 83268.37
CAIR 31 registros totalA2 6183.39
snapshotsAntes=7 snapshotsDespues=7 (sin escrituras)
QNA_CAPTURA_ALFANUMERICA_OK
```

## Despliegue

| Ambiente | Artefacto |
|---|---|
| Calidad | `BICSN-calidad-20261117T150815Z.tar.gz` (captura QNA) y `BICSN-calidad-20261117T165029Z.tar.gz` (aplicacion BD; helper presente en dist, rutas relajadas, health 200) |

Produccion: pendiente de autorizacion explicita.

## Notas

- Si la captura de un ambito alfanumerico no devuelve las diez fuentes completas, el
  orquestar fallara con `QNA_CANDIDATO_AUTOMATICO_INCOMPLETO` (tema de datos, no de codigo).
## Segundo punto de falla: aplicacion BD (AP_P_APLICAR)

Tras corregir la captura QNA, el `orquestar` de IAPEMI respondio 200 pero la aplicacion
(`POST /v1/afiliado/aplicar-bdisssspea-qna`) devolvio 500 en 26 ms sin ejecutar Firebird.

Causa: `AfiliadoBdiSspeaFirebirdService` validaba org0/org1 con `^\d{2}$` en
`ejecutarAP_P_APLICAR` (y lo mismo en `ejecutarAP_DN_APLICAR` y `ejecutarEBI2_RECIBOS_AP`).
El throw ocurria antes del `try`, por lo que no habia log de error; el handler respondia 500.

Cambios:

- Helper exportado `normalizarOrganicaEntrada(valor, label)`: trim + mayusculas + pad y valida
  `^[A-Z0-9]{1,2}$`; invalido -> `BadRequestError` (400). Usado en las tres funciones.
- `handleLiquidacionQnaError` ahora mapea cualquier `DomainError` (incluye `BadRequestError`)
  con su `statusCode`, de modo que un parametro invalido responde 400 con mensaje.
- Schema de `aplicar-bdisssspea-qna`: organicas `^[A-Za-z0-9]{1,2}$`.

Evidencia: `npm run test:afiliado:bdisspea:organicas` -> `AFILIADO_BDISSPEA_ORGANICAS_OK`
(04/4/A2/` a2 `/B0 validos; ZZZ/A2B/vacio -> 400); `test:qna:organicas-alfanumericas`,
`test:liquidacion-qna` y `test:liquidacion-qna:capture` en verde; `tsc --noEmit` sin errores.
Objetos Firebird verificados en `dbQna1426.fdb`: `AP_P_APLICAR`, `AP_DN_APLICAR` y
`EBI2_RECIBOS_AP` existen (mismos del legacy que opera A2).
