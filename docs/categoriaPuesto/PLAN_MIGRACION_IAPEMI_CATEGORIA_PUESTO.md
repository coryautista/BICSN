# Plan de migracion IAPEMI: tabulador y relacion afiliado-puesto

Estado: **CALIDAD COMPLETADA (CATALOGO, CATEGORIAS, AFILIADOS Y RELACIONES) - PRODUCCION NO AUTORIZADA**.

La ejecucion del esquema y catalogo en Calidad fue autorizada y completada el
`2026-10-25`. La carga de relaciones no fue ejecutada porque los 29 afiliados no
existen en Calidad. Este documento no autoriza Produccion ni despliegues. Este
plan especializa y complementa
`docs/categoriaPuesto/PLAN_CATALOGO_PUESTO_VERSIONADO.md`; no lo sustituye.

## 1. Objetivo

Migrar el tabulador 2026 de IAPEMI y establecer la relacion historizable entre
los afiliados y sus categorias de puesto para la organica completa
`04/A2/01/01`.

El orden obligatorio es:

1. construir herramientas y probarlas sin escritura;
2. ejecutar preview y carga controlada en Calidad;
3. validar funcional y tecnicamente Calidad;
4. preparar un preview independiente en Produccion;
5. ejecutar Produccion solo con autorizacion explicita.

## 2. Decisiones confirmadas

| Tema                | Decision                                                          |
| ------------------- | ----------------------------------------------------------------- |
| Entidad             | IAPEMI                                                            |
| Organica            | `04/A2/01/01`                                                     |
| Fuente              | Hoja `TABULADOR` y hoja `BASE INFORMACION` del archivo recibido   |
| Vigencia oficial    | `2026-01-01`                                                      |
| Primera version     | `2026-A`                                                          |
| Alcance             | Catalogo y relaciones afiliado-categoria                          |
| Orden de ambientes  | Calidad y despues Produccion                                      |
| Precision adicional | Preview y revision; no redondear ni truncar automaticamente       |
| Datos personales    | No versionar, no incluir en logs ni en artefactos del repositorio |

La fecha visible en la hoja `TABULADOR` corresponde a `2026-06-30`, pero para
esta migracion se adopta la fecha oficial confirmada `2026-01-01`. El reporte de
preview debe mostrar ambas fechas como evidencia de la decision, sin inferir una
fecha distinta.

## 3. Fuente y huella de entrada

Archivo de trabajo recibido:

```text
docs/categoriaPuesto/IAPEMI_rev14oct2026 (1).xlsx
```

El archivo contiene datos personales en `BASE INFORMACION`. Debe permanecer
fuera de Git. Antes de desarrollar los ejecutores se movera a una ubicacion
operativa temporal ignorada por el repositorio. Los scripts recibiran la ruta
mediante `--input` y nunca tendran una ruta personal o un nombre de archivo
codificado.

Cada preview y ejecucion registrara:

- SHA-256 del archivo completo;
- SHA-256 del conjunto logico normalizado del tabulador;
- SHA-256 del conjunto logico normalizado de asignaciones;
- ambiente, base SQL, organica, version y vigencia;
- usuario, fecha y modo `PREVIEW` o `EXECUTE`.

Los hashes permiten demostrar que Calidad y Produccion usaron la misma fuente
logica sin conservar RFC, CURP o nombres en el repositorio.

## 4. Diagnostico inicial del Excel

Analisis realizado en modo lectura el `2026-10-25`:

| Metrica                                   |         Resultado |
| ----------------------------------------- | ----------------: |
| Categorias en `TABULADOR`                 |                22 |
| Filas de personal en `BASE INFORMACION`   |                29 |
| Filas con RFC                             |                29 |
| Filas con CURP                            |                29 |
| RFC duplicados                            | 1 clave duplicada |
| CURP duplicadas                           |                 0 |
| Categorias utilizadas por personal        |                16 |
| Categorias usadas fuera del tabulador     |                 0 |
| Categorias sin asignaciones en el archivo |                 6 |
| Celdas numericas con mas de dos decimales |                19 |

Categorias del tabulador:

```text
20 B, 20 C, 20 D,
30 A, 30 B, 30 C, 30 D, 30 E, 30 F, 30 G,
40 B,
60 B, 60 D,
70 A, 70 C,
80 A, 80 C,
85 A, 85 C,
90 A, 90 B, 90 C
```

