# Cabecera Entidad: QNA vigente conciliada Firebird vs SQL Server — 2026-11-27

## Requisito

La cabecera de `dependencia` muestra la quincena **solo si Firebird y SQL Server coinciden**
para la orgánica del usuario. Si difieren, o falta el período en cualquiera de las dos fuentes,
muestra **«Periodo no disponible»** hasta conciliar la migración del período en SQL Server.

## Implementación

- Nuevo `GET /v1/aplicaciones-qna/quincena-vigente` (autenticado, solo lectura):
  - Lee `AP_G_APLICADO_TIPO(org0, org1, '01','01')` con el scope del usuario.
  - Lee el período operativo de `afec.BitacoraAfectacionOrg` (`obtenerPeriodoTrabajo`).
  - Si coinciden: `disponible: true` con periodo, quincena, año y fechas.
  - Si difieren: `disponible: false, motivo: 'DIFERENCIA_FIREBIRD_SQL'`.
  - Sin bitácora: `SIN_BITACORA`. Firebird caído o inválido: `FIREBIRD_NO_DISPONIBLE` / `FIREBIRD_INVALIDO`.
- Front Entidad: `useQuincenaVigente()` + `HeaderDependencia` usan ese endpoint. El período
  operativo (`usePeriodoTrabajo`) se conserva intacto para menú, aportaciones y bloqueos.
- No se crean registros al abrir la pantalla.

## Evidencia

| Ambiente | Usuario | Resultado |
| --- | --- | --- |
| Calidad | Responsable_AMOVEA | `disponible: true`, periodo 2126, 01–15 nov 2026 |
| Calidad | Responsable_UNITI | `disponible: true`, periodo 2126 |
| Producción | Responsable_UNITI | `disponible: true`, periodo **2326**, 01–15 dic 2026 |
| Producción | Responsable_AMOVEA | `disponible: true`, periodo **2226**, 16–30 nov 2026 (tras reparar credencial) |

## Bloqueo detectado en Producción (credencial, no código)

`config.FirebirdOrganicaCredential` para `04/B2` (`DT_04_B2`, creada 2026-10-26) falla al
descifrar: `Unsupported state or unable to authenticate data`. Las de `04/24`, `04/A2` y `04/B1`
descifran correctamente y devuelven 2226, 2326 y 2326 respectivamente.

Consecuencias:
- `POST /sincronizar-periodo-trabajo` responde 500 para AMOVEA.
- `GET /periodo-trabajo` responde 404 (sin bitácora).
- La cabecera de AMOVEA mostrará «Periodo no disponible», que es el comportamiento definido.

Para alinear AMOVEA a 2226 en SQL Server hace falta **re-cifrar la credencial con la clave de
Producción y la contraseña real de `DT_04_B2`** (no se debe adivinar reutilizando otra orgánica).
Después, ejecutar el flujo oficial `sincronizar-periodo-trabajo` con `Responsable_AMOVEA`.

## Despliegues

| Componente | Calidad | Producción |
| --- | --- | --- |
| Backend | `BICSN-calidad-20261127T074455Z.tar.gz` | `BICSN-produccion-20261127T075145Z.tar.gz` (AFILIADOS) |
| Entidad front | `ISS-F-Entidad-calidad-20261127-014749.rar` | `ISS-F-Entidad-produccion-20261127-015234.rar` |

Commits: backend `1b4dc20`; Entidad `a7bd1e3`.

## Resolucion del bloqueo de AMOVEA (2026-11-27)

La credencial de `04/B2` estaba cifrada con una clave distinta a la de Produccion
(`Unsupported state or unable to authenticate data`). Se re-cifro con la
`FIREBIRD_CATALOG_MASTER_KEY` de Produccion y la contrasena real de `DT_04_B2`:

- Respaldo previo: `config.BAK_FirebirdOrganicaCredential_20261127` (4 filas).
- `SecretoCifrado` actualizado y `FechaRotacion` registrada; verificacion de descifrado correcta.
- `AP_G_APLICADO_TIPO('04','B2','01','01')` por scope -> **2226** (30/11/2026).
- `POST /v1/aplicaciones-qna/sincronizar-periodo-trabajo` con `Responsable_AMOVEA` -> 200.
- Bitacora creada: `AfectacionId 20069`, `AFILIADOS / 04 / B2 / 01 / 01`, 2026, **Q22**,
  `APLICAR`, usuario del responsable.
- `GET /v1/aplicaciones-qna/quincena-vigente` -> `disponible: true`, periodo **2226**,
  16–30 nov 2026.

Nota de seguridad: al re-cifrar se uso la contrasena proporcionada por el usuario; conviene
rotarla en Firebird si se compartio por canales no seguros.


## IAPEMI en Produccion (2026-11-27)

- Usuarios `Responsable_IAPEMI` y `Captura_IAPEMI` **ya existian** desde el 27/11 06:16,
  activos, correo confirmado y con login correcto (456 y 448 caracteres de token).
- `POST /v1/aplicaciones-qna/sincronizar-periodo-trabajo` con `Responsable_IAPEMI` -> 200.
- Bitacora creada: `AfectacionId 20070`, `AFILIADOS / 04 / A2 / 01 / 01`, 2026, **Q23**,
  `APLICAR`.
- `GET /v1/aplicaciones-qna/quincena-vigente` -> `disponible: true`, periodo **2326**,
  01–15 dic 2026.

Estado de bitacoras en Produccion tras la alineacion:

| Organica | Quincena | Origen |
| --- | --- | --- |
| 04/B1 UNITI | 2326 | sincronizada 27/11 07:01 |
| 04/B2 AMOVEA | 2226 | sincronizada 27/11 08:05 (tras reparar credencial) |
| 04/A2 IAPEMI | 2326 | sincronizada 27/11 15:59 |

Observacion a verificar: en `AfectacionId 20070` la columna `Usuario` registra el id de
`Captura_IAPEMI` (68D77F11...) aunque la sincronizacion se ejecuto con el token de
`Responsable_IAPEMI` (sub 5093CA31...). Conviene revisar el origen de ese campo en
`afec.usp_RegistrarAfectacionOrg`.

Pendiente: AGEEA (`04/B0`) sigue sin bitacora en Produccion.
