/*
  20261104_39_create_afiliado_org_vigente.sql
  Separa la relacion afiliado-organica-categoria vigente del historico de
  movimientos. No modifica afi.AfiliadoOrg ni sus triggers.

  Modelo:
    afi.AfiliadoOrgVigente                      -> estado vigente (una ACTIVA por identidad)
    afi.AfiliadoOrgVigenteCategoriaHistorico    -> transiciones PENDIENTE/EFECTIVA/RECHAZADA

  La identidad es Interno + ClaveOrganica0..3. Un reingreso tras baja crea otra
  fila ACTIVA; la anterior queda INACTIVA con FechaFin.

  Idempotente: tablas con IF OBJECT_ID, indices con IF NOT EXISTS y triggers con
  CREATE OR ALTER (soportado por el mismo SQL Server que ya usa la migracion 32).
  No ejecutar contra Firebird.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF SCHEMA_ID(N'afi') IS NULL
  THROW 52100, 'No existe el esquema afi en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.Afiliado', N'U') IS NULL
  THROW 52101, 'No existe afi.Afiliado en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  THROW 52102, 'No existe afi.AfiliadoOrg en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.CategoriaPuestoOrg', N'U') IS NULL
  THROW 52103, 'No existe afi.CategoriaPuestoOrg en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.Movimiento', N'U') IS NULL
  THROW 52104, 'No existe afi.Movimiento en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.CategoriaPuestoCatalogo', N'U') IS NULL
  THROW 52105, 'No existe afi.CategoriaPuestoCatalogo en la base seleccionada (requerido por el historico).', 1;

IF OBJECT_ID(N'afi.AfiliadoOrgVigente', N'U') IS NULL
BEGIN
  CREATE TABLE afi.AfiliadoOrgVigente (
    AfiliadoOrgVigenteId BIGINT IDENTITY(1,1) NOT NULL
      CONSTRAINT PK_AfiliadoOrgVigente PRIMARY KEY,
    AfiliadoId INT NULL,
    Interno INT NOT NULL,
    ClaveOrganica0 VARCHAR(30) NULL,
    ClaveOrganica1 VARCHAR(30) NULL,
    ClaveOrganica2 VARCHAR(30) NULL,
    ClaveOrganica3 VARCHAR(30) NULL,
    CategoriaPuestoOrgId BIGINT NULL,
    SueldoBrutoMensual DECIMAL(18,2) NULL,
    Porcentaje DECIMAL(9,4) NULL,
    Bc VARCHAR(30) NULL,
    Estado VARCHAR(10) NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigente_Estado DEFAULT ('ACTIVA'),
    FechaInicio DATE NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigente_FechaInicio DEFAULT (CONVERT(DATE, SYSUTCDATETIME())),
    FechaFin DATE NULL,
    AfiliadoOrgIdOrigen BIGINT NULL,
    CreatedAt DATETIME2(3) NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigente_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CreatedBy NVARCHAR(100) NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigente_CreatedBy DEFAULT (SUSER_SNAME()),
    UpdatedAt DATETIME2(3) NULL,
    UpdatedBy NVARCHAR(100) NULL,
    CONSTRAINT FK_AfiliadoOrgVigente_Afiliado FOREIGN KEY (AfiliadoId)
      REFERENCES afi.Afiliado (id),
    CONSTRAINT FK_AfiliadoOrgVigente_CategoriaPuestoOrg FOREIGN KEY (CategoriaPuestoOrgId)
      REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId),
    CONSTRAINT FK_AfiliadoOrgVigente_AfiliadoOrgOrigen FOREIGN KEY (AfiliadoOrgIdOrigen)
      REFERENCES afi.AfiliadoOrg (id),
    CONSTRAINT CK_AfiliadoOrgVigente_Estado CHECK (Estado IN ('ACTIVA', 'INACTIVA')),
    CONSTRAINT CK_AfiliadoOrgVigente_Fechas CHECK (FechaFin IS NULL OR FechaFin >= FechaInicio),
    CONSTRAINT CK_AfiliadoOrgVigente_EstadoFecha CHECK (
      (Estado = 'ACTIVA' AND FechaFin IS NULL)
      OR (Estado = 'INACTIVA' AND FechaFin IS NOT NULL)
    )
  );
END;
GO

ALTER TABLE afi.AfiliadoOrgVigente WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigente_Afiliado;
ALTER TABLE afi.AfiliadoOrgVigente WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigente_CategoriaPuestoOrg;
ALTER TABLE afi.AfiliadoOrgVigente WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigente_AfiliadoOrgOrigen;
ALTER TABLE afi.AfiliadoOrgVigente WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigente_Estado;
ALTER TABLE afi.AfiliadoOrgVigente WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigente_Fechas;
ALTER TABLE afi.AfiliadoOrgVigente WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigente_EstadoFecha;
GO

/* Una sola relacion ACTIVA por interno y organica completa. El filtro permite
   conservar las filas INACTIVAS de bajas anteriores y habilitar el reingreso. */
IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente')
    AND name = N'UX_AfiliadoOrgVigente_Activa'
)
  CREATE UNIQUE INDEX UX_AfiliadoOrgVigente_Activa
    ON afi.AfiliadoOrgVigente (Interno, ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3)
    WHERE Estado = 'ACTIVA';

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente')
    AND name = N'IX_AfiliadoOrgVigente_Afiliado'
)
  CREATE INDEX IX_AfiliadoOrgVigente_Afiliado
    ON afi.AfiliadoOrgVigente (AfiliadoId, Estado);

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente')
    AND name = N'IX_AfiliadoOrgVigente_Categoria'
)
  CREATE INDEX IX_AfiliadoOrgVigente_Categoria
    ON afi.AfiliadoOrgVigente (CategoriaPuestoOrgId)
    WHERE CategoriaPuestoOrgId IS NOT NULL;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente')
    AND name = N'IX_AfiliadoOrgVigente_OrganicaEstado'
)
  CREATE INDEX IX_AfiliadoOrgVigente_OrganicaEstado
    ON afi.AfiliadoOrgVigente (ClaveOrganica0, ClaveOrganica1, ClaveOrganica2, ClaveOrganica3, Estado);
GO

IF OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico', N'U') IS NULL
BEGIN
  CREATE TABLE afi.AfiliadoOrgVigenteCategoriaHistorico (
    AfiliadoOrgVigenteCategoriaHistoricoId BIGINT IDENTITY(1,1) NOT NULL
      CONSTRAINT PK_AfiliadoOrgVigenteCategoriaHistorico PRIMARY KEY,
    OperacionUuid UNIQUEIDENTIFIER NOT NULL,
    AfiliadoOrgVigenteId BIGINT NOT NULL,
    CategoriaPuestoOrgIdAnterior BIGINT NULL,
    CategoriaPuestoOrgIdNuevo BIGINT NULL,
    CategoriaPuestoCatalogoIdAnterior BIGINT NULL,
    CategoriaPuestoCatalogoIdNuevo BIGINT NULL,
    SueldoBrutoMensualAnterior DECIMAL(18,2) NULL,
    SueldoBrutoMensualNuevo DECIMAL(18,2) NULL,
    PorcentajeAnterior DECIMAL(9,4) NULL,
    PorcentajeNuevo DECIMAL(9,4) NULL,
    BcAnterior VARCHAR(30) NULL,
    BcNuevo VARCHAR(30) NULL,
    FechaCaptura DATETIME2(3) NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigenteCategoriaHistorico_FechaCaptura DEFAULT (SYSUTCDATETIME()),
    FechaEfectiva DATE NOT NULL,
    FechaEfectivaAplicada DATETIME2(3) NULL,
    Estado VARCHAR(10) NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigenteCategoriaHistorico_Estado DEFAULT ('PENDIENTE'),
    MovimientoId INT NULL,
    Motivo NVARCHAR(500) NOT NULL,
    CreatedAt DATETIME2(3) NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigenteCategoriaHistorico_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CreatedBy NVARCHAR(100) NOT NULL
      CONSTRAINT DF_AfiliadoOrgVigenteCategoriaHistorico_CreatedBy DEFAULT (SUSER_SNAME()),
    UpdatedAt DATETIME2(3) NULL,
    UpdatedBy NVARCHAR(100) NULL,
    CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_Vigente FOREIGN KEY (AfiliadoOrgVigenteId)
      REFERENCES afi.AfiliadoOrgVigente (AfiliadoOrgVigenteId),
    CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CategoriaAnterior FOREIGN KEY (CategoriaPuestoOrgIdAnterior)
      REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId),
    CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CategoriaNueva FOREIGN KEY (CategoriaPuestoOrgIdNuevo)
      REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId),
    CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CatalogoAnterior FOREIGN KEY (CategoriaPuestoCatalogoIdAnterior)
      REFERENCES afi.CategoriaPuestoCatalogo (CategoriaPuestoCatalogoId),
    CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CatalogoNuevo FOREIGN KEY (CategoriaPuestoCatalogoIdNuevo)
      REFERENCES afi.CategoriaPuestoCatalogo (CategoriaPuestoCatalogoId),
    CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_Movimiento FOREIGN KEY (MovimientoId)
      REFERENCES afi.Movimiento (id),
    CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Estado CHECK (
      Estado IN ('PENDIENTE', 'EFECTIVA', 'RECHAZADA')
    ),
    CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Cambio CHECK (
      (CategoriaPuestoOrgIdAnterior IS NULL AND CategoriaPuestoOrgIdNuevo IS NOT NULL)
      OR (CategoriaPuestoOrgIdAnterior IS NOT NULL AND CategoriaPuestoOrgIdNuevo IS NULL)
      OR (CategoriaPuestoOrgIdAnterior IS NOT NULL AND CategoriaPuestoOrgIdNuevo IS NOT NULL
          AND CategoriaPuestoOrgIdAnterior <> CategoriaPuestoOrgIdNuevo)
      OR (SueldoBrutoMensualAnterior IS NULL AND SueldoBrutoMensualNuevo IS NOT NULL)
      OR (SueldoBrutoMensualAnterior IS NOT NULL AND SueldoBrutoMensualNuevo IS NULL)
      OR (SueldoBrutoMensualAnterior IS NOT NULL AND SueldoBrutoMensualNuevo IS NOT NULL
          AND SueldoBrutoMensualAnterior <> SueldoBrutoMensualNuevo)
      OR (PorcentajeAnterior IS NULL AND PorcentajeNuevo IS NOT NULL)
      OR (PorcentajeAnterior IS NOT NULL AND PorcentajeNuevo IS NULL)
      OR (PorcentajeAnterior IS NOT NULL AND PorcentajeNuevo IS NOT NULL
          AND PorcentajeAnterior <> PorcentajeNuevo)
      OR (BcAnterior IS NULL AND BcNuevo IS NOT NULL)
      OR (BcAnterior IS NOT NULL AND BcNuevo IS NULL)
      OR (BcAnterior IS NOT NULL AND BcNuevo IS NOT NULL AND BcAnterior <> BcNuevo)
    ),
    CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia CHECK (
      (Estado = 'PENDIENTE' AND FechaEfectivaAplicada IS NULL)
      OR (Estado = 'EFECTIVA' AND FechaEfectivaAplicada IS NOT NULL)
      OR (Estado = 'RECHAZADA' AND FechaEfectivaAplicada IS NULL)
    ),
    CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Motivo CHECK (
      LEN(LTRIM(RTRIM(Motivo))) > 0
    ),
    CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Catalogos CHECK (
      (CategoriaPuestoOrgIdAnterior IS NOT NULL OR CategoriaPuestoCatalogoIdAnterior IS NULL)
      AND (CategoriaPuestoOrgIdNuevo IS NOT NULL OR CategoriaPuestoCatalogoIdNuevo IS NULL)
    )
  );
