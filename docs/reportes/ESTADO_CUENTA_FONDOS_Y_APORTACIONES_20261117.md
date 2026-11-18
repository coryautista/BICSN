# Estado de Cuenta de Fondos y ajustes de Aportaciones y Retenciones — 2026-11-17

Cambios solo en el front Administrador (sin cambios de backend, datos ni migraciones).

## 1. "Revision por Afiliado" pasa a "Estado de Cuenta de Fondos"

`RevisionPorAfiliado.tsx` y el menu de `ReportesAfiliacion.tsx`:

- Titulo visible, titulo del Excel y nombre de archivo renombrados
  (`Estado-Cuenta-de-Fondos-<organica>-<periodo>.xlsx|pdf`).

### Excel

- Titulo `ESTADO DE CUENTA CON FONDOS` en celda combinada (negrita, 14 pt, color `#003B5C`).
- Filas de contexto: Organica, Periodo, Estatus.
- Columnas: Interno, Nombre, RFC, CAIR, FRA, FRE, PRESTACIONES, FH, FV, VIVIENDA,
  FAA, FAE, FAT, FAR.
- Solo afiliados activos; fila `Total` en negrita con fondo.
- **Eliminado**: fila `Nota`, `Suma atribuible` y `Diferencia`, y el formato monetario
  `[Red]` (los importes negativos ya no se pintan de rojo).

### PDF nuevo

- Boton `PDF` junto a `Excel`.
- HTML estatico horizontal (camino `exportarHtmlAPdf`, colores hex: no sufre el problema
  de `oklch`) con **logo ISSSPEA_PNG-01.png**, titulo, contexto, tabla (12 px) y fila Total.

## 2. Aportaciones y Retenciones

`AportacionesProcesoReport.tsx`:

- **Gran Total corregido**: era `aportaciones - retenciones` (373,658.17) y ahora es la
  **suma** → `546,790.02 + 173,131.85 = 719,921.87`.
- **Texto tecnico eliminado del PDF**: el ternario
  `{data.aplicado ? 'QNA aplicada · informacion historica' : data.accion === 'TERMINADO' ...}`
  se imprimia como texto crudo en el encabezado del PDF; se retiro.
- **Badge simplificado en pantalla**: `QNA aplicada` / `QNA en proceso` + nombre de quincena.
- **Nombre de quincena**: `etiquetaPeriodo('2126')` ahora devuelve `1ª QNA NOV 2026`
  (quincena 21, noviembre 2026) y se usa en la tarjeta QUINCENA del PDF, encabezados y
  mensajes de quincena no disponible.
- **Tipografia del PDF**: resumen (tablas 13 px, tarjetas 12/19 px, titulos 18-26 px) y
  detalle (tabla 12 px, titulo 24 px) para impresion legible.

## Evidencia

- `npm run typecheck` y `eslint` sin errores en los tres archivos.
- Deploy Calidad del Admin (`iss-f-administrador-dev`).

## Pendientes

- Validacion funcional en Calidad (Excel, PDF, Gran Total, quincena, tipografia).
- Produccion del front Admin: pendiente de autorizacion.