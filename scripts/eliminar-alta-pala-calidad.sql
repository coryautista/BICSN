SET NOCOUNT ON; SET XACT_ABORT ON; SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> 'SII-ISSSSPEA' THROW 53000, 'Solo Calidad', 1;

DECLARE @curp CHAR(18) = 'PALA040906HASLPNA3';
DECLARE @afiliadoId INT = 415, @movimientoId INT = 71, @afiliadoOrgId INT = 365;

IF NOT EXISTS (SELECT 1 FROM afi.Afiliado WHERE id=@afiliadoId AND UPPER(curp)=@curp AND numValidacion=1 AND afiliadosComplete=0)
  THROW 53001, 'Afiliado distinto al revisado (o ya aprobado)', 1;
IF NOT EXISTS (SELECT 1 FROM afi.Movimiento WHERE id=@movimientoId AND afiliadoId=@afiliadoId AND estatus='A')
  THROW 53002, 'Movimiento distinto al revisado', 1;
IF NOT EXISTS (SELECT 1 FROM afi.AfiliadoOrg WHERE id=@afiliadoOrgId AND afiliadoId=@afiliadoId)
  THROW 53003, 'Relacion organica distinta a la revisada', 1;
IF EXISTS (SELECT 1 FROM afi.AfiliadoOrgVigente WHERE AfiliadoId=@afiliadoId) THROW 53004, 'Tiene relacion vigente', 1;

BEGIN TRAN;
IF OBJECT_ID('afi.BAK_DELALTA_PALA_Afiliado') IS NULL
  SELECT * INTO afi.BAK_DELALTA_PALA_Afiliado FROM afi.Afiliado WHERE id=@afiliadoId;
IF OBJECT_ID('afi.BAK_DELALTA_PALA_Movimiento') IS NULL
  SELECT * INTO afi.BAK_DELALTA_PALA_Movimiento FROM afi.Movimiento WHERE afiliadoId=@afiliadoId;
IF OBJECT_ID('afi.BAK_DELALTA_PALA_AfiliadoOrg') IS NULL
  SELECT * INTO afi.BAK_DELALTA_PALA_AfiliadoOrg FROM afi.AfiliadoOrg WHERE afiliadoId=@afiliadoId;
IF OBJECT_ID('afi.BAK_DELALTA_PALA_CategoriaHistorico') IS NULL
  SELECT * INTO afi.BAK_DELALTA_PALA_CategoriaHistorico FROM afi.AfiliadoOrgCategoriaHistorico WHERE AfiliadoOrgId=@afiliadoOrgId;
IF OBJECT_ID('afi.BAK_DELALTA_PALA_StatusHistory') IS NULL
  SELECT * INTO afi.BAK_DELALTA_PALA_StatusHistory FROM afi.AfiliadoStatusHistory WHERE afiliadoId=@afiliadoId;

ALTER TABLE afi.AfiliadoOrgCategoriaHistorico DISABLE TRIGGER TR_AfiliadoOrgCategoriaHistorico_Inmutable;

DELETE FROM afi.AfiliadoOrgCategoriaHistorico WHERE AfiliadoOrgId=@afiliadoOrgId;
IF EXISTS (SELECT 1 FROM afi.AfiliadoStatusHistory WHERE afiliadoId=@afiliadoId)
  DELETE FROM afi.AfiliadoStatusHistory WHERE afiliadoId=@afiliadoId;
IF EXISTS (SELECT 1 FROM afi.MovimientoLaboralDetalle WHERE AfiliadoId=@afiliadoId OR MovimientoId IN (SELECT id FROM afi.Movimiento WHERE afiliadoId=@afiliadoId))
BEGIN
  ALTER TABLE afi.MovimientoLaboralDetalle DISABLE TRIGGER TR_MovimientoLaboralDetalle_Inmutable;
  DELETE FROM afi.MovimientoLaboralDetalle WHERE AfiliadoId=@afiliadoId OR MovimientoId IN (SELECT id FROM afi.Movimiento WHERE afiliadoId=@afiliadoId);
  ALTER TABLE afi.MovimientoLaboralDetalle ENABLE TRIGGER TR_MovimientoLaboralDetalle_Inmutable;
END;
DELETE FROM afi.Movimiento WHERE afiliadoId=@afiliadoId;
DELETE FROM afi.AfiliadoOrg WHERE afiliadoId=@afiliadoId;
DELETE FROM afi.Afiliado WHERE id=@afiliadoId;
IF EXISTS (SELECT 1 FROM ajustes.Operacion WHERE AfiliadoId=@afiliadoId)
  DELETE FROM ajustes.Operacion WHERE AfiliadoId=@afiliadoId;

ALTER TABLE afi.AfiliadoOrgCategoriaHistorico ENABLE TRIGGER TR_AfiliadoOrgCategoriaHistorico_Inmutable;

IF EXISTS (SELECT 1 FROM afi.Afiliado WHERE UPPER(curp)=@curp OR id=@afiliadoId) THROW 53005, 'Afiliado sigue existiendo', 1;
IF EXISTS (SELECT 1 FROM afi.Movimiento WHERE afiliadoId=@afiliadoId) THROW 53006, 'Movimiento sigue existiendo', 1;
IF EXISTS (SELECT 1 FROM afi.AfiliadoOrg WHERE afiliadoId=@afiliadoId) THROW 53007, 'Relacion sigue existiendo', 1;
IF EXISTS (SELECT 1 FROM afi.AfiliadoOrgCategoriaHistorico WHERE AfiliadoOrgId=@afiliadoOrgId) THROW 53008, 'Historico de categoria sigue existiendo', 1;
IF NOT EXISTS (SELECT 1 FROM sys.triggers WHERE name='TR_AfiliadoOrgCategoriaHistorico_Inmutable' AND is_disabled=0)
  THROW 53009, 'El trigger de categoria quedo deshabilitado', 1;
IF NOT EXISTS (SELECT 1 FROM sys.triggers WHERE name='TR_MovimientoLaboralDetalle_Inmutable' AND is_disabled=0)
  THROW 53010, 'El trigger de detalle laboral quedo deshabilitado', 1;

SELECT @curp AS CURP,
       (SELECT COUNT(*) FROM afi.Afiliado WHERE UPPER(curp)=@curp) AS afiliados,
       (SELECT COUNT(*) FROM afi.Movimiento WHERE afiliadoId=@afiliadoId) AS movimientos,
       (SELECT COUNT(*) FROM afi.AfiliadoOrg WHERE afiliadoId=@afiliadoId) AS relaciones,
       (SELECT COUNT(*) FROM afi.BAK_DELALTA_PALA_Afiliado) AS respaldoAfiliado,
       (SELECT COUNT(*) FROM afi.BAK_DELALTA_PALA_Movimiento) AS respaldoMovimiento,
       (SELECT is_disabled FROM sys.triggers WHERE name='TR_AfiliadoOrgCategoriaHistorico_Inmutable') AS triggerDeshabilitado;
$(Cierre) TRAN;
SELECT '$(Cierre)' AS Resultado;