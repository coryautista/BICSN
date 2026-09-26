import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const script = await readFile(new URL('./revert-qna-application-sql.ts', import.meta.url), 'utf8');
const migration = await readFile(new URL('../database/migrations/20260926_28_create_qna_sql_reversion_audit.sql', import.meta.url), 'utf8');

assert.match(script, /const execute = args\.has\('--execute'\)/);
assert.match(script, /--confirm-sql/);
assert.match(script, /--confirm-firebird/);
assert.match(script, /AP_G_APLICADO_TIPO/);
assert.match(script, /executeSafeQuery/);
assert.doesNotMatch(script, /executeTechnicalQuery\([^)]*(INSERT|UPDATE|DELETE|EXECUTE)/s);
assert.match(script, /TERMINADO','FIREBIRD_REVERTIDO/);
assert.match(script, /REVERSION_ADMINISTRATIVA/);
assert.match(script, /DELETE afec\.BitacoraAfectacionOrg/);
assert.match(script, /if \(execute\) await transaction\.commit\(\); else await transaction\.rollback\(\)/);
assert.match(migration, /QnaReversionAdministrativa/);
assert.match(migration, /TR_QnaReversionAdministrativa_Inmutable/);
assert.match(migration, /REVERSION_ADMINISTRATIVA/);

process.stdout.write('QNA_SQL_REVERSION_CONTRACTS_OK\n');
