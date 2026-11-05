/*
  Verificacion de solo lectura de la migracion 43.
*/

IF OBJECT_ID('afi.AfiliadoOrgVigenteCategoriaHistorico') IS NULL
  THROW 52201, 'Falta la tabla afi.AfiliadoOrgVigenteCategoriaHistorico.', 1;

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'CK_AfiliadoOrgVigenteCategoriaHistorico_Estado'
    AND parent_object_id = OBJECT_ID('afi.AfiliadoOrgVigenteCategoriaHistorico')
    AND definition LIKE '%AUTORIZADO%'
)
  THROW 52202, 'El check de Estado no incluye AUTORIZADO.', 1;

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia'
    AND parent_object_id = OBJECT_ID('afi.AfiliadoOrgVigenteCategoriaHistorico')
    AND definition LIKE '%AUTORIZADO%'
)
  THROW 52203, 'El check de coherencia de estado no incluye AUTORIZADO.', 1;

IF NOT EXISTS (
  SELECT 1 FROM sys.triggers
  WHERE name = 'TR_AfiliadoOrgVigenteCategoriaHistorico_Inmutable'
)
  THROW 52204, 'Falta el trigger de inmutabilidad del historico.', 1;

SELECT
  'AUTORIZACION_CATEGORIA_VIGENTE_OK' AS resultado,
  (SELECT COUNT(*) FROM afi.AfiliadoOrgVigenteCategoriaHistorico WHERE Estado = 'PENDIENTE') AS pendientes,
  (SELECT COUNT(*) FROM afi.AfiliadoOrgVigenteCategoriaHistorico WHERE Estado = 'EFECTIVA') AS efectivas;
GO
