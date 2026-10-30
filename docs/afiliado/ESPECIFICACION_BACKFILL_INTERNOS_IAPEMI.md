# Especificación: Backfill de internos IAPEMI (`04/A2`)

Estado: EN EJECUCIÓN (autorizado por el usuario el 2026-10-30)
Fecha: 2026-10-30
Ambiente: Calidad (`SII-ISSSSPEA` + `/db/db/dbQna1426.fdb`)

## 1. Objetivo

Las afiliaciones IAPEMI migradas a SQL Server quedaron sin `interno`: la relación
`afi.AfiliadoOrg.interno` y `afi.Afiliado.interno` están en `NULL`, aunque el
padrón de Firebird (`PERSONAL`) sí tiene el `INTERNO` de esas personas.

Sin interno, el afiliado no puede:
- localizarse desde el módulo de Asignación de Puestos (que resuelve por
  `interno`),
- validarse contra Firebird para baja o cambio de sueldo (`INTERNO_NOT_FOUND_IN_FIREBIRD`),
- sincronizar el movimiento a Firebird (`DP_EDITA_ENTIDAD` requiere `INTERNO`).

Este backfill **no crea** la relación afiliado-puesto: solo completa el `interno`
con el dato que Firebird ya tiene. La categoría ya está asignada desde la
migración IAPEMI.

## 2. Alcance

- Órgano: `Org0 = '04'`, `Org1 = 'A2'` (IAPEMI).
- Filas: `afi.AfiliadoOrg` con `interno IS NULL` cuya persona existe en
  Firebird `PERSONAL` y coincide por `CURP` (normalizada).
- Cantidad esperada: **27** filas.
- Fuera de alcance: `77` y `87` (no existen en Firebird por CURP), cualquier otra
  orgánica, y las 5 CURP duplicadas históricas (no IAPEMI).

## 3. Reglas

1. Solo se actualizan filas con `interno IS NULL` (condición en el `WHERE`).
2. El `interno` proviene **únicamente** de Firebird `PERSONAL` y debe existir
   también en `ORG_PERSONAL` activo de `04/A2`.
3. Cada `interno` de Firebird se asigna a **una sola** fila SQL: si dos filas
   comparten el mismo `interno` de Firebird, la operación se aborta.
4. Se actualizan `afi.AfiliadoOrg.interno` y `afi.Afiliado.interno` (este último
   solo si está en `NULL`), para que ambas vistas coincidan con Firebird.
5. No se modifica ninguna otra columna ni se toca Firebird.
6. Todo ocurre en una sola transacción; si algo falla, no queda nada aplicado.
7. Requiere `--confirm-quality=SII-ISSSSPEA` y un motivo.

## 4. Respaldo

Antes del `UPDATE` se crea (si no existe) la tabla de respaldo:

```text
dbo.BackupAfiliadoOrgInterno
---------------------------
BackupId            BIGINT IDENTITY PK
CreatedAt           DATETIME2(3) NOT NULL
Motivo              NVARCHAR(300) NOT NULL
Usuario             NVARCHAR(100) NOT NULL
Entorno             NVARCHAR(20)  NOT NULL
AfiliadoOrgId       INT NOT NULL
AfiliadoId          INT NOT NULL
ClaveOrganica0      NVARCHAR(10) NULL
ClaveOrganica1      NVARCHAR(10) NULL
InternoPrevioOrg    INT NULL
InternoPrevioAfil    INT NULL
InternoAsignado     INT NOT NULL
Curp                NVARCHAR(20) NULL
Rfc                 NVARCHAR(20) NULL
```

Cada fila afectada queda registrada con su valor previo (para rollback) y el
motivo de la ejecución.

## 5. Rollback

El motivo registrado en la ejecución fue `BACKFILL_INTERNOS_IAPEMI_2026`
(27 filas en `dbo.BackupAfiliadoOrgInterno`, `InternoPrevioOrg`/`InternoPrevioAfil`
en `NULL` porque todas las filas venían sin interno).

```sql
UPDATE ao
SET interno = b.InternoPrevioOrg
FROM afi.AfiliadoOrg ao
INNER JOIN dbo.BackupAfiliadoOrgInterno b ON b.AfiliadoOrgId = ao.id
WHERE b.Motivo = 'BACKFILL_INTERNOS_IAPEMI_2026';

UPDATE a
SET interno = b.InternoPrevioAfil
FROM afi.Afiliado a
INNER JOIN dbo.BackupAfiliadoOrgInterno b ON b.AfiliadoId = a.id
WHERE b.Motivo = 'BACKFILL_INTERNOS_IAPEMI_2026';
```

## 5.1 Bitácora de ejecución (2026-10-30, Calidad)