END;
GO

ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_Vigente;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CategoriaAnterior;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CategoriaNueva;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CatalogoAnterior;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_CatalogoNuevo;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgVigenteCategoriaHistorico_Movimiento;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Estado;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Cambio;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Motivo;
ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Catalogos;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
    AND name = N'IX_AfiliadoOrgVigenteCategoriaHistorico_VigenteFecha'
)
  CREATE INDEX IX_AfiliadoOrgVigenteCategoriaHistorico_VigenteFecha
    ON afi.AfiliadoOrgVigenteCategoriaHistorico (AfiliadoOrgVigenteId, FechaEfectiva, AfiliadoOrgVigenteCategoriaHistoricoId);

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
    AND name = N'IX_AfiliadoOrgVigenteCategoriaHistorico_Movimiento'
)
  CREATE INDEX IX_AfiliadoOrgVigenteCategoriaHistorico_Movimiento
    ON afi.AfiliadoOrgVigenteCategoriaHistorico (MovimientoId)
    WHERE MovimientoId IS NOT NULL;

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
    AND name = N'IX_AfiliadoOrgVigenteCategoriaHistorico_Pendiente'
)
  CREATE INDEX IX_AfiliadoOrgVigenteCategoriaHistorico_Pendiente
    ON afi.AfiliadoOrgVigenteCategoriaHistorico (AfiliadoOrgVigenteId, FechaEfectiva)
    WHERE Estado = 'PENDIENTE';
