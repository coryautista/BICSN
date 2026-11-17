/**
 * Reintento unico del INSERT de afi.Movimiento cuando la secuencia esta rezagada
 * y el INSERT choca con la PK (error 2627/2601). No corrige datos: solo repite
 * el INSERT una vez, ya que la secuencia por defecto avanzo con el fallo.
 */
export const PK_MOVIMIENTO = 'PK_Movimiento';

export function esConflictoPkMovimiento(error: unknown): boolean {
  const candidato = error as {
    number?: number;
    message?: string;
    originalError?: { info?: { number?: number; message?: string } };
  };
  const numero = candidato?.number ?? candidato?.originalError?.info?.number;
  const mensaje = [candidato?.message, candidato?.originalError?.info?.message]
    .filter(Boolean)
    .join(' | ');
  return (numero === 2627 || numero === 2601) && mensaje.includes(PK_MOVIMIENTO);
}

export async function reintentarUnaVezPkMovimiento<T>(
  run: () => Promise<T>,
  onReintento?: (error: unknown) => void,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!esConflictoPkMovimiento(error)) throw error;
    onReintento?.(error);
    return run();
  }
}