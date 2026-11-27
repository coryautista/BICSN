SET NOCOUNT ON; SET XACT_ABORT ON; SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> 'SII-ISSSSPEA' THROW 54000, 'Solo Calidad', 1;
DECLARE @org0 CHAR(2)='04', @org1 CHAR(2)='B2', @org2 CHAR(2)='01', @org3 CHAR(2)='01', @periodo CHAR(4)='2026';
DECLARE @snap BIGINT;

IF NOT EXISTS (SELECT 1 FROM conciliacion.Revision r JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
  WHERE r.Organica0=@org0 AND r.Organica1=@org1 AND r.Organica2=@org2 AND r.Organica3=@org3 AND r.Periodo=@periodo AND c.numeroConcepto=12 AND r.Estatus='A')
  THROW 54001, 'Sin concepto 12 vigente', 1;

IF EXISTS (SELECT 1 FROM conciliacion.Revision r JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
  WHERE r.Organica0=@org0 AND r.Organica1=@org1 AND r.Organica2=@org2 AND r.Organica3=@org3 AND r.Periodo=@periodo
    AND c.numeroConcepto IN (1,3,4,5) AND r.Estatus='A')
  THROW 54002, 'Ya existen conceptos 1/3/4/5 vigentes', 1;

SELECT @snap = r.LiquidacionSnapshotId FROM conciliacion.Revision r JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
 WHERE r.Organica0=@org0 AND r.Organica1=@org1 AND r.Organica2=@org2 AND r.Organica3=@org3 AND r.Periodo=@periodo AND c.numeroConcepto=12 AND r.Estatus='A';

BEGIN TRAN;
IF OBJECT_ID('conciliacion.BAK_AmoB2_2026_Conceptos_20261127') IS NULL
  SELECT * INTO conciliacion.BAK_AmoB2_2026_Conceptos_20261127 FROM conciliacion.Revision
   WHERE Organica0=@org0 AND Organica1=@org1 AND Organica2=@org2 AND Organica3=@org3 AND Periodo=@periodo;

DECLARE @ins TABLE (numeroConcepto INT, CAIR DECIMAL(18,2), FRA DECIMAL(18,2), FRE DECIMAL(18,2), FH DECIMAL(18,2), FV DECIMAL(18,2), FAA DECIMAL(18,2), FAE DECIMAL(18,2), FAT DECIMAL(18,2), FAI DECIMAL(18,2));
INSERT INTO @ins VALUES
 (1, 0,0,0,0,0,0,0,0,0),
 (3, 128.21, 288.47, 1426.31, 22.44, 89.75, 320.52, 160.26, 480.78, 0),
 (4, 0,0,0,0,0,0,0,0,0),
 (5, 0,0,0,0,0,0,0,0,0);

INSERT INTO conciliacion.Revision (Organica0,Organica1,Organica2,Organica3,Periodo,IdCatalogoRevision,CAIR,FRA,FRE,FH,FV,FAA,FAE,FAT,FAI,Estatus,Usuario,FechaAlta,LiquidacionSnapshotId,PRESTACIONES,VIVIENDA)
SELECT @org0,@org1,@org2,@org3,@periodo,c.idcatalogoRevision,i.CAIR,i.FRA,i.FRE,i.FH,i.FV,i.FAA,i.FAE,i.FAT,i.FAI,'A','RECUPERACION_AMOVEA_Q20',SYSUTCDATETIME(),@snap,0,0
FROM @ins i JOIN reportes.catalogoRevision c ON c.numeroConcepto=i.numeroConcepto;

IF (SELECT COUNT(*) FROM conciliacion.Revision r JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
    WHERE r.Organica0=@org0 AND r.Organica1=@org1 AND r.Organica2=@org2 AND r.Organica3=@org3 AND r.Periodo=@periodo AND c.numeroConcepto IN (1,3,4,5) AND r.Estatus='A') <> 4
  THROW 54003, 'No se insertaron los cuatro conceptos', 1;

SELECT c.numeroConcepto, CAST(r.CAIR AS DECIMAL(18,2)) CAIR, CAST(r.FAT AS DECIMAL(18,2)) FAT, r.Usuario, r.LiquidacionSnapshotId
FROM conciliacion.Revision r JOIN reportes.catalogoRevision c ON c.idcatalogoRevision=r.IdCatalogoRevision
WHERE r.Organica0=@org0 AND r.Organica1=@org1 AND r.Organica2=@org2 AND r.Organica3=@org3 AND r.Periodo=@periodo AND c.numeroConcepto IN (1,3,4,5)
ORDER BY c.numeroConcepto;
$(Cierre) TRAN;
SELECT '$(Cierre)' Resultado;