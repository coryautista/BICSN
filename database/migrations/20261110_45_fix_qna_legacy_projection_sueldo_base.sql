/*
  20261110_45_fix_qna_legacy_projection_sueldo_base.sql
  Corrige la proyeccion legacy V5 cuando la liquidacion se aplica sin nomina
  (NominaCargaId NULL): los historicos legacy exigen sueldo_base NOT NULL y
  tanto el oraculo esperado como el Core insertaban BaseCotizacionSueldoD6
  sin COALESCE en AHORRO, VIVIENDA y CAIR.

  - spConstruirOracleLegacyV5: hash esperado con COALESCE(...,0) en los JSON.
  - spProyectarLegacyDesdeSnapshotV5Core: inserts con COALESCE(...,0).

  Idempotente (CREATE OR ALTER). No modifica datos.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO
CREATE OR ALTER PROCEDURE liquidacion.spConstruirOracleLegacyV5
  @LiquidacionSnapshotId BIGINT
AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @P BIGINT,@O0 CHAR(2),@O1 CHAR(2),@O2 CHAR(2),@O3 CHAR(2),@A INT,@Q INT,@Per CHAR(4),@HipComp BIT,@BaseSueldo DECIMAL(19,6);
  SELECT @P=p.QnaLegacyProjectionId,@O0=s.Organica0,@O1=s.Organica1,@O2=s.Organica2,@O3=s.Organica3,@A=s.Anio,@Q=s.Quincena,@Per=s.Periodo
    FROM liquidacion.QnaLegacyProjection p JOIN liquidacion.QnaSnapshot s ON s.LiquidacionSnapshotId=p.LiquidacionSnapshotId WHERE p.LiquidacionSnapshotId=@LiquidacionSnapshotId;
  IF @P IS NULL THROW 51758,'QNA_LEGACY_ORACLE_HEADER_REQUERIDO',1;
  SELECT @HipComp=IIF(IdentificadorFuente LIKE 'FIREBIRD:AP_S_COMP_QNA:%',1,0) FROM liquidacion.QnaSnapshotFuente WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId AND Dominio='HIP';
  SELECT @BaseSueldo=COALESCE(SUM(BaseCotizacionSueldoD6),0) FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;
  DELETE liquidacion.QnaLegacyExpectedRow WHERE QnaLegacyProjectionId=@P;
  DELETE liquidacion.QnaLegacyExpectedDomain WHERE QnaLegacyProjectionId=@P;
  DECLARE @Rows TABLE(Dominio VARCHAR(20),SourceOrden INT,RowHash CHAR(64),PRIMARY KEY(Dominio,SourceOrden));

  INSERT @Rows
  SELECT v.Dominio,d.Orden,CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),CASE v.Dominio
    WHEN 'AHORRO' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,d.Interno interno,d.Nombre nombre,d.SueldoD6 sueldo,d.QuinqueniosD6 quinquenios,d.OtrasPrestacionesD6 otras_prestaciones,COALESCE(d.BaseCotizacionSueldoD6,0) sueldo_base,d.FAED6 afae,d.FAAD6 afaa,d.FATD6 total FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    WHEN 'VIVIENDA' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,d.Interno interno,d.Nombre nombre,d.SueldoD6 sueldo,d.QuinqueniosD6 quinquenios,d.OtrasPrestacionesD6 otras_prestaciones,COALESCE(d.BaseCotizacionSueldoD6,0) sueldo_base,d.ViviendaD6 afe,d.ViviendaD6 total FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    WHEN 'PRESTACIONES' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,d.Interno interno,d.Nombre nombre,d.SueldoD6 sueldo,d.QuinqueniosD6 quinquenios,d.OtrasPrestacionesD6 otras_prestaciones,COALESCE(d.BaseCotizacionSueldoD6,0) sueldo_base,d.FRED6 afpe,d.FRAD6 afpa,d.PrestacionesD6 total FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    ELSE (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,d.Interno interno,d.Nombre nombre,d.SueldoD6 sueldo,d.QuinqueniosD6 quinquenios,d.OtrasPrestacionesD6 otras_prestaciones,COALESCE(d.BaseCotizacionSueldoD6,0) sueldo_base,d.CAIRD6 afe,d.CAIRFondoD6 total FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES) END)),2)
  FROM liquidacion.QnaSnapshotDetalle d CROSS JOIN(VALUES('AHORRO'),('VIVIENDA'),('PRESTACIONES'),('CAIR'))v(Dominio)
  WHERE d.LiquidacionSnapshotId=@LiquidacionSnapshotId;

  INSERT @Rows
  SELECT d.Dominio,d.Orden,CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),CASE d.Dominio
    WHEN 'GUARDERIAS' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,
      JSON_VALUE(d.PayloadCanonico,'$.titular_nombre') titular_nombre,JSON_VALUE(d.PayloadCanonico,'$.titular_no_empleado') titular_no_empleado,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.titular_monto')) titular_monto,JSON_VALUE(d.PayloadCanonico,'$.titular_rfc') titular_rfc,JSON_VALUE(d.PayloadCanonico,'$.titular_monto_texto') titular_monto_texto,
      CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.titular_org0')) titular_org0,JSON_VALUE(d.PayloadCanonico,'$.titular_org0_nombre') titular_org0_nombre,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.titular_org1')) titular_org1,JSON_VALUE(d.PayloadCanonico,'$.titular_org1_nombre') titular_org1_nombre,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.titular_org2')) titular_org2,JSON_VALUE(d.PayloadCanonico,'$.titular_org2_nombre') titular_org2_nombre,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.titular_org3')) titular_org3,JSON_VALUE(d.PayloadCanonico,'$.titular_org3_nombre') titular_org3_nombre,
      TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.entidad_monto')) entidad_monto,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.recibo_ajuste')) recibo_ajuste,CONVERT(DECIMAL(18,2),ROUND(d.ImporteOficialD6,2,1)) recibo_total,JSON_VALUE(d.PayloadCanonico,'$.recibo_mes_ano') recibo_mes_ano,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.recibo_fecha_venc')) recibo_fecha_venc,JSON_VALUE(d.PayloadCanonico,'$.recibo_folio') recibo_folio,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.menor_id')) menor_id,JSON_VALUE(d.PayloadCanonico,'$.menor_nombre') menor_nombre,JSON_VALUE(d.PayloadCanonico,'$.menor_rfc') menor_rfc,JSON_VALUE(d.PayloadCanonico,'$.menor_nivel') menor_nivel,JSON_VALUE(d.PayloadCanonico,'$.menor_sala') menor_sala,JSON_VALUE(d.PayloadCanonico,'$.estatus') estatus FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    WHEN 'AGUINALDO' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,
      TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.interno')) interno,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org0')) org0,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org1')) org1,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org2')) org2,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org3')) org3,JSON_VALUE(d.PayloadCanonico,'$.movimiento') movimiento,JSON_VALUE(d.PayloadCanonico,'$.noempleado') noempleado,JSON_VALUE(d.PayloadCanonico,'$.tipomovimiento') tipomovimiento,JSON_VALUE(d.PayloadCanonico,'$.nombres') nombres,JSON_VALUE(d.PayloadCanonico,'$.rfc') rfc,JSON_VALUE(d.PayloadCanonico,'$.curp') curp,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha')) fecha,
      TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.dias_aguinaldo')) dias_aguinaldo,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.cuantos')) cuantos,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.cuantos_ori')) cuantos_ori,JSON_VALUE(d.PayloadCanonico,'$.nocontar') nocontar,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.sdo')) sdo,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.op')) op,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.q')) q,JSON_VALUE(d.PayloadCanonico,'$.activo') activo,JSON_VALUE(d.PayloadCanonico,'$.nom_activo') nom_activo,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.qna_a')) qna_a,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.porcentaje_a')) porcentaje_a,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.diario')) diario,CONVERT(DECIMAL(18,2),ROUND(d.ImporteOficialD6,2,1)) general,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.porcentaje')) porcentaje,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.proporcion')) proporcion,JSON_VALUE(d.PayloadCanonico,'$.mensaje') mensaje,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.dias_gral_agui')) dias_gral_agui,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha_lf')) fecha_lf,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha_li')) fecha_li,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.f_inicio')) f_inicio,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.f_fin')) f_fin,JSON_VALUE(d.PayloadCanonico,'$.norg0') norg0,JSON_VALUE(d.PayloadCanonico,'$.norg1') norg1,JSON_VALUE(d.PayloadCanonico,'$.norg2') norg2,JSON_VALUE(d.PayloadCanonico,'$.norg3') norg3 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    WHEN 'PCP' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.interno')) interno,JSON_VALUE(d.PayloadCanonico,'$.rfc') rfc,JSON_VALUE(d.PayloadCanonico,'$.nombre') nombre,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.prestamo')) prestamo,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.letra')) letra,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.plazo')) plazo,JSON_VALUE(d.PayloadCanonico,'$.periodo_c') periodo_c,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha_c')) fecha_c,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.capital_d6')),2,1)) capital,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.interes_d6')),2,1)) interes,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.monto_d6')),2,1)) monto,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.moratorios_d6')),2,1)) moratorios,CONVERT(DECIMAL(18,2),ROUND(d.ImporteOficialD6,2,1)) total,JSON_VALUE(d.PayloadCanonico,'$.resultado') resultado,JSON_VALUE(d.PayloadCanonico,'$.td') td,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org0')) org0,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org1')) org1,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org2')) org2,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org3')) org3,JSON_VALUE(d.PayloadCanonico,'$.norg0') norg0,JSON_VALUE(d.PayloadCanonico,'$.norg1') norg1,JSON_VALUE(d.PayloadCanonico,'$.norg2') norg2,JSON_VALUE(d.PayloadCanonico,'$.norg3') norg3 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    WHEN 'PMP' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.interno')) interno,JSON_VALUE(d.PayloadCanonico,'$.rfc') rfc,JSON_VALUE(d.PayloadCanonico,'$.nombre') nombre,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.prestamo')) prestamo,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.letra')) letra,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.plazo')) plazo,JSON_VALUE(d.PayloadCanonico,'$.periodo_c') periodo_c,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha_c')) fecha_c,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.capital_d6')),2,1)) capital,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.moratorios_d6')),2,1)) moratorios,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.interes_d6')),2,1)) interes,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.seguro_d6')),2,1)) seguro,CONVERT(DECIMAL(18,2),ROUND(d.ImporteOficialD6,2,1)) total,JSON_VALUE(d.PayloadCanonico,'$.resultado') resultado,JSON_VALUE(d.PayloadCanonico,'$.clase') clase,JSON_VALUE(d.PayloadCanonico,'$.desc_clase') desc_clase,JSON_VALUE(d.PayloadCanonico,'$.desc_prestamo') desc_prestamo,JSON_VALUE(d.PayloadCanonico,'$.clave_p') clave_p,JSON_VALUE(d.PayloadCanonico,'$.noemple') noemple,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.folio')) folio,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.anio')) anio_prestamo,JSON_VALUE(d.PayloadCanonico,'$.po') po,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha_origen')) fecha_origen,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org0')) org0,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org1')) org1,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org2')) org2,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org3')) org3,JSON_VALUE(d.PayloadCanonico,'$.norg0') norg0,JSON_VALUE(d.PayloadCanonico,'$.norg1') norg1,JSON_VALUE(d.PayloadCanonico,'$.norg2') norg2,JSON_VALUE(d.PayloadCanonico,'$.norg3') norg3 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    WHEN 'HIP' THEN (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,@HipComp computadora_antigua,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.interno')) interno,JSON_VALUE(d.PayloadCanonico,'$.nombre') nombre,JSON_VALUE(d.PayloadCanonico,'$.noempleado') noempleado,JSON_VALUE(d.PayloadCanonico,'$.rfc') rfc,CONVERT(DECIMAL(18,2),ROUND(d.ImporteOficialD6,2,1)) cantidad,JSON_VALUE(d.PayloadCanonico,'$.status') status,JSON_VALUE(d.PayloadCanonico,'$.referencia_1') referencia_1,JSON_VALUE(d.PayloadCanonico,'$.referencia_2') referencia_2,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.pno_solicitud')) pno_solicitud,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.pano')) pano,JSON_VALUE(d.PayloadCanonico,'$.pclave_clase_prestamo') pclave_clase_prestamo,JSON_VALUE(d.PayloadCanonico,'$.pdescripcion') pdescripcion,JSON_VALUE(d.PayloadCanonico,'$.pclave_prestamo') pclave_prestamo,JSON_VALUE(d.PayloadCanonico,'$.prestamo_desc') prestamo_desc,JSON_VALUE(d.PayloadCanonico,'$.tipo') tipo,JSON_VALUE(d.PayloadCanonico,'$.periodo_c') periodo_c,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.descto_d6')),2,1)) descto,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha_c')) fecha_c,JSON_VALUE(d.PayloadCanonico,'$.resultado') resultado,JSON_VALUE(d.PayloadCanonico,'$.po') po,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fecha_origen')) fecha_origen,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.plazo')) plazo,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.capital_pagar_d6')),2,1)) capital_pagar,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.interes_pagar_d6')),2,1)) interes_pagar,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.interes_diferido_pagar_d6')),2,1)) interes_diferido_pagar,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.seguro_pagar_d6')),2,1)) seguro_pagar,TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(d.PayloadCanonico,'$.moratorio_pagar_d6')),2,1)) moratorio_pagar,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org0')) org0,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org1')) org1,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org2')) org2,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org3')) org3,JSON_VALUE(d.PayloadCanonico,'$.norg0') norg0,JSON_VALUE(d.PayloadCanonico,'$.norg1') norg1,JSON_VALUE(d.PayloadCanonico,'$.norg2') norg2,JSON_VALUE(d.PayloadCanonico,'$.norg3') norg3 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    ELSE (SELECT @O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.fpension')) fpension,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.interno')) interno,JSON_VALUE(d.PayloadCanonico,'$.nombres') nombres,JSON_VALUE(d.PayloadCanonico,'$.nonombre') nonombre,JSON_VALUE(d.PayloadCanonico,'$.rfc') rfc,JSON_VALUE(d.PayloadCanonico,'$.norfc') norfc,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org0')) org0,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org1')) org1,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org2')) org2,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.org3')) org3,JSON_VALUE(d.PayloadCanonico,'$.norg0') norg0,JSON_VALUE(d.PayloadCanonico,'$.norg1') norg1,JSON_VALUE(d.PayloadCanonico,'$.norg2') norg2,JSON_VALUE(d.PayloadCanonico,'$.norg3') norg3,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.sueldo')) sueldo,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.oprestaciones')) oprestaciones,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.quinquenios')) quinquenios,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.sdo')) sdo,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.oprest')) oprest,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.quinq')) quinq,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.tpension')) tpension,CONVERT(DECIMAL(18,2),ROUND(d.ImporteOficialD6,2,1)) transitorio,JSON_VALUE(d.PayloadCanonico,'$.cconcepto') cconcepto,JSON_VALUE(d.PayloadCanonico,'$.descripcion') descripcion,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.importe')) importe,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.defuncion')) defuncion,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.pcp')) pcp,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.palimenticia')) palimenticia,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.retroactivo')) retroactivo,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.payudaecon')) payudaecon,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrosp1')) otrosp1,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrosp2')) otrosp2,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrosp3')) otrosp3,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrosp4')) otrosp4,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrosp5')) otrosp5,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.terreno')) terreno,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.hipviv')) hipviv,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.prodental')) prodental,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrod1')) otrod1,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrod2')) otrod2,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrod3')) otrod3,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrod4')) otrod4,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrod5')) otrod5,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.otrod6')) otrod6,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.tpercep')) tpercep,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.tdeduc')) tdeduc,CONVERT(DECIMAL(18,2),ROUND(d.ImporteOficialD6,2,1)) total,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.fin')) fin,TRY_CONVERT(DATETIME2,JSON_VALUE(d.PayloadCanonico,'$.inicio')) inicio,TRY_CONVERT(INT,JSON_VALUE(d.PayloadCanonico,'$.anio')) anio_registro,JSON_VALUE(d.PayloadCanonico,'$.sihay') sihay,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.porcentaje')) porcentaje,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.sdoporc')) sdoporc,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.ayudporc')) ayudporc,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(d.PayloadCanonico,'$.quinqporc')) quinqporc,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.transorg0')) transorg0,CONVERT(CHAR(2),JSON_VALUE(d.PayloadCanonico,'$.transorg1')) transorg1,JSON_VALUE(d.PayloadCanonico,'$.transnorg0') transnorg0,JSON_VALUE(d.PayloadCanonico,'$.transnorg1') transnorg1 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES)
    END)),2)
  FROM liquidacion.QnaSnapshotFuenteDetalle d WHERE d.LiquidacionSnapshotId=@LiquidacionSnapshotId;

  INSERT @Rows
  SELECT 'RESUMEN',v.SourceOrden,CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),(SELECT v.Endpoint tipo_endpoint,@O0 clave_organica_0,@O1 clave_organica_1,@Q quincena,@A anio,@Per periodo,COALESCE(f.Registros,0) total_empleados,CONVERT(DECIMAL(19,6),CASE v.Dominio WHEN 'AHORRO' THEN t.AhorroA2 WHEN 'VIVIENDA' THEN t.ViviendaA2 WHEN 'PRESTACIONES' THEN t.PrestacionesA2 WHEN 'CAIR' THEN t.CAIRFondoA2 WHEN 'GUARDERIAS' THEN t.GuarderiasA2 WHEN 'TRANSITORIO' THEN t.TransitorioA2 ELSE t.AguinaldoA2 END) total_contribucion,CONVERT(DECIMAL(19,6),IIF(v.Dominio IN('AHORRO','VIVIENDA','PRESTACIONES','CAIR'),@BaseSueldo,0)) total_sueldo_base FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES))),2)
  FROM(VALUES(1,'AHORRO','individuales/ahorro'),(2,'VIVIENDA','individuales/vivienda'),(3,'PRESTACIONES','individuales/prestaciones'),(4,'CAIR','individuales/cair'),(5,'GUARDERIAS','guarderias'),(6,'TRANSITORIO','pension-nomina-transitorio'),(7,'AGUINALDO','aguinaldo'))v(SourceOrden,Dominio,Endpoint)
  JOIN liquidacion.QnaSnapshotTotal t ON t.LiquidacionSnapshotId=@LiquidacionSnapshotId LEFT JOIN liquidacion.QnaSnapshotFuente f ON f.LiquidacionSnapshotId=@LiquidacionSnapshotId AND f.Dominio=v.Dominio;
  INSERT @Rows SELECT 'REVISION',1,CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),(SELECT @O0 Organica0,@O1 Organica1,@O2 Organica2,@O3 Organica3,@Per Periodo,t.CAIRA2 CAIR,t.FRAA2 FRA,t.FREA2 FRE,t.FHA2 FH,t.FVA2 FV,t.FAAA2 FAA,t.FAEA2 FAE,t.FATA2 FAT,t.FAIA2 FAI,t.Registros RegistrosOrigen,@LiquidacionSnapshotId LiquidacionSnapshotId FROM liquidacion.QnaSnapshotTotal t WHERE t.LiquidacionSnapshotId=@LiquidacionSnapshotId FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES))),2);

  INSERT liquidacion.QnaLegacyExpectedRow(QnaLegacyProjectionId,Dominio,SourceOrden,RowHash,NormalizacionVersion)
    SELECT @P,Dominio,SourceOrden,RowHash,'LEGACY-PROJECTION-v1' FROM @Rows;
  DECLARE @Totals TABLE(Dominio VARCHAR(20) PRIMARY KEY,Registros INT,TotalV5 DECIMAL(19,2),TotalNormalizado DECIMAL(19,2));
  INSERT @Totals
  SELECT f.Dominio,f.Registros,CASE f.Dominio WHEN 'AHORRO' THEN t.AhorroA2 WHEN 'VIVIENDA' THEN t.ViviendaA2 WHEN 'PRESTACIONES' THEN t.PrestacionesA2 WHEN 'CAIR' THEN t.CAIRFondoA2 WHEN 'GUARDERIAS' THEN t.GuarderiasA2 WHEN 'TRANSITORIO' THEN t.TransitorioA2 WHEN 'AGUINALDO' THEN t.AguinaldoA2 WHEN 'PCP' THEN t.RetencionPCPA2 WHEN 'PMP' THEN t.RetencionPMPA2 ELSE t.RetencionHIPA2 END,
    CASE WHEN f.Dominio IN('AHORRO','VIVIENDA','PRESTACIONES','CAIR') THEN CASE f.Dominio WHEN 'AHORRO' THEN CONVERT(DECIMAL(19,2),ROUND(COALESCE((SELECT SUM(FATD6) FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId),0),2,1)) WHEN 'VIVIENDA' THEN CONVERT(DECIMAL(19,2),ROUND(COALESCE((SELECT SUM(ViviendaD6) FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId),0),2,1)) WHEN 'PRESTACIONES' THEN CONVERT(DECIMAL(19,2),ROUND(COALESCE((SELECT SUM(PrestacionesD6) FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId),0),2,1)) ELSE CONVERT(DECIMAL(19,2),ROUND(COALESCE((SELECT SUM(CAIRFondoD6) FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId),0),2,1)) END ELSE COALESCE((SELECT SUM(CONVERT(DECIMAL(19,2),ROUND(d.ImporteOficialD6,2,1))) FROM liquidacion.QnaSnapshotFuenteDetalle d WHERE d.LiquidacionSnapshotId=@LiquidacionSnapshotId AND d.Dominio=f.Dominio),0) END
  FROM liquidacion.QnaSnapshotFuente f JOIN liquidacion.QnaSnapshotTotal t ON t.LiquidacionSnapshotId=f.LiquidacionSnapshotId WHERE f.LiquidacionSnapshotId=@LiquidacionSnapshotId;
  INSERT @Totals VALUES('RESUMEN',7,(SELECT TotalAportacionesA2 FROM liquidacion.QnaSnapshotTotal WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId),(SELECT TotalAportacionesA2 FROM liquidacion.QnaSnapshotTotal WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId)),
    ('REVISION',1,(SELECT CAIRA2+FRAA2+FREA2+FHA2+FVA2+FAAA2+FAEA2+FATA2+FAIA2 FROM liquidacion.QnaSnapshotTotal WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId),(SELECT CAIRA2+FRAA2+FREA2+FHA2+FVA2+FAAA2+FAEA2+FATA2+FAIA2 FROM liquidacion.QnaSnapshotTotal WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId));
  INSERT liquidacion.QnaLegacyExpectedDomain(QnaLegacyProjectionId,Dominio,Registros,TotalV5A2,TotalNormalizadoA2,HashEsperado,NormalizacionVersion)
  SELECT @P,t.Dominio,t.Registros,t.TotalV5,t.TotalNormalizado,CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),COALESCE((SELECT STRING_AGG(CONVERT(NVARCHAR(MAX),r.RowHash),N'|') WITHIN GROUP(ORDER BY r.SourceOrden) FROM @Rows r WHERE r.Dominio=t.Dominio),N''))),2),'LEGACY-PROJECTION-v1' FROM @Totals t;
  IF (SELECT COUNT(*) FROM liquidacion.QnaLegacyExpectedDomain WHERE QnaLegacyProjectionId=@P)<>12 OR EXISTS(SELECT 1 FROM liquidacion.QnaLegacyExpectedDomain WHERE QnaLegacyProjectionId=@P AND (HashEsperado IS NULL OR NormalizacionVersion<>'LEGACY-PROJECTION-v1')) THROW 51758,'QNA_LEGACY_ORACLE_INCOMPLETO',1;
END;
GO
CREATE OR ALTER TRIGGER liquidacion.TR_QnaLegacyReconciliacion_Inmutable ON liquidacion.QnaLegacyReconciliacion AFTER INSERT,UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyCapabilityLease WHERE SessionId=@@SPID) THROW 51743,'QNA_LEGACY_RECONCILIACION_DML_REQUIERE_CAPACIDAD_FIRMADA',1;
  IF EXISTS(SELECT 1 FROM deleted) THROW 51743,'QNA_LEGACY_RECONCILIACION_APPEND_ONLY',1;
END;
GO
CREATE OR ALTER TRIGGER liquidacion.TR_QnaLegacyRepairAudit_Inmutable ON liquidacion.QnaLegacyRepairAudit AFTER INSERT,UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyCapabilityLease WHERE SessionId=@@SPID) THROW 51744,'QNA_LEGACY_REPAIR_AUDIT_DML_REQUIERE_CAPACIDAD_FIRMADA',1;
  IF EXISTS(SELECT 1 FROM deleted) THROW 51744,'QNA_LEGACY_REPAIR_AUDIT_APPEND_ONLY',1;
END;
GO
CREATE OR ALTER TRIGGER liquidacion.TR_QnaLegacyScopeOwnership_Inmutable ON liquidacion.QnaLegacyScopeOwnership AFTER INSERT,UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyCapabilityLease WHERE SessionId=@@SPID) THROW 51744,'QNA_LEGACY_SCOPE_OWNERSHIP_DML_REQUIERE_CAPACIDAD_FIRMADA',1;
END;
GO
CREATE OR ALTER TRIGGER liquidacion.TR_QnaLegacyExpectedDomain_Inmutable ON liquidacion.QnaLegacyExpectedDomain AFTER INSERT,UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyCapabilityLease WHERE SessionId=@@SPID) THROW 51744,'QNA_LEGACY_EXPECTED_DOMAIN_DML_REQUIERE_CAPACIDAD_FIRMADA',1;
END;
GO
CREATE OR ALTER TRIGGER liquidacion.TR_QnaLegacyExpectedRow_Inmutable ON liquidacion.QnaLegacyExpectedRow AFTER INSERT,UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyCapabilityLease WHERE SessionId=@@SPID) THROW 51744,'QNA_LEGACY_EXPECTED_ROW_DML_REQUIERE_CAPACIDAD_FIRMADA',1;
END;
GO
DENY INSERT,UPDATE,DELETE ON OBJECT::liquidacion.QnaLegacyProjection TO public;
DENY INSERT,UPDATE,DELETE ON OBJECT::liquidacion.QnaLegacyReconciliacion TO public;
DENY INSERT,UPDATE,DELETE ON OBJECT::liquidacion.QnaLegacyRepairAudit TO public;
DENY INSERT,UPDATE,DELETE ON OBJECT::liquidacion.QnaLegacyScopeOwnership TO public;
DENY INSERT,UPDATE,DELETE ON OBJECT::liquidacion.QnaLegacyExpectedDomain TO public;
DENY INSERT,UPDATE,DELETE ON OBJECT::liquidacion.QnaLegacyExpectedRow TO public;
DENY INSERT,UPDATE,DELETE ON OBJECT::liquidacion.QnaLegacyCapabilityLease TO public;
GRANT SELECT ON OBJECT::liquidacion.QnaLegacyCapabilityLease TO public;
GO

/* Los diez writers legacy quedan bloqueados por scope cuando ya existe un V5 oficial. */
DECLARE @Guardas TABLE(Tabla SYSNAME,TriggerName SYSNAME);
INSERT @Guardas VALUES
 (N'aportaciones.IndividualesAhorroHistorico',N'aportaciones.TR_IndividualesAhorroHistorico_V5Guard'),
 (N'aportaciones.IndividualesViviendaHistorico',N'aportaciones.TR_IndividualesViviendaHistorico_V5Guard'),
 (N'aportaciones.IndividualesPrestacionesHistorico',N'aportaciones.TR_IndividualesPrestacionesHistorico_V5Guard'),
 (N'aportaciones.IndividualesCairHistorico',N'aportaciones.TR_IndividualesCairHistorico_V5Guard'),
 (N'aportaciones.PensionNominaTransitorioHistorico',N'aportaciones.TR_PensionNominaTransitorioHistorico_V5Guard'),
 (N'aportaciones.GuarderiasHistorico',N'aportaciones.TR_GuarderiasHistorico_V5Guard'),
 (N'aportaciones.AguinaldoHistorico',N'aportaciones.TR_AguinaldoHistorico_V5Guard'),
 (N'retenciones.PrestamosCortoPlazoHistorico',N'retenciones.TR_PrestamosCortoPlazoHistorico_V5Guard'),
 (N'retenciones.PrestamosMedianoPlazoHistorico',N'retenciones.TR_PrestamosMedianoPlazoHistorico_V5Guard'),
 (N'retenciones.PrestamosHipotecariosHistorico',N'retenciones.TR_PrestamosHipotecariosHistorico_V5Guard'),
 (N'aportaciones.ResumenHistorico',N'aportaciones.TR_ResumenHistorico_V5Guard');
