# Ajuste: sueldo de categoría = ingreso bruto × porcentaje (2026-11-11)

Ambiente aplicado: **Calidad** (backend y Admin). Regla de negocio confirmada por el área.

## Regla

`Sueldo de categoría = round2(ingresoBrutoMensual × porcentaje / 100)`, donde el
porcentaje es el de la categoría (si falta, el de la relación vigente).

- Si el resultado **coincide** con el `Sueldo Delphi` (`ORG_PERSONAL.SUELDO`): no se
  toca Firebird; solo se actualiza la relación vigente en SQL Server (y su histórico).
- Si **difiere**: se registra un movimiento **CS pendiente** que, al aplicarse en la
  quincena, actualiza Firebird para que cuadre.

## Cambios

- `AsignarCategoriaCommand`: cálculo del sueldo con la fórmula; el importe alimenta la
  propuesta, diferencias, `requiereMovimiento`, el detalle del CS y
  `AfiliadoOrgVigente.SueldoBrutoMensual`.
- `findRelacionesBusqueda` y `BuscarAfiliadosAsignacionQuery`: exponen
  `categoriaPorcentaje` y `sueldoCategoria` (calculado en backend, una sola fuente).
- `asignaciones.routes`: campos nuevos en el esquema de respuesta de `/asignaciones/afiliados`.
- Admin (`AsignacionPuestosUI`): el sueldo se calcula siempre con la fórmula (se eliminó
  el checkbox y el sueldo manual de la UI), columnas **Sueldo Delphi** y **Sueldo Categoría**,
  vista previa “Bruto $X × P% = $Y”, etiquetas “Delphi”, y se retiraron los textos no
  necesarios (ayudas de categoría/periodo, “Vista previa orientativa…”, explicación larga
  del caso coincidente e insignia “Base no calculable…”).
- Contrato: se conservan `aplicarSueldoCategoria` y `sueldoManual` por compatibilidad.

## Verificación (Calidad)

`scripts/verificar-sueldo-categoria.ts` → `SUELDO_CATEGORIA_OK`:

| interno | categoría | % | sueldo categoría | sueldo Delphi |
|---|---|---|---|---|
| 64839 | 80 C | 65 | 16,097.84 | 16,016.59 |
| 80414 | 20 B | 75 | 9,529.36 | 9,589.70 |

Además validó que `relacion-actual.categoria.categoriaPuestoCatalogoId` es numérico.

Nota: en Calidad los porcentajes de IAPEMI quedaron **redondeados** (65 y 75 en lugar de
64.6719 y 75.4749), por eso el sueldo calculado difiere de Delphi y genera CS. En
Producción se guardarán exactos.

## Relaciones existentes que se corregirán al reasignar (Calidad)

| id | interno | orgánica | categoría | sueldo actual | esperado |
|---|---|---|---|---|---|
| 59 | 50203 | 04/24 | 30 B | 18,315.37 | 12,820.76 |
| 34 | 64839 | 04/A2 | 80 C | 16,016.59 | 16,097.84 |
| 23 | 76382 | 04/A2 | 80 C | 16,016.59 | 16,097.84 |
| 29 | 80414 | 04/A2 | 20 B | 9,589.70 | 9,529.36 |
| 47 | 6294 | 04/B2 | 30 F | 14,888.11 | 10,421.68 |

Sin backfill (decisión del área): se corrigen al reasignar. Las 19 relaciones vigentes de
04/24 sin categoría requieren asignación previa.

## Despliegues

- Backend Calidad: `BICSN-calidad-20261111T034009Z.tar.gz`.
- Admin Calidad: `ISS-F-Administrador-deploy-20261110-2143.rar` (contenedor
  `iss-f-administrador-dev`, puerto 3001, responde 200).

Producción queda pendiente de autorización (Firebird `AFILIADOS`).
