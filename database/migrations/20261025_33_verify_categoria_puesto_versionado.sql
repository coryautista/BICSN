SET NOCOUNT ON;

DECLARE @Fallos TABLE (Prueba VARCHAR(100) NOT NULL, Detalle NVARCHAR(500) NOT NULL);

IF OBJECT_ID(N'afi.CategoriaPuestoCatalogo', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.CategoriaPuestoCatalogo no existe');
ELSE
BEGIN
  IF EXISTS (
    SELECT v.Nombre
    FROM (VALUES
      (N'Org0', N'varchar', 2, NULL, NULL), (N'Org1', N'varchar', 2, NULL, NULL),
      (N'Org2', N'varchar', 2, NULL, NULL), (N'Org3', N'varchar', 2, NULL, NULL),
      (N'AnioVigencia', N'smallint', 2, 5, 0), (N'NumeroVersion', N'smallint', 2, 5, 0),
      (N'LetraVersion', N'char', 1, NULL, NULL), (N'VigenciaInicio', N'date', 3, NULL, NULL),
      (N'VigenciaFin', N'date', 3, NULL, NULL),
      (N'Activo', N'bit', 1, 1, 0), (N'CategoriaPuestoCatalogoOrigenId', N'bigint', 8, 19, 0),
      (N'FuenteHash', N'char', 64, NULL, NULL), (N'TabuladorHash', N'char', 64, NULL, NULL),
      (N'AsignacionesHash', N'char', 64, NULL, NULL), (N'FuenteVigenciaVisible', N'date', 3, NULL, NULL),
      (N'FuenteFechaCorte', N'date', 3, NULL, NULL), (N'CreatedAt', N'datetime2', 7, NULL, 3),
      (N'CreatedBy', N'nvarchar', 200, NULL, NULL)
    ) v(Nombre, Tipo, MaxLength, PrecisionEsperada, EscalaEsperada)
    LEFT JOIN sys.columns c ON c.object_id = OBJECT_ID(N'afi.CategoriaPuestoCatalogo') AND c.name = v.Nombre
    LEFT JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.column_id IS NULL OR t.name <> v.Tipo OR c.max_length <> v.MaxLength
       OR (v.PrecisionEsperada IS NOT NULL AND c.precision <> v.PrecisionEsperada)
       OR (v.EscalaEsperada IS NOT NULL AND c.scale <> v.EscalaEsperada)
  ) INSERT INTO @Fallos VALUES ('COLUMNAS_CATALOGO', N'Faltan columnas o no tienen el tipo, longitud, precision o escala exactos');

  IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.CategoriaPuestoCatalogo') AND name = N'FK_CategoriaPuestoCatalogo_Origen' AND is_disabled = 0 AND is_not_trusted = 0)
    INSERT INTO @Fallos VALUES ('FK_CATALOGO', N'FK_CategoriaPuestoCatalogo_Origen falta, esta deshabilitada o no es confiable');

  IF (SELECT COUNT(*) FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'afi.CategoriaPuestoCatalogo') AND name IN (
    N'CK_CategoriaPuestoCatalogo_Anio', N'CK_CategoriaPuestoCatalogo_Version', N'CK_CategoriaPuestoCatalogo_Origen',
    N'CK_CategoriaPuestoCatalogo_Vigencia', N'CK_CategoriaPuestoCatalogo_Estado',
    N'CK_CategoriaPuestoCatalogo_Orgs', N'CK_CategoriaPuestoCatalogo_Hashes'
  ) AND is_disabled = 0 AND is_not_trusted = 0) <> 7
    INSERT INTO @Fallos VALUES ('CHECKS_CATALOGO', N'Faltan checks habilitados y confiables del catalogo');
END;

