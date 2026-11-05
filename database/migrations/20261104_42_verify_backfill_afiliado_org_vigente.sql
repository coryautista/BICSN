/*
  20261104_42_verify_backfill_afiliado_org_vigente.sql
  Conciliacion de solo lectura del backfill 41. No modifica tablas de usuario:
  usa una tabla variable y SELECT/THROW.
*/
SET NOCOUNT ON;

DECLARE @Fallos TABLE (Prueba VARCHAR(100) NOT NULL, Detalle NVARCHAR(500) NOT NULL);

IF OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.AfiliadoOrg no existe');
ELSE IF OBJECT_ID(N'afi.AfiliadoOrgVigente', N'U') IS NULL
  INSERT INTO @Fallos VALUES ('TABLA', N'afi.AfiliadoOrgVigente no existe');
ELSE
BEGIN
  DECLARE @IdentidadesOrigen INT = (
    SELECT COUNT(*) FROM (
      SELECT ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
      FROM afi.AfiliadoOrg ao
      WHERE ao.activo = 1 AND ao.interno IS NOT NULL
      GROUP BY ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
    ) g
  );

  DECLARE @ActivasVigente INT = (
    SELECT COUNT(*) FROM afi.AfiliadoOrgVigente WHERE Estado = 'ACTIVA'
  );

  IF @IdentidadesOrigen <> @ActivasVigente
    INSERT INTO @Fallos VALUES (
      'CONCILIACION',
      CONCAT(N'Identidades origen activas=', @IdentidadesOrigen, N' vs filas ACTIVA=', @ActivasVigente)
    );

  IF EXISTS (
    SELECT ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
    FROM afi.AfiliadoOrg ao
    WHERE ao.activo = 1 AND ao.interno IS NOT NULL
    GROUP BY ao.interno, ao.claveOrganica0, ao.claveOrganica1, ao.claveOrganica2, ao.claveOrganica3
    EXCEPT
    SELECT v.Interno, v.ClaveOrganica0, v.ClaveOrganica1, v.ClaveOrganica2, v.ClaveOrganica3
    FROM afi.AfiliadoOrgVigente v
    WHERE v.Estado = 'ACTIVA'
  )
    INSERT INTO @Fallos VALUES ('CONCILIACION', N'Hay identidades activas de AfiliadoOrg sin fila ACTIVA en AfiliadoOrgVigente');

  IF EXISTS (
    SELECT v.Interno, v.ClaveOrganica0, v.ClaveOrganica1, v.ClaveOrganica2, v.ClaveOrganica3
    FROM afi.AfiliadoOrgVigente v
    WHERE v.Estado = 'ACTIVA'
    GROUP BY v.Interno, v.ClaveOrganica0, v.ClaveOrganica1, v.ClaveOrganica2, v.ClaveOrganica3
    HAVING COUNT(*) > 1
  )
    INSERT INTO @Fallos VALUES ('DUPLICADOS', N'Hay mas de una fila ACTIVA para una misma identidad');

  IF EXISTS (
    SELECT 1
    FROM afi.AfiliadoOrgVigente v
    LEFT JOIN afi.CategoriaPuestoOrg p ON p.CategoriaPuestoOrgId = v.CategoriaPuestoOrgId
    WHERE v.CategoriaPuestoOrgId IS NOT NULL AND p.CategoriaPuestoOrgId IS NULL
  )
    INSERT INTO @Fallos VALUES ('HUERFANOS', N'Hay categorias vigentes que no existen en afi.CategoriaPuestoOrg');

  IF EXISTS (
    SELECT 1
    FROM afi.AfiliadoOrgVigente v
    LEFT JOIN afi.AfiliadoOrg ao ON ao.id = v.AfiliadoOrgIdOrigen
    WHERE v.AfiliadoOrgIdOrigen IS NOT NULL AND ao.id IS NULL
  )
    INSERT INTO @Fallos VALUES ('HUERFANOS', N'Hay AfiliadoOrgIdOrigen que no existen en afi.AfiliadoOrg');

  IF EXISTS (
    SELECT 1
    FROM afi.AfiliadoOrgVigenteCategoriaHistorico h
    LEFT JOIN afi.CategoriaPuestoOrg pa ON pa.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdAnterior
    LEFT JOIN afi.CategoriaPuestoOrg pn ON pn.CategoriaPuestoOrgId = h.CategoriaPuestoOrgIdNuevo
    WHERE (h.CategoriaPuestoOrgIdAnterior IS NOT NULL AND pa.CategoriaPuestoOrgId IS NULL)
       OR (h.CategoriaPuestoOrgIdNuevo IS NOT NULL AND pn.CategoriaPuestoOrgId IS NULL)
  )
    INSERT INTO @Fallos VALUES ('HUERFANOS', N'Hay categorias historicas que no existen en afi.CategoriaPuestoOrg');
END;

SELECT Prueba, Detalle FROM @Fallos ORDER BY Prueba, Detalle;

SELECT CASE WHEN EXISTS (SELECT 1 FROM @Fallos)
  THEN 'AFILIADO_ORG_VIGENTE_BACKFILL_VERIFICACION_FALLO'
  ELSE 'AFILIADO_ORG_VIGENTE_BACKFILL_VERIFICACION_OK'
END AS Resultado;
GO