Categorias sin asignacion en la hoja recibida:

```text
20 C, 30 C, 30 E, 70 C, 80 A, 90 B
```

No deben eliminarse por no tener asignaciones: siguen formando parte del
tabulador oficial.

## 5. Diagnostico inicial de Calidad

Despues de ejecutar `npm run verify:database:environments`, una consulta de solo
lectura a `SII-ISSSSPEA` encontro para `04/A2/01/01`:

| Objeto                                |                Resultado |
| ------------------------------------- | -----------------------: |
| Filas en `afi.CategoriaPuestoOrg`     |                        0 |
| Filas en `afi.AfiliadoOrg`            |                        0 |
| Relaciones activas afiliado-categoria | No existe la columna aun |

Consecuencia: la carga de relaciones no puede ejecutarse hasta que los
afiliados de IAPEMI existan en Calidad con la organica exacta. La sincronizacion
o carga de afiliados es una precondicion independiente; este plan no crea
personas desde el Excel del tabulador.

### Resultado ejecutado en Calidad

La migracion se ejecuto contra `SII-ISSSSPEA` el `2026-10-25`, despues de
validar la matriz de ambientes y un respaldo logico completo generado el mismo
dia.

| Evidencia                       | Resultado |
| ------------------------------- | --------: |
| Catalogos IAPEMI `2026-A`       |         1 |
| Categorias persistidas          |        22 |
| Categorias unicas               |        22 |
| Categorias invalidas            |         0 |
| Relaciones aplicadas            |         0 |
| Historicos generados            |         0 |
| Afiliados fuente no encontrados |        29 |
| Relaciones fuera de organica    |         0 |
| Firebird modificado             |        No |

Hashes de evidencia:

```text
Archivo:      9B02A716B48F3154685F7C6A47B8E01C6DF3F86FB3D4CC7E729C45C341848531
Tabulador:    A8ACF2A70E05CDF911A385AAE64C59452E3A884AD159D47C4F086267E2FEF20E
Asignaciones: DE9F0A89638901FC1820B55615C390074A6FF3886ECDF30521BBBDEFC054678C
Respaldo SQL: DB1D6FA48CB159C77AA13A4489DE2E376410257BF4D646527C4880130BD6F32B
```

El respaldo logico contiene el esquema completo, `76,198` sentencias `INSERT`,
28 filas de `afi.Afiliado`, 28 de `afi.AfiliadoOrg` y 45 de
`afi.CategoriaPuestoOrg` previas a la migracion.

La segunda ejecucion con la misma fuente produjo cero catalogos, categorias y
relaciones nuevas, comprobando idempotencia. El verificador independiente
confirmo el esquema, los hashes, los 22 registros y cero inconsistencias.

### Correccion de porcentajes mostrados (2026-10-26)

La columna `H` (`Porcentaje`) del tabulador tiene formato entero (`0`), pero tres
celdas guardaban valores internos con decimales ocultos. El primer import tomo el
valor interno; se corrigio para persistir el valor que muestra Excel:

| Categoria | Valor interno original | Mostrado / persistido |
| --------- | ---------------------: | --------------------: |
| `20 D`    |    `85.94114671759151` |                  `86` |
| `80 C`    |    `64.67195322850702` |                  `65` |
| `20 B`    |    `75.47489721660246` |                  `75` |

El parser ahora respeta el formato visible de la celda (`displayedNumber`) y
exige porcentajes enteros entre 0 y 100. La cotizacion interna del Excel sigue
validandose contra el valor crudo para comprobar integridad de la fuente.

Reparacion aplicada en Calidad con
`--repair-porcentaje --execute --confirm-quality=SII-ISSSSPEA`:

- 3 filas de `afi.CategoriaPuestoOrg` actualizadas.
- 4 filas de `afi.AfiliadoOrg` sincronizadas con el nuevo porcentaje.
- `CategoriasHash` del catalogo recalculado a
  `A8ACF2A70E05CDF911A385AAE64C59452E3A884AD159D47C4F086267E2FEF20E`.
- Reejecucion con la misma bandera: 0 catalogos, 0 categorias, 0 porcentajes,
  0 relaciones y 0 hashes escritos.
- Verificador independiente: `IAPEMI_CALIDAD_VERIFICACION_OK`, incluyendo
  `Porcentaje<>ROUND(Porcentaje,0)` como inconsistencia.

