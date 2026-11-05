/*
  20261104_41_backfill_afiliado_org_vigente.sql
  Backfill de afi.AfiliadoOrgVigente desde afi.AfiliadoOrg.

  Reglas:
    - Solo filas con activo = 1 e interno IS NOT NULL.
    - Por identidad (Interno + ClaveOrganica0..3) se elige una fila canonica:
      primero la que tiene categoria y despues el id mayor.
    - Si una identidad tiene mas de una fila con categoria, ABORTA con detalle
      para resolucion manual.
    - Las filas sin categoria tambien se migran como ACTIVA con categoria NULL.
    - Idempotente: no inserta si ya existe una fila ACTIVA para la identidad.
    - Trazabilidad: AfiliadoOrgIdOrigen y CreatedBy = 'BACKFILL_20261104'.

  No ejecutar contra Firebird.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  THROW 52120, 'No existe afi.AfiliadoOrg en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.AfiliadoOrgVigente', N'U') IS NULL
  THROW 52121, 'No existe afi.AfiliadoOrgVigente. Ejecute la migracion 20261104_39 primero.', 1;

IF COL_LENGTH(N'afi.AfiliadoOrg', N'fechaMovAlt') IS NULL
  THROW 52122, 'No existe afi.AfiliadoOrg.fechaMovAlt; no se puede determinar FechaInicio del backfill.', 1;

DECLARE @Ambiguas TABLE (
  Interno INT NOT NULL,
  ClaveOrganica0 VARCHAR(30) NULL,
  ClaveOrganica1 VARCHAR(30) NULL,
  ClaveOrganica2 VARCHAR(30) NULL,
  ClaveOrganica3 VARCHAR(30) NULL,
  FilasConCategoria INT NOT NULL,
  AfiliadoOrgIdMinimo BIGINT NOT NULL,
  AfiliadoOrgIdMaximo BIGINT NOT NULL
);

INSERT INTO @Ambiguas (Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3, FilasConCategoria, AfiliadoOrgIdMinimo, AfiliadoOrgIdMaximo)
SELECT ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3,
       COUNT(*), MIN(ao.id), MAX(ao.id)
FROM afi.AfiliadoOrg ao
WHERE ao.activo = 1
  AND ao.interno IS NOT NULL
  AND ao.CategoriaPuestoOrgId IS NOT NULL
GROUP BY ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
HAVING COUNT(*) > 1;

DECLARE @TotalAmbiguas INT = (SELECT COUNT(*) FROM @Ambiguas);
DECLARE @Mensaje NVARCHAR(2048);
DECLARE @Detalle NVARCHAR(1000);

SELECT
  (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE activo = 1 AND interno IS NOT NULL) AS FilasOrigen,
  (SELECT COUNT(*) FROM (
     SELECT ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
     FROM afi.AfiliadoOrg ao
     WHERE ao.activo = 1 AND ao.interno IS NOT NULL
     GROUP BY ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
   ) g) AS IdentidadesOrigen,
  @TotalAmbiguas AS IdentidadesAmbiguas,
  (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE Estado = 'ACTIVA') AS ActivasAntes;

IF @TotalAmbiguas > 0
BEGIN
  SELECT TOP (50)
    Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
    FilasConCategoria, AfiliadoOrgIdMinimo, AfiliadoOrgIdMaximo
  FROM @Ambiguas
  ORDER BY Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3;

  SET @Detalle = (
    SELECT TOP (5)
      CONCAT(
        N'interno=', a.Interno,
        N' org=', ISNULL(a.ClaveOrganica0, N''),
        N'/', ISNULL(a.ClaveOrganica1, N''),
        N'/', ISNULL(a.ClaveOrganica2, N''),
        N'/', ISNULL(a.ClaveOrganica3, N''),
        N' filas=', a.FilasConCategoria,
        N'; '
      ) AS [text()]
    FROM @Ambiguas a
    ORDER BY a.Interno, a.ClaveOrganica0, a.ClaveOrganica1, a.ClaveOrganica2, a.ClaveOrganica3
    FOR XML PATH('')
  );

  SET @Mensaje = CONCAT(
    N'BACKFILL ABORTADO: ', @TotalAmbiguas,
    N' identidad(es) tienen mas de una fila con categoria en afi.AfiliadoOrg. ',
    N'Requiere resolucion manual antes de continuar. Detalle: ', ISNULL(@Detalle, N'')
  );

  THROW 52123, @Mensaje, 1;
END;

DECLARE @Insertadas INT = 0;

BEGIN TRY
  /* El backfill migra el estado inicial: no debe generar historico ni validar
     categorias historicas contra la vigencia actual. */
  EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = 1;

  BEGIN TRANSACTION;

  ;WITH Candidatos AS (
    SELECT
      ao.id AS AfiliadoOrgId,
      ao.afiliadoId,
      ao.interno,
      ao.claveOrganica0,
      ao.claveOrganica1,
      ao.claveOrganica2,
      ao.claveOrganica3,
      ao.CategoriaPuestoOrgId,
      ao.sueldo,
      ao.porcentaje,
      ao.bc,
      ao.fechaMovAlt,
      ROW_NUMBER() OVER (
        PARTITION BY ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
        ORDER BY CASE WHEN ao.CategoriaPuestoOrgId IS NOT NULL THEN 0 ELSE 1 END, ao.id DESC
      ) AS rn
    FROM afi.AfiliadoOrg ao
    WHERE ao.activo = 1
      AND ao.interno IS NOT NULL
  )
  INSERT INTO afi.AfiliadoOrgVigente (
    AfiliadoId, Interno,
    ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
    CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc,
    Estado, FechaInicio, FechaFin, AfiliadoOrgIdOrigen, CreatedBy
  )
  SELECT
    c.afiliadoId, c.interno,
    c.claveOrganica0, c.claveOrganica1, c.claveOrganica2, c.claveOrganica3,
    c.CategoriaPuestoOrgId,
    CONVERT(DECIMAL(18,2), c.sueldo),
    CONVERT(DECIMAL(9,4), c.porcentaje),
    c.bc,
    'ACTIVA',
    COALESCE(CONVERT(DATE, c.fechaMovAlt), CONVERT(DATE, SYSUTCDATETIME())),
    NULL,
    c.AfiliadoOrgId,
    N'BACKFILL_20261104'
  FROM Candidatos c
  WHERE c.rn = 1
    AND NOT EXISTS (
      SELECT 1
      FROM afi.AfiliadoOrgVigente v
      WHERE v.Estado = 'ACTIVA'
        AND v.Interno = c.interno
        AND (v.ClaveOrganica0 = c.claveOrganica0 OR (v.ClaveOrganica0 IS NULL AND c.claveOrganica0 IS NULL))
        AND (v.ClaveOrganica1 = c.claveOrganica1 OR (v.ClaveOrganica1 IS NULL AND c.claveOrganica1 IS NULL))
        AND (v.ClaveOrganica2 = c.claveOrganica2 OR (v.ClaveOrganica2 IS NULL AND c.claveOrganica2 IS NULL))
        AND (v.ClaveOrganica3 = c.claveOrganica3 OR (v.ClaveOrganica3 IS NULL AND c.claveOrganica3 IS NULL))
    );

  SET @Insertadas = @@ROWCOUNT;

  COMMIT TRANSACTION;

  EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = NULL;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0
    ROLLBACK TRANSACTION;

  EXEC sys.sp_set_session_context @key = N'CategoriaPuestoVigenteSkipHistorico', @value = NULL;

  THROW;
END CATCH;

SELECT
  @Insertadas AS FilasInsertadas,
  (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE Estado = 'ACTIVA') AS ActivasDespues,
  (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE CreatedBy = N'BACKFILL_20261104') AS FilasBackfill;
GO
