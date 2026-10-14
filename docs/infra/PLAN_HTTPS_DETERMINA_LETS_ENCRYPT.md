# Plan de seguimiento HTTPS para determina.isssspea.gob.mx

## Objetivo

Publicar `https://determina.isssspea.gob.mx` con un certificado de Let's
Encrypt, mantener su renovacion controlada y evitar contenido mixto entre el
frontend y la API productiva.

Este documento es una guia operativa. No autoriza por si mismo cambios en DNS,
firewall, proxy, frontend ni Produccion.

## Alcance

Incluye:

- validacion DNS-01;
- instalacion del certificado en el punto de terminacion TLS;
- publicacion HTTPS del frontend y la API;
- redireccion de HTTP a HTTPS;
- renovacion y monitoreo;
- pruebas y reversion.

No incluye cambios en SQL Server, Firebird ni datos de negocio.

## Estado verificado

Diagnostico realizado el 30 de septiembre de 2026:

| Elemento | Vista interna | Vista publica |
|---|---|---|
| `determina.isssspea.gob.mx` | `10.1.18.215` | `207.248.118.109` |
| Puerto 80 | Disponible | Disponible |
| Puerto 443 | No disponible | No disponible |
| Sitio HTTP | Responde frontend Next.js | Responde frontend Next.js |

La zona usa DNS dividido:

- DNS internos: `10.20.1.4` y `10.20.1.5`.
- DNS publicos autoritativos:
  - `gob-aguas.aguascalientes.gob.mx` (`207.248.118.96`);
  - `gob-aguas2.aguascalientes.gob.mx` (`201.182.22.253`).
- El TXT `_acme-challenge.determina.isssspea.gob.mx` no existe actualmente.
- La API productiva se publica directamente en `10.20.1.92:9090`.

La comprobacion posterior mostro que `10.20.1.92:80` sirve un frontend distinto
al de `10.1.18.215:80`. El BAT del backend despliega en `10.20.1.92`, pero el
dominio no llega actualmente a ese host. Instalar Caddy, Nginx o Certbot solo en
`10.20.1.92` no habilitara HTTPS para el dominio sin cambiar antes DNS o NAT.
El intento de SSH a `10.1.18.215` expiro, por lo que su propietario y metodo de
administracion continuan pendientes.

El frontend actual admite destinos HTTP en su politica CSP. Si el frontend se
sirve mediante HTTPS, el navegador bloqueara llamadas HTTP a la API como
contenido mixto. HTTPS no se considera terminado hasta publicar tambien la API
mediante HTTPS.

## Estrategia seleccionada

Usar Let's Encrypt con validacion DNS-01. Los certificados predeterminados son
validos durante 90 dias; la renovacion debe completarse aproximadamente a los
60 dias.

La terminacion TLS debe instalarse en `10.1.18.215` o en el balanceador/NAT que
recibe `207.248.118.109`. Como alternativa, se puede migrar el dominio a
`10.20.1.92`, pero esa decision requiere cambiar DNS interno, NAT publico,
firewall y la publicacion actual del frontend.

### Estrategia preferida: delegacion del desafio

Solicitar una sola modificacion permanente al administrador del DNS publico:

```dns
_acme-challenge.determina.isssspea.gob.mx. CNAME <nombre-de-validacion-controlado>.
```

El destino debe pertenecer a una zona DNS administrada por ISSSSPEA o por un
servicio ACME autorizado. La delegacion concede control solamente sobre la
validacion del certificado, no sobre `determina.isssspea.gob.mx`.

No definir el valor final del CNAME hasta seleccionar y aprobar la zona de
validacion.

Para automatizar esta estrategia se debe seleccionar un proveedor o una zona
ACME controlada, un cliente con plugin compatible y una credencial limitada al
TXT delegado. El cliente se ejecutara en un host administrativo separado,
renovara sin intervencion y copiara el certificado al proxy por un canal
protegido. La estrategia no se considerara aprobada hasta superar una
renovacion de staging desatendida y una recarga automatica del proxy.

### Alternativa: DNS-01 manual

Si no se autoriza la delegacion, cada emision requiere que el ente externo
publique temporalmente:

```dns
_acme-challenge.determina.isssspea.gob.mx. TXT "<valor-generado-por-certbot>"
```

El valor cambia en cada validacion. No se debe reutilizar un valor anterior ni
esperar al dia 90 para iniciar la renovacion.

## Responsables requeridos

| Rol | Responsabilidad | Asignado a |
|---|---|---|
| Propietario del servicio | Autorizar HTTPS y ventana de cambio | Pendiente |
| Administrador DNS publico | Publicar CNAME o TXT de DNS-01 | Gobierno de Aguascalientes, contacto pendiente |
| Administrador DNS interno | Mantener la vista interna coherente | Pendiente |
| Administrador de red | Habilitar y dirigir TCP 443 | Pendiente |
| Administrador del frontend/proxy | Instalar certificado y configurar proxy | Pendiente |
| Responsable BICSN | Validar API, CORS y flujo funcional | Pendiente |
| Monitoreo | Alertar por disponibilidad y vencimiento | Pendiente |

