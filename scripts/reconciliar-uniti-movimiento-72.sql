SET NOCOUNT ON;
SET XACT_ABORT ON;
SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> 'SII-ISSSSPEA' THROW 51000, 'Solo Calidad', 1;
BEGIN TRAN;
IF NOT EXISTS (SELECT 1 FROM afi.Movimiento WITH (UPDLOCK,HOLDLOCK) WHERE id=72 AND afiliadoId=416 AND tipoMovimientoId=2 AND estatus='A' AND quincenaId='2026-20' AND fechaMovimiento='20261031')
  THROW 51001, 'Movimiento distinto al revisado', 1;
IF NOT EXISTS (SELECT 1 FROM afi.Afiliado WITH (UPDLOCK,HOLDLOCK) WHERE id=416 AND interno=88014 AND numValidacion=2 AND afiliadosComplete=0)
  THROW 51002, 'Afiliado distinto al revisado', 1;
IF (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WITH (UPDLOCK,HOLDLOCK) WHERE Interno=88014 AND ClaveOrganica0='04' AND ClaveOrganica1='B1' AND ClaveOrganica2='01' AND ClaveOrganica3='01') <> 1
  THROW 51003, 'Historial de vigencias distinto al revisado', 1;
IF NOT EXISTS (SELECT 1 FROM afi.AfiliadoOrgVigente WHERE AfiliadoOrgVigenteId=64 AND Interno=88014 AND ClaveOrganica0='04' AND ClaveOrganica1='B1' AND ClaveOrganica2='01' AND ClaveOrganica3='01' AND Estado='ACTIVA' AND FechaInicio='20261110' AND FechaFin IS NULL)
  THROW 51004, 'Asignacion distinta a la revisada', 1;

SELECT * INTO afi.BAK_UNITI72_Afiliado FROM afi.Afiliado WHERE id=416;
SELECT * INTO afi.BAK_UNITI72_Movimiento FROM afi.Movimiento WHERE id=72;
SELECT * INTO afi.BAK_UNITI72_Vigente FROM afi.AfiliadoOrgVigente WHERE AfiliadoOrgVigenteId=64;
SELECT * INTO afi.BAK_UNITI72_StatusHistory FROM afi.AfiliadoStatusHistory WHERE afiliadoId=416;
SELECT * INTO afi.BAK_UNITI72_CategoriaHistorico FROM afi.AfiliadoOrgVigenteCategoriaHistorico WHERE AfiliadoOrgVigenteId=64;

EXEC sys.sp_set_session_context @key=N'CategoriaPuestoMotivo', @value=N'Reconciliacion movimiento 72: inactivacion tecnica de asignacion posterior a baja efectiva 31/10/2026';
UPDATE afi.AfiliadoOrgVigente SET Estado='INACTIVA', FechaFin=FechaInicio, UpdatedAt=SYSUTCDATETIME(), UpdatedBy='RECONCILIACION_UNITI_72' WHERE AfiliadoOrgVigenteId=64;
EXEC dbo.spCambiarStatusAfiliado @afiliadoId=416, @numValidacionNuevo=7, @usuarioId='A4E99DDC-9AE2-422F-9D33-38FF6AD01722',
  @motivo=N'Reconciliacion tecnica UNITI movimiento 72',
  @observaciones=N'Baja efectiva 31/10/2026 confirmada en Firebird el 25/11/2026; se completa SQL sin repetir la baja.', @ipAddress=NULL, @userAgent=N'Intervencion de reconciliacion';
UPDATE afi.Afiliado SET afiliadosComplete=1,updatedAt=SYSUTCDATETIME() WHERE id=416;

IF NOT EXISTS (SELECT 1 FROM afi.Afiliado WHERE id=416 AND numValidacion=7 AND afiliadosComplete=1)
  OR NOT EXISTS (SELECT 1 FROM afi.AfiliadoOrgVigente WHERE AfiliadoOrgVigenteId=64 AND Estado='INACTIVA' AND FechaFin='20261110')
  OR NOT EXISTS (SELECT 1 FROM afi.AfiliadoStatusHistory WHERE afiliadoId=416 AND numValidacionNuevo=7 AND motivo=N'Reconciliacion tecnica UNITI movimiento 72')
  THROW 51005, 'No se cumplieron las verificaciones de reconciliacion', 1;

SELECT m.id Movimiento, m.estatus, m.fechaMovimiento, a.numValidacion, a.afiliadosComplete, v.Estado, v.FechaInicio, v.FechaFin
FROM afi.Movimiento m JOIN afi.Afiliado a ON a.id=m.afiliadoId CROSS JOIN afi.AfiliadoOrgVigente v
WHERE m.id=72 AND v.AfiliadoOrgVigenteId=64;
$(Cierre) TRAN;
SELECT '$(Cierre)' Resultado;
