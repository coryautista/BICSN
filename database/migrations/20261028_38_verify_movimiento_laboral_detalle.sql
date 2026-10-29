/* 20261028_38_verify_movimiento_laboral_detalle.sql
 * Verificacion post-apply de la migracion 37. Devuelve filas de fallos;
 * si no hay fallos devuelve una unica fila MOVIMIENTO_LABORAL_VERIFY_OK.
 */
DECLARE @Fallos TABLE (Fallo NVARCHAR(200));

IF COL_LENGTH(N'afi.Movimiento', N'AfiliadoOrgId') IS NULL
  INSERT @Fallos VALUES (N'COLUMNA afi.Movimiento.AfiliadoOrgId inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'afi.Movimiento') AND name = N'AfiliadoOrgId' AND system_type_id = TYPE_ID(N'bigint'))
  INSERT @Fallos VALUES (N'COLUMNA afi.Movimiento.AfiliadoOrgId no es BIGINT');

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.Movimiento') AND name = N'FK_Movimiento_AfiliadoOrg')
  INSERT @Fallos VALUES (N'FK FK_Movimiento_AfiliadoOrg inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.Movimiento') AND name = N'IX_Movimiento_AfiliadoOrg')
  INSERT @Fallos VALUES (N'INDICE IX_Movimiento_AfiliadoOrg inexistente');

IF OBJECT_ID(N'afi.MovimientoLaboralDetalle', N'U') IS NULL
  INSERT @Fallos VALUES (N'TABLA afi.MovimientoLaboralDetalle inexistente');

IF EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'UX_MLD_Movimiento' AND is_unique = 0)
  INSERT @Fallos VALUES (N'INDICE UX_MLD_Movimiento no es unico');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'UX_MLD_Movimiento')
  INSERT @Fallos VALUES (N'INDICE UX_MLD_Movimiento inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'IX_MLD_AfiliadoOrgFecha')
  INSERT @Fallos VALUES (N'INDICE IX_MLD_AfiliadoOrgFecha inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'FK_MovimientoLaboralDetalle_Movimiento')
  INSERT @Fallos VALUES (N'FK FK_MovimientoLaboralDetalle_Movimiento inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'FK_MovimientoLaboralDetalle_Afiliado')
  INSERT @Fallos VALUES (N'FK FK_MovimientoLaboralDetalle_Afiliado inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'FK_MovimientoLaboralDetalle_AfiliadoOrg')
  INSERT @Fallos VALUES (N'FK FK_MovimientoLaboralDetalle_AfiliadoOrg inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'CK_MLD_SubtipoCambio')
  INSERT @Fallos VALUES (N'CHECK CK_MLD_SubtipoCambio inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE parent_object_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle') AND name = N'CK_MLD_CambioReal')
  INSERT @Fallos VALUES (N'CHECK CK_MLD_CambioReal inexistente');

IF NOT EXISTS (SELECT 1 FROM sys.triggers WHERE object_id = OBJECT_ID(N'afi.TR_MovimientoLaboralDetalle_Inmutable') AND parent_id = OBJECT_ID(N'afi.MovimientoLaboralDetalle'))
  INSERT @Fallos VALUES (N'TRIGGER TR_MovimientoLaboralDetalle_Inmutable inexistente');

IF EXISTS (SELECT 1 FROM @Fallos)
  SELECT Fallo FROM @Fallos;
ELSE
  SELECT N'MOVIMIENTO_LABORAL_VERIFY_OK' AS Resultado;
