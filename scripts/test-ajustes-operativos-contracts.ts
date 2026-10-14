import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const migration = await readFile(new URL('../database/migrations/20261001_30_create_ajustes_operativo.sql', import.meta.url), 'utf8');
const verify = await readFile(new URL('../database/migrations/20261001_31_verify_ajustes_operativo.sql', import.meta.url), 'utf8');
const repo = await readFile(new URL('../src/modules/ajustesOperativos/infrastructure/persistence/AjustesOperativosRepository.ts', import.meta.url), 'utf8');
const errors = await readFile(new URL('../src/modules/ajustesOperativos/domain/errors.ts', import.meta.url), 'utf8');
const routes = await readFile(new URL('../src/modules/ajustesOperativos/ajustesOperativos.routes.ts', import.meta.url), 'utf8');
const schemas = await readFile(new URL('../src/modules/ajustesOperativos/ajustesOperativos.schemas.ts', import.meta.url), 'utf8');
const liquidacion = await readFile(new URL('../src/modules/liquidacionQna/infrastructure/persistence/LiquidacionQnaRepository.ts', import.meta.url), 'utf8');
const linea = await readFile(new URL('../src/modules/reportes/aplicacionesQNA/application/commands/GenerateLineaCapturaPeriodoCommand.ts', import.meta.url), 'utf8');
const container = await readFile(new URL('../src/di/container.ts', import.meta.url), 'utf8');
const registrar = await readFile(new URL('../src/app/routeRegistrar.ts', import.meta.url), 'utf8');

assert.match(migration, /CREATE SCHEMA ajustes/);
assert.match(migration, /ajustes\.Operacion/);
assert.match(migration, /ajustes\.OperacionEvento/);
assert.match(migration, /TR_Operacion_Inmutable/);
assert.match(migration, /TR_OperacionEvento_Inmutable/);
assert.match(migration, /vOperacionEstado/);
assert.match(migration, /THROW 51920/);
assert.match(migration, /THROW 51921/);
assert.match(migration, /SQL_REVERTIDO_FIREBIRD_PENDIENTE/);
assert.match(migration, /UQ_AjustesOperacion_Idempotencia/);

assert.match(verify, /AJUSTES_OPERATIVO_VERIFICACION_FALLO/);
assert.match(verify, /is_disabled/);

assert.match(repo, /ISOLATION_LEVEL\.SERIALIZABLE/);
assert.match(repo, /sp_getapplock/);
assert.match(repo, /AJUSTES_OPERATIVOS_EXECUTE_ENABLED/);
assert.match(repo, /SQL_REVERTIDO_FIREBIRD_PENDIENTE/);
assert.match(repo, /hashPreviewInvalido/);
assert.match(repo, /INSERT INTO afi\.AfiliadoStatusHistory/);
assert.match(repo, /UPDATE afi\.Movimiento SET estatus='C'/);
assert.match(repo, /DELETE FROM dbo\.NominaAplicacionQnalDetalle/);
assert.match(repo, /DELETE FROM dbo\.NominaAplicacionQnalCarga/);
assert.match(repo, /UPDATE afec\.BitacoraAfectacionOrg/);
assert.match(repo, /existeAjusteFirebirdPendiente/);
assert.match(repo, /ajusteFirebirdPendiente/);
assert.match(errors, /AJUSTE_OPERATIVO_FIREBIRD_PENDIENTE/);
assert.match(errors, /AJUSTE_EJECUCION_DESHABILITADA/);
assert.match(repo, /await transaction\.commit\(\)/);
assert.match(repo, /await transaction\.rollback\(\)\.catch/);

assert.match(routes, /requireRole\('ajustes_sistemas'\)/);
assert.doesNotMatch(routes, /200: \{ type: 'object' \}/);
assert.match(routes, /\/ajustes\/bajas/);
assert.match(routes, /\/ajustes\/bajas\/:movimientoId\/preview/);
assert.match(routes, /\/ajustes\/bajas\/:movimientoId\/revertir-sql/);
assert.match(routes, /\/ajustes\/operaciones\/:uuid/);
assert.match(routes, /AJUSTE_BASE_NO_COINCIDE/);

assert.match(schemas, /HashPatron/);
assert.match(schemas, /idempotencyKey/);
assert.match(schemas, /confirmacionBaseSql/);

assert.match(liquidacion, /assertNoAjusteFirebirdPendiente/);
assert.match(linea, /assertNoAjusteFirebirdPendiente/);
assert.match(container, /ajustesOperativosRepo/);
assert.match(container, /revertirBajaSqlCommand/);
assert.match(registrar, /ajustesOperativosRoutes/);
assert.match(registrar, /\/v1\/sistemas/);
assert.match(registrar, /AJUSTES: 'ajustes'/);

process.stdout.write('AJUSTES_OPERATIVOS_CONTRACTS_OK\n');
