# Bloqueo por sueldo, QNA de Firebird y captura simplificada (2026-11-11)

Ambito: **Calidad** (backend y Admin). Sin cambios de esquema.

## Regla de negocio

- `Sueldo de categoría = round2(ingresoBrutoMensual × porcentaje / 100)`.
- Si **no coincide** con `ORG_PERSONAL.SUELDO` (Delphi) por más de 0.01:
  la asignación se **bloquea** con `409 SUELDO_NO_CONCUERDA` y detalles
  `{ sueldoCategoria, sueldoDelphi, categoriaPuestoOrgId }`.
- Si coincide: se actualiza la relación vigente en SQL Server; **Delphi no se toca**
  y no se genera movimiento.
- El flujo de confirmación/CS de la pantalla queda **inactivo** (el código se conserva
  por compatibilidad). Los movimientos pendientes existentes se siguen aprobando ahí.

## QNA y fecha

- La QNA ya no se calcula con el calendario: se obtiene de Firebird para la entidad con
  `SELECT QUINCENA FROM AP_G_APLICADO_TIPO(?,?,?,?)` (devuelve la **siguiente** quincena a
  trabajar). Se expone como `qnaVigente` en `GET /asignaciones/relacion-actual`.
  Ejemplo Calidad 04/A2: `2026` (Q20). 04/24: `2126` (Q21).
- La fecha del movimiento se oculta y se envía **hoy (zona local)**; se usa para validar
  la vigencia de la categoría y como `FechaInicio`/`FechaEfectiva`.
- El **motivo** se oculta y se envía fijo: `asignación de categoría puesto`
  (el backend lo guarda como `ASIGNACION_PUESTO: …`).

## UI (Admin)

- `Relación actual`: si no existe fila vigente en SQL (`afiliadoOrgVigenteId === 0`),
  no se muestra nada de SQL Server ni Diferencias; solo Delphi.
- Se muestran columnas **Sueldo Delphi** y **Sueldo Categoría** en la búsqueda.
- Se eliminaron los campos Periodo, Fecha y Motivo, y la vista previa muestra el desglose
  `Bruto $X × P% = $Y` contra Sueldo Delphi.
- Botón `Asignar/Modificar` deshabilitado cuando el monto no coincide, con mensaje claro.

## Corrección de porcentajes (Calidad, IAPEMI 04/A2)

| Categoría | Antes | Ahora |
|---|---|---|
| 20B | 75 | 75.47489721660246 |
| 20D | 86 | 85.94114671759151 |
| 80C | 65 | 64.67195322850702 |

- Script: `scripts/corregir-porcentajes-iapemi-calidad.ts`
  (`--execute --confirm-quality=SII-ISSSSPEA`), con respaldos
  `BAK_CategoriaPuestoOrg_20261111` y `BAK_CategoriaPuestoCatalogo_20261111`.
- `CategoriaPuestoAllowUpdate` se fija en la sesión por el trigger de protección.
- El `TabuladorHash` **no se modifica**: es la huella del Excel (incluye sueldo,
  compensación y ayudas, que no viven en SQL). Con los porcentajes exactos las filas
  vuelven a coincidir con esa huella.
- Resultado: 80C y 20B calculan 16,016.59 y 9,589.70 = sueldo Delphi.

## Evidencia

`scripts/verificar-sueldo-categoria.ts` → `SUELDO_CATEGORIA_OK`:

```
64839 · 80 C · 64.67195322850702% → 16,016.59 (Delphi 16,016.59)
80414 · 20 B · 75.47489721660246% → 9,589.70  (Delphi 9,589.70)
qnaVigente (04/A2) = 2026
bloqueo: POST con sueldoManual distinto → 409 SUELDO_NO_CONCUERDA
```

## Despliegues

- Backend Calidad: `BICSN-calidad-20261111T041210Z.tar.gz` (commits `632bb68`, `bfe596c`).
- Admin Calidad: `ISS-F-Administrador-deploy-…` (contenedor `iss-f-administrador-dev`,
  puerto 3001, responde 200) — commit `629dc34`.
- Producción: pendiente de autorización (Firebird `AFILIADOS`).

## Relaciones pendientes de corregir al reasignar

Las 5 relaciones detectadas previamente ahora se pueden reasignar sin bloqueo en los casos
80C/20B (el monto ya coincide tras la corrección); 50203 (30B) también coincide. La 30F
(relación 47) queda sujeta a que Delphi tenga el mismo importe calculado.
