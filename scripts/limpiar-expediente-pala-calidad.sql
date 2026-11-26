SET NOCOUNT ON; SET XACT_ABORT ON; SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> 'SII-ISSSSPEA' THROW 52000, 'Solo Calidad', 1;
DECLARE @curp CHAR(18) = 'PALA040906HASLPNA3';
IF NOT EXISTS (SELECT 1 FROM doc.Expediente WHERE CURP=@curp) THROW 52001, 'Expediente no encontrado', 1;

BEGIN TRAN;
IF OBJECT_ID('doc.BAK_ExpedienteArchivo_20261126') IS NULL
  SELECT * INTO doc.BAK_ExpedienteArchivo_20261126 FROM doc.ExpedienteArchivo WHERE CURP=@curp;
IF OBJECT_ID('doc.BAK_Expediente_20261126') IS NULL
  SELECT * INTO doc.BAK_Expediente_20261126 FROM doc.Expediente WHERE CURP=@curp;

DELETE FROM doc.ExpedienteArchivo WHERE CURP=@curp;

IF EXISTS (SELECT 1 FROM doc.ExpedienteArchivo WHERE CURP=@curp) THROW 52002, 'Quedaron archivos sin borrar', 1;
IF NOT EXISTS (SELECT 1 FROM doc.Expediente WHERE CURP=@curp) THROW 52003, 'Se perdio el expediente', 1;

SELECT @curp AS CURP,
       (SELECT COUNT(*) FROM doc.BAK_ExpedienteArchivo_20261126) AS respaldados,
       (SELECT COUNT(*) FROM doc.ExpedienteArchivo WHERE CURP=@curp) AS archivos_actuales,
       (SELECT Estado FROM doc.Expediente WHERE CURP=@curp) AS expediente;
COMMIT TRAN;
SELECT 'EXPEDIENTE_LIMPIO_OK' AS Resultado;