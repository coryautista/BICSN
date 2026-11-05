/*
  20261104_40_verify_afiliado_org_vigente.sql
  Verificacion de solo lectura de la migracion 39. No escribe en tablas de
  usuario: solo usa una tabla variable y SELECT/THROW.
*/
SET NOCOUNT ON;

DECLARE @Fallos TABLE (Prueba VARCHAR(100) NOT NULL, Detalle NVARCHAR(500) NOT NULL);

IF OBJECT_ID(N'afi.AfiliadoOrgVigente', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.AfiliadoOrgVigente no existe');
ELSE
BEGIN
  IF EXISTS (
    SELECT v.Nombre
    FROM (VALUES
      (N'AfiliadoOrgVigenteId', N'bigint', 8, NULL, NULL, 0),
      (N'AfiliadoId', N'int', 4, NULL, NULL, 1),
      (N'Interno', N'int', 4, NULL, NULL, 0),
      (N'ClaveOrganica0', N'varchar', 30, NULL, NULL, 1),
      (N'ClaveOrganica1', N'varchar', 30, NULL, NULL, 1),
      (N'ClaveOrganica2', N'varchar', 30, NULL, NULL, 1),
      (N'ClaveOrganica3', N'varchar', 30, NULL, NULL, 1),
      (N'CategoriaPuestoOrgId', N'bigint', 8, NULL, NULL, 1),
      (N'SueldoBrutoMensual', N'decimal', NULL, 18, 2, 1),
      (N'Porcentaje', N'decimal', NULL, 9, 4, 1),
      (N'Bc', N'varchar', 30, NULL, NULL, 1),
      (N'Estado', N'varchar', 10, NULL, NULL, 0),
      (N'FechaInicio', N'date', 3, NULL, NULL, 0),
      (N'FechaFin', N'date', 3, NULL, NULL, 1),
      (N'AfiliadoOrgIdOrigen', N'bigint', 8, NULL, NULL, 1),
      (N'CreatedAt', N'datetime2', 7, NULL, 3, 0),
      (N'CreatedBy', N'nvarchar', 200, NULL, NULL, 0),
      (N'UpdatedAt', N'datetime2', 7, NULL, 3, 1),
      (N'UpdatedBy', N'nvarchar', 200, NULL, NULL, 1)
    ) v(Nombre, Tipo, MaxLength, PrecisionEsperada, EscalaEsperada, Nullable)
    LEFT JOIN sys.columns c ON c.object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente') AND c.name = v.Nombre
    LEFT JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.column_id IS NULL OR t.name <> v.Tipo OR c.is_nullable <> v.Nullable
       OR (v.MaxLength IS NOT NULL AND c.max_length <> v.MaxLength)
       OR (v.PrecisionEsperada IS NOT NULL AND c.precision <> v.PrecisionEsperada)
       OR (v.EscalaEsperada IS NOT NULL AND c.scale <> v.EscalaEsperada)
  ) INSERT INTO @Fallos VALUES ('COLUMNAS_VIGENTE', N'Faltan columnas o no tienen tipo, longitud, precision, escala o nulabilidad exactos');

  IF (SELECT COUNT(*) FROM sys.foreign_keys
      WHERE parent_object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente')
        AND name IN (N'FK_AfiliadoOrgVigente_Afiliado', N'FK_AfiliadoOrgVigente_CategoriaPuestoOrg', N'FK_AfiliadoOrgVigente_AfiliadoOrgOrigen')
        AND is_disabled = 0 AND is_not_trusted = 0) <> 3
    INSERT INTO @Fallos VALUES ('FK_VIGENTE', N'Faltan FKs habilitadas y confiables de la relacion vigente');

  IF (SELECT COUNT(*) FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente')
        AND name IN (N'CK_AfiliadoOrgVigente_Estado', N'CK_AfiliadoOrgVigente_Fechas', N'CK_AfiliadoOrgVigente_EstadoFecha')
        AND is_disabled = 0 AND is_not_trusted = 0) <> 3
    INSERT INTO @Fallos VALUES ('CHECKS_VIGENTE', N'Faltan checks habilitados y confiables de la relacion vigente');

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente') AND name = N'UX_AfiliadoOrgVigente_Activa'
      AND is_unique = 1 AND has_filter = 1 AND is_disabled = 0
      AND filter_definition LIKE N'%Estado%ACTIVA%'
  ) INSERT INTO @Fallos VALUES ('INDICE', N'UX_AfiliadoOrgVigente_Activa falta o no es unico y filtrado por Estado ACTIVA');

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente') AND name = N'IX_AfiliadoOrgVigente_Afiliado'
      AND is_disabled = 0
  ) INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgVigente_Afiliado falta');

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente') AND name = N'IX_AfiliadoOrgVigente_Categoria'
      AND has_filter = 1 AND is_disabled = 0
      AND filter_definition LIKE N'%CategoriaPuestoOrgId%'
  ) INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgVigente_Categoria falta o no es filtrado');

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigente') AND name = N'IX_AfiliadoOrgVigente_OrganicaEstado'
      AND is_disabled = 0
  ) INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgVigente_OrganicaEstado falta');
