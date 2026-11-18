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