# Publicacion de codigo a Produccion — 2026-11-27

## Artefactos

| Componente | Artefacto | Firebird |
| --- | --- | --- |
| Backend BICSN | `BICSN-produccion-20261127T062616Z.tar.gz` | **AFILIADOS** |
| Admin front | `generar-deploy-rar.bat produccion CONFIRMAR-PRODUCCION` | n/a |
| Entidad front | `ISS-F-Entidad-produccion-20261127-002958.rar` | n/a |

## Contenido

Backend: historial limitado a AL/BA/CS con fecha de aplicacion; polizas con cuentas de
moratorios derivadas de la propia poliza e importes en cero; reporte de revision con saldo
anterior provisional en cero y endpoint de regeneracion de conceptos faltantes; aplicar
movimientos informa `reporteRevisionPendiente` sin fallar; sincronizacion de interno y relacion
vigente al aplicar altas; organicas alfanumericas en QNA y aplicacion BD.

Admin: combos por clave de organica, poliza con entidad bajo el titulo y numero anotable, PDF
con `html2canvas-pro`, Estado de Cuenta de Fondos (Excel y PDF con logo), Gran Total como suma,
historial con fecha de aplicacion, sin "Ver detalle", login de 128 caracteres.

Entidad: login de 128 caracteres, identidad solo de la captura activa, carga de documentos con
CURP manual, RFC base derivado de la CURP, aviso de reporte de revision pendiente, historial con
fecha de aplicacion.

## Verificacion

- Preflight Produccion read-only: `PRODUCTION_PREFLIGHT_READONLY_OK` (`firebirdOk: true`).
- Destino Firebird: **AFILIADOS** (seleccion explicita). `QNA1326` **no existe**; queda
  documentado para no volver a solicitarlo.
- API Produccion `/health` = 200. En el build se verifican `reporteRevisionPendiente`,
  `SEGMENTO_ABONO_MORATORIOS`, `regenerarReporteRevisionService` y
  `asegurarVigentePorAltaAplicada`.
- Admin Produccion `/login` = 200; el bundle contiene `ESTADO DE CUENTA CON FONDOS`, la
  comparacion numerica de organicas y `maxLength:128`.
- Entidad Produccion `/` = 200; el bundle contiene `curpExpediente` y `maxLength:128`.

## Rollback

| Componente | Referencia |
| --- | --- |
| Backend | artefacto previo `BICSN-produccion-20261118T061923Z.tar.gz` |
| Admin | `iss-f-administrador:prod-rollback-20261127` (`7c33e89735bb`) |
| Entidad | `fisn:prod-rollback-20261127` (`1fcbb02d1c4f`) |

## Categorias de IAPEMI (migracion previa al despliegue)

- Catalogo **10005** creado en Produccion copiando el catalogo IAPEMI de Calidad (id 1 en
  Calidad, que no se puede reutilizar porque en Produccion el 1 es de ISSSSPEA).
- **25** categorias `04/A2` migradas: 22 ligadas al catalogo 10005 y 3 legacy con catalogo NULL
  (`50181`-`50183`), conservando ids.
- Ensayo con ROLLBACK y COMMIT; comparacion contra Calidad sin diferencias.
- Script: `scripts/migrar-categorias-iapemi-produccion.sql`.

## Regla de ambientes (aprobada por el usuario)

Se migra **configuracion** (catalogos, categorias, usuarios y credenciales Firebird).
**No se migran** afiliados, relaciones organicas, relaciones vigentes, movimientos aplicados ni
bitacoras de QNA: se recapturan o se generan de forma independiente en cada ambiente.