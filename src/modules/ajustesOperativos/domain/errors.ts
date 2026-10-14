export class AjustesDomainError extends Error {
  constructor(message: string, readonly code: string, readonly statusCode = 409) {
    super(message);
    this.name = 'AjustesDomainError';
  }
}

export function bajaNoEncontrada(): AjustesDomainError {
  return new AjustesDomainError('No existe una baja permanente activa para los criterios indicados.', 'AJUSTE_BAJA_NO_ENCONTRADA', 404);
}

export function bajaAmbigua(): AjustesDomainError {
  return new AjustesDomainError('Los criterios coinciden con mas de una baja activa; refine la busqueda.', 'AJUSTE_BAJA_AMBIGUA', 409);
}

export function bajaNoElegible(detalle: string): AjustesDomainError {
  return new AjustesDomainError(`La baja no es elegible para reversion SQL: ${detalle}`, 'AJUSTE_BAJA_NO_ELEGIBLE', 409);
}

export function hashPreviewInvalido(): AjustesDomainError {
  return new AjustesDomainError('El hash de preview no coincide con el estado actual; genere un preview nuevo.', 'AJUSTE_HASH_PREVIEW_INVALIDO', 409);
}

export function idempotenciaDuplicada(uuid: string, estado: string): AjustesDomainError {
  return new AjustesDomainError(`Ya existe una operacion de ajuste para este movimiento (${uuid}) en estado ${estado}.`, 'AJUSTE_OPERACION_DUPLICADA', 409);
}

export function ejecucionDeshabilitada(): AjustesDomainError {
  return new AjustesDomainError('La ejecucion de reversiones SQL esta deshabilitada hasta completar el contrato Firebird (Fase 3).', 'AJUSTE_EJECUCION_DESHABILITADA', 409);
}

export function ajusteFirebirdPendiente(uuid: string): AjustesDomainError {
  return new AjustesDomainError(`Existe un ajuste operativo con Firebird pendiente (${uuid}); no es posible continuar el flujo QNA del ambito.`, 'AJUSTE_OPERATIVO_FIREBIRD_PENDIENTE', 409);
}