## Fase 1: autorizaciones e inventario

- [ ] Identificar al propietario de `10.1.18.215` y `207.248.118.109`.
- [ ] Confirmar si la IP publica usa NAT, balanceador o proxy institucional.
- [ ] Identificar el servicio web: Nginx, Apache, IIS, Caddy u otro.
- [ ] Confirmar acceso administrativo al punto que terminara TLS.
- [ ] Confirmar apertura y direccionamiento de TCP 443 interno y publico.
- [ ] Designar responsables y contactos de escalamiento.
- [ ] Autorizar Let's Encrypt y el metodo DNS-01.
- [ ] Solicitar preferentemente la delegacion CNAME del desafio.
- [ ] Seleccionar zona delegada, cliente ACME, plugin y host de automatizacion.
- [ ] Definir credencial DNS de alcance minimo y procedimiento de rotacion.
- [ ] Confirmar si existe un registro CAA que limite autoridades certificadoras.

Evidencia requerida: diagrama simple del flujo publico e interno, responsables,
ticket DNS y ticket de firewall.

## Fase 2: preparar emision

1. Instalar Certbot en un servidor administrativo protegido. Evitar guardar
   credenciales DNS generales en el servidor web.
2. Registrar una cuenta ACME con correo institucional monitoreado.
3. Probar primero contra Let's Encrypt staging para evitar limites de emision.
4. Solicitar solamente `determina.isssspea.gob.mx`; no solicitar un wildcard si
   no existe una necesidad aprobada.
5. Generar la llave privada en el servidor autorizado y protegerla con permisos
   exclusivos de root o de la cuenta del proxy.

Ejemplo para iniciar una validacion manual en staging:

```bash
sudo certbot certonly \
  --manual \
  --preferred-challenges dns \
  --test-cert \
  --agree-tos \
  --no-eff-email \
  --email <correo-institucional> \
  -d determina.isssspea.gob.mx
```

No ejecutar el comando hasta tener al administrador DNS disponible. Certbot
quedara esperando mientras se publica el TXT.

## Fase 3: validar DNS-01 manual

1. Capturar el valor TXT mostrado por Certbot.
2. Enviar al administrador DNS publico el nombre y valor exactos.
3. Esperar propagacion en los dos servidores autoritativos.
4. Verificar antes de continuar:

```bash
nslookup -type=txt _acme-challenge.determina.isssspea.gob.mx 207.248.118.96
nslookup -type=txt _acme-challenge.determina.isssspea.gob.mx 201.182.22.253
nslookup -type=txt _acme-challenge.determina.isssspea.gob.mx 8.8.8.8
```

5. Continuar Certbot solo cuando las tres consultas devuelvan el valor exacto.
6. Completar primero staging y despues repetir sin `--test-cert` para Produccion.
7. Solicitar la eliminacion del TXT despues de la emision.

No basta con publicar el TXT en los DNS internos. Let's Encrypt consulta la
vista publica desde multiples redes.

## Fase 4: configurar TLS y proxy

- [ ] Respaldar la configuracion actual del servidor web.
- [ ] Configurar el certificado `fullchain.pem` y la llave `privkey.pem`.
- [ ] Habilitar TLS 1.2 y TLS 1.3; deshabilitar TLS 1.0 y 1.1.
- [ ] Publicar el frontend en el puerto 443.
- [ ] Publicar la API bajo el mismo origen, preferentemente `/api/`.
- [ ] Enviar `/api/` internamente a `http://10.20.1.92:9090/`.
- [ ] Enviar `Host`, `X-Forwarded-Host`, `X-Forwarded-Proto` y
  `X-Forwarded-For`.
- [ ] El proxy debe eliminar y sobrescribir encabezados `Forwarded` y
  `X-Forwarded-*` enviados por el cliente antes de agregar los propios.
- [ ] Configurar limites y tiempos adecuados para cargas, descargas y reportes.
- [ ] Restringir el acceso directo al puerto 9090 a redes autorizadas.

No habilitar aun la redireccion obligatoria ni HSTS.

## Fase 5: adaptar la aplicacion

- [ ] Configurar el frontend para consumir `/api` mediante HTTPS.
- [ ] Eliminar referencias del navegador a `http://10.20.1.92:9090`.
- [ ] Autorizar `https://determina.isssspea.gob.mx` en CORS.
- [ ] Configurar Fastify para confiar solo en el proxy autorizado.
- [ ] Revisar cookies: `Secure`, `HttpOnly` y `SameSite` segun autenticacion.
- [ ] Actualizar CSP para eliminar destinos HTTP que ya no sean necesarios.
- [ ] Validar URLs generadas, Swagger, descargas y vistas previas.

Los cambios de backend deben seguir el proceso normal de commit, pruebas y
despliegue. Antes de desplegar BICSN a Produccion se debe seleccionar
explicitamente `AFILIADOS` o `QNA1326`; HTTPS no cambia esta regla.

## Fase 6: pruebas