END;

IF OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.AfiliadoOrgVigenteCategoriaHistorico no existe');
ELSE
BEGIN
  IF EXISTS (
    SELECT v.Nombre
    FROM (VALUES
      (N'AfiliadoOrgVigenteCategoriaHistoricoId', N'bigint', 8, NULL, NULL, 0),
      (N'OperacionUuid', N'uniqueidentifier', 16, NULL, NULL, 0),
      (N'AfiliadoOrgVigenteId', N'bigint', 8, NULL, NULL, 0),
      (N'CategoriaPuestoOrgIdAnterior', N'bigint', 8, NULL, NULL, 1),
      (N'CategoriaPuestoOrgIdNuevo', N'bigint', 8, NULL, NULL, 1),
      (N'CategoriaPuestoCatalogoIdAnterior', N'bigint', 8, NULL, NULL, 1),
      (N'CategoriaPuestoCatalogoIdNuevo', N'bigint', 8, NULL, NULL, 1),
      (N'SueldoBrutoMensualAnterior', N'decimal', NULL, 18, 2, 1),
      (N'SueldoBrutoMensualNuevo', N'decimal', NULL, 18, 2, 1),
      (N'PorcentajeAnterior', N'decimal', NULL, 9, 4, 1),
      (N'PorcentajeNuevo', N'decimal', NULL, 9, 4, 1),
      (N'BcAnterior', N'varchar', 30, NULL, NULL, 1),
      (N'BcNuevo', N'varchar', 30, NULL, NULL, 1),
      (N'FechaCaptura', N'datetime2', 7, NULL, 3, 0),
      (N'FechaEfectiva', N'date', 3, NULL, NULL, 0),
      (N'FechaEfectivaAplicada', N'datetime2', 7, NULL, 3, 1),
      (N'Estado', N'varchar', 10, NULL, NULL, 0),
      (N'MovimientoId', N'int', 4, NULL, NULL, 1),
      (N'Motivo', N'nvarchar', 1000, NULL, NULL, 0),
      (N'CreatedAt', N'datetime2', 7, NULL, 3, 0),
      (N'CreatedBy', N'nvarchar', 200, NULL, NULL, 0),
      (N'UpdatedAt', N'datetime2', 7, NULL, 3, 1),
      (N'UpdatedBy', N'nvarchar', 200, NULL, NULL, 1)
    ) v(Nombre, Tipo, MaxLength, PrecisionEsperada, EscalaEsperada, Nullable)
    LEFT JOIN sys.columns c ON c.object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico') AND c.name = v.Nombre
    LEFT JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.column_id IS NULL OR t.name <> v.Tipo OR c.is_nullable <> v.Nullable
       OR (v.MaxLength IS NOT NULL AND c.max_length <> v.MaxLength)
       OR (v.PrecisionEsperada IS NOT NULL AND c.precision <> v.PrecisionEsperada)
       OR (v.EscalaEsperada IS NOT NULL AND c.scale <> v.EscalaEsperada)
  ) INSERT INTO @Fallos VALUES ('COLUMNAS_HISTORICO', N'Faltan columnas o no tienen tipo, longitud, precision, escala o nulabilidad exactos');

  IF (SELECT COUNT(*) FROM sys.foreign_keys
      WHERE parent_object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
        AND name IN (
          N'FK_AfiliadoOrgVigenteCategoriaHistorico_Vigente',
          N'FK_AfiliadoOrgVigenteCategoriaHistorico_CategoriaAnterior',
          N'FK_AfiliadoOrgVigenteCategoriaHistorico_CategoriaNueva',
          N'FK_AfiliadoOrgVigenteCategoriaHistorico_CatalogoAnterior',
          N'FK_AfiliadoOrgVigenteCategoriaHistorico_CatalogoNuevo',
          N'FK_AfiliadoOrgVigenteCategoriaHistorico_Movimiento'
        )
        AND is_disabled = 0 AND is_not_trusted = 0) <> 6
    INSERT INTO @Fallos VALUES ('FK_HISTORICO', N'Faltan FKs habilitadas y confiables del historico');

  IF (SELECT COUNT(*) FROM sys.check_constraints
      WHERE parent_object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
        AND name IN (
          N'CK_AfiliadoOrgVigenteCategoriaHistorico_Estado',
          N'CK_AfiliadoOrgVigenteCategoriaHistorico_Cambio',
          N'CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia',
          N'CK_AfiliadoOrgVigenteCategoriaHistorico_Motivo',
          N'CK_AfiliadoOrgVigenteCategoriaHistorico_Catalogos'
        )
        AND is_disabled = 0 AND is_not_trusted = 0) <> 5
    INSERT INTO @Fallos VALUES ('CHECKS_HISTORICO', N'Faltan checks habilitados y confiables del historico');

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
      AND name = N'IX_AfiliadoOrgVigenteCategoriaHistorico_VigenteFecha'
      AND is_disabled = 0
  ) INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgVigenteCategoriaHistorico_VigenteFecha falta');

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
      AND name = N'IX_AfiliadoOrgVigenteCategoriaHistorico_Movimiento'
      AND has_filter = 1 AND is_disabled = 0
      AND filter_definition LIKE N'%MovimientoId%'
  ) INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgVigenteCategoriaHistorico_Movimiento falta o no es filtrado');

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
      AND name = N'IX_AfiliadoOrgVigenteCategoriaHistorico_Pendiente'
      AND has_filter = 1 AND is_disabled = 0
      AND filter_definition LIKE N'%Estado%PENDIENTE%'
  ) INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgVigenteCategoriaHistorico_Pendiente falta o no es filtrado');
