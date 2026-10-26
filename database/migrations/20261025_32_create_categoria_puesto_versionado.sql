/*
  Versionado 2026 del catalogo de categorias de puesto.
  Seleccionar explicitamente la base de Calidad antes de ejecutar.
  Las filas legacy de afi.CategoriaPuestoOrg permanecen validas con catalogo NULL.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF SCHEMA_ID(N'afi') IS NULL
  THROW 52000, 'No existe el esquema afi en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.CategoriaPuestoOrg', N'U') IS NULL
  THROW 52001, 'No existe afi.CategoriaPuestoOrg en la base seleccionada.', 1;

IF OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  THROW 52002, 'No existe afi.AfiliadoOrg en la base seleccionada.', 1;

/* Evita redondeos silenciosos u overflow antes de cambiar la precision. */
DECLARE @TipoIngreso SYSNAME, @EscalaIngreso TINYINT, @NullableIngreso BIT;
SELECT @TipoIngreso = t.name, @EscalaIngreso = c.scale, @NullableIngreso = c.is_nullable
FROM sys.columns c
JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND c.name = N'IngresoBrutoMensual';

IF @TipoIngreso IS NULL
  THROW 52003, 'No existe afi.CategoriaPuestoOrg.IngresoBrutoMensual.', 1;

IF @TipoIngreso NOT IN (N'decimal', N'numeric', N'money', N'smallmoney', N'bigint', N'int', N'smallint', N'tinyint')
  THROW 52004, 'IngresoBrutoMensual no tiene un tipo numerico exacto que pueda ampliarse con seguridad.', 1;

IF @TipoIngreso <> N'decimal' OR EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg')
    AND name = N'IngresoBrutoMensual' AND (precision <> 38 OR scale <> 15)
)
BEGIN
  DECLARE @SqlIngreso NVARCHAR(MAX) = N'
    IF EXISTS (
      SELECT 1 FROM afi.CategoriaPuestoOrg
      WHERE IngresoBrutoMensual IS NOT NULL
        AND (
          TRY_CONVERT(DECIMAL(38,15), IngresoBrutoMensual) IS NULL
          OR TRY_CONVERT(DECIMAL(38,' + CONVERT(NVARCHAR(3), @EscalaIngreso) + N'), TRY_CONVERT(DECIMAL(38,15), IngresoBrutoMensual))
             <> TRY_CONVERT(DECIMAL(38,' + CONVERT(NVARCHAR(3), @EscalaIngreso) + N'), IngresoBrutoMensual)
        )
    ) THROW 52005, ''IngresoBrutoMensual contiene valores que perderian precision al migrar.'', 1;
    ALTER TABLE afi.CategoriaPuestoOrg ALTER COLUMN IngresoBrutoMensual DECIMAL(38,15) '
    + CASE WHEN @NullableIngreso = 1 THEN N'NULL;' ELSE N'NOT NULL;' END;
  EXEC sys.sp_executesql @SqlIngreso;
END;

DECLARE @TipoPorcentaje SYSNAME, @EscalaPorcentaje TINYINT, @NullablePorcentaje BIT;
SELECT @TipoPorcentaje = t.name, @EscalaPorcentaje = c.scale, @NullablePorcentaje = c.is_nullable
FROM sys.columns c
JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND c.name = N'Porcentaje';

IF @TipoPorcentaje IS NULL
  THROW 52006, 'No existe afi.CategoriaPuestoOrg.Porcentaje.', 1;

IF @TipoPorcentaje NOT IN (N'decimal', N'numeric', N'money', N'smallmoney', N'bigint', N'int', N'smallint', N'tinyint')
  THROW 52007, 'Porcentaje no tiene un tipo numerico exacto que pueda ampliarse con seguridad.', 1;

