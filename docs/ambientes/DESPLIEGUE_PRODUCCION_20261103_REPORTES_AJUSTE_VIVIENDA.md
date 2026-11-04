# Despliegue a Producción — Reportes de Afiliación y ajuste de redondeo Vivienda

Estado: **en ejecución (2026-11-03)**.
Destino Firebird seleccionado explícitamente: **AFILIADOS** (`10.20.1.8:3050`).
Nota del usuario: **QNA1326 ya no existe**. No se retira de la matriz ni de los scripts
sin verificación y autorización explícita; para esta publicación solo se usa AFILIADOS.

## 1. Alcance publicado

| Componente | Contenido | Commit |
|---|---|---|
| Backend | Reporte REVISA por afiliado (`GET /v1/reportes/revision/por-afiliado`) | `a15b4f4` |
| Backend | Ajuste de redondeo FH/FV (paridad con fórmula legacy) | `32fb225` |
| Front Administrador | Póliza de aportación-retención y Revisión por Afiliado en Reportes de Afiliación | `27ca18d` |

## 2. Base de la decisión

- Diferencia histórica QNA 20/2026 (04-24-01-01): FV snapshot 19,514.52 vs Firebird/DELPHI 19,514.39.
- Causa: fórmula legacy `FV = redondeo(SBC×1.75%) − redondeo(SBC×0.35%)`.
- El kernel se alineó; validación agregada sobre 171 empleados reproduce
  FH 4,878.68 / FV 19,514.39 / Vivienda 24,393.07.
- La QNA 20 ya aplicada **no se corrige en este despliegue**; requiere plan y
  autorización separados (preview + rectificación con trazabilidad).

## 3. Evidencia previa (Calidad)

- `CALIDAD_DEPLOY_OK` con artefacto `BICSN-calidad-20261103T083857Z.tar.gz`.
- `/health/detailed` 200 (mssql, firebird, dependencies, qna_legacy_dual_write).
- `GET /v1/reportes/revision/por-afiliado` y `GET /v1/reportes/revision` responden 401 sin token.
- Consulta por afiliado 1726: 167 afiliados, concepto 2 `coincideConRevisa = true`.

## 4. Pasos de producción

1. `npm run verify:database:environments` y preflight de Producción (solo lectura).
2. `npm run package:deploy:produccion` con `PRODUCTION_FIREBIRD_TARGET=AFILIADOS`.
3. `subir.bat preparar-produccion AFILIADOS`.
4. `subir.bat produccion CONFIRMAR-SII-ISSSSPEA-PROD AFILIADOS`.
5. Verificar `/health/detailed` y presencia de rutas.
6. Publicar Front Administrador y validar reportes.

## 5. Rollback

- Backend: conservar el artefacto previo y el `.env` remoto; recrear el contenedor
  `bicsn-prod-api` con la imagen anterior.
- Front: conservar el paquete previo para redeploy.
- Sin cambios de datos: la corrección de la QNA 20 no forma parte de este despliegue.

## 6. Bitácora de ejecución

- (pendiente) resultado de preflight, artefactos, hashes y verificaciones.

## 7. Resultado de la ejecución (2026-11-03/04)

### Backend (Producción, AFILIADOS)
- Preflight: `PRODUCTION_PREFLIGHT_READONLY_OK` (con `FIREBIRD_TIMEOUT_MS=180000`; el primer intento agotó 30 s en Firebird).
- Artefacto: `BICSN-produccion-20261104T040432Z.tar.gz`,
  SHA-256 `6728E9248E37F266AC406408210074A0C42EA880CA37FC0CBF92A5CFA82E135C`.
- Commit fuente empaquetado: `9eca6d0`.
- Despliegue: `PRODUCCION_DEPLOY_OK` y `PRODUCCION_ONLY_DEPLOY_OK firebird_target=AFILIADOS`;
  contenedor `bicsn-prod-api` recreado; Calidad intacta (`quality=d113061d...`).
- Salud: `GET http://10.20.1.92:9090/health/detailed` → 200 (mssql, firebird, dependencies sanos).
- Rutas: `/v1/reportes/revision` y `/v1/reportes/revision/por-afiliado` → 401 sin token.
- E2E autenticado: login admin OK; `por-afiliado` periodo 2026 → **172 afiliados,
  13 conceptos, COMPLETADA**.

### Front Administrador (Producción)
- Artefacto: `ISS-F-Administrador-deploy-20261103-2206.rar`,
  SHA-256 `72d70c356262914b9867691dc9a3042358425fd081874ea7066dd703058f9684`.
- Contenedor `iss-f-administrador-prod` arriba en puerto 80; `GET /login` → 200.
- Calidad intacta: `iss-f-administrador-dev` conserva id `6a67d48f...`.

### Incidencias y correcciones
- `generar-deploy-rar.bat` falló por dos defectos:
  1. `Get-FileHash` no disponible en este entorno.
  2. `!=` dentro de `echo` se pierde por la expansión diferida del `.bat`, corrompiendo el script remoto.
- El despliegue del front se completó con pasos explícitos equivalentes (hash con `certutil`,
  copia, `unrar`, `docker compose up -d --build`), verificando que Calidad no cambiara.
- Ambos defectos quedaron corregidos en el script para futuras publicaciones.

### Pendiente
- Corrección histórica de la QNA 20 (concepto 2, FV 19,514.52 → 19,514.39):
  plan separado con preview, autorización y trazabilidad.
- Validar en Producción la siguiente quincena generada con el kernel ajustado.
- Correccion del script del front: commit e666f69 en `ISS-F-Administrador` (hash con .NET y comparacion sin `!=`).
