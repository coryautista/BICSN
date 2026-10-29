export type PolizaAportacionRetencionQnaErrorCode =
  | 'POLIZA_REPORT_ERROR'
  | 'POLIZA_REPORT_TIMEOUT'
  | 'POLIZA_REPORT_FORBIDDEN'
  | 'POLIZA_NO_DISPONIBLE'
  | 'POLIZA_VALIDATION_ERROR';

export class PolizaAportacionRetencionQnaError extends Error {
  constructor(
    message: string,
    public readonly code: PolizaAportacionRetencionQnaErrorCode,
    public readonly statusCode: number = 500,
  ) {
    super(message);
    this.name = 'PolizaAportacionRetencionQnaError';
    Object.setPrototypeOf(this, PolizaAportacionRetencionQnaError.prototype);
  }
}
