# Determina Ajustes - Aplicacion de escritorio

## Proposito

`python/` alojara una aplicacion de escritorio exclusiva del area de Sistemas
para administrar ajustes operativos controlados de Determina.

La aplicacion sera una interfaz del servicio BICSN. No tendra acceso directo a
SQL Server ni Firebird y no contendra credenciales de bases de datos.

El plan del backend se encuentra en:

```text
docs/ajustes/PLAN_SERVICIO_AJUSTES_SISTEMAS.md
```

## Orden obligatorio de desarrollo

1. Construir y estabilizar los endpoints BICSN.
2. Publicar el contrato OpenAPI y probarlo en Calidad.
3. Crear el cliente Python contra ese contrato.
4. Implementar la experiencia de escritorio.
5. Integrar el SP Firebird cuando el DBA entregue su contrato.
6. Validar el flujo integral en Calidad antes de Produccion.
7. Validar HTTPS antes de habilitar operaciones productivas.

No se debe comenzar la logica de escritura del cliente Python antes de que los
endpoints de preview, ejecucion y auditoria sean estables.

## Tecnologia propuesta

- Python 3.12 o version institucional soportada.
- PySide6 para escritorio nativo y flexible.
- `httpx` para consumir BICSN.
- Modelos tipados con Pydantic.
- Cliente generado o validado desde OpenAPI.
- `keyring` del sistema operativo para tokens; nunca archivos `.env` con
  credenciales de bases.
- PyInstaller para distribuir una aplicacion firmada.
- `pytest` para logica, contrato y flujos de interfaz.

## Estructura prevista

```text
python/
  README.md
  DESIGN.md
  pyproject.toml
  src/
    determina_ajustes/
      main.py
      config.py
      api/
      domain/
      features/
        inicio/
        bajas/
        operaciones/
        auditoria/
      ui/
        components/
        screens/
        theme/
  tests/
  assets/
  packaging/
```

## Modulos iniciales

- **Inicio:** salud del servicio, ambiente y operaciones pendientes.
- **Reversion de bajas:** busqueda, preview y confirmacion.
- **Operaciones:** seguimiento por UUID y estado.
- **Firebird:** ejecucion habilitada solo cuando exista un SP aprobado.
- **Auditoria:** eventos, hashes y exportacion de evidencia.
- **Configuracion:** URL del servicio y datos no sensibles del equipo.

## Seguridad

- Uso exclusivo de Sistemas.
- Inicio de sesion y rol `ajustes_sistemas`.
- Identidad humana asociada a cada accion y validada por BICSN.
- Credencial de instalacion almacenada en el llavero del sistema; no reemplaza
  la sesion ni la autorizacion del operador.
- Confirmacion reforzada para Produccion.
- Confirmacion visible y escrita del destino Firebird `AFILIADOS` en preview y
  ejecucion; nunca asumir un destino productivo.
- Bloqueo de botones cuando el estado no permite la operacion.
- Tiempo de sesion y bloqueo por inactividad.
- Sin consola SQL, editor de consultas o selector libre de SP.
- Sin modo offline para operaciones de escritura.

## Flujo del caso inicial

1. Buscar el caso por `MovimientoId=83` o mediante un identificador capturado
   por el operador.
2. Mostrar identidad enmascarada y QNA 1926; revelar datos completos solo
   mediante una accion autorizada y auditada.
3. Solicitar preview al backend.
4. Presentar los cambios SQL propuestos y el bloqueo Firebird pendiente.
5. Exigir ticket, motivo y confirmacion de Produccion.
6. Ejecutar la reversion SQL mediante BICSN.
7. Mostrar el estado `SQL_REVERTIDO_FIREBIRD_PENDIENTE`.
8. Cuando el SP este disponible, solicitar su ejecucion al backend.
9. Solicitar la reconciliacion de REVISA.
10. Mostrar el expediente `COMPLETADA` y solicitar al backend una exportacion
    redactada.

La exportacion sera generada por BICSN, excluira RFC, INTERNO, tokens y
credenciales, requerira autorizacion adicional y se guardara solo en una
ubicacion institucional cifrada con politica de retencion. No se generaran
copias completas en el equipo local.

## Ejecución y pruebas

```powershell
cd python
pip install -r requirements.txt
python -m pytest -q
python -m determina_ajustes.main --smoke   # ventana en modo offscreen
python -m determina_ajustes.main           # aplicación de escritorio
```

Para probar contra Calidad, levante primero el backend local con el `.env` de
Calidad y seleccione el ambiente «Calidad» en la pantalla Conexión. El login usa
`POST /v1/auth/login`; el token se guarda en el llavero del sistema.

## Fuera de alcance

- Acceso directo a bases de datos.
- Ejecucion de SQL libre.
- Ejecucion de procedimientos arbitrarios.
- Edicion de auditorias.
- Uso por areas operativas.
- Automatizacion sin confirmacion humana de escrituras productivas.
- Registro de RFC, INTERNO u otros datos personales en archivos o logs locales.
