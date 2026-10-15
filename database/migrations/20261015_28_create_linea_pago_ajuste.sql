SET NOCOUNT ON;
SET XACT_ABORT ON;

IF SCHEMA_ID(N'pagos') IS NULL THROW 51800, 'Falta el esquema pagos.', 1;
IF OBJECT_ID(N'pagos.LineaCapturaPeriodo', N'U') IS NULL THROW 51801, 'Falta pagos.LineaCapturaPeriodo.', 1;

IF OBJECT_ID(N'pagos.LineaCapturaPeriodoAjuste', N'U') IS NULL
BEGIN
  CREATE TABLE pagos.LineaCapturaPeriodoAjuste (
    LineaCapturaPeriodoAjusteId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_LineaCapturaPeriodoAjuste PRIMARY KEY,
    LineaCapturaPeriodoId BIGINT NOT NULL,
    LiquidacionSnapshotId BIGINT NOT NULL,
    ImporteOriginal DECIMAL(18,2) NOT NULL,
    LineaCapturaOriginal VARCHAR(15) NOT NULL,
    MontoCondensadoOriginal TINYINT NOT NULL,
    DigitoVerificadorOriginal VARCHAR(2) NOT NULL,
    ImporteAjustado DECIMAL(18,2) NOT NULL,
    LineaCapturaAjustada VARCHAR(15) NOT NULL,
    MontoCondensadoAjustado TINYINT NOT NULL,
    DigitoVerificadorAjustado VARCHAR(2) NOT NULL,
    Motivo NVARCHAR(500) NOT NULL,
    Ticket NVARCHAR(200) NOT NULL,
    ReferenciaRespaldo NVARCHAR(500) NOT NULL,
    HashRespaldo CHAR(64) NOT NULL,
    Actor NVARCHAR(100) NOT NULL,
    Estatus VARCHAR(10) NOT NULL CONSTRAINT DF_LineaCapturaPeriodoAjuste_Estatus DEFAULT 'ACTIVO',
    FechaCreacion DATETIME2(3) NOT NULL CONSTRAINT DF_LineaCapturaPeriodoAjuste_FechaCreacion DEFAULT SYSUTCDATETIME(),
    FechaReversion DATETIME2(3) NULL,
    ActorReversion NVARCHAR(100) NULL,
    MotivoReversion NVARCHAR(500) NULL,
    CONSTRAINT FK_LineaCapturaPeriodoAjuste_Linea FOREIGN KEY (LineaCapturaPeriodoId) REFERENCES pagos.LineaCapturaPeriodo(LineaCapturaPeriodoId),
    CONSTRAINT FK_LineaCapturaPeriodoAjuste_Snapshot FOREIGN KEY (LiquidacionSnapshotId) REFERENCES liquidacion.QnaSnapshot(LiquidacionSnapshotId),
    CONSTRAINT CK_LineaCapturaPeriodoAjuste_Estatus CHECK (Estatus IN ('ACTIVO','REVERSADO')),
    CONSTRAINT CK_LineaCapturaPeriodoAjuste_Importe CHECK (ImporteOriginal > 0 AND ImporteAjustado > 0),
    CONSTRAINT CK_LineaCapturaPeriodoAjuste_Hash CHECK (HashRespaldo NOT LIKE '%[^0-9A-F]%')
  );
  CREATE UNIQUE INDEX UX_LineaCapturaPeriodoAjuste_Activo ON pagos.LineaCapturaPeriodoAjuste(LineaCapturaPeriodoId) WHERE Estatus='ACTIVO';
END;

EXEC(N'CREATE OR ALTER TRIGGER pagos.TR_LineaCapturaPeriodoAjuste_NoDelete
ON pagos.LineaCapturaPeriodoAjuste INSTEAD OF DELETE AS
BEGIN
  SET NOCOUNT ON;
  THROW 51802, ''LINEA_PAGO_AJUSTE_NO_ELIMINABLE'', 1;
END;');
