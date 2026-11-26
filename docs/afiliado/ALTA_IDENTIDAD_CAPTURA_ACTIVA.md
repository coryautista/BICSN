# Alta de afiliado: identidad solo de la captura activa (front Entidad)

## Requisito

El paso **Personales** del alta (`dependencia/alta?tipo=alta`) debe precargar nombres, apellidos, CURP,
fecha de nacimiento y sexo **unicamente del documento CURP de la captura en curso** (OCR automatico o
captura manual cuando el OCR falla). Nunca debe mezclar datos de capturas anteriores.

## Sintoma reportado

En Personales se veia CURP `PALA040906HASLPNA3` (y RFC base `PALA040906`, homoclave `7B4`) junto con
nombres y apellidos de otra persona ("Diana Nahomi Herrera Torre"), fecha 06/09/2004 y genero Hombre.
La CURP/RFC/fecha/genero eran coherentes entre si (derivados de la CURP), pero los nombres no
correspondian a esa CURP.

## Causa

La precarga de identidad mezclaba fuentes por campo y sin verificar que pertenecieran a la misma persona:

1. `TabDatosPersonales.tsx` (efecto de montaje) combinaba `curp_data`, `ine_data`, `nss_data` y `csf_data`
   de `localStorage` con prioridad "dato existente > localStorage", campo por campo.
   Ejemplo: conservaba la CURP capturada y rellenaba `nombres`/`apellidoPaterno` con lo que hubiera en
   `curp_data`, sin comprobar que la CURP coincidiera.
2. `agregar-afiliado.tsx` volvia a mezclar `curp_data` en cada cambio de pestaña con la misma regla.
3. Una respuesta tardia del cargador de un documento reemplazado podia escribir su identidad despues de
   la nueva.
4. `curp_num_interno` no se limpiaba cuando la CURP no tenia interno, arrastrando el interno anterior.

La validacion final (`evaluarIdentidadDocumental`) ya comparaba CURP/nombres/apellidos/fecha/sexo, por lo
que el envio se bloqueaba con discrepancias; el problema visible era la **precarga** del paso 2 y la
posibilidad de correcciones manuales sobre datos mezclados.

## Cambios

- Nuevo `src/widgets/plantilla-afiliados/utils/identidad-captura.ts`:
  `normalizarCurp`, `identidadAplicable`, `identidadDiscrepante`, `identidadDesdeDocumento`.
- `agregar-afiliado.tsx`:
  - La identidad se sincroniza desde `ocrResults.CURP` (documento de esta captura).
  - Si la CURP cambia (documento reemplazado) se reemplaza la identidad y se limpian `nss`, `rfcBase`,
    `rfcHomo`; si no hay CURP se precarga desde el documento.
  - El merge de `curp_data` solo aplica cuando corresponde a la CURP activa.
  - Se descartan respuestas tardias cuyo archivo no es el CURP vigente.
  - Se pasa `identidadExpediente` al paso Personales.
- `TabDatosPersonales.tsx`: la identidad solo se toma de la captura activa; los valores almacenados se
  usan unicamente si su CURP coincide con la activa; el RFC del CSF solo se usa cuando aun no hay
  identidad. Aviso temprano cuando la CURP capturada no coincide con el documento del expediente.
- `TabExpedienteDigital.tsx`: elimina `curp_num_interno` cuando la CURP no tiene interno.

## Criterios de aceptacion

| # | Caso | Resultado esperado |
|---|---|---|
| 1 | OCR correcto | Personales muestra los datos del documento y Validacion no reporta discrepancias |
| 2 | OCR falla, captura manual de CURP | Mismos datos que el formulario manual, con PDF obligatorio; sin datos de otra captura |
| 3 | Reemplazo A -> B en el mismo wizard | B no hereda nombres, apellidos, RFC, NSS ni interno de A; el aviso de discrepancia desaparece |
| 4 | Navegacion entre pasos con la misma CURP | Se conservan las correcciones manuales del usuario |
| 5 | Respuesta tardia del documento A | Se descarta; no sobrescribe la identidad de B |

## Evidencia

- `node scripts/self-check-identidad-captura.mts` -> `IDENTIDAD_CAPTURA_OK`
  (normalizacion, aplicabilidad por CURP, discrepancia y saneado de campos).
- `npm run typecheck` y `npm run build` correctos.
- Deploy Calidad del front Entidad; `/` responde 200 y el chunk SSR de alta contiene el aviso
  "no coincide con el documento CURP".

## Pendientes a definir (siguiente paso)

1. **INE**: `INEUploader` escribe la clave `INE_data` (mayuscula) mientras los lectores usan `ine_data`.
   La clave es efectivamente inutil; decidir si se corrige o se elimina.
2. **RFC/homoclave**: al cambiar de identidad se limpian; definir si deben derivarse automaticamente de
   CURP + CSF en lugar de requerir captura manual.
3. **OCR de origen**: si el servicio de extraccion devuelve nombres distintos para el mismo PDF, el
   problema es del extractor; requiere reproducir con el documento real.
4. Reproduccion funcional en Calidad de los cinco casos (no ejecutada por no contar con credenciales de
   entidad en el ambiente).
## Correcciones de mezcla en captura manual (2026-11-25)

Se corrigieron cuatro puntos donde la identidad o el interno de otra persona podian aparecer en
pestanas distintas durante el alta (reportado con captura manual de CURP):

1. **Validacion / solicitud impresa**: `SolicitudAlta` dejo de reconstruir la identidad desde
   `localStorage`; recibe `identidad` por props desde `TabValidacion` (datos validados del wizard)
   y solo usa `curp_data` como respaldo cuando su CURP coincide con la del formulario.
2. **Direccion de la CSF**: se aplica unicamente si el RFC de la CSF corresponde al RFC base
   capturado (o si aun no hay RFC), evitando direcciones de otra persona.
3. **Interno**: `curp_num_interno` se guarda como `{ curp, interno }` (`utils/interno-guardado.ts`)
   y `TabValidacion` lo muestra y envia a la API solo si la CURP coincide; si no, `0`
   (se conserva el aviso de alta sin interno).
4. **Limpieza sin closure desfasado**: `agregar-afiliado` usa `datosPersonalesRef` para decidir
   la limpieza de `curp_data`/`nss_data`/interno y el guardarrail del merge por cambio de pestana.

## Evidencia

- `npm run typecheck`, `eslint` y `npm run build` sin errores.
- Deploy Calidad del front Entidad; `/` responde 200 tras recrear `fisn-next`.

## Verificacion funcional pendiente (Calidad)

1. Captura manual con CURP ya tecleada: Personales, Laborales, Validacion y solicitud impresa
   deben coincidir; no debe aparecer informacion de una captura previa.
2. Captura manual sin CURP previa: identidad e interno de la persona actual.
3. Reemplazo A -> B manual: sin datos de A en ningun paso.
4. CSF de otra persona: no se precarga direccion.
