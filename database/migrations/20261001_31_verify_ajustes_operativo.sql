SET NOCOUNT ON;

DECLARE @Fallos TABLE(Prueba VARCHAR(100),Detalle NVARCHAR(500));

IF SCHEMA_ID(N'ajustes') IS NULL
  INSERT INTO @Fallos VALUES('ESQUEMA','ajustes no existe');

IF OBJECT_ID(N'ajustes.Operacion',N'U') IS NULL
  INSERT INTO @Fallos VALUES('TABLA','ajustes.Operacion no existe');
ELSE
BEGIN
  IF NOT EXISTS(SELECT 1 FROM sys.key_constraints WHERE name='PK_AjustesOperacion')
    INSERT INTO @Fallos VALUES('PK','PK_AjustesOperacion ausente');
  IF NOT EXISTS(SELECT 1 FROM sys.key_constraints WHERE name='UQ_AjustesOperacion_Uuid')
    INSERT INTO @Fallos VALUES('UQ','UQ_AjustesOperacion_Uuid ausente');
  IF NOT EXISTS(SELECT 1 FROM sys.key_constraints WHERE name='UQ_AjustesOperacion_Idempotencia')
    INSERT INTO @Fallos VALUES('UQ','UQ_AjustesOperacion_Idempotencia ausente');
  IF NOT EXISTS(SELECT 1 FROM sys.check_constraints WHERE name='CK_AjustesOperacion_Tipo')
    INSERT INTO @Fallos VALUES('CK','CK_AjustesOperacion_Tipo ausente');
END;

IF OBJECT_ID(N'ajustes.OperacionEvento',N'U') IS NULL
  INSERT INTO @Fallos VALUES('TABLA','ajustes.OperacionEvento no existe');
ELSE
BEGIN
  IF NOT EXISTS(SELECT 1 FROM sys.check_constraints WHERE name='CK_AjustesOperacionEvento_Tipo')
    INSERT INTO @Fallos VALUES('CK','CK_AjustesOperacionEvento_Tipo ausente');
END;

IF OBJECT_ID(N'ajustes.vOperacionEstado',N'V') IS NULL
  INSERT INTO @Fallos VALUES('VISTA','ajustes.vOperacionEstado no existe');

IF OBJECT_ID(N'ajustes.TR_Operacion_Inmutable',N'TR') IS NULL
  INSERT INTO @Fallos VALUES('TRIGGER','TR_Operacion_Inmutable ausente');

IF OBJECT_ID(N'ajustes.TR_OperacionEvento_Inmutable',N'TR') IS NULL
  INSERT INTO @Fallos VALUES('TRIGGER','TR_OperacionEvento_Inmutable ausente');

IF EXISTS(SELECT 1 FROM sys.triggers WHERE name='TR_Operacion_Inmutable' AND is_disabled=1)
  INSERT INTO @Fallos VALUES('TRIGGER','TR_Operacion_Inmutable deshabilitado');

IF EXISTS(SELECT 1 FROM sys.triggers WHERE name='TR_OperacionEvento_Inmutable' AND is_disabled=1)
  INSERT INTO @Fallos VALUES('TRIGGER','TR_OperacionEvento_Inmutable deshabilitado');

SELECT Prueba,Detalle FROM @Fallos ORDER BY Prueba;

SELECT CASE WHEN EXISTS(SELECT 1 FROM @Fallos)
  THEN 'AJUSTES_OPERATIVO_VERIFICACION_FALLO'
  ELSE 'AJUSTES_OPERATIVO_VERIFICACION_OK' END AS Resultado;
GO