END;

IF NOT EXISTS (
  SELECT 1 FROM sys.triggers
  WHERE object_id = OBJECT_ID(N'afi.TR_AfiliadoOrgVigente_CategoriaVersionada')
    AND parent_id = OBJECT_ID(N'afi.AfiliadoOrgVigente')
    AND is_disabled = 0
) INSERT INTO @Fallos VALUES ('TRIGGER', N'TR_AfiliadoOrgVigente_CategoriaVersionada falta o esta deshabilitado');

IF OBJECT_DEFINITION(OBJECT_ID(N'afi.TR_AfiliadoOrgVigente_CategoriaVersionada')) NOT LIKE N'%CategoriaPuestoVigenteSkipHistorico%'
  INSERT INTO @Fallos VALUES ('TRIGGER', N'El trigger de la relacion vigente no respeta el contexto de supresion de historico');

IF NOT EXISTS (
  SELECT 1 FROM sys.triggers
  WHERE object_id = OBJECT_ID(N'afi.TR_AfiliadoOrgVigenteCategoriaHistorico_Inmutable')
    AND parent_id = OBJECT_ID(N'afi.AfiliadoOrgVigenteCategoriaHistorico')
    AND is_disabled = 0
) INSERT INTO @Fallos VALUES ('TRIGGER', N'TR_AfiliadoOrgVigenteCategoriaHistorico_Inmutable falta o esta deshabilitado');

IF OBJECT_DEFINITION(OBJECT_ID(N'afi.TR_AfiliadoOrgVigenteCategoriaHistorico_Inmutable')) NOT LIKE N'%CategoriaPuestoHistAllowApply%'
  INSERT INTO @Fallos VALUES ('TRIGGER', N'El trigger inmutable no exige el contexto de aplicacion autorizado');

IF OBJECT_DEFINITION(OBJECT_ID(N'afi.TR_AfiliadoOrgVigenteCategoriaHistorico_Inmutable')) NOT LIKE N'%DELETE%'
  INSERT INTO @Fallos VALUES ('TRIGGER', N'El trigger inmutable no cubre DELETE');

SELECT Prueba, Detalle FROM @Fallos ORDER BY Prueba, Detalle;

SELECT CASE WHEN EXISTS (SELECT 1 FROM @Fallos)
  THEN 'AFILIADO_ORG_VIGENTE_VERIFICACION_FALLO'
  ELSE 'AFILIADO_ORG_VIGENTE_VERIFICACION_OK'
END AS Resultado;
GO
