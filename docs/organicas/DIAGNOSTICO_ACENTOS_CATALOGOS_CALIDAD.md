# Diagnóstico de acentos en catálogos de orgánica — Calidad

Estado: investigación en curso; reparación de datos bloqueada.

## Alcance

Los selectores del modal de Categoría Puesto consumen las descripciones de
`ORGANICA_1`, `ORGANICA_2` y `ORGANICA_3` de Firebird. El objetivo es mostrar
los nombres correctos sin alterar claves, relaciones ni datos originales.

## Evidencia de solo lectura

- `npm run verify:database:environments`: `DATABASE_ENVIRONMENTS_OK`, Calidad.
- Para la clave `04/16`, la lectura normal devolvió `FONDO ASUNCI�N`, pero
  `ASCII_VAL` sobre `CAST(DESCRIPCION AS ... CHARACTER SET OCTETS)` mostró el
  byte `211` (`D3`) en la posición 13. En Windows-1252 representa `Ó`.
- `CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252)` devolvió
  `FONDO ASUNCIÓN`. Por tanto, no se puede concluir que el carácter original
  se perdió por el mero hecho de observar `U+FFFD` en el cliente.
- Comparando lecturas normales y CAST en Calidad: se observaron 39 cadenas
  con reemplazo en `ORGANICA_1`, 21 en `ORGANICA_2` y 9 en `ORGANICA_3`.
  El CAST eliminó el carácter de reemplazo en esos resultados, pero en
  `ORGANICA_3` también produjo `PE¥UELAS` y `CA¥ADA`; por ello no demuestra
  que Windows-1252 sea correcto para todas las filas.
- La normalización global `src/utils/encoding.ts` sustituye genéricamente
  `U+FFFD` o `?` entre letras por `Ñ`/`ñ`; puede convertir `ASUNCI�N` en
  `ASUNCIÑN`. Hay que evitar inferencias automáticas sin bytes verificables.

## Criterios de aceptación pendientes

1. Confirmar charset y bytes originales para muestras de los cuatro niveles,
   incluidas `ASUNCIÓN`, `TECNOLÓGICA`, `PEÑUELAS` y `CAÑADA`.
2. Corregir la lectura únicamente donde el charset esté comprobado; conservar
   textos y claves sin sustituciones heurísticas ni abreviaciones.
3. Validar respuestas autenticadas y ambos conjuntos de selectores del
   Administrador; comprobar que otros consumidores no sufran regresiones.
4. No ejecutar reparaciones de Firebird hasta disponer de preview, respaldo
   recuperable y autorización específica para las filas efectivamente dañadas.

## Incidencia operativa

Los intentos anteriores del script de reparación fallaron y reportaron error;
se observaron 345 filas con `Ejecutado=0` en
`dbo.RespaldoNombresOrganicaFirebird`. Este conteo por sí solo no demuestra
que Firebird esté intacto. El ejecutor quedó bloqueado para evitar nuevas
escrituras; hace falta comparar los datos actuales y bytes originales contra
  un respaldo verificable antes de cualquier intervención de recuperación.

## Revisión posterior a los intentos

- El preview de `scripts/reparar-nombres-organica-calidad.ts` volvió a leer 69
  filas dañadas (61 activas). No se ejecutó el modo apply.
- El preview aún produce cambios de nomenclatura además de recuperar acentos
  (por ejemplo, expande abreviaturas o sustituye nombres completos por
  versiones abreviadas). También aborta con `SUBSECRETARIA DE LA MICRO,
  PEQUEÑA Y MED` porque no cabe en el límite de 40 bytes. Por tanto, su
  diccionario no es una propuesta aprobable para escritura.
- Siguiente control de solo lectura: comparar cada fila del respaldo SQL Server
  con el valor actual Firebird por tabla y claves, agrupando por motivo y
  estado. No concluir que hubo rollback confirmado hasta que las filas actuales
  coincidan con sus valores originales respaldados.
- La inspección de bytes puede continuar en FlameRobin; el acceso a FlameRobin
  es una operación manual del entorno, no ejecutada por este diagnóstico.

### Resultado de reconciliación (2026-10-30)