GO

/*
  Valida la categoria destino contra el catalogo activo, la vigencia y el ambito
  organico exacto, y escribe el historico de la transicion. La captura pendiente
  no actualiza la fila vigente (la escribe el flujo de aprobacion); por eso este
  trigger registra las transiciones ya efectivas.

  Para evitar un doble registro cuando el flujo de aprobacion aplica el snapshot
  y ademas mueve a EFECTIVA la fila PENDIENTE, el llamador puede fijar
  SESSION_CONTEXT('CategoriaPuestoVigenteSkipHistorico') = '1'.
*/
CREATE OR ALTER TRIGGER afi.TR_AfiliadoOrgVigente_CategoriaVersionada
ON afi.AfiliadoOrgVigente
AFTER INSERT, UPDATE
AS
BEGIN
  SET NOCOUNT ON;

  IF ISNULL(TRY_CONVERT(BIT, SESSION_CONTEXT(N'CategoriaPuestoVigenteSkipHistorico')), 0) = 1
    RETURN;

  DECLARE @FechaEfectiva DATE = COALESCE(
    TRY_CONVERT(DATE, SESSION_CONTEXT(N'CategoriaPuestoFechaEfectiva')),
    CONVERT(DATE, SYSUTCDATETIME())
  );

  IF NOT EXISTS (
    SELECT 1
    FROM inserted i
    LEFT JOIN deleted d ON d.AfiliadoOrgVigenteId = i.AfiliadoOrgVigenteId
    WHERE (d.AfiliadoOrgVigenteId IS NULL AND (
        i.CategoriaPuestoOrgId IS NOT NULL OR i.SueldoBrutoMensual IS NOT NULL
        OR i.Porcentaje IS NOT NULL OR i.Bc IS NOT NULL
      ))
       OR ISNULL(d.CategoriaPuestoOrgId, -1) <> ISNULL(i.CategoriaPuestoOrgId, -1)
       OR ISNULL(d.SueldoBrutoMensual, -1) <> ISNULL(i.SueldoBrutoMensual, -1)
       OR ISNULL(d.Porcentaje, -1) <> ISNULL(i.Porcentaje, -1)
       OR ISNULL(d.Bc, N'~') <> ISNULL(i.Bc, N'~')
  ) RETURN;

  IF EXISTS (
    SELECT 1
    FROM inserted i
    LEFT JOIN deleted d ON d.AfiliadoOrgVigenteId = i.AfiliadoOrgVigenteId
    LEFT JOIN afi.CategoriaPuestoOrg p ON p.CategoriaPuestoOrgId = i.CategoriaPuestoOrgId
    LEFT JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId
    WHERE (
      (d.AfiliadoOrgVigenteId IS NULL AND (
        i.CategoriaPuestoOrgId IS NOT NULL OR i.SueldoBrutoMensual IS NOT NULL
        OR i.Porcentaje IS NOT NULL OR i.Bc IS NOT NULL
      ))
      OR ISNULL(d.CategoriaPuestoOrgId, -1) <> ISNULL(i.CategoriaPuestoOrgId, -1)
      OR ISNULL(d.SueldoBrutoMensual, -1) <> ISNULL(i.SueldoBrutoMensual, -1)
      OR ISNULL(d.Porcentaje, -1) <> ISNULL(i.Porcentaje, -1)
      OR ISNULL(d.Bc, N'~') <> ISNULL(i.Bc, N'~')
    )
      AND i.CategoriaPuestoOrgId IS NOT NULL
      AND (
        p.CategoriaPuestoOrgId IS NULL
        OR p.CategoriaPuestoCatalogoId IS NULL
        OR c.Activo <> 1
        OR p.VigenciaInicio IS NULL
        OR CONVERT(DATE, p.VigenciaInicio) > @FechaEfectiva
        OR (p.VigenciaFin IS NOT NULL AND CONVERT(DATE, p.VigenciaFin) < @FechaEfectiva)
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.ClaveOrganica0)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org0)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.ClaveOrganica1)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org1)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.ClaveOrganica2)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org2)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.ClaveOrganica3)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org3)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org0)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), c.Org0)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org1)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), c.Org1)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org2)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), c.Org2)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org3)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), c.Org3)))), '<NULL>')
      )
  )
    THROW 52110, 'AFILIADO_ORG_VIGENTE_CATEGORIA_INVALIDA: la categoria destino no esta activa, no respeta vigencia o no coincide con el ambito organico exacto.', 1;

  DECLARE @OperacionUuid UNIQUEIDENTIFIER = COALESCE(
    TRY_CONVERT(UNIQUEIDENTIFIER, SESSION_CONTEXT(N'CategoriaPuestoOperacionUuid')),
    NEWID()
  );
  DECLARE @Motivo NVARCHAR(500) = COALESCE(
    NULLIF(LTRIM(RTRIM(TRY_CONVERT(NVARCHAR(500), SESSION_CONTEXT(N'CategoriaPuestoMotivo')))), N''),
    N'ASIGNACION_CATEGORIA'
  );
  DECLARE @Actor NVARCHAR(100) = COALESCE(
    NULLIF(LTRIM(RTRIM(TRY_CONVERT(NVARCHAR(100), SESSION_CONTEXT(N'CategoriaPuestoActor')))), N''),
    NULLIF(LTRIM(RTRIM(CONVERT(NVARCHAR(100), SESSION_CONTEXT(N'userId')))), N''),
    SUSER_SNAME()
  );

  INSERT INTO afi.AfiliadoOrgVigenteCategoriaHistorico (
    OperacionUuid, AfiliadoOrgVigenteId,
    CategoriaPuestoOrgIdAnterior, CategoriaPuestoOrgIdNuevo,
    CategoriaPuestoCatalogoIdAnterior, CategoriaPuestoCatalogoIdNuevo,
    SueldoBrutoMensualAnterior, SueldoBrutoMensualNuevo,
    PorcentajeAnterior, PorcentajeNuevo,
    BcAnterior, BcNuevo,
    FechaEfectiva, FechaEfectivaAplicada, Estado,
    Motivo, CreatedBy
  )
  SELECT
    @OperacionUuid, i.AfiliadoOrgVigenteId,
    d.CategoriaPuestoOrgId, i.CategoriaPuestoOrgId,
    pa.CategoriaPuestoCatalogoId, pn.CategoriaPuestoCatalogoId,
    d.SueldoBrutoMensual, i.SueldoBrutoMensual,
    d.Porcentaje, i.Porcentaje,
    d.Bc, i.Bc,
    @FechaEfectiva, SYSUTCDATETIME(), 'EFECTIVA',
    @Motivo, @Actor
  FROM inserted i
  LEFT JOIN deleted d ON d.AfiliadoOrgVigenteId = i.AfiliadoOrgVigenteId
  LEFT JOIN afi.CategoriaPuestoOrg pa ON pa.CategoriaPuestoOrgId = d.CategoriaPuestoOrgId
  LEFT JOIN afi.CategoriaPuestoOrg pn ON pn.CategoriaPuestoOrgId = i.CategoriaPuestoOrgId
  WHERE (d.AfiliadoOrgVigenteId IS NULL AND (
        i.CategoriaPuestoOrgId IS NOT NULL OR i.SueldoBrutoMensual IS NOT NULL
        OR i.Porcentaje IS NOT NULL OR i.Bc IS NOT NULL
      ))
     OR ISNULL(d.CategoriaPuestoOrgId, -1) <> ISNULL(i.CategoriaPuestoOrgId, -1)
     OR ISNULL(d.SueldoBrutoMensual, -1) <> ISNULL(i.SueldoBrutoMensual, -1)
     OR ISNULL(d.Porcentaje, -1) <> ISNULL(i.Porcentaje, -1)
     OR ISNULL(d.Bc, N'~') <> ISNULL(i.Bc, N'~');
