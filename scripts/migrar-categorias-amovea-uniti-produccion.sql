SET NOCOUNT ON; SET XACT_ABORT ON; SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> 'SII-ISSSSPEA-PROD' THROW 57000, 'Solo Produccion', 1;

IF (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo WHERE CategoriaPuestoCatalogoId IN (10002,10003)) > 0
  THROW 57001, 'Ya existen catalogo(s) 10002/10003 en Produccion', 1;
IF (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoOrgId BETWEEN 50114 AND 50142) > 0
  THROW 57002, 'Ya existen categorias 50114-50142 en Produccion', 1;
IF (SELECT COUNT(*) FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoCatalogo] WHERE CategoriaPuestoCatalogoId IN (10002,10003)) <> 2
  THROW 57003, 'No se encontraron los catalogos en Calidad', 1;
IF (SELECT COUNT(*) FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoOrg] WHERE CategoriaPuestoOrgId BETWEEN 50114 AND 50142) <> 29
  THROW 57004, 'No se encontraron las 29 categorias en Calidad', 1;

BEGIN TRAN;
IF OBJECT_ID('afi.BAK_MIGRA_BU_Catalogo_20261127') IS NULL
  SELECT * INTO afi.BAK_MIGRA_BU_Catalogo_20261127 FROM afi.CategoriaPuestoCatalogo;
IF OBJECT_ID('afi.BAK_MIGRA_BU_CategoriaOrg_20261127') IS NULL
  SELECT * INTO afi.BAK_MIGRA_BU_CategoriaOrg_20261127 FROM afi.CategoriaPuestoOrg;

SET IDENTITY_INSERT afi.CategoriaPuestoCatalogo ON;
INSERT INTO afi.CategoriaPuestoCatalogo (
  CategoriaPuestoCatalogoId, Org0, Org1, Org2, Org3, AnioVigencia, NumeroVersion,
  VigenciaInicio, VigenciaFin, Activo, CategoriaPuestoCatalogoOrigenId,
  FuenteHash, TabuladorHash, AsignacionesHash, FuenteVigenciaVisible, FuenteFechaCorte,
  CreatedAt, CreatedBy
)
SELECT CategoriaPuestoCatalogoId, Org0, Org1, Org2, Org3, AnioVigencia, NumeroVersion,
       VigenciaInicio, VigenciaFin, Activo, CategoriaPuestoCatalogoOrigenId,
       FuenteHash, TabuladorHash, AsignacionesHash, FuenteVigenciaVisible, FuenteFechaCorte,
       CreatedAt, CreatedBy
FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoCatalogo]
WHERE CategoriaPuestoCatalogoId IN (10002,10003);
SET IDENTITY_INSERT afi.CategoriaPuestoCatalogo OFF;

SET IDENTITY_INSERT afi.CategoriaPuestoOrg ON;
INSERT INTO afi.CategoriaPuestoOrg (
  CategoriaPuestoOrgId, Nivel, Org0, Org1, Org2, Org3, Categoria, NombreCategoria,
  IngresoBrutoMensual, VigenciaInicio, VigenciaFin, BaseConfianza, Porcentaje,
  Sindicalizado, DiasAguinaldo, DiasAguinaldoSindicalizado, CategoriaPuestoCatalogoId
)
SELECT CategoriaPuestoOrgId, Nivel, Org0, Org1, Org2, Org3, Categoria, NombreCategoria,
       IngresoBrutoMensual, VigenciaInicio, VigenciaFin, BaseConfianza, Porcentaje,
       Sindicalizado, DiasAguinaldo, DiasAguinaldoSindicalizado, CategoriaPuestoCatalogoId
FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoOrg]
WHERE CategoriaPuestoOrgId BETWEEN 50114 AND 50142;
SET IDENTITY_INSERT afi.CategoriaPuestoOrg OFF;

IF (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo WHERE CategoriaPuestoCatalogoId IN (10002,10003)) <> 2
  THROW 57005, 'Catalogos no insertados', 1;
IF (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoOrgId BETWEEN 50114 AND 50142) <> 29
  THROW 57006, 'Categorias no insertadas', 1;

-- Comparacion fila a fila contra Calidad
IF EXISTS (
  SELECT Org1, Categoria, NombreCategoria, IngresoBrutoMensual, Porcentaje, BaseConfianza, CategoriaPuestoCatalogoId
  FROM afi.CategoriaPuestoOrg WHERE CategoriaPuestoOrgId BETWEEN 50114 AND 50142
  EXCEPT
  SELECT Org1, Categoria, NombreCategoria, IngresoBrutoMensual, Porcentaje, BaseConfianza, CategoriaPuestoCatalogoId
  FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoOrg] WHERE CategoriaPuestoOrgId BETWEEN 50114 AND 50142
) THROW 57007, 'Diferencia de categorias contra Calidad', 1;

SELECT (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo) catalogosProd,
       (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg) categoriasProd,
       (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org1='B1') uniti,
       (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org1='B2') amovea;
$(Cierre) TRAN;
SELECT '$(Cierre)' Resultado;