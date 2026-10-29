# Especificación: Reporte Póliza Aportación-Retención QNA

## Metadatos

| Campo                        | Valor                                                                |
| ---------------------------- | -------------------------------------------------------------------- |
| ID                           | REP-AFIL-POL-001                                                     |
| Estado                      | `IMPLEMENTADO` (pendiente validación visual/PDF y despliegue en Calidad) |
| Fecha de definición          | 2026-10-26                                                           |
| Frontend                     | `D:\Proyectos\Isssspea_v2.0\front\Administrador\ISS-F-Administrador` |
| Backend                      | `D:\Proyectos\Isssspea_v2.0\back\BICSN`                              |
| Referencia visual            | `docs/POLIZA.pdf`                                                    |
| Stored procedure             | `AQ_POL_APORTACION_RETENCION_QNA` (Firebird)                         |
| Ambiente de validación       | Calidad (`SII-ISSSSPEA` / `/db/db/dbQna1426.fdb`)                    |
| Producción                   | Bloqueada hasta autorización explícita                               |
| Documento de contrato        | `docs/reportes/POLIZA_APORTACION_RETENCION_QNA.md`                   |
| ADR frontend                 | `docs/adr/0002-reporte-poliza-afiliacion.md`                         |
| Prueba de contrato           | `npm run test:reportes:poliza`                                       |
| Prueba HTTP + Firebird       | `npm run test:reportes:poliza:http`                                  |
| Verificador del SP (lectura) | `scripts/inspect-poliza-aportacion-retencion-qna.ts`                 |

## 1. Objetivo

Agregar al portal Administrador el reporte **Póliza Aportación-Retención QNA**
dentro de la sección **Afiliación** de `/bitacora`, con filtros de año, quincena,
tipo entidad y entidad, visualización de las hojas de póliza y exportación a PDF
generada desde el HTML del reporte.

El backend consulta el SP de Firebird `AQ_POL_APORTACION_RETENCION_QNA` con la
credencial de la orgánica y entrega un contrato canónico. El frontend no accede
a base de datos ni conoce detalles del SP.

### Alcance

Incluye:

- botón `Reportes` en `/bitacora > Afiliación`, inmediatamente después de
  `Análisis`;
- hub de reportes de Afiliación con **Póliza aportación-retención** como
  primera opción y seleccionada por defecto;
- filtros de año, quincena, `org0` y `org1`;
- endpoint autenticado de solo lectura;
- mapeo del SP a un contrato canónico tipado;
- visualización de las secciones FA, FPE, FV, SAR y, si tiene movimientos, PMP;
- exportación PDF en el navegador;
- pruebas de contrato, HTTP y validación de datos reales en Calidad.

No incluye:

- escrituras, aplicación o recálculo de pólizas;
- modificación del SP o de tablas;
- envío automático del PDF a terceros;
- reportes adicionales de Afiliación;
- cambios al menú lateral del backend ni permisos de menú;
- generación de PDF en servidor.

## 2. Decisiones aprobadas

| Tema                  | Decisión                                                                 |
| --------------------- | ------------------------------------------------------------------------ |
| Ubicación en bitácora | `Afiliación > Reportes`, después de `Análisis`                           |
| Primera opción        | La póliza es el primer elemento del hub y queda seleccionada por defecto |
| Orgánicas             | Solo `org0` y `org1`, porque es lo que acepta el SP                      |
| Grupo PMP             | Hoja adicional cuando el SP devuelve movimientos PMP                     |
| Cuentas y nombres     | Fieles al SP; no se replica el catálogo contable del PDF de ejemplo      |
| Generación PDF        | HTML del frontend con `html2canvas` + `jsPDF`; no PDF de backend         |
| Descuadre Cargo/Abono | No se valida ni se bloquea; se muestra y exporta lo retornado por el SP  |
| Autorización          | Sesión válida con rol `admin`                                            |
| Datos                 | Solo lectura; el SP es la fuente de verdad                               |
| Contrato              | El frontend consume un contrato canónico; nunca la forma cruda del SP    |
| Dependencias          | Sin paquetes npm nuevos                                                  |

## 3. Verificación del SP

El objeto no está en SQL Server: vive en Firebird. Se verificó en Calidad con el
script de inspección en modo lectura.

### 3.1 Registro de verificación