IF @TipoPorcentaje <> N'decimal' OR EXISTS (
  SELECT 1 FROM sys.columns
  WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg')
    AND name = N'Porcentaje' AND (precision <> 18 OR scale <> 15)
)
BEGIN
  DECLARE @SqlPorcentaje NVARCHAR(MAX) = N'
    IF EXISTS (
      SELECT 1 FROM afi.CategoriaPuestoOrg
      WHERE Porcentaje IS NOT NULL
        AND (
          TRY_CONVERT(DECIMAL(18,15), Porcentaje) IS NULL
          OR TRY_CONVERT(DECIMAL(38,' + CONVERT(NVARCHAR(3), @EscalaPorcentaje) + N'), TRY_CONVERT(DECIMAL(18,15), Porcentaje))
             <> TRY_CONVERT(DECIMAL(38,' + CONVERT(NVARCHAR(3), @EscalaPorcentaje) + N'), Porcentaje)
        )
    ) THROW 52008, ''Porcentaje contiene valores que perderian precision o excederian DECIMAL(18,15).'', 1;
    ALTER TABLE afi.CategoriaPuestoOrg ALTER COLUMN Porcentaje DECIMAL(18,15) '
    + CASE WHEN @NullablePorcentaje = 1 THEN N'NULL;' ELSE N'NOT NULL;' END;
  EXEC sys.sp_executesql @SqlPorcentaje;
END;
GO

IF OBJECT_ID(N'afi.CategoriaPuestoCatalogo', N'U') IS NULL
BEGIN
  CREATE TABLE afi.CategoriaPuestoCatalogo (
    CategoriaPuestoCatalogoId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_CategoriaPuestoCatalogo PRIMARY KEY,
    Org0 VARCHAR(2) NOT NULL,
    Org1 VARCHAR(2) NOT NULL,
    Org2 VARCHAR(2) NULL,
    Org3 VARCHAR(2) NULL,
    AnioVigencia SMALLINT NOT NULL,
    NumeroVersion SMALLINT NOT NULL,
    LetraVersion AS CONVERT(CHAR(1), CHAR(64 + NumeroVersion)) PERSISTED,
    VigenciaInicio DATE NOT NULL,
    VigenciaFin DATE NULL,
    Activo BIT NOT NULL CONSTRAINT DF_CategoriaPuestoCatalogo_Activo DEFAULT (0),
    CategoriaPuestoCatalogoOrigenId BIGINT NULL,
    FuenteHash CHAR(64) NOT NULL,
    TabuladorHash CHAR(64) NOT NULL,
    AsignacionesHash CHAR(64) NOT NULL,
    FuenteVigenciaVisible DATE NOT NULL,
    FuenteFechaCorte DATE NOT NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_CategoriaPuestoCatalogo_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CreatedBy NVARCHAR(100) NOT NULL CONSTRAINT DF_CategoriaPuestoCatalogo_CreatedBy DEFAULT (SUSER_SNAME()),
    CONSTRAINT FK_CategoriaPuestoCatalogo_Origen FOREIGN KEY (CategoriaPuestoCatalogoOrigenId)
      REFERENCES afi.CategoriaPuestoCatalogo (CategoriaPuestoCatalogoId),
    CONSTRAINT CK_CategoriaPuestoCatalogo_Anio CHECK (AnioVigencia BETWEEN 2000 AND 2200),
    CONSTRAINT CK_CategoriaPuestoCatalogo_Version CHECK (NumeroVersion BETWEEN 1 AND 26),
    CONSTRAINT CK_CategoriaPuestoCatalogo_Vigencia CHECK (VigenciaFin IS NULL OR VigenciaFin >= VigenciaInicio),
    CONSTRAINT CK_CategoriaPuestoCatalogo_Estado CHECK (
      (Activo = 1 AND VigenciaFin IS NULL) OR (Activo = 0 AND VigenciaFin IS NOT NULL)
    ),
    CONSTRAINT CK_CategoriaPuestoCatalogo_Origen CHECK (
      CategoriaPuestoCatalogoOrigenId IS NULL OR CategoriaPuestoCatalogoOrigenId <> CategoriaPuestoCatalogoId
    ),
    CONSTRAINT CK_CategoriaPuestoCatalogo_Orgs CHECK (
      Org0 = UPPER(LTRIM(RTRIM(Org0))) AND LEN(Org0) = 2
      AND Org1 = UPPER(LTRIM(RTRIM(Org1))) AND LEN(Org1) = 2
      AND (Org2 IS NULL OR (Org2 = UPPER(LTRIM(RTRIM(Org2))) AND LEN(Org2) = 2))
      AND (Org3 IS NULL OR (Org3 = UPPER(LTRIM(RTRIM(Org3))) AND LEN(Org3) = 2))
      AND (Org3 IS NULL OR Org2 IS NOT NULL)
    ),
    CONSTRAINT CK_CategoriaPuestoCatalogo_Hashes CHECK (
      FuenteHash NOT LIKE '%[^0-9A-Fa-f]%'
      AND TabuladorHash NOT LIKE '%[^0-9A-Fa-f]%'
      AND AsignacionesHash NOT LIKE '%[^0-9A-Fa-f]%'
    )
  );
