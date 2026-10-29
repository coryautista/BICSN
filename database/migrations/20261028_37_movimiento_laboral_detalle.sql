/* 20261028_37_movimiento_laboral_detalle.sql
 * Modelo de identidad/movimientos laborales (Fases 1-4 del plan).
 * Idempotente. Ver plan: docs/afiliado/PLAN_IDENTIDAD_AFILIADO_MOVIMIENTOS_LABORALES.md
 */
IF COL_LENGTH(N'afi.Movimiento', N'AfiliadoOrgId') IS NULL
  ALTER TABLE afi.Movimiento ADD AfiliadoOrgId BIGINT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.Movimiento') AND name = N'FK_Movimiento_AfiliadoOrg')
  ALTER TABLE afi.Movimiento WITH CHECK
    ADD CONSTRAINT FK_Movimiento_AfiliadoOrg FOREIGN KEY (AfiliadoOrgId)
    REFERENCES afi.AfiliadoOrg (id);

ALTER TABLE afi.Movimiento WITH CHECK CHECK CONSTRAINT FK_Movimiento_AfiliadoOrg;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.Movimiento') AND name = N'IX_Movimiento_AfiliadoOrg')
  CREATE INDEX IX_Movimiento_AfiliadoOrg
    ON afi.Movimiento (AfiliadoOrgId)
    WHERE AfiliadoOrgId IS NOT NULL;
GO

IF OBJECT_ID(N'afi.MovimientoLaboralDetalle', N'U') IS NULL
BEGIN
  CREATE TABLE afi.MovimientoLaboralDetalle (
    MovimientoLaboralDetalleId BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_MovimientoLaboralDetalle PRIMARY KEY,
    MovimientoId INT NOT NULL,
    AfiliadoId INT NOT NULL,
    AfiliadoOrgId BIGINT NOT NULL,
    TipoMovimientoId INT NOT NULL,
    SubtipoCambio VARCHAR(20) NULL,
    ClaveOrganica0 VARCHAR(30) NOT NULL,
    ClaveOrganica1 VARCHAR(30) NULL,
    ClaveOrganica2 VARCHAR(30) NULL,
    ClaveOrganica3 VARCHAR(30) NULL,
    InternoSnapshot INT NULL,
    CategoriaPuestoOrgIdAnterior BIGINT NULL,
    CategoriaPuestoOrgIdNuevo BIGINT NULL,
    SueldoAnterior DECIMAL(38,15) NULL,
    SueldoNuevo DECIMAL(38,15) NULL,
    OtrasPrestaciones DECIMAL(38,15) NULL,
    Quinquenios DECIMAL(38,15) NULL,
    PorcentajeAnterior DECIMAL(18,15) NULL,
    PorcentajeNuevo DECIMAL(18,15) NULL,
    BcAnterior VARCHAR(30) NULL,
    BcNuevo VARCHAR(30) NULL,
    FechaEfectiva DATE NOT NULL,
    CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_MovimientoLaboralDetalle_CreatedAt DEFAULT (SYSUTCDATETIME()),
    CONSTRAINT FK_MovimientoLaboralDetalle_Movimiento FOREIGN KEY (MovimientoId)
      REFERENCES afi.Movimiento (id),
    CONSTRAINT FK_MovimientoLaboralDetalle_Afiliado FOREIGN KEY (AfiliadoId)
      REFERENCES afi.Afiliado (id),
    CONSTRAINT FK_MovimientoLaboralDetalle_AfiliadoOrg FOREIGN KEY (AfiliadoOrgId)
      REFERENCES afi.AfiliadoOrg (id),
    CONSTRAINT FK_MLD_CategoriaAnterior FOREIGN KEY (CategoriaPuestoOrgIdAnterior)
      REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId),
    CONSTRAINT FK_MLD_CategoriaNueva FOREIGN KEY (CategoriaPuestoOrgIdNuevo)
      REFERENCES afi.CategoriaPuestoOrg (CategoriaPuestoOrgId),
    CONSTRAINT CK_MLD_SubtipoCambio CHECK (
      SubtipoCambio IS NULL OR SubtipoCambio IN ('CATEGORIA', 'SUELDO', 'CATEGORIA_SUELDO')
    ),
    CONSTRAINT CK_MLD_CambioReal CHECK (
      SubtipoCambio IS NULL
      OR (SubtipoCambio IN ('CATEGORIA', 'CATEGORIA_SUELDO')
          AND ((CategoriaPuestoOrgIdAnterior IS NULL AND CategoriaPuestoOrgIdNuevo IS NOT NULL)
            OR (CategoriaPuestoOrgIdAnterior IS NOT NULL AND CategoriaPuestoOrgIdNuevo IS NULL)
            OR CategoriaPuestoOrgIdAnterior <> CategoriaPuestoOrgIdNuevo))
      OR (SubtipoCambio IN ('SUELDO', 'CATEGORIA_SUELDO')
          AND ((SueldoAnterior IS NULL AND SueldoNuevo IS NOT NULL)
            OR (SueldoAnterior IS NOT NULL AND SueldoNuevo IS NULL)
            OR SueldoAnterior <> SueldoNuevo))
    )
  );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'UX_MLD_Movimiento')
  CREATE UNIQUE INDEX UX_MLD_Movimiento
    ON afi.MovimientoLaboralDetalle (MovimientoId);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'IX_MLD_AfiliadoOrgFecha')
  CREATE INDEX IX_MLD_AfiliadoOrgFecha
    ON afi.MovimientoLaboralDetalle (AfiliadoOrgId, FechaEfectiva, MovimientoLaboralDetalleId);
GO

IF NOT EXISTS (SELECT 1 FROM sys.triggers WHERE object_id = OBJECT_ID(N'afi.TR_MovimientoLaboralDetalle_Inmutable'))
BEGIN
  EXEC(N'CREATE TRIGGER afi.TR_MovimientoLaboralDetalle_Inmutable
  ON afi.MovimientoLaboralDetalle
  AFTER UPDATE, DELETE
  AS
  BEGIN
    SET NOCOUNT ON;
    THROW 52030, ''MOVIMIENTO_LABORAL_DETALLE_INMUTABLE'', 1;
  END;');
END;
GO