| Dato                    | Valor                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| Ambiente verificado     | Calidad                                                                                                 |
| Base de datos           | `/db/db/dbQna1426.fdb`                                                                                  |
| Objeto                  | `AQ_POL_APORTACION_RETENCION_QNA` (procedimiento selectable)                                            |
| Fecha de verificación   | 2026-10-26                                                                                              |
| Evidencia               | `scripts/inspect-poliza-aportacion-retencion-qna.ts`                                                    |
| Parámetros de entrada   | `ORGANICA_0 varchar(2)`, `ORGANICA_1 varchar(2)`, `QUINCENA varchar(4)`                                 |
| Parámetros de salida    | `MOVCUENTA varchar(20)`, `MOVCARGO numeric(12,2)`, `MOVABONO numeric(12,2)`, `MOVCONCEPTO varchar(300)` |
| Resultsets              | 1                                                                                                       |
| Filas de muestra (1726) | 32                                                                                                      |
| Separadores             | Filas con cuenta e importes nulos delimitan los grupos                                                  |
| Descripción de periodo  | No la devuelve el SP; se deriva en backend                                                              |
| Permiso de ejecución    | Rol `R_DETERMINA`; se usa la credencial de orgánica `DT_04_24`                                          |
| Destino productivo      | No probado                                                                                              |

### 3.2 Grupos observados

| Orden SP | Grupo | Clave canónica       | Presentación       |
| -------- | ----- | -------------------- | ------------------ |
| 0        | FA    | `FONDO_AHORRO`       | Página 1           |
| 1        | FPE   | `FONDO_PRESTACIONES` | Página 2           |
| 2        | CAIR  | `SAR`                | Página 4           |
| 3        | FV    | `FONDO_VIVIENDA`     | Página 3           |
| 4        | PMP   | `PMP`                | Página 5 si aplica |

### 3.3 Muestra real 04/24, periodo 1726

| Sección            | Partidas | Cargo      | Abono      |
| ------------------ | -------: | ---------- | ---------- |
| Fondo de Ahorro    |        6 | 169,751.22 | 169,751.22 |
| Prestaciones Econ. |        2 | 374,215.95 | 374,215.95 |
| Fondo de Vivienda  |       10 | 82,957.64  | 82,957.64  |
| SAR (CAIR)         |        2 | 27,095.79  | 27,095.79  |
| PMP                |        8 | 54,170.72  | 54,170.72  |
| **Total**          |   **28** | 708,191.32 | 708,191.32 |

Los totales de FA, FPE, FV y SAR coinciden con `docs/POLIZA.pdf`. El PDF de
ejemplo no muestra PMP; la implementación lo conserva como hoja adicional para
no perder datos.

## 4. Contrato de API

```http
GET /v1/reportes/poliza-aportacion-retencion-qna
  ?periodo=1726
  &org0=04
  &org1=24
Authorization: Bearer <token>
```

Validación:

| Campo     | Regla                           |
| --------- | ------------------------------- |
| `periodo` | `^(0[1-9]                       | 1[0-9] | 2[0-4])\d{2}$` (QQAA) |
| `org0`    | `^[A-Z0-9]{2}$` tras normalizar |
| `org1`    | `^[A-Z0-9]{2}$` tras normalizar |
| Rol       | `admin`                         |
| Alcance   | `resolveOrganicaScope(..., 2)`  |

Respuesta `200`:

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

Reglas:

- `polizas` incluye siempre FA, FPE, FV y SAR, en ese orden de presentación.
- `PMP` se agrega al final solo si tiene partidas.
- `numeroPoliza` es `null` mientras el SP no lo entregue.
- `cargo` y `abono` son `number | null`; cero se representa como `null`.
- Los totales se redondean a dos decimales en backend.
- No se devuelven columnas internas del SP ni mensajes crudos de Firebird.

Errores:

| HTTP | Código                                  | Cuándo                               |
| ---- | --------------------------------------- | ------------------------------------ |
| 400  | `VALIDATION_ERROR`                      | Filtros inválidos o incompletos      |
| 401  | `UNAUTHORIZED`                          | Sin sesión válida                    |
| 403  | `FORBIDDEN` / `POLIZA_REPORT_FORBIDDEN` | Sin rol admin o sin permiso Firebird |
| 404  | `POLIZA_NO_DISPONIBLE`                  | Procedimiento no disponible          |
| 500  | `POLIZA_REPORT_ERROR`                   | Error controlado                     |
| 504  | `POLIZA_REPORT_TIMEOUT`                 | Tiempo de espera agotado             |

## 5. Diseño técnico backend

### 5.1 Archivos

