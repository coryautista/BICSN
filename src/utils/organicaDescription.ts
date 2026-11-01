type OrganicaTable = 'ORGANICA_1' | 'ORGANICA_2' | 'ORGANICA_3';

interface LegacyOrganicaDescription {
  table: OrganicaTable;
  keys: readonly string[];
  from: string;
  to: string;
}

// These five rows contain byte A5 in a DESCRIPCION column with charset NONE.
// A5 is Ñ in DOS850 but ¥ in WIN1252; all other observed accents in these
// catalogs are Windows-1252. Keep this correction key- and value-specific.
const DOS850_N_TILDE_ROWS: readonly LegacyOrganicaDescription[] = [
  {
    table: 'ORGANICA_3',
    keys: ['02', '01', '06', '10'],
    from: 'DELEGACION RURAL PE¥UELAS (NO)',
    to: 'DELEGACION RURAL PEÑUELAS (NO)',
  },
  {
    table: 'ORGANICA_3',
    keys: ['02', '01', '06', '60'],
    from: 'DELEGACION RURAL CA¥ADA H (NO)',
    to: 'DELEGACION RURAL CAÑADA H (NO)',
  },
  {
    table: 'ORGANICA_3',
    keys: ['02', '02', '01', '15'],
    from: 'DEPTO. EVAL AL DESEMPE¥O (NO)',
    to: 'DEPTO. EVAL AL DESEMPEÑO (NO)',
  },
  {
    table: 'ORGANICA_3',
    keys: ['02', '02', '01', '27'],
    from: 'DEPTO  IMPLEMENT Y SE¥ALIZACIO',
    to: 'DEPTO  IMPLEMENT Y SEÑALIZACIO',
  },
  {
    table: 'ORGANICA_3',
    keys: ['02', '10', '09', '50'],
    from: 'DELEG RURAL CA¥ADA HONDA',
    to: 'DELEG RURAL CAÑADA HONDA',
  },
];

export function decodeOrganicaDescription(
  table: OrganicaTable,
  row: Record<string, unknown>,
): string {
  if (row.DESCRIPCION === null || row.DESCRIPCION === undefined) {
    return row.DESCRIPCION as unknown as string;
  }
  const description = String(row.DESCRIPCION);
  const keys = [
    row.CLAVE_ORGANICA_0,
    row.CLAVE_ORGANICA_1,
    row.CLAVE_ORGANICA_2,
    row.CLAVE_ORGANICA_3,
  ].filter((key) => key !== undefined && key !== null).map((key) => String(key).trim());
  const exception = DOS850_N_TILDE_ROWS.find((candidate) =>
    candidate.table === table
    && candidate.keys.length === keys.length
    && candidate.keys.every((key, index) => key === keys[index])
    && candidate.from === description.trim(),
  );

  return exception ? exception.to : description;
}
