# Reporte Póliza Aportación-Retención QNA

## Objetivo

Expone la póliza contable de aportaciones y retenciones por quincena a partir
del procedimiento selectable de Firebird `AQ_POL_APORTACION_RETENCION_QNA`.

La fuente es de solo lectura. No se escriben pólizas ni se recalculan importes.

## Ubicación

| Elemento      | Valor                                               |
| ------------- | --------------------------------------------------- |
| Frontend      | `/bitacora > Afiliación > Reportes`                 |
| Endpoint      | `GET /v1/reportes/poliza-aportacion-retencion-qna`  |
| Módulo        | `src/modules/reportes/polizaAportacionRetencionQna` |
| Procedimiento | `AQ_POL_APORTACION_RETENCION_QNA`                   |
| Base          | Firebird                                            |
| Autorización  | `requireAuth` + `requireRole('admin')`              |

## Contrato

```http
GET /v1/reportes/poliza-aportacion-retencion-qna?periodo=1726&org0=04&org1=24
Authorization: Bearer <token>
```

| Parámetro | Regla                                      |
| --------- | ------------------------------------------ |
| `periodo` | `QQAA`, quincena `01..24`                  |
| `org0`    | Dos caracteres alfanuméricos, normalizados |
| `org1`    | Dos caracteres alfanuméricos, normalizados |

Respuesta:

```json
{
  "ok": true,
  "data": {
    "periodo": {
      "anio": 2026,
      "quincena": 17,
      "clave": "1726",
      "descripcion": "1a. Quincena de Septiembre de 2026"
    },
    "organica": { "org0": "04", "org1": "24" },
    "generadoPor": "admin",
    "generadoEn": "2026-09-15T09:01:58.000Z",
    "polizas": [
      {
        "clave": "FONDO_AHORRO",
        "titulo": "FONDO DE AHORRO",
        "numeroPoliza": null,
        "partidas": [
          {
            "orden": 1,
            "cuentas": ["1122-01-150-04024"],
            "nombre": "FONDO DE AHORRO",
            "cargo": 101608.65,
            "abono": null
          }
        ],
        "totalCargo": 169751.22,
        "totalAbono": 169751.22
      }
    ]
  }
}
```

Las secciones se presentan en el orden FA, FPE, FV, SAR. PMP se agrega al final
solo cuando tiene movimientos.

## Procedimiento Firebird

Firma verificada en Calidad:

| Dirección | Nombre        | Tipo            |
| --------- | ------------- | --------------- |
| Entrada   | `ORGANICA_0`  | `varchar(2)`    |
| Entrada   | `ORGANICA_1`  | `varchar(2)`    |
| Entrada   | `QUINCENA`    | `varchar(4)`    |
| Salida    | `MOVCUENTA`   | `varchar(20)`   |
| Salida    | `MOVCARGO`    | `numeric(12,2)` |
| Salida    | `MOVABONO`    | `numeric(12,2)` |
| Salida    | `MOVCONCEPTO` | `varchar(300)`  |

El SP emite filas separadoras con cuenta e importes nulos. El repositorio usa
esas filas para delimitar los grupos en el orden FA, FPE, CAIR/SAR, FV, PMP.

### Evidencia de muestra

Ambiente Calidad, orgánica `04/24`, periodo `1726`:

| Sección   | Partidas | Cargo      | Abono      |
| --------- | -------: | ---------- | ---------- |
| FA        |        6 | 169,751.22 | 169,751.22 |
| FPE       |        2 | 374,215.95 | 374,215.95 |
| FV        |       10 | 82,957.64  | 82,957.64  |
| SAR       |        2 | 27,095.79  | 27,095.79  |
| PMP       |        8 | 54,170.72  | 54,170.72  |
| **Total** |   **28** | 708,191.32 | 708,191.32 |

Los totales de FA, FPE, FV y SAR coinciden con `docs/POLIZA.pdf`.

## Ejecución

El repositorio usa `executeSelectableProcedure` con la credencial de la orgánica
(`config.FirebirdOrganicaCredential`) y el rol configurado. No usa el usuario
técnico del ambiente para la consulta del reporte.

```text
route -> Zod -> resolveOrganicaScope(..., 2) -> query -> repositorio -> Firebird
```

Timeout: `FIREBIRD_TIMEOUTS.HEAVY_SP`.

## Errores

| HTTP | Código                    | Causa                           |
| ---- | ------------------------- | ------------------------------- |
| 400  | `VALIDATION_ERROR`        | Periodo u orgánica inválidos    |
| 401  | `UNAUTHORIZED`            | Sin token válido                |
| 403  | `FORBIDDEN`               | Sin rol admin                   |
| 403  | `POLIZA_REPORT_FORBIDDEN` | Credencial sin permiso Firebird |
| 404  | `POLIZA_NO_DISPONIBLE`    | Procedimiento no disponible     |
| 500  | `POLIZA_REPORT_ERROR`     | Error controlado                |
| 504  | `POLIZA_REPORT_TIMEOUT`   | Tiempo de espera agotado        |

No se exponen nombres de tablas, SQL ni mensajes crudos del motor.

## Pruebas

```bash
npm run verify:database:environments
npm run test:reportes:poliza
npx tsx scripts/test-poliza-aportacion-retencion-qna.ts --integration
npm run test:reportes:poliza:http
npm run build
```

La prueba HTTP valida `401`, `403`, `400` y `200`, incluyendo la ejecución real
del SP en Calidad con el usuario `admin` de esa base.

Inspección de solo lectura del SP:

```bash
npx tsx scripts/inspect-poliza-aportacion-retencion-qna.ts --environment=CALIDAD
npx tsx scripts/inspect-poliza-aportacion-retencion-qna.ts --environment=CALIDAD --sample=1726 --org0=04 --org1=24
```

## Despliegue

- Calidad: pendiente de incluir backend y frontend en el artefacto.
- Producción: bloqueada hasta autorización explícita.
- No requiere migración de base de datos.
- Requiere credencial Firebird activa para cada orgánica consultada.