```text
src/modules/reportes/polizaAportacionRetencionQna/
  application/queries/GetPolizaAportacionRetencionQnaQuery.ts
  domain/entities/PolizaAportacionRetencionQna.ts
  domain/errors.ts
  domain/repositories/IPolizaAportacionRetencionQnaRepository.ts
  infrastructure/persistence/PolizaAportacionRetencionQnaRepository.ts
  infrastructure/errorHandler.ts
  polizaAportacionRetencionQna.schemas.ts
  polizaAportacionRetencionQna.routes.ts
```

Modificados:

- `src/modules/reportes/reportes.routes.ts`
- `src/di/container.ts`
- `package.json`
- `docs/reportes/POLIZA_APORTACION_RETENCION_QNA.md`

### 5.2 Flujo

```text
route
  -> requireAuth + requireRole('admin')
  -> Zod de query
  -> resolveOrganicaScope(user, {organica0, organica1}, 2)
  -> GetPolizaAportacionRetencionQnaQuery
     -> PolizaAportacionRetencionQnaRepository
        -> executeSelectableProcedure(
             'AQ_POL_APORTACION_RETENCION_QNA',
             [org0, org1, periodo],
             { scope: {org0, org1}, timeoutMs: HEAVY_SP }
           )
        -> mapearPolizas(rows)
  -> { ok: true, data }
```

### 5.3 Reglas del repositorio

- Usa `executeSelectableProcedure` con credencial de orgánica, no el usuario
  técnico.
- Mapea separadores a grupos en el orden del SP.
- Reordena las secciones a FA, FPE, FV, SAR, PMP.
- Genera `numeroPoliza: null` y descripción de periodo en el query.
- Redondea totales a dos decimales.
- Registra solo `periodo`, `org0`, `org1`, conteos y duración; nunca montos.
- Traduce timeout, permisos y procedimiento inexistente a errores controlados.

## 6. Diseño técnico frontend

### 6.1 Archivos

```text
src/entities/reportes/poliza-aportacion-retencion-qna/
src/services/reportes/poliza-aportacion-retencion-qna/
src/features/reportes/poliza-aportacion-retencion-qna/
src/features/reportes/afiliacion/ReportesAfiliacion.tsx
src/app/(private)/bitacora/SeccionMedia/Afiliacion/Reportes/page.tsx
```

Modificados:

- `src/entities/bitacora/bitacora.schema.ts`
- `src/features/bitacora/service.ts`
- `src/features/bitacora/components/ProcessSection.tsx`

### 6.2 Comportamiento

- `Reportes` se muestra después de `Análisis` y usa el estilo ISSSSPEA.
- El hub abre con la póliza seleccionada.
- Año y quincena se inicializan al periodo actual; no se permiten quincenas
  futuras del año actual.
- `org0` carga el catálogo de tipo entidad; `org1` depende de `org0`.
- Se precargan las orgánicas del token cuando existen.
- `Generar reporte` solo se habilita con los cuatro filtros completos.
- Si cambian los filtros después de consultar, se avisa que deben regenerarse.
- Estados: inicial, cargando, error, reporte disponible.
- La consulta anterior se aborta al generar de nuevo o desmontar.

### 6.3 PDF

- Se capturan los nodos de las hojas visibles con `html2canvas` y se ensamblan
  con `jsPDF` en carta vertical.
- Se genera una página por hoja; actualmente 4 o 5 según PMP.
- Si una hoja excede la altura de carta, se escala para caber.
- Nombre:
  `poliza-aportacion-retencion-qna_<org0><org1>_<QQAA>.pdf`.
- No se bloquea por diferencias entre Cargo y Abono.

### 6.4 Presentación de la hoja

- Encabezado con escudo, `Aplicación de la`, `Póliza de Diario No. ( )`,
  periodo y leyenda `I.S.S.S.S.P.E.A.`
- Título de la sección.
- Tabla `CUENTA`, `NOMBRE`, `CARGO`, `ABONO`.
- Cuentas del SP tal como llegan.
- Fila `Total` y pie con `Elaboró`, fecha/hora y `Página N de M`.
- Si no hay partidas: `Sin movimientos`.

## 7. Requisitos y criterios de aceptación

### REQ-01 Acceso desde bitácora

- [x] `Reportes` aparece después de `Análisis`.
- [x] Navega a `/bitacora/SeccionMedia/Afiliacion/Reportes`.
- [x] Usa el estilo ISSSSPEA y el layout privado.
- [x] No altera las demás acciones.

### REQ-02 Hub y filtros

- [x] Póliza es la primera opción y está seleccionada.
- [x] Año, quincena, org0 y org1 en cascada.
- [x] Valores del token precargados cuando existen.
- [x] Botón habilitado solo con filtros completos.
- [x] Aviso de filtros cambiados.
- [x] No hay consulta automática al abrir el hub.