IF OBJECT_ID(N'afi.CategoriaPuestoOrg', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.CategoriaPuestoOrg no existe');
ELSE
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND c.name = N'IngresoBrutoMensual'
      AND t.name = N'decimal' AND c.precision = 38 AND c.scale = 15
  ) INSERT INTO @Fallos VALUES ('PRECISION', N'IngresoBrutoMensual no es DECIMAL(38,15)');

  IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND c.name = N'Porcentaje'
      AND t.name = N'decimal' AND c.precision = 18 AND c.scale = 15
  ) INSERT INTO @Fallos VALUES ('PRECISION', N'Porcentaje no es DECIMAL(18,15)');

  IF NOT EXISTS (
    SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND c.name = N'CategoriaPuestoCatalogoId'
      AND t.name = N'bigint' AND c.is_nullable = 1
  ) INSERT INTO @Fallos VALUES ('COLUMNA', N'CategoriaPuestoOrg.CategoriaPuestoCatalogoId no es BIGINT NULL');

  IF NOT EXISTS (
    SELECT 1 FROM sys.computed_columns
    WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND name = N'CategoriaNormalizada' AND is_persisted = 1
      AND definition LIKE N'%upper%ltrim%rtrim%Categoria%'
  ) INSERT INTO @Fallos VALUES ('COMPUTADA', N'CategoriaNormalizada no existe, no es persistida o no normaliza Categoria');
END;

IF OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.AfiliadoOrg no existe');
ELSE IF NOT EXISTS (
  SELECT 1 FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
  WHERE c.object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND c.name = N'CategoriaPuestoOrgId'
    AND t.name = N'bigint' AND c.is_nullable = 1
) INSERT INTO @Fallos VALUES ('COLUMNA', N'AfiliadoOrg.CategoriaPuestoOrgId no es BIGINT NULL');

IF OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.AfiliadoOrgCategoriaHistorico no existe');
ELSE
BEGIN
  IF EXISTS (
    SELECT v.Nombre
    FROM (VALUES
      (N'OperacionUuid', N'uniqueidentifier', 16, NULL, NULL), (N'AfiliadoOrgId', N'bigint', 8, 19, 0),
      (N'CategoriaPuestoOrgIdAnterior', N'bigint', 8, 19, 0), (N'CategoriaPuestoOrgIdNuevo', N'bigint', 8, 19, 0),
      (N'CategoriaPuestoCatalogoIdAnterior', N'bigint', 8, 19, 0), (N'CategoriaPuestoCatalogoIdNuevo', N'bigint', 8, 19, 0),
      (N'FechaEfectiva', N'date', 3, NULL, NULL), (N'Motivo', N'nvarchar', 1000, NULL, NULL),
      (N'CreatedAt', N'datetime2', 7, NULL, 3), (N'CreatedBy', N'nvarchar', 200, NULL, NULL)
    ) v(Nombre, Tipo, MaxLength, PrecisionEsperada, EscalaEsperada)
    LEFT JOIN sys.columns c ON c.object_id = OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico') AND c.name = v.Nombre
    LEFT JOIN sys.types t ON t.user_type_id = c.user_type_id
    WHERE c.column_id IS NULL OR t.name <> v.Tipo OR c.max_length <> v.MaxLength
       OR (v.PrecisionEsperada IS NOT NULL AND c.precision <> v.PrecisionEsperada)
       OR (v.EscalaEsperada IS NOT NULL AND c.scale <> v.EscalaEsperada)
  ) INSERT INTO @Fallos VALUES ('COLUMNAS_HISTORICO', N'Faltan columnas o no tienen el tipo, longitud, precision o escala exactos');

  IF (SELECT COUNT(*) FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico')
      AND name IN (N'FK_AfiliadoOrgCategoriaHistorico_AfiliadoOrg', N'FK_AfiliadoOrgCategoriaHistorico_CategoriaAnterior',
        N'FK_AfiliadoOrgCategoriaHistorico_CategoriaNueva', N'FK_AfiliadoOrgCategoriaHistorico_CatalogoAnterior',
        N'FK_AfiliadoOrgCategoriaHistorico_CatalogoNuevo') AND is_disabled = 0 AND is_not_trusted = 0) <> 5
    INSERT INTO @Fallos VALUES ('FK_HISTORICO', N'Faltan FKs habilitadas y confiables del historico');

  IF (SELECT COUNT(*) FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico')
      AND name IN (N'CK_AfiliadoOrgCategoriaHistorico_Cambio', N'CK_AfiliadoOrgCategoriaHistorico_Motivo', N'CK_AfiliadoOrgCategoriaHistorico_Catalogos')
      AND is_disabled = 0 AND is_not_trusted = 0) <> 3
    INSERT INTO @Fallos VALUES ('CHECKS_HISTORICO', N'Faltan checks habilitados y confiables del historico');
