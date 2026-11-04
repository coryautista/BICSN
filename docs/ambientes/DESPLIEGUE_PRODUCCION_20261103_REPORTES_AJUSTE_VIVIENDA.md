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
