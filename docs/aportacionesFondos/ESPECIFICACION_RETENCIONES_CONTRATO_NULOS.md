# Especificacion: contrato de retenciones ante valores nulos (2026-11-16)

## Contexto

En Calidad, el usuario de **UNITI (04/B1)** al abrir `dependencia/retenciones-cobrar` recibia:

```
Error al cargar mediano-plazo: Invalid API response:
Invalid input: expected string, received null
```

La carga se detenia y marcaba `Préstamos a mediano plazo (Error)`.

## Diagnostico

- `AportacionFondoRepository.obtenerPrestamosCortoPlazo/MedianoPlazo/Hipotecarios` mapeaban campos de
  texto como `row.X || null`; Firebird (`AP_S_PCP_QNA`, `AP_S_PMP_QNA`, `AP_S_HIP_QNA`) devuelve NULL en
  algunos campos para UNITI.
- Los esquemas Zod del front (`PrestamoCortoPlazoSchema`, `PrestamoMedianoPlazoSchema`,
  `PrestamoHipotecarioSchema`) declaraban esos campos como `string`/`number` no nulos, y `fecha_c` como
  `string`, por lo que el `parse` fallaba y detenia toda la carga.

## Contrato definido

- Campos de texto de retenciones: **siempre string**; NULL se normaliza a `''`.
- Campos numericos (`prestamo`, `letra`, `plazo`, `folio`, `anio`, `pno_solicitud`, `pano`): NULL -> `0`.
- `fecha_c`: **nullable** en el contrato (puede no existir corte en Firebird).
- No se modifica ningun total, formula ni componente monetario D6/A2.

## Cambios

Backend (`AportacionFondoRepository`):
- Mapeo de corto, mediano e hipotecario: `String(row.X ?? '')` para textos y `row.X || 0` para numericos.
- Decodificacion y montos D6 intactos.

Front Entidad (`aportaciones-proceso.types.ts`):
- `fecha_c: z.string().nullable()` en los tres esquemas de prestamos.

## Criterios de aceptacion

1. `GET /aportacionesFondos/individuales/prestamos-mediano-plazo?periodo=2126` para 04/B1 devuelve
   registros sin valores `null` en los campos de texto y sin `fecha_c: null` no contemplado.
2. La pantalla `dependencia/retenciones-cobrar` carga corto, mediano e hipotecario para UNITI.
3. Los totales de 04/24 no cambian (regresion).
4. `npm run build` backend y `typecheck` del front en verde.

## Evidencia

- Build backend: OK.
- Typecheck front Entidad: OK.
- Validacion de API en Calidad para 04/B1 (UNITI), sin campos de texto nulos:\n  - Q21 (2126): corto 7 registros, mediano 4, hipotecarios 0.\n  - Q20 (2026): corto 3, mediano 2, hipotecarios 0.\n  - `fecha_c` presente (no nula); `noemple` y `po` normalizados a cadena vacia.\n- Despliegues: backend `BICSN-calidad-20261116T204534Z.tar.gz`; front Entidad `ISS-F-Entidad-calidad-20261116-144905.rar` (contenedor `fisn-next`).

## Bitacora

- 2026-11-16: implementacion backend + front, build y typecheck.