DECLARE @T SYSNAME,@Tr SYSNAME,@Sql NVARCHAR(MAX);
DECLARE guardas CURSOR LOCAL FAST_FORWARD FOR SELECT Tabla,TriggerName FROM @Guardas;
OPEN guardas; FETCH NEXT FROM guardas INTO @T,@Tr;
WHILE @@FETCH_STATUS=0
BEGIN
  SET @Sql=N'CREATE OR ALTER TRIGGER '+@Tr+N' ON '+@T+N' AFTER INSERT,UPDATE,DELETE AS
  BEGIN
    SET NOCOUNT ON;
    IF EXISTS(SELECT 1 FROM liquidacion.QnaLegacyCapabilityLease WHERE SessionId=@@SPID) RETURN;
    IF EXISTS(SELECT 1 FROM (SELECT clave_organica_0,clave_organica_1,anio,quincena FROM inserted UNION SELECT clave_organica_0,clave_organica_1,anio,quincena FROM deleted) x
      JOIN liquidacion.QnaProceso p ON p.Organica0=x.clave_organica_0 AND p.Organica1=x.clave_organica_1 AND p.Anio=x.anio AND p.Quincena=x.quincena
      JOIN liquidacion.QnaSnapshotOficialActual o ON o.QnaProcesoId=p.QnaProcesoId
      JOIN liquidacion.QnaSnapshot s ON s.LiquidacionSnapshotId=o.LiquidacionSnapshotId AND s.VersionEsquema>=5)
      THROW 51745,''QNA_V5_LEGACY_WRITE_REQUIERE_PROYECTOR'',1;
  END;';
  EXEC sys.sp_executesql @Sql;
  FETCH NEXT FROM guardas INTO @T,@Tr;