END;

ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT FK_CategoriaPuestoCatalogo_Origen;
ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT CK_CategoriaPuestoCatalogo_Anio;
ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT CK_CategoriaPuestoCatalogo_Version;
ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT CK_CategoriaPuestoCatalogo_Vigencia;
ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT CK_CategoriaPuestoCatalogo_Estado;
ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT CK_CategoriaPuestoCatalogo_Origen;
ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT CK_CategoriaPuestoCatalogo_Orgs;
ALTER TABLE afi.CategoriaPuestoCatalogo WITH CHECK CHECK CONSTRAINT CK_CategoriaPuestoCatalogo_Hashes;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoCatalogo') AND name = N'UX_CategoriaPuestoCatalogo_Version')
  CREATE UNIQUE INDEX UX_CategoriaPuestoCatalogo_Version
    ON afi.CategoriaPuestoCatalogo (Org0, Org1, Org2, Org3, AnioVigencia, NumeroVersion);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoCatalogo') AND name = N'UX_CategoriaPuestoCatalogo_Activo')
  CREATE UNIQUE INDEX UX_CategoriaPuestoCatalogo_Activo
    ON afi.CategoriaPuestoCatalogo (Org0, Org1, Org2, Org3)
    WHERE Activo = 1;
GO

IF COL_LENGTH(N'afi.CategoriaPuestoOrg', N'CategoriaPuestoCatalogoId') IS NULL
  ALTER TABLE afi.CategoriaPuestoOrg ADD CategoriaPuestoCatalogoId BIGINT NULL;

IF COL_LENGTH(N'afi.CategoriaPuestoOrg', N'CategoriaNormalizada') IS NULL
  ALTER TABLE afi.CategoriaPuestoOrg
    ADD CategoriaNormalizada AS UPPER(LTRIM(RTRIM(Categoria))) PERSISTED;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND name = N'FK_CategoriaPuestoOrg_Catalogo')
  ALTER TABLE afi.CategoriaPuestoOrg WITH CHECK
    ADD CONSTRAINT FK_CategoriaPuestoOrg_Catalogo FOREIGN KEY (CategoriaPuestoCatalogoId)
    REFERENCES afi.CategoriaPuestoCatalogo (CategoriaPuestoCatalogoId);

ALTER TABLE afi.CategoriaPuestoOrg WITH CHECK CHECK CONSTRAINT FK_CategoriaPuestoOrg_Catalogo;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND name = N'UX_CategoriaPuestoOrg_CatalogoCategoria')
  CREATE UNIQUE INDEX UX_CategoriaPuestoOrg_CatalogoCategoria
    ON afi.CategoriaPuestoOrg (CategoriaPuestoCatalogoId, CategoriaNormalizada)
    WHERE CategoriaPuestoCatalogoId IS NOT NULL;
GO

IF COL_LENGTH(N'afi.AfiliadoOrg', N'CategoriaPuestoOrgId') IS NULL
  ALTER TABLE afi.AfiliadoOrg ADD CategoriaPuestoOrgId BIGINT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND name = N'FK_AfiliadoOrg_CategoriaPuestoOrg')
  ALTER TABLE afi.AfiliadoOrg WITH CHECK
    ADD CONSTRAINT FK_AfiliadoOrg_CategoriaPuestoOrg FOREIGN KEY (CategoriaPuestoOrgId)
    REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId);