La huella del archivo fuente no cambia; cambia la interpretacion logica del
tabulador, por eso el `CategoriasHash` nuevo es el vigente para IAPEMI `2026-A`.

### Carga de afiliados y relaciones en Calidad

Ejecutada el `2026-10-25` contra `SII-ISSSSPEA`, tras preview aprobado (29
`ALTA_COMPLETA`) y respaldo logico validado.

| Evidencia                                      |                                Resultado |
| ---------------------------------------------- | ---------------------------------------: |
| Afiliados creados                              |                                       29 |
| AfiliadoOrg creados (`04/A2/01/01`)            |                                       29 |
| Relaciones afiliado-categoria                  |                                       29 |
| Historicos `BOOTSTRAP IAPEMI 2026-A AFILIADOS` |                                       29 |
| Reejecucion (idempotencia)                     | 29 `YA_EXISTE_SIN_CAMBIOS`, 0 escrituras |
| Movimiento / nomina / Firebird                 |                       No modificificados |

Respaldo logico de esta fase:
`script-25-10-26_2.sql`, SHA-256
`86465585ACE86480A8E20CF56BBC71C6F01C6364DD36A887CD5CEF302B636272`.

Cambios de esquema adicionales aplicados en la misma fase:

- `afi.AfiliadoOrg.sueldo/otrasPrestaciones/quinquenios` ampliados a
  `DECIMAL(38,15)` y `porcentaje` a `DECIMAL(18,15)` sin perdida
  (migraciones `20261025_34/35`).
- Secuencias `seq_afi_Afiliado_id` y `seq_afi_AfiliadoOrg_id` reincronizadas
  con `MAX(id)+1` por restauracion historica desfasada
  (migraciones `20261025_36/37`).

Verificador final de Calidad:

```text
IAPEMI_CALIDAD_VERIFICACION_OK
Catalogos=1  Categorias=22  CategoriasUnicas=22
Relaciones=29  Historicos=29  RelacionesFueraOrganica=0  CategoriasInvalidas=0
```

La proxima operacion sobre Produccion requiere preview independiente,
respaldo propio y autorizacion explicita de `SII-ISSSSPEA-PROD`.

### Usuarios Entidad IAPEMI

El `2026-10-25` se crearon en Calidad los accesos `Captura_IAPEMI`
(`Capturista`) y `Responsable_IAPEMI` (`JefeDepartamento`) con alcance
`04/A2/01/01`. Registro completo, evidencia y pendientes en
`docs/auth/ALTA_USUARIOS_ENTIDAD_IAPEMI_CALIDAD.md`.

## 6. Mapeo del tabulador

| Excel `TABULADOR`    | Destino logico           | Regla                                                                       |
| -------------------- | ------------------------ | --------------------------------------------------------------------------- |
| A: categoria         | `Categoria`              | `TRIM`, mayusculas, espacios internos normalizados                          |
| B: descripcion       | `NombreCategoria`        | `TRIM`, conservar texto y acentos                                           |
| C: sueldo            | evidencia de componentes | Decimal exacto desde celda, sin `number` intermedio                         |
| D: compensacion      | evidencia de componentes | Decimal exacto desde celda                                                  |
| E: ayudas            | evidencia de componentes | Decimal exacto desde celda                                                  |
| F: total bruto       | `IngresoBrutoMensual`    | Debe conciliar con C + D + E antes de aceptar                               |
| G: relacion laboral  | `BaseConfianza`          | Normalizar `BASE` a `B` y `CONFIANZA` a `C`, convencion vigente del dominio |
| H: porcentaje        | `Porcentaje`             | Porcentaje exacto; revisar incompatibilidad con `INT` actual                |
| B5: vigencia visible | evidencia                | Mostrar `2026-06-30`; no usar como vigencia efectiva                        |
| B8/C8/D8: aguinaldo  | dias por tipo            | Validar los tres valores; no inferir sindicalizacion individual             |

La lectura debe usar el valor almacenado de cada celda y conservar su
representacion decimal. No se aceptara la conversion temprana a `number`, porque
el archivo contiene valores binarios visibles como `930.629999...` y porcentajes
no enteros.

## 7. Decisiones de precision pendientes

El esquema actual presenta incompatibilidades:

