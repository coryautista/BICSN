# Reportes administrativos de afiliacion por organica (2026-11-13)

## Objetivo

Agregar a Administrador dos reportes de **solo lectura** con selector de orgánica,
basados en las pantallas de Entidad `dependencia/aportaciones-proceso` y
`dependencia/historial/movimientos`, **sin** sincronización de periodo, aplicación de
QNA, orquestación, seguimiento ni líneas de captura.

Ubicación: `bitacora/SeccionMedia/Afiliacion/Reportes` (dos opciones nuevas).

## Acceso tecnico Firebird (DES)

Administrador usa el usuario técnico `DES`, no credenciales por entidad.

- `src/db/firebird.ts`: `runWithTechnicalFirebird(fn)` (AsyncLocalStorage).
  - En modo técnico `connectOptionsFor` usa `config.firebird.user/role`.
  - `scopeKey` agrega prefijo `TECH|` para no mezclar conexiones.
  - Solo las rutas nuevas de reporte habilitan el modo; los flujos de Entidad no cambian.
- Las rutas exigen `requireAuth + requireRole('admin')`.

## Endpoints (solo lectura)

| GET | Descripción |
|---|---|
| `/v1/reportes/afiliacion/contexto` | Entidad, `qnaVigente` (AP_G_APLICADO_TIPO) y opciones de periodo |
| `/v1/reportes/afiliacion/aportaciones-proceso` | 7 aportaciones + 3 retenciones, resúmenes oficiales y detalles |
| `/v1/reportes/afiliacion/historial-movimientos` | Historial por periodo/búsqueda/página (`HISTORIAL_MOVIMIENTOS_QUIN_IND`) |

- Orgánica 2 y 3 fijas en `01/01`.
- `periodo` QQAA explícito. **QNA aplicada vs en proceso** se decide con `afec.BitacoraAfectacionOrg` (último registro):
  `TERMINADO` o `APLICAR`/`PENDIENTE` → información **histórica** (`HISTORICO_SQL`); en otro caso → cálculo vivo (`CALCULO_VIVO`).
  Las retenciones también usan históricos (`retenciones.*Historico`) cuando la QNA está aplicada; antes solo consultaban Firebird y podían no cargar.
- Regla de fuente
  (mismo comportamiento que Entidad). Detalle por concepto disponible para consulta y PDF.
- No se invoca `/aplicaciones-qna/sincronizar-periodo-trabajo` ni ninguna operación de escritura.

## Front Administrador

- `ReportesAfiliacion.tsx`: opciones **Aportaciones y Retenciones** e Historial de movimientos.`r`n- Ambos reportes usan el **año y quincena de la cabecera**; no duplican el selector de periodo.`r`n- Retenciones: los totales por concepto se calculan con los agregados oficiales y, si no vienen, con la suma de los prestamos (total/cantidad), como en Entidad.
- Componentes nuevos con su propio selector de periodo (desde `contexto`).
- PDF en ambos reportes:
  - Aportaciones y Retenciones: diseno equivalente al de Entidad (tarjetas de totales y tablas Concepto/Monto).
  - Historial: **todas las páginas del filtro** (pageSize 500), con encabezado de entidad,
    orgánica, periodo y búsqueda.
- `exportar-html-pdf.ts`: exportación paginada con jsPDF + html2canvas (no usa la utilidad
  previa con `forEach` sin `await`).

## Validacion

- Backend `npm run build`; Admin `typecheck`, `eslint` y `build`.
- En Calidad: contexto/aportaciones/historial 200 con un usuario admin; se probo una
  entidad **sin credencial Firebird** para confirmar el uso de la conexión técnica.
- Regresión: Póliza y Revisión por Afiliado intactos; no se modifican menús de BD.

## Pendiente

- Publicación en Producción (backend con destino `AFILIADOS` y Admin) previa autorización.
## Busqueda de nombre exacto en ORG_PERSONAL (por registro del grid)

- Endpoint `GET /v1/reportes/afiliacion/organica-personal?org0&org1&nombre`.
  - Coincidencia **exacta** contra `PERSONAL.FULLNAME` (espacios colapsados, mayusculas).
  - Solo filas `ORG_PERSONAL.ACTIVO = 'A'` de la orgánica seleccionada.
  - Lectura con el usuario técnico `DES`; sin escrituras.\n- La búsqueda cubre **todas las orgánicas** (no depende de la entidad seleccionada).
- Front (`HistorialMovimientosReport`): el grid consulta la **QNA seleccionada en la cabecera** (año/quincena) y muestra sus movimientos. Solo en filas de **ALTA** (`CVE_MOVIMIENTO='AL'`) aparece el botón **Buscar duplicados**, que consulta el **nombre exacto** de ese registro en ORG_PERSONAL (todas las orgánicas), excluyendo el interno de la propia fila, abre un modal con Interno, Empleado, RFC, CURP, Nombre, Orgánica, Sueldo y Estatus, y permite exportar el listado a PDF.
- Objetivo: detectar altas mal realizadas por lectura incorrecta del RFC comparando el nombre exacto contra el padrón activo.
- Evidencia Calidad: `RUIZ CORONADO MA. GABRIELA` devuelve el interno 50203 activo en 04/24; un nombre parcial devuelve 0 (coincidencia exacta).
## Reporte "Revisión Operativos" en el hub (2026-11-16)

- Se agrego la opcion **Revisión Operativos** en `bitacora/SeccionMedia/Afiliacion/Reportes`.
  - Reutiliza `src/features/reportes/revision/components/ReporteRevision.tsx` (mismo endpoint
    `GET /v1/reportes/revision`), con los filtros año/quincena/entidad del hub.
  - La ruta original `bitacora/ParteSuperior/DireccionGeneral/RevcsionDirectiva/Operativos`
    se conserva intacta; el reporte queda disponible en ambos lugares (solo Administrador).
- Entidad no se modifica.