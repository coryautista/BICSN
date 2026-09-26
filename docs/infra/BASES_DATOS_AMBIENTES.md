# Bases de Datos por Ambiente

## Resumen

| Ambiente | API | SQL Server | Firebird | SFTP base |
|---|---:|---|---|---|
| Local / Desarrollo | `http://localhost:4000` | `SII-ISSSSPEA-DES` | `/db/db/dbRestaura.fdb` | `/Autodeterminacion/Desarrollo` |
| Calidad | `http://10.20.1.92:8080` | `SII-ISSSSPEA` | `/db/db/dbQna1426.fdb` | `/Autodeterminacion/Calidad` |
| Produccion | `http://10.20.1.92:9090` | `SII-ISSSSPEA-PROD` | Principal `10.20.1.8:3050:Afiliados`; reversión `10.20.1.9:3050:/db/db/dbQna1326.fdb` | `/Autodeterminacion/Produccion` |

## Local / Desarrollo

Configuracion esperada en `.env` local:

```env
PORT=4000
NODE_ENV=development
SQLSERVER_DB=SII-ISSSSPEA-DES
FIREBIRD_DATABASE=/db/db/dbRestaura.fdb
FTP_BASE_PATH=/Autodeterminacion/Desarrollo
```

## Calidad

El deploy remoto levanta el contenedor de Calidad con Docker Compose.

```env
PORT=8080
NODE_ENV=production
SQLSERVER_DB=SII-ISSSSPEA
FIREBIRD_DATABASE=/db/db/dbQna1426.fdb
FTP_BASE_PATH=/Autodeterminacion/Calidad
```

Contenedor:

```txt
bicsn-des-api
```

URL:

```txt
http://10.20.1.92:8080
```

Verificar variables dentro del contenedor:

```bash
echo Desarroll0. | sudo -S docker exec bicsn-des-api sh -lc 'printenv SQLSERVER_DB; printenv FIREBIRD_DATABASE; printenv FTP_BASE_PATH'
```

## Produccion

El deploy remoto levanta el contenedor de Produccion con Docker Compose.

```env
PORT=8080
NODE_ENV=production
SQLSERVER_DB=SII-ISSSSPEA-PROD
FIREBIRD_HOST=10.20.1.8
FIREBIRD_PORT=3050
FIREBIRD_DATABASE=Afiliados
FTP_BASE_PATH=/Autodeterminacion/Produccion
```

Contenedor:

```txt
bicsn-prod-api
```

URL:

```txt
http://10.20.1.92:9090
```

Verificar variables dentro del contenedor:

```bash
echo Desarroll0. | sudo -S docker exec bicsn-prod-api sh -lc 'printenv SQLSERVER_DB; printenv FIREBIRD_HOST; printenv FIREBIRD_PORT; printenv FIREBIRD_DATABASE; printenv FTP_BASE_PATH'
```

## Firebird

Desarrollo y Calidad usan `10.20.1.9:3050`. Producción exige una selección explícita:

| Variable | Valor |
|---|---|
| `AFILIADOS` | `10.20.1.8:3050` / `Afiliados` |
| `QNA1326` | `10.20.1.9:3050` / `/db/db/dbQna1326.fdb` |
| `FIREBIRD_USER` | `DES` |
| `FIREBIRD_ROLE` | `Desarrollo` |

## SFTP

Estos valores son comunes para los tres ambientes; cambia solo `FTP_BASE_PATH`.

| Variable | Valor |
|---|---|
| `FTP_HOST` | `10.20.1.17` |
| `FTP_PORT` | `22` |
| `FTP_USER` | `Des` |

Los expedientes se guardan en:

```txt
{FTP_BASE_PATH}/expedientes/{CURP}/{timestamp}_{filename}
```

## Validacion

Calidad:

```bash
curl http://10.20.1.92:8080/health
curl http://10.20.1.92:8080/health/detailed
```

Produccion:

```bash
curl http://10.20.1.92:9090/health
curl http://10.20.1.92:9090/health/detailed
```

Ver contenedores activos:

```bash
echo Desarroll0. | sudo -S docker ps --filter name=bicsn --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
```

## Deploy

El deploy se ejecuta con:

```bat
subir.bat
```

Producción pregunta siempre el destino Firebird. También puede indicarse de
forma explícita con:

```bat
subir.bat produccion CONFIRMAR-SII-ISSSSPEA-PROD AFILIADOS
subir.bat produccion CONFIRMAR-SII-ISSSSPEA-PROD QNA1326
```

La plantilla que fuerza las bases por ambiente es:

```txt
deploy_bicsn.template.sh
```

El flujo combinado heredado también exige `generar_rar.bat AFILIADOS` o
`generar_rar.bat QNA1326`; si se omite el argumento, pregunta antes de empaquetar
y desplegar.

No editar directamente `dist-deploy/deploy_bicsn.sh`; se genera desde `deploy_bicsn.template.sh` durante la publicacion.