ALTER TABLE afi.AfiliadoOrg WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrg_CategoriaPuestoOrg;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND name = N'IX_AfiliadoOrg_CategoriaPuestoOrg')
  CREATE INDEX IX_AfiliadoOrg_CategoriaPuestoOrg
    ON afi.AfiliadoOrg (CategoriaPuestoOrgId)
    WHERE CategoriaPuestoOrgId IS NOT NULL;
GO

IF OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico', N'U') IS NULL
BEGIN
  CREATE TABLE afi.AfiliadoOrgCategoriaHistorico (
    AfiliadoOrgCategoriaHistoricoId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_AfiliadoOrgCategoriaHistorico PRIMARY KEY,
    OperacionUuid UNIQUEIDENTIFIER NOT NULL,
    AfiliadoOrgId BIGINT NOT NULL,
    CategoriaPuestoOrgIdAnterior BIGINT NULL,
    CategoriaPuestoOrgIdNuevo BIGINT NULL,
    CategoriaPuestoCatalogoIdAnterior BIGINT NULL,
    CategoriaPuestoCatalogoIdNuevo BIGINT NULL,
    FechaEfectiva DATE NOT NULL,
    Motivo NVARCHAR(500) NOT NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_AfiliadoOrgCategoriaHistorico_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CreatedBy NVARCHAR(100) NOT NULL,
    CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_AfiliadoOrg FOREIGN KEY (AfiliadoOrgId)
      REFERENCES afi.AfiliadoOrg (id),
    CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CategoriaAnterior FOREIGN KEY (CategoriaPuestoOrgIdAnterior)
      REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId),
    CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CategoriaNueva FOREIGN KEY (CategoriaPuestoOrgIdNuevo)
      REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId),
    CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CatalogoAnterior FOREIGN KEY (CategoriaPuestoCatalogoIdAnterior)
      REFERENCES afi.CategoriaPuestoCatalogo (CategoriaPuestoCatalogoId),
    CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CatalogoNuevo FOREIGN KEY (CategoriaPuestoCatalogoIdNuevo)
      REFERENCES afi.CategoriaPuestoCatalogo (CategoriaPuestoCatalogoId),
    CONSTRAINT CK_AfiliadoOrgCategoriaHistorico_Cambio CHECK (
      (CategoriaPuestoOrgIdAnterior IS NULL AND CategoriaPuestoOrgIdNuevo IS NOT NULL)
      OR (CategoriaPuestoOrgIdAnterior IS NOT NULL AND CategoriaPuestoOrgIdNuevo IS NULL)
      OR CategoriaPuestoOrgIdAnterior <> CategoriaPuestoOrgIdNuevo
    ),
    CONSTRAINT CK_AfiliadoOrgCategoriaHistorico_Motivo CHECK (LEN(LTRIM(RTRIM(Motivo))) > 0),
    CONSTRAINT CK_AfiliadoOrgCategoriaHistorico_Catalogos CHECK (
      (CategoriaPuestoOrgIdAnterior IS NOT NULL OR CategoriaPuestoCatalogoIdAnterior IS NULL)
      AND (CategoriaPuestoOrgIdNuevo IS NOT NULL OR CategoriaPuestoCatalogoIdNuevo IS NULL)
    )
  );
