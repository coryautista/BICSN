# Despliegue a Producción — Estado de cuenta por afiliado (2026-11-09)

Destino Firebird: **AFILIADOS** (`10.20.1.8:3050`). Producción SQL: `SII-ISSSSPEA-PROD`.
Publicación autorizada explícitamente por el usuario. Calidad no fue modificada en este despliegue.

## Alcance publicado

| Componente | Contenido | Commits |
|---|---|---|
| Backend | `estado` por afiliado en `por-afiliado` (STATUS del saldo) y ajustes previos de la rama | `0cfcd53` (+ `318b150`, `83811f4`) |
| Front Administrador | Total por afiliado = saldo actual (concepto 12); filtro “Solo activos” (ON por defecto); ojo mostrar/ocultar contraseña en login | `1cb78ff`, `38a981b` |
| Front Entidad | Ojo mostrar/ocultar contraseña en login; etiqueta de periodo `18 / 2026` | `70bf909`, `29d758c` |

## Artefactos

| Componente | Artefacto | SHA-256 |
|---|---|---|
| Backend | `BICSN-produccion-20261109T060818Z.tar.gz` | (registrado por `subir.bat`; `PRODUCCION_ONLY_DEPLOY_OK`) |
| Front Administrador | `ISS-F-Administrador-deploy-20261109-0008.rar` | `6f24da7c4eadd782a4ddab1ab0b09f95e6a6016c2e116840a49e30f54a0a3b86` |
| Front Entidad | `ISS-F-Entidad-produccion-20261109-001016.rar` | `e27bc859d385ca1f177586c4f9ab1b3992084d7e157046b484498f3e1511a9d4` |

## Verificación en Producción

| Prueba | Resultado |
|---|---|
| Backend `PRODUCCION_ONLY_DEPLOY_OK` | `firebird_target=AFILIADOS`; contenedor `bicsn-prod-api` recreado |
| `GET /v1/reportes/revision/por-afiliado?periodo=2026` | 200 · 172 afiliados |
| Interno 85013 (baja) | `estado=null`, sin saldo → **oculto** con el filtro por defecto |
| Interno 50203 (alta) | `estado='A'`; saldo **FH 2,183.51 / FV 8,733.98 / Vivienda 10,917.49** (igual a DELPHI) |
| Admin `http://10.20.1.92/login` | 200 · botón mostrar/ocultar contraseña presente |
| Entidad `http://10.20.1.90/login` | 200 · botón mostrar/ocultar contraseña presente |

## Notas

- El doble conteo (causa raíz: suma de conceptos acumulativos 1 + 2 + 3) queda corregido al tomar el saldo (concepto 12) como cifra por afiliado.
- El monto inicial del alta queda incluido en el saldo mostrado.
- La conciliación conserva Total REVISA, suma atribuible y diferencia por fondo.
- Rollback: conservar los artefactos anteriores de backend y fronts; recrear contenedores con las imágenes previas. Sin cambios de datos.