END;
GO

/*
  El historico es inmutable. Solo se permite UPDATE de Estado y
  FechaEfectivaAplicada cuando la sesion fija
  SESSION_CONTEXT('CategoriaPuestoHistAllowApply') = '1' (flujo de aprobacion).
  DELETE siempre falla.
*/
CREATE OR ALTER TRIGGER afi.TR_AfiliadoOrgVigenteCategoriaHistorico_Inmutable
ON afi.AfiliadoOrgVigenteCategoriaHistorico
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;

  IF EXISTS (SELECT 1 FROM deleted) AND NOT EXISTS (SELECT 1 FROM inserted)
    THROW 52111, 'AFILIADO_ORG_VIGENTE_HISTORICO_INMUTABLE: no se permite eliminar el historico.', 1;

  IF NOT EXISTS (SELECT 1 FROM inserted)
    RETURN;

  IF ISNULL(TRY_CONVERT(BIT, SESSION_CONTEXT(N'CategoriaPuestoHistAllowApply')), 0) <> 1
    THROW 52112, 'AFILIADO_ORG_VIGENTE_HISTORICO_INMUTABLE: la actualizacion requiere contexto autorizado.', 1;

  IF UPDATE(OperacionUuid)
     OR UPDATE(AfiliadoOrgVigenteId)
     OR UPDATE(CategoriaPuestoOrgIdAnterior)
     OR UPDATE(CategoriaPuestoOrgIdNuevo)
     OR UPDATE(CategoriaPuestoCatalogoIdAnterior)
     OR UPDATE(CategoriaPuestoCatalogoIdNuevo)
     OR UPDATE(SueldoBrutoMensualAnterior)
     OR UPDATE(SueldoBrutoMensualNuevo)
     OR UPDATE(PorcentajeAnterior)
     OR UPDATE(PorcentajeNuevo)
     OR UPDATE(BcAnterior)
     OR UPDATE(BcNuevo)
     OR UPDATE(FechaCaptura)
     OR UPDATE(FechaEfectiva)
     OR UPDATE(MovimientoId)
     OR UPDATE(Motivo)
     OR UPDATE(CreatedAt)
     OR UPDATE(CreatedBy)
     OR UPDATE(UpdatedAt)
     OR UPDATE(UpdatedBy)
    THROW 52113, 'AFILIADO_ORG_VIGENTE_HISTORICO_INMUTABLE: solo se permite cambiar Estado y FechaEfectivaAplicada.', 1;
END;
GO
