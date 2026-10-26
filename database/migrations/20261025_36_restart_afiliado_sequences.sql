/*
  Reincronizacion de las secuencias de afi.Afiliado y afi.AfiliadoOrg con el
  maximo id realmente persistido. La restauracion historica dejo filas con ids
  mayores al valor actual de las secuencias, lo que provoca violaciones de PK
  en inserciones nuevas.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF OBJECT_ID(N'afi.Afiliado', N'U') IS NULL OR OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  THROW 53100, 'No existen afi.Afiliado o afi.AfiliadoOrg en la base seleccionada.', 1;

DECLARE @MaxAfiliado BIGINT = (SELECT ISNULL(MAX(CAST(id AS BIGINT)), 0) FROM afi.Afiliado);
DECLARE @MaxAfiliadoOrg BIGINT = (SELECT ISNULL(MAX(CAST(id AS BIGINT)), 0) FROM afi.AfiliadoOrg);
DECLARE @Sql NVARCHAR(MAX);

IF EXISTS (SELECT 1 FROM sys.sequences WHERE object_id = OBJECT_ID(N'afi.seq_afi_Afiliado_id'))
BEGIN
  SET @Sql = N'ALTER SEQUENCE afi.seq_afi_Afiliado_id RESTART WITH ' + CAST(@MaxAfiliado + 1 AS NVARCHAR(20)) + N';';
  EXEC sys.sp_executesql @Sql;
END
ELSE
  THROW 53101, 'No existe afi.seq_afi_Afiliado_id.', 1;

IF EXISTS (SELECT 1 FROM sys.sequences WHERE object_id = OBJECT_ID(N'afi.seq_afi_AfiliadoOrg_id'))
BEGIN
  SET @Sql = N'ALTER SEQUENCE afi.seq_afi_AfiliadoOrg_id RESTART WITH ' + CAST(@MaxAfiliadoOrg + 1 AS NVARCHAR(20)) + N';';
  EXEC sys.sp_executesql @Sql;
END
ELSE
  THROW 53102, 'No existe afi.seq_afi_AfiliadoOrg_id.', 1;
GO
