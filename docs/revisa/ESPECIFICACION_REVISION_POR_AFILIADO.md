# Revisión por Afiliado

Estado: investigación e implementación incremental; detalle total aún no validado.

## Objetivo y contrato

Presentar por afiliado el desglose de la fila Total de REVISA para la misma
entidad, quincena y fondos. La pantalla comparte filtros con Póliza en el
Administrador. Los servicios existentes mantienen su contrato; cualquier
lectura adicional se expondrá por una ruta nueva autenticada.

## Reglas

- Preservar signos y reglas de REVISA, incluida la suma de prestaciones y
  vivienda y el signo ya aplicado al concepto 13; excluir saldo actual.
- Un importe no atribuible o sin evidencia histórica se muestra como `--`,
  nunca como cero; no repartir ajustes administrativos entre afiliados.
- No declarar un total individual completo cuando falta cualquier componente
  aplicable. Distinguir suma disponible y diferencia contra REVISA por fondo.
- Identificar snapshot, período, ámbito y procedencia; una consulta Firebird
  actual no prueba por sí misma qué valores integraban un cierre histórico.
- La selección del detalle del concepto 2 debe corresponder al snapshot
  efectivamente asociado a la fila REVISA, no solamente al snapshot oficial
  actual; verificar alcance, integridad y versión antes de mostrarlo.
- No mezclar internos homónimos o ambiguos; la fuente de movimientos usa
  orgánicas 0/1 y el reporte REVISA se identifica con las cuatro orgánicas.
- Sin escrituras de datos, migraciones ni alteraciones de servicios existentes.

## Aceptación

Se selecciona el reporte debajo de Póliza conservando año, quincena y entidad;
se consulta y exporta detalle con procedencia y estados de disponibilidad. La
conciliación indica total REVISA, suma atribuible y diferencia sin sumar dos
veces columnas derivadas. Validar seguridad, paginación, precisión monetaria,
casos históricos y filtros, y pruebas E2E en Calidad sin escrituras.

## Implementación

- `GET /v1/reportes/revision/por-afiliado?periodo&org0&org1&org2&org3`
  (`revision.routes.ts`, autenticado; no altera rutas existentes).
- `ObtenerRevisionPorAfiliadoQuery` reutiliza `RevisionRepository.obtenerReporte`
  para los conceptos autoritativos y delega el detalle a
  `RevisionPorAfiliadoRepository`.
- Fuentes por concepto: 1 y 12 `AP_G_SALDO_FONDO`; 2
  `liquidacion.QnaSnapshotDetalle` del snapshot vinculado en la fila REVISA;
  3–5 `AP_G_FONDOS_ALTBAJ`; 6 `AP_G_FONDOS_REINGRESO_ORD`; 7 y 13
  `FONDOS_INICIALES_IND`; 8–11 `RENDIMIENTOS_ANUALES`; 14 no atribuible.
- Cada concepto expone `procedencia` (`SNAPSHOT_OFICIAL`,
  `RECONSTRUCCION_ACTUAL`, `NO_ATRIBUIBLE`), `estado`, `sumaDetalle` y
  `coincideConRevisa`. Los afiliados reciben el desglose por número de
  concepto; el front aplica la misma regla de suma/resta del Total.

## Evidencia (Calidad, solo lectura)

`tsx scripts/verify-revision-por-afiliado-calidad.ts <periodo>`:

- `1726`: 167 afiliados. Concepto 2 (`SNAPSHOT_OFICIAL`) reconcilia exacto con
  REVISA (166 afiliados); concepto 4 reconcilia exacto. Conceptos 1 y 12
  (`RECONSTRUCCION_ACTUAL`) **no** coinciden con el cierre guardado. Conceptos
  5, 6, 7, 9, 10 y 13 no devolvieron filas y REVISA los tiene en cero.
- `1526`: el snapshot vinculado (id 1, `VersionEsquema` 4) no conserva filas en
  `QnaSnapshotDetalle`, por lo que el concepto 2 queda `NO_DISPONIBLE` con motivo
  explícito. Los conceptos 1, 3, 4, 12 y 13 reconstruidos no coinciden con el
  cierre.
- Conclusión: sólo el concepto 2 conserva detalle histórico verificable cuando el
  snapshot lo tiene. El resto es reconstrucción actual; la conciliación por fondo
  y `coincideConRevisa` deben mostrarse y no ocultarse.

## Origen del detalle: Producción (solo lectura)

Validado con `npm run verify:revisa:detalle-afiliado:produccion:readonly`
(base `SII-ISSSSPEA-PROD`, sin abrir Firebird):

| Período | Snapshot REVISA | VersionEsquema | Filas detalle | Concepto 2 concilia |
|---|---|---|---|---|
| 1526 | 1 | 4 | 0 | no hay detalle |
| 1626 | 2 | 4 | 0 | no hay detalle |
| 1726 | 3 | 4 | 0 | no hay detalle |
| 1826 | 6 | 5 | 166 | exacto (9 fondos) |
| 1926 | 7 | 5 | 171 | exacto (9 fondos) |
| 2026 | 8 | 5 | 171 | exacto (9 fondos) |

El detalle individual nace con `VersionEsquema = 5`; en Producción empieza en
**1826**. Las quincenas 15, 16 y 17 (V4) no guardaron `QnaSnapshotDetalle`, por lo
que su concepto 2 sólo puede mostrarse como `--`. La suma del detalle coincide
al centavo con `conciliacion.Revision` para 1826–2026.

## Pendientes

- Decidir si se persiste un detalle por afiliado al momento del cierre para que
  el histórico reconcile exactamente.
- Aclarar la asimetría de orgánicas 0/1 vs 0–3 en `AP_G_FONDOS_ALTBAJ`.
- Paginación de servidor si el volumen supera el límite práctico por entidad.
