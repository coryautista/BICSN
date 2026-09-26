import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [packager, migration, preflight, deployTemplate] = await Promise.all([
  readFile(new URL('./package-production-deploy.ts', import.meta.url), 'utf8'),
  readFile(new URL('./migrate-firebird-catalog-produccion.ts', import.meta.url), 'utf8'),
  readFile(new URL('./preflight-firebird-catalog-produccion-readonly.ts', import.meta.url), 'utf8'),
  readFile(new URL('../deploy_produccion.template.sh', import.meta.url), 'utf8'),
]);

for (let number = 24; number <= 27; number += 1) {
  const migrationPattern = new RegExp(`database/migrations/[^']+_${number}_`);
  assert.match(packager, migrationPattern, `El paquete de Produccion debe incluir la migracion ${number}`);
  assert.match(migration, migrationPattern, `El runner de Produccion debe incluir la migracion ${number}`);
}
assert.match(packager, /status', '--porcelain', '--untracked-files=all'/);
assert.match(migration, /--confirm-production=SII-ISSSSPEA-PROD/);
assert.match(migration, /--backup-reference=/);
assert.match(migration, /DATABASE_ENVIRONMENTS\.PRODUCCION/);
assert.match(preflight, /readOnly:\s*true/);
assert.match(preflight, /secretsRead:\s*false/);
assert.match(preflight, /secretsDecrypted:\s*false/);
assert.match(preflight, /FIREBIRD_CATALOG_ORGANICAS_SIN_CREDENCIAL/);
assert.match(preflight, /NULLIF\(LTRIM\(RTRIM\(RolFirebird\)\)/);
assert.doesNotMatch(preflight, /decryptSecret|SecretoHex|SELECT\s+SecretoCifrado/i);
assert.match(deployTemplate, /set_env_value FIREBIRD_CATALOG_ENABLED true "\$PRODUCTION_DIR\/\.env"/);
assert.match(deployTemplate, /set_env_value QNA_LEGACY_DUAL_WRITE_ENABLED true "\$PRODUCTION_DIR\/\.env"/);
assert.doesNotMatch(deployTemplate, /set_env_value FIREBIRD_CATALOG_MASTER_KEY/);
assert.match(deployTemplate, /ENCFS_PASSWORD_FILE=.*\/root\/\.config\/bicsn\/encfs\.pass/);
assert.match(deployTemplate, /MOUNTED_HERE=false/);
assert.match(deployTemplate, /if \[ "\$MOUNTED_HERE" = true \]/);
assert.doesNotMatch(deployTemplate, /SUDO_PASS|ENCFS_PASS=/);

console.log('FIREBIRD_CATALOG_PRODUCTION_TOOLING_CONTRACTS_OK');
