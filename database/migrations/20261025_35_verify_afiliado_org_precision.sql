SET NOCOUNT ON;

DECLARE @Fallos TABLE (Prueba VARCHAR(100) NOT NULL, Detalle NVARCHAR(500) NOT NULL);

IF OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.AfiliadoOrg no existe');
ELSE
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND c.name = N'sueldo'
      AND t.name = N'decimal' AND c.precision = 38 AND c.scale = 15
  ) INSERT INTO @Fallos VALUES ('PRECISION', N'AfiliadoOrg.sueldo no es DECIMAL(38,15)');

  IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND c.name = N'otrasPrestaciones'
      AND t.name = N'decimal' AND c.precision = 38 AND c.scale = 15
  ) INSERT INTO @Fallos VALUES ('PRECISION', N'AfiliadoOrg.otrasPrestaciones no es DECIMAL(38,15)');

  IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND c.name = N'quinquenios'
      AND t.name = N'decimal' AND c.precision = 38 AND c.scale = 15
  ) INSERT INTO @Fallos VALUES ('PRECISION', N'AfiliadoOrg.quinquenios no es DECIMAL(38,15)');

  IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND c.name = N'porcentaje'
      AND t.name = N'decimal' AND c.precision = 18 AND c.scale = 15
  ) INSERT INTO @Fallos VALUES ('PRECISION', N'AfiliadoOrg.porcentaje no es DECIMAL(18,15)');
END;

SELECT Prueba, Detalle FROM @Fallos ORDER BY Prueba, Detalle;

SELECT CASE WHEN EXISTS (SELECT 1 FROM @Fallos)
  THEN 'AFILIADO_ORG_PRECISION_VERIFICACION_FALLO'
  ELSE 'AFILIADO_ORG_PRECISION_VERIFICACION_OK'
END AS Resultado;
GO
