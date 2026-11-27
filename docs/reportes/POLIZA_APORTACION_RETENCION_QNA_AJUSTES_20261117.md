# Ajustes de la poliza Aportacion-Retencion QNA — 2026-11-17

## Alcance

Pantalla `bitacora/SeccionMedia/Afiliacion/Reportes` (front Administrador) y titulos de
la poliza (backend). No hubo cambios de datos ni migraciones.

## Cambios

### 1. Combos de organicas

`ReportesAfiliacion.tsx`:

- Tipo entidad: `04 - <nombreOrganica>`.
- Entidad: `<claveOrganica0><claveOrganica1> - <descripcion>`, por ejemplo `0424 - ISSSSPEA`
  o `0423 - ISSEA`. El `value` de las opciones no cambia.

### 2. Titulos de los fondos (backend)

`PolizaAportacionRetencionQnaRepository.ts`, mapa `SECCIONES` (las claves `SAR` y `PMP`
se conservan; solo cambia el texto mostrado):

| Clave | Antes | Despues |
|---|---|---|
| `SAR` | SISTEMA DE AHORRO PARA EL RETIRO | CUENTA DE AHORRO INDIVIDUAL PARA EL RETIRO |
| `PMP` | FONDO DE PRESTAMOS A MEDIANO PLAZO | PRESTAMOS A MEDIANO PLAZO |

### 3. Nombre de la entidad bajo cada titulo

`PolizaHoja.tsx` recibe la prop `entidad`; `PolizaAportacionRetencionQnaReport` la
propaga y `ReportesAfiliacion` la calcula con la lista de entidades ya cargada
(`organicas1.find(o => o.claveOrganica1 === org1)?.descripcion`). Se imprime centrada
bajo el titulo de cada fondo.

### 4. Numero de poliza anotable

`PolizaHoja.tsx`: `Poliza de Diario No. ( )` paso a
`Poliza de Diario No. ( <16 espacios no separables> )`. Los espacios normales colapsan
en HTML y no se verian en el PDF; con `\u00A0` el hueco se conserva en pantalla y en la
captura.

### 5. Exportar PDF de la poliza (correccion de error)

Sintoma: "Exportar PDF" fallaba en Pólizas Aportacion-Retencion y no descargaba nada.

Causa: el front usa Tailwind v4, cuyos colores se resuelven a `oklch(...)`.
`html2canvas@1.4.1` no soporta esa funcion de color y lanza excepcion al capturar el DOM.
La poliza de diario no fallaba porque exporta HTML estatico con colores hex
(`exportar-html-pdf.ts`), no el DOM con clases Tailwind.

Solucion: dependencia **`html2canvas-pro`** (API equivalente, soporta `oklch`), usada solo
en `poliza-aportacion-retencion-qna.pdf.ts`. El exportador compartido (`html2canvas`) se
deja igual porque ya funciona.

## Evidencia

- Backend: `npx tsc --noEmit` sin errores; `SECCIONES` con los titulos nuevos.
- Front: `npm run typecheck` y `eslint` sin hallazgos; `html2canvas-pro` en `package.json`.
- Pendiente de validacion funcional en Calidad: exportar PDF de una poliza aplicada,
  verificar titulos con entidad, hueco del numero y combos `0424 - ISSSSPEA`.

## Despliegue

| Componente | Ambiente | Estado |
|---|---|---|
| Backend BICSN (titulos) | Calidad | desplegado |
| Admin front (poliza/combos/PDF) | Calidad | desplegado |

Produccion: pendiente de autorizacion explicita.

## Riesgo / deuda

- `html2canvas-pro` es una dependencia nueva de comunidad; si un build no pudiera
  descargarla, aplicaria el plan B (convertir `oklch` a `rgb` en runtime sin dependencia).
## Ajustes 2026-11-23

### 1. Combo Entidad en orden numerico

`ReportesAfiliacion.tsx` ordena las entidades por `claveOrganica1` con comparacion numerica
(`localeCompare(..., { numeric: true })`), por lo que el combo muestra 04, 23, 24, ... en lugar
de orden alfabetico por descripcion. El valor enviado al backend no cambia.

### 2. Cuentas de intereses moratorios en la poliza

El procedimiento legado no devuelve las cuentas de intereses moratorios cuando su importe es
cero; la poliza debe mostrarlas igual (mismo criterio que el sistema anterior). En
`PolizaAportacionRetencionQnaRepository.ts` se agregan, solo si el procedimiento no las trae:

| Seccion | Cargo | Abono |
|---|---|---|
| FONDO DE AHORRO | `1122-05-150-04024` (INTERESES MORATORIOS) | `2191-150-01-04024` (MORATORIOS) |
| FONDO DE VIVIENDA | `1122-05-276-04024` (INTERESES MORATORIOS) | `2191-276-02-04024` (MORATORIOS) |

Los importes se insertan en cero, por lo que los totales no cambian. Si el procedimiento ya
devuelve una partida con "MORATOR" en el nombre, no se duplica. Las secciones SAR,
PRESTACIONES y PMP no reciben cuentas nuevas porque el sistema anterior no las mostraba.

**Supuesto a confirmar con Contabilidad:** se reutilizan los codigos contables del ejemplo
legado (150 para ahorro y 276 para vivienda, con sufijo 04024 de la organica). Si el catalogo
contable cambia por entidad o vigencia, basta ajustar la constante `CUENTAS_MORATORIOS`.

### 3. Importes vacios en cero

`PolizaHoja.formatearMonto` muestra `0.00` cuando el importe es nulo, de modo que ninguna celda
de CARGO/ABONO queda en blanco. Se aplica a pantalla y al PDF (el PDF captura el mismo DOM).

### Evidencia

- `npm run test:reportes:poliza` -> `POLIZA_APORTACION_RETENCION_QNA_TESTS_OK`, con casos nuevos:
  moratorios sintetizados en ahorro y vivienda, totales intactos y no duplicacion cuando el
  procedimiento ya trae moratorios.
- Backend `tsc --noEmit` y Admin `typecheck`/`eslint` sin errores.
- Deploy Calidad: backend `BICSN-calidad-20261123T031010Z.tar.gz` (constante presente en dist) y
  Admin con `INTERESES MORATORIOS` y la comparacion numerica en el chunk de Reportes.


## Cuentas de moratorios derivadas de la poliza (2026-11-27)

Antes las dos filas de moratorios usaban cuentas fijas terminadas en `04024` (sufijo de
ISSSSPEA), lo que habria mostrado la entidad equivocada en polizas de otras organicas.

Ahora la cuenta se **deriva de las cuentas que el procedimiento ya devuelve** para esa poliza:

- cargo: `1122-05-<fondo>-<entidad>`
- abono: `2191-<fondo>-<segmento>-<entidad>`

`<fondo>` y `<entidad>` se toman de una partida existente (posiciones 3 y 4 de la cuenta), y
`<segmento>` es `01` para ahorro y `02` para vivienda, segun la estructura del sistema
anterior. Si la poliza no trae cuentas de origen, **no se inventan** filas de moratorios.

Pruebas agregadas en `test:reportes:poliza`: entidad distinta a ISSSSPEA conserva su sufijo y
sin cuentas de origen no se generan filas.