- `npm run verify:database:environments`: `DATABASE_ENVIRONMENTS_OK`, Calidad.
- `npm run preview:reparar-nombres-organica:calidad`: lectura completada;
  69 filas dañadas, 61 activas. Abortó por una propuesta mayor a 40 bytes; no
  escribió en Firebird.
- `npx tsx scripts/diagnose-organica-repair-calidad-readonly.ts`: 345 snapshots,
  todos `Ejecutado=0`. En el valor actual de Firebird, 310 coincidencias con el
  texto original y 35 con otro texto; esas 35 son cinco snapshots repetidos de
  siete claves distintas, todas fuera de `04/24`. No hubo discrepancias en las
  claves de `04/24`; por tanto, el diagnóstico actual no encuentra evidencia
  de cambios en Firebird dentro de ese alcance tras los intentos.
- Las siete diferencias fuera de alcance comparan nombres originales con otros
  nombres actuales (ninguno coincide con el texto propuesto). No se atribuyen a
  la reparación: no se dispone de una línea base anterior independiente para
  esas claves.
- Bloqueo adicional previo a cualquier apply: el script recorre filas de las
  tres tablas, pero sus `UPDATE` no incorporan `CLAVE_ORGANICA_0='04'` y
  `CLAVE_ORGANICA_1='24'` en el predicado SQL; `SCOPE` selecciona credenciales,
  no añade esas condiciones. También contiene sustituciones de nomenclatura y
  abreviaciones no autorizadas. El modo apply permanece bloqueado y la conexión
  Firebird se fuerza a solo lectura.

### Causa de lectura y corrección funcional acordada

- El catálogo declara `DESCRIPCION` con charset Firebird `NONE` en los tres
  niveles. Los bytes obtenidos con `ASCII_VAL(SUBSTRING(CAST(... AS VARCHAR
  CHARACTER SET OCTETS)...))` muestran que los acentos están presentes.
- `CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252)` devuelve los acentos
  correctos en las 64 filas con bytes de Windows-1252 (ejemplos: `D3` → Ó,
  `CD` → Í, `C1` → Á). Las otras cinco filas de `ORGANICA_3` contienen byte
  `A5`: WIN1252 lo muestra como `¥`, mientras `DOS850` lo muestra como `Ñ` en
  los cinco nombres rurales identificados. `DOS850` decodifica incorrectamente
  los demás acentos; no se debe aplicarlo globalmente.
- Corrección de solo lectura: proyectar `DESCRIPCION` mediante CAST a WIN1252
  en los repositorios de `ORGANICA_1/2/3` y en la cascada de selectores; aplicar
  una excepción `¥` → `Ñ` únicamente para las cinco claves `ORGANICA_3`
  verificadas. No cambiar los bytes almacenados ni sustituir globalmente
  `U+FFFD`/`?` por Ñ.
- Aceptación: build correcto; preview SQL muestra valores Unicode esperados;
  endpoints autenticados `organica1`, `organica2`, `organica3` y cascada
  devuelven exactamente los nombres de preview sin `U+FFFD` ni `¥` en las filas
  afectadas; no se ejecutan escrituras Firebird.

### Implementación local y validación

- Los SELECT de lectura en `Organica1Repository`, `Organica2Repository`,
  `Organica3Repository` y `OrganicaCascadeRepository` ahora convierten la
  descripción a WIN1252 en la proyección SQL. Se agregó
  `src/utils/organicaDescription.ts`, que corrige `¥` a Ñ solo para las cinco
  claves verificadas de `ORGANICA_3` y solo cuando el texto coincide.
- La suite ligera `npm run test:organica-description:decoder` valida las cinco
  excepciones, conserva `¥` en otro texto y no modifica `FONDO ASUNCIÓN`.
- `npm run build`: `tsc` correcto.
- El preview DB confirma `CAST WIN1252` sin reemplazos en 69/69 textos y con
  `¥` en exactamente las cinco filas previstas; las consultas incluyeron bytes
  OCTETS y metadatos del charset. Todo fue de solo lectura.
- Pendiente para cerrar la validación funcional: E2E HTTP autenticado tras
  publicar el backend actualizado en Calidad. La publicación no se realizó en
  esta etapa.
