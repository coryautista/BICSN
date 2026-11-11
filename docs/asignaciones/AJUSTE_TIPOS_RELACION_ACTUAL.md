# Ajuste de tipos en relacion-actual de asignaciones (2026-11-10)

Ambiente: **Calidad**. Correccion de backend; sin cambios de front ni de esquema.

## Sintoma

En el Administrador, `categoria-puesto/asignaciones` al presionar **Asignar**:

```
ZodError: data.categoriasDisponibles[N].categoriaPuestoCatalogoId
expected number, received string
```

## Causa

`AsignacionesRepository.mapearCategoria` devolvia `categoriaPuestoCatalogoId`
sin convertir. La columna es `bigint` y el driver (`tedious`) la entrega como
string, a diferencia del resto de IDs del mapper (`categoriaPuestoOrgId`,
`afiliadoOrgVigenteId`, etc.), que ya usan `Number(...)`.

Afectaba a `categoriasDisponibles[*]`, a `categoria` de la relacion vigente y a
cualquier consulta que use el mismo mapper.

## Correccion

```ts
categoriaPuestoCatalogoId: row.CategoriaPuestoCatalogoId === null || row.CategoriaPuestoCatalogoId === undefined
  ? null
  : Number(row.CategoriaPuestoCatalogoId),
```

`src/modules/asignaciones/infrastructure/persistence/AsignacionesRepository.ts`.

## Verificacion

Script `scripts/verificar-relacion-actual-tipos.ts` (solo lectura): firma un JWT
de un usuario admin real de Calidad, consulta
`GET /v1/asignaciones/relacion-actual` y valida `typeof === 'number'` en todos
los IDs (relacion, categoria, categoriasDisponibles, historico, movimiento y
categoria pendiente) y que la lista de categorias no venga vacia.

- Antes del despliegue: `RELACION_ACTUAL_TIPOS_ERROR` con
  `categoriasDisponibles[N].categoriaPuestoCatalogoId: string (10004)`.
- Despues del despliegue: `RELACION_ACTUAL_TIPOS_OK`.

## Alcance

- Calidad: corregido y desplegado.
- Produccion: pendiente de autorizacion (mismo binario; `AFILIADOS`).
- Rollback: redesplegar el artefacto previo de Calidad.