- [ ] La cadena del certificado es valida y contiene el nombre exacto.
- [ ] El puerto 443 responde desde la red interna.
- [ ] El puerto 443 responde desde Internet cuando aplique.
- [ ] `/health` responde a traves del proxy sin exponer datos sensibles.
- [ ] No existen errores de contenido mixto en el navegador.
- [ ] Inicio, renovacion y cierre de sesion funcionan.
- [ ] Consultas, movimientos y operaciones productivas funcionan.
- [ ] Cargas, descargas, reportes y exportaciones funcionan.
- [ ] La IP real del cliente se registra correctamente.
- [ ] TLS 1.0 y TLS 1.1 son rechazados.
- [ ] El contenedor de Calidad no cambia durante el despliegue productivo.

## Fase 7: activar HTTPS obligatorio

1. Mantener HTTP y HTTPS simultaneos durante la validacion inicial.
2. Corregir cualquier contenido mixto.
3. Redirigir HTTP a HTTPS con codigo `308` o `301`.
4. Activar inicialmente HSTS sin `includeSubDomains` ni `preload`:

```text
Strict-Transport-Security: max-age=86400
```

5. Aumentar gradualmente `max-age` despues de una ventana estable.
6. No habilitar `includeSubDomains` o `preload` sin auditar todos los
   subdominios de `isssspea.gob.mx` y obtener autorizacion institucional.

El sitio actualmente envia HSTS sobre HTTP. Los navegadores ignoran ese
encabezado cuando no se recibe mediante una conexion HTTPS valida.

## Renovacion manual

| Dia desde emision | Accion |
|---|---|
| 0 | Registrar emision, serie, vencimiento y responsables |
| 45 | Abrir ticket con el administrador DNS |
| 50 | Generar y enviar el nuevo TXT |
| 55 | Escalar si el TXT no esta publicado |
| 60 | Fecha objetivo para completar renovacion |
| 70 | Escalamiento critico |
| 80 | Ejecutar contingencia institucional |
| 90 | Vencimiento; no debe alcanzarse sin renovar |

Programar alertas a 45, 30, 20, 15 y 7 dias antes del vencimiento. Una tarea
automatica puede vigilar la fecha aunque la validacion DNS sea manual.

Despues de renovar:

1. Instalar el nuevo certificado.
2. Validar la configuracion del proxy.
3. Recargar el proxy sin detener el servicio cuando sea posible.
4. Verificar el certificado servido desde las vistas interna y publica.
5. Registrar evidencia y cerrar el ticket DNS.

## Reversion

Ante una falla durante la activacion:

1. Retirar temporalmente la redireccion HTTP a HTTPS.
2. Restaurar la configuracion respaldada del proxy.
3. Mantener la API productiva en `10.20.1.92:9090` para trafico interno
   autorizado.
4. No modificar SQL Server ni Firebird.
5. Registrar la causa, evidencia y siguiente ventana de cambio.

La reversion de HTTPS no debe reemplazar certificados validos ni eliminar
llaves antes de conservar un respaldo protegido.

## Criterios de aceptacion

- `https://determina.isssspea.gob.mx` responde con certificado valido.
- Las vistas interna y publica presentan el certificado esperado.
- HTTP redirige a HTTPS despues de completar las pruebas.
- El frontend consume la API exclusivamente mediante HTTPS.
- No existe contenido mixto.
- Autenticacion y operaciones criticas funcionan.
- Existe un procedimiento probado de renovacion.
- Hay alertas de vencimiento y responsables asignados.
- Existe evidencia de pruebas y procedimiento de reversion.

## Bitacora de seguimiento

| Fecha | Actividad | Resultado/evidencia | Responsable | Estado |
|---|---|---|---|---|
| 2026-09-30 | Diagnostico DNS y puertos | DNS dividido; HTTP disponible; 443 no disponible | Equipo BICSN | Completado |
| Pendiente | Identificar propietarios de proxy, DNS y firewall | Tickets y contactos | Pendiente | Pendiente |
| Pendiente | Solicitar CNAME de delegacion ACME | Ticket DNS | Pendiente | Pendiente |
| Pendiente | Prueba DNS-01 en staging | Salida Certbot y consultas TXT | Pendiente | Pendiente |
| Pendiente | Emision productiva | Serie y vencimiento | Pendiente | Pendiente |
| Pendiente | Configurar proxy HTTPS | Respaldo y configuracion validada | Pendiente | Pendiente |
| Pendiente | Validacion funcional | Evidencias de pruebas | Pendiente | Pendiente |
| Pendiente | Activar redireccion | Prueba HTTP a HTTPS | Pendiente | Pendiente |

## Datos que faltan

- Propietario y acceso administrativo de `10.1.18.215`.
- Relacion entre `10.1.18.215` y `207.248.118.109`.
- Software que sirve el frontend.
- Contacto del administrador DNS publico.
- Contacto del administrador de firewall/NAT.
- Correo institucional para la cuenta ACME.
- Zona controlada para una posible delegacion CNAME.
- Ventana de cambio y responsables de aprobacion.
