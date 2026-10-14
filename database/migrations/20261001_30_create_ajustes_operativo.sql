SET NOCOUNT ON;
SET XACT_ABORT ON;

IF SCHEMA_ID(N'ajustes') IS NULL
  EXEC(N'CREATE SCHEMA ajustes;');
GO

IF OBJECT_ID(N'ajustes.Operacion', N'U') IS NULL
BEGIN
  CREATE TABLE ajustes.Operacion(
    OperacionId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AjustesOperacion PRIMARY KEY,
    OperacionUuid UNIQUEIDENTIFIER NOT NULL,
    IdempotencyKey NVARCHAR(100) NOT NULL,
    TipoOperacion VARCHAR(30) NOT NULL,
    Ambiente VARCHAR(20) NOT NULL,
    BaseSql SYSNAME NOT NULL,
    FirebirdDestinoEsperado NVARCHAR(255) NOT NULL,
    EntidadId INT NOT NULL,
    Anio SMALLINT NOT NULL,
    Quincena TINYINT NOT NULL,
    Periodo CHAR(4) NOT NULL,
    Organica0 CHAR(2) NOT NULL,
    Organica1 CHAR(2) NOT NULL,
    Organica2 CHAR(2) NOT NULL,
    Organica3 CHAR(2) NOT NULL,
    AfiliadoId INT NOT NULL,
    AfiliadoOrgId INT NOT NULL,
    MovimientoId INT NOT NULL,
    NominaDetalleId BIGINT NULL,
    NominaCargaId BIGINT NULL,
    AfectacionId BIGINT NULL,
    Motivo NVARCHAR(500) NOT NULL,
    Ticket NVARCHAR(100) NOT NULL,
    Actor NVARCHAR(100) NOT NULL,
    EstadoPrevioJson NVARCHAR(MAX) NOT NULL,
    EvidenciaHash CHAR(64) NOT NULL,
    FechaCreacion DATETIME2(3) NOT NULL CONSTRAINT DF_AjustesOperacion_Fecha DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_AjustesOperacion_Uuid UNIQUE(OperacionUuid),
    CONSTRAINT UQ_AjustesOperacion_Idempotencia UNIQUE(IdempotencyKey),
    CONSTRAINT CK_AjustesOperacion_Tipo CHECK(TipoOperacion IN('REVERSION_BAJA')),
    CONSTRAINT CK_AjustesOperacion_Periodo CHECK(Quincena BETWEEN 1 AND 24),
    CONSTRAINT FK_AjustesOperacion_Afiliado FOREIGN KEY(AfiliadoId) REFERENCES afi.Afiliado(id),
    CONSTRAINT FK_AjustesOperacion_Movimiento FOREIGN KEY(MovimientoId) REFERENCES afi.Movimiento(id)
  );

  CREATE INDEX IX_AjustesOperacion_Ambito
    ON ajustes.Operacion(EntidadId,Anio,Quincena,Organica0,Organica1,Organica2,Organica3);
  CREATE INDEX IX_AjustesOperacion_Movimiento
    ON ajustes.Operacion(MovimientoId);
END;
GO

IF OBJECT_ID(N'ajustes.OperacionEvento', N'U') IS NULL
BEGIN
  CREATE TABLE ajustes.OperacionEvento(
    OperacionEventoId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AjustesOperacionEvento PRIMARY KEY,
    OperacionId BIGINT NOT NULL,
    TipoEvento VARCHAR(40) NOT NULL,
    Detalle NVARCHAR(1000) NULL,
    EvidenciaJson NVARCHAR(MAX) NULL,
    EvidenciaHash CHAR(64) NULL,
    Actor NVARCHAR(100) NOT NULL,
    FechaCreacion DATETIME2(3) NOT NULL CONSTRAINT DF_AjustesOperacionEvento_Fecha DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_AjustesOperacionEvento_Operacion FOREIGN KEY(OperacionId) REFERENCES ajustes.Operacion(OperacionId),
    CONSTRAINT CK_AjustesOperacionEvento_Tipo CHECK(TipoEvento IN(
      'CREADA','EVIDENCIA_NOMINA','SQL_REVERTIDO_FIREBIRD_PENDIENTE','EJECUTANDO_FIREBIRD','FIREBIRD_CONFIRMADO',
      'REVISA_RECONCILIADA','COMPLETADA','FALLIDA','CANCELADA'))
  );

  CREATE INDEX IX_AjustesOperacionEvento_Operacion
    ON ajustes.OperacionEvento(OperacionId,FechaCreacion);
END;
GO

CREATE OR ALTER VIEW ajustes.vOperacionEstado
AS
  SELECT o.OperacionId,o.OperacionUuid,
    (SELECT TOP (1) e.TipoEvento FROM ajustes.OperacionEvento e
      WHERE e.OperacionId=o.OperacionId
      ORDER BY e.FechaCreacion DESC,e.OperacionEventoId DESC) AS EstadoActual,
    (SELECT TOP (1) e.FechaCreacion FROM ajustes.OperacionEvento e
      WHERE e.OperacionId=o.OperacionId
      ORDER BY e.FechaCreacion DESC,e.OperacionEventoId DESC) AS EstadoActualEn
  FROM ajustes.Operacion o;
GO

CREATE OR ALTER TRIGGER ajustes.TR_Operacion_Inmutable
ON ajustes.Operacion AFTER UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  THROW 51920,'AJUSTES_OPERACION_INMUTABLE',1;
END;
GO

CREATE OR ALTER TRIGGER ajustes.TR_OperacionEvento_Inmutable
ON ajustes.OperacionEvento AFTER UPDATE,DELETE AS
BEGIN
  SET NOCOUNT ON;
  THROW 51921,'AJUSTES_OPERACION_EVENTO_INMUTABLE',1;
END;
GO