END;

IF (SELECT COUNT(*) FROM sys.foreign_keys WHERE name IN (N'FK_CategoriaPuestoOrg_Catalogo', N'FK_AfiliadoOrg_CategoriaPuestoOrg')
    AND is_disabled = 0 AND is_not_trusted = 0) <> 2
  INSERT INTO @Fallos VALUES ('FK_ENLACES', N'Faltan FKs habilitadas y confiables en CategoriaPuestoOrg o AfiliadoOrg');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoCatalogo') AND name = N'UX_CategoriaPuestoCatalogo_Version' AND is_unique = 1 AND has_filter = 0 AND is_disabled = 0)
  INSERT INTO @Fallos VALUES ('INDICE', N'UX_CategoriaPuestoCatalogo_Version falta o no es unico');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoCatalogo') AND name = N'UX_CategoriaPuestoCatalogo_Activo' AND is_unique = 1 AND has_filter = 1 AND filter_definition LIKE N'%Activo%=%(1)%' AND is_disabled = 0)
  INSERT INTO @Fallos VALUES ('INDICE', N'UX_CategoriaPuestoCatalogo_Activo falta o no es unico y filtrado');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.CategoriaPuestoOrg') AND name = N'UX_CategoriaPuestoOrg_CatalogoCategoria' AND is_unique = 1 AND has_filter = 1 AND is_disabled = 0)
  INSERT INTO @Fallos VALUES ('INDICE', N'UX_CategoriaPuestoOrg_CatalogoCategoria falta o no es unico y filtrado');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrg') AND name = N'IX_AfiliadoOrg_CategoriaPuestoOrg' AND has_filter = 1 AND is_disabled = 0)
  INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrg_CategoriaPuestoOrg falta o no es filtrado');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico') AND name = N'IX_AfiliadoOrgCategoriaHistorico_AfiliadoFecha' AND is_disabled = 0)
  INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgCategoriaHistorico_AfiliadoFecha falta');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico') AND name = N'IX_AfiliadoOrgCategoriaHistorico_Operacion' AND is_disabled = 0)
  INSERT INTO @Fallos VALUES ('INDICE', N'IX_AfiliadoOrgCategoriaHistorico_Operacion falta');

IF (SELECT COUNT(*) FROM sys.triggers WHERE name IN (
    N'TR_AfiliadoOrgCategoriaHistorico_Inmutable', N'TR_CategoriaPuestoOrg_CatalogoProtegido', N'TR_AfiliadoOrg_CategoriaVersionada'
  ) AND is_disabled = 0) <> 3
  INSERT INTO @Fallos VALUES ('TRIGGERS', N'Faltan triggers requeridos o alguno esta deshabilitado');

IF OBJECT_DEFINITION(OBJECT_ID(N'afi.TR_CategoriaPuestoOrg_CatalogoProtegido')) NOT LIKE N'%CategoriaPuestoAllowUpdate%'
  INSERT INTO @Fallos VALUES ('TRIGGER_PROTECCION', N'El trigger de categorias no exige contexto autorizado para actualizar filas versionadas');

IF OBJECT_ID(N'afi.CategoriaPuestoCatalogo', N'U') IS NOT NULL
   AND OBJECT_ID(N'afi.CategoriaPuestoOrg', N'U') IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM afi.CategoriaPuestoOrg p
     LEFT JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId
     WHERE p.CategoriaPuestoCatalogoId IS NOT NULL AND c.CategoriaPuestoCatalogoId IS NULL
   ) INSERT INTO @Fallos VALUES ('HUERFANOS', N'Hay categorias con catalogo inexistente');

IF OBJECT_ID(N'afi.CategoriaPuestoOrg', N'U') IS NOT NULL
   AND OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM afi.AfiliadoOrg a
     LEFT JOIN afi.CategoriaPuestoOrg p ON p.CategoriaPuestoOrgId = a.CategoriaPuestoOrgId
     WHERE a.CategoriaPuestoOrgId IS NOT NULL AND p.CategoriaPuestoOrgId IS NULL
   ) INSERT INTO @Fallos VALUES ('HUERFANOS', N'Hay afiliados con categoria inexistente');

