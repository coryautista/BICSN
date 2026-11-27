SET NOCOUNT ON; SET XACT_ABORT ON; SET QUOTED_IDENTIFIER ON;
IF DB_NAME() <> 'SII-ISSSSPEA-PROD' THROW 58000, 'Solo Produccion', 1;

IF (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo WHERE CategoriaPuestoCatalogoId = 10005) > 0
  THROW 58001, 'Ya existe el catalogo 10005 en Produccion', 1;
IF (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org1='A2') > 0
  THROW 58002, 'Ya existen categorias A2 en Produccion', 1;
IF (SELECT COUNT(*) FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoOrg] WHERE Org1='A2') <> 25
  THROW 58003, 'Calidad no tiene 25 categorias A2', 1;
IF (SELECT COUNT(*) FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoCatalogo] WHERE CreatedBy='IAPEMI_CALIDAD_MIGRATION') <> 1
  THROW 58004, 'No se encontro el catalogo IAPEMI en Calidad', 1;

BEGIN TRAN;
SET IDENTITY_INSERT afi.CategoriaPuestoCatalogo ON;
INSERT INTO afi.CategoriaPuestoCatalogo (
  CategoriaPuestoCatalogoId, Org0, Org1, Org2, Org3, AnioVigencia, NumeroVersion,
  VigenciaInicio, VigenciaFin, Activo, CategoriaPuestoCatalogoOrigenId,
  FuenteHash, TabuladorHash, AsignacionesHash, FuenteVigenciaVisible, FuenteFechaCorte,
  CreatedAt, CreatedBy
)
SELECT 10005, Org0, Org1, Org2, Org3, AnioVigencia, NumeroVersion,
       VigenciaInicio, VigenciaFin, Activo, CategoriaPuestoCatalogoOrigenId,
       FuenteHash, TabuladorHash, AsignacionesHash, FuenteVigenciaVisible, FuenteFechaCorte,
       CreatedAt, CreatedBy
FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoCatalogo]
WHERE CreatedBy='IAPEMI_CALIDAD_MIGRATION';
SET IDENTITY_INSERT afi.CategoriaPuestoCatalogo OFF;

SET IDENTITY_INSERT afi.CategoriaPuestoOrg ON;
INSERT INTO afi.CategoriaPuestoOrg (
  CategoriaPuestoOrgId, Nivel, Org0, Org1, Org2, Org3, Categoria, NombreCategoria,
  IngresoBrutoMensual, VigenciaInicio, VigenciaFin, BaseConfianza, Porcentaje,
  Sindicalizado, DiasAguinaldo, DiasAguinaldoSindicalizado, CategoriaPuestoCatalogoId
)
SELECT c.CategoriaPuestoOrgId, c.Nivel, c.Org0, c.Org1, c.Org2, c.Org3, c.Categoria, c.NombreCategoria,
       c.IngresoBrutoMensual, c.VigenciaInicio, c.VigenciaFin, c.BaseConfianza, c.Porcentaje,
       c.Sindicalizado, c.DiasAguinaldo, c.DiasAguinaldoSindicalizado,
       CASE WHEN c.CategoriaPuestoCatalogoId IS NULL THEN NULL ELSE 10005 END
FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoOrg] c
WHERE c.Org1='A2';
SET IDENTITY_INSERT afi.CategoriaPuestoOrg OFF;

IF (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org1='A2') <> 25 THROW 58005, 'Categorias A2 no insertadas', 1;

IF EXISTS (
  SELECT Categoria, NombreCategoria, IngresoBrutoMensual, Porcentaje, BaseConfianza
  FROM afi.CategoriaPuestoOrg WHERE Org1='A2'
  EXCEPT
  SELECT Categoria, NombreCategoria, IngresoBrutoMensual, Porcentaje, BaseConfianza
  FROM [SII-ISSSSPEA].[afi].[CategoriaPuestoOrg] WHERE Org1='A2'
) THROW 58006, 'Diferencia de categorias A2 contra Calidad', 1;

SELECT (SELECT COUNT(*) FROM afi.CategoriaPuestoCatalogo) catalogos,
       (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg) categorias,
       (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org1='A2') iapemi,
       (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org1='A2' AND CategoriaPuestoCatalogoId=10005) iapemiConCatalogo,
       (SELECT COUNT(*) FROM afi.CategoriaPuestoOrg WHERE Org1='A2' AND CategoriaPuestoCatalogoId IS NULL) iapemiLegacy;
$(Cierre) TRAN;
SELECT '$(Cierre)' Resultado;