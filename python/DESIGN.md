# Diseno de la aplicacion Determina Ajustes

## Concepto visual

La aplicacion debe sentirse como una consola de intervencion institucional, no
como un formulario administrativo generico. La direccion visual sera
**Bitacora de Operaciones**: precisa, sobria y con suficiente contraste para
que una accion productiva nunca parezca rutinaria.

## Composicion principal

La ventana se divide en dos regiones permanentes:

```text
+-----------------------+---------------------------------------------+
|                       |                                             |
| Menu lateral          | Area de trabajo                             |
| Navegacion y estado   | Formularios, evidencia y resultados         |
|                       |                                             |
|                       |                                             |
+-----------------------+---------------------------------------------+
```

### Menu izquierdo

- Ancho expandido aproximado: `260 px`.
- Modo compacto: `76 px`, conservando iconos y tooltips.
- Preparado para crecer sin redisenar la ventana.
- Fondo azul petroleo muy oscuro.
- Indicador vertical luminoso para la seccion activa.
- Grupos separados por funcion, no una lista plana interminable.

Orden inicial:

```text
DETERMINA / AJUSTES

Resumen
Reversion de bajas
Operaciones
Pendientes Firebird
Auditoria

SISTEMA
Conexion
Sesion
Acerca de
```

La parte inferior mostrara:

- ambiente actual;
- usuario de Sistemas;
- estado de la API;
- version de la aplicacion.

Produccion se identificara siempre con texto y color; el color nunca sera el
unico indicador.

### Area derecha

El contenido usara una reticula de doce columnas y se organizara en tres
niveles:

1. Encabezado contextual con ambiente, UUID y estado.
2. Formulario o detalle principal.
3. Panel de evidencia y linea de tiempo.

Los formularios apareceran a la derecha, con etiquetas sobre los campos,
ayuda contextual breve y resumen de impacto antes de cualquier boton de
ejecucion.

## Lenguaje visual

### Paleta

- Fondo de navegacion: azul petroleo oscuro.
- Superficie principal: gris mineral claro.
- Tarjetas: blanco calido.
- Accion primaria: verde turquesa controlado.
- Advertencia: ambar.
- Produccion y acciones destructivas: rojo oxido.
- Informacion tecnica: azul electrico moderado.

No usar gradientes decorativos, vidrio artificial ni sombras excesivas. El
contraste debe comunicar jerarquia y riesgo.

### Tipografia

- Interfaz: una sans humanista de alta legibilidad.
- IDs, UUID, hashes y periodos: fuente monoespaciada.
- Titulares compactos, evitando encabezados gigantes.
- Importes alineados a la derecha con cifras tabulares.

### Forma

- Esquinas de `6-8 px`, no capsulas generalizadas.
- Bordes visibles en campos y tablas.
- Botones de escritura mas solidos que los de navegacion.
- Densidad media: suficiente informacion sin saturar.

## Pantalla de reversion de baja

### Paso 1: localizar

Formulario de busqueda por:

- MovimientoId;
- AfiliadoId;
- INTERNO;
- RFC.

El resultado mostrara una tarjeta de identidad y otra de contexto operativo.
No se habilitara el preview hasta resolver una identidad unica.

### Paso 2: preview

Mostrar dos columnas:

- **Estado actual:** afiliado, movimiento, nomina, bitacora y REVISA.
- **Estado propuesto:** cancelacion SQL y elementos pendientes de Firebird.

Cada cambio tendra una marca:

```text
MODIFICA
CONSERVA
ELIMINA PROYECCION
PENDIENTE EXTERNO
```

Incluir el hash del preview en una franja tecnica plegable.

### Paso 3: confirmar

En Produccion se requiere:

- ticket;
- motivo;
- confirmacion escrita de la base;
- resumen de filas afectadas;
- casilla de entendimiento del estado Firebird pendiente.
- destino `AFILIADOS` visible y confirmacion escrita; la interfaz no lo
  seleccionara automaticamente.

El boton principal dira `Revertir SQL y abrir expediente`, no simplemente
`Aceptar`.

### Paso 4: seguimiento

Mostrar una linea de tiempo vertical:

```text
Preview generado
SQL revertido
Firebird pendiente
Firebird confirmado
REVISA reconciliada
Operacion completada
```

Cada evento incluira fecha, actor, mensaje y evidencia disponible.

## Estados y comportamiento

- `PREVISUALIZADA`: azul.
- `SQL_REVERTIDO_FIREBIRD_PENDIENTE`: ambar persistente.
- `EJECUTANDO_FIREBIRD`: indicador de actividad sin bloquear toda la ventana.
- `FIREBIRD_CONFIRMADO`: turquesa.
- `REVISA_RECONCILIADA`: verde.
- `COMPLETADA`: verde oscuro.
- `FALLIDA`: rojo con accion de diagnostico, no reintento ciego.
- `CANCELADA`: gris, con motivo y actor visibles.

Los botones se habilitaran por estado. La interfaz no permitira saltar etapas.

## Crecimiento

El menu lateral permitira agregar futuros ajustes como modulos independientes:

- movimientos;
- REVISA;
- nomina;
- aplicaciones QNA;
- conciliaciones.

Cada modulo reutilizara componentes de preview, confirmacion, evidencia y
linea de tiempo, pero conservara comandos backend especificos. No existira una
pantalla generica para editar tablas.

## Accesibilidad y operacion

- Navegacion completa con teclado.
- Foco visible.
- Contraste AA como minimo.
- Iconos acompañados por texto o tooltip.
- Fechas con zona horaria visible.
- Importes con formato consistente.
- Mensajes accionables y codigos tecnicos copiables.
- Datos personales ocultos por defecto y revelados solo cuando la tarea los
  requiera; la revelacion sera autorizada y auditada.
- Confirmaciones que no dependan solo del color.
- Escalado correcto entre `1280x720` y pantallas de alta densidad.

## Entregables visuales por fase

### Fase 2.1

- Shell de ventana.
- Menu lateral expandible.
- Tema y componentes base.
- Estado de conexion y ambiente.

### Fase 2.2

- Busqueda y preview de bajas.
- Formulario de confirmacion.
- Estados de carga, vacio y error.

### Fase 2.3

- Seguimiento de operaciones.
- Linea de tiempo y auditoria.
- Exportacion de evidencia.
- La exportacion sera redactada por el backend y dirigida a almacenamiento
  institucional cifrado, no al escritorio local por defecto.

### Fase 3

- Pantalla de ejecucion Firebird habilitada por contrato backend.
- Reconciliacion REVISA.
- Cierre integral del expediente.