END;

ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_AfiliadoOrg;
ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CategoriaAnterior;
ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CategoriaNueva;
ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CatalogoAnterior;
ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT FK_AfiliadoOrgCategoriaHistorico_CatalogoNuevo;
ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgCategoriaHistorico_Cambio;
ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgCategoriaHistorico_Motivo;
ALTER TABLE afi.AfiliadoOrgCategoriaHistorico WITH CHECK CHECK CONSTRAINT CK_AfiliadoOrgCategoriaHistorico_Catalogos;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico') AND name = N'IX_AfiliadoOrgCategoriaHistorico_AfiliadoFecha')
  CREATE INDEX IX_AfiliadoOrgCategoriaHistorico_AfiliadoFecha
    ON afi.AfiliadoOrgCategoriaHistorico (AfiliadoOrgId, FechaEfectiva, AfiliadoOrgCategoriaHistoricoId);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico') AND name = N'IX_AfiliadoOrgCategoriaHistorico_Operacion')
  CREATE INDEX IX_AfiliadoOrgCategoriaHistorico_Operacion
    ON afi.AfiliadoOrgCategoriaHistorico (OperacionUuid);
GO

CREATE OR ALTER TRIGGER afi.TR_AfiliadoOrgCategoriaHistorico_Inmutable
ON afi.AfiliadoOrgCategoriaHistorico
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;
  THROW 52020, 'AFILIADO_ORG_CATEGORIA_HISTORICO_INMUTABLE', 1;
END;
GO

CREATE OR ALTER TRIGGER afi.TR_CategoriaPuestoOrg_CatalogoProtegido
ON afi.CategoriaPuestoOrg
AFTER UPDATE, DELETE
AS
BEGIN
  SET NOCOUNT ON;

  IF EXISTS (
    SELECT 1
    FROM deleted d
    LEFT JOIN inserted i ON i.CategoriaPuestoOrgId = d.CategoriaPuestoOrgId
    WHERE i.CategoriaPuestoOrgId IS NULL AND d.CategoriaPuestoCatalogoId IS NOT NULL
  )
    THROW 52021, 'No se puede eliminar una categoria perteneciente a un catalogo.', 1;

  IF EXISTS (
    SELECT 1
    FROM inserted i
    JOIN deleted d ON d.CategoriaPuestoOrgId = i.CategoriaPuestoOrgId
    WHERE d.CategoriaPuestoCatalogoId IS NOT NULL
      AND (i.CategoriaPuestoCatalogoId IS NULL OR i.CategoriaPuestoCatalogoId <> d.CategoriaPuestoCatalogoId)
  )
    THROW 52022, 'La asignacion de catalogo de una categoria es inmutable.', 1;

  IF EXISTS (
    SELECT 1
    FROM inserted i
    JOIN deleted d ON d.CategoriaPuestoOrgId = i.CategoriaPuestoOrgId
    WHERE d.CategoriaPuestoCatalogoId IS NOT NULL
  ) AND ISNULL(TRY_CONVERT(BIT, SESSION_CONTEXT(N'CategoriaPuestoAllowUpdate')), 0) <> 1
    THROW 52026, 'La actualizacion de una categoria versionada requiere contexto autorizado.', 1;

  IF EXISTS (
    SELECT 1
    FROM inserted i
    JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = i.CategoriaPuestoCatalogoId
    WHERE c.Activo = 0
  )
    THROW 52023, 'No se pueden modificar categorias de un catalogo inactivo.', 1;

  IF EXISTS (
    SELECT 1
    FROM inserted i
    JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = i.CategoriaPuestoCatalogoId
    WHERE ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.Org0)))), '<NULL>') <> ISNULL(c.Org0, '<NULL>')
       OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.Org1)))), '<NULL>') <> ISNULL(c.Org1, '<NULL>')
       OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.Org2)))), '<NULL>') <> ISNULL(c.Org2, '<NULL>')
       OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.Org3)))), '<NULL>') <> ISNULL(c.Org3, '<NULL>')
  )
    THROW 52024, 'La categoria no pertenece al ambito organico exacto del catalogo.', 1;
END;
GO

