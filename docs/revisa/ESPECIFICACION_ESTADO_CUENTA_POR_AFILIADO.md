# Especificación — Estado de cuenta por afiliado en “Revisión por Afiliado”

Estado: **implementado** (2026-11-10). Módulo: Reportes de Afiliación (Front Administrador) + módulo REVISA (backend).
Origen: incidencia en Producción, órgano 04-24-01-01, período 2026 (Q20).

## 1. Problema

Al comparar el reporte con el estado de cuenta de DELPHI se detectaron tres anomalías:

| Caso | Síntoma | Causa verificada |
|---|---|---|
| Interno 50203 (alta Q20) | Monto duplicado: DETERMINA mostraba FH 4,367.02 / FV 17,467.97; DELPHI 2,183.51 / 8,733.98 | El total por afiliado sumaba conceptos **acumulativos**: 1 (saldo anterior, incluye el monto inicial del alta), 2 (aplicación) y 3 (la fila de alta en Firebird trae el **saldo completo**). Resultado: 2,161.07 + 22.44 + 2,183.51 = 4,367.02 = 2× el saldo real. |
| Interno 50203 | “No incluye el monto inicial del alta” | El monto inicial solo vive dentro del **saldo** (conceptos 3 y 12), no en el total de movimientos. |
| Interno 85013 (baja) | Aparece en la Q20 aunque no está activo | Su fila proviene del **concepto 4 (Baja)**; el estado real es `ACTIVO='B'` (baja 2025) y no tiene saldo. |

Evidencia (Producción, solo lectura):
- `AP_G_SALDO_FONDO('04','24','2020')` no devuelve a 85013 y devuelve a 50203 con saldo.
- `ORG_PERSONAL`: 85013 `ACTIVO='B'`; 50203 `ACTIVO='A'`.
- Respuesta real del API para 50203: conceptos 1/2/3/12 con los importes descritos.

## 2. Reglas de negocio

1. La cifra por afiliado comparable con el estado de cuenta de DELPHI es el **saldo actual** (concepto 12, saldo acumulado por fondo), no la suma de movimientos.
2. El total por afiliado del reporte se toma del **concepto 12** cuando existe. Si no existe, se conserva el cálculo de movimientos actual.
3. Cada afiliado expone su **estado** (`A`, `L`, `B`, o nulo si no hay saldo).
4. Se agrega el filtro **“Solo activos”**, activado por defecto: sólo se muestran afiliados con `estado = 'A'`. Al desactivarlo se muestran todos los afiliados con movimientos o saldo.
5. No se agregan secciones, columnas ni vistas nuevas; se conservan las columnas y la conciliación existentes.
6. La exportación a Excel aplica el mismo filtro y totales que la tabla en pantalla.
7. No se alteran datos de ninguna base: el reporte es de solo lectura y la reconstrucción se hace en vivo.

## 3. Contrato

`GET /v1/reportes/revision/por-afiliado` agrega en cada elemento de `data.afiliados`:

```json
{ "interno": 50203, "nombre": "...", "rfc": "...", "estado": "A", "conceptos": { "1": {...}, "2": {...}, "3": {...}, "12": {...} } }
```

- `estado`: `"A" | "L" | "B" | null` (origen: columna `STATUS` de `AP_G_SALDO_FONDO`).
- `conceptos[12]`: saldo actual por fondo (cair, fra, fre, prestaciones, fh, fv, vivienda, faa, fae, fat, fai).

## 4. Criterios de aceptación

1. 50203 muestra **FH 2,183.51 / FV 8,733.98 / Vivienda 10,917.49** (igual a DELPHI).
2. 85013 **no aparece** con el filtro por defecto; con el filtro desactivado aparece marcado como baja.
3. 77341 y 24338 conservan sus importes actuales (coincidentes con DELPHI).
4. La conciliación sigue mostrando Total REVISA, suma atribuible y diferencia por fondo.
5. `npm run build` y `typecheck` correctos en backend y Front Administrador.
6. Sin escrituras en bases durante la implementación o validación.

## 5. Bitácora

- Diagnóstico en Producción (solo lectura) con internos 85013 y 50203.
- Implementación: backend agrega `estado`; front usa concepto 12 como total y agrega filtro “Solo activos”.
- Validación pendiente de despliegue a Calidad y aprobación para Producción.
## 6. Implementación y evidencia (2026-11-10)

**Backend** — commit `0cfcd53`:
- `AfiliadoRevision.estado` (`A`/`L`/`B`/null).
- `RevisionPorAfiliadoRepository`: `AP_G_SALDO_FONDO` ahora lee `STATUS` y lo propaga a cada afiliado.

**Front Administrador** — commit `1cb78ff`:
- `totalAfiliadoSaldo`: el total por afiliado usa el **saldo actual (concepto 12)** cuando existe; si no, conserva el cálculo de movimientos.
- Filtro **“Solo activos”**, activado por defecto (estado !== 'A' se oculta).
- La exportación a Excel y la conciliación usan las mismas filas filtradas.

**Despliegue a Calidad (autorizado):**
- Backend: artefacto `BICSN-calidad-20261109T055815Z.tar.gz`, `CALIDAD_DEPLOY_OK`; Producción intacta.
- Front Administrador: `iss-f-administrador-dev` recreado en `:3001`.

**Validación en Calidad (API real, período 1726):**
- `por-afiliado` → 200, 171 afiliados.
- `estado='A'` en 171/171; 171 con concepto 12 (saldo) disponible.

**Pendiente:**
- Desplegar backend + Front Administrador a **Producción** (con autorización explícita); hoy el reporte de Producción aún muestra el total duplicado para altas.
- Validar en Producción los internos 85013 (oculto con filtro) y 50203 (saldo 2,183.51 / 8,733.98 contra DELPHI).

## 7. Ajuste: respaldo de estado y exclusión garantizada en Excel (2026-11-10)

**Reglas nuevas:**
- Si el afiliado no tiene fila de saldo (concepto 12), el `estado` se toma del
  `ACTIVO` más reciente de `ORG_PERSONAL` para la orgánica del reporte.
- La exportación a Excel **siempre** incluye únicamente afiliados con `estado='A'`,
  sin importar el estado del filtro en pantalla. Los totales del Excel
  (Total REVISA, Suma atribuible, Diferencia) se calculan con ese mismo conjunto.

**Motivo:** los internos 85013 (concepto 4, baja) y 84223 (concepto 2, baja desde
2025-03-13) no tienen fila de saldo; `AP_G_SALDO_FONDO` excluye a las bajas.

**Evidencia previa (Producción, solo lectura):**
- `AP_G_SALDO_FONDO('04','24','2020')` no devuelve 85013 ni 84223.
- `ORG_PERSONAL`: 85013 `ACTIVO='B'` (2025-06-26); 84223 `ACTIVO='B'` (2025-03-13).

**Observación para nómina/DELPHI:** 84223 está de baja desde marzo 2025 pero el TXT
de la Q20 aún la incluyó en la aplicación quincenal (concepto 2). No afecta el saldo,
pero conviene revisarlo del lado de nómina.
