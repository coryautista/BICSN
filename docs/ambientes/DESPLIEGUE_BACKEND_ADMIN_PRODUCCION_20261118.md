# Despliegue a Produccion: backend BICSN + Admin — 2026-11-18

## Artefactos

| Componente | Artefacto | Firebird |
|---|---|---|
| Backend | `BICSN-produccion-20261118T061923Z.tar.gz` | **AFILIADOS** (seleccion explicita) |
| Admin front | `generar-deploy-rar.bat produccion` (imagen `iss-f-administrador:prod`) | n/a |

## Contenido desplegado

### Backend (commits `301bfd7`, `7ae97fa`, `5ba2ff0`)

- QNA con organicas alfanumericas: `normalizeOrganica` controlado (400) y patrones de
  rutas/esquemas `^[A-Za-z0-9]{1,2}$` (caso IAPEMI `04/A2/01/01`).
- Aplicacion BD: `normalizarOrganicaEntrada` en `AP_P_APLICAR`, `AP_DN_APLICAR` y
  `EBI2_RECIBOS_AP`; `handleLiquidacionQnaError` mapea `DomainError` con su status.
- Titulos de poliza renombrados: `CUENTA DE AHORRO INDIVIDUAL PARA EL RETIRO` y
  `PRESTAMOS A MEDIANO PLAZO`.

### Admin front (commits `069d14e`, `f461c77`, `1b45505`)

- Combos con clave de organica (`04 - <nombre>`, `0424 - ISSSSPEA`).
- Poliza: entidad bajo cada titulo de fondo, `Poloiza de Diario No. (  )` anotable,
  Exportar PDF con `html2canvas-pro` (oklch de Tailwind v4).
- Estado de Cuenta de Fondos: renombrado, Excel formateado sin filas Nota/Suma
  atribuible/Diferencia, PDF con logo, Gran Total de Aportaciones y Retenciones como
  suma (719,921.87), etiqueta `1a QNA NOV 2026` y tipografia mayor en PDFs.

## Verificacion

- Preflight produccion read-only: `PRODUCTION_PREFLIGHT_READONLY_OK` (`firebirdOk: true`).
- `/health` API prod (9090): 200.
- Admin prod `/login` (80): 200; contenedor `iss-f-administrador-prod` arriba.
- Build backend contiene `normalizarOrganicaEntrada` y el titulo nuevo de SAR.
- Build Admin contiene `ESTADO DE CUENTA CON FONDOS` y `html2canvas-pro`.

## Rollback

| Componente | Referencia |
|---|---|
| Backend | artefacto anterior `BICSN-produccion-20261117T030227Z.tar.gz` (commit `bd358ea`) |
| Admin | `iss-f-administrador:prod-rollback-20261117` (`7ca798dbee93`) |

## Pendiente de validacion del usuario (Produccion)

1. `Responsable_IAPEMI`: aplicar QNA (organica `A2`) y verificar que la aplicacion BD
   completa sin 500.
2. Poliza Aportacion-Retencion: titulos nuevos y Exportar PDF.
3. Estado de Cuenta de Fondos: Excel y PDF con logo.
4. Aportaciones y Retenciones: Gran Total 719,921.87 y etiqueta de quincena.