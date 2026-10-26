/*
  Ampliacion sin perdida de precision de los montos operacionales de afi.AfiliadoOrg
  para soportar el tabulador IAPEMI sin redondeos.
  Seleccionar explicitamente la base de Calidad antes de ejecutar.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

IF OBJECT_ID(N'afi.AfiliadoOrg', N'U') IS NULL
  THROW 53000, 'No existe afi.AfiliadoOrg en la base seleccionada.', 1;

DECLARE @Columnas TABLE (Nombre SYSNAME, Tipo SYSNAME, PrecisionActual SMALLINT, EscalaActual SMALLINT, Nullable BIT);
INSERT INTO @Columnas
SELECT c.name, t.name, c.precision, c.scale, c.is_nullable
FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID(N'afi.AfiliadoOrg')
  AND c.name IN (N'sueldo', N'otrasPrestaciones', N'quinquenios', N'porcentaje');

DECLARE @Nombre SYSNAME, @Tipo SYSNAME, @PrecisionActual SMALLINT, @EscalaActual SMALLINT, @Nullable BIT, @Sql NVARCHAR(MAX);

DECLARE ColumnasCursor CURSOR LOCAL FAST_FORWARD FOR
SELECT Nombre, Tipo, PrecisionActual, EscalaActual, Nullable FROM @Columnas;
OPEN ColumnasCursor;
FETCH NEXT FROM ColumnasCursor INTO @Nombre, @Tipo, @PrecisionActual, @EscalaActual, @Nullable;
WHILE @@FETCH_STATUS = 0
BEGIN
  IF @Tipo NOT IN (N'decimal', N'numeric', N'money', N'smallmoney', N'bigint', N'int', N'smallint', N'tinyint')
  BEGIN
    CLOSE ColumnasCursor; DEALLOCATE ColumnasCursor;
    THROW 53001, 'Columna de AfiliadoOrg con tipo no ampliable con seguridad.', 1;
  END

  IF @Nombre = N'porcentaje'
  BEGIN
    IF @Tipo <> N'decimal' OR @PrecisionActual <> 18 OR @EscalaActual <> 15
    BEGIN
      IF EXISTS (
        SELECT 1 FROM afi.AfiliadoOrg
        WHERE porcentaje IS NOT NULL
          AND (TRY_CONVERT(DECIMAL(18,15), porcentaje) IS NULL
               OR TRY_CONVERT(DECIMAL(18,15), porcentaje) <> porcentaje)
      )
      BEGIN
        CLOSE ColumnasCursor; DEALLOCATE ColumnasCursor;
        THROW 53002, 'AfiliadoOrg.porcentaje contiene valores que perderian precision al migrar.', 1;
      END
      SET @Sql = N'ALTER TABLE afi.AfiliadoOrg ALTER COLUMN porcentaje DECIMAL(18,15) '
        + CASE WHEN @Nullable = 1 THEN N'NULL;' ELSE N'NOT NULL;' END;
      EXEC sys.sp_executesql @Sql;
    END
  END
  ELSE
  BEGIN
    IF @Tipo <> N'decimal' OR @PrecisionActual <> 38 OR @EscalaActual <> 15
    BEGIN
      DECLARE @ColumnaSistema SYSNAME = @Nombre;
      IF EXISTS (
        SELECT 1 FROM afi.AfiliadoOrg
        WHERE CASE @ColumnaSistema
                WHEN N'sueldo' THEN sueldo
                WHEN N'otrasPrestaciones' THEN otrasPrestaciones
                WHEN N'quinquenios' THEN quinquenios
              END IS NOT NULL
          AND CASE @ColumnaSistema
                WHEN N'sueldo' THEN TRY_CONVERT(DECIMAL(38,15), sueldo)
                WHEN N'otrasPrestaciones' THEN TRY_CONVERT(DECIMAL(38,15), otrasPrestaciones)
                WHEN N'quinquenios' THEN TRY_CONVERT(DECIMAL(38,15), quinquenios)
              END IS NULL
      )
      BEGIN
        CLOSE ColumnasCursor; DEALLOCATE ColumnasCursor;
        THROW 53003, 'AfiliadoOrg contiene montos que perderian precision al migrar.', 1;
      END
      SET @Sql = N'ALTER TABLE afi.AfiliadoOrg ALTER COLUMN ' + QUOTENAME(@Nombre) + N' DECIMAL(38,15) '
        + CASE WHEN @Nullable = 1 THEN N'NULL;' ELSE N'NOT NULL;' END;
      EXEC sys.sp_executesql @Sql;
    END
  END

  FETCH NEXT FROM ColumnasCursor INTO @Nombre, @Tipo, @PrecisionActual, @EscalaActual, @Nullable;
END
CLOSE ColumnasCursor;
DEALLOCATE ColumnasCursor;
GO