END;
CLOSE guardas; DEALLOCATE guardas;
GO

CREATE OR ALTER TRIGGER conciliacion.TR_RevisionAplicacionHistorico_V5Guard ON conciliacion.RevisionAplicacionHistorico AFTER INSERT,UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  IF EXISTS(SELECT 1 FROM liquidacion.QnaLegacyCapabilityLease WHERE SessionId=@@SPID) RETURN;
  IF EXISTS(SELECT 1 FROM (SELECT Organica0,Organica1,Organica2,Organica3,Periodo FROM inserted UNION SELECT Organica0,Organica1,Organica2,Organica3,Periodo FROM deleted) x
    JOIN liquidacion.QnaSnapshot s ON s.Organica0=x.Organica0 AND s.Organica1=x.Organica1 AND s.Organica2=x.Organica2 AND s.Organica3=x.Organica3 AND s.Periodo=x.Periodo AND s.VersionEsquema>=5
    JOIN liquidacion.QnaSnapshotOficialActual o ON o.LiquidacionSnapshotId=s.LiquidacionSnapshotId)
    THROW 51746,'QNA_V5_REVISION_WRITE_REQUIERE_PROYECTOR',1;
END;
GO

GO

CREATE OR ALTER PROCEDURE liquidacion.spProyectarLegacyDesdeSnapshotV5Core
  @LiquidacionSnapshotId BIGINT,
  @UsuarioId NVARCHAR(100),
  @ForzarReparacion BIT=0
