export const DATABASE_ENVIRONMENTS = {
  DESARROLLO: {
    sqlDatabase: 'SII-ISSSSPEA-DES',
    firebirdDatabase: '/db/db/dbRestaura.fdb'
  },
  CALIDAD: {
    sqlDatabase: 'SII-ISSSSPEA',
    firebirdDatabase: '/db/db/dbQna1426.fdb'
  },
  PRODUCCION: {
    sqlDatabase: 'SII-ISSSSPEA-PROD',
    firebirdDatabase: 'Afiliados'
  }
} as const;

export const PRODUCTION_FIREBIRD_TARGETS = {
  AFILIADOS: {
    host: '10.20.1.8',
    port: 3050,
    database: 'Afiliados'
  },
  QNA1326: {
    host: '10.20.1.9',
    port: 3050,
    database: '/db/db/dbQna1326.fdb'
  }
} as const;

export type ProductionFirebirdTarget = keyof typeof PRODUCTION_FIREBIRD_TARGETS;

export function requireProductionFirebirdTarget(value: string | undefined): {
  name: ProductionFirebirdTarget;
  host: string;
  port: number;
  database: string;
} {
  const name = value?.trim().toUpperCase();
  if (name !== 'AFILIADOS' && name !== 'QNA1326') {
    throw new Error('PRODUCTION_FIREBIRD_TARGET_REQUERIDO: use AFILIADOS o QNA1326');
  }
  return { name, ...PRODUCTION_FIREBIRD_TARGETS[name] };
}

export type DatabaseEnvironment = keyof typeof DATABASE_ENVIRONMENTS;

export function resolveDatabaseEnvironment(
  sqlDatabase: string,
  firebirdDatabase: string
): DatabaseEnvironment | null {
  if (
    sqlDatabase === DATABASE_ENVIRONMENTS.PRODUCCION.sqlDatabase
    && Object.values(PRODUCTION_FIREBIRD_TARGETS).some((target) => target.database === firebirdDatabase)
  ) {
    return 'PRODUCCION';
  }
  const match = Object.entries(DATABASE_ENVIRONMENTS).find(([, databases]) =>
    databases.sqlDatabase === sqlDatabase && databases.firebirdDatabase === firebirdDatabase
  );
  return (match?.[0] as DatabaseEnvironment | undefined) ?? null;
}

export function resolveSqlDatabaseEnvironment(sqlDatabase: string): DatabaseEnvironment | null {
  const match = Object.entries(DATABASE_ENVIRONMENTS).find(([, databases]) =>
    databases.sqlDatabase === sqlDatabase
  );
  return (match?.[0] as DatabaseEnvironment | undefined) ?? null;
}

export function assertDatabaseEnvironment(
  environment: DatabaseEnvironment,
  sqlDatabase: string,
  firebirdDatabase: string
): void {
  const expected = DATABASE_ENVIRONMENTS[environment];
  const firebirdValido = environment === 'PRODUCCION'
    ? Object.values(PRODUCTION_FIREBIRD_TARGETS).some((target) => target.database === firebirdDatabase)
    : firebirdDatabase === expected.firebirdDatabase;
  if (sqlDatabase !== expected.sqlDatabase || !firebirdValido) {
    const firebirdEsperado = environment === 'PRODUCCION'
      ? Object.values(PRODUCTION_FIREBIRD_TARGETS).map((target) => target.database).join(' o ')
      : expected.firebirdDatabase;
    throw new Error(
      `DATABASE_ENVIRONMENT_MISMATCH: ${environment} requiere SQL=${expected.sqlDatabase} y Firebird=${firebirdEsperado}`
    );
  }
}
