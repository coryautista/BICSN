SET NOCOUNT ON;

IF OBJECT_ID(N'liquidacion.QnaReversionAdministrativa', N'U') IS NULL
  THROW 51911,'QNA_REVERSION_AUDITORIA_TABLA_FALTANTE',1;
IF OBJECT_ID(N'liquidacion.TR_QnaReversionAdministrativa_Inmutable', N'TR') IS NULL
  THROW 51912,'QNA_REVERSION_AUDITORIA_TRIGGER_FALTANTE',1;
IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE parent_object_id=OBJECT_ID(N'liquidacion.QnaAplicacionIntentoEvento')
    AND name=N'CK_QnaAplicacionIntentoEvento_Tipo'
    AND definition LIKE '%REVERSION_ADMINISTRATIVA%'
)
  THROW 51913,'QNA_REVERSION_EVENTO_NO_PERMITIDO',1;

SELECT 'QNA_SQL_REVERSION_AUDIT_OK' AS Resultado;