### REQ-03 Consulta y estados

- [x] Loader y bloqueo de acciones durante la consulta.
- [x] Error 403 con mensaje de permiso.
- [x] Error 5xx controlado y reintentable.
- [x] Cancelación de la consulta anterior.
- [x] Fechas y quincenas inválidas bloqueadas en UI y backend.

### REQ-04 Visualización

- [x] FA, FPE, FV y SAR siempre; PMP si aplica.
- [x] Cuentas y conceptos fieles al SP.
- [x] Importes `es-MX` con dos decimales.
- [x] Totales por sección.
- [x] Pie con elaboró, fecha/hora y paginación.
- [x] Sin validación de descuadre.

### REQ-05 PDF

- [x] Botón disponible solo con datos.
- [x] Una página por hoja.
- [x] Nombre con orgánica y periodo.
- [x] `html2canvas` + `jsPDF` sin dependencias nuevas.
- [x] Error controlado si falla la generación.

### REQ-06 Seguridad

- [x] Endpoint con `requireAuth` y `requireRole('admin')`.
- [x] Alcance con `resolveOrganicaScope(..., 2)`.
- [x] Sin SQL, nombres de tablas ni errores crudos en la respuesta.
- [x] Logs sin montos ni datos personales.
- [x] Sin secretos en el repositorio.

## 8. Pruebas y evidencia

| Prueba                    | Comando                                                                 | Resultado                 |
| ------------------------- | ----------------------------------------------------------------------- | ------------------------- |
| Entorno de bases          | `npm run verify:database:environments`                                  | OK Calidad                |
| Contrato/mapping          | `npm run test:reportes:poliza`                                          | OK                        |
| Integración real Firebird | `npx tsx scripts/test-poliza-aportacion-retencion-qna.ts --integration` | OK, 32 filas, 5 secciones |
| Ruta HTTP real            | `npm run test:reportes:poliza:http`                                     | OK 401/403/400/200        |
| Build backend             | `npm run build`                                                         | OK                        |
| Typecheck frontend        | `npm run typecheck`                                                     | OK                        |
| Build frontend            | `npm run build`                                                         | OK                        |
| Lint archivos nuevos      | `npx eslint <rutas nuevas>`                                             | OK                        |

Pendiente:

- [ ] Validación visual lado a lado contra `docs/POLIZA.pdf` en Calidad.
- [ ] Exportar PDF real y verificar legibilidad, 4/5 páginas y nombre.
- [ ] Confirmar credenciales Firebird para todas las orgánicas que usarán el
      reporte.
- [ ] Desplegar backend y frontend a Calidad.
- [ ] Validar en Producción con autorización explícita.

## 9. Riesgos y mitigaciones

| Riesgo                                    | Impacto | Mitigación                                           |
| ----------------------------------------- | ------- | ---------------------------------------------------- |
| SP lento con muchas cuentas               | Medio   | Timeout `HEAVY_SP` y una hoja por sección            |
| Credencial Firebird faltante por orgánica | Alto    | Error 403 controlado y alta de credencial por DBA    |
| Diferencias con el PDF de ejemplo         | Medio   | Se conservan secciones y totales; cuentas son del SP |
| Contenido mayor a una página              | Bajo    | Escalado a altura de carta al exportar               |
| PMP no aparece en el PDF de ejemplo       | Bajo    | Hoja adicional solo cuando hay movimientos           |
| Descuadre contable                        | Bajo    | Decisión aprobada: no validar ni bloquear            |

## 10. Registro de avance

| Fecha      | Estado                | Evidencia                                           |
| ---------- | --------------------- | --------------------------------------------------- |
| 2026-10-26 | Especificación creada | Decisiones de ubicación, PDF y descuadre            |
| 2026-10-26 | Compuerta del SP      | Firebird Calidad, firma y muestra 1726 documentadas |
| 2026-10-26 | Backend implementado  | Build, contrato, integración y HTTP OK              |
| 2026-10-26 | Frontend implementado | Typecheck, lint dirigido y build OK                 |
| 2026-10-26 | Pendiente validación  | Comparación visual, PDF real y despliegue a Calidad |

## 11. Definición de terminado

- [x] Compuerta del SP completa y documentada.
- [x] Backend y frontend implementados.
- [x] Pruebas de contrato, integración y HTTP en verde.
- [x] Build backend y build frontend en verde.
- [ ] Validación visual y PDF real en Calidad.
- [ ] Documento de contrato y ADR versionados.
- [ ] Despliegue a Calidad.
- [ ] Producción con autorización explícita.