CREATE OR ALTER TRIGGER afi.TR_AfiliadoOrg_CategoriaVersionada
ON afi.AfiliadoOrg
AFTER INSERT, UPDATE
AS
BEGIN
  SET NOCOUNT ON;

  DECLARE @FechaEfectiva DATE = COALESCE(
    TRY_CONVERT(DATE, SESSION_CONTEXT(N'CategoriaPuestoFechaEfectiva')),
    CONVERT(DATE, SYSUTCDATETIME())
  );

  IF NOT EXISTS (
    SELECT 1
    FROM inserted i
    LEFT JOIN deleted d ON d.id = i.id
    WHERE (d.id IS NULL AND i.CategoriaPuestoOrgId IS NOT NULL)
       OR d.CategoriaPuestoOrgId <> i.CategoriaPuestoOrgId
       OR (d.CategoriaPuestoOrgId IS NULL AND i.CategoriaPuestoOrgId IS NOT NULL)
       OR (d.CategoriaPuestoOrgId IS NOT NULL AND i.CategoriaPuestoOrgId IS NULL)
  ) RETURN;

  IF EXISTS (
    SELECT 1
    FROM inserted i
    LEFT JOIN deleted d ON d.id = i.id
    LEFT JOIN afi.CategoriaPuestoOrg p ON p.CategoriaPuestoOrgId = i.CategoriaPuestoOrgId
    LEFT JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId
    WHERE (
      (d.id IS NULL AND i.CategoriaPuestoOrgId IS NOT NULL)
      OR d.CategoriaPuestoOrgId <> i.CategoriaPuestoOrgId
      OR (d.CategoriaPuestoOrgId IS NULL AND i.CategoriaPuestoOrgId IS NOT NULL)
      OR (d.CategoriaPuestoOrgId IS NOT NULL AND i.CategoriaPuestoOrgId IS NULL)
    )
      AND i.CategoriaPuestoOrgId IS NOT NULL
      AND (
        p.CategoriaPuestoOrgId IS NULL
        OR p.CategoriaPuestoCatalogoId IS NULL
        OR c.Activo <> 1
        OR p.VigenciaInicio IS NULL
        OR CONVERT(DATE, p.VigenciaInicio) > @FechaEfectiva
        OR (p.VigenciaFin IS NOT NULL AND CONVERT(DATE, p.VigenciaFin) < @FechaEfectiva)
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.claveOrganica0)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org0)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.claveOrganica1)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org1)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.claveOrganica2)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org2)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), i.claveOrganica3)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org3)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org0)))), '<NULL>') <> ISNULL(c.Org0, '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org1)))), '<NULL>') <> ISNULL(c.Org1, '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org2)))), '<NULL>') <> ISNULL(c.Org2, '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org3)))), '<NULL>') <> ISNULL(c.Org3, '<NULL>')
      )
  )
    THROW 52025, 'La categoria destino no esta activa o no coincide con el ambito organico exacto.', 1;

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

  INSERT INTO afi.AfiliadoOrgCategoriaHistorico (
    OperacionUuid, AfiliadoOrgId,
    CategoriaPuestoOrgIdAnterior, CategoriaPuestoOrgIdNuevo,
    CategoriaPuestoCatalogoIdAnterior, CategoriaPuestoCatalogoIdNuevo,
    FechaEfectiva, Motivo, CreatedBy
  )
  SELECT
    @OperacionUuid, i.id,
    d.CategoriaPuestoOrgId, i.CategoriaPuestoOrgId,
    pa.CategoriaPuestoCatalogoId, pn.CategoriaPuestoCatalogoId,
    @FechaEfectiva, @Motivo, @Actor
  FROM inserted i
  LEFT JOIN deleted d ON d.id = i.id
  LEFT JOIN afi.CategoriaPuestoOrg pa ON pa.CategoriaPuestoOrgId = d.CategoriaPuestoOrgId
  LEFT JOIN afi.CategoriaPuestoOrg pn ON pn.CategoriaPuestoOrgId = i.CategoriaPuestoOrgId
  WHERE (d.id IS NULL AND i.CategoriaPuestoOrgId IS NOT NULL)
     OR d.CategoriaPuestoOrgId <> i.CategoriaPuestoOrgId
     OR (d.CategoriaPuestoOrgId IS NULL AND i.CategoriaPuestoOrgId IS NOT NULL)
     OR (d.CategoriaPuestoOrgId IS NOT NULL AND i.CategoriaPuestoOrgId IS NULL);
END;
GO
