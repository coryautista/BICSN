/*
  Agrega el estado AUTORIZADO al historico de categoria vigente.

  Flujo:
    PENDIENTE -> AUTORIZADO (aprobacion en el modulo de asignaciones, sin Firebird)
    PENDIENTE/AUTORIZADO -> EFECTIVA (aplicacion de la quincena)
    PENDIENTE/AUTORIZADO -> RECHAZADA

  Idempotente.
*/

IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'CK_AfiliadoOrgVigenteCategoriaHistorico_Estado'
    AND parent_object_id = OBJECT_ID('afi.AfiliadoOrgVigenteCategoriaHistorico')
)
BEGIN
  ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico
    DROP CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Estado;
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'CK_AfiliadoOrgVigenteCategoriaHistorico_Estado'
    AND parent_object_id = OBJECT_ID('afi.AfiliadoOrgVigenteCategoriaHistorico')
)
BEGIN
  ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK
    ADD CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_Estado
    CHECK (Estado IN ('PENDIENTE', 'AUTORIZADO', 'EFECTIVA', 'RECHAZADA'));
END;
GO

IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia'
    AND parent_object_id = OBJECT_ID('afi.AfiliadoOrgVigenteCategoriaHistorico')
)
BEGIN
  ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico
    DROP CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia;
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = 'CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia'
    AND parent_object_id = OBJECT_ID('afi.AfiliadoOrgVigenteCategoriaHistorico')
)
BEGIN
  ALTER TABLE afi.AfiliadoOrgVigenteCategoriaHistorico WITH CHECK
    ADD CONSTRAINT CK_AfiliadoOrgVigenteCategoriaHistorico_EstadoCoherencia
    CHECK (
      (Estado = 'PENDIENTE' AND FechaEfectivaAplicada IS NULL)
      OR (Estado = 'AUTORIZADO' AND FechaEfectivaAplicada IS NULL)
      OR (Estado = 'EFECTIVA' AND FechaEfectivaAplicada IS NOT NULL)
      OR (Estado = 'RECHAZADA' AND FechaEfectivaAplicada IS NULL)
    );
END;
GO