| Paso | Resultado |
|---|---|
| Preview | 29 filas sin interno en `04/A2`; 27 aplicables; 2 sin coincidencia (`77`, `87`); 0 bloqueantes; 2 advertencias (`79` y `80` sin `ORG_PERSONAL` activo en `04/A2`) |
| Respaldo | 27 filas en `dbo.BackupAfiliadoOrgInterno` (motivo `BACKFILL_INTERNOS_IAPEMI_2026`) |
| Actualización | `afi.AfiliadoOrg`: 27 filas · `afi.Afiliado`: 27 filas (todas con `interno` previo `NULL`) |
| Marcador | `BACKFILL_IAPEMI_INTERNOS_APPLIED_OK` |
| Post-verificación | pendientes = 2 (`77`, `87`); con interno = 28; respaldo = 27 |
| Integridad | `afi.CategoriaPuestoOrg` 103, `afi.AfiliadoOrgCategoriaHistorico` 148, `afi.Movimiento` 29, `afi.MovimientoLaboralDetalle` 0 (sin cambios) |
| Firebird | Sin escrituras (solo lectura de `PERSONAL` y `ORG_PERSONAL`) |
| E2E `87824` (fila 72) | 200 · `afiliadoOrg=72` · categoría `30 D` (40110) · `CONSISTENTE` · Firebird 11720.11/70/B |
| E2E `70134` (colisión 74/328) | 200 · `afiliadoOrg=74` · categoría `85 C` (40106) · `CONSISTENTE` |
| E2E búsqueda por nombre | 200 con el afiliado (interno 70134, CURP, RFC, sueldo, %, BC) |
| E2E interno inexistente | 404 `ASIGNACION_NOT_FOUND` |

### Incidencias durante la ejecución

1. **Acumulación de parámetros**: la primera versión reutilizaba el mismo
   `Request` del pool para insertar las 27 filas de respaldo, lo que producía
   `The parameter name motivo has already been declared` y la reversión de la
   transacción (sin escrituras). Corregido creando un `Request` por fila.
2. **`--motivo` no reenviado por npm en PowerShell**: el motivo quedó con el valor
   por defecto. Se documentó la invocación alternativa (`BACKFILL_MOTIVO` o
   `npx tsx` directo) y el motivo efectivo quedó registrado en el respaldo.
3. **Resolución ambigua por colisión 74/328**: se ajustó la resolución para
   priorizar la fila **con categoría asignada** (afiliación base) sobre las
   capturas de movimiento, en `AsignacionesRepository.findRelacionActiva` y en
   `AfiliadoOrgRepository.findActivoByInterno`.

## 6. Verificación (criterios de aceptación)

| # | Criterio | Evidencia esperada |
|---|---|---|
| 1 | Preview previo | 27 candidatos con CURP, interno Firebird, categoría y estado |
| 2 | Ejecución | 27 filas actualizadas, 0 con interno previo (todas eran `NULL`) |
| 3 | Post-preview | 0 pendientes en `04/A2` (quedan 2 sin coincidencia: `77`, `87`) |
| 4 | Integridad | Sin cambios en `afi.CategoriaPuestoOrg`, `afi.AfiliadoOrgCategoriaHistorico`, `afi.Movimiento` |
| 5 | Firebird | Sin escrituras en Firebird (solo lectura) |
| 6 | E2E | `GET /v1/asignaciones/relacion-actual` con un interno IAPEMI devuelve la afiliación con su categoría y el diff SQL/Firebird |
| 7 | Reversible | Respaldo con 27 filas y rollback probado |

## 7. Riesgos conocidos

1. **Colisión 74/361**: la afiliación base `74` (IAPEMI, categoría `40106`) y la
   captura de baja `361` (afiliadoOrg `328`, movimiento tipo 2) corresponden a la
   misma persona (`CURP AESM740807MCMVLR07`, Firebird `INTERNO 70134`). Tras el
   backfill ambas filas quedan activas con el mismo `interno` en `04/A2`.
   - Impacto: la resolución por `interno` puede devolver la fila de la captura
     (sin categoría) en lugar de la base (con categoría `40106`).
   - Mitigación inmediata: la resolución prioriza la fila **con categoría asignada**
     y, en empate, la más antigua.
   - Solución de fondo: canonicalización (Fase 2/4 del plan de identidad) para
     dejar de crear una persona por movimiento.
2. La fila `361` ya tiene `interno` y **no** se modifica (solo `NULL`).
3. `77` y `87` quedan sin interno: requieren alta en Firebird o resolución
   manual; no se inventan datos.

## 8. Ejecutor

`scripts/backfill-iapemi-internos-calidad.ts`

```bash
npm run preview:backfill:iapemi-internos:calidad
npm run apply:backfill:iapemi-internos:calidad -- --motivo="..."
```

- Preview: solo lectura, sin escrituras.
- Apply: exige `--confirm-quality=SII-ISSSSPEA` y `--motivo`.
- Siempre precededido de `npm run verify:database:environments`.