- `afi.CategoriaPuestoOrg.IngresoBrutoMensual` es `DECIMAL(12,2)`;
- `afi.CategoriaPuestoOrg.Porcentaje` es `INT`;
- `BaseConfianza` es `NVARCHAR(1)`;
- el Excel contiene porcentajes no enteros y valores monetarios con precision
  adicional.

`BaseConfianza` no requiere ampliar el esquema: el backend y la integracion
Firebird ya utilizan `B` y `C`. El preview conservara el texto fuente como parte
del hash logico y mostrara la abreviatura resultante para detectar valores no
reconocidos.

El preview debe producir, por categoria y sin datos personales:

- valor original;
- valor normalizado propuesto;
- precision requerida;
- diferencia que produciria `DECIMAL(12,2)` o `INT`;
- clasificacion `EXACTO`, `REQUIERE_DECISION` o `INVALIDO`.

La ejecucion queda bloqueada hasta aprobar una de estas alternativas:

1. ampliar `Porcentaje` a `DECIMAL(9,6)` y definir la escala monetaria oficial;
2. autorizar valores normalizados especificos mediante un manifiesto revisado;
3. corregir el Excel fuente y generar un nuevo hash.

No se aplicara `Math.round`, `toFixed`, truncamiento SQL ni conversion implicita.

## 8. Modelo versionado requerido

Antes de cargar IAPEMI deben implementarse las migraciones aditivas descritas en
el plan general:

### 8.1 `afi.CategoriaPuestoCatalogo`

Cabecera por `Org0/Org1/Org2/Org3`, `Anio`, `LetraVersion`, vigencias, estado y
catalogo origen. Para IAPEMI se creara `2026-A`, vigente desde `2026-01-01`.

### 8.2 `afi.CategoriaPuestoOrg`

Agregar `CategoriaPuestoCatalogoId` y asociar las 22 filas de IAPEMI a la
cabecera `2026-A`. La clave de negocio dentro de una version sera:

```text
(CategoriaPuestoCatalogoId, Categoria normalizada)
```

### 8.3 `afi.AfiliadoOrg`

Agregar `CategoriaPuestoOrgId` nullable con FK. Debe apuntar a una categoria de
la misma organica y del catalogo activo aplicable.

### 8.4 `afi.AfiliadoOrgCategoriaHistorico`

Registro append-only de asignaciones y cambios, con IDs anterior/nuevo,
catalogos anterior/nuevo, vigencias, motivo, usuario y fecha. Para esta carga el
motivo sera:

```text
BOOTSTRAP IAPEMI 2026-A
```

La tabla tendra trigger que impida `UPDATE` y `DELETE`.

## 9. Resolucion de afiliados y puestos

La hoja `BASE INFORMACION` solo aporta candidatos de asignacion. No autoriza
crear, actualizar ni completar datos personales.

Orden de resolucion:

1. normalizar RFC y CURP;
2. buscar un unico `afi.Afiliado` con ambos identificadores coincidentes;
3. exigir un unico `afi.AfiliadoOrg` activo en `04/A2/01/01`;
4. resolver la categoria normalizada dentro de IAPEMI `2026-A`;
5. comparar cualquier relacion vigente;
6. clasificar el resultado sin escribir.

Clasificaciones del preview:

```text
MATCH_NUEVO
MATCH_SIN_CAMBIOS
AFILIADO_NO_ENCONTRADO
AFILIADO_AMBIGUO
RFC_CURP_NO_CONCILIAN
SIN_AFILIADO_ORG_ACTIVO
AFILIADO_EN_OTRA_ORGANICA
CATEGORIA_NO_ENCONTRADA
CATEGORIA_AMBIGUA
RFC_DUPLICADO_EN_FUENTE
RELACION_EXISTENTE_DIFERENTE
```

No se resolvera por nombre, domicilio, correo o numero de empleado. El RFC
duplicado detectado se revisara en preview para determinar si son filas
duplicadas identicas, dos relaciones laborales o una inconsistencia; no se
sobrescribira automaticamente.

## 10. Herramientas a implementar

Los ejecutores seran TypeScript y reutilizaran `exceljs`, `mssql` y la matriz de
ambientes del proyecto.

```text
scripts/preview-iapemi-categoria-puesto.ts
scripts/migrate-iapemi-categoria-puesto.ts
scripts/verify-iapemi-categoria-puesto.ts
```

Comandos propuestos:

```text
npm run preview:categoria-puesto:iapemi:calidad -- --input <ruta>
npm run apply:categoria-puesto:iapemi:calidad -- --input <ruta> --backup-reference <referencia>
npm run verify:categoria-puesto:iapemi:calidad

npm run preview:categoria-puesto:iapemi:produccion -- --input=<ruta>
npm run apply:categoria-puesto:iapemi:produccion -- --input=<ruta> --confirm-production=SII-ISSSSPEA-PROD
npm run verify:categoria-puesto:iapemi:produccion
```

Reglas de los scripts:

- `PREVIEW` es el modo por defecto;
- `--execute` y confirmacion exacta son obligatorios para escritura;
- `npm run verify:database:environments` se ejecuta primero;
- SQL Server y Firebird no se intercambian entre ambientes;
- esta migracion escribe solo SQL Server; no modifica Firebird;
- `sp_getapplock` exclusivo por `CATEGORIA-PUESTO-04-A2-01-01`;
- transaccion unica para catalogo, categorias, relaciones e historico;
- `XACT_ABORT ON` y rollback ante cualquier incumplimiento;
- idempotencia por hash logico, organica y version;
- no imprimir RFC, CURP, nombres ni direcciones;
- reportes detallados con identificadores anonimizados o hashes salados
  efimeros.

El ejecutor tambien debe comprobar que la ruta de entrada esta ignorada por Git
y abortar si el archivo aparece rastreado o listo para commit.

## 11. Fase 0: desarrollo y pruebas

1. Crear migraciones aditivas del modelo versionado.
2. Crear scripts `verify` que comprueben tablas, columnas, FKs, indices y
   triggers.
3. Implementar parser del Excel y contrato decimal exacto.
4. Implementar preview sin escritura y exportar solo metricas no personales.
5. Implementar aplicacion transaccional e idempotente.
6. Agregar pruebas unitarias para normalizacion, duplicados, precision,
   conciliacion y reejecucion.
7. Agregar prueba de integracion en Desarrollo con rollback.
8. Ejecutar build y suite de regresion del backend.

## 12. Fase 1: preview de Calidad

Puertas previas:

1. `npm run verify:database:environments` debe responder
   `DATABASE_ENVIRONMENTS_OK` y `ACTIVE_DATABASE_ENVIRONMENT=CALIDAD`.
2. Verificar SQL Server `SII-ISSSSPEA` y Firebird
   `/db/db/dbQna1426.fdb`.
3. Confirmar que la fuente tiene el hash aprobado.
4. Confirmar que los afiliados `04/A2/01/01` ya existen en Calidad.
5. Respaldar las tablas `afi.CategoriaPuestoOrg` y `afi.AfiliadoOrg` si ya
   contienen datos para el alcance.

El preview debe informar al menos:

- 22 categorias esperadas;
- categorias nuevas, iguales, diferentes o duplicadas;
- componentes que no concilian con el total bruto;
- valores que requieren decision de precision;
- 29 filas candidatas de asignacion;
- coincidencias unicas, ambiguas y no encontradas;
- RFC/CURP en conflicto;
- duplicados de fuente;
- relaciones nuevas, iguales o diferentes;
- afiliados activos de la organica ausentes en la fuente;
- categorias sin asignaciones, sin considerarlas error.

El preview no habilita automaticamente la ejecucion. Su reporte debe revisarse
y aprobarse expresamente.

## 13. Fase 2: ejecucion en Calidad

Condiciones de entrada:

- decisiones de precision aprobadas y plasmadas en manifiesto;
- afiliados cargados en la organica;
- cero categorias invalidas o ambiguas;
- cero conflictos RFC/CURP;
- duplicado RFC resuelto;
- cada asignacion aceptada resuelve exactamente un `AfiliadoOrg` y una
  categoria;
- respaldo y plan de reversion disponibles.

Dentro de una sola transaccion:

1. adquirir `sp_getapplock`;
2. insertar cabecera IAPEMI `2026-A` si no existe;
3. insertar las 22 categorias con el manifiesto aprobado;
4. verificar conteos y hashes;
5. insertar historico para cada relacion que cambia;
6. actualizar `AfiliadoOrg.CategoriaPuestoOrgId`;
7. verificar integridad, organica, catalogo y conteos;
8. confirmar transaccion.

