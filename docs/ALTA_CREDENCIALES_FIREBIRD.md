# Alta y rotacion de credenciales Firebird por organica

## Objetivo

El backend usa `config.FirebirdOrganicaCredential` para seleccionar una credencial
Firebird segun `Org0/Org1`. La tabla SQL Server guarda el usuario, los roles y la
contrasena cifrada; no crea ni modifica usuarios dentro de Firebird.

Cada ambiente debe usar su propia `FIREBIRD_CATALOG_MASTER_KEY`. Perder esta clave
impide descifrar las credenciales existentes y obliga a sembrarlas nuevamente.

## Ambientes permitidos

| Ambiente                           | SQL Server          | Servidor Firebird | Base Firebird           |
| ---------------------------------- | ------------------- | ----------------- | ----------------------- |
| Desarrollo                         | `SII-ISSSSPEA-DES`  | `10.20.1.9:3050`  | `/db/db/dbRestaura.fdb` |
| Calidad                            | `SII-ISSSSPEA`      | `10.20.1.9:3050`  | `/db/db/dbQna1426.fdb`  |
| Produccion principal (`AFILIADOS`) | `SII-ISSSSPEA-PROD` | `10.20.1.8:3050`  | `Afiliados`             |
| Produccion reversión (`QNA1326`)   | `SII-ISSSSPEA-PROD` | `10.20.1.9:3050`  | `/db/db/dbQna1326.fdb`  |

Nunca intercambiar estas parejas. Antes de una operacion ejecutar:

```powershell
npm run verify:database:environments
```

## Respaldo de la clave productiva

La clave efectiva permanece en el `.env` cifrado del servidor productivo. Existe
una copia operativa local, fuera del repositorio, en:

```text
C:\Users\Cory GTX\Documents\BICSN-PROD-MASTER-KEY.txt
```

El archivo tiene ACL restringida al usuario actual. Debe moverse a un gestor de
secretos o medio seguro. No pegar su valor en este documento, Git, tickets, chats,
scripts, historial de PowerShell ni archivos `.env` del repositorio.

Para una sesion operativa, cargar el valor sin imprimirlo:

```powershell
$env:FIREBIRD_CATALOG_MASTER_KEY = [IO.File]::ReadAllText(
  'C:\Users\Cory GTX\Documents\BICSN-PROD-MASTER-KEY.txt'
).Trim()
```

La variable debe contener exactamente 64 caracteres hexadecimales. La misma clave
debe estar configurada en el `.env` cifrado de `bicsn-prod-api`.

## Credenciales productivas registradas

| Org0 | Org1 | Usuario Firebird | Rol operativo | Rol Entidad   |
| ---- | ---- | ---------------- | ------------- | ------------- |
| `04` | `24` | `DT_04_24`       | `R_DETERMINA` | `R_DETERMINA` |
| `04` | `B1` | `DT_04_B1`       | `R_DETERMINA` | `R_DETERMINA` |
| `04` | `A2` | `DT_04_A2`       | `R_DETERMINA` | `R_DETERMINA` |
| `04` | `B2` | `DT_04_B2`       | `R_DETERMINA` | `R_DETERMINA` |

El alta de `04/B2` se aplico el `2026-10-26` en `SII-ISSSSPEA-PROD` con destino
Firebird `AFILIADOS` (`10.20.1.8:3050:Afiliados`). Evidencia:

- Respaldo previo: `C:\Users\Cory GTX\Documents\script-26-10-26_1-PROD.sql`,
  SHA-256 `C8C1F08E2E1AFED845BBD2D79A782E35A67AFE3D45068D8417440D66A66D9AD8`.
- Preview y aplicacion cifrada: `FIREBIRD_CREDENTIAL_ENCRYPT_PREVIEW_OK` y
  `FIREBIRD_CREDENTIAL_SEED_APPLIED_OK`.
- Verificacion: `FIREBIRD_ORGANICA_CREDENTIALS_VERIFY_OK` y
  `FIREBIRD_CATALOG_CONNECTION_OK` con `ORGANICA_1` legible (1 fila). La primera
  lectura excedio 30 s; el reintento fue exitoso, por lo que se considera una
  latencia transitoria.
- El preflight productivo valida el esquema, pero su gate de cobertura sigue
  fallando por 7 organicas sin credencial ajenas a `04/B2`: `01/02`, `03/03`,
  `04/18`, `04/23`, `04/44`, `04/60` y `05/01`.

La tabla no contiene contrasenas en texto plano. Los usuarios deben existir
previamente en Firebird y contar con los permisos administrados por el DBA.

Para que `/aplicaciones-qna/periodo-trabajo` pueda obtener la descripcion de la
dependencia, el DBA Firebird debe asegurar este permiso:

