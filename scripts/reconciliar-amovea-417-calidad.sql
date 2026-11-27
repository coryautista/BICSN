SET NOCOUNT ON; SET XACT_ABORT ON; SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> 'SII-ISSSSPEA' THROW 55000, 'Solo Calidad', 1;

DECLARE @afiliadoId INT = 417, @afiliadoOrgId BIGINT = 367, @interno INT = 88681,
        @categoria BIGINT = 50128, @fecha DATE = '2026-10-16',
        @sueldo DECIMAL(19,6) = 18315.37, @porcentaje DECIMAL(19,4) = 70.0, @bc VARCHAR(2) = 'B';

IF NOT EXISTS (SELECT 1 FROM afi.Afiliado WHERE id=@afiliadoId AND UPPER(curp)='PALA040906HASLPNA3' AND numValidacion=7 AND afiliadosComplete=1)
  THROW 55001, 'Afiliado distinto al revisado', 1;
IF NOT EXISTS (SELECT 1 FROM afi.AfiliadoOrg WHERE id=@afiliadoOrgId AND afiliadoId=@afiliadoId AND claveOrganica0='04' AND claveOrganica1='B2' AND claveOrganica2='01' AND claveOrganica3='01' AND CategoriaPuestoOrgId=@categoria)
  THROW 55002, 'Relacion organica distinta a la revisada', 1;
IF EXISTS (SELECT 1 FROM afi.AfiliadoOrgVigente WHERE AfiliadoId=@afiliadoId) THROW 55003, 'Ya existe relacion vigente', 1;
IF EXISTS (SELECT 1 FROM afi.AfiliadoOrg WHERE interno=@interno AND id<>@afiliadoOrgId) THROW 55004, 'Interno ya ligado a otra relacion', 1;
IF EXISTS (SELECT 1 FROM afi.Afiliado WHERE interno=@interno AND id<>@afiliadoId) THROW 55005, 'Interno ya ligado a otro afiliado', 1;

BEGIN TRAN;
IF OBJECT_ID('afi.BAK_AMOVEA417_Afiliado') IS NULL SELECT * INTO afi.BAK_AMOVEA417_Afiliado FROM afi.Afiliado WHERE id=@afiliadoId;
IF OBJECT_ID('afi.BAK_AMOVEA417_AfiliadoOrg') IS NULL SELECT * INTO afi.BAK_AMOVEA417_AfiliadoOrg FROM afi.AfiliadoOrg WHERE id=@afiliadoOrgId;

UPDATE afi.Afiliado SET interno=@interno, updatedAt=SYSUTCDATETIME() WHERE id=@afiliadoId;
UPDATE afi.AfiliadoOrg SET interno=@interno, updatedAt=SYSUTCDATETIME() WHERE id=@afiliadoOrgId;

EXEC sys.sp_set_session_context @key=N'CategoriaPuestoFechaEfectiva', @value=@fecha;
EXEC sys.sp_set_session_context @key=N'CategoriaPuestoMotivo', @value=N'Reconciliacion alta de AMOVEA: interno obtenido en Firebird y relacion vigente faltante';
EXEC sys.sp_set_session_context @key=N'CategoriaPuestoActor', @value=N'RECONCILIACION_AMOVEA_417';
EXEC sys.sp_set_session_context @key=N'CategoriaPuestoOperacionUuid', @value=N'8F2E7C1A-2B44-4B7E-9A51-5C0D3B7E9A11';

INSERT INTO afi.AfiliadoOrgVigente (
  AfiliadoId, Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3,
  CategoriaPuestoOrgId, SueldoBrutoMensual, Porcentaje, Bc, Estado, FechaInicio,
  AfiliadoOrgIdOrigen, CreatedAt, CreatedBy
) VALUES (
  @afiliadoId, @interno, '04', 'B2', '01', '01',
  @categoria, @sueldo, @porcentaje, @bc, 'ACTIVA', @fecha,
  @afiliadoOrgId, SYSUTCDATETIME(), 'RECONCILIACION_AMOVEA_417'
);

IF NOT EXISTS (SELECT 1 FROM afi.Afiliado WHERE id=@afiliadoId AND interno=@interno) THROW 55006, 'Afiliado sin interno', 1;
IF NOT EXISTS (SELECT 1 FROM afi.AfiliadoOrg WHERE id=@afiliadoOrgId AND interno=@interno) THROW 55007, 'Relacion sin interno', 1;
IF (SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE AfiliadoId=@afiliadoId AND Estado='ACTIVA') <> 1 THROW 55008, 'Relacion vigente no unica', 1;

SELECT a.id afiliadoId, a.interno, o.id afiliadoOrgId, o.interno internoOrg,
       v.AfiliadoOrgVigenteId, v.Estado, v.FechaInicio, v.CategoriaPuestoOrgId, v.SueldoBrutoMensual
FROM afi.Afiliado a
JOIN afi.AfiliadoOrg o ON o.afiliadoId=a.id
JOIN afi.AfiliadoOrgVigente v ON v.AfiliadoId=a.id
WHERE a.id=@afiliadoId;
$(Cierre) TRAN;
SELECT '$(Cierre)' Resultado;