AS
BEGIN
  SET NOCOUNT ON;
  DECLARE @Inicio BIT=0,@XactAbort BIT=CASE WHEN (16384 & @@OPTIONS)=16384 THEN 1 ELSE 0 END;
  SET XACT_ABORT OFF;
  IF @@TRANCOUNT=0 BEGIN SET @Inicio=1; BEGIN TRANSACTION; END ELSE SAVE TRANSACTION QnaLegacyP8;
  DECLARE @ProjectionId BIGINT,@EntidadId INT,@Org0 CHAR(2),@Org1 CHAR(2),@Org2 CHAR(2),@Org3 CHAR(2),@Periodo CHAR(4),@Anio INT,@Qna INT,@OriginalActor NVARCHAR(100);
  BEGIN TRY
    IF NULLIF(LTRIM(RTRIM(@UsuarioId)),N'') IS NULL THROW 51747,'QNA_LEGACY_USUARIO_REQUERIDO',1;
    EXEC liquidacion.spQnaLegacyCapabilityMarker 1;
    SELECT @EntidadId=s.EntidadId,@Org0=s.Organica0,@Org1=s.Organica1,@Org2=s.Organica2,@Org3=s.Organica3,@Periodo=s.Periodo,@Anio=s.Anio,@Qna=s.Quincena
      FROM liquidacion.QnaSnapshot s WITH(UPDLOCK,HOLDLOCK) JOIN liquidacion.QnaSnapshotOficialActual o WITH(UPDLOCK,HOLDLOCK) ON o.LiquidacionSnapshotId=s.LiquidacionSnapshotId
      WHERE s.LiquidacionSnapshotId=@LiquidacionSnapshotId AND s.VersionEsquema>=5;
    IF @Org0 IS NULL THROW 51748,'QNA_LEGACY_REQUIERE_SNAPSHOT_V5_OFICIAL',1;
    SELECT @ProjectionId=QnaLegacyProjectionId,@OriginalActor=UsuarioId FROM liquidacion.QnaLegacyProjection WITH(UPDLOCK,HOLDLOCK) WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;
    IF @ProjectionId IS NULL
    BEGIN
      INSERT liquidacion.QnaLegacyProjection(LiquidacionSnapshotId,PoliticaVersion,NormalizacionVersion,Autoritativo,UsuarioId)
        VALUES(@LiquidacionSnapshotId,'QNA-LEGACY-DUAL-WRITE-V1','LEGACY-PROJECTION-v1','V5',@UsuarioId);
      SET @ProjectionId=SCOPE_IDENTITY(); SET @OriginalActor=@UsuarioId;
    END;

    DECLARE @OwnerProjectionId BIGINT,@OwnerSnapshotId BIGINT,@OwnerEntidadId INT,@OwnerOrg2 CHAR(2),@OwnerOrg3 CHAR(2);
    SELECT @OwnerProjectionId=QnaLegacyProjectionId,@OwnerSnapshotId=LiquidacionSnapshotId,@OwnerEntidadId=EntidadId,@OwnerOrg2=Organica2,@OwnerOrg3=Organica3
      FROM liquidacion.QnaLegacyScopeOwnership WITH(UPDLOCK,HOLDLOCK)
      WHERE Organica0=@Org0 AND Organica1=@Org1 AND Anio=@Anio AND Quincena=@Qna;
    IF @OwnerProjectionId IS NULL
    BEGIN
      INSERT liquidacion.QnaLegacyScopeOwnership(Organica0,Organica1,Anio,Quincena,EntidadId,Organica2,Organica3,QnaLegacyProjectionId,LiquidacionSnapshotId)
        VALUES(@Org0,@Org1,@Anio,@Qna,@EntidadId,@Org2,@Org3,@ProjectionId,@LiquidacionSnapshotId);
      SET @OwnerProjectionId=@ProjectionId; SET @OwnerSnapshotId=@LiquidacionSnapshotId;
    END
    ELSE IF @OwnerSnapshotId<>@LiquidacionSnapshotId AND (@OwnerEntidadId<>@EntidadId OR @OwnerOrg2<>@Org2 OR @OwnerOrg3<>@Org3)
    BEGIN
      DECLARE @Collision NVARCHAR(2000)=CONCAT('LEGACY_SCOPE_COLLISION ownerSnapshot=',@OwnerSnapshotId,' ownerEntidad=',@OwnerEntidadId,
        ' ownerOrg2=',@OwnerOrg2,' ownerOrg3=',@OwnerOrg3,' requestedSnapshot=',@LiquidacionSnapshotId,' requestedEntidad=',@EntidadId,
        ' requestedOrg2=',@Org2,' requestedOrg3=',@Org3);
      DECLARE @CollisionHash CHAR(64)=CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),@Collision)),2);
      IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyReconciliacion WHERE QnaLegacyProjectionId=@ProjectionId AND Dominio='RESUMEN' AND Huella=@CollisionHash)
        INSERT liquidacion.QnaLegacyReconciliacion(QnaLegacyProjectionId,Dominio,Estado,EstadoDominio,RegistrosEsperados,RegistrosActuales,TotalEsperadoA2,TotalActualA2,HashEsperado,HashActual,Diferencias,ErrorDetalle,Huella,UsuarioId)
          VALUES(@ProjectionId,'RESUMEN','WARNING','EMPTY',0,0,0,0,NULL,NULL,@Collision,NULL,@CollisionHash,@OriginalActor);
      UPDATE liquidacion.QnaLegacyProjection SET Estado='WARNING',Detalle=@Collision,FechaActualizacion=SYSDATETIME() WHERE QnaLegacyProjectionId=@ProjectionId;
      SELECT 'WARNING' Estado,'LEGACY_SCOPE_COLLISION' Codigo,@Collision Detalle;
      EXEC liquidacion.spQnaLegacyCapabilityMarker 0;
      IF @Inicio=1 COMMIT TRANSACTION;
      IF @XactAbort=1 SET XACT_ABORT ON;
      RETURN;
    END
    ELSE IF @OwnerSnapshotId<>@LiquidacionSnapshotId
    BEGIN
      DECLARE @OwnerResult TABLE(Estado VARCHAR(20),Codigo VARCHAR(100),Detalle NVARCHAR(2000));
      INSERT @OwnerResult EXEC liquidacion.spConciliarLegacySnapshotV5 @OwnerSnapshotId,@OriginalActor;
      IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyProjection WHERE QnaLegacyProjectionId=@OwnerProjectionId AND Estado='COMPLETE')
      BEGIN
        DECLARE @OwnerIncomplete NVARCHAR(2000)=CONCAT('LEGACY_SCOPE_OWNER_NOT_COMPLETE ownerSnapshot=',@OwnerSnapshotId);
        DECLARE @OwnerIncompleteHash CHAR(64)=CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),@OwnerIncomplete)),2);
        INSERT liquidacion.QnaLegacyReconciliacion(QnaLegacyProjectionId,Dominio,Estado,EstadoDominio,RegistrosEsperados,RegistrosActuales,TotalEsperadoA2,TotalActualA2,HashEsperado,HashActual,Diferencias,ErrorDetalle,Huella,UsuarioId)
          VALUES(@ProjectionId,'RESUMEN','WARNING','EMPTY',0,0,0,0,NULL,NULL,@OwnerIncomplete,NULL,@OwnerIncompleteHash,@OriginalActor);
        UPDATE liquidacion.QnaLegacyProjection SET Estado='WARNING',Detalle=@OwnerIncomplete,FechaActualizacion=SYSDATETIME() WHERE QnaLegacyProjectionId=@ProjectionId;
        SELECT 'WARNING' Estado,'LEGACY_SCOPE_OWNER_NOT_COMPLETE' Codigo,@OwnerIncomplete Detalle;
        EXEC liquidacion.spQnaLegacyCapabilityMarker 0;
        IF @Inicio=1 COMMIT TRANSACTION;
        IF @XactAbort=1 SET XACT_ABORT ON;
        RETURN;
      END;
      UPDATE liquidacion.QnaLegacyProjection SET Estado='SUPERSEDED',Detalle=CONCAT('REPLACED_BY:',@LiquidacionSnapshotId),FechaActualizacion=SYSDATETIME() WHERE QnaLegacyProjectionId=@OwnerProjectionId;
      INSERT liquidacion.QnaLegacyReconciliacion(QnaLegacyProjectionId,Dominio,Estado,EstadoDominio,RegistrosEsperados,RegistrosActuales,TotalEsperadoA2,TotalActualA2,HashEsperado,HashActual,Diferencias,ErrorDetalle,Huella,UsuarioId)
        SELECT @OwnerProjectionId,Dominio,'SUPERSEDED',EstadoDominio,RegistrosEsperados,RegistrosActuales,TotalEsperadoA2,TotalActualA2,HashEsperado,HashActual,
          CONCAT('REPLACED_BY:',@LiquidacionSnapshotId),NULL,CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),CONCAT('SUPERSEDED|',Dominio,'|',@LiquidacionSnapshotId))),2),@OriginalActor
        FROM liquidacion.QnaLegacyReconciliacion r WHERE r.QnaLegacyProjectionId=@OwnerProjectionId
          AND r.QnaLegacyReconciliacionId=(SELECT MAX(x.QnaLegacyReconciliacionId) FROM liquidacion.QnaLegacyReconciliacion x WHERE x.QnaLegacyProjectionId=r.QnaLegacyProjectionId AND x.Dominio=r.Dominio);
      UPDATE liquidacion.QnaLegacyScopeOwnership SET QnaLegacyProjectionId=@ProjectionId,LiquidacionSnapshotId=@LiquidacionSnapshotId WHERE QnaLegacyProjectionId=@OwnerProjectionId;
    END;

    EXEC liquidacion.spConstruirOracleLegacyV5 @LiquidacionSnapshotId;

    CREATE TABLE #M(Dominio VARCHAR(20) PRIMARY KEY,EstadoDominio VARCHAR(20),Esperados INT,Actuales INT,EsperadoA2 DECIMAL(19,2),ActualA2 DECIMAL(19,2),HashEsperado CHAR(64),HashActual CHAR(64));
    CREATE TABLE #E(Dominio VARCHAR(20),Orden INT,Payload NVARCHAR(MAX),ImporteD6 DECIMAL(19,6),ImporteA2 DECIMAL(19,2));

    INSERT #E
    SELECT v.Dominio,d.Orden,
      (SELECT d.Interno interno,d.Nombre nombre,d.SueldoD6 sueldo,d.QuinqueniosD6 quinquenios,d.OtrasPrestacionesD6 otras_prestaciones,
        CASE v.Dominio WHEN 'AHORRO' THEN COALESCE(d.BaseCotizacionSueldoD6,0) WHEN 'VIVIENDA' THEN COALESCE(d.BaseCotizacionSueldoD6,0) WHEN 'PRESTACIONES' THEN COALESCE(d.BaseCotizacionSueldoD6,0) ELSE COALESCE(d.BaseCotizacionSueldoD6,0) END sueldo_base,
        CASE v.Dominio WHEN 'AHORRO' THEN d.FAED6 WHEN 'VIVIENDA' THEN d.ViviendaD6 WHEN 'PRESTACIONES' THEN d.FRED6 ELSE d.CAIRD6 END c1,
        CASE v.Dominio WHEN 'AHORRO' THEN d.FAAD6 WHEN 'PRESTACIONES' THEN d.FRAD6 END c2,
        CASE v.Dominio WHEN 'AHORRO' THEN d.FATD6 WHEN 'VIVIENDA' THEN d.ViviendaD6 WHEN 'PRESTACIONES' THEN d.PrestacionesD6 ELSE d.CAIRFondoD6 END total
       FOR JSON PATH,WITHOUT_ARRAY_WRAPPER,INCLUDE_NULL_VALUES),
      CASE v.Dominio WHEN 'AHORRO' THEN d.FATD6 WHEN 'VIVIENDA' THEN d.ViviendaD6 WHEN 'PRESTACIONES' THEN d.PrestacionesD6 ELSE d.CAIRFondoD6 END,
      CONVERT(DECIMAL(19,2),ROUND(CASE v.Dominio WHEN 'AHORRO' THEN d.FATD6 WHEN 'VIVIENDA' THEN d.ViviendaD6 WHEN 'PRESTACIONES' THEN d.PrestacionesD6 ELSE d.CAIRFondoD6 END,2,1))
    FROM liquidacion.QnaSnapshotDetalle d CROSS JOIN(VALUES('AHORRO'),('VIVIENDA'),('PRESTACIONES'),('CAIR'))v(Dominio)
    WHERE d.LiquidacionSnapshotId=@LiquidacionSnapshotId;
    INSERT #E
    SELECT d.Dominio,d.Orden,d.PayloadCanonico,d.ImporteOficialD6,CONVERT(DECIMAL(19,2),ROUND(d.ImporteOficialD6,2,1))
      FROM liquidacion.QnaSnapshotFuenteDetalle d WHERE d.LiquidacionSnapshotId=@LiquidacionSnapshotId AND d.Dominio IN('TRANSITORIO','GUARDERIAS','AGUINALDO','PCP','PMP','HIP');

    IF EXISTS(SELECT 1 FROM #E e CROSS APPLY OPENJSON(e.Payload) j
      WHERE j.[value] IS NOT NULL AND (
        (j.[key] LIKE '%[_]d6' AND TRY_CONVERT(DECIMAL(19,6),j.[value]) IS NULL)
        OR (j.[key] IN('interno','fpension','menor_id','dias_aguinaldo','cuantos','cuantos_ori','qna_a','dias_gral_agui','anio','prestamo','letra','plazo','folio','pno_solicitud','pano') AND TRY_CONVERT(INT,j.[value]) IS NULL)
        OR (j.[key] IN('fecha','fecha_lf','fecha_li','f_inicio','f_fin','defuncion','fin','inicio','fecha_c','fecha_origen','recibo_fecha_venc') AND TRY_CONVERT(DATETIME2,j.[value]) IS NULL)
      )) THROW 51757,'QNA_LEGACY_PAYLOAD_CONVERSION_INVALIDA',1;

    /* Reintento: una proyeccion antes completa nunca se reescribe automaticamente. */
    IF @ForzarReparacion=0 AND EXISTS(SELECT 1 FROM liquidacion.QnaLegacyProjection WHERE QnaLegacyProjectionId=@ProjectionId AND Estado='COMPLETE')
    BEGIN
      EXEC liquidacion.spConciliarLegacySnapshotV5 @LiquidacionSnapshotId,@OriginalActor;
      EXEC liquidacion.spQnaLegacyCapabilityMarker 0;
      IF @Inicio=1 COMMIT TRANSACTION;
      IF @XactAbort=1 SET XACT_ABORT ON;
      RETURN;
    END;

    DELETE aportaciones.IndividualesAhorroHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE aportaciones.IndividualesViviendaHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE aportaciones.IndividualesPrestacionesHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE aportaciones.IndividualesCairHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE aportaciones.PensionNominaTransitorioHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE aportaciones.GuarderiasHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE aportaciones.AguinaldoHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE retenciones.PrestamosCortoPlazoHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE retenciones.PrestamosMedianoPlazoHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    DELETE retenciones.PrestamosHipotecariosHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;

    INSERT aportaciones.IndividualesAhorroHistorico(clave_organica_0,clave_organica_1,quincena,anio,interno,nombre,sueldo,quinquenios,otras_prestaciones,sueldo_base,afae,afaa,total,usuario_id,QnaLiquidacionSnapshotId,QnaSourceOrden)
      SELECT @Org0,@Org1,@Qna,@Anio,Interno,Nombre,SueldoD6,QuinqueniosD6,OtrasPrestacionesD6,COALESCE(BaseCotizacionSueldoD6,0),FAED6,FAAD6,FATD6,@OriginalActor,@LiquidacionSnapshotId,Orden FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;
    INSERT aportaciones.IndividualesViviendaHistorico(clave_organica_0,clave_organica_1,quincena,anio,interno,nombre,sueldo,quinquenios,otras_prestaciones,sueldo_base,afe,total,usuario_id,QnaLiquidacionSnapshotId,QnaSourceOrden)
      SELECT @Org0,@Org1,@Qna,@Anio,Interno,Nombre,SueldoD6,QuinqueniosD6,OtrasPrestacionesD6,COALESCE(BaseCotizacionSueldoD6,0),ViviendaD6,ViviendaD6,@OriginalActor,@LiquidacionSnapshotId,Orden FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;
    INSERT aportaciones.IndividualesPrestacionesHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,interno,nombre,sueldo,quinquenios,otras_prestaciones,sueldo_base,afpe,afpa,total,usuario_id,QnaLiquidacionSnapshotId,QnaSourceOrden)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,Interno,Nombre,SueldoD6,QuinqueniosD6,OtrasPrestacionesD6,COALESCE(BaseCotizacionSueldoD6,0),FRED6,FRAD6,PrestacionesD6,@OriginalActor,@LiquidacionSnapshotId,Orden FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;
    INSERT aportaciones.IndividualesCairHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,interno,nombre,sueldo,quinquenios,otras_prestaciones,sueldo_base,afe,total,usuario_id,QnaLiquidacionSnapshotId,QnaSourceOrden)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,Interno,Nombre,SueldoD6,QuinqueniosD6,OtrasPrestacionesD6,COALESCE(BaseCotizacionSueldoD6,0),CAIRD6,CAIRFondoD6,@OriginalActor,@LiquidacionSnapshotId,Orden FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;

    INSERT aportaciones.GuarderiasHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,titular_nombre,titular_no_empleado,titular_monto,titular_rfc,titular_monto_texto,titular_org0,titular_org0_nombre,titular_org1,titular_org1_nombre,titular_org2,titular_org2_nombre,titular_org3,titular_org3_nombre,entidad_monto,recibo_ajuste,recibo_total,recibo_mes_ano,recibo_fecha_venc,recibo_folio,menor_id,menor_nombre,menor_rfc,menor_nivel,menor_sala,estatus,usuario_id,QnaLiquidacionSnapshotId,QnaSourceOrden)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,JSON_VALUE(Payload,'$.titular_nombre'),JSON_VALUE(Payload,'$.titular_no_empleado'),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.titular_monto')),JSON_VALUE(Payload,'$.titular_rfc'),JSON_VALUE(Payload,'$.titular_monto_texto'),JSON_VALUE(Payload,'$.titular_org0'),JSON_VALUE(Payload,'$.titular_org0_nombre'),JSON_VALUE(Payload,'$.titular_org1'),JSON_VALUE(Payload,'$.titular_org1_nombre'),JSON_VALUE(Payload,'$.titular_org2'),JSON_VALUE(Payload,'$.titular_org2_nombre'),JSON_VALUE(Payload,'$.titular_org3'),JSON_VALUE(Payload,'$.titular_org3_nombre'),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.entidad_monto')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.recibo_ajuste')),ImporteA2,JSON_VALUE(Payload,'$.recibo_mes_ano'),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.recibo_fecha_venc')),JSON_VALUE(Payload,'$.recibo_folio'),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.menor_id')),JSON_VALUE(Payload,'$.menor_nombre'),JSON_VALUE(Payload,'$.menor_rfc'),JSON_VALUE(Payload,'$.menor_nivel'),JSON_VALUE(Payload,'$.menor_sala'),JSON_VALUE(Payload,'$.estatus'),@OriginalActor,@LiquidacionSnapshotId,Orden FROM #E WHERE Dominio='GUARDERIAS';
    INSERT aportaciones.AguinaldoHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,interno,org0,org1,org2,org3,movimiento,noempleado,tipomovimiento,nombres,rfc,curp,fecha,dias_aguinaldo,cuantos,cuantos_ori,nocontar,sdo,op,q,activo,nom_activo,qna_a,porcentaje_a,diario,general,porcentaje,proporcion,mensaje,dias_gral_agui,fecha_lf,fecha_li,f_inicio,f_fin,norg0,norg1,norg2,norg3,usuario_id,QnaLiquidacionSnapshotId,QnaSourceOrden)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,TRY_CONVERT(INT,JSON_VALUE(Payload,'$.interno')),JSON_VALUE(Payload,'$.org0'),JSON_VALUE(Payload,'$.org1'),JSON_VALUE(Payload,'$.org2'),JSON_VALUE(Payload,'$.org3'),JSON_VALUE(Payload,'$.movimiento'),JSON_VALUE(Payload,'$.noempleado'),JSON_VALUE(Payload,'$.tipomovimiento'),JSON_VALUE(Payload,'$.nombres'),JSON_VALUE(Payload,'$.rfc'),JSON_VALUE(Payload,'$.curp'),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.dias_aguinaldo')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.cuantos')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.cuantos_ori')),JSON_VALUE(Payload,'$.nocontar'),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.sdo')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.op')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.q')),JSON_VALUE(Payload,'$.activo'),JSON_VALUE(Payload,'$.nom_activo'),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.qna_a')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.porcentaje_a')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.diario')),ImporteA2,TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.porcentaje')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.proporcion')),JSON_VALUE(Payload,'$.mensaje'),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.dias_gral_agui')),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha_lf')),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha_li')),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.f_inicio')),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.f_fin')),JSON_VALUE(Payload,'$.norg0'),JSON_VALUE(Payload,'$.norg1'),JSON_VALUE(Payload,'$.norg2'),JSON_VALUE(Payload,'$.norg3'),@OriginalActor,@LiquidacionSnapshotId,Orden FROM #E WHERE Dominio='AGUINALDO';

    INSERT aportaciones.PensionNominaTransitorioHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,fpension,interno,nombres,nonombre,rfc,norfc,org0,org1,org2,org3,norg0,norg1,norg2,norg3,sueldo,oprestaciones,quinquenios,sdo,oprest,quinq,tpension,transitorio,cconcepto,descripcion,importe,defuncion,pcp,palimenticia,retroactivo,payudaecon,otrosp1,otrosp2,otrosp3,otrosp4,otrosp5,terreno,hipviv,prodental,otrod1,otrod2,otrod3,otrod4,otrod5,otrod6,tpercep,tdeduc,total,fin,inicio,anio_registro,sihay,porcentaje,sdoporc,ayudporc,quinqporc,transorg0,transorg1,transnorg0,transnorg1,usuario_id)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,TRY_CONVERT(INT,JSON_VALUE(Payload,'$.fpension')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.interno')),JSON_VALUE(Payload,'$.nombres'),JSON_VALUE(Payload,'$.nonombre'),JSON_VALUE(Payload,'$.rfc'),JSON_VALUE(Payload,'$.norfc'),JSON_VALUE(Payload,'$.org0'),JSON_VALUE(Payload,'$.org1'),JSON_VALUE(Payload,'$.org2'),JSON_VALUE(Payload,'$.org3'),JSON_VALUE(Payload,'$.norg0'),JSON_VALUE(Payload,'$.norg1'),JSON_VALUE(Payload,'$.norg2'),JSON_VALUE(Payload,'$.norg3'),
      TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.sueldo')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.oprestaciones')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.quinquenios')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.sdo')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.oprest')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.quinq')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.tpension')),ImporteA2,JSON_VALUE(Payload,'$.cconcepto'),JSON_VALUE(Payload,'$.descripcion'),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.importe')),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.defuncion')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.pcp')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.palimenticia')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.retroactivo')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.payudaecon')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrosp1')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrosp2')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrosp3')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrosp4')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrosp5')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.terreno')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.hipviv')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.prodental')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrod1')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrod2')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrod3')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrod4')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrod5')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.otrod6')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.tpercep')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.tdeduc')),ImporteA2,TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fin')),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.inicio')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.anio')),JSON_VALUE(Payload,'$.sihay'),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.porcentaje')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.sdoporc')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.ayudporc')),TRY_CONVERT(DECIMAL(18,2),JSON_VALUE(Payload,'$.quinqporc')),JSON_VALUE(Payload,'$.transorg0'),JSON_VALUE(Payload,'$.transorg1'),JSON_VALUE(Payload,'$.transnorg0'),JSON_VALUE(Payload,'$.transnorg1'),@OriginalActor FROM #E WHERE Dominio='TRANSITORIO';

    INSERT retenciones.PrestamosCortoPlazoHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,interno,rfc,nombre,prestamo,letra,plazo,periodo_c,fecha_c,capital,interes,monto,moratorios,total,resultado,td,org0,org1,org2,org3,norg0,norg1,norg2,norg3,usuario_id)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,TRY_CONVERT(INT,JSON_VALUE(Payload,'$.interno')),JSON_VALUE(Payload,'$.rfc'),JSON_VALUE(Payload,'$.nombre'),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.prestamo')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.letra')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.plazo')),JSON_VALUE(Payload,'$.periodo_c'),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha_c')),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.capital_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.interes_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.monto_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.moratorios_d6')),2,1)),ImporteA2,JSON_VALUE(Payload,'$.resultado'),JSON_VALUE(Payload,'$.td'),JSON_VALUE(Payload,'$.org0'),JSON_VALUE(Payload,'$.org1'),JSON_VALUE(Payload,'$.org2'),JSON_VALUE(Payload,'$.org3'),JSON_VALUE(Payload,'$.norg0'),JSON_VALUE(Payload,'$.norg1'),JSON_VALUE(Payload,'$.norg2'),JSON_VALUE(Payload,'$.norg3'),@OriginalActor FROM #E WHERE Dominio='PCP';
    INSERT retenciones.PrestamosMedianoPlazoHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,interno,rfc,nombre,prestamo,letra,plazo,periodo_c,fecha_c,capital,moratorios,interes,seguro,total,resultado,clase,desc_clase,desc_prestamo,clave_p,noemple,folio,anio_prestamo,po,fecha_origen,org0,org1,org2,org3,norg0,norg1,norg2,norg3,usuario_id)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,TRY_CONVERT(INT,JSON_VALUE(Payload,'$.interno')),JSON_VALUE(Payload,'$.rfc'),JSON_VALUE(Payload,'$.nombre'),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.prestamo')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.letra')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.plazo')),JSON_VALUE(Payload,'$.periodo_c'),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha_c')),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.capital_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.moratorios_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.interes_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.seguro_d6')),2,1)),ImporteA2,JSON_VALUE(Payload,'$.resultado'),JSON_VALUE(Payload,'$.clase'),JSON_VALUE(Payload,'$.desc_clase'),JSON_VALUE(Payload,'$.desc_prestamo'),JSON_VALUE(Payload,'$.clave_p'),JSON_VALUE(Payload,'$.noemple'),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.folio')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.anio')),JSON_VALUE(Payload,'$.po'),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha_origen')),JSON_VALUE(Payload,'$.org0'),JSON_VALUE(Payload,'$.org1'),JSON_VALUE(Payload,'$.org2'),JSON_VALUE(Payload,'$.org3'),JSON_VALUE(Payload,'$.norg0'),JSON_VALUE(Payload,'$.norg1'),JSON_VALUE(Payload,'$.norg2'),JSON_VALUE(Payload,'$.norg3'),@OriginalActor FROM #E WHERE Dominio='PMP';
    INSERT retenciones.PrestamosHipotecariosHistorico(clave_organica_0,clave_organica_1,quincena,anio,periodo,computadora_antigua,interno,nombre,noempleado,rfc,cantidad,status,referencia_1,referencia_2,pno_solicitud,pano,pclave_clase_prestamo,pdescripcion,pclave_prestamo,prestamo_desc,tipo,periodo_c,descto,fecha_c,resultado,po,fecha_origen,plazo,capital_pagar,interes_pagar,interes_diferido_pagar,seguro_pagar,moratorio_pagar,org0,org1,org2,org3,norg0,norg1,norg2,norg3,usuario_id)
      SELECT @Org0,@Org1,@Qna,@Anio,@Periodo,CASE WHEN EXISTS(SELECT 1 FROM liquidacion.QnaSnapshotFuente f WHERE f.LiquidacionSnapshotId=@LiquidacionSnapshotId AND f.Dominio='HIP' AND f.IdentificadorFuente LIKE 'FIREBIRD:AP_S_COMP_QNA:%') THEN 1 ELSE 0 END,TRY_CONVERT(INT,JSON_VALUE(Payload,'$.interno')),JSON_VALUE(Payload,'$.nombre'),JSON_VALUE(Payload,'$.noempleado'),JSON_VALUE(Payload,'$.rfc'),ImporteA2,JSON_VALUE(Payload,'$.status'),JSON_VALUE(Payload,'$.referencia_1'),JSON_VALUE(Payload,'$.referencia_2'),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.pno_solicitud')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.pano')),JSON_VALUE(Payload,'$.pclave_clase_prestamo'),JSON_VALUE(Payload,'$.pdescripcion'),JSON_VALUE(Payload,'$.pclave_prestamo'),JSON_VALUE(Payload,'$.prestamo_desc'),JSON_VALUE(Payload,'$.tipo'),JSON_VALUE(Payload,'$.periodo_c'),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.descto_d6')),2,1)),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha_c')),JSON_VALUE(Payload,'$.resultado'),JSON_VALUE(Payload,'$.po'),TRY_CONVERT(DATETIME2,JSON_VALUE(Payload,'$.fecha_origen')),TRY_CONVERT(INT,JSON_VALUE(Payload,'$.plazo')),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.capital_pagar_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.interes_pagar_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.interes_diferido_pagar_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.seguro_pagar_d6')),2,1)),TRY_CONVERT(DECIMAL(18,2),ROUND(TRY_CONVERT(DECIMAL(19,6),JSON_VALUE(Payload,'$.moratorio_pagar_d6')),2,1)),JSON_VALUE(Payload,'$.org0'),JSON_VALUE(Payload,'$.org1'),JSON_VALUE(Payload,'$.org2'),JSON_VALUE(Payload,'$.org3'),JSON_VALUE(Payload,'$.norg0'),JSON_VALUE(Payload,'$.norg1'),JSON_VALUE(Payload,'$.norg2'),JSON_VALUE(Payload,'$.norg3'),@OriginalActor FROM #E WHERE Dominio='HIP';

    IF TRY_CONVERT(BIT,SESSION_CONTEXT(N'QNA_LEGACY_FAIL_AFTER_DETAILS'))=1 THROW 51749,'QNA_LEGACY_FALLO_INYECTADO',1;

    DELETE aportaciones.ResumenHistorico WHERE clave_organica_0=@Org0 AND clave_organica_1=@Org1 AND anio=@Anio AND quincena=@Qna;
    INSERT aportaciones.ResumenHistorico(tipo_endpoint,clave_organica_0,clave_organica_1,quincena,anio,total_empleados,total_contribucion,total_sueldo_base,usuario_id)
      SELECT v.Endpoint,@Org0,@Org1,@Qna,@Anio,COALESCE(f.Registros,0),
        CASE v.Dominio WHEN 'AHORRO' THEN t.AhorroA2 WHEN 'VIVIENDA' THEN t.ViviendaA2 WHEN 'PRESTACIONES' THEN t.PrestacionesA2 WHEN 'CAIR' THEN t.CAIRFondoA2 WHEN 'GUARDERIAS' THEN t.GuarderiasA2 WHEN 'TRANSITORIO' THEN t.TransitorioA2 WHEN 'AGUINALDO' THEN t.AguinaldoA2 WHEN 'PCP' THEN t.RetencionPCPA2 WHEN 'PMP' THEN t.RetencionPMPA2 ELSE t.RetencionHIPA2 END,
        CASE WHEN v.Dominio IN('AHORRO','VIVIENDA','PRESTACIONES','CAIR') THEN CONVERT(DECIMAL(19,6),(SELECT COALESCE(SUM(BaseCotizacionSueldoD6),0) FROM liquidacion.QnaSnapshotDetalle WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId)) ELSE 0 END,@OriginalActor
      FROM(VALUES('AHORRO','individuales/ahorro'),('VIVIENDA','individuales/vivienda'),('PRESTACIONES','individuales/prestaciones'),('CAIR','individuales/cair'),('GUARDERIAS','guarderias'),('TRANSITORIO','pension-nomina-transitorio'),('AGUINALDO','aguinaldo'))v(Dominio,Endpoint)
      JOIN liquidacion.QnaSnapshotTotal t ON t.LiquidacionSnapshotId=@LiquidacionSnapshotId LEFT JOIN liquidacion.QnaSnapshotFuente f ON f.LiquidacionSnapshotId=@LiquidacionSnapshotId AND f.Dominio=v.Dominio;

    DELETE conciliacion.RevisionAplicacionHistorico WHERE Organica0=@Org0 AND Organica1=@Org1 AND Organica2=@Org2 AND Organica3=@Org3 AND Periodo=@Periodo;
    INSERT conciliacion.RevisionAplicacionHistorico(Organica0,Organica1,Organica2,Organica3,Periodo,CAIR,FRA,FRE,FH,FV,FAA,FAE,FAT,FAI,RegistrosOrigen,UsuarioId,LiquidacionSnapshotId)
      SELECT @Org0,@Org1,@Org2,@Org3,@Periodo,CAIRA2,FRAA2,FREA2,FHA2,FVA2,FAAA2,FAEA2,FATA2,FAIA2,Registros,TRY_CONVERT(UNIQUEIDENTIFIER,@OriginalActor),@LiquidacionSnapshotId FROM liquidacion.QnaSnapshotTotal WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;
    EXEC liquidacion.spAsignarProvenanceLegacyV5 @LiquidacionSnapshotId;
    EXEC liquidacion.spConciliarLegacySnapshotV5 @LiquidacionSnapshotId,@OriginalActor;
    EXEC liquidacion.spQnaLegacyCapabilityMarker 0;
    IF @Inicio=1 COMMIT TRANSACTION;
    IF @XactAbort=1 SET XACT_ABORT ON;
  END TRY
  BEGIN CATCH
    DECLARE @Error NVARCHAR(2000)=LEFT(ERROR_MESSAGE(),2000);
    IF XACT_STATE()=-1 BEGIN IF @@TRANCOUNT>0 ROLLBACK TRANSACTION; IF @XactAbort=1 SET XACT_ABORT ON; THROW; END;
    IF XACT_STATE()=1 BEGIN IF @Inicio=1 ROLLBACK TRANSACTION; ELSE ROLLBACK TRANSACTION QnaLegacyP8; END;
    IF @Inicio=1 BEGIN TRANSACTION;
    EXEC liquidacion.spQnaLegacyCapabilityMarker 1;
    SET @ProjectionId=NULL; SET @OriginalActor=NULL;
    SELECT @ProjectionId=QnaLegacyProjectionId,@OriginalActor=UsuarioId FROM liquidacion.QnaLegacyProjection WHERE LiquidacionSnapshotId=@LiquidacionSnapshotId;
    IF @ProjectionId IS NULL
    BEGIN INSERT liquidacion.QnaLegacyProjection(LiquidacionSnapshotId,PoliticaVersion,NormalizacionVersion,Autoritativo,UsuarioId) VALUES(@LiquidacionSnapshotId,'QNA-LEGACY-DUAL-WRITE-V1','LEGACY-PROJECTION-v1','V5',@UsuarioId); SET @ProjectionId=SCOPE_IDENTITY(); SET @OriginalActor=@UsuarioId; END;
    DECLARE @Huella CHAR(64)=CONVERT(CHAR(64),HASHBYTES('SHA2_256',CONVERT(VARBINARY(MAX),CONCAT('ERROR|',@Error))),2);
    IF NOT EXISTS(SELECT 1 FROM liquidacion.QnaLegacyReconciliacion WHERE QnaLegacyProjectionId=@ProjectionId AND Dominio='RESUMEN' AND Huella=@Huella)
      INSERT liquidacion.QnaLegacyReconciliacion(QnaLegacyProjectionId,Dominio,Estado,EstadoDominio,RegistrosEsperados,RegistrosActuales,TotalEsperadoA2,TotalActualA2,HashEsperado,HashActual,Diferencias,ErrorDetalle,Huella,UsuarioId)
      VALUES(@ProjectionId,'RESUMEN','ERROR','EMPTY',0,0,0,0,NULL,NULL,'PROYECCION_REVERTIDA_A_SAVEPOINT',@Error,@Huella,@OriginalActor);
    UPDATE liquidacion.QnaLegacyProjection SET Estado='ERROR',Detalle=@Error,FechaActualizacion=SYSDATETIME() WHERE QnaLegacyProjectionId=@ProjectionId;
    EXEC liquidacion.spQnaLegacyCapabilityMarker 0;
    IF @Inicio=1 COMMIT TRANSACTION;
    IF @XactAbort=1 SET XACT_ABORT ON;
    SELECT 'ERROR' Estado,@Error Detalle;
  END CATCH;
END;
GO
GO
