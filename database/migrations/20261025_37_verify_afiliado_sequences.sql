SET NOCOUNT ON;

DECLARE @Fallos TABLE (Prueba VARCHAR(100) NOT NULL, Detalle NVARCHAR(500) NOT NULL);
DECLARE @MaxAfiliado BIGINT = (SELECT ISNULL(MAX(CAST(id AS BIGINT)), 0) FROM afi.Afiliado);
DECLARE @MaxAfiliadoOrg BIGINT = (SELECT ISNULL(MAX(CAST(id AS BIGINT)), 0) FROM afi.AfiliadoOrg);
DECLARE @ValorAfiliado BIGINT = (SELECT CAST(s.current_value AS BIGINT) FROM sys.sequences s WHERE s.object_id = OBJECT_ID(N'afi.seq_afi_Afiliado_id'));
DECLARE @ValorAfiliadoOrg BIGINT = (SELECT CAST(s.current_value AS BIGINT) FROM sys.sequences s WHERE s.object_id = OBJECT_ID(N'afi.seq_afi_AfiliadoOrg_id'));

IF @ValorAfiliado IS NULL
  INSERT INTO @Fallos VALUES ('SECUENCIA', N'No existe afi.seq_afi_Afiliado_id');
ELSE IF @ValorAfiliado < @MaxAfiliado
  INSERT INTO @Fallos VALUES ('SECUENCIA', N'seq_afi_Afiliado_id esta por debajo del maximo id persistido');

IF @ValorAfiliadoOrg IS NULL
  INSERT INTO @Fallos VALUES ('SECUENCIA', N'No existe afi.seq_afi_AfiliadoOrg_id');
ELSE IF @ValorAfiliadoOrg < @MaxAfiliadoOrg
  INSERT INTO @Fallos VALUES ('SECUENCIA', N'seq_afi_AfiliadoOrg_id esta por debajo del maximo id persistido');

SELECT Prueba, Detalle FROM @Fallos ORDER BY Prueba, Detalle;

SELECT CASE WHEN EXISTS (SELECT 1 FROM @Fallos)
  THEN 'AFILIADO_SEQUENCES_VERIFICACION_FALLO'
  ELSE 'AFILIADO_SEQUENCES_VERIFICACION_OK'
END AS Resultado;
GO
