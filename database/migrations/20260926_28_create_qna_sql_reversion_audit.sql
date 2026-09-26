SET NOCOUNT ON;
SET XACT_ABORT ON;

IF OBJECT_ID(N'liquidacion.QnaReversionAdministrativa', N'U') IS NULL
BEGIN
  CREATE TABLE liquidacion.QnaReversionAdministrativa(
    QnaReversionAdministrativaId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_QnaReversionAdministrativa PRIMARY KEY,
    ReversionUuid UNIQUEIDENTIFIER NOT NULL,
    Ambiente VARCHAR(20) NOT NULL,
    BaseSql SYSNAME NOT NULL,
    FirebirdDestino NVARCHAR(255) NOT NULL,
    EntidadId INT NOT NULL,
    Anio SMALLINT NOT NULL,
    Quincena TINYINT NOT NULL,
    Organica0 CHAR(2) NOT NULL,
    Organica1 CHAR(2) NOT NULL,
    Organica2 CHAR(2) NOT NULL,
    Organica3 CHAR(2) NOT NULL,
    QnaProcesoId BIGINT NOT NULL,
    LiquidacionSnapshotId BIGINT NOT NULL,
    QnaAplicacionIntentoId BIGINT NOT NULL,
    AfectacionObjetivoId BIGINT NOT NULL,
    AfectacionSiguienteId BIGINT NULL,
    PeriodoFirebirdObservado CHAR(4) NOT NULL,
    EstadoAnteriorJson NVARCHAR(MAX) NOT NULL,
    Motivo NVARCHAR(500) NOT NULL,
    EvidenciaHash CHAR(64) NOT NULL,
    Actor NVARCHAR(100) NOT NULL,
    Estado VARCHAR(20) NOT NULL CONSTRAINT DF_QnaReversionAdministrativa_Estado DEFAULT 'EJECUTADA',
    FechaCreacion DATETIME2(3) NOT NULL CONSTRAINT DF_QnaReversionAdministrativa_Fecha DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_QnaReversionAdministrativa_Uuid UNIQUE(ReversionUuid),
    CONSTRAINT CK_QnaReversionAdministrativa_Estado CHECK(Estado IN('EJECUTADA','REAPLICADA','CANCELADA')),
    CONSTRAINT CK_QnaReversionAdministrativa_Periodo CHECK(Quincena BETWEEN 1 AND 24),
    CONSTRAINT FK_QnaReversionAdministrativa_Proceso FOREIGN KEY(QnaProcesoId) REFERENCES liquidacion.QnaProceso(QnaProcesoId),
    CONSTRAINT FK_QnaReversionAdministrativa_Snapshot FOREIGN KEY(LiquidacionSnapshotId) REFERENCES liquidacion.QnaSnapshot(LiquidacionSnapshotId),
    CONSTRAINT FK_QnaReversionAdministrativa_Intento FOREIGN KEY(QnaAplicacionIntentoId) REFERENCES liquidacion.QnaAplicacionIntento(QnaAplicacionIntentoId),
    CONSTRAINT FK_QnaReversionAdministrativa_Afectacion FOREIGN KEY(AfectacionObjetivoId) REFERENCES afec.BitacoraAfectacionOrg(AfectacionId)
  );

  CREATE INDEX IX_QnaReversionAdministrativa_AmbitoFecha
    ON liquidacion.QnaReversionAdministrativa(EntidadId,Anio,Quincena,Organica0,Organica1,Organica2,Organica3,FechaCreacion DESC);
END;
GO

IF OBJECT_ID('liquidacion.CK_QnaAplicacionIntentoEvento_Tipo','C') IS NOT NULL
  ALTER TABLE liquidacion.QnaAplicacionIntentoEvento DROP CONSTRAINT CK_QnaAplicacionIntentoEvento_Tipo;
ALTER TABLE liquidacion.QnaAplicacionIntentoEvento WITH CHECK ADD CONSTRAINT CK_QnaAplicacionIntentoEvento_Tipo CHECK(TipoEvento IN(
  'CREADO','CLAIM_ADQUIRIDO','CLAIM_RENOVADO','CLAIM_LIBERADO','CLAIM_EXPIRADO','FIREBIRD_CONFIRMADO','FIREBIRD_REVERTIDO',
  'APLICACION_INCIERTA','LINEA_CONFIRMADA','REVISA_PROGRAMADA','BITACORA_CONFIRMADA','TERMINADO','RESOLUCION_MANUAL','REVERSION_ADMINISTRATIVA'
));
GO

CREATE OR ALTER TRIGGER liquidacion.TR_QnaReversionAdministrativa_Inmutable
ON liquidacion.QnaReversionAdministrativa AFTER UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  THROW 51910,'QNA_REVERSION_ADMINISTRATIVA_INMUTABLE',1;
END;
GO