```sql
GRANT SELECT ON ORGANICA_1 TO ROLE R_DETERMINA;
COMMIT;
```

El equipo de aplicacion no debe ejecutar este grant sin autorizacion DBA. El
verificador informa por separado si la credencial conecta y si `ORGANICA_1` es
legible.

## Alta o rotacion manual

### 1. Preparar respaldo y variables

Produccion y Calidad requieren una referencia verificable de respaldo SQL Server.
Las contrasenas se mantienen solo en variables de la sesion:

```powershell
$env:FIREBIRD_CATALOG_MASTER_KEY = '<clave-del-gestor-de-secretos>'
$env:FIREBIRD_SEED_USER = 'DT_XX_YY'
$env:FIREBIRD_SEED_PASSWORD = '<contrasena-firebird>'
$env:FIREBIRD_ROLE = 'R_DETERMINA'
$env:FIREBIRD_ROLE_ENTIDAD = 'R_DETERMINA'
```

### 2. Revisar sin escribir

```powershell
npx tsx scripts/firebird-credential-encrypt.ts `
  --org0=XX --org1=YY --environment=PRODUCCION `
  --user-env=FIREBIRD_SEED_USER `
  --password-env=FIREBIRD_SEED_PASSWORD `
  --role-env=FIREBIRD_ROLE `
  --role-entidad-env=FIREBIRD_ROLE_ENTIDAD
```

La salida muestra usuario, organica, roles y tamano del secreto cifrado, pero nunca
la contrasena ni la clave maestra.

### 3. Aplicar en Produccion

```powershell
npx tsx scripts/firebird-credential-encrypt.ts `
  --org0=XX --org1=YY --environment=PRODUCCION `
  --user-env=FIREBIRD_SEED_USER `
  --password-env=FIREBIRD_SEED_PASSWORD `
  --role-env=FIREBIRD_ROLE `
  --role-entidad-env=FIREBIRD_ROLE_ENTIDAD `
  --apply --confirm-production=SII-ISSSSPEA-PROD `
  --backup-reference='<ruta-o-folio>#sha256=<hash>'
```

El comando inserta una organica nueva o rota la credencial existente. No ejecuta
DDL ni cambios de usuarios en Firebird.

Para Calidad sustituir el ambiente y la confirmacion:

```text
--environment=CALIDAD --confirm-quality=SII-ISSSSPEA
```

### 4. Verificar

```powershell
npx tsx scripts/test-firebird-catalog-connection.ts `
  --environment=PRODUCCION --org0=XX --org1=YY
```

Sin filtros, el verificador prueba todas las credenciales activas del ambiente:

```powershell
npx tsx scripts/test-firebird-catalog-connection.ts --environment=PRODUCCION
```

La prueba es read-only y consulta solamente la descripcion de `ORGANICA_1`. Nunca
imprime claves, contrasenas ni ciphertexts.

El cache de credenciales expira segun `FIREBIRD_CATALOG_TTL_MS` (por defecto,
300 segundos). Una alta o rotacion normal no requiere reiniciar el backend. Si se
cambia la clave maestra, deben recifrarse todas las filas y recrearse el contenedor
con la nueva clave como una sola operacion coordinada.

### 5. Limpiar la sesion

```powershell
Remove-Item Env:FIREBIRD_SEED_PASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:FIREBIRD_SEED_USER -ErrorAction SilentlyContinue
Remove-Item Env:FIREBIRD_CATALOG_MASTER_KEY -ErrorAction SilentlyContinue
```

## Solicitar el alta al agente

Proporcionar:

- ambiente;
- `Org0` y `Org1`;
- nombre del usuario tecnico Firebird existente;
- roles requeridos;
- referencia y hash del respaldo SQL Server;
- confirmacion explicita para escribir en Produccion o Calidad.

No proporcionar la clave maestra en el chat. Cargarla desde el archivo protegido o
el gestor de secretos. Para la contrasena Firebird, preferir una variable de entorno
de sesion; si se comparte por un canal no seguro, rotarla al finalizar.

Solicitud de ejemplo:

```text
Alta de credencial Firebird en PRODUCCION para 04/60.
Usuario tecnico existente: DT_04_60.
Roles operativo y Entidad: R_DETERMINA.
Respaldo SQL: <referencia>#sha256=<hash>.
La clave maestra y la contrasena estan disponibles como variables de sesion.
Autorizo preview, aplicacion y verificacion read-only.
```

## Recuperacion

Si la clave se pierde pero se conocen las contrasenas Firebird, generar una clave
nueva, configurarla en el backend y volver a sembrar todas las organicas de forma
coordinada. Los ciphertexts anteriores no pueden recuperarse sin la clave original.
