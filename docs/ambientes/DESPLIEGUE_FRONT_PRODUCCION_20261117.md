# Despliegue de fronts a Produccion — 2026-11-17

## Verificacion previa

| Componente | Estado previo | Accion |
|---|---|---|
| Backend `bicsn-prod-api` (:9090) | Ya desplegado 2026-11-17 03:02, commit `bd358ea` | Ninguna (ya incluia todos los fixes de backend) |
| Front Entidad `fisn-next-prod` (10.20.1.90:80) | Imagen del 2026-11-09 | **Desplegado** |
| Front Admin `iss-f-administrador-prod` (:80) | Imagen del 2026-11-09 | **Desplegado** |

## Artefactos desplegados

| Front | Artefacto | Contenido |
|---|---|---|
| Entidad | `ISS-F-Entidad-produccion-20261116-214104.rar` | `3d65a3f`, `aa469f4`, `50b5a2d`, `bb87df7` (RFC destacado), `4a99198` (interno nulo + detalle de parseo) |
| Admin | `ISS-F-Administrador-deploy-20261116-2144.rar` | Reportes de afiliacion (hub, historial por QNA, duplicados en altas, PDFs), ajustes de asignaciones, `68c3b49` revision operativos |

## Evidencia

- Entidad: `http://127.0.0.1:80/` -> 200; `fisn-next-prod Up`; bundle contiene
  `Verifique el RFC` (chunk estatico) y `formato inesperado` (chunk SSR de la pagina de alta).
- Admin: `http://127.0.0.1:80/login` -> 200; `iss-f-administrador-prod Up`; bundle contiene
  `Revision Operativos` y la pagina de reportes.
- Contenedores de Calidad preservados (`fisn-next` y `iss-f-administrador-dev` sin cambios).

## Rollback

Imagenes actuales etiquetadas antes del despliegue:

```
fisn:prod-rollback-20261109                     (3d51df84a192)
iss-f-administrador:prod-rollback-20261109      (fb7d053bd6b5)
```

Procedimiento:

```bash
# Entidad (10.20.1.90)
sudo docker tag fisn:prod-rollback-20261109 fisn:prod
sudo docker compose -f /home/des/sistema/privado/produccion/docker-compose.yml up -d
# Admin (10.20.1.92)
sudo docker tag iss-f-administrador:prod-rollback-20261109 iss-f-administrador:prod
cd /home/administrador/admin/privado/produccion && sudo docker compose up -d
```

## Validaciones pendientes del usuario (con datos reales)

1. Entidad: alta **sin interno** con una CURP real (debe mostrar exito con folio/ID y NO el
   mensaje de error de conexion).
2. Entidad: retenciones UNITI con fecha de corte nula y liquidaciones aplicadas con nomina nula.
3. Entidad: bloque de RFC destacado visible en `dependencia/alta?tipo=alta`.
4. Admin: hub de reportes de afiliacion (aportaciones en proceso, historial por QNA,
   revision operativos, PDFs).

No hubo cambios de backend, base de datos ni migraciones en esta ventana.