Una reejecucion con el mismo hash debe responder `SIN_CAMBIOS`. Una fuente
distinta para `2026-A` debe rechazarse; los cambios posteriores se realizan en
una nueva version, nunca modificando silenciosamente la version aplicada.

## 14. Fase 3: validacion de Calidad

Criterios obligatorios:

- existe exactamente un catalogo activo IAPEMI `2026-A`;
- existen exactamente 22 categorias asociadas;
- no hay categorias duplicadas normalizadas;
- las seis categorias sin uso siguen disponibles;
- todas las relaciones aplicadas apuntan a `04/A2/01/01` y `2026-A`;
- cada cambio tiene una fila historica;
- ningun afiliado fuera de la organica fue modificado;
- la reejecucion es idempotente;
- API y frontend administrativo consultan correctamente catalogo y relaciones;
- build, pruebas y `/health` son correctos;
- usuarios funcionales de IAPEMI validan muestra y totales.

Se requiere acta de resultados de Calidad antes de preparar Produccion.

## 15. Fase 4: preview de Produccion

El preview de Produccion es una nueva ejecucion de solo lectura; no reutiliza
conteos de Calidad.

1. Ejecutar `npm run verify:database:environments`.
2. Confirmar SQL Server `SII-ISSSSPEA-PROD`.
3. Confirmar que el script no escribira en Firebird.
4. Usar el mismo hash logico aprobado en Calidad.
5. Comparar resultados contra Calidad y explicar cada diferencia.
6. Respaldar filas del alcance antes de solicitar ejecucion.
7. Solicitar autorizacion explicita mostrando conteos finales y plan de
   reversion.

No se asumira autorizacion de Produccion por haber ejecutado Calidad.

## 16. Fase 5: ejecucion y validacion de Produccion

La ejecucion requiere confirmacion literal de `SII-ISSSSPEA-PROD`, hash de
fuente aprobado y usuario responsable.

Se aplicara la misma transaccion e idempotencia de Calidad. Al terminar se
ejecutara el verificador independiente y se conservara evidencia de:

- catalogo y 22 categorias;
- asignaciones aplicadas, sin cambios y excluidas;
- historico generado;
- cero modificaciones fuera de `04/A2/01/01`;
- hash de fuente y manifiesto;
- estado saludable del backend.

## 17. Reversion

La reversion no borra historicos ni reutiliza IDs.

Si falla antes del commit, la transaccion revierte todo. Si se requiere revertir
despues del commit:

1. ejecutar una operacion compensatoria identificada;
2. restaurar en `AfiliadoOrg` el ID anterior registrado en historico;
3. insertar nuevas filas historicas con motivo `REVERSION IAPEMI 2026-A`;
4. desactivar el catalogo solo cuando no queden relaciones vigentes;
5. nunca eliminar categorias, catalogos o historicos;
6. verificar conteos y alcance nuevamente.

La reversion de Produccion requiere autorizacion explicita independiente.

## 18. Entregables

- migraciones SQL aditivas y sus verificadores;
- parser y preview de Excel;
- ejecutores de Calidad y Produccion;
- manifiesto de precision aprobado;
- pruebas unitarias e integracion con rollback;
- reporte no personal de preview y ejecucion por ambiente;
- modulo CQRS `categoriaPuestoCatalogo` y registro Awilix/rutas, conforme al
  plan general;
- soporte en Administrador para consultar versiones, relaciones e historico;
- runbook de operacion y reversion.

## 19. Checklist de autorizacion

### Calidad

- [ ] Afiliados IAPEMI presentes en `04/A2/01/01`.
- [ ] Migraciones aplicadas y verificadas.
- [ ] Hash de fuente registrado.
- [ ] Precision aprobada.
- [ ] RFC duplicado resuelto.
- [ ] Preview revisado.
- [ ] Respaldo disponible.
- [ ] Autorizacion explicita para ejecutar Calidad.
- [ ] Validacion tecnica y funcional aprobada.

### Produccion

- [ ] Calidad cerrada con evidencia.
- [ ] Preview independiente de Produccion revisado.
- [ ] Mismo hash logico o diferencias justificadas.
- [ ] Respaldo de Produccion disponible.
- [ ] Confirmacion exacta de `SII-ISSSSPEA-PROD`.
- [ ] Autorizacion explicita para ejecutar Produccion.
- [ ] Verificacion posterior y evidencia archivada.