IF OBJECT_ID(N'afi.CategoriaPuestoCatalogo', N'U') IS NOT NULL
   AND OBJECT_ID(N'afi.CategoriaPuestoOrg', N'U') IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM afi.CategoriaPuestoOrg p
     JOIN afi.CategoriaPuestoCatalogo c ON c.CategoriaPuestoCatalogoId = p.CategoriaPuestoCatalogoId
     WHERE ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org0)))), '<NULL>') <> ISNULL(c.Org0, '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org1)))), '<NULL>') <> ISNULL(c.Org1, '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org2)))), '<NULL>') <> ISNULL(c.Org2, '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org3)))), '<NULL>') <> ISNULL(c.Org3, '<NULL>')
   ) INSERT INTO @Fallos VALUES ('AMBITO', N'Hay categorias fuera del ambito organico exacto de su catalogo');

IF OBJECT_ID(N'afi.CategoriaPuestoOrg', N'U') IS NOT NULL
   AND OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM afi.AfiliadoOrg a
     JOIN afi.CategoriaPuestoOrg p ON p.CategoriaPuestoOrgId = a.CategoriaPuestoOrgId
     WHERE ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), a.claveOrganica0)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org0)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), a.claveOrganica1)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org1)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), a.claveOrganica2)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org2)))), '<NULL>')
        OR ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), a.claveOrganica3)))), '<NULL>') <> ISNULL(UPPER(LTRIM(RTRIM(CONVERT(VARCHAR(30), p.Org3)))), '<NULL>')
   ) INSERT INTO @Fallos VALUES ('AMBITO', N'Hay afiliados fuera del ambito organico exacto de su categoria');

IF OBJECT_ID(N'afi.AfiliadoOrgCategoriaHistorico', N'U') IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM afi.AfiliadoOrgCategoriaHistorico h
     LEFT JOIN afi.AfiliadoOrg a ON a.id = h.AfiliadoOrgId
     LEFT JOIN afi.CategoriaPuestoOrg pa ON pa.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdAnterior
     LEFT JOIN afi.CategoriaPuestoOrg pn ON pn.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo
     LEFT JOIN afi.CategoriaPuestoCatalogo ca ON ca.CategoriaPuestoCatalogoId = h.CategoriaPuestoCatalogoIdAnterior
     LEFT JOIN afi.CategoriaPuestoCatalogo cn ON cn.CategoriaPuestoCatalogoId = h.CategoriaPuestoCatalogoIdNuevo
     WHERE a.id IS NULL
        OR (h.CategoriaPuestoOrgIdAnterior IS NOT NULL AND pa.CategoriaPuestoOrgId IS NULL)
        OR (h.CategoriaPuestoOrgIdNuevo IS NOT NULL AND pn.CategoriaPuestoOrgId IS NULL)
        OR (h.CategoriaPuestoCatalogoIdAnterior IS NOT NULL AND ca.CategoriaPuestoCatalogoId IS NULL)
        OR (h.CategoriaPuestoCatalogoIdNuevo IS NOT NULL AND cn.CategoriaPuestoCatalogoId IS NULL)
        OR ISNULL(h.CategoriaPuestoCatalogoIdAnterior, -1) <> ISNULL(pa.CategoriaPuestoCatalogoId, -1)
        OR ISNULL(h.CategoriaPuestoCatalogoIdNuevo, -1) <> ISNULL(pn.CategoriaPuestoCatalogoId, -1)
   ) INSERT INTO @Fallos VALUES ('HISTORICO', N'Hay referencias huerfanas o catalogos inconsistentes en el historico');

SELECT Prueba, Detalle FROM @Fallos ORDER BY Prueba, Detalle;

SELECT CASE WHEN EXISTS (SELECT 1 FROM @Fallos)
  THEN 'CATEGORIA_PUESTO_VERSIONADO_VERIFICACION_FALLO'
  ELSE 'CATEGORIA_PUESTO_VERSIONADO_VERIFICACION_OK'
END AS Resultado;